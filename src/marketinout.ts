/**
 * MarketInOut API client.
 *
 * Fetches stock lists from saved screener filters via their Web API.
 * Each screener has a unique API key visible at:
 *   https://www.marketinout.com/stock-screener/my_stock_screens.php
 *
 * API endpoint: https://api.marketinout.com/run/screen?key=<key>
 * Response format: SYMBOL.NS|PRICE|MM/DD/YYYY (one per line)
 */

export interface ScreenerStock {
  symbol: string;     // TradingView format: NSE:SYMBOL
  mioSymbol: string;  // MarketInOut format: SYMBOL.NS
  price: number;
  date: string;
}

export async function fetchScreen(apiKey: string): Promise<ScreenerStock[]> {
  const url = `https://api.marketinout.com/run/screen?key=${apiKey}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`MarketInOut API error: ${resp.status} ${resp.statusText}`);

  const text = await resp.text();
  const lines = text.trim().split("\n").filter(Boolean);

  return lines.map(line => {
    const [mioSymbol, priceStr, date] = line.split("|");
    const ticker = mioSymbol.replace(/\.NS$/, "");
    return {
      symbol: `NSE:${ticker}`,
      mioSymbol,
      price: parseFloat(priceStr) || 0,
      date: date || "",
    };
  });
}

/**
 * Known screener keys.
 * Add more from: https://www.marketinout.com/stock-screener/my_stock_screens.php
 * Click the plug icon on any screen to see its API key.
 */
export const SCREENS = {
  "ppc-no-sma": "eed4a72303564710",
} as const;

if (import.meta.main) {
  const key = process.argv[2] || SCREENS["ppc-no-sma"];
  console.log(`Fetching screen: ${key}\n`);
  const stocks = await fetchScreen(key);
  console.log(`${stocks.length} stocks:\n`);
  for (const s of stocks.slice(0, 10)) {
    console.log(`  ${s.symbol.padEnd(22)} ₹${s.price.toFixed(2).padStart(10)}  (${s.date})`);
  }
  if (stocks.length > 10) console.log(`  ... and ${stocks.length - 10} more`);
}
