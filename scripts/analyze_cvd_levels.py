import argparse
import json
import math
import statistics as stats
from datetime import datetime, timezone
from pathlib import Path

from validate_levels import touches


def valid(point):
    return point is not None and all(isinstance(point.get(k), (int, float))
                                    and math.isfinite(point[k]) and abs(point[k]) < 1e50
                                    for k in ('o', 'h', 'l', 'c'))


def quarter(t):
    dt = datetime.fromtimestamp(t, timezone.utc)
    return dt.year, (dt.month-1)//3


def date(t):
    return datetime.fromtimestamp(t, timezone.utc).date().isoformat()


def load(path):
    data = json.loads(Path(path).read_text())
    cvd = {p['t']: p for p in data['cvd'] if valid(p)}
    bars = sorted({b['t']: b for b in data['bars']}.values(), key=lambda b: b['t'])
    return [{**b, 'date': date(b['t']), 'cvd': cvd.get(b['t'])} for b in bars]


def flow(bars, i, count):
    tail = bars[i-count+1:i+1]
    if len(tail) != count or any(not valid(b['cvd']) for b in tail):
        return None
    delta = [b['cvd']['c']-b['cvd']['o'] for b in tail]
    absolute = sum(abs(x) for x in delta)
    return {'net': sum(delta), 'imbalance': sum(delta)/absolute if absolute else 0,
            'positive_fraction': sum(x > 0 for x in delta)/count}


def states(bars):
    trusted = set()
    out = []
    for i, b in enumerate(bars):
        p = b['cvd']
        q = quarter(b['t'])
        dt = datetime.fromtimestamp(b['t'], timezone.utc)
        # An observed reset near the quarter start makes absolute anchor levels interpretable.
        if valid(p) and abs(p['o']) < 1 and dt.month in (1, 4, 7, 10) and dt.day <= 7:
            trusted.add(q)
        f5, f20 = flow(bars, i, 5), flow(bars, i, 20)
        sign = 'positive' if valid(p) and p['c'] > 0 else 'negative' if valid(p) and p['c'] < 0 else 'flat'
        direction = 'rising' if f5 and f5['net'] > 0 else 'falling' if f5 and f5['net'] < 0 else 'flat'
        out.append({'level': p['c'] if valid(p) else None,
                    'anchor_complete': valid(p) and q in trusted,
                    'sign': sign, 'direction': direction, 'flow5': f5, 'flow20': f20})
    return out


def future(bars, i, sessions=20):
    days = sorted(set(b['date'] for b in bars))
    pos = days.index(bars[i]['date'])
    if pos+sessions >= len(days):
        return None
    end = days[pos+sessions]
    tail = [b for b in bars[i+1:] if b['date'] <= end]
    if not tail:
        return None
    price = bars[i]['c']
    return {'return': (tail[-1]['c']/price-1)*100,
            'max_up': (max(b['h'] for b in tail)/price-1)*100,
            'max_down': (min(b['l'] for b in tail)/price-1)*100,
            'end': end}


def summarize(events):
    returns = [e['future']['return'] for e in events]
    return {'n': len(events),
            'up_rate': sum(r > 0 for r in returns)/len(returns) if returns else None,
            'mean_return': stats.mean(returns) if returns else None,
            'median_return': stats.median(returns) if returns else None,
            'mean_max_up': stats.mean(e['future']['max_up'] for e in events) if events else None,
            'mean_max_down': stats.mean(e['future']['max_down'] for e in events) if events else None}


def correlation(xs, ys):
    if len(xs) < 3:
        return None
    mx, my = stats.mean(xs), stats.mean(ys)
    sx, sy = sum((x-mx)**2 for x in xs), sum((y-my)**2 for y in ys)
    return sum((x-mx)*(y-my) for x, y in zip(xs, ys))/math.sqrt(sx*sy) if sx and sy else None


