/**
 * CVD Screener — fast parallel scan of NSE stocks.
 *
 * Reports raw CVD/CDV data at multiple timeframes. No trend classification —
 * the data speaks for itself.
 *
 * Usage:
 *   bun src/scan.ts                           # default 40 stocks
 *   bun src/scan.ts --symbols stocks.txt      # custom file
 *   bun src/scan.ts --screen ppc              # MarketInOut screener
 *   bun src/scan.ts --concurrency 8           # parallel connections (default 7)
 */

import { getAuthToken, getCVDInputs, getCDVInputs } from "./auth";
import { createPool } from "./pool";
import { analyze } from "./analyze";
import { DEFAULT_SYMBOLS } from "./symbols";
import { fetchScreen } from "./marketinout";
import type { CVDAnalysis } from "./types";

const args = process.argv.slice(2);
const symbolsFile = args.includes("--symbols") ? args[args.indexOf("--symbols") + 1] : null;
const screenArg = args.includes("--screen") ? args[args.indexOf("--screen") + 1] : null;
const concurrency = args.includes("--concurrency")
  ? parseInt(args[args.indexOf("--concurrency") + 1]) : 7;
const slots = args.includes("--slots")
  ? parseInt(args[args.indexOf("--slots") + 1]) : 1;

let symbols = DEFAULT_SYMBOLS;

if (screenArg) {
  console.log(`\n📡 Fetching MarketInOut screen: ${screenArg}...`);
  const stocks = await fetchScreen(screenArg);
  symbols = stocks.map(s => s.symbol);
  console.log(`   ${stocks.length} stocks from screener`);
} else if (symbolsFile) {
  const text = await Bun.file(symbolsFile).text();
  symbols = text.split("\n").map(s => s.trim()).filter(s => s && !s.startsWith("#"));
}

console.log(`\n🔍 CVD Screener — ${symbols.length} stocks, ${concurrency}×${slots} slots`);
console.log("─".repeat(90));

const t0 = performance.now();

const token = await getAuthToken();
console.log(`✅ Auth token acquired`);

const [cvdInputs, cdvInputs] = await Promise.all([getCVDInputs(), getCDVInputs()]);
console.log(`✅ Indicator scripts loaded`);

const pool = await createPool(token, {
  concurrency,
  slotsPerWorker: slots,
  timeframe: "1D",
  barCount: 120,
  cvdInputs,
  cdvInputs,
});
console.log(`✅ ${pool.workerCount} connections × ${slots} slots = ${pool.workerCount * slots} parallel lanes\n`);

const results: CVDAnalysis[] = [];
let errors = 0;
let done = 0;

function fmtPct(v: number, width = 4): string {
  const s = (v * 100).toFixed(0);
  return s.padStart(width);
}

function fmtLvl(v: number): string {
  if (v > 0.3) return "▲▲";
  if (v > 0.1) return "▲ ";
  if (v > -0.1) return "── ";
  if (v > -0.3) return "▼ ";
  return "▼▼";
}

function fmtPrice(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

await pool.fetchAll(symbols, (sym, data, error) => {
  done++;
  const pct = ((done / symbols.length) * 100).toFixed(0);

  if (error) {
    console.error(`  ❌ ${sym}: ${error}`);
    errors++;
    return;
  }

  if (!data) return;

  const a = analyze(sym, data.bars, data.cvd, data.cdv, data.meta?.description || "");
  results.push(a);

  console.log(
    `  [${pct.padStart(3)}%] ${sym.padEnd(20)} ₹${a.price.toFixed(0).padStart(7)} | ` +
    `CVD ${fmtPct(a.cvdMono10d)}% ${fmtLvl(a.cvdLevel40d)} | ` +
    `CDV ${fmtPct(a.cdvMono10d)}% ${fmtLvl(a.cdvLevel40d)} | ` +
    `Δ20d ${fmtPrice(a.priceChange20d)}`
  );
});

pool.close();

const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
const perSec = (results.length / parseFloat(elapsed)).toFixed(1);

console.log("\n" + "═".repeat(90));
console.log(`⏱️  ${elapsed}s total | ${perSec} stocks/sec | ${results.length} ok, ${errors} errors`);

// --- Group by pattern ---
// Sort by combined CVD+CDV level (40d) to surface strongest accumulation/distribution
const sorted = [...results].sort((a, b) =>
  (b.cvdLevel40d + b.cdvLevel40d) - (a.cvdLevel40d + a.cdvLevel40d)
);

function printGroup(title: string, items: CVDAnalysis[]) {
  console.log(`\n${title} (${items.length}):`);
  if (items.length === 0) { console.log("   (none)"); return; }
  console.log("   " + "Symbol".padEnd(20) + "Price".padStart(8) + " │ " +
    "CVD 10d  20d  40d  60d │ CDV 10d  20d  40d  60d │ " +
    "Δ5d    Δ10d   Δ20d");
  console.log("   " + "─".repeat(95));
  for (const r of items) {
    console.log(
      `   ${r.symbol.padEnd(20)}${("₹" + r.price.toFixed(0)).padStart(8)} │ ` +
      `${fmtPct(r.cvdMono10d)}% ${fmtLvl(r.cvdLevel20d)} ${fmtLvl(r.cvdLevel40d)} ${fmtLvl(r.cvdLevel60d)} │ ` +
      `${fmtPct(r.cdvMono10d)}% ${fmtLvl(r.cdvLevel20d)} ${fmtLvl(r.cdvLevel40d)} ${fmtLvl(r.cdvLevel60d)} │ ` +
      `${fmtPrice(r.priceChange5d).padStart(6)} ${fmtPrice(r.priceChange10d).padStart(6)} ${fmtPrice(r.priceChange20d).padStart(6)}`
    );
  }
}

// Strong accumulation: both CVD and CDV level40d positive
const accumulating = sorted.filter(r => r.cvdLevel40d > 0.1 && r.cdvLevel40d > 0.02);
// Strong distribution: both negative
const distributing = sorted.filter(r => r.cvdLevel40d < -0.1 && r.cdvLevel40d < -0.02).reverse();
// Divergence: price up 5%+ but CVD level40d negative
const bearDiv = sorted.filter(r => r.priceChange20d > 5 && r.cvdLevel40d < -0.05);
// Divergence: price down but CVD level40d positive
const bullDiv = sorted.filter(r => r.priceChange20d < -2 && r.cvdLevel40d > 0.1);

printGroup("🟢 ACCUMULATION (CVD ▲ + CDV ▲ over 40d)", accumulating);
printGroup("🔴 DISTRIBUTION (CVD ▼ + CDV ▼ over 40d)", distributing);
printGroup("🐂 BULLISH DIVERGENCE (Price ↓ but CVD ▲ 40d)", bullDiv);
printGroup("🐻 BEARISH DIVERGENCE (Price ↑ but CVD ▼ 40d)", bearDiv);

console.log(`\n📊 ${results.length} scanned, ${errors} errors`);

const outDir = "./output";
await Bun.$`mkdir -p ${outDir}`;
const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
await Bun.write(`${outDir}/scan-${ts}.json`, JSON.stringify(results, null, 2));
console.log(`💾 Saved to output/scan-${ts}.json\n`);
