/**
 * Fetch PFC with CVD at multiple chart timeframes and proper intrabar resolution.
 *
 * Tests:
 *   1D chart  + 5m intrabar  (real intrabar delta — the correct way)
 *   4h chart  + 5m intrabar
 *   188m chart + 5m intrabar  (CC method)
 *
 * Also fetches the broken default (1D chart + 1D intrabar) for comparison.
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

const PRO_URL = "wss://prodata.tradingview.com/socket.io/websocket?from=chart/&type=chart";
const WS_HEADERS = {
  Origin: "https://www.tradingview.com",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
};

const token = await getAuthToken();
const baseCvdInputs = await getCVDInputs();

interface FetchConfig {
  label: string;
  chartTimeframe: string;
  intrabarResolution: string;
  barCount: number;
}

const configs: FetchConfig[] = [
  { label: "1D_5m",    chartTimeframe: "1D",  intrabarResolution: "5",    barCount: 1000 },
  { label: "1D_1D",    chartTimeframe: "1D",  intrabarResolution: "1D",   barCount: 1000 },  // broken default
  { label: "4h_5m",    chartTimeframe: "240",  intrabarResolution: "5",   barCount: 1000 },
  { label: "188m_5m",  chartTimeframe: "188", intrabarResolution: "5",    barCount: 1000 },
];

async function fetchWithConfig(config: FetchConfig): Promise<{ bars: Bar[]; cvd: CVDPoint[]; meta: SymbolMeta | null }> {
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

  // Override intrabar resolution in CVD inputs
  const cvdInputs = structuredClone(baseCvdInputs);
  cvdInputs["in_0"] = { v: config.intrabarResolution, f: true, t: "resolution" };

  const bars: Bar[] = [];
  const cvd: CVDPoint[] = [];
  let meta: SymbolMeta | null = null;
  let seriesDone = false;

  const result = await new Promise<{ bars: Bar[]; cvd: CVDPoint[]; meta: SymbolMeta | null }>((resolve, reject) => {
    const timeout = setTimeout(() => {
      console.log(`  ⏰ ${config.label}: timeout with ${bars.length} bars, ${cvd.length} CVD points`);
      resolve({ bars, cvd, meta });
    }, 45000);

    ws.on("message", (raw: Buffer) => {
      const frames = parseFrame(raw.toString());
      for (const frame of frames) {
        if (frame.type === "heartbeat") { ws.send(frame.raw); continue; }
        if (frame.type !== "message") continue;
        const msg = frame.data;

        if (msg.m === "symbol_resolved") {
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
          clearTimeout(timeout);
          reject(new Error(`Symbol error: ${msg.p[2]}`));
          return;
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

        if (msg.m === "series_completed" && !seriesDone) {
          seriesDone = true;
          send(msgCreateStudy(cs, "st_cvd", "sds_1", "Script@tv-scripting-101!", cvdInputs));
        }

        if (msg.m === "study_completed" && msg.p[1] === "st_cvd") {
          clearTimeout(timeout);
          resolve({ bars, cvd, meta });
        }

        if (msg.m === "study_error" && msg.p[1] === "st_cvd") {
          console.error(`  ❌ ${config.label} CVD study error: ${JSON.stringify(msg.p[2])}`);
          clearTimeout(timeout);
          resolve({ bars, cvd, meta });
        }
      }
    });

    send(msgResolveSymbol(cs, "sym_0", symbol));
    send(msgCreateSeries(cs, "sds_1", "s0", "sym_0", config.chartTimeframe, config.barCount));
  });

  ws.close();

  // Dedup + sort
  function dedup<T extends { t: number }>(arr: T[]): T[] {
    const seen = new Set<number>();
    return arr.filter(p => { if (seen.has(p.t)) return false; seen.add(p.t); return true; });
  }
  result.bars = dedup(result.bars).sort((a, b) => a.t - b.t);
  result.cvd = dedup(result.cvd).sort((a, b) => a.t - b.t);

  return result;
}

// Fetch all configs sequentially (to avoid rate limiting)
const allResults: Record<string, { bars: Bar[]; cvd: CVDPoint[]; meta: SymbolMeta | null }> = {};

for (const config of configs) {
  console.log(`\n📡 Fetching ${config.label}: chart=${config.chartTimeframe}, intrabar=${config.intrabarResolution}, bars=${config.barCount}...`);
  try {
    const result = await fetchWithConfig(config);
    allResults[config.label] = result;
    console.log(`   ✅ ${result.bars.length} bars, ${result.cvd.length} CVD points`);
    if (result.bars.length > 0) {
      const from = new Date(result.bars[0].t * 1000).toISOString().slice(0, 10);
      const to = new Date(result.bars[result.bars.length - 1].t * 1000).toISOString().slice(0, 10);
      console.log(`   📅 ${from} → ${to}`);
    }
    // Check CVD values to see if they differ from 1D default
    if (result.cvd.length > 0) {
      const last5 = result.cvd.slice(-5);
      console.log(`   CVD last 5 close values: ${last5.map(p => p.c.toFixed(0)).join(", ")}`);
      
      // Check if CVD has real OHLC spread or is degenerate
      const spreads = result.cvd.slice(-20).map(p => Math.abs(p.h - p.l));
      const avgSpread = spreads.reduce((a, b) => a + b, 0) / spreads.length;
      const absVals = result.cvd.slice(-20).map(p => Math.abs(p.c));
      const avgAbs = absVals.reduce((a, b) => a + b, 0) / absVals.length;
      console.log(`   CVD OHLC spread (last 20): avg=${avgSpread.toFixed(0)}, vs avg |close|=${avgAbs.toFixed(0)}`);
    }
  } catch (err: any) {
    console.error(`   ❌ ${config.label} failed: ${err.message}`);
  }
  // Small delay between connections
  await new Promise(r => setTimeout(r, 500));
}

// Save all data
const outPath = `./output/NSE_PFC-multiframe.json`;
const output: Record<string, any> = {};
for (const [label, result] of Object.entries(allResults)) {
  output[label] = {
    barCount: result.bars.length,
    cvdCount: result.cvd.length,
    dateRange: result.bars.length > 0 ? {
      from: new Date(result.bars[0].t * 1000).toISOString().slice(0, 10),
      to: new Date(result.bars[result.bars.length - 1].t * 1000).toISOString().slice(0, 10),
    } : null,
    bars: result.bars,
    cvd: result.cvd,
  };
}
await Bun.write(outPath, JSON.stringify(output, null, 2));
console.log(`\n💾 All data saved to ${outPath}`);

// Compare CVD values between 1D_5m and 1D_1D
const d5m = allResults["1D_5m"];
const d1d = allResults["1D_1D"];
if (d5m && d1d && d5m.cvd.length > 0 && d1d.cvd.length > 0) {
  console.log("\n" + "=".repeat(80));
  console.log("COMPARISON: CVD with 5m intrabar vs 1D intrabar (last 20 days)");
  console.log("=".repeat(80));
  
  const map5m = new Map(d5m.cvd.map(p => [p.t, p]));
  const map1d = new Map(d1d.cvd.map(p => [p.t, p]));
  
  const last20_5m = d5m.cvd.slice(-20);
  console.log(`${"Date".padEnd(12)} ${"5m-intrabar".padStart(14)} ${"1D-intrabar".padStart(14)} ${"Diff".padStart(14)}`);
  for (const p of last20_5m) {
    const dt = new Date(p.t * 1000).toISOString().slice(0, 10);
    const v1d = map1d.get(p.t);
    const v1dStr = v1d ? v1d.c.toFixed(0) : "N/A";
    const diff = v1d ? (p.c - v1d.c).toFixed(0) : "N/A";
    console.log(`${dt}   ${p.c.toFixed(0).padStart(14)} ${v1dStr.padStart(14)} ${diff.toString().padStart(14)}`);
  }
}
