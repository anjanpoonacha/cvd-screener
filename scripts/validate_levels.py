import argparse
import json
import math
import statistics as stats
from datetime import datetime, timezone
from pathlib import Path


def load(path, start, end):
    raw = json.loads(Path(path).read_text())
    bars = {}
    for bar in raw['bars']:
        day = datetime.fromtimestamp(bar['t'], timezone.utc).date().isoformat()
        if start <= day <= end and all(
            isinstance(bar.get(k), (int, float)) and math.isfinite(bar[k])
            and abs(bar[k]) < 1e50 for k in ('t', 'o', 'h', 'l', 'c')
        ):
            bars[bar['t']] = {**bar, 'date': day}
    return sorted(bars.values(), key=lambda b: b['t'])


def cluster(points, tolerance=0.015):
    groups = []
    for point in sorted(points, key=lambda p: p['price']):
        if groups and point['price'] / groups[-1][0]['price'] - 1 <= 2 * tolerance:
            groups[-1].append(point)
        else:
            groups.append([point])
    return groups


def separate(points, gap):
    out = []
    for point in sorted(points, key=lambda p: p['i']):
        if not out or point['i'] - out[-1]['i'] > gap:
            out.append(point)
    return out


def pivots(bars, window):
    points = []
    for i in range(window, len(bars) - window):
        tail = bars[i-window:i+window+1]
        for field, role, fn in [('l', 'support', min), ('h', 'resistance', max)]:
            price = bars[i][field]
            if price == fn(b[field] for b in tail):
                points.append({'price': price, 'i': i, 'role': role})
    return points


