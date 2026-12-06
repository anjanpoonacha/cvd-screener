export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface CVDPoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number; // cumulative delta value
}

export interface SymbolMeta {
  name: string;
  fullName: string;
  exchange: string;
  description: string;
  pricescale: number;
}

export interface FetchResult {
  bars: Bar[];
  meta: SymbolMeta | null;
  cvd: CVDPoint[];
  cdv: CVDPoint[];
}

export interface CVDAnalysis {
  symbol: string;
  description: string;
  price: number;
  priceChange5d: number;
  priceChange10d: number;
  priceChange20d: number;
  cvdTrend: "rising" | "falling" | "flat";
  cdvTrend: "rising" | "falling" | "flat";
  cvdMonotonicity5d: number;  // % of consecutive-up steps in last 5 days
  cvdMonotonicity10d: number;
  cvdMonotonicity20d: number;
  cdvMonotonicity5d: number;
  cdvMonotonicity10d: number;
  cdvMonotonicity20d: number;
  divergence: "bullish" | "bearish" | "none";
  divergenceDetail: string;
}

export type TrendWindow = 5 | 10 | 20;