def metrics(bars, state):
    xs, ys, lagx, lagy, normalized = [], [], [], [], []
    next_matches, next_n = 0, 0
    mom_matches, mom_n, base_up = 0, 0, 0
    for i in range(1, len(bars)-1):
        b, prev, nxt = bars[i], bars[i-1], bars[i+1]
        p = b['cvd']
        if not valid(p):
            continue
        delta = p['c']-p['o']
        if b['v'] > 0:
            xs.append(delta/b['v'])
            ys.append(b['c']/prev['c']-1)
        if valid(prev['cvd']) and b['v'] > 0 and prev['v'] > 0:
            lagx.append((prev['cvd']['c']-prev['cvd']['o'])/prev['v'])
            lagy.append(delta/b['v'])
        ret = nxt['c']/b['c']-1
        if delta and ret:
            next_matches += (delta > 0) == (ret > 0)
            next_n += 1
        if i+20 < len(bars) and state[i]['flow20']:
            mom = state[i]['flow20']['net']
            f = bars[i+20]['c']/b['c']-1
            if mom and f:
                mom_matches += (mom > 0) == (f > 0)
                base_up += f > 0
                mom_n += 1
    return {'concurrent_return_delta_corr': correlation(xs, ys),
            'delta_autocorrelation': correlation(lagx, lagy),
            'next_bar_direction_accuracy': next_matches/next_n if next_n else None,
            'next_bar_n': next_n,
            'momentum20_next20_accuracy': mom_matches/mom_n if mom_n else None,
            'momentum20_n': mom_n, 'unconditional20_up_rate': base_up/mom_n if mom_n else None}


def evaluate(bars, state, row, start, end, gap):
    events = []
    for touch in touches(bars, row['price']):
        i = touch['i']
        if not start <= bars[i]['date'] <= end:
            continue
        if events and i-events[-1]['i'] < gap:
            continue
        s = state[i]
        f = future(bars, i)
        if f is None or not s['anchor_complete'] or s['flow20'] is None:
            continue
        events.append({**touch, 'date': bars[i]['date'], 'price': bars[i]['c'],
                       'state': s, 'future': f})
    buckets = {'baseline': summarize(events)}
    for role in ('support', 'resistance'):
        group = [e for e in events if e['role'] == role]
        buckets[role] = {'baseline': summarize(group)}
        for sign in ('positive', 'negative'):
            buckets[role][sign] = summarize([e for e in group if e['state']['sign'] == sign])
            for direction in ('rising', 'falling'):
                key = f'{sign}_{direction}'
                buckets[role][key] = summarize([e for e in group if e['state']['sign'] == sign
                                                and e['state']['direction'] == direction])
    return {'zone': row['zone'], 'qualified': row['qualified'], 'score': row['score'],
            'flips': row['flips'], 'buckets': buckets, 'events': events}


def cell(group):
    if not group['n']:
        return '—'
    return f"{group['n']} / {group['up_rate']*100:.0f}% / {group['mean_return']:+.1f}%"


