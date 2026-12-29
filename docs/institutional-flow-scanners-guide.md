# Institutional Flow Scanners — Trader's Guide

MarketInOut has no direct FII/DII holding feed. These three paired scanners infer persistent institutional buying, selling, and profit-taking from their **price-volume footprint** across highly liquid NSE stocks (`>= ₹50 cr/day` 50-day average turnover).

---

## 1. The Three Scanners

| Screener | MIO ID | Local File | What It Catches |
|---|---:|---|---|
| **India - Big Money Flow** | `737336` | `screeners/marketinout/India_Big_Money_Flow.mio` | Persistent institutional **accumulation** (`price > SMA30`, beating Nifty 500 over 1M) |
| **India - Big Money Outflow** | `737338` | `screeners/marketinout/India_Big_Money_Outflow.mio` | Persistent institutional **selling / silent bleeding** (`price < SMA30`, lagging Nifty 500 over 1M) |
| **India - Profit Booking** | `737339` | `screeners/marketinout/India_Profit_Booking.mio` | **Distribution inside leaders** still above `SMA200` and beating Nifty 500 over 3M |

### Built-in anti-spoof rules (why 1–2 big candles won't fool them)
- **Single-day cap:** `max(dvol, 20) < 25%` of 20-day turnover (`< 30%` on Profit Booking) rejects one-day news spikes, block deals, and operator pumps.
- **Close quality:** only upper-half up closes (`c > c[1] and c > (h + l)/2`) count as inflow; only lower-half down closes count as outflow. Gap-and-dump bars are ignored.
- **Multi-day persistence:** requires `>= 3` heavy accumulation days (`Inflow`) or `>= 6` clean down days + `>= 2` heavy distribution days (`Outflow` / `Profit Booking`).
- **Rupee-weighted sorting:** sorted by 20-day net `₹ crore` (`nf_cr` / `out_cr`), not ratio, so real institutional size ranks above smallcap noise.
- **No volume-spike gate on selling:** `Outflow` and `Profit Booking` do not require `advol(20) > 1.2 * advol(100)`, so quiet institutional liquidation on normal volume is still caught.

---

## 2. The 5-Minute Routine (End-of-Day or Weekly)

1. Open all three screens in **Table view** (`view=table`, Display: **All**).
2. Read the **total match counts** first: `Inflow` vs `(Outflow + Profit Booking)`.
3. Click the **All Sectors** and **All Industries** dropdowns on each screen — MIO shows exact counts in parentheses (`Healthcare (9)`, `Financial Services (16)`).
4. Scan the **top 10 rows** of each screen (biggest `₹ crore` flows) to see whether index heavyweights (`RELIANCE`, `ICICIBANK`, `HDFCBANK`, `HAL`, `SUNPHARMA`) are driving the tape or only mid-caps.
5. **Do not buy directly off these lists.** Use them to pick **which sectors to trade long or short**, then pull exact entries from your timing scanners:
   - **Long sectors (`Inflow`):** `India - Contraction` (`619078`) and `India - Daily Entry Candidates` (`659441`).
   - **Short sectors (`Outflow` / `Profit Booking`):** `India - Short Contraction` (`735267`), `India - Short Entry Candidates` (`735265`), and `India - Short Setup` (`731707`).

---

## 3. Reading the Full Picture (Decision Matrix)

| Pattern across the 3 screens | What Institutions Are Doing | How to Trade It |
|---|---|---|
| **Inflow >> Outflow**, Profit Booking low, Cyclicals + Financials leading Inflow | **Risk-on / broad accumulation** | Full long sizing; focus on breakout/contraction setups in top Inflow industries |
| **Inflow ≈ Outflow**, different sectors on each side, Profit Booking active in old winners | **Sector rotation & profit booking** | Trim extended winners in `Profit Booking` sectors; rotate fresh long risk into emerging `Inflow` sectors |
| **Outflow >> Inflow**, heavyweights at top of `Outflow`, Inflow only in Pharma/FMCG | **Risk-off / reducing exposure** | Cut gross long exposure; avoid buying dips in `Outflow` sectors; favor F&O shorts on `Outflow` rallies to 30 SMA |
| **Profit Booking clustering** in one sector (e.g. 3+ Real Estate or Bank leaders) | **Early topping in a leading theme** | Stop adding to that sector; tighten trailing stops before `SMA30` breaks |

---

## 4. Key Columns to Watch

| Column | Meaning | What to Look For |
|---|---|---|
| `nf_cr` / `out_cr` | 20-day net clean flow in **₹ crore** | Biggest rupee footprints = real institutional size |
| `nf_ratio` / `out_ratio` | Net flow ÷ total 20-day turnover | `> 0.35` = one-sided conviction; `0.15–0.25` = early/moderate |
| `top1d` | Largest single day's share of 20-day turnover | Lower (`0.08–0.15`) = steadier, cleaner institutional program |
| `acc_d` / `dist_d` | Count of high-volume clean up/down days in 20d | `>= 5` = sustained multi-week campaign |
| `tx` | `advol(20) / advol(100)` | `> 1.3` = fresh participation surge; `< 1.0` on Outflow = silent bleeding |
| `rs1m` / `rs3m` | Stock return minus Nifty 500 return (%) | Positive on `Inflow` = true relative leader; high `rs3m` on `Profit Booking` = crowded winner rolling over |

---

## 5. 30 SMA Pivot & R-Multiple Exit Map

Empirical findings from 252 cached NSE stocks (`data/cache.db`, 1R = `1 × ATR(20)`):

- **Before Big Inflows:** 78% of stocks start accumulating *below* a falling `30 SMA`, and **70% reclaim `30 SMA`** during the early burst. After `Big Money Flow` fires, the median forward run over the next 20 days is **+2.8R** (`IQR: 1.3R–4.8R`), peaking at a median **3.7 ATR above `30 SMA`**.
- **Before Big Outflows:** **78% test/hug the `30 SMA`** (`>= 2` touches in 10 days) and **49% sit within ±3% of `30 SMA`** right before breaking down. Failed `30 SMA` retests are prime short/exit pivots.
- **Where institutions book profits:**
  - **Uptrend leaders (`> SMA50/200`):** profit-taking clusters at **2.3–3.7 ATR above `30 SMA`** (median **2.9 ATR**), after a **4.2R–6.7R** swing off the 30-day low. Almost all runs exhaust by **4.7–5.0 ATR** above `30 SMA`.
  - **Weaker/choppy stocks:** rallies get sold much earlier — median **1.3 ATR above `30 SMA`** (**~3.5R** off the low).

---

## 6. Known Blind Spots (Don't Misread These)

1. **1-day FII surges won't appear on day 1:** a single ₹4,000 cr FII buying day is intentionally ignored by the 20-day persistence rules until **2–3 follow-through sessions** confirm it is not short-covering or a one-off block deal.
2. **FII selling absorbed by DII buying:** when FIIs dump and DIIs absorb at flat prices, net directional flow looks muted despite heavy volume. Always pair these scanners with daily **NSE FII/DII cash & index futures OI** data.
3. **Broad index-basket buying:** passive/ETF/basket flows spread evenly across Nifty 50 heavyweights at `0.9–1.2×` normal volume take several days to register on single-stock filters.
