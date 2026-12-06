import { WebSocket } from "ws";
import type { Bar, CVDPoint, SymbolMeta, FetchResult } from "./types";
import {
  encodeFrame, parseFrame, genSessionId,
  msgSetAuth, msgCreateChartSession, msgResolveSymbol,
  msgCreateSeries, msgModifySeries, msgCreateStudy, msgRemoveStudy,
  type ParsedFrame,
} from "./protocol";

const PRO_URL = "wss://prodata.tradingview.com/socket.io/websocket?from=chart/&type=chart";
const WS_HEADERS = {
  Origin: "https://www.tradingview.com",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
};

export interface TVSocket {
  fetch(symbol: string, timeframe: string, count: number, cvdInputs: Record<string, unknown>, cdvInputs: Record<string, unknown>): Promise<FetchResult>;
  close(): void;
  readonly isOpen: boolean;
}

export async function connect(authToken: string): Promise<TVSocket> {
  const ws = new WebSocket(PRO_URL, { headers: WS_HEADERS });
  const chartSession = genSessionId("cs_");
  let symbolIndex = 0;
  const messageHandlers: Array<(frames: ParsedFrame[]) => void> = [];

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Connection timeout")), 10000);
    ws.on("error", (err) => { clearTimeout(timeout); reject(err); });
    ws.on("message", (raw: Buffer) => {
      const frames = parseFrame(raw.toString());
      for (const frame of frames) {
        if (frame.type === "heartbeat") { ws.send(frame.raw); continue; }
        if (frame.type === "session") {
          ws.send(encodeFrame(msgSetAuth(authToken)));
          ws.send(encodeFrame(msgCreateChartSession(chartSession)));
          clearTimeout(timeout);
          resolve();
        }
      }
    });
  });

  ws.on("message", (raw: Buffer) => {
    const frames = parseFrame(raw.toString());
    for (const frame of frames) {
      if (frame.type === "heartbeat") ws.send(frame.raw);
    }
    for (const handler of messageHandlers) handler(frames);
  });

  const send = (msg: object) => ws.send(encodeFrame(msg));
  let isFirstSeries = true;

  // Track active studies so we can remove them before the next symbol
  let activeStudies: string[] = [];

  function fetch(
    symbol: string, timeframe: string, count: number,
    cvdInputs: Record<string, unknown>, cdvInputs: Record<string, unknown>,
  ): Promise<FetchResult> {
    return new Promise((resolve, reject) => {
      // Remove previous studies before creating new ones
      for (const id of activeStudies) {
        send(msgRemoveStudy(chartSession, id));
      }
      activeStudies = [];

      const resolveId = `sds_sym_${symbolIndex}`;
      const turnaroundId = `s${symbolIndex}`;
      const cvdStudyId = `st_cvd_${symbolIndex}`;
      const cdvStudyId = `st_cdv_${symbolIndex}`;
      let bars: Bar[] = [];
      let cvd: CVDPoint[] = [];
      let cdv: CVDPoint[] = [];
      let meta: SymbolMeta | null = null;
      let seriesDone = false;
      let cvdDone = false;
      let cdvDone = false;

      const timeout = setTimeout(() => { cleanup(); reject(new Error(`Timeout: ${symbol}`)); }, 35000);

      function cleanup() {
        clearTimeout(timeout);
        const idx = messageHandlers.indexOf(handler);
        if (idx >= 0) messageHandlers.splice(idx, 1);
      }

      function tryResolve() {
        if (seriesDone && cvdDone && cdvDone) {
          cleanup();
          activeStudies = [cvdStudyId, cdvStudyId];
          resolve({ bars, meta, cvd, cdv });
        }
      }

      function handler(frames: ParsedFrame[]) {
        for (const frame of frames) {
          if (frame.type !== "message") continue;
          const msg = frame.data;

          if (msg.m === "symbol_resolved" && msg.p[1] === resolveId) {
            const info = msg.p[2] as any;
            meta = {
              name: info.name || "",
              fullName: info.full_name || "",
              exchange: info.exchange || "",
              description: info.description || "",
              pricescale: info.pricescale || 100,
            };
          }

          if (msg.m === "symbol_error") {
            cleanup();
            reject(new Error(`Symbol error: ${symbol} — ${msg.p[2]}`));
            return;
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.sds_1?.s) {
            for (const c of (msg.p[1] as any).sds_1.s) {
              bars.push({ t: c.v[0], o: c.v[1], h: c.v[2], l: c.v[3], c: c.v[4], v: c.v[5] });
            }
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.[cvdStudyId]?.st) {
            for (const p of (msg.p[1] as any)[cvdStudyId].st) {
              cvd.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
            }
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.[cdvStudyId]?.st) {
            for (const p of (msg.p[1] as any)[cdvStudyId].st) {
              cdv.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
            }
          }

          if (msg.m === "series_completed" && !seriesDone) {
            seriesDone = true;
            send(msgCreateStudy(chartSession, cvdStudyId, "sds_1", "Script@tv-scripting-101!", cvdInputs));
            send(msgCreateStudy(chartSession, cdvStudyId, "sds_1", "Script@tv-scripting-101!", cdvInputs));
          }

          if (msg.m === "study_completed" && msg.p[1] === cvdStudyId) { cvdDone = true; tryResolve(); }
          if (msg.m === "study_completed" && msg.p[1] === cdvStudyId) { cdvDone = true; tryResolve(); }

          if (msg.m === "study_error") {
            const failedId = msg.p[1];
            if (failedId === cvdStudyId || failedId === cdvStudyId) {
              cleanup();
              reject(new Error(`Study ${failedId} failed for ${symbol}: ${msg.p[2]}`));
              return;
            }
          }
        }
      }

      messageHandlers.push(handler);
      send(msgResolveSymbol(chartSession, resolveId, symbol));
      if (isFirstSeries) {
        send(msgCreateSeries(chartSession, "sds_1", turnaroundId, resolveId, timeframe, count));
        isFirstSeries = false;
      } else {
        send(msgModifySeries(chartSession, "sds_1", turnaroundId, resolveId, timeframe));
      }
      symbolIndex++;
    });
  }

  return {
    fetch,
    close: () => ws.close(),
    get isOpen() { return ws.readyState === WebSocket.OPEN; },
  };
}
