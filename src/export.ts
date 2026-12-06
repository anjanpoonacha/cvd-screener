/**
 * Export scan results as TradingView watchlist format.
 *
 * Usage:
 *   bun src/export.ts                        # uses latest scan JSON
 *   bun src/export.ts output/scan-xxx.json   # specific file
 *
 * Output: output/watchlist-YYYY-MM-DD.txt
 * Paste contents into TradingView → Watchlist → Import.
 */

import type { CVDAnalysis } from "./types";

const args = process.argv.slice(2);
let inputFile = args[0];

if (!inputFile) {
  const { readdirSync } = require("fs");
  const files = readdirSync("./output")
    .filter((f: string) => f.startsWith("scan-") && f.endsWith(".json"))
    .sort()
    .reverse();
  if (files.length === 0) {
    console.error("No scan files found. Run a scan first.");
    process.exit(1);
  }
  inputFile = `./output/${files[0]}`;
}

const results: CVDAnalysis[] = await Bun.file(inputFile).json();

// IST date for group prefix
const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
const dateStr = now.toISOString().slice(5, 10).replace("-", ""); // "1206"
const monthDay = now.toLocaleDateString("en-IN", { month: "short", day: "numeric", timeZone: "Asia/Kolkata" }); // "6 Dec"

// Categorize
const accum = results
  .filter(r => r.cvdLevel40d > 0.1 && r.cdvLevel40d > 0.02)
  .sort((a, b) => (b.cvdLevel40d + b.cdvLevel40d) - (a.cvdLevel40d + a.cdvLevel40d));

const distrib = results
  .filter(r => r.cvdLevel40d < -0.1 && r.cdvLevel40d < -0.02)
  .sort((a, b) => (a.cvdLevel40d + a.cdvLevel40d) - (b.cvdLevel40d + b.cdvLevel40d));

const bullDiv = results
  .filter(r => r.priceChange20d < -2 && r.cvdLevel40d > 0.1)
  .sort((a, b) => a.priceChange20d - b.priceChange20d);

const bearDiv = results
  .filter(r => r.priceChange20d > 5 && r.cvdLevel40d < -0.05)
  .sort((a, b) => b.priceChange20d - a.priceChange20d);

function sym(r: CVDAnalysis): string {
  return r.symbol; // already NSE:SYMBOL
}

const lines: string[] = [];

if (accum.length > 0) {
  lines.push(`###${dateStr}_ACCUM`);
  for (const r of accum) lines.push(sym(r));
}

if (bullDiv.length > 0) {
  lines.push(`###${dateStr}_BULL_DIV`);
  for (const r of bullDiv) lines.push(sym(r));
}

if (distrib.length > 0) {
  lines.push(`###${dateStr}_DISTRIB`);
  for (const r of distrib) lines.push(sym(r));
}

if (bearDiv.length > 0) {
  lines.push(`###${dateStr}_BEAR_DIV`);
  for (const r of bearDiv) lines.push(sym(r));
}

const output = lines.join("\n") + "\n";
const outPath = `./output/watchlist-${now.toISOString().slice(0, 10)}.txt`;
await Bun.write(outPath, output);

console.log(`📋 TradingView watchlist exported to ${outPath}`);
console.log(`   ${dateStr}_ACCUM: ${accum.length} stocks`);
console.log(`   ${dateStr}_BULL_DIV: ${bullDiv.length} stocks`);
console.log(`   ${dateStr}_DISTRIB: ${distrib.length} stocks`);
console.log(`   ${dateStr}_BEAR_DIV: ${bearDiv.length} stocks`);
console.log(`   Total: ${lines.filter(l => !l.startsWith("###")).length} symbols\n`);

// Copy to clipboard
try {
  const proc = Bun.spawn(["pbcopy"], { stdin: "pipe" });
  proc.stdin.write(output);
  proc.stdin.end();
  await proc.exited;
  console.log(`📎 Copied to clipboard — paste into TradingView watchlist`);
} catch {
  console.log(`   Open ${outPath} and paste into TradingView`);
}
