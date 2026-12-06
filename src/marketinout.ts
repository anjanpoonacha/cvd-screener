/**
 * MarketInOut API client.
 *
 * Fetches stock lists from saved screener filters via their Web API.
 * Each screener has a unique API key visible at:
 *   https://www.marketinout.com/stock-screener/my_stock_screens.php
 *   (click the plug icon on any screen's results page)
 *
 * API endpoint: https://api.marketinout.com/run/screen?key=<key>
 * Response format: SYMBOL.NS|PRICE|MM/DD/YYYY (one per line)
 *
 * Config: screens.json (same format as nse-trading-system/tradingview-mcp)
 */

export interface ScreenerStock {
  symbol: string;     // TradingView format: NSE:SYMBOL
  mioSymbol: string;  // MarketInOut format: SYMBOL.NS
  price: number;
  date: string;
}

interface ScreenConfig {
  [name: string]: { url: string; description: string };
}

const CONFIG_PATH = import.meta.dir + "/../screens.json";

async function loadConfig(): Promise<ScreenConfig> {
  try {
    return await Bun.file(CONFIG_PATH).json();
  } catch {
    return {};
  }
}

function parseResponse(body: string): ScreenerStock[] {
  return body.trim().split("\n").filter(Boolean).map(line => {
    const [mioSymbol, priceStr, rawDate] = line.split("|");
    const ticker = mioSymbol.replace(/\.NS$/, "");
    const [mm, dd, yyyy] = (rawDate || "").split("/");
    return {
      symbol: `NSE:${ticker}`,
      mioSymbol,
      price: parseFloat(priceStr) || 0,
      date: yyyy ? `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}` : rawDate || "",
    };
  });
}

export async function fetchScreen(keyOrName: string): Promise<ScreenerStock[]> {
  const config = await loadConfig();

  // Resolve name → URL, or treat as raw API key
  let url: string;
  if (config[keyOrName]) {
    url = config[keyOrName].url;
  } else if (keyOrName.match(/^[a-f0-9]{16}$/)) {
    url = `https://api.marketinout.com/run/screen?key=${keyOrName}`;
  } else {
    throw new Error(`Unknown screen "${keyOrName}". Available: ${Object.keys(config).join(", ") || "(none — add to screens.json)"}`);
  }

  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`MarketInOut API error: ${resp.status} ${resp.statusText}`);
  return parseResponse(await resp.text());
}

/**
 * Fetch multiple screens and merge/deduplicate.
 * Returns symbols sorted by number of scan hits (most first).
 */
export async function fetchScreens(names: string[]): Promise<{ stocks: ScreenerStock[]; screensRun: string[] }> {
  const config = await loadConfig();
  const screenNames = names.length > 0 ? names : Object.keys(config);

  const results = await Promise.allSettled(
    screenNames.map(async name => {
      const stocks = await fetchScreen(name);
      return { name, stocks };
    })
  );

  const map = new Map<string, ScreenerStock & { scans: string[] }>();
  const screensRun: string[] = [];

  for (const r of results) {
    if (r.status === "rejected") continue;
    const { name, stocks } = r.value;
    screensRun.push(name);
    for (const s of stocks) {
      const existing = map.get(s.symbol);
      if (existing) {
        existing.scans.push(name);
        existing.price = s.price;
        existing.date = s.date;
      } else {
        map.set(s.symbol, { ...s, scans: [name] });
      }
    }
  }

  const stocks = [...map.values()].sort((a, b) => b.scans.length - a.scans.length);
  return { stocks, screensRun };
}

export async function listScreens(): Promise<{ name: string; description: string }[]> {
  const config = await loadConfig();
  return Object.entries(config).map(([name, { description }]) => ({ name, description }));
}

if (import.meta.main) {
  const arg = process.argv[2];

  if (arg === "list" || !arg) {
    const screens = await listScreens();
    if (screens.length === 0) {
      console.log("No screens configured. Add entries to screens.json");
      console.log('Format: { "name": { "url": "https://api.marketinout.com/run/screen?key=...", "description": "..." } }');
    } else {
      console.log("Available screens:\n");
      for (const s of screens) console.log(`  ${s.name.padEnd(20)} ${s.description}`);
    }
  } else {
    console.log(`Fetching screen: ${arg}\n`);
    const stocks = await fetchScreen(arg);
    console.log(`${stocks.length} stocks:\n`);
    for (const s of stocks.slice(0, 10)) {
      console.log(`  ${s.symbol.padEnd(22)} ₹${s.price.toFixed(2).padStart(10)}  (${s.date})`);
    }
    if (stocks.length > 10) console.log(`  ... and ${stocks.length - 10} more`);
  }
}
