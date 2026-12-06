/**
 * Fetch price and quarterly anchored CVD for a symbol and chart timeframe.
 */

import { getAuthToken, getCVDInputs } from "./auth";
import {
  encodeFrame, parseFrame, genSessionId,
  msgSetAuth, msgCreateChartSession, msgResolveSymbol,
  msgCreateSeries, msgCreateStudy,
  type ParsedFrame,
} from "./protocol";
import { WebSocket } from "ws";
import type { Bar, CVDPoint, SymbolMeta } from "./types";

const symbol = process.argv[2] || "NSE:PFC";
const barCount = parseInt(process.argv[3] || "5000");
const timeframe = process.argv[4] || "188";
const intrabar = process.argv[5] || "5";
const outPath = process.argv[6] || `./output/${symbol.replace(":", "_")}-${timeframe}.json`;

const PRO_URL = "wss://prodata.tradingview.com/socket.io/websocket?from=chart/&type=chart";
const WS_HEADERS = {
  Origin: "https://www.tradingview.com",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
};

const token = await getAuthToken();
const baseCvdInputs = await getCVDInputs();

const cvdInputs = structuredClone(baseCvdInputs);
cvdInputs["in_0"] = { v: "3M", f: true, t: "resolution" };
cvdInputs["in_2"] = { v: true, f: true, t: "bool" };
cvdInputs["in_3"] = { v: intrabar, f: true, t: "resolution" };

console.log(`📡 Fetching ${barCount} bars of ${timeframe} chart + CVD (3M anchor, ${intrabar}m intrabar) for ${symbol}...`);

const ws = new WebSocket(PRO_URL, { headers: WS_HEADERS });
const cs = genSessionId("cs_");

await new Promise<void>((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error("Connection timeout")), 15000);
  ws.on("error", (err) => { clearTimeout(timeout); reject(err); });
  ws.on("message", (raw: Buffer) => {
    for (const frame of parseFrame(raw.toString())) {
      if (frame.type === "heartbeat") { ws.send(frame.raw); continue; }
      if (frame.type === "session") {
        ws.send(encodeFrame(msgSetAuth(token)));
        ws.send(encodeFrame(msgCreateChartSession(cs)));
        clearTimeout(timeout);
        resolve();
      }
    }
  });
});

const send = (msg: object) => ws.send(encodeFrame(msg));

let bars: Bar[] = [];
let cvd: CVDPoint[] = [];
let meta: SymbolMeta | null = null;
let seriesDone = false;

const result = await new Promise<{ bars: Bar[]; cvd: CVDPoint[]; meta: SymbolMeta | null }>((resolve, reject) => {
  const timeout = setTimeout(() => {
    console.log(`  ⏰ Timeout with ${bars.length} bars, ${cvd.length} CVD`);
    resolve({ bars, cvd, meta });
  }, 90000);

  ws.on("message", (raw: Buffer) => {
    for (const frame of parseFrame(raw.toString())) {
      if (frame.type === "heartbeat") { ws.send(frame.raw); continue; }
      if (frame.type !== "message") continue;
      const msg = frame.data;

      if (msg.m === "symbol_resolved") {
        const info = msg.p[2] as any;
        meta = { name: info.name || "", fullName: info.full_name || "", exchange: info.exchange || "", description: info.description || "", pricescale: info.pricescale || 100 };
      }
      if (msg.m === "symbol_error") { clearTimeout(timeout); reject(new Error(`Symbol error: ${msg.p[2]}`)); return; }

      if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.sds_1?.s) {
        for (const c of (msg.p[1] as any).sds_1.s)
          bars.push({ t: c.v[0], o: c.v[1], h: c.v[2], l: c.v[3], c: c.v[4], v: c.v[5] });
        console.log(`   ${bars.length} bars...`);
      }

      if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.st_cvd?.st) {
        for (const p of (msg.p[1] as any).st_cvd.st)
          cvd.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
        console.log(`   ${cvd.length} CVD points...`);
      }

      if (msg.m === "series_completed" && !seriesDone) {
        seriesDone = true;
        console.log(`   ✅ Series done (${bars.length} bars), requesting CVD...`);
        send(msgCreateStudy(cs, "st_cvd", "sds_1", "Script@tv-scripting-101!", cvdInputs));
      }

      if (msg.m === "study_completed" && msg.p[1] === "st_cvd") {
        console.log(`   ✅ CVD done (${cvd.length} points)`);
        clearTimeout(timeout);
        resolve({ bars, cvd, meta });
      }
      if (msg.m === "study_error" && msg.p[1] === "st_cvd") {
        console.error(`   ❌ CVD error: ${JSON.stringify(msg.p[2])}`);
        clearTimeout(timeout);
        resolve({ bars, cvd, meta });
      }
    }
  });

  send(msgResolveSymbol(cs, "sym_0", symbol));
  send(msgCreateSeries(cs, "sds_1", "s0", "sym_0", timeframe, barCount));
});

ws.close();

function dedup<T extends { t: number }>(arr: T[]): T[] {
  const seen = new Set<number>();
  return arr.filter(p => { if (seen.has(p.t)) return false; seen.add(p.t); return true; });
}
result.bars = dedup(result.bars).sort((a, b) => a.t - b.t);
result.cvd = dedup(result.cvd).sort((a, b) => a.t - b.t);
if (!result.bars.length) throw new Error(`No price bars returned for ${symbol}`);

const from = new Date(result.bars[0].t * 1000).toISOString().slice(0, 10);
const to = new Date(result.bars[result.bars.length - 1].t * 1000).toISOString().slice(0, 10);

const output = {
  symbol, chartTimeframe: timeframe,
  settings: { anchor: "3M", customTf: true, intrabar },
  barCount: result.bars.length, cvdCount: result.cvd.length,
  dateRange: { from, to },
  bars: result.bars, cvd: result.cvd,
};

await Bun.write(outPath, JSON.stringify(output, null, 2));
console.log(`\n💾 ${result.bars.length} bars + ${result.cvd.length} CVD → ${outPath}`);
console.log(`   Range: ${from} → ${to}`);
