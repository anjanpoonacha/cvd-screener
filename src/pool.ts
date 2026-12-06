/**
 * Fast parallel WebSocket pool for TradingView — v3 burst pipeline.
 *
 * Architecture:
 * - N parallel WebSocket connections (auto-discovered, max before 429)
 * - Each connection has K chart sessions (burst depth), each with its own series + 2 studies
 * - All K symbols fire simultaneously on connect — no sequential waiting
 * - When a slot completes, the next symbol immediately takes over via modify_series
 *
 * This is a hybrid: parallel connections × parallel sessions × pipelined modify.
 */

import { WebSocket } from "ws";
import type { Bar, CVDPoint, SymbolMeta, FetchResult } from "./types";
import {
  encodeFrame, parseFrame, genSessionId,
  msgSetAuth, msgCreateChartSession, msgResolveSymbol,
  msgCreateSeries, msgModifySeries, msgCreateStudy,
  type ParsedFrame,
} from "./protocol";

const PRO_URL = "wss://prodata.tradingview.com/socket.io/websocket?from=chart/&type=chart";
const WS_HEADERS = {
  Origin: "https://www.tradingview.com",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
};

export interface PoolConfig {
  concurrency: number;    // parallel WebSocket connections
  slotsPerWorker: number; // chart sessions per connection (burst depth)
  timeframe: string;
  barCount: number;
  cvdInputs: Record<string, unknown>;
  cdvInputs: Record<string, unknown>;
}

export interface Pool {
  fetchAll(symbols: string[], onResult: (sym: string, result: FetchResult | null, error: string | null) => void): Promise<void>;
  warmup(): Promise<void>;
  close(): void;
  readonly workerCount: number;
}

interface Slot {
  cvdSession: string;
  cdvSession: string;
  cvdStudyCreated: boolean;
  cdvStudyCreated: boolean;
  symbolIdx: number; // how many symbols have been resolved on this slot
}

interface Worker {
  ws: WebSocket;
  slots: Slot[];
  handlers: Array<(frames: ParsedFrame[]) => void>;
  send: (msg: object) => void;
}

async function createWorker(authToken: string, slotCount: number): Promise<Worker> {
  const ws = new WebSocket(PRO_URL, { headers: WS_HEADERS });
  const handlers: Array<(frames: ParsedFrame[]) => void> = [];

  const slots: Slot[] = [];
  for (let i = 0; i < slotCount; i++) {
    slots.push({
      cvdSession: genSessionId("cs_"),
      cdvSession: genSessionId("cs_"),
      cvdStudyCreated: false,
      cdvStudyCreated: false,
      symbolIdx: 0,
    });
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Connection timeout")), 10000);
    ws.on("error", (err) => { clearTimeout(timeout); reject(err); });
    ws.on("message", (raw: Buffer) => {
      const frames = parseFrame(raw.toString());
      for (const frame of frames) {
        if (frame.type === "heartbeat") { ws.send(frame.raw); continue; }
        if (frame.type === "session") {
          ws.send(encodeFrame(msgSetAuth(authToken)));
          for (const slot of slots) {
            ws.send(encodeFrame(msgCreateChartSession(slot.cvdSession)));
            ws.send(encodeFrame(msgCreateChartSession(slot.cdvSession)));
          }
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
    for (const handler of handlers) handler(frames);
  });

  const send = (msg: object) => ws.send(encodeFrame(msg));
  return { ws, slots, handlers, send };
}

function fetchOnSlot(
  w: Worker,
  slot: Slot,
  symbol: string,
  timeframe: string,
  barCount: number,
  cvdInputs: Record<string, unknown>,
  cdvInputs: Record<string, unknown>,
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    const idx = slot.symbolIdx++;
    const isFirst = idx === 0;
    const resolveId = `sym_${idx}`;
    const cdvResolveId = `csym_${idx}`;

    let bars: Bar[] = [];
    let cvd: CVDPoint[] = [];
    let cdv: CVDPoint[] = [];
    let meta: SymbolMeta | null = null;
    let cvdSeriesDone = false;
    let cdvSeriesDone = false;
    let cvdStudyDone = false;
    let cdvStudyDone = false;
    let resolved = false;

    const timeout = setTimeout(() => {
      if (resolved) return;
      resolved = true;
      cleanup();
      if (bars.length > 0 || cvd.length > 0 || cdv.length > 0) {
        resolve({ bars, meta, cvd, cdv });
      } else {
        reject(new Error(`Timeout: ${symbol}`));
      }
    }, 12000);

    let lastActivity = Date.now();
    const stallCheck = setInterval(() => {
      if (resolved) return;
      if (Date.now() - lastActivity > 4000) {
        if (!cvdSeriesDone) { cvdSeriesDone = true; cvdStudyDone = true; }
        if (!cdvSeriesDone) { cdvSeriesDone = true; cdvStudyDone = true; }
        tryResolve();
      }
    }, 500);

    function cleanup() {
      clearTimeout(timeout);
      clearInterval(stallCheck);
      const i = w.handlers.indexOf(handler);
      if (i >= 0) w.handlers.splice(i, 1);
    }

    function tryResolve() {
      if (resolved) return;
      if (cvdSeriesDone && cdvSeriesDone && cvdStudyDone && cdvStudyDone) {
        resolved = true;
        cleanup();
        resolve({ bars, meta, cvd, cdv });
      }
    }

    function handler(frames: ParsedFrame[]) {
      for (const frame of frames) {
        if (frame.type !== "message" || resolved) continue;
        const msg = frame.data;
        const session = msg.p[0] as string;

        // --- CVD session ---
        if (session === slot.cvdSession) {
          lastActivity = Date.now();

          if (msg.m === "symbol_resolved" && msg.p[1] === resolveId) {
            const info = msg.p[2] as any;
            if (!meta) {
              meta = {
                name: info.name || "",
                fullName: info.full_name || "",
                exchange: info.exchange || "",
                description: info.description || "",
                pricescale: info.pricescale || 100,
              };
            }
          }

          if (msg.m === "symbol_error") {
            cvdSeriesDone = true;
            cvdStudyDone = true;
            tryResolve();
            continue;
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.sds_1?.s) {
            for (const c of (msg.p[1] as any).sds_1.s) {
              bars.push({ t: c.v[0], o: c.v[1], h: c.v[2], l: c.v[3], c: c.v[4], v: c.v[5] });
            }
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.st_cvd?.st) {
            for (const p of (msg.p[1] as any).st_cvd.st) {
              cvd.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
            }
          }

          if (msg.m === "series_completed" && !cvdSeriesDone) {
            cvdSeriesDone = true;
            if (!slot.cvdStudyCreated) {
              slot.cvdStudyCreated = true;
              w.send(msgCreateStudy(slot.cvdSession, "st_cvd", "sds_1", "Script@tv-scripting-101!", cvdInputs));
            }
          }

          if (msg.m === "study_completed" && msg.p[1] === "st_cvd") {
            cvdStudyDone = true;
            tryResolve();
          }

          if (msg.m === "study_error" && msg.p[1] === "st_cvd") {
            cvdStudyDone = true;
            tryResolve();
            continue;
          }
        }

        // --- CDV session ---
        if (session === slot.cdvSession) {
          lastActivity = Date.now();

          if (msg.m === "symbol_error") {
            cdvSeriesDone = true;
            cdvStudyDone = true;
            tryResolve();
            continue;
          }

          if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.st_cdv?.st) {
            for (const p of (msg.p[1] as any).st_cdv.st) {
              cdv.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
            }
          }

          if (msg.m === "series_completed" && !cdvSeriesDone) {
            cdvSeriesDone = true;
            if (!slot.cdvStudyCreated) {
              slot.cdvStudyCreated = true;
              w.send(msgCreateStudy(slot.cdvSession, "st_cdv", "sds_1", "Script@tv-scripting-101!", cdvInputs));
            }
          }

          if (msg.m === "study_completed" && msg.p[1] === "st_cdv") {
            cdvStudyDone = true;
            tryResolve();
          }

          if (msg.m === "study_error" && msg.p[1] === "st_cdv") {
            cdvStudyDone = true;
            tryResolve();
            continue;
          }
        }
      }
    }

    w.handlers.push(handler);

    w.send(msgResolveSymbol(slot.cvdSession, resolveId, symbol));
    w.send(msgResolveSymbol(slot.cdvSession, cdvResolveId, symbol));

    if (isFirst) {
      w.send(msgCreateSeries(slot.cvdSession, "sds_1", `s${idx}`, resolveId, timeframe, barCount));
      w.send(msgCreateSeries(slot.cdvSession, "sds_1", `s${idx}`, cdvResolveId, timeframe, barCount));
    } else {
      w.send(msgModifySeries(slot.cvdSession, "sds_1", `s${idx}`, resolveId, timeframe));
      w.send(msgModifySeries(slot.cdvSession, "sds_1", `s${idx}`, cdvResolveId, timeframe));
    }
  });
}