def ranges(bars, window):
    points = []
    for i in range(window-1, len(bars)):
        tail = bars[i-window+1:i+1]
        floor = min(b['l'] for b in tail)
        ceiling = max(b['h'] for b in tail)
        if ceiling / floor - 1 > 0.12:
            continue
        # Both sides must be tested on separate bars within the range.
        for field, price, role in [('l', floor, 'support'), ('h', ceiling, 'resistance')]:
            touches = [j for j, b in enumerate(tail) if abs(b[field]/price-1) <= 0.015]
            spaced = []
            for j in touches:
                if not spaced or j-spaced[-1] >= max(2, window//8):
                    spaced.append(j)
            if len(spaced) >= 3:
                points.append({'price': price, 'i': i, 'role': role})
    return points


def wicks(bars):
    points = []
    for i, b in enumerate(bars):
        span = b['h']-b['l']
        if span <= 0 or span/b['c'] < 0.015:
            continue
        if (min(b['o'], b['c'])-b['l'])/span >= 0.45:
            points.append({'price': b['l'], 'i': i, 'role': 'support'})
        if (b['h']-max(b['o'], b['c']))/span >= 0.45:
            points.append({'price': b['h'], 'i': i, 'role': 'resistance'})
    return points


def discoveries(bars, tolerance=0.015):
    methods = {
        'pivot': pivots(bars, 10),
        'range': ranges(bars, 20),
        'wick': wicks(bars),
    }
    found = []
    for method, points in methods.items():
        for group in cluster(points, tolerance):
            events = separate(group, 10)
            if len(events) >= 3:
                found.append({'price': stats.median(p['price'] for p in group),
                              'method': method, 'events': events})
    return found


def touches(bars, price, width=0.015):
    low, high = price*(1-width), price*(1+width)
    events = []
    armed = False
    side = None
    last = -100
    for i, b in enumerate(bars):
        if armed and i-last >= 10 and b['l'] <= high and b['h'] >= low:
            events.append({'i': i, 'role': 'support' if side == 'above' else 'resistance'})
            last = i
            armed = False
        if b['c'] > price*1.045:
            armed, side = True, 'above'
        elif b['c'] < price*0.955:
            armed, side = True, 'below'
    return events


def reactions(bars, price):
    out = []
    for event in touches(bars, price):
        i = event['i']
        if i+10 >= len(bars):
            continue
        # First closing move 3% away from the zone wins; no intrabar ordering assumption.
        result = 'unresolved'
        confirmed = None
        for j, b in enumerate(bars[i+1:i+11], i+1):
            if b['c'] >= price*1.03:
                result = 'up'
                confirmed = j
                break
            if b['c'] <= price*0.97:
                result = 'down'
                confirmed = j
                break
        held = (event['role'] == 'support' and result == 'up') or (
            event['role'] == 'resistance' and result == 'down')
        out.append({**event, 'date': bars[i]['date'], 'result': result,
                    'confirmed_i': confirmed, 'rejected': held})
    return out


def flips(bars, price):
    out = []
    last = -100
    prior = reactions(bars, price)
    for i in range(5, len(bars)-20):
        if i-last < 20:
            continue
        old = bars[i-5:i-2]
        new = bars[i-2:i+1]
        for direction in ('up', 'down'):
            if direction == 'up':
                crossed = all(b['c'] < price*.985 for b in old) and all(b['c'] > price*1.015 for b in new)
            else:
                crossed = all(b['c'] > price*1.015 for b in old) and all(b['c'] < price*.985 for b in new)
            if not crossed:
                continue
            old_role = 'resistance' if direction == 'up' else 'support'
            evidence = [e for e in prior if e['rejected'] and e['role'] == old_role
                        and e['confirmed_i'] < i-5]
            if not evidence:
                continue
            for j in range(i+1, min(i+21, len(bars)-3)):
                b = bars[j]
                if b['l'] <= price*1.015 and b['h'] >= price*.985:
                    held = all(x['c'] > price for x in bars[j+1:j+4]) if direction == 'up' else all(x['c'] < price for x in bars[j+1:j+4])
                    if held:
                        out.append({'break': bars[i]['date'], 'retest': b['date'],
                                    'previous_role': old_role, 'previous_reaction': evidence[-1]['date'],
                                    'confirmed': bars[j+3]['date'],
                                    'new_role': 'support' if direction == 'up' else 'resistance'})
                        last = j
                    break
    return out


def score(methods, rejections, stable, flips):
    base = len(methods) + min(rejections//3, 3) + stable//3
    bonus = 2 * min(len(flips), 3)
    return {'base': base, 'role_flip_bonus': bonus, 'total': base+bonus}


def stability(bars, price):
    checks = []
    for method, windows in [('pivot', (5, 10, 15)), ('range', (15, 20, 30))]:
        for window in windows:
            points = pivots(bars, window) if method == 'pivot' else ranges(bars, window)
            near = [p for p in points if abs(p['price']/price-1) <= .025]
            checks.append(len(separate(near, 10)) >= 3)
    return sum(checks)


def evaluate(bars):
    found = discoveries(bars)
    for field, fn in [('l', min), ('h', max)]:
        price = fn(b[field] for b in bars)
        if not any(abs(f['price']/price-1) <= .02 for f in found):
            found.append({'price': price, 'method': 'extreme', 'events': []})
    groups = cluster([{'price': f['price'], 'i': n, 'found': f} for n, f in enumerate(found)], .01)
    raw = {'pivot': pivots(bars, 10), 'range': ranges(bars, 20), 'wick': wicks(bars)}
    rows = []
    for group in groups:
        price = stats.median(p['price'] for p in group)
        evidence = {}
        for method, points in raw.items():
            near = [p for p in points if abs(p['price']/price-1) <= .025]
            events = separate(near, 10)
            if len(events) >= 3:
                evidence[method] = [bars[e['i']]['date'] for e in events]
        methods = sorted(evidence)
        events = reactions(bars, price)
        holds = [e for e in events if e['rejected']]
        stable = stability(bars, price)
        flip = flips(bars, price)
        agreement = len(methods) >= 2
        qualified = agreement and len(holds) >= 3 and stable >= 3
        roles = sorted(set(e['role'] for e in holds))
        rows.append({'price': round(price, 2), 'zone': [round(price*.985, 2), round(price*1.015, 2)],
                     'methods': methods, 'evidence': evidence, 'stability': stable,
                     'touches': len(events), 'rejections': len(holds), 'roles': roles,
                     'score': score(methods, len(holds), stable, flip),
                     'flips': flip, 'qualified': qualified, 'events': events})
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--daily', default='output/NSE_PFC-15m-intrabar.json')
    parser.add_argument('--intraday', default='output/NSE_PFC-188m.json')
    parser.add_argument('--symbol', default='PFC')
    parser.add_argument('--output', default='output/pfc-level-validation')
    parser.add_argument('--start', default='2014-04-01')
    parser.add_argument('--end', default='2026-12-04')
    parser.add_argument('--split', default='2023-02-01')
    args = parser.parse_args()
    eras = [('Earlier history', args.start, args.split),
            ('Recent history', args.split, args.end)]
    if args.split == args.start:
        eras = [('Full history', args.start, args.end)]
    else:
        from datetime import timedelta
        eras[0] = (eras[0][0], args.start,
                   (datetime.fromisoformat(args.split)-timedelta(days=1)).date().isoformat())
    result = {}
    lines = [f'# {args.symbol} price-action level validation', '',
             'Retrospective structural evidence, not prediction accuracy or guaranteed support.',
             'All discovery uses price only; CVD is excluded.', '',
             'P = swing pivots; R = tight-range boundaries; W = repeated wick rejection.',
             'Method agreement allows ±2.5% around the candidate center; adjacent zones can overlap.',
             'Qualified = two discovery methods, three separated rejections, and three of six stability checks.',
             'Zones are ±1.5%; reactions use the first ±3% closing move within ten bars after a touch.',
             'Touches require a prior 4.5% departure and ten-bar spacing.',
             'Flip evidence requires a proven prior rejection in the opposite role, sustained crossing, a retest, and three closes on the new side.',
             'Structural score = method count + rejection points (one per three, capped at three) + stability points (one per three checks).',
             'Each confirmed role reversal adds two bonus points, capped at six; the score ranks evidence, not trading probability.',
             'Daily and 188m share underlying prices; their agreement is corroboration, not independent samples.', '']
    for name, start, end in eras:
        bars = load(args.daily, start, end)
        intraday = load(args.intraday, start, end)
        if not bars:
            continue
        rows = evaluate(bars)
        ip = pivots(intraday, 10) if len(intraday) > 21 else []
        for row in rows:
            near = [p for p in ip if abs(p['price']/row['price']-1) <= .025]
            row['188m_pivots'] = len(separate(near, 20))
        result[name] = {'date_range': [start, end], 'bars': len(bars),
                        '188m_coverage': [intraday[0]['date'], intraday[-1]['date']] if intraday else None,
                        'levels': rows}
        lines += [f'## {name}', '', '| Zone (₹) | Methods | Rejections / tests | Stability / 6 | Flips | Score (flip bonus) | 188m pivots | Status |',
                  '|---|---|---:|---:|---:|---:|---:|---|']
        for r in rows:
            methods = ', '.join(m[0].upper() for m in r['methods'])
            status = 'Qualified' if r['qualified'] else 'Candidate'
            lines.append(f"| {r['zone'][0]}–{r['zone'][1]} | {methods} | {r['rejections']}/{r['touches']} | {r['stability']} | {len(r['flips'])} | {r['score']['total']} (+{r['score']['role_flip_bonus']}) | {r['188m_pivots']} | {status} |")
        lines.append('')
    Path(args.output+'.json').write_text(json.dumps(result, indent=2))
    Path(args.output+'.md').write_text('\n'.join(lines)+'\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
