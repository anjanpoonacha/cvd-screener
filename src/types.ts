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

  // CVD (TradingView built-in) — real intrabar delta
  cvdMono5d: number;    // % of last 5 bars with positive delta
  cvdMono10d: number;
  cvdMono20d: number;
  cvdLevel20d: number;  // net delta sum 20d, normalized -1..+1
  cvdLevel40d: number;
  cvdLevel60d: number;

  // CDV (community script) — candle-shape heuristic
  cdvMono5d: number;
  cdvMono10d: number;
  cdvMono20d: number;
  cdvLevel20d: number;
  cdvLevel40d: number;
  cdvLevel60d: number;
}
