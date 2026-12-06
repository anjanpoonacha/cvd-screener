import type { Bar, CVDPoint, CVDAnalysis } from "./types";

/**
 * Monotonicity score: fraction of bars where net delta was positive.
 *
 * Uses close > open when OHLC data is real (CVD built-in).
 * Falls back to close > prev_close when open is a sentinel (CDV community script
 * outputs open=1e100 because it's a line, not candles).
 *
 * Works with ANY CVD anchor period:
 *   - 1D anchor: open=0, so close>open = positive daily delta
 *   - 12M anchor: open=prev_close, so close>open = delta increased that day
 */
function monotonicity(points: CVDPoint[], days: number): number {
  if (points.length < 2) return 0.5;
  const tail = points.slice(-days);
  if (tail.length < 1) return 0.5;

  // Detect sentinel open values (CDV community script uses ~1e100)
  const hasRealOpen = tail.some(p => Math.abs(p.o) < 1e50);

  let up = 0;
  if (hasRealOpen) {
    for (const p of tail) {
      if (p.c > p.o) up++;
    }
    return up / tail.length;
  } else {
    // Line-only output: compare consecutive closes
    for (let i = 1; i < tail.length; i++) {
      if (tail[i].c > tail[i - 1].c) up++;
    }
    return tail.length > 1 ? up / (tail.length - 1) : 0.5;
  }
}

function priceChangePct(bars: Bar[], days: number): number {
  if (bars.length < days + 1) return 0;
  const recent = bars[bars.length - 1].c;
  const past = bars[bars.length - 1 - days].c;
  return ((recent - past) / past) * 100;
}

function classifyTrend(mono5: number, mono10: number, mono20: number): "rising" | "falling" | "flat" {
  const avg = (mono5 * 3 + mono10 * 2 + mono20) / 6; // weight recent more
  if (avg >= 0.6) return "rising";
  if (avg <= 0.4) return "falling";
  return "flat";
}

/**
 * Detect divergence:
 * - Bullish: price dropping (or flat), CVD rising → accumulation
 * - Bearish: price rising, CVD falling → distribution
 */
function detectDivergence(
  priceChg10d: number, cvdTrend: "rising" | "falling" | "flat",
  cdvTrend: "rising" | "falling" | "flat",
): { type: "bullish" | "bearish" | "none"; detail: string } {
  // Either CVD or CDV rising while price drops = bullish divergence
  const eitherRising = cvdTrend === "rising" || cdvTrend === "rising";
  const eitherFalling = cvdTrend === "falling" || cdvTrend === "falling";

  if (priceChg10d <= -2 && eitherRising) {
    const which = cvdTrend === "rising" && cdvTrend === "rising" ? "CVD+CDV"
      : cvdTrend === "rising" ? "CVD" : "CDV";
    return { type: "bullish", detail: `Price ↓${priceChg10d.toFixed(1)}% but ${which} rising — accumulation` };
  }
  if (priceChg10d <= 0 && eitherRising) {
    const which = cvdTrend === "rising" && cdvTrend === "rising" ? "CVD+CDV"
      : cvdTrend === "rising" ? "CVD" : "CDV";
    return { type: "bullish", detail: `Price flat but ${which} rising — stealth accumulation` };
  }
  if (priceChg10d >= 2 && eitherFalling) {
    const which = cvdTrend === "falling" && cdvTrend === "falling" ? "CVD+CDV"
      : cvdTrend === "falling" ? "CVD" : "CDV";
    return { type: "bearish", detail: `Price ↑${priceChg10d.toFixed(1)}% but ${which} falling — distribution` };
  }
  return { type: "none", detail: "" };
}

export function analyze(symbol: string, bars: Bar[], cvd: CVDPoint[], cdv: CVDPoint[], description: string): CVDAnalysis {
  const price = bars.length > 0 ? bars[bars.length - 1].c : 0;

  const cvdM5 = monotonicity(cvd, 5);
  const cvdM10 = monotonicity(cvd, 10);
  const cvdM20 = monotonicity(cvd, 20);
  const cdvM5 = monotonicity(cdv, 5);
  const cdvM10 = monotonicity(cdv, 10);
  const cdvM20 = monotonicity(cdv, 20);

  const cvdTrend = classifyTrend(cvdM5, cvdM10, cvdM20);
  const cdvTrend = classifyTrend(cdvM5, cdvM10, cdvM20);

  const priceChg10d = priceChangePct(bars, 10);
  const div = detectDivergence(priceChg10d, cvdTrend, cdvTrend);

  return {
    symbol,
    description,
    price,
    priceChange5d: priceChangePct(bars, 5),
    priceChange10d: priceChg10d,
    priceChange20d: priceChangePct(bars, 20),
    cvdTrend,
    cdvTrend,
    cvdMonotonicity5d: cvdM5,
    cvdMonotonicity10d: cvdM10,
    cvdMonotonicity20d: cvdM20,
    cdvMonotonicity5d: cdvM5,
    cdvMonotonicity10d: cdvM10,
    cdvMonotonicity20d: cdvM20,
    divergence: div.type,
    divergenceDetail: div.detail,
  };
}
