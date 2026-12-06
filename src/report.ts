/**
 * Generate a standalone HTML dashboard from scan results.
 *
 * Usage:
 *   bun src/report.ts                        # uses latest scan JSON
 *   bun src/report.ts output/scan-xxx.json   # specific file
 *
 * Opens in browser automatically.
 */

import type { CVDAnalysis } from "./types";

const args = process.argv.slice(2);
let inputFile = args[0];

if (!inputFile) {
  // Find latest scan JSON
  const { readdirSync } = require("fs");
  const files = readdirSync("./output")
    .filter((f: string) => f.startsWith("scan-") && f.endsWith(".json"))
    .sort()
    .reverse();
  if (files.length === 0) {
    console.error("No scan files found in output/. Run a scan first.");
    process.exit(1);
  }
  inputFile = `./output/${files[0]}`;
}

console.log(`📊 Loading ${inputFile}...`);
const results: CVDAnalysis[] = await Bun.file(inputFile).json();
console.log(`   ${results.length} stocks`);

const html = generateHTML(results, inputFile);
const outPath = "./output/dashboard.html";
await Bun.write(outPath, html);
console.log(`💾 Saved to ${outPath}`);

// Open in browser
const { $ } = Bun;
await $`open ${outPath}`.quiet();
console.log(`🌐 Opened in browser`);

function fmtLvl(v: number): string {
  if (v > 0.3) return "▲▲";
  if (v > 0.1) return "▲";
  if (v > -0.1) return "─";
  if (v > -0.3) return "▼";
  return "▼▼";
}

function lvlClass(v: number): string {
  if (v > 0.3) return "strong-up";
  if (v > 0.1) return "up";
  if (v > -0.1) return "flat";
  if (v > -0.3) return "down";
  return "strong-down";
}

function pctClass(v: number): string {
  if (v > 5) return "strong-up";
  if (v > 0) return "up";
  if (v > -5) return "down";
  return "strong-down";
}

