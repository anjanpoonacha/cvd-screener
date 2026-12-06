import type { Bar, CVDPoint, CVDAnalysis } from "./types";

/**
 * Monotonicity: fraction of bars where net delta was positive.
 * Anchor-agnostic: uses close>open for OHLC, close>prev_close for line data.
 */
function monotonicity(points: CVDPoint[], days: number): number {
  if (points.length < 2) return 0.5;
  const tail = points.slice(-days);
  if (tail.length < 1) return 0.5;

  const hasRealOpen = tail.some(p => Math.abs(p.o) < 1e50);

  let up = 0;
  if (hasRealOpen) {
    for (const p of tail) {
      if (p.c > p.o) up++;
    }
    return up / tail.length;
  } else {
    for (let i = 1; i < tail.length; i++) {
      if (tail[i].c > tail[i - 1].c) up++;
    }
    return tail.length > 1 ? up / (tail.length - 1) : 0.5;
  }
}

/**
 * Net delta sum over N days, normalized to -1..+1 range.
 */
function levelChange(points: CVDPoint[], days: number): number {
  if (points.length < days + 1) return 0;
  const hasRealOpen = points.some(p => Math.abs(p.o) < 1e50);

  if (hasRealOpen) {
    let sum = 0;
    const tail = points.slice(-days);
    for (const p of tail) sum += (p.c - p.o);
    let avgAbs = 0;
    for (const p of tail) avgAbs += Math.abs(p.c - p.o);
    avgAbs /= tail.length;
    return avgAbs > 0 ? sum / (avgAbs * days) : 0;
  } else {
    const now = points[points.length - 1].c;
    const past = points[points.length - 1 - days].c;
    return past !== 0 ? (now - past) / Math.abs(past) : 0;
  }
}

function priceChangePct(bars: Bar[], days: number): number {
  if (bars.length < days + 1) return 0;
  const recent = bars[bars.length - 1].c;
  const past = bars[bars.length - 1 - days].c;
  return ((recent - past) / past) * 100;
}

export function analyze(symbol: string, bars: Bar[], cvd: CVDPoint[], cdv: CVDPoint[], description: string): CVDAnalysis {
  const price = bars.length > 0 ? bars[bars.length - 1].c : 0;

  return {
    symbol,
    description,
    price,
    priceChange5d: priceChangePct(bars, 5),
    priceChange10d: priceChangePct(bars, 10),
    priceChange20d: priceChangePct(bars, 20),

    cvdMono5d: monotonicity(cvd, 5),
    cvdMono10d: monotonicity(cvd, 10),
    cvdMono20d: monotonicity(cvd, 20),
    cvdLevel20d: levelChange(cvd, 20),
    cvdLevel40d: levelChange(cvd, 40),
    cvdLevel60d: levelChange(cvd, 50),

    cdvMono5d: monotonicity(cdv, 5),
    cdvMono10d: monotonicity(cdv, 10),
    cdvMono20d: monotonicity(cdv, 20),
    cdvLevel20d: levelChange(cdv, 20),
    cdvLevel40d: levelChange(cdv, 40),
    cdvLevel60d: levelChange(cdv, 50),
  };
}

/**
 * Classify stocks into the three signal groups.
 *
 * 1. BOTTOMING: CVD was falling over 60d but has stopped making new lows.
 *    The selling dried up — earliest signal before accumulation confirms.
 *
 * 2. ACCUMULATION: CVD rising across all windows. Confirmed buying pressure.
 *
 * 3. DIVERGENCE: Price and CVD moving in opposite directions.
 *    - Bullish: price ↓ but CVD ↑ or bottoming
 *    - Bearish: price ↑ but CVD ↓
 */
export function classify(r: CVDAnalysis): string[] {
  const tags: string[] = [];

  // Bottoming: was falling (60d negative) but recent 20d flat-to-up
  const wasFalling = r.cvdLevel60d < -0.1;
  const stoppedFalling = r.cvdLevel20d > -0.05;
  if (wasFalling && stoppedFalling) {
    tags.push("bottoming");
  }

  // Pure accumulation: CVD positive at all windows
  if (r.cvdLevel20d > 0.1 && r.cvdLevel40d > 0.1 && r.cvdLevel60d > 0.1) {
    tags.push("accumulation");
  }

  // Bullish divergence: price down but CVD up or bottoming
  if (r.priceChange20d < -2 && (r.cvdLevel40d > 0.1 || (wasFalling && stoppedFalling))) {
    tags.push("bull-div");
  }

  // Bearish divergence: price up but CVD falling
  if (r.priceChange20d > 5 && r.cvdLevel40d < -0.05) {
    tags.push("bear-div");
  }

  return tags;
}
