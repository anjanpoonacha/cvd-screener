# Short Setup: Breakdown → Pullback to 20/30 SMA

Works on daily, 188m (two half-session bars: 09:15–12:23, 12:23–15:30) and 75m (five bars anchored at 09:15).
Counts below are in bars of the chosen timeframe.

## Conditions

1. **Downtrend** — price below the 20 and 30 SMA, both falling.
2. **No long range before the breakdown** — the stock was trending into the break, not sideways for weeks.
3. **Broke support** — a decisive close below a clear support (swing low / range low), recently.
4. **Pulled back to the 20 or 30 SMA** — price actually tags the SMA, or consolidates up into it. Retesting only the broken support, well below the SMA, does not count.
5. **Rejection at the SMA (lenient)** — a weak close there is ideal, but the stock may be shortlisted while still sitting at the SMA. It must not hold above the 30 SMA.
6. **Clean candles** — real bodies, few wicks, especially in the most recent bars; no repeated long lower wicks (buyers defending).
7. **Not extended now** — current price still close to the SMA, not already far below after the rejection.

Supporting checks:

8. Breakdown on high volume.
9. Pullback on lighter volume.
10. F&O stocks only for overnight shorts; intraday (MIS) cash shorts work for any stock.

## Thresholds used in the scan

| # | Rule | Threshold |
|---|------|-----------|
| 1 | Downtrend | SMA20 and SMA30 lower than 5 bars ago |
| 2 | Not ranging | Efficiency ratio (net move / total move) over the 20 bars before the break ≥ 0.2, and ≤ 10 bars sideways in the band [support − 0.25 ATR, support + 3 ATR] |
| 3 | Breakdown | Close below the lowest low of the prior 20 bars, 2–12 bars ago |
| 4 | Tag | A post-breakdown high reaches ≥ min(SMA20, SMA30) − 0.15 ATR |
| 5 | Rejection (entry tier) | Close ≥ 0.3 ATR below the tag high and below min(SMA20, SMA30). Shortlist tier: no rejection required, close ≤ SMA30 + 0.5 ATR |
| 6 | Clean candles | Body ≥ 50% of range on ≥ 4 of the last 5 bars; ≤ 1 bar since the breakdown with lower wick > 50% |
| 7 | Not extended | min(SMA20, SMA30) − close ≤ 1 ATR |
| 8 | Breakdown volume | ≥ 1.5× the 20-bar average |
| 9 | Pullback volume | < 1.0× the pre-breakdown 20-bar average |

ATR is Wilder ATR(20).

## Trade plan

- **Entry:** short the rejection candle at the SMA, or the next lower high that fails below it.
- **Stop:** above the pullback (tag) high.
- **Size:** risk 0.5% of account. A single futures lot often exceeds that, so prefer MIS cash for tight intraday stops.
- **Avoid:** chasing the short after the stock is already more than 1 ATR below the SMA; stocks with doji clusters or long lower wicks at support (e.g. NTPC on 2026-12-30); stocks re-ranging after the breakdown (e.g. ASTRAL, VMM).