export async function createPool(authToken: string, config: PoolConfig): Promise<Pool> {
  const { concurrency, slotsPerWorker, timeframe, barCount, cvdInputs, cdvInputs } = config;

  const workers: Worker[] = [];
  for (let i = 0; i < concurrency; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 100));
    try {
      workers.push(await createWorker(authToken, slotsPerWorker));
    } catch (err: any) {
      if (err.message?.includes("429")) {
        console.warn(`  ⚠️  Connection ${i + 1} rate-limited, using ${workers.length} workers`);
        break;
      }
      throw err;
    }
  }

  const totalSlots = workers.reduce((sum, w) => sum + w.slots.length, 0);

  // Warm up: create studies on all slots with a quick symbol
  async function warmup(): Promise<void> {
    const warmSym = "NSE:RELIANCE";
    await Promise.all(
      workers.flatMap(w => w.slots.map(slot =>
        fetchOnSlot(w, slot, warmSym, timeframe, barCount, cvdInputs, cdvInputs).catch(() => {})
      ))
    );
  }

  async function fetchAll(
    symbols: string[],
    onResult: (sym: string, result: FetchResult | null, error: string | null) => void,
  ): Promise<void> {
    // Flatten all slots across all workers
    const allSlots: { worker: Worker; slot: Slot }[] = [];
    for (const w of workers) {
      for (const s of w.slots) {
        allSlots.push({ worker: w, slot: s });
      }
    }

    // Distribute symbols round-robin across slots
    const slotQueues: string[][] = allSlots.map(() => []);
    for (let i = 0; i < symbols.length; i++) {
      slotQueues[i % allSlots.length].push(symbols[i]);
    }

    // Each slot processes its queue sequentially, but all slots run in parallel
    await Promise.all(
      allSlots.map(async ({ worker, slot }, si) => {
        for (const sym of slotQueues[si]) {
          try {
            const result = await fetchOnSlot(worker, slot, sym, timeframe, barCount, cvdInputs, cdvInputs);
            onResult(sym, result, null);
          } catch (err: any) {
            onResult(sym, null, err.message);
          }
        }
      })
    );
  }

  function close() {
    for (const w of workers) w.ws.close();
  }

  return { fetchAll, warmup, close, get workerCount() { return workers.length; } };
}