def chart(path, configs, levels, symbol):
    data = {}
    for label, source, gap in configs:
        bars = load(source)
        data[label] = [{'t': b['t'], 'date': b['date'], 'price': b['c'],
                        'cvd': b['cvd']['c'] if valid(b['cvd']) else None,
                        'q': list(quarter(b['t']))} for b in bars]
    zones = [r for era in levels.values() for r in era['levels'] if r['qualified']]
    html = '''<!doctype html><meta charset="utf-8"><title>CVD and key levels</title>
<style>body{background:#10151d;color:#dbe4f0;font:15px system-ui;margin:24px}select{padding:8px;margin-right:12px}svg{width:100%;height:auto;background:#151e2c;border-radius:8px;margin:12px 0}text{fill:#a9bcd4;font:12px system-ui}p{color:#a9bcd4}</style>
<h1 id="title"></h1><p>Price-action zones and quarterly CVD; historical evidence, not a forecast.</p>
<select id="tf"></select><select id="span"><option value="0">Full history</option><option value="2023">Since 2023</option><option value="2025">Since 2025</option><option value="2026">2026</option></select>
<p id="tip">Hover over either chart for aligned price and CVD readings.</p>
<svg id="price" viewBox="0 0 1200 350"></svg><svg id="cvd" viewBox="0 0 1200 300"></svg>
<p>Dashed lines mark qualified zone centers; CVD lines break at quarterly resets and missing data.</p>
<script>
const DATA=__DATA__, ZONES=__ZONES__;
document.getElementById('title').textContent=__SYMBOL__+' — Price / CVD';
const tf=document.getElementById('tf'), span=document.getElementById('span');
for(const name of Object.keys(DATA)){const o=document.createElement('option');o.textContent=name;tf.append(o)}
function draw(){
 const rows=DATA[tf.value].filter(r=>!+span.value||+r.date.slice(0,4)>=+span.value);
 if(!rows.length)return;
 const x=t=>65+(t-rows[0].t)/(rows.at(-1).t-rows[0].t||1)*1070;
 for(const [id,key,height,color] of [['price','price',350,'#60a5fa'],['cvd','cvd',300,'#fb923c']]){
  const values=rows.map(r=>r[key]).filter(v=>v!==null);
  if(!values.length){document.getElementById(id).innerHTML='<text x="65" y="60">No CVD data in this period</text>';continue}
  let lo=Math.min(...values),hi=Math.max(...values);const pad=(hi-lo||1)*.08;lo-=pad;hi+=pad;
  const y=v=>height-40-(v-lo)/(hi-lo)*(height-70);
  let svg='';
  for(let i=0;i<5;i++){const v=lo+(hi-lo)*i/4;svg+=`<text x="8" y="${y(v)}">${key==='cvd'?(v/1e6).toFixed(1)+'M':v.toFixed(0)}</text>`}
  if(key==='price')for(const z of ZONES)if(z.price>=lo&&z.price<=hi)svg+=`<path d="M65 ${y(z.price)}H1135" stroke="#4ade8070" stroke-dasharray="4 5"/><text x="1070" y="${y(z.price)-4}">${z.price.toFixed(0)}</text>`;
  let previous=null,parts=[];
  for(const r of rows){if(r[key]===null){previous=null;continue}const reset=key==='cvd'&&previous&&String(previous.q)!==String(r.q);parts.push((!previous||reset?'M':'L')+x(r.t)+' '+y(r[key]));previous=r}
  svg+=`<path d="${parts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
  svg+=`<text x="65" y="${height-10}">${rows[0].date}</text><text x="1040" y="${height-10}">${rows.at(-1).date}</text>`;
  const el=document.getElementById(id);el.innerHTML=svg;
  el.onpointermove=e=>{const box=el.getBoundingClientRect(), px=(e.clientX-box.left)/box.width*1200;const t=rows[0].t+(px-65)/1070*(rows.at(-1).t-rows[0].t);const r=rows.reduce((a,b)=>Math.abs(a.t-t)<Math.abs(b.t-t)?a:b);document.getElementById('tip').textContent=r.date+' | Price ₹'+r.price.toFixed(2)+' | CVD '+(r.cvd===null?'unavailable':(r.cvd/1e6).toFixed(2)+'M')};
 }
}
tf.onchange=span.onchange=draw;draw();
</script>'''
    html = html.replace('__DATA__', json.dumps(data)).replace('__ZONES__', json.dumps(zones))
    html = html.replace('__SYMBOL__', json.dumps(symbol))
    Path(path).write_text(html)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--symbol', default='BSE')
    parser.add_argument('--daily', default='output/NSE_BSE-1D.json')
    parser.add_argument('--intraday', default='output/NSE_BSE-188.json')
    parser.add_argument('--levels', default='output/bse-level-validation.json')
    parser.add_argument('--daily5', default='output/NSE_BSE-1D-5m.json')
    parser.add_argument('--fourhour', default='output/NSE_BSE-240.json')
    parser.add_argument('--output', default='output/bse-cvd-analysis')
    args = parser.parse_args()
    levels = json.loads(Path(args.levels).read_text())
    result = {}
    lines = [f'# {args.symbol}: CVD at all price-action levels', '',
             'Exploratory historical comparison, not a validated forecast or trade recommendation.',
             'Levels are derived retrospectively; method agreement and scores are structural evidence only.',
             'Features are sampled at the first touch, never averaged over a future visit.',
             'Quarterly CVD sign is included only after an observed quarter reset; missing/sentinel data is excluded.',
             'Direction uses the sum of close-minus-open delta over five chart bars, not changes across resets.',
             'Outcomes are measured after 20 trading sessions; touches are spaced by at least 20 sessions.',
             'Support/resistance labels describe approach direction, not a guarantee that the level holds.',
             'All bucket cells show: event count / price-up frequency / mean 20-session return.',
             'Small cohorts and overlapping zones do not establish an independent statistical edge.', '']
    configs = [('Daily / 15m', args.daily, 20), ('188m / 5m', args.intraday, 40)]
    configs += [(label, path, gap) for label, path, gap in
                [('Daily / 5m', args.daily5, 20), ('4h / 5m', args.fourhour, 40)]
                if Path(path).exists()]
    for label, path, gap in configs:
        bars = load(path)
        state = states(bars)
        good = [b for b in bars if valid(b['cvd'])]
        m = metrics(bars, state)
        latest = {'date': bars[-1]['date'], 'price': bars[-1]['c'], **state[-1]}
        quarter_rows = []
        for q in sorted(set(quarter(b['t']) for b in good)):
            pairs = [(b, s) for b, s in zip(bars, state) if quarter(b['t']) == q and s['anchor_complete']]
            if not pairs:
                continue
            quarter_rows.append({'quarter': f'{q[0]}-Q{q[1]+1}', 'last_cvd': pairs[-1][0]['cvd']['c'],
                                 'net_delta': sum(b['cvd']['c']-b['cvd']['o'] for b, s in pairs),
                                 'price_return': (pairs[-1][0]['c']/pairs[0][0]['o']-1)*100})
        result[label] = {'coverage': [good[0]['date'], good[-1]['date']] if good else None,
                         'valid_cvd_bars': len(good), 'price_bars': len(bars),
                         'metrics': m, 'latest': latest, 'quarters': quarter_rows, 'eras': {}}
        lines += [f'## {label}', '', f"Valid CVD: {len(good)}/{len(bars)} bars; {result[label]['coverage']}.",
                  f"Latest price: ₹{latest['price']:.2f}; CVD: {latest['level']/1e6:+.2f}M." if latest['level'] is not None else 'Latest CVD unavailable.',
                  f"Reset-safe five-bar net: {latest['flow5']['net']/1e6:+.2f}M; twenty-bar net: {latest['flow20']['net']/1e6:+.2f}M." if latest['flow5'] and latest['flow20'] else 'Latest rolling flow unavailable.', '',
                  '### Broad metrics (not key-level forecasts)', '', '```json', json.dumps(m, indent=2), '```', '']
        for era, data in levels.items():
            start, end = data['date_range']
            rows = [evaluate(bars, state, r, start, end, gap) for r in data['levels']]
            result[label]['eras'][era] = rows
            lines += [f'### {era}: all zones', '',
                      '| Zone (₹) | Status | Approach | Baseline | CVD+ ↑ | CVD+ ↓ | CVD− ↑ | CVD− ↓ |',
                      '|---|---|---|---|---|---|---|---|']
            for r in rows:
                for role in ('support', 'resistance'):
                    g = r['buckets'][role]
                    if not g['baseline']['n']:
                        continue
                    values = ' | '.join(cell(g[k]) for k in ('baseline', 'positive_rising', 'positive_falling', 'negative_rising', 'negative_falling'))
                    lines.append(f"| {r['zone'][0]}–{r['zone'][1]} | {'Qualified' if r['qualified'] else 'Candidate'} | {role} | {values} |")
            lines.append('')
        lines += ['### Quarterly price and CVD', '', '| Quarter | Net delta (M) | Price return |', '|---|---:|---:|']
        lines += [f"| {q['quarter']} | {q['net_delta']/1e6:+.2f} | {q['price_return']:+.1f}% |" for q in quarter_rows]
        lines.append('')
    Path(args.output+'.json').write_text(json.dumps(result, indent=2))
    Path(args.output+'.md').write_text('\n'.join(lines)+'\n')
    chart(args.output+'.html', configs, levels, args.symbol)
    print(f'Saved {args.output}.md and .json')
    for label, data in result.items():
        print(label, 'coverage', data['coverage'], 'latest', data['latest'])


if __name__ == '__main__':
    main()