function generateHTML(data: CVDAnalysis[], source: string): string {
  const rows = data.map(r => ({
    symbol: r.symbol.replace("NSE:", ""),
    desc: r.description,
    price: r.price,
    p5d: r.priceChange5d,
    p10d: r.priceChange10d,
    p20d: r.priceChange20d,
    cvdM10: r.cvdMono10d,
    cvdL20: r.cvdLevel20d,
    cvdL40: r.cvdLevel40d,
    cvdL60: r.cvdLevel60d,
    cdvM10: r.cdvMono10d,
    cdvL20: r.cdvLevel20d,
    cdvL40: r.cdvLevel40d,
    cdvL60: r.cdvLevel60d,
  }));

  const dataJSON = JSON.stringify(rows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CVD Screener Dashboard</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, 'SF Mono', 'Fira Code', monospace; background: #0d1117; color: #c9d1d9; font-size: 13px; }
.header { padding: 16px 20px; border-bottom: 1px solid #21262d; display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.header h1 { font-size: 18px; font-weight: 600; color: #f0f6fc; }
.header .meta { color: #8b949e; font-size: 12px; }
.controls { padding: 12px 20px; border-bottom: 1px solid #21262d; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.controls input, .controls select { background: #161b22; border: 1px solid #30363d; color: #c9d1d9; padding: 6px 10px; border-radius: 6px; font-size: 12px; font-family: inherit; }
.controls input { width: 220px; }
.controls select { min-width: 140px; }
.controls label { color: #8b949e; font-size: 12px; }
.controls .count { color: #8b949e; font-size: 12px; margin-left: auto; }
.table-wrap { overflow-x: auto; padding: 0 20px 20px; }
table { width: 100%; border-collapse: collapse; margin-top: 12px; }
th { position: sticky; top: 0; background: #161b22; color: #8b949e; font-weight: 500; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; padding: 8px 6px; text-align: right; border-bottom: 2px solid #30363d; cursor: pointer; user-select: none; white-space: nowrap; }
th:first-child, th:nth-child(2) { text-align: left; }
th:hover { color: #f0f6fc; }
th.sorted-asc::after { content: " ▲"; color: #58a6ff; }
th.sorted-desc::after { content: " ▼"; color: #58a6ff; }
td { padding: 6px 6px; border-bottom: 1px solid #21262d; text-align: right; white-space: nowrap; }
td:first-child { text-align: left; font-weight: 600; color: #58a6ff; }
td:nth-child(2) { text-align: left; color: #8b949e; max-width: 200px; overflow: hidden; text-overflow: ellipsis; }
tr:hover { background: #161b22; }
.strong-up { color: #3fb950; font-weight: 600; }
.up { color: #56d364; }
.flat { color: #8b949e; }
.down { color: #f97583; }
.strong-down { color: #f85149; font-weight: 600; }
.mono { font-size: 12px; }
.lvl { font-size: 14px; font-weight: 700; }
.group-header { background: #161b22; }
.group-header td { padding: 10px 6px; font-weight: 700; font-size: 13px; color: #f0f6fc; border-bottom: 2px solid #30363d; }
.sep { border-left: 2px solid #30363d; }
.badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
.badge-bottom { background: #1a2a3a; color: #58a6ff; }
.badge-accum { background: #0d4429; color: #3fb950; }
.badge-distrib { background: #4a1d1d; color: #f85149; }
.badge-bull { background: #1a3a2a; color: #56d364; }
.badge-bear { background: #3d1f1f; color: #f97583; }
</style>
</head>
<body>
<div class="header">
  <h1>📊 CVD Screener</h1>
  <span class="meta" id="meta"></span>
</div>
<div class="controls">
  <input type="text" id="search" placeholder="Search symbol..." autofocus>
  <select id="filter">
    <option value="all">All stocks</option>
    <option value="bottom">⏳ Bottoming</option>
    <option value="accum">🟢 Accumulation</option>
    <option value="bull">🐂 Bullish Divergence</option>
    <option value="bear">🐻 Bearish Divergence</option>
    <option value="cvd-up">CVD level40d ▲+</option>
    <option value="cvd-down">CVD level40d ▼+</option>
  </select>
  <label><input type="checkbox" id="hideFlat"> Hide flat</label>
  <span class="count" id="count"></span>
</div>
<div class="table-wrap">
<table>
<thead>
<tr>
  <th data-col="symbol" data-type="string">Symbol</th>
  <th data-col="desc" data-type="string">Name</th>
  <th data-col="price" data-type="number">Price</th>
  <th data-col="p5d" data-type="number">Δ5d</th>
  <th data-col="p10d" data-type="number">Δ10d</th>
  <th data-col="p20d" data-type="number">Δ20d</th>
  <th data-col="cvdM10" data-type="number" class="sep">CVD 10d</th>
  <th data-col="cvdL20" data-type="number">20d</th>
  <th data-col="cvdL40" data-type="number">40d</th>
  <th data-col="cvdL60" data-type="number">60d</th>
  <th data-col="cdvM10" data-type="number" class="sep">CDV 10d</th>
  <th data-col="cdvL20" data-type="number">20d</th>
  <th data-col="cdvL40" data-type="number">40d</th>
  <th data-col="cdvL60" data-type="number">60d</th>
  <th data-col="tag" data-type="string">Tag</th>
</tr>
</thead>
<tbody id="tbody"></tbody>
</table>
</div>

<script>
const DATA = ${dataJSON};
const source = ${JSON.stringify(source)};
const total = DATA.length;

function tag(r) {
  const wasFalling = r.cvdL60 < -0.1;
  const stoppedFalling = r.cvdL20 > -0.05;
  const bottom = wasFalling && stoppedFalling;
  const accum = r.cvdL20 > 0.1 && r.cvdL40 > 0.1 && r.cvdL60 > 0.1;
  const bull = r.p20d < -2 && (r.cvdL40 > 0.1 || bottom);
  const bear = r.p20d > 5 && r.cvdL40 < -0.05;
  const tags = [];
  if (bottom) tags.push("bottom");
  if (accum) tags.push("accum");
  if (bull) tags.push("bull");
  if (bear) tags.push("bear");
  return tags;
}

DATA.forEach(r => r._tags = tag(r));

document.getElementById("meta").textContent = total + " stocks • " + source;

let sortCol = "cvdL40", sortDir = -1;

function fmtLvl(v) {
  if (v > 0.3) return "▲▲";
  if (v > 0.1) return "▲";
  if (v > -0.1) return "─";
  if (v > -0.3) return "▼";
  return "▼▼";
}
function lvlCls(v) {
  if (v > 0.3) return "strong-up";
  if (v > 0.1) return "up";
  if (v > -0.1) return "flat";
  if (v > -0.3) return "down";
  return "strong-down";
}
function pctCls(v) {
  if (v > 5) return "strong-up";
  if (v > 0) return "up";
  if (v > -5) return "down";
  return "strong-down";
}
function monoCls(v) {
  if (v >= 0.7) return "strong-up";
  if (v >= 0.5) return "up";
  if (v >= 0.3) return "down";
  return "strong-down";
}
function fmtPct(v) { return (v >= 0 ? "+" : "") + v.toFixed(1) + "%"; }
function fmtMono(v) { return (v * 100).toFixed(0) + "%"; }

function badgeHTML(tags) {
  return tags.map(t => {
    if (t === "bottom") return '<span class="badge badge-bottom">BOTTOM</span>';
    if (t === "accum") return '<span class="badge badge-accum">ACCUM</span>';
    if (t === "bull") return '<span class="badge badge-bull">BULL DIV</span>';
    if (t === "bear") return '<span class="badge badge-bear">BEAR DIV</span>';
  }).join(" ");
}

function render() {
  const q = document.getElementById("search").value.toUpperCase();
  const f = document.getElementById("filter").value;
  const hideFlat = document.getElementById("hideFlat").checked;

  let rows = DATA.filter(r => {
    if (q && !r.symbol.includes(q) && !r.desc.toUpperCase().includes(q)) return false;
    if (f === "bottom" && !r._tags.includes("bottom")) return false;
    if (f === "accum" && !r._tags.includes("accum")) return false;
    if (f === "bull" && !r._tags.includes("bull")) return false;
    if (f === "bear" && !r._tags.includes("bear")) return false;
    if (f === "cvd-up" && r.cvdL40 <= 0.1) return false;
    if (f === "cvd-down" && r.cvdL40 >= -0.1) return false;
    if (f === "cdv-up" && r.cdvL40 <= 0.02) return false;
    if (hideFlat && Math.abs(r.cvdL40) < 0.1 && Math.abs(r.cdvL40) < 0.02) return false;
    return true;
  });

  rows.sort((a, b) => {
    let va = a[sortCol], vb = b[sortCol];
    if (typeof va === "string") return sortDir * va.localeCompare(vb);
    return sortDir * (va - vb);
  });

  document.getElementById("count").textContent = rows.length + " / " + total;

  const tbody = document.getElementById("tbody");
  tbody.innerHTML = rows.map(r => \`<tr>
    <td>\${r.symbol}</td>
    <td title="\${r.desc}">\${r.desc}</td>
    <td>₹\${r.price.toLocaleString("en-IN", {maximumFractionDigits: 0})}</td>
    <td class="\${pctCls(r.p5d)}">\${fmtPct(r.p5d)}</td>
    <td class="\${pctCls(r.p10d)}">\${fmtPct(r.p10d)}</td>
    <td class="\${pctCls(r.p20d)}">\${fmtPct(r.p20d)}</td>
    <td class="sep mono \${monoCls(r.cvdM10)}">\${fmtMono(r.cvdM10)}</td>
    <td class="lvl \${lvlCls(r.cvdL20)}">\${fmtLvl(r.cvdL20)}</td>
    <td class="lvl \${lvlCls(r.cvdL40)}">\${fmtLvl(r.cvdL40)}</td>
    <td class="lvl \${lvlCls(r.cvdL60)}">\${fmtLvl(r.cvdL60)}</td>
    <td class="sep mono \${monoCls(r.cdvM10)}">\${fmtMono(r.cdvM10)}</td>
    <td class="lvl \${lvlCls(r.cdvL20)}">\${fmtLvl(r.cdvL20)}</td>
    <td class="lvl \${lvlCls(r.cdvL40)}">\${fmtLvl(r.cdvL40)}</td>
    <td class="lvl \${lvlCls(r.cdvL60)}">\${fmtLvl(r.cdvL60)}</td>
    <td>\${badgeHTML(r._tags)}</td>
  </tr>\`).join("");
}

// Sort on header click
document.querySelectorAll("th[data-col]").forEach(th => {
  th.addEventListener("click", () => {
    const col = th.dataset.col;
    if (sortCol === col) sortDir *= -1;
    else { sortCol = col; sortDir = -1; }
    document.querySelectorAll("th").forEach(h => h.classList.remove("sorted-asc", "sorted-desc"));
    th.classList.add(sortDir === 1 ? "sorted-asc" : "sorted-desc");
    render();
  });
});

document.getElementById("search").addEventListener("input", render);
document.getElementById("filter").addEventListener("change", render);
document.getElementById("hideFlat").addEventListener("change", render);

// Initial sort marker
document.querySelector('th[data-col="cvdL40"]').classList.add("sorted-desc");
render();
</script>
</body>
</html>`;
}
