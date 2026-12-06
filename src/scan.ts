/**
 * CVD Screener — fast parallel scan of NSE stocks.
 *
 * Reports raw CVD/CDV data at multiple timeframes.
 * Caches raw TradingView data per symbol per day — re-runs are instant.
 *
 * Usage:
 *   bun src/scan.ts                           # default 40 stocks
 *   bun src/scan.ts --symbols stocks.txt      # custom file
 *   bun src/scan.ts --screen ppc              # MarketInOut screener
 *   bun src/scan.ts --concurrency 8           # parallel connections (default 7)
 *   bun src/scan.ts --no-cache                # skip cache, force fresh fetch
 */

import { getAuthToken, getCVDInputs, getCDVInputs } from "./auth";
import { createPool } from "./pool";
import { analyze, classify } from "./analyze";
import { DEFAULT_SYMBOLS } from "./symbols";
import { fetchScreen } from "./marketinout";
import { getCached, setCached, getCachedCount, clearOldCache, closeCache } from "./cache";
import type { CVDAnalysis, FetchResult } from "./types";

const args = process.argv.slice(2);
const symbolsFile = args.includes("--symbols") ? args[args.indexOf("--symbols") + 1] : null;
const screenArg = args.includes("--screen") ? args[args.indexOf("--screen") + 1] : null;
const concurrency = args.includes("--concurrency")
  ? parseInt(args[args.indexOf("--concurrency") + 1]) : 7;
const slots = args.includes("--slots")
  ? parseInt(args[args.indexOf("--slots") + 1]) : 1;
const noCache = args.includes("--no-cache");

let symbols = DEFAULT_SYMBOLS;

if (screenArg) {
  const screenNames = screenArg.split(",").map(s => s.trim());
  console.log(`\n📡 Fetching ${screenNames.length} MarketInOut screen(s): ${screenNames.join(", ")}...`);
  const allSyms = new Set<string>();
  for (const name of screenNames) {
    const stocks = await fetchScreen(name);
    for (const s of stocks) allSyms.add(s.symbol);
    console.log(`   ${name}: ${stocks.length} stocks`);
  }
  symbols = [...allSyms];
  console.log(`   → ${symbols.length} unique after merge`);
} else if (symbolsFile) {
  const text = await Bun.file(symbolsFile).text();
  symbols = text.split("\n").map(s => s.trim()).filter(s => s && !s.startsWith("#"));
}

// --- Check cache ---
const results: CVDAnalysis[] = [];
let cachedHits = 0;
let toFetch: string[] = [];

if (noCache) {
  toFetch = symbols;
} else {
  for (const sym of symbols) {
    const cached = getCached(sym);
    if (cached) {
      const a = analyze(sym, cached.bars, cached.cvd, cached.cdv, cached.meta?.description || "");
      results.push(a);
      cachedHits++;
    } else {
      toFetch.push(sym);
    }
  }
}

const deleted = clearOldCache();

console.log(`\n🔍 CVD Screener — ${symbols.length} stocks`);
if (cachedHits > 0) console.log(`   💾 ${cachedHits} from cache, ${toFetch.length} to fetch`);
if (deleted > 0) console.log(`   🗑️  ${deleted} old cache entries cleaned`);
console.log("─".repeat(90));

const t0 = performance.now();

function fmtPct(v: number, width = 4): string {
  return (v * 100).toFixed(0).padStart(width);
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

function printResult(a: CVDAnalysis, pct: string, tag = "") {
  console.log(
    `  [${pct.padStart(3)}%] ${a.symbol.padEnd(20)} ₹${a.price.toFixed(0).padStart(7)} | ` +
    `CVD ${fmtPct(a.cvdMono10d)}% ${fmtLvl(a.cvdLevel40d)} | ` +
    `CDV ${fmtPct(a.cdvMono10d)}% ${fmtLvl(a.cdvLevel40d)} | ` +
    `Δ20d ${fmtPrice(a.priceChange20d)}${tag}`
  );
}

// Print cached results first
if (cachedHits > 0) {
  for (const a of results) {
    printResult(a, "💾", " 💾");
  }
}

// Fetch uncached
let errors = 0;

if (toFetch.length > 0) {
  const token = await getAuthToken();
  const [cvdInputs, cdvInputs] = await Promise.all([getCVDInputs(), getCDVInputs()]);

  const pool = await createPool(token, {
    concurrency,
    slotsPerWorker: slots,
    timeframe: "1D",
    barCount: 120,
    cvdInputs,
    cdvInputs,
  });
  console.log(`✅ ${pool.workerCount} connections × ${slots} slots = ${pool.workerCount * slots} lanes for ${toFetch.length} symbols\n`);

  let fetchDone = 0;

  await pool.fetchAll(toFetch, (sym, data, error) => {
    fetchDone++;
    const pct = (((cachedHits + fetchDone) / symbols.length) * 100).toFixed(0);

    if (error) {
      console.error(`  ❌ ${sym}: ${error}`);
      errors++;
      return;
    }

    if (!data) return;

    // Cache the raw data
    setCached(sym, data);

    const a = analyze(sym, data.bars, data.cvd, data.cdv, data.meta?.description || "");
    results.push(a);
    printResult(a, pct);
  });

  pool.close();
} else {
  console.log(`\n✅ All ${symbols.length} symbols served from cache\n`);
}

closeCache();

const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
const perSec = (results.length / parseFloat(elapsed)).toFixed(1);

console.log("\n" + "═".repeat(90));
console.log(`⏱️  ${elapsed}s total | ${cachedHits} cached + ${results.length - cachedHits} fetched | ${results.length} ok, ${errors} errors`);

// --- Group by signal ---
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

const classified = results.map(r => ({ ...r, tags: classify(r) }));

const bottoming = classified.filter(r => r.tags.includes("bottoming"))
  .sort((a, b) => b.cvdLevel20d - a.cvdLevel20d);
const accumulating = classified.filter(r => r.tags.includes("accumulation"))
  .sort((a, b) => (b.cvdLevel40d + b.cvdLevel60d) - (a.cvdLevel40d + a.cvdLevel60d));
const bullDiv = classified.filter(r => r.tags.includes("bull-div"))
  .sort((a, b) => a.priceChange20d - b.priceChange20d);
const bearDiv = classified.filter(r => r.tags.includes("bear-div"))
  .sort((a, b) => b.priceChange20d - a.priceChange20d);

printGroup("🟢 ACCUMULATION — CVD rising across 20d/40d/60d", accumulating);
printGroup("⏳ BOTTOMING — CVD stopped making new lows (was ▼60d, now flat/up 20d)", bottoming);
printGroup("🐂 BULLISH DIVERGENCE — Price ↓20d but CVD ▲ or bottoming", bullDiv);
printGroup("🐻 BEARISH DIVERGENCE — Price ↑20d but CVD ▼", bearDiv);

console.log(`\n📊 ${results.length} scanned, ${errors} errors`);

const outDir = "./output";
await Bun.$`mkdir -p ${outDir}`;
const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
await Bun.write(`${outDir}/scan-${ts}.json`, JSON.stringify(results, null, 2));
console.log(`💾 Saved to output/scan-${ts}.json\n`);
