/**
 * CVD Screener — fast parallel scan of NSE stocks.
 *
 * Usage:
 *   bun src/scan.ts                           # default 40 stocks
 *   bun src/scan.ts --symbols stocks.txt      # custom file
 *   bun src/scan.ts --screen ppc-no-sma       # MarketInOut screener by name
 *   bun src/scan.ts --screen eed4a72303564710 # MarketInOut screener by API key
 *   bun src/scan.ts --rising                  # only rising CVD/CDV
 *   bun src/scan.ts --divergence              # only divergences
 *   bun src/scan.ts --concurrency 8           # parallel connections (default 7)
 */

import { getAuthToken, getCVDInputs, getCDVInputs } from "./auth";
import { createPool } from "./pool";
import { analyze } from "./analyze";
import { DEFAULT_SYMBOLS } from "./symbols";
import { fetchScreen, SCREENS } from "./marketinout";
import type { CVDAnalysis } from "./types";

const args = process.argv.slice(2);
const symbolsFile = args.includes("--symbols") ? args[args.indexOf("--symbols") + 1] : null;
const screenArg = args.includes("--screen") ? args[args.indexOf("--screen") + 1] : null;
const filterRising = args.includes("--rising");
const filterDivergence = args.includes("--divergence");
const concurrency = args.includes("--concurrency")
  ? parseInt(args[args.indexOf("--concurrency") + 1]) : 7;
const slots = args.includes("--slots")
  ? parseInt(args[args.indexOf("--slots") + 1]) : 1;

let symbols = DEFAULT_SYMBOLS;
let screenName = "";

if (screenArg) {
  const apiKey = (SCREENS as Record<string, string>)[screenArg] || screenArg;
  screenName = screenArg;
  console.log(`\n📡 Fetching MarketInOut screen: ${screenName}...`);
  const stocks = await fetchScreen(apiKey);
  symbols = stocks.map(s => s.symbol);
  console.log(`   ${stocks.length} stocks from screener`);
} else if (symbolsFile) {
  const text = await Bun.file(symbolsFile).text();
  symbols = text.split("\n").map(s => s.trim()).filter(s => s && !s.startsWith("#"));
}

console.log(`\n🔍 CVD Screener — ${symbols.length} stocks, ${concurrency}×${slots} slots`);
console.log("─".repeat(70));

const t0 = performance.now();

const token = await getAuthToken();
console.log(`✅ Auth token acquired`);

const [cvdInputs, cdvInputs] = await Promise.all([getCVDInputs(), getCDVInputs()]);
console.log(`✅ Indicator scripts loaded`);

const pool = await createPool(token, {
  concurrency,
  slotsPerWorker: slots,
  timeframe: "1D",
  barCount: 60,
  cvdInputs,
  cdvInputs,
});
console.log(`✅ ${pool.workerCount} connections × ${slots} slots = ${pool.workerCount * slots} parallel lanes\n`);

const results: CVDAnalysis[] = [];
let errors = 0;
let done = 0;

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

  const cvdIcon = a.cvdTrend === "rising" ? "🟢" : a.cvdTrend === "falling" ? "🔴" : "⚪";
  const cdvIcon = a.cdvTrend === "rising" ? "🟢" : a.cdvTrend === "falling" ? "🔴" : "⚪";
  const divIcon = a.divergence === "bullish" ? " 🐂" : a.divergence === "bearish" ? " 🐻" : "";

  console.log(
    `  [${pct.padStart(3)}%] ${sym.padEnd(20)} ₹${a.price.toFixed(0).padStart(7)} | ` +
    `CVD ${cvdIcon} ${(a.cvdMonotonicity10d * 100).toFixed(0).padStart(3)}% | ` +
    `CDV ${cdvIcon} ${(a.cdvMonotonicity10d * 100).toFixed(0).padStart(3)}% | ` +
    `Δ10d ${a.priceChange10d >= 0 ? "+" : ""}${a.priceChange10d.toFixed(1)}%${divIcon}`
  );
});

pool.close();

const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
const perSec = (results.length / parseFloat(elapsed)).toFixed(1);

// --- Summary ---
console.log("\n" + "═".repeat(70));
console.log(`⏱️  ${elapsed}s total | ${perSec} stocks/sec | ${results.length} ok, ${errors} errors`);

const rising = results.filter(r => r.cvdTrend === "rising" || r.cdvTrend === "rising");
const bullDiv = results.filter(r => r.divergence === "bullish");
const bearDiv = results.filter(r => r.divergence === "bearish");

if (!filterDivergence) {
  console.log(`\n🟢 RISING CVD/CDV (${rising.length}):`);
  if (rising.length === 0) console.log("   (none)");
  for (const r of rising.sort((a, b) => (b.cvdMonotonicity10d + b.cdvMonotonicity10d) - (a.cvdMonotonicity10d + a.cdvMonotonicity10d))) {
    const tags: string[] = [];
    if (r.cvdTrend === "rising") tags.push(`CVD ↑${(r.cvdMonotonicity10d * 100).toFixed(0)}%`);
    if (r.cdvTrend === "rising") tags.push(`CDV ↑${(r.cdvMonotonicity10d * 100).toFixed(0)}%`);
    console.log(`   ${r.symbol.padEnd(20)} ₹${r.price.toFixed(0).padStart(7)} | ${tags.join(" + ")} | Δ10d ${r.priceChange10d >= 0 ? "+" : ""}${r.priceChange10d.toFixed(1)}%`);
  }
}

if (!filterRising) {
  console.log(`\n🐂 BULLISH DIVERGENCE (${bullDiv.length}):`);
  if (bullDiv.length === 0) console.log("   (none)");
  for (const r of bullDiv) {
    console.log(`   ${r.symbol.padEnd(20)} ₹${r.price.toFixed(0).padStart(7)} | ${r.divergenceDetail}`);
  }

  console.log(`\n🐻 BEARISH DIVERGENCE (${bearDiv.length}):`);
  if (bearDiv.length === 0) console.log("   (none)");
  for (const r of bearDiv) {
    console.log(`   ${r.symbol.padEnd(20)} ₹${r.price.toFixed(0).padStart(7)} | ${r.divergenceDetail}`);
  }
}

console.log(`\n📊 ${results.length} scanned, ${errors} errors`);

const outDir = "./output";
await Bun.$`mkdir -p ${outDir}`;
const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
await Bun.write(`${outDir}/scan-${ts}.json`, JSON.stringify(results, null, 2));
console.log(`💾 Saved to output/scan-${ts}.json\n`);
