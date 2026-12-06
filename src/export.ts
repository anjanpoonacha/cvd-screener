/**
 * Export scan results as TradingView watchlist format.
 *
 * Groups:
 *   BOTTOM  — CVD stopped making new lows (earliest signal)
 *   ACCUM   — CVD rising across all windows (confirmed buying)
 *   BULL_DIV — Price ↓ but CVD ↑ or bottoming
 *   BEAR_DIV — Price ↑ but CVD ↓
 *
 * Usage:
 *   bun src/export.ts                        # uses latest scan JSON
 *   bun src/export.ts output/scan-xxx.json   # specific file
 */

import type { CVDAnalysis } from "./types";
import { classify } from "./analyze";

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

const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
const dateStr = now.toISOString().slice(5, 10).replace("-", "");

const classified = results.map(r => ({ ...r, tags: classify(r) }));

const bottoming = classified
  .filter(r => r.tags.includes("bottoming"))
  .sort((a, b) => b.cvdLevel20d - a.cvdLevel20d);

const accum = classified
  .filter(r => r.tags.includes("accumulation"))
  .sort((a, b) => (b.cvdLevel40d + b.cvdLevel60d) - (a.cvdLevel40d + a.cvdLevel60d));

const bullDiv = classified
  .filter(r => r.tags.includes("bull-div"))
  .sort((a, b) => a.priceChange20d - b.priceChange20d);

const bearDiv = classified
  .filter(r => r.tags.includes("bear-div"))
  .sort((a, b) => b.priceChange20d - a.priceChange20d);

const lines: string[] = [];

if (accum.length > 0) {
  lines.push(`###${dateStr}_ACCUM,`);
  lines.push(accum.map(r => r.symbol).join(",") + ",");
}

if (bottoming.length > 0) {
  lines.push(`###${dateStr}_BOTTOM,`);
  lines.push(bottoming.map(r => r.symbol).join(",") + ",");
}

if (bullDiv.length > 0) {
  lines.push(`###${dateStr}_BULL_DIV,`);
  lines.push(bullDiv.map(r => r.symbol).join(",") + ",");
}

if (bearDiv.length > 0) {
  lines.push(`###${dateStr}_BEAR_DIV,`);
  lines.push(bearDiv.map(r => r.symbol).join(","));
}

const output = lines.join("\n") + "\n";
const outPath = `./output/watchlist-${now.toISOString().slice(0, 10)}.txt`;
await Bun.write(outPath, output);

console.log(`📋 TradingView watchlist exported to ${outPath}`);
console.log(`   ${dateStr}_BOTTOM: ${bottoming.length}`);
console.log(`   ${dateStr}_ACCUM: ${accum.length}`);
console.log(`   ${dateStr}_BULL_DIV: ${bullDiv.length}`);
console.log(`   ${dateStr}_BEAR_DIV: ${bearDiv.length}`);
console.log(`   Total: ${lines.filter(l => !l.startsWith("###")).length} symbols\n`);

try {
  const proc = Bun.spawn(["pbcopy"], { stdin: "pipe" });
  proc.stdin.write(output);
  proc.stdin.end();
  await proc.exited;
  console.log(`📎 Copied to clipboard — paste into TradingView watchlist`);
} catch {
  console.log(`   Open ${outPath} and paste into TradingView`);
}
