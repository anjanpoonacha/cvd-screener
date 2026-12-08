# CVD Screener

Scan NSE stocks for rising CVD/CDV trends and price-volume divergences using TradingView's WebSocket API.

## What it does

1. Connects to TradingView via WebSocket (authenticated, pro data)
2. For each stock, fetches daily OHLCV bars + two indicators:
   - **CVD** — TradingView built-in Cumulative Volume Delta (STD v9.0)
   - **CDV** — Community script Cumulative Delta Volume (PUB v3.0)
3. Computes **monotonicity** — the % of consecutive days where the indicator value increased. This is NOT a random lookback; it measures the **shape** of the curve (steadily rising = high score)
4. Detects **divergences**:
   - 🐂 **Bullish**: Price dropping/flat but CVD/CDV rising → accumulation
   - 🐻 **Bearish**: Price rising but CVD/CDV falling → distribution

## Setup

```bash
bun install
```

Create `.env`:
```
TV_SESSION_ID=your_tradingview_session_id
TV_SESSION_SIGN=v3:your_session_sign
```

Get these from your TradingView browser cookies (httpOnly `sessionid` and `sessionid_sign`).

For MarketInOut screens, copy `screens.example.json` to `screens.json` (gitignored) and fill in your screener keys.

## Usage

```bash
# Scan default 40 Nifty stocks
bun src/scan.ts

# Custom symbol list
bun src/scan.ts --symbols my-stocks.txt

# Filter output
bun src/scan.ts --rising        # only rising CVD/CDV
bun src/scan.ts --divergence    # only divergences
```

## Output

- Console: color-coded summary with 🟢/🔴/⚪ trend indicators
- JSON: saved to `output/scan-<timestamp>.json`

## Symbol file format

One symbol per line, TradingView format:
```
NSE:RELIANCE
NSE:TCS
NSE:HDFCBANK
```

## How monotonicity works

Unlike a simple "is day 20 higher than day 0" check, monotonicity counts the fraction of consecutive-day steps that go up. A stock whose CVD rises 9 out of 10 days scores 90% — that's a steady, convincing trend. A stock that dropped 5 days then spiked one day to end higher would score low.

Windows: 5d (weighted 3x), 10d (weighted 2x), 20d (weighted 1x). Recent behavior matters more.

- ≥ 60% weighted average → "rising"
- ≤ 40% → "falling"  
- Between → "flat"
