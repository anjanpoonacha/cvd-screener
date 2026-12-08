/**
 * Fetch PFC with CORRECT CVD settings matching the TradingView UI:
 *   Anchor period = 3M
 *   Use custom timeframe = true
 *   Timeframe = 5 (5 minutes)
 *
 * Fetches multiple configs to compare.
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
  barCount: number;
  anchor: string;        // in_0 — Anchor period
  customTf: boolean;     // in_2 — Use custom timeframe
  intrabarTf: string;    // in_3 — Timeframe (intrabar resolution)
}

const configs: FetchConfig[] = [
  // Your actual TradingView settings on a daily chart
  { label: "1D_anchor3M_5m",   chartTimeframe: "1D",  barCount: 1000, anchor: "3M",  customTf: true,  intrabarTf: "5" },
  // What we were using before (broken defaults)
  { label: "1D_anchor1D_noTf", chartTimeframe: "1D",  barCount: 1000, anchor: "1D",  customTf: false, intrabarTf: "1" },
  // 4h chart with your settings
  { label: "4h_anchor3M_5m",   chartTimeframe: "240", barCount: 1000, anchor: "3M",  customTf: true,  intrabarTf: "5" },
  // 188m chart with your settings
  { label: "188m_anchor3M_5m", chartTimeframe: "188", barCount: 1000, anchor: "3M",  customTf: true,  intrabarTf: "5" },
];

async function fetchWithConfig(config: FetchConfig) {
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

  const cvdInputs = structuredClone(baseCvdInputs);
  cvdInputs["in_0"] = { v: config.anchor, f: true, t: "resolution" };
  cvdInputs["in_2"] = { v: config.customTf, f: true, t: "bool" };
  cvdInputs["in_3"] = { v: config.intrabarTf, f: true, t: "resolution" };

  console.log(`  CVD inputs override: anchor=${config.anchor}, customTf=${config.customTf}, intrabar=${config.intrabarTf}`);

  let bars: Bar[] = [];
  let cvd: CVDPoint[] = [];
  let meta: SymbolMeta | null = null;
  let seriesDone = false;

  const result = await new Promise<{ bars: Bar[]; cvd: CVDPoint[]; meta: SymbolMeta | null }>((resolve, reject) => {
    const timeout = setTimeout(() => {
      console.log(`  ⏰ ${config.label}: timeout with ${bars.length} bars, ${cvd.length} CVD`);
      resolve({ bars, cvd, meta });
    }, 45000);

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
        }

        if ((msg.m === "timescale_update" || msg.m === "du") && (msg.p[1] as any)?.st_cvd?.st) {
          for (const p of (msg.p[1] as any).st_cvd.st)
            cvd.push({ t: p.v[0], o: p.v[1], h: p.v[2], l: p.v[3], c: p.v[4] });
        }

        if (msg.m === "series_completed" && !seriesDone) {
          seriesDone = true;
          send(msgCreateStudy(cs, "st_cvd", "sds_1", "Script@tv-scripting-101!", cvdInputs));
        }

        if (msg.m === "study_completed" && msg.p[1] === "st_cvd") { clearTimeout(timeout); resolve({ bars, cvd, meta }); }
        if (msg.m === "study_error" && msg.p[1] === "st_cvd") {
          console.error(`  ❌ CVD study error: ${JSON.stringify(msg.p[2])}`);
          clearTimeout(timeout); resolve({ bars, cvd, meta });
        }
      }
    });

    send(msgResolveSymbol(cs, "sym_0", symbol));
    send(msgCreateSeries(cs, "sds_1", "s0", "sym_0", config.chartTimeframe, config.barCount));
  });

  ws.close();

  function dedup<T extends { t: number }>(arr: T[]): T[] {
    const seen = new Set<number>();
    return arr.filter(p => { if (seen.has(p.t)) return false; seen.add(p.t); return true; });
  }
  result.bars = dedup(result.bars).sort((a, b) => a.t - b.t);
  result.cvd = dedup(result.cvd).sort((a, b) => a.t - b.t);
  return result;
}

const allResults: Record<string, any> = {};

for (const config of configs) {
  console.log(`\n📡 ${config.label}: chart=${config.chartTimeframe}, anchor=${config.anchor}, customTf=${config.customTf}, intrabar=${config.intrabarTf}`);
  try {
    const r = await fetchWithConfig(config);
    allResults[config.label] = { ...r, config };
    console.log(`   ✅ ${r.bars.length} bars, ${r.cvd.length} CVD points`);
    if (r.bars.length > 0) {
      const from = new Date(r.bars[0].t * 1000).toISOString().slice(0, 16);
      const to = new Date(r.bars[r.bars.length - 1].t * 1000).toISOString().slice(0, 16);
      console.log(`   📅 ${from} → ${to}`);
    }
    if (r.cvd.length > 0) {
      console.log(`   CVD last 5: ${r.cvd.slice(-5).map(p => p.c.toFixed(0)).join(", ")}`);
    }
  } catch (err: any) {
    console.error(`   ❌ ${err.message}`);
  }
  await new Promise(r => setTimeout(r, 500));
}

// Compare correct vs broken settings on daily chart
const correct = allResults["1D_anchor3M_5m"];
const broken = allResults["1D_anchor1D_noTf"];

if (correct?.cvd?.length && broken?.cvd?.length) {
  console.log("\n" + "=".repeat(90));
  console.log("COMPARISON: CORRECT (3M anchor, 5m intrabar) vs BROKEN (1D anchor, no custom TF)");
  console.log("=".repeat(90));

  const mapC = new Map<number, number>(correct.cvd.map((p: CVDPoint) => [p.t, p.c]));
  const mapB = new Map<number, number>(broken.cvd.map((p: CVDPoint) => [p.t, p.c]));

  console.log(`${"Date".padEnd(12)} ${"CORRECT(3M/5m)".padStart(15)} ${"BROKEN(1D/no)".padStart(15)} ${"Same?".padStart(8)}`);
  const last20 = correct.cvd.slice(-20);
  let diffCount = 0;
  for (const p of last20) {
    const dt = new Date(p.t * 1000).toISOString().slice(0, 10);
    const vc = p.c;
    const vb = mapB.get(p.t);
    const same = vb !== undefined && Math.abs(vc - vb) < 1;
    if (!same) diffCount++;
    console.log(`${dt}  ${vc.toFixed(0).padStart(15)} ${(vb !== undefined ? vb.toFixed(0) : "N/A").padStart(15)} ${same ? "  ✓" : "  ✗ DIFF"}`);
  }
  console.log(`\n${diffCount > 0 ? `🎯 ${diffCount}/20 values DIFFER — settings matter!` : "⚠️  All identical — settings had no effect"}`);
}

// Save
const outData: Record<string, any> = {};
for (const [label, r] of Object.entries(allResults) as [string, any][]) {
  outData[label] = {
    config: r.config,
    barCount: r.bars.length,
    cvdCount: r.cvd.length,
    dateRange: r.bars.length > 0 ? {
      from: new Date(r.bars[0].t * 1000).toISOString().slice(0, 10),
      to: new Date(r.bars[r.bars.length - 1].t * 1000).toISOString().slice(0, 10),
    } : null,
    bars: r.bars,
    cvd: r.cvd,
  };
}
await Bun.write("./output/NSE_PFC-corrected.json", JSON.stringify(outData, null, 2));
console.log("\n💾 Saved to output/NSE_PFC-corrected.json");
