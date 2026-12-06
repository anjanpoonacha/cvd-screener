import json
import math
import statistics as stats
from datetime import datetime
from pathlib import Path

from analyze_cvd_levels import flow, future, load, summarize


def spaced(indices, gap):
    out = []
    for i in indices:
        if not out or i-out[-1] >= gap:
            out.append(i)
    return len(out)


def box(bars, end, size):
    tail = bars[end-size+1:end+1]
    if len(tail) != size:
        return None
    low, high = min(b['l'] for b in tail), max(b['h'] for b in tail)
    width = high/low-1
    gap = max(3, size//6)
    floors = spaced([i for i, b in enumerate(tail) if b['l'] <= low*1.02], gap)
    ceilings = spaced([i for i, b in enumerate(tail) if b['h'] >= high*.98], gap)
    if width > .12 or floors < 3 or ceilings < 3:
        return None
    return {'start': end-size+1, 'end': end, 'size': size,
            'low': low, 'high': high, 'width_pct': width*100,
            'floor_tests': floors, 'ceiling_tests': ceilings}


def contraction(bars, end, size):
    start = end-size+1
    if start < size:
        return None
    prices = [math.log(b['c']) for b in bars[start:end+1]]
    xmean = (size-1)/2
    slope = sum((i-xmean)*(p-stats.mean(prices)) for i, p in enumerate(prices))/sum((i-xmean)**2 for i in range(size))
    trend = abs(math.exp(slope*(size-1))-1)
    returns = [math.log(bars[i]['c']/bars[i-1]['c']) for i in range(start, end+1)]
    prior = [math.log(bars[i]['c']/bars[i-1]['c']) for i in range(start-size+1, start)]
    vol, previous = stats.pstdev(returns), stats.pstdev(prior)
    if trend > .04 or previous <= 0 or vol/previous > .85:
        return None
    return {'start': start, 'end': end, 'size': size,
            'trend_pct': trend*100, 'volatility_ratio': vol/previous}


def validate(bars, end, windows):
    matches = []
    for a_size in windows:
        a = box(bars, end, a_size)
        if not a:
            continue
        for b_size in windows:
            b = contraction(bars, end, b_size)
            if not b:
                continue
            overlap = min(a_size, b_size)/max(a_size, b_size)
            if overlap >= .6:
                matches.append({'box': a, 'contraction': b, 'overlap': overlap})
    return max(matches, key=lambda m: m['box']['size']) if matches else None


def describe(bars, match):
    a, b = match['box'], match['contraction']
    start, end = a['start'], a['end']
    f = flow(bars, end, a['size'])
    direction = 'unavailable' if f is None else 'rising' if f['imbalance'] > .1 else 'falling' if f['imbalance'] < -.1 else 'neutral'
    days = len(set(x['date'] for x in bars[start:end+1]))
    after = future(bars, end)
    breakout = None
    if after:
        tail = [x for x in bars[end+1:] if x['date'] <= after['end']]
        # Two successive closes outside the base, not a single wick through it.
        for p, q in zip(tail, tail[1:]):
            if p['c'] > a['high'] and q['c'] > a['high']:
                breakout = 'up'
                break
            if p['c'] < a['low'] and q['c'] < a['low']:
                breakout = 'down'
                break
    return {'from': bars[start]['date'], 'to': bars[end]['date'],
            'sessions': days, 'bars': a['size'],
            'calendar_days': (datetime.fromisoformat(bars[end]['date'])-datetime.fromisoformat(bars[start]['date'])).days+1,
            'zone': [round(a['low'], 2), round(a['high'], 2)],
            'box': a, 'contraction': b, 'cvd_direction': direction,
            'cvd_flow': f, 'future': after, 'breakout': breakout,
            'detection_index': end}


def analyze(bars, windows):
    events = []
    cooldown = None
    for end in range(2*min(windows), len(bars)):
        if cooldown and bars[end]['date'] <= cooldown:
            continue
        m = validate(bars, end, windows)
        if not m:
            continue
        event = describe(bars, m)
        if events and m['box']['start'] <= events[-1]['detection_index']:
            continue
        events.append(event)
        cooldown = event['future']['end'] if event['future'] else bars[end]['date']
    scored = [e for e in events if e['future'] and e['cvd_direction'] != 'unavailable']
    buckets = {}
    for direction in ('all', 'rising', 'falling', 'neutral'):
        group = scored if direction == 'all' else [e for e in scored if e['cvd_direction'] == direction]
        summary = summarize(group)
        summary['up_breakouts'] = sum(e['breakout'] == 'up' for e in group)
        summary['down_breakouts'] = sum(e['breakout'] == 'down' for e in group)
        buckets[direction] = summary
    latest = validate(bars, len(bars)-1, windows)
    return {'events': events, 'buckets': buckets,
            'current': describe(bars, latest) if latest else None}


def main():
    configs = [('Daily / 15m', 'output/NSE_BSE-1D.json', [20, 30, 40]),
               ('Daily / 5m', 'output/NSE_BSE-1D-5m.json', [20, 30, 40]),
               ('188m / 5m', 'output/NSE_BSE-188.json', [40, 60, 80])]
    out = {}
    lines = ['# BSE: does rising CVD during a base precede an upmove?', '',
             'Base method A: a ≤12% price box with at least three separated floor and ceiling tests.',
             'Base method B: a ≤4% fitted closing-price trend and return volatility ≤85% of the preceding window.',
             'Both must agree at detection time with at least 60% window overlap.',
             'Windows: 20/30/40 daily bars; 40/60/80 188-minute bars (approximately the same session durations).',
             'CVD direction is reset-safe net delta during formation: normalized imbalance >+0.10 rising, <−0.10 falling, otherwise neutral.',
             'Targets: return after 20 sessions and first two-close exit above/below the base.',
             'Episodes do not share formation bars, and detections are spaced beyond the preceding outcome horizon.',
             'Selection uses no future bars; thresholds are exploratory, not optimized or independently validated.',
             'Different chart results reuse the same stock history and are not independent samples.', '']
    for name, path, windows in configs:
        bars = load(path)
        r = analyze(bars, windows)
        out[name] = r
        lines += [f'## {name}', '', '| CVD during base | Completed events | Up after 20 sessions | Mean return | First upward exit | First downward exit |',
                  '|---|---:|---:|---:|---:|---:|']
        for direction, s in r['buckets'].items():
            rate = f"{s['up_rate']*100:.0f}%" if s['n'] else '—'
            ret = f"{s['mean_return']:+.1f}%" if s['n'] else '—'
            lines.append(f"| {direction} | {s['n']} | {rate} | {ret} | {s['up_breakouts']} | {s['down_breakouts']} |")
        lines += ['', '### Validated base episodes', '',
                  '| Formation | Sessions / calendar days | Price box (₹) | CVD | Volatility ratio | 20-session return | Exit |',
                  '|---|---|---|---|---:|---:|---|']
        for e in r['events']:
            ret = f"{e['future']['return']:+.1f}%" if e['future'] else 'pending'
            lines.append(f"| {e['from']} → {e['to']} | {e['sessions']} / {e['calendar_days']} | {e['zone'][0]}–{e['zone'][1]} | {e['cvd_direction']} | {e['contraction']['volatility_ratio']:.2f} | {ret} | {e['breakout'] or 'none/pending'} |")
        lines += ['', f"Current base: {json.dumps(r['current']) if r['current'] else 'No dual-method base at the latest bar.'}", '']
        print(name, json.dumps(r['buckets']), 'current', bool(r['current']))
    Path('output/bse-base-analysis.json').write_text(json.dumps(out, indent=2))
    Path('output/bse-base-analysis.md').write_text('\n'.join(lines)+'\n')


if __name__ == '__main__':
    main()
