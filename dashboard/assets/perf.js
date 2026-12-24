'use strict';
(() => {
  const SVGNS = 'http://www.w3.org/2000/svg';
  const html = document.documentElement;
  // Set by tools/build-site.js: the relative site root, and on result pages the results path
  const ROOT = html.dataset.root ?? '.';
  const PATH = html.dataset.path;
  const MANIFEST_URL = `${ROOT}/dashboard/manifest.json`;
  const ASSETS = `${ROOT}/dashboard/assets`;
  const REPO_URL = 'https://github.com/CyclopsMC/cyclops-performance-results';
  const encodePath = p => p.split('/').map(encodeURIComponent).join('/');
  const homeUrl = `${ROOT}/index.html`;

  const KINDS = [
    ['benchmarks', 'Benchmarks', 'Benchmarks'],
  ];
  // Kinds not listed above get a label from their directory name, e.g. benchmarks-memory -> Memory
  const prettyKind = k => { const t = k.replace(/^benchmarks-/, '').replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
  const KIND_SHORT = new Proxy(Object.fromEntries(KINDS.map(([k, s]) => [k, s])), { get: (o, k) => o[k] ?? prettyKind(String(k)) });
  const KIND_TITLE = new Proxy(Object.fromEntries(KINDS.map(([k, , t]) => [k, t])), { get: (o, k) => o[k] ?? prettyKind(String(k)) });
  const kindOrder = k => { const i = KINDS.findIndex(([x]) => x === k); return i < 0 ? 99 : i; };
  // CyclopsMC/IntegratedDynamics -> Integrated Dynamics
  const projectName = id => id.split('/').pop().replace(/([a-z])([A-Z])/g, '$1 $2');
  const refLabel = ref => ref.replace(/^refs\/tags\//, '');
  // NETWORK LOAD -> Network load
  const groupLabel = g => !g ? 'Other' : g === g.toUpperCase() ? g.charAt(0) + g.slice(1).toLowerCase() : g;

  // Version lines: master-26.4 -> 26.4, master-1.21-lts -> 1.21-lts
  function versionOf(ref) {
    const m = ref.match(/^(?:master|main)-(\d+(?:\.\d+)*)(-lts)?$/);
    return m ? { nums: m[1].split('.').map(Number), lts: !!m[2], label: m[1] + (m[2] ?? '') } : null;
  }
  // Newest version first, each version line before its LTS line, unversioned names last
  function versionCmp(a, b) {
    const x = versionOf(a), y = versionOf(b);
    if (!x || !y) return (x ? -1 : y ? 1 : 0) || a.localeCompare(b);
    for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
      const d = (y.nums[i] ?? -1) - (x.nums[i] ?? -1);
      if (d) return d;
    }
    return x.lts - y.lts;
  }

  // ---------- DOM helpers

  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  function s(tag, attrs = {}, parent) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }

  function stext(parent, x, y, text, attrs = {}) {
    const t = s('text', { x, y, ...attrs }, parent);
    t.textContent = text;
    return t;
  }

  // ---------- Formatting

  const nf = (v, d) => v.toLocaleString('en-US', { maximumFractionDigits: d });
  function sig(v, n = 3) {
    if (!Number.isFinite(v) || v === 0) return String(v);
    const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(v))));
    return nf(v, Math.min(d, 3));
  }
  function fmtMs(v) {
    if (v < 1000) return `${sig(v)} ms`;
    const sec = v / 1000;
    return sec < 1000 ? `${sig(sec)} s` : `${sig(sec / 60)} min`;
  }
  // For operations that take anything from nanoseconds to seconds
  function fmtTime(v) {
    const a = Math.abs(v);
    if (a === 0) return '0 ms';
    return a >= 1000 ? `${sig(v / 1000)} s` : a >= 1 ? `${sig(v)} ms` : a >= 1e-3 ? `${sig(v * 1e3)} µs` : `${sig(v * 1e6)} ns`;
  }
  function fmtBytes(v) {
    if (v < 1024) return `${nf(v, 0)} B`;
    return v < 1024 ** 2 ? `${sig(v / 1024)} KiB` : `${sig(v / 1024 ** 2)} MiB`;
  }
  const fmtDate = ts => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtDateTime = ts => new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function ago(ts) {
    const days = (Date.now() - ts) / 864e5;
    if (days < 1) return 'today';
    if (days < 2) return 'yesterday';
    if (days < 60) return `${Math.round(days)} days ago`;
    if (days < 730) return `${Math.round(days / 30.4)} months ago`;
    return `${Math.round(days / 365)} years ago`;
  }

  // Tolerances follow the run-to-run noise on the version lines, which keeps about 85% of heatmap cells gray.
  // abs: differences up to this much are noise whatever the ratio, e.g. network loads rounded to 0.01 ms.
  // groupTol: tolerance for the geometric mean over a benchmark group, which is less noisy than a single benchmark.
  const TIME = { fmt: fmtMs, better: 'faster', worse: 'slower', tol: 1.5, bins: [1.5, 2, 3], abs: 0.05, groupTol: 1.25 };
  const BYTES = { fmt: fmtBytes, better: 'smaller', worse: 'larger', tol: 1.005, bins: [1.005, 1.02, 1.1], tickUnit: v => (v >= 1024 ** 2 ? 1024 ** 2 : 1024) };
  const UNITS = {
    'tick time (ms)': TIME,
    'ms': TIME,
    'frame time (ms)': { ...TIME, tol: 1.3, bins: [1.3, 1.6, 2] },
    'operation time (ms)': { ...TIME, fmt: fmtTime, abs: 5e-5, log: true },
    'bytes': BYTES,
    'bytes per slot': { ...BYTES, fmt: v => `${sig(v)} B per slot`, axis: v => `${sig(v)} B`, tickUnit: null },
    'allocation per tick (bytes)': { ...BYTES, fmt: v => `${fmtBytes(v)} per tick`, axis: fmtBytes, tol: 1.1, bins: [1.1, 1.5, 2] },
  };
  // Units added later fall back on their suffix, e.g. "render time (ms)", without an absolute tolerance tuned for another unit
  const unitCache = new Map();
  function unitOf(u) {
    if (!unitCache.has(u)) {
      unitCache.set(u, UNITS[u] ?? (/\(ms\)$/.test(u) ? { ...TIME, fmt: fmtTime, abs: 0 }
        : /\(bytes\)$/.test(u) ? BYTES
          : { fmt: v => `${sig(v)} ${u}`, better: 'lower', worse: 'higher', tol: 1.05, bins: [1.05, 1.25, 1.6] }));
    }
    return unitCache.get(u);
  }

  // r < 1 always means better: value/base, or base/value when higher is better
  const relRatio = (value, base, higher) => (higher ? base / value : value / base);
  const withinAbs = (value, base, U) => Math.abs(value - base) <= (U.abs ?? 0);
  const words = (unit, higher) => (higher && !UNITS[unit] ? ['higher', 'lower'] : [unitOf(unit).better, unitOf(unit).worse]);
  function ratioInfo(value, base, unit, higher) {
    const U = unitOf(unit);
    if (!Number.isFinite(value) || !Number.isFinite(base)) return { cls: 'na', text: '–' };
    if (withinAbs(value, base, U)) return { r: 1, cls: 'eq', text: 'about equal' };
    if (!(value > 0) || !(base > 0)) {
      // There is no ratio from or to zero, so the difference is shown instead
      const better = (value < base) !== !!higher;
      return { cls: better ? 'better' : 'worse', up: !!higher, text: `${U.fmt(Math.abs(value - base))} ${words(unit, higher)[better ? 0 : 1]}` };
    }
    return relInfo(relRatio(value, base, higher), unit, higher);
  }
  function relInfo(r, unit, higher, tol = unitOf(unit).tol) {
    if (!(r > 0)) return { cls: 'na', text: '–' };
    const [better, worse] = words(unit, higher);
    const f = r >= 1 ? r : 1 / r;
    if (f < tol) return { r, cls: 'eq', text: 'about equal' };
    const num = f >= 10 ? nf(f, 0) : f >= 1.1 ? nf(f, 1) : nf(f, 2);
    return { r, cls: r < 1 ? 'better' : 'worse', up: !!higher, text: `${num}× ${r < 1 ? better : worse}` };
  }
  // The arrow follows the value: down for a lower value, which is better unless higher is better
  const deltaClass = info => `pf-delta-${info.cls}${info.up ? ' pf-up' : ''}`;

  // Seven diverging classes: three per arm, plus "about equal", binned per unit to stay above measurement noise.
  function changeClass(level, base, unit, higher) {
    const U = unitOf(unit);
    if (!Number.isFinite(level) || !Number.isFinite(base)) return null;
    if (withinAbs(level, base, U)) return 'c-eq';
    const better = (level < base) !== !!higher;
    if (!(level > 0) || !(base > 0)) return better ? 'c-f3' : 'c-s3';
    const [b1, b2, b3] = U.bins;
    const r = relRatio(level, base, higher), f = r >= 1 ? r : 1 / r;
    if (f < Math.max(b1, 1.0001)) return 'c-eq';
    return `c-${better ? 'f' : 's'}${f < b2 ? 1 : f < b3 ? 2 : 3}`;
  }

  function splitName(name) {
    for (const sep of [': ', ' - ', ' > ']) {
      const i = name.indexOf(sep);
      if (i > 0) return { group: name.slice(0, i), short: name.slice(i + sep.length) };
    }
    return { group: '', short: name };
  }

  function prettyExtra(extra) {
    if (!extra || extra === 'None') return [];
    return extra.split(/;\s|\n/).map(part => {
      const m = part.match(/^(.+?):\s*\[(.*)\]$/);
      if (!m) return part.trim();
      const vals = m[2].split(',').map(v => v.trim());
      if (vals.every(v => v === 'false')) return null;
      const uniq = [...new Set(vals)];
      return `${m[1]}: ${uniq.length === 1 ? uniq[0] : vals.join(', ')}`;
    }).filter(Boolean);
  }

  // ---------- Stats

  function median(arr) {
    const v = arr.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return NaN;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  function centeredMedian(values, w) {
    const half = w >> 1;
    return values.map((_, i) => median(values.slice(Math.max(0, i - half), i + half + 1)));
  }
  function trailingBase(values, i, k) {
    const prev = [];
    for (let j = i - 1; j >= 0 && prev.length < k; j--) if (Number.isFinite(values[j])) prev.push(values[j]);
    return prev.length >= Math.min(3, k) ? median(prev) : NaN;
  }
  const geomean = rs => Math.exp(rs.reduce((a, r) => a + Math.log(r), 0) / rs.length);
  // Median of the last measured runs from index `from` against the median of the first, so one noisy run can't flip it
  function spanChange(values, unit, higher, from = 0) {
    const measured = values.flatMap((x, i) => (i >= from && Number.isFinite(x) ? [i] : []));
    const n = Math.min(5, measured.length >> 1);
    if (n === 0) return null;
    const first = measured.slice(0, n), last = measured.slice(-n);
    return { n, firstIdx: first[0], info: ratioInfo(median(last.map(i => values[i])), median(first.map(i => values[i])), unit, higher) };
  }

  // ---------- Data

  const cache = new Map();
  function loadData(path) {
    if (!cache.has(path)) {
      cache.set(path, fetch(`${ROOT}/${encodePath(path)}/data.js`).then(res => {
        if (!res.ok) throw new Error(`Could not load ${path}/data.js (${res.status})`);
        return res.text();
      }).then(text => JSON.parse(text.slice(text.indexOf('{')))));
    }
    return cache.get(path);
  }

  // Tools for which github-action-benchmark treats a higher value as better
  const BIGGER_IS_BETTER = new Set(['customBiggerIsBetter', 'benchmarkjs', 'pytest']);

  // Each benchmark job stores its own entry list; runs of the same commit are paired up as in tools/build-site.js
  function mergeRuns(data) {
    const runs = new Map();
    for (const entries of Object.values(data.entries)) {
      const seen = new Map();
      for (const e of entries) {
        const k = seen.get(e.commit.id) ?? 0;
        seen.set(e.commit.id, k + 1);
        const key = `${e.commit.id}#${k}`;
        const benches = e.benches.map(b => ({ ...b, higher: BIGGER_IS_BETTER.has(e.tool) }));
        const run = runs.get(key);
        if (run) { run.benches.push(...benches); run.date = Math.min(run.date, e.date); }
        else runs.set(key, { commit: e.commit, date: e.date, benches });
      }
    }
    return [...runs.values()].sort((a, b) => a.date - b.date);
  }

  function extract(data) {
    const entries = mergeRuns(data);
    const runs = entries.map((e, i) => ({ i, commit: e.commit, date: e.date, label: e.commit.id.slice(0, 7) }));
    const benches = new Map();
    entries.forEach((e, i) => {
      for (const b of e.benches) {
        let series = benches.get(b.name);
        if (!series) {
          benches.set(b.name, series = { name: b.name, unit: b.unit, ...splitName(b.name), values: new Array(entries.length).fill(NaN), ran: new Array(entries.length).fill(false), extra: [], range: [] });
        }
        series.values[i] = typeof b.value === 'number' ? b.value : NaN;
        series.ran[i] = true;
        if (b.higher) series.higher = true;
        if (b.extra) series.extra[i] = b.extra;
        if (b.range) series.range[i] = b.range;
      }
    });
    return { name: Object.keys(data.entries).join(', '), repoUrl: data.repoUrl, runs, benches: [...benches.values()] };
  }

  // Values cut off at the start are kept in `before`, as the trailing baseline of the first runs
  function sliceSeries(series, from) {
    return {
      ...series,
      runs: series.runs.slice(from).map((r, i) => ({ ...r, i })),
      benches: series.benches.map(b => ({
        ...b, values: b.values.slice(from), ran: b.ran.slice(from), extra: b.extra.slice(from), range: b.range.slice(from),
        before: [...(b.before ?? []), ...b.values.slice(0, from)],
      })),
    };
  }

  function semverKey(ref) {
    const m = refLabel(ref).match(/(\d+)\.(\d+)\.(\d+)/);
    return m ? m.slice(1).map(Number) : [0, 0, 0];
  }
  const semverCmp = (a, b) => { const x = semverKey(a), y = semverKey(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

  function tagsOf(project, kind) {
    return Object.values(project.refs).filter(r => r.type === 'tag' && r.kinds[kind]).map(r => r.ref).sort(semverCmp);
  }

  // ---------- Tooltip

  const tooltip = h('div', { class: 'pf-tooltip', hidden: true, role: 'status' });
  function showTooltip(content, clientX, clientY) {
    if (!tooltip.isConnected) document.body.append(tooltip);
    tooltip.replaceChildren(...content);
    tooltip.hidden = false;
    const { width, height } = tooltip.getBoundingClientRect();
    let x = clientX + 14, y = clientY + 14;
    if (x + width > window.innerWidth - 8) x = clientX - width - 14;
    if (y + height > window.innerHeight - 8) y = Math.max(8, clientY - height - 14);
    tooltip.style.left = `${Math.max(8, x)}px`;
    tooltip.style.top = `${y}px`;
  }
  const hideTooltip = () => { tooltip.hidden = true; };

  function runTooltip(run, lines) {
    const c = run.commit;
    const msg = (c.message || '').split('\n')[0];
    return [
      ...lines,
      run.tag ? h('div', { class: 't-title', text: refLabel(run.tag) }) : null,
      msg ? h('div', { class: 't-msg', text: msg.length > 90 ? `${msg.slice(0, 88)}…` : msg }) : null,
      h('div', { class: 't-meta' }, h('code', { text: c.id.slice(0, 7) }), ` ${fmtDateTime(run.date)}${c.author?.username ? ` · @${c.author.username}` : ''}`),
    ].filter(Boolean);
  }

  // ---------- Scales and ticks

  function scaleLinear(d0, d1, r0, r1) {
    const k = (r1 - r0) / ((d1 - d0) || 1);
    const f = v => r0 + (v - d0) * k;
    f.invert = p => d0 + (p - r0) / k;
    return f;
  }
  function scaleLog(d0, d1, r0, r1) {
    const l0 = Math.log10(d0), k = (r1 - r0) / ((Math.log10(d1) - l0) || 1);
    return v => r0 + (Math.log10(v) - l0) * k;
  }
  function niceStep(span, count) {
    const raw = span / count, mag = 10 ** Math.floor(Math.log10(raw)), e = raw / mag;
    return (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
  }
  function yAxis(values, log, height, tickUnit) {
    const v = values.filter(x => Number.isFinite(x) && (!log || x > 0));
    if (!v.length) return null;
    let lo = Math.min(...v), hi = Math.max(...v);
    if (log) {
      lo /= 1.15; hi *= 1.15;
      if (hi / lo < 3) { const mid = Math.sqrt(lo * hi); lo = mid / 1.8; hi = mid * 1.8; }
      const ticks = [];
      for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
        for (const m of [1, 2, 5]) { const t = m * 10 ** e; if (t >= lo && t <= hi) ticks.push(t); }
      }
      const decades = Math.log10(hi / lo);
      let shown = decades > 2.5 ? ticks.filter(t => Math.abs(Math.log10(t) % 1) < 1e-9) : ticks;
      if (shown.length < 3) {
        const step = niceStep(hi - lo, 3);
        shown = [];
        for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) shown.push(Number(t.toPrecision(12)));
      }
      return { scale: scaleLog(lo, hi, height, 0), ticks: shown };
    }
    const pad = (hi - lo) * 0.12 || hi * 0.05 || 1;
    lo = Math.max(lo >= 0 ? 0 : -Infinity, lo - pad); hi += pad;
    const u = tickUnit ? tickUnit(hi) : 1;
    const step = niceStep((hi - lo) / u, 4) * u;
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Number(t.toPrecision(12)));
    return { scale: scaleLinear(lo, hi, height, 0), ticks };
  }

  // Month-boundary ticks over an index axis, thinned to keep labels apart.
  function timeTicks(runs, x, minGap = 64) {
    const marks = [];
    let prev = null;
    runs.forEach((run, i) => {
      const d = new Date(run.date), key = d.getFullYear() * 12 + d.getMonth();
      if (prev !== null && key !== prev) marks.push({ i, d, key });
      prev = key;
    });
    for (const step of [1, 2, 3, 6, 12, 24]) {
      const picked = marks.filter(m => m.key % step === 0);
      const ok = picked.every((m, j) => j === 0 || x(m.i) - x(picked[j - 1].i) >= minGap);
      if (ok) {
        const ticks = picked.map(m => ({
          i: m.i,
          label: step >= 12 || m.d.getMonth() === 0 ? String(m.d.getFullYear()) : m.d.toLocaleDateString('en-GB', { month: 'short' }),
        }));
        const d0 = new Date(runs[0].date);
        if (!ticks.length || x(ticks[0].i) - x(0) >= minGap * 1.2) {
          ticks.unshift({ i: 0, label: d0.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }), start: true });
        } else if (!/^\d{4}$/.test(ticks[0].label)) {
          ticks[0].label += ` ${new Date(runs[ticks[0].i].date).getFullYear()}`;
        }
        return ticks;
      }
    }
    return [];
  }

  function labelTicks(runs, x, minGap = 44) {
    const out = [];
    for (let i = runs.length - 1; i >= 0; i--) {
      if (out.length && x(out[out.length - 1].i) - x(i) < minGap) continue;
      out.push({ i, label: runs[i].tickLabel });
    }
    return out.reverse();
  }

  // ---------- Line chart: raw runs as faint dots, a rolling median as the line, releases as hairlines.

  function lineChart(bench, runs, opts = {}) {
    const U = unitOf(bench.unit);
    const log = opts.log ?? !!U.log;
    const height = opts.height ?? 180;
    const wrap = h('div', { class: 'pf-chart', tabindex: 0, role: 'img', 'aria-label': `${bench.name} over ${runs.length} runs` });
    const render = () => {
      const width = wrap.clientWidth || 600;
      const m = { top: opts.releases?.length ? 18 : 8, right: 10, bottom: 22, left: 56 };
      const pw = width - m.left - m.right, ph = height - m.top - m.bottom;
      const values = bench.values;
      const trend = opts.trend === false ? null : centeredMedian(values, opts.window ?? 7);
      const y = yAxis(values, log, ph, U.tickUnit);
      wrap.replaceChildren();
      if (!y) { wrap.append(h('p', { class: 'pf-muted', text: 'No values in this range.' })); return; }
      const x = scaleLinear(0, Math.max(1, runs.length - 1), 0, pw);
      const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}` }, wrap);
      const g = s('g', { transform: `translate(${m.left},${m.top})` }, root);

      for (const t of y.ticks) {
        const ty = Math.round(y.scale(t)) + 0.5;
        s('line', { class: 'pf-grid-line', x1: 0, x2: pw, y1: ty, y2: ty }, g);
        stext(g, -8, ty + 4, (U.axis ?? U.fmt)(t), { class: 'pf-tick', 'text-anchor': 'end' });
      }
      s('line', { class: 'pf-axis-line', x1: 0, x2: pw, y1: ph + 0.5, y2: ph + 0.5 }, g);
      const xt = opts.categorical ? labelTicks(runs, x) : timeTicks(runs, x);
      for (const t of xt) stext(g, x(t.i), ph + 16, t.label, { class: 'pf-tick', 'text-anchor': t.start ? 'start' : 'middle' });

      let lastLabelX = Infinity;
      for (const rel of [...(opts.releases ?? [])].reverse()) {
        const rx = Math.round(x(rel.i)) + 0.5;
        s('line', { class: 'pf-release', x1: rx, x2: rx, y1: 0, y2: ph }, g);
        if (lastLabelX - rx > 40) { stext(g, rx, -6, rel.label, { class: 'pf-release-label', 'text-anchor': 'middle' }); lastLabelX = rx; }
      }

      const r = runs.length > 150 ? 1.75 : runs.length > 60 ? 2.25 : 3;
      values.forEach((v, i) => {
        if (Number.isFinite(v) && (!log || v > 0)) s('circle', { class: 'pf-raw', cx: x(i), cy: y.scale(v), r }, g);
      });
      if (trend) {
        let d = '';
        trend.forEach((v, i) => { if (Number.isFinite(v) && (!log || v > 0)) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y.scale(v).toFixed(1)}`; });
        s('path', { class: 'pf-trend', d }, g);
      }

      const cross = s('line', { class: 'pf-cross', y1: 0, y2: ph, visibility: 'hidden' }, g);
      const focus = s('circle', { class: 'pf-focus', r: 4.5, visibility: 'hidden' }, g);
      const hit = s('rect', { class: 'pf-hit', x: -4, y: -m.top, width: pw + 8, height: ph + m.top }, g);
      let active = -1;
      const setActive = (i, cx, cy) => {
        active = i;
        const v = values[i];
        cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
        if (Number.isFinite(v) && (!log || v > 0)) {
          focus.setAttribute('cx', x(i)); focus.setAttribute('cy', y.scale(v)); focus.setAttribute('visibility', 'visible');
        } else focus.setAttribute('visibility', 'hidden');
        const lines = [
          h('div', { class: 't-value', text: Number.isFinite(v) ? U.fmt(v) : bench.ran[i] === false ? 'Not measured in this run' : 'No value (failed)' }),
          trend && Number.isFinite(trend[i]) ? h('div', { class: 't-row' }, h('span', { class: 't-key', style: 'background:var(--tip-mark)' }), `Rolling median ${U.fmt(trend[i])}`) : null,
          bench.range[i] ? h('div', { class: 't-meta', text: `Range ${bench.range[i]}` }) : null,
          ...prettyExtra(bench.extra[i]).slice(0, 4).map(t => h('div', { class: 't-meta', text: t })),
        ].filter(Boolean);
        const box = wrap.getBoundingClientRect();
        showTooltip(runTooltip(runs[i], lines), cx ?? box.left + m.left + x(i), cy ?? box.top + m.top + ph / 2);
      };
      const clear = () => { active = -1; cross.setAttribute('visibility', 'hidden'); focus.setAttribute('visibility', 'hidden'); hideTooltip(); };
      hit.addEventListener('pointermove', ev => {
        const box = root.getBoundingClientRect();
        const i = Math.max(0, Math.min(runs.length - 1, Math.round(x.invert(ev.clientX - box.left - m.left))));
        setActive(i, ev.clientX, ev.clientY);
      });
      hit.addEventListener('pointerleave', clear);
      hit.addEventListener('click', () => { if (active >= 0) openLink(runs[active].commit.url); });
      wrap.onkeydown = ev => {
        if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
          ev.preventDefault();
          setActive(Math.max(0, Math.min(runs.length - 1, (active < 0 ? runs.length : active) + (ev.key === 'ArrowLeft' ? -1 : 1))));
        } else if (ev.key === 'Enter' && active >= 0) openLink(runs[active].commit.url);
      };
      wrap.onblur = clear;
    };
    requestAnimationFrame(render);
    new ResizeObserver(() => render()).observe(wrap);
    return wrap;
  }

  function sparkline(values, width = 180, height = 36) {
    const root = s('svg', { width: '100%', height, viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const trend = centeredMedian(values, 5).map((v, i) => [i, v]).filter(([, v]) => Number.isFinite(v));
    if (trend.length < 2) return root;
    const vs = trend.map(([, v]) => v);
    const lo = Math.min(...vs), hi = Math.max(...vs);
    const x = scaleLinear(0, values.length - 1, 2, width - 4), y = scaleLinear(lo, hi === lo ? lo + 1 : hi, height - 4, 4);
    s('path', { class: 'pf-spark', 'vector-effect': 'non-scaling-stroke', d: trend.map(([i, v], j) => `${j ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('') }, root);
    const [li, lv] = trend[trend.length - 1];
    s('circle', { class: 'pf-spark-end', cx: x(li), cy: y(lv), r: 3.5 }, root);
    return root;
  }

  // ---------- Heatmap: one row per benchmark, one column per run, colored by change.

  function heatmap(rows, runs, opts = {}) {
    if (!rows.length) return h('p', { class: 'pf-note', text: opts.emptyText ?? 'Nothing to show for this selection.' });
    const wrap = h('div', { class: 'pf-chart' });
    const render = () => {
      const width = wrap.clientWidth || 900;
      // Too narrow for a label column: each row puts its label above the cells instead
      const stacked = width - (opts.labelWidth ?? 120) - 150 < 260;
      const labelH = stacked ? 16 : 0, cellH = 18, rowH = labelH + cellH;
      const top = opts.releases?.length ? 44 : 20;
      const m = stacked ? { top, right: 0, bottom: 6, left: 0 } : { top, right: 150, bottom: 6, left: opts.labelWidth ?? 120 };
      const pw = width - m.left - m.right;
      const fitX = (v, anchor) => !stacked ? v : anchor === 'middle' ? Math.min(pw - 18, Math.max(18, v)) : Math.min(v, pw - 30);
      const height = m.top + rows.length * rowH + m.bottom;
      const cw = pw / runs.length;
      const gap = cw >= 5 ? 1 : 0;
      wrap.replaceChildren();
      const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}` }, wrap);
      const g = s('g', { transform: `translate(${m.left},${m.top})` }, root);
      const x = i => i * cw;

      const ticks = opts.categorical ? labelTicks(runs, i => x(i) + cw / 2, 44) : timeTicks(runs, x, 56);
      const tickAnchor = opts.categorical ? 'middle' : 'start';
      for (const t of ticks) stext(g, fitX(x(t.i) + (opts.categorical ? cw / 2 : 0), tickAnchor), -6, t.label, { class: 'pf-tick', 'text-anchor': tickAnchor });
      let lastLabelX = Infinity;
      for (const rel of [...(opts.releases ?? [])].reverse()) {
        const rx = Math.round(x(rel.i)) + 0.5;
        // Labels sit above the month row; the line skips it so month text stays readable
        s('line', { class: 'pf-release', x1: rx, x2: rx, y1: -28, y2: -20 }, g);
        if (stacked) s('path', { class: 'pf-release', d: rows.map((_, ri) => `M${rx},${ri * rowH + labelH - 1}v${cellH + 1}`).join('') }, g);
        else s('line', { class: 'pf-release', x1: rx, x2: rx, y1: -2, y2: rows.length * rowH }, g);
        if (lastLabelX - rx > 40) { stext(g, fitX(rx, 'middle'), -31, rel.label, { class: 'pf-release-label', 'text-anchor': 'middle' }); lastLabelX = rx; }
      }

      rows.forEach((row, ri) => {
        const ry = ri * rowH;
        const rg = s('g', { class: `pf-row${opts.active === row.name ? ' active' : ''}` }, g);
        s('rect', { class: 'pf-row-bg', x: -m.left, y: ry, width: width, height: rowH }, rg);
        const cy = ry + labelH;
        s('rect', { class: 'pf-lane', x: 0, y: cy + 1, width: pw, height: cellH - 2 }, rg);
        const label = stacked
          ? stext(rg, 0, ry + 12, row.label, { class: 'pf-label' })
          : stext(rg, -8, ry + rowH / 2 + 4, row.label, { class: 'pf-label', 'text-anchor': 'end' });
        const maxChars = Math.floor((stacked ? pw - 84 : m.left - 14) / 6.6);
        if (row.label.length > maxChars) { label.textContent = `${row.label.slice(0, maxChars - 1)}…`; s('title', {}, label).textContent = row.label; }
        row.cells.forEach((cell, ci) => {
          if (!cell.cls) return;
          s('rect', { class: cell.cls, x: x(ci) + gap / 2, y: cy + 1, width: Math.max(cw - gap, 0.6), height: cellH - 2, rx: cw > 6 ? 1.5 : 0 }, rg);
        });
        const last = row.latest;
        if (stacked) stext(rg, pw, ry + 12, last.text, { class: 'pf-label', 'text-anchor': 'end' });
        else stext(rg, pw + 10, ry + rowH / 2 + 4, last.text, { class: 'pf-label' });
        rg.addEventListener('click', () => opts.onRow?.(row));
      });

      const hl = s('rect', { class: 'pf-col-hl', visibility: 'hidden', rx: 2 }, g);
      const hit = s('rect', { class: 'pf-hit', x: 0, y: 0, width: pw, height: rows.length * rowH }, g);
      hit.addEventListener('pointermove', ev => {
        const box = root.getBoundingClientRect();
        const ci = Math.max(0, Math.min(runs.length - 1, Math.floor((ev.clientX - box.left - m.left) / cw)));
        const ri = Math.max(0, Math.min(rows.length - 1, Math.floor((ev.clientY - box.top - m.top) / rowH)));
        const row = rows[ri], cell = row.cells[ci];
        hl.setAttribute('x', x(ci)); hl.setAttribute('y', ri * rowH + labelH + 0.5);
        hl.setAttribute('width', Math.max(cw, 2)); hl.setAttribute('height', cellH - 1);
        hl.setAttribute('visibility', 'visible');
        showTooltip(runTooltip(runs[ci], [
          h('div', { class: 't-title', text: row.name }),
          h('div', { class: 't-value', text: cell.valueText }),
          cell.changeText ? h('div', { class: 't-row' }, h('span', { class: cell.changeCls, text: cell.changeText }), h('span', { class: 'pf-muted', text: ` ${opts.baseLabel}` })) : null,
          ...cell.extra.slice(0, 3).map(t => h('div', { class: 't-meta', text: t })),
        ].filter(Boolean)), ev.clientX, ev.clientY);
      });
      hit.addEventListener('pointerleave', () => { hl.setAttribute('visibility', 'hidden'); hideTooltip(); });
      hit.addEventListener('click', ev => {
        const box = root.getBoundingClientRect();
        const ri = Math.max(0, Math.min(rows.length - 1, Math.floor((ev.clientY - box.top - m.top) / rowH)));
        opts.onRow?.(rows[ri]);
      });
    };
    requestAnimationFrame(render);
    new ResizeObserver(() => render()).observe(wrap);
    return wrap;
  }

  function heatmapRows(benches, colorBy, k) {
    return benches.map(b => {
      const U = unitOf(b.unit);
      const all = [...(b.before ?? []), ...b.values];
      const offset = (b.before ?? []).length;
      const startBase = median(b.values.filter(Number.isFinite).slice(0, 5));
      const cells = b.values.map((v, i) => {
        if (b.ran && !b.ran[i]) return { cls: null, valueText: 'Not measured in this run', extra: [] };
        const extra = prettyExtra(b.extra[i]);
        if (!Number.isFinite(v)) return { cls: 'c-fail', valueText: 'No value (failed)', extra };
        const base = colorBy === 'start' ? startBase : trailingBase(all, offset + i, k);
        // Over several runs, a change must persist in 2 of 3 runs to color a cell, so single noisy runs stay gray.
        const level = colorBy === 'start' || k === 1 ? v : median(all.slice(offset + i, offset + i + 3));
        // The tooltip describes the same smoothed level that colors the cell
        const info = ratioInfo(level, base, b.unit, b.higher);
        const smoothed = level !== v ? `Median with the next ${Math.min(2, all.length - offset - i - 1)} runs: ${U.fmt(level)}` : null;
        return { cls: changeClass(level, base, b.unit, b.higher) ?? 'c-eq', valueText: U.fmt(v), changeText: info.cls === 'na' ? null : info.text, changeCls: deltaClass(info), extra: [smoothed, ...extra].filter(Boolean) };
      });
      const latestV = b.values[b.values.length - 1];
      return { name: b.name, label: b.short || b.name, bench: b, cells, latest: { text: Number.isFinite(latestV) ? U.fmt(latestV) : '–' } };
    });
  }

  // ---------- Dot plot comparing a run against a baseline

  function dotPlot(rows, unit, opts = {}) {
    const U = unitOf(unit);
    const log = !!U.log;
    const ok = v => Number.isFinite(v) && (!log || v > 0);
    const wrap = h('div', { class: 'pf-chart' });
    const render = () => {
      const width = wrap.clientWidth || 800;
      // Too narrow for a label column: each row puts its label and ratio above the dots instead
      const stacked = width - (opts.labelWidth ?? 170) - 150 < 260;
      const rowH = stacked ? 42 : 26;
      const m = stacked ? { top: 22, right: 8, bottom: 6, left: 8 } : { top: 22, right: 150, bottom: 6, left: opts.labelWidth ?? 170 };
      const pw = width - m.left - m.right;
      const height = m.top + rows.length * rowH + m.bottom;
      const vals = rows.flatMap(r => [r.value, r.base?.min, r.base?.max]).filter(ok);
      wrap.replaceChildren();
      if (!vals.length) return;
      const y = yAxis(vals, log, pw, U.tickUnit);
      const x = v => pw - y.scale(v);
      const root = s('svg', { width, height, viewBox: `0 0 ${width} ${height}` }, wrap);
      const g = s('g', { transform: `translate(${m.left},${m.top})` }, root);
      for (const t of y.ticks) {
        const tx = Math.round(x(t)) + 0.5;
        s('line', { class: 'pf-grid-line', x1: tx, x2: tx, y1: -4, y2: rows.length * rowH }, g);
        stext(g, stacked ? Math.min(pw - 14, Math.max(14, tx)) : tx, -8, (U.axis ?? U.fmt)(t), { class: 'pf-tick', 'text-anchor': 'middle' });
      }
      rows.forEach((row, ri) => {
        const cy = stacked ? ri * rowH + 29 : ri * rowH + rowH / 2;
        const rg = s('g', { class: 'pf-row', tabindex: 0 }, g);
        s('rect', { class: 'pf-row-bg', x: -m.left, y: ri * rowH, width, height: rowH }, rg);
        const label = stacked
          ? stext(rg, 0, ri * rowH + 14, row.label, { class: 'pf-label' })
          : stext(rg, -10, cy + 4, row.label, { class: 'pf-label', 'text-anchor': 'end' });
        const maxChars = stacked ? Math.floor((pw - 96) / 6.6) : opts.maxChars ?? 24;
        if (row.label.length > maxChars) { label.textContent = `${row.label.slice(0, maxChars - 1)}…`; s('title', {}, label).textContent = row.label; }
        const b = row.base;
        if (b && ok(b.median) && ok(row.value)) s('line', { class: 'pf-link', x1: x(b.median), x2: x(row.value), y1: cy, y2: cy }, rg);
        if (b && b.n > 1 && ok(b.min) && b.max > b.min) s('line', { class: 'pf-whisker', x1: x(b.min), x2: x(b.max), y1: cy, y2: cy }, rg);
        if (b && ok(b.median)) s('circle', { class: 'pf-dot-base', cx: x(b.median), cy, r: 5 }, rg);
        if (ok(row.value)) {
          s('circle', { class: 'pf-dot-head', cx: x(row.value), cy, r: 5.5 }, rg);
        } else if (!Number.isFinite(row.value)) {
          const cx = pw - 8;
          s('path', { class: 'pf-x', d: `M${cx - 4},${cy - 4}L${cx + 4},${cy + 4}M${cx - 4},${cy + 4}L${cx + 4},${cy - 4}` }, rg);
        }
        const info = row.info;
        if (stacked) stext(rg, pw, ri * rowH + 14, info.text, { class: `pf-label pf-ratio-${info.cls}`, 'text-anchor': 'end' });
        else stext(rg, pw + 12, cy + 4, info.text, { class: `pf-label pf-ratio-${info.cls}` });
        const show = ev => {
          const box = rg.getBoundingClientRect();
          showTooltip([
            h('div', { class: 't-title', text: row.name }),
            h('div', { class: 't-row' }, h('span', { class: 't-key', style: 'background:var(--tip-mark)' }), h('strong', { text: Number.isFinite(row.value) ? U.fmt(row.value) : 'failed' }), ` ${opts.headLabel}`),
            b ? h('div', { class: 't-row' }, h('span', { class: 't-key', style: 'background:var(--tip-base)' }), h('strong', { text: Number.isFinite(b.median) ? U.fmt(b.median) : '–' }), ` ${opts.baseLabel}${b.n > 1 ? ` (${U.fmt(b.min)} – ${U.fmt(b.max)})` : ''}`) : null,
            h('div', { class: deltaClass(info), text: info.text }),
          ].filter(Boolean), ev.clientX ?? box.left + m.left + pw / 2, ev.clientY ?? box.top);
        };
        rg.addEventListener('pointermove', show);
        rg.addEventListener('focus', show);
        rg.addEventListener('pointerleave', hideTooltip);
        rg.addEventListener('blur', hideTooltip);
      });
    };
    requestAnimationFrame(render);
    new ResizeObserver(() => render()).observe(wrap);
    return wrap;
  }

  // ---------- Shared page pieces

  function seg(label, options, value, onChange) {
    return h('div', { class: 'pf-control' },
      h('span', { class: 'pf-control-label', text: label }),
      h('div', { class: 'pf-seg', role: 'group', 'aria-label': label },
        options.map(([v, text, disabled]) => h('button', {
          type: 'button', 'aria-pressed': String(v === value), disabled: !!disabled, text,
          onclick: () => v !== value && onChange(v),
        }))));
  }

  function tableToggle(buildTable, label = 'Show the values as a table') {
    const box = h('div', {});
    let open = false;
    const btn = h('button', { class: 'pf-toggle', type: 'button', text: label, onclick: () => {
      open = !open;
      btn.textContent = open ? 'Hide the table' : label;
      box.replaceChildren(...(open ? [h('div', { class: 'pf-table-wrap' }, buildTable())] : []));
    } });
    return h('div', {}, btn, box);
  }

  function legend(items) {
    return h('div', { class: 'pf-legend' }, items);
  }
  const diverging = (unit, extraLabel) => {
    const U = unitOf(unit);
    const top = nf(U.bins[2], 3), eq = nf(U.bins[0], 3);
    return legend([
      h('span', { class: 'item' }, `≥${top}× ${U.better}`, h('span', { class: 'pf-scale' },
        ['f3', 'f2', 'f1', 'eq', 's1', 's2', 's3'].map(c => h('span', { style: `background:var(--${c === 'eq' ? 'neutral' : (c[0] === 'f' ? 'faster-' : 'slower-') + c[1]})` }))), `≥${top}× ${U.worse}`),
      h('span', { class: 'item pf-muted', text: `gray: within ${eq}×${U.abs ? ` or ${U.fmt(U.abs)}` : ''}` }),
      h('span', { class: 'item pf-muted', text: extraLabel }),
      h('span', { class: 'item' }, h('span', { class: 'sw', style: 'background:var(--fail)' }), 'Failed'),
    ]);
  };

  function navBar(manifest, currentProject) {
    return h('nav', { class: 'pf-nav' },
      h('a', { class: 'pf-brand', href: homeUrl }, h('img', { class: 'pixel', src: `${ASSETS}/cable.png`, alt: '', width: 32, height: 32 }), h('span', { text: 'Cyclops performance' })),
      h('ul', {}, manifest.projects.map(p => h('li', {}, h('a', {
        href: viewUrl(p.refs[p.homeRef].kinds[p.summaryKind].path), class: p.id === currentProject ? 'active' : null, text: projectName(p.id),
      })))));
  }

  // Links name index.html explicitly, which works on GitHub Pages and on hosts without directory indexes
  function viewUrl(path, params = {}) {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
    return `${ROOT}/${encodePath(path)}/index.html${q ? `?${q}` : ''}`;
  }

  function openLink(url) {
    if (!url) return;
    const a = h('a', { href: url, target: '_blank', rel: 'noopener' });
    document.body.append(a);
    a.click();
    a.remove();
  }

  // The navigation, hero and footer sit on the dark cover around the page, as on the Integrated Dynamics website
  function setChrome({ nav, hero, foot }) {
    document.querySelectorAll('.pf-nav, .pf-hero, .pf-footer').forEach(n => n.remove());
    const main = document.getElementById('main');
    main.before(...[nav, hero].filter(Boolean));
    main.after(foot);
  }

  function footer(...extra) {
    return h('footer', { class: 'pf-footer' }, extra,
      h('span', {}, 'Recorded by ', h('a', { href: 'https://github.com/benchmark-action/github-action-benchmark', text: 'github-action-benchmark' })),
      h('a', { href: REPO_URL, text: 'Source on GitHub' }));
  }

  // ---------- Landing page

  let manifestPromise;
  const loadManifest = () => (manifestPromise ??= fetch(MANIFEST_URL).then(res => res.json()));

  async function renderLanding() {
    const manifest = await loadManifest();
    setChrome({
      nav: navBar(manifest, null),
      hero: h('header', { class: 'pf-hero' },
        h('h1', { text: 'Performance results' }),
        h('p', { text: 'Continuous performance measurements of the CyclopsMC mods. Every push to a version branch or feature branch runs the benchmarks of each mod, so the effect of each change stays visible.' })),
      foot: footer(),
    });
    document.getElementById('main').replaceChildren(...manifest.projects.map(projectSection));
  }

  function linkRow(label, links) {
    return links.length ? h('div', { class: 'pf-linkrow' }, h('span', { class: 'label', text: label }), h('ul', { class: 'pf-pills' }, links.map(l => h('li', {}, l)))) : null;
  }

  function projectSection(p) {
    const home = p.refs[p.homeRef];
    const sum = p.summary;
    const dates = sum.dates;
    const lastDate = dates[dates.length - 1];
    // -1 when the history does not reach back 90 days, so tiles compare against the first runs instead
    const backIdx = dates[0] <= lastDate - 90 * 864e5 ? dates.findIndex(d => d >= lastDate - 90 * 864e5) : -1;
    const summaryPath = home.kinds[p.summaryKind].path;
    const recent = sum.benches.filter(b => b.values.slice(-10).some(v => v != null)).map(b => ({ ...b, ...splitName(b.name), values: b.values.map(v => v ?? NaN) }));
    const groups = [...new Set(recent.map(b => b.group))];
    const tiles = groups.map(g => groupTile(g, recent.filter(b => b.group === g), dates, backIdx, viewUrl(summaryPath, groups.length > 1 ? { group: g } : {})));
    const lastOf = r => Math.max(...Object.values(r.kinds).map(k => k.last));
    const pathOf = r => (r.kinds[p.summaryKind] ?? Object.values(r.kinds)[0]).path;
    const mains = Object.values(p.refs).filter(r => r.type === 'main').sort((a, b) => versionCmp(a.ref, b.ref));
    const branches = Object.values(p.refs).filter(r => r.type === 'branch')
      .map(r => ({ r, last: lastOf(r) }))
      .sort((a, b) => b.last - a.last).slice(0, 6);
    const tags = tagsOf(p, p.summaryKind).reverse().slice(0, 8);
    const kindLinks = Object.keys(home.kinds).sort((a, b) => kindOrder(a) - kindOrder(b));
    return h('section', { class: 'pf-project' },
      h('h2', { class: 'pf-h2' }, h('a', { href: viewUrl(summaryPath), text: projectName(p.id) })),
      h('hr', { class: 'pf-ornament' }),
      h('p', { class: 'pf-project-meta' }, `${home.ref} · ${home.kinds[p.summaryKind].runs} run${home.kinds[p.summaryKind].runs === 1 ? '' : 's'} · last ${ago(lastDate)} · `,
        p.repoUrl ? h('a', { href: p.repoUrl, text: p.repoUrl.replace('https://github.com/', '') }) : null),
      h('div', { class: 'pf-tiles' }, tiles),
      kindLinks.length > 1 ? linkRow('Results', kindLinks.map(k => h('a', { href: viewUrl(home.kinds[k].path), text: KIND_SHORT[k] }))) : null,
      linkRow('Minecraft', mains.map(r => h('a', {
        href: viewUrl(pathOf(r)), class: r.ref === p.homeRef ? 'home' : r.recent ? null : 'stale',
        title: `${r.ref}: ${Object.values(r.kinds)[0].runs} runs, last ${fmtDate(lastOf(r))}`, text: versionOf(r.ref)?.label ?? r.ref,
      }))),
      linkRow('Branches', branches.map(({ r, last }) => h('a', { href: viewUrl(pathOf(r)), title: `Last run ${fmtDate(last)}` }, r.ref, h('span', { class: 'pf-muted', text: ` ${ago(last)}` })))),
      linkRow('Releases', tags.map(t => h('a', { href: viewUrl(pathOf(p.refs[t])), text: refLabel(t) }))),
    );
  }

  // A tile per benchmark group: the geometric mean of the benchmarks' changes, how many changed beyond their noise, and a sparkline of the group
  function groupTile(group, benches, dates, backIdx, href) {
    const unit = benches[0].unit, higher = !!benches[0].higher;
    const U = unitOf(unit);
    const changes = benches.map(b => spanChange(b.values, b.unit, b.higher, Math.max(0, backIdx))).filter(Boolean);
    const rs = changes.map(c => c.info.r).filter(r => r > 0);
    // Too few runs to compare yet: say how many there are and since when
    const firstRun = Math.min(...benches.map(b => b.values.findIndex(Number.isFinite)).filter(i => i >= 0));
    const runCount = dates.filter((_, i) => benches.some(b => Number.isFinite(b.values[i]))).length;
    const info = rs.length ? relInfo(geomean(rs), unit, higher, U.groupTol ?? U.tol) : { cls: 'na', text: `${runCount} run${runCount === 1 ? '' : 's'}` };
    const count = cls => changes.filter(c => c.info.cls === cls).length;
    const since = backIdx >= 0 ? 'vs. 90 days ago' : changes.length ? `since ${fmtDate(dates[Math.min(...changes.map(c => c.firstIdx))])}` : '';
    // The sparkline indexes each benchmark to its own median; values near the absolute tolerance only add rounding noise
    const usable = benches.map(b => ({ b, med: median(b.values) })).filter(({ med }) => med > 2 * (U.abs ?? 0));
    const index = dates.map((_, i) => {
      const r = usable.map(({ b, med }) => relRatio(b.values[i], med, b.higher)).filter(v => v > 0);
      return r.length ? geomean(r) : NaN;
    });
    const better = count('better'), worse = count('worse');
    return h('a', { class: 'pf-tile', href },
      h('span', { class: 'pf-tile-head' }, h('span', { class: 'pf-tile-label', text: groupLabel(group || 'Benchmarks') }), h('span', { class: 'pf-muted', text: `${benches.length}` })),
      h('span', { class: `pf-tile-value ${deltaClass(info)}`, title: `Geometric mean of the change of ${rs.length} benchmarks ${since}, each the median of its last 5 runs against its first 5`, text: info.text }),
      h('span', { class: 'pf-tile-delta' },
        !changes.length ? `added ${ago(dates[firstRun])}`
          : better || worse ? [better ? h('span', { class: 'pf-delta-better', text: `${better} ${U.better}` }) : null, better && worse ? ', ' : null, worse ? h('span', { class: 'pf-delta-worse', text: `${worse} ${U.worse}` }) : null, ` ${since}`]
          : `all about equal ${since}`),
      sparkline(index));
  }

  // ---------- Results page

  async function renderView(path) {
    const params = new URLSearchParams(location.search);
    const manifest = await loadManifest();
    const project = manifest.projects.find(p => path.startsWith(`${p.id}/`));
    const rest = project ? path.slice(project.id.length + 1).split('/') : [];
    const kind = rest.pop();
    const ref = rest.join('/');
    const refInfo = project?.refs[ref];
    const main = document.getElementById('main');
    setChrome({
      nav: navBar(manifest, project?.id),
      foot: footer(h('a', { href: `${ROOT}/${encodePath(path)}/data.js`, text: 'Raw data.js' }), h('a', { href: `${ROOT}/${encodePath(path)}/classic.html`, text: 'Classic charts' })),
    });
    if (!refInfo?.kinds[kind]) { main.replaceChildren(h('p', { text: `No results at ${path}.` })); return; }

    const series = extract(await loadData(path));
    document.title = `${projectName(project.id)} ${refLabel(ref)} · Cyclops performance`;
    const tags = tagsOf(project, kind);
    const isMain = refInfo.type === 'main';
    // Other version lines to compare against, the most active first, so the default is the line most work happens on
    const baselines = Object.values(project.refs).filter(r => r.type === 'main' && r.ref !== ref && r.kinds[kind]).sort((a, b) => b.recent - a.recent);
    const hasPrevRelease = refInfo.type === 'tag' && tags.indexOf(ref) > 0;
    const canCompare = hasPrevRelease || baselines.length > 0;
    const canReleases = isMain && tags.length >= 2;
    const state = {
      view: params.get('view') || (isMain || series.runs.length >= 8 ? 'history' : canCompare ? 'compare' : 'history'),
      range: params.get('range') || (series.runs.length > 120 ? '1y' : 'all'),
      scale: params.get('scale') || 'auto',
      group: params.get('group'),
      colorBy: params.get('color') || 'trailing',
      base: params.get('base'),
      sort: params.get('sort') || 'change',
      focus: params.get('focus'),
    };
    if (!(state.base === 'release' && hasPrevRelease) && !baselines.some(r => r.ref === state.base)) state.base = hasPrevRelease ? 'release' : baselines[0]?.ref;
    if (state.view === 'compare' && !canCompare) state.view = 'history';
    if (series.runs.length < 2 && state.view === 'history' && canCompare) state.view = 'compare';

    // The address only carries settings someone chose, so shared links stay short
    const PARAMS = { view: 'view', range: 'range', scale: 'scale', group: 'group', colorBy: 'color', base: 'base', sort: 'sort' };
    const chosen = new Set(Object.keys(PARAMS).filter(k => params.has(PARAMS[k])));
    const update = patch => {
      Object.assign(state, patch);
      Object.keys(patch).forEach(k => chosen.add(k));
      const q = new URLSearchParams();
      for (const [k, name] of Object.entries(PARAMS)) if (chosen.has(k) && state[k]) q.set(name, state[k]);
      try { history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}`); } catch { /* Some sandboxed viewers refuse URL changes */ }
      draw();
    };

    const withKind = Object.values(project.refs).filter(r => r.kinds[kind]);
    const option = r => h('option', { value: r.ref, selected: r.ref === ref, text: refLabel(r.ref) });
    const optgroup = (label, refs) => (refs.length ? h('optgroup', { label }, refs.map(option)) : null);
    const kinds = Object.keys(refInfo.kinds).sort((a, b) => kindOrder(a) - kindOrder(b));
    const header = [
      h('div', { class: 'pf-crumbs' },
        h('a', { href: homeUrl, text: 'Performance' }), h('span', { class: 'sep' }),
        h('select', { 'aria-label': 'Branch', onchange: ev => { location.assign(viewUrl(project.refs[ev.target.value].kinds[kind].path)); } },
          optgroup('Minecraft versions', withKind.filter(r => r.type === 'main').sort((a, b) => versionCmp(a.ref, b.ref))),
          optgroup('Branches', withKind.filter(r => r.type === 'branch').sort((a, b) => a.ref.localeCompare(b.ref))),
          optgroup('Releases', withKind.filter(r => r.type === 'tag').sort((a, b) => semverCmp(b.ref, a.ref))))),
      h('h1', { class: 'pf-title', text: kinds.length > 1 ? `${projectName(project.id)}: ${KIND_TITLE[kind]}` : projectName(project.id) }),
      h('hr', { class: 'pf-ornament' }),
      h('p', { class: 'pf-meta' },
        `${series.runs.length} run${series.runs.length === 1 ? '' : 's'} of `, h('a', { href: series.repoUrl, text: series.repoUrl.replace('https://github.com/', '') }),
        ` on ${refLabel(ref)}`, series.runs.length > 1 ? `, from ${fmtDate(series.runs[0].date)} to ${fmtDate(series.runs[series.runs.length - 1].date)}` : `, measured ${fmtDateTime(series.runs[0].date)}`,
        `. ${series.benches.length} benchmarks.`),
      kinds.length > 1 ? h('div', { class: 'pf-controls' },
        h('div', { class: 'pf-control' }, h('span', { class: 'pf-control-label', text: 'Results' }),
          h('div', { class: 'pf-seg' }, kinds.map(k => h('a', { href: viewUrl(refInfo.kinds[k].path), 'aria-current': k === kind ? 'page' : null, text: KIND_SHORT[k] }))))) : null,
    ];
    const controls = h('div', { class: 'pf-controls' });
    const content = h('div', {});
    main.replaceChildren(...header.filter(Boolean), controls, content);

    const releaseMarks = await releaseMarkers(project, kind, isMain, series);

    async function draw() {
      const multi = series.benches.length > 24;
      const views = [['history', 'History', series.runs.length < 2], ['compare', 'Compare', !canCompare]];
      if (canReleases) views.push(['releases', 'Releases']);
      const groups = [...new Set(series.benches.map(b => b.group))];
      const ctl = views.filter(v => !v[2]).length > 1 ? [seg('View', views, state.view, v => update({ view: v }))] : [];
      if (state.view === 'history' && series.runs.length > 30) {
        ctl.push(seg('Range', [['50', 'Last 50 runs'], ['6m', '6 months'], ['1y', '1 year'], ['all', 'All']], state.range, v => update({ range: v })));
      }
      if (state.view !== 'compare' && !multi && series.runs.length > 1) ctl.push(seg('Scale', [['auto', 'Auto'], ['log', 'Log'], ['linear', 'Linear']], state.scale, v => update({ scale: v })));
      if (state.view === 'history' && multi) ctl.push(seg('Color by', [['trailing', 'Change vs. previous 10 runs'], ['start', 'Change since start of range']], state.colorBy, v => update({ colorBy: v })));
      if (state.view === 'compare') {
        const opts = [];
        if (hasPrevRelease) opts.push(['release', `Previous release (${refLabel(tags[tags.indexOf(ref) - 1])})`]);
        for (const r of [...baselines].sort((a, b) => versionCmp(a.ref, b.ref))) opts.push([r.ref, r.ref]);
        ctl.push(seg('Baseline', opts, state.base, v => update({ base: v })));
        if (series.benches.length > 12) ctl.push(seg('Order', [['change', 'Largest change first'], ['name', 'Benchmark order']], state.sort, v => update({ sort: v })));
      }
      controls.replaceChildren(...ctl);
      content.style.opacity = '.5';
      try {
        let nodes;
        if (state.view === 'compare') nodes = await compareView(groups);
        else if (state.view === 'releases') nodes = await releasesView(groups, multi);
        else nodes = historyView(groups, multi);
        content.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
      } catch (e) {
        content.replaceChildren(h('p', { class: 'pf-note', text: String(e.message || e) }));
      }
      content.style.opacity = '';
    }

    function scaleFor(unit) {
      return state.scale === 'auto' ? !!unitOf(unit).log : state.scale === 'log';
    }

    function rangeStart() {
      const runs = series.runs;
      if (state.range === '50') return Math.max(0, runs.length - 50);
      if (state.range === 'all') return 0;
      const days = state.range === '6m' ? 182 : 365;
      const from = runs[runs.length - 1].date - days * 864e5;
      const i = runs.findIndex(r => r.date >= from);
      return i < 0 ? 0 : i;
    }

    function groupChips(groups, counts, all = false) {
      const ids = all ? ['*', ...groups] : groups;
      if (groups.length < 2) return null;
      if (!state.group || !ids.includes(state.group)) state.group = ids[0];
      return h('div', { class: 'pf-chips', role: 'group', 'aria-label': 'Benchmark group' },
        ids.map(gname => h('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(gname === state.group), onclick: () => update({ group: gname }) },
          gname === '*' ? 'All' : groupLabel(gname), h('span', { class: 'n', text: counts[gname] }))));
    }

    function historyView(groups, multi) {
      if (series.runs.length < 2) return singleRunView(groups);
      const from = rangeStart();
      let view = from ? sliceSeries(series, from) : series;
      let marks = releaseMarks.filter(r => r.i >= from).map(r => ({ ...r, i: r.i - from }));
      if (!multi) return cardsView(view, marks, groups);
      const counts = Object.fromEntries(groups.map(gname => [gname, series.benches.filter(b => b.group === gname).length]));
      const chips = groupChips(groups, counts);
      const inGroup = b => groups.length < 2 || b.group === state.group;
      // A group added later starts at its first run instead of a block of empty columns
      const firstRan = Math.min(...view.benches.filter(inGroup).map(b => b.ran.indexOf(true)).filter(i => i >= 0));
      if (firstRan > 0 && Number.isFinite(firstRan)) {
        view = sliceSeries(view, firstRan);
        marks = marks.filter(r => r.i >= firstRan).map(r => ({ ...r, i: r.i - firstRan }));
      }
      const benches = view.benches.filter(inGroup);
      const rows = heatmapRows(benches, state.colorBy, 10);
      const focusName = rows.some(r => r.name === state.focus) ? state.focus : rows[0]?.name;
      const focusBox = h('div', {});
      const showFocus = row => {
        state.focus = row.name;
        const b = row.bench;
        focusBox.replaceChildren(h('div', { class: 'pf-card' },
          cardHead(b, view.runs, true),
          lineChart(b, view.runs, { log: scaleFor(b.unit), releases: marks, height: 220 })));
        hm.querySelectorAll('.pf-row').forEach((el, i) => el.classList.toggle('active', rows[i]?.name === row.name));
      };
      const hm = heatmap(rows, view.runs, {
        releases: marks,
        labelWidth: Math.min(280, 24 + 6.6 * Math.max(...rows.map(r => r.label.length))),
        baseLabel: state.colorBy === 'start' ? 'vs. start of range' : 'vs. previous 10 runs',
        onRow: showFocus,
        active: focusName,
      });
      const focusRow = rows.find(r => r.name === focusName);
      if (focusRow) requestAnimationFrame(() => showFocus(focusRow));
      return [
        chips,
        diverging(benches[0]?.unit ?? 'ms', state.colorBy === 'start' ? 'Each cell compared to the median of the first 5 runs in range' : 'Each cell: median of the run and the 2 after it, compared to the median of the 10 runs before it'),
        hm,
        h('p', { class: 'pf-caption', text: 'Hover a cell for its run, click a row to plot its history. The right column shows the latest value.' }),
        focusBox,
        tableToggle(() => valuesTable(benches, view.runs.slice(-20))),
      ];
    }

    // With one run and nothing to compare against, a chart has nothing to show, so the values are listed
    function singleRunView(groups) {
      const run = series.runs[0];
      const sections = groups.length > 1 ? groups.map(g => [g, series.benches.filter(b => b.group === g)]) : [[null, series.benches]];
      return [
        h('p', { class: 'pf-note' }, 'Only one run so far, of ', h('a', { href: run.commit.url, text: run.label }), ` on ${fmtDate(run.date)}. Charts appear from the second run.`),
        sections.map(([g, benches]) => [
          g !== null ? h('h2', { class: 'pf-group', text: groupLabel(g) }) : null,
          h('div', { class: 'pf-table-wrap' }, h('table', { class: 'pf-table' }, h('tbody', {}, benches.map(b => h('tr', {},
            h('td', { text: b.short || b.name }),
            h('td', { class: 'num', text: Number.isFinite(b.values[0]) ? unitOf(b.unit).fmt(b.values[0]) : 'failed' })))))),
        ]),
      ];
    }

    function cardHead(b, runs, withGroup) {
      const U = unitOf(b.unit);
      const v = b.values[b.values.length - 1];
      const change = spanChange(b.values, b.unit, b.higher);
      let delta = null;
      if (change) {
        const runsText = change.n === 1 ? 'the latest run against the first run' : `median of the last ${change.n} runs against the first ${change.n}`;
        delta = h('span', { class: 'pf-card-delta', title: `Change over the shown range: ${runsText}` },
          h('span', { class: deltaClass(change.info), text: change.info.text }), h('span', { class: 'pf-muted', text: ` since ${fmtDate(runs[change.firstIdx].date)}` }));
      }
      return h('div', { class: 'pf-card-head' },
        h('h3', { class: 'pf-card-title', text: b.short || b.name }),
        withGroup && b.group ? h('span', { class: 'pf-card-sub', text: groupLabel(b.group) }) : null,
        h('span', { class: 'pf-card-value', text: Number.isFinite(v) ? U.fmt(v) : b.ran[b.ran.length - 1] ? 'failed' : 'not measured' }),
        delta);
    }

    function cardsView(view, marks, groups) {
      const benches = view.benches.filter(b => b.values.some(Number.isFinite));
      const card = b => h('div', { class: 'pf-card', id: `b-${encodeURIComponent(b.name)}` },
        cardHead(b, view.runs, groups.length < 2),
        lineChart(b, view.runs, { log: scaleFor(b.unit), releases: marks }));
      const sections = groups.length < 2
        ? [h('div', { class: 'pf-grid' }, benches.map(card))]
        : groups.filter(g => benches.some(b => b.group === g)).map(g => [
          h('h2', { class: 'pf-group', id: `g-${encodeURIComponent(g)}`, text: groupLabel(g) }),
          h('div', { class: 'pf-grid' }, benches.filter(b => b.group === g).map(card)),
        ]);
      const target = state.focus ? `b-${encodeURIComponent(state.focus)}` : state.group ? `g-${encodeURIComponent(state.group)}` : null;
      if (target) requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ block: state.focus ? 'center' : 'start' }));
      return [
        legend([
          h('span', { class: 'item' }, h('span', { class: 'dt', style: 'background:var(--mark-soft)' }), 'Single run'),
          h('span', { class: 'item' }, h('span', { class: 'ln' }), 'Rolling median of 7 runs'),
          marks.length ? h('span', { class: 'item' }, h('span', { class: 'sw', style: 'width:1px;height:14px;background:var(--axis);border-radius:0' }), 'Release') : null,
          h('span', { class: 'item pf-muted', text: 'Click a point to open its commit' }),
        ]),
        ...sections.flat(),
        tableToggle(() => valuesTable(benches, view.runs.slice(-20))),
      ];
    }

    async function compareView(groups) {
      const head = series;
      const hi = head.runs.length - 1;
      let baseSeries, baseIdx, baseLabel;
      if (state.base === 'release') {
        const prev = tags[tags.indexOf(ref) - 1];
        baseSeries = extract(await loadData(project.refs[prev].kinds[kind].path));
        baseIdx = [baseSeries.runs.length - 1];
        baseLabel = refLabel(prev);
      } else {
        baseSeries = extract(await loadData(project.refs[state.base].kinds[kind].path));
        const until = head.runs[hi].date;
        let end = baseSeries.runs.findIndex(r => r.date > until);
        if (end < 0) end = baseSeries.runs.length;
        if (end === 0) end = Math.min(5, baseSeries.runs.length);
        baseIdx = [];
        for (let i = end - 1; i >= 0 && baseIdx.length < 5; i--) baseIdx.push(i);
        baseLabel = state.base;
      }
      const baseRuns = baseIdx.map(i => baseSeries.runs[i]);
      const baseMap = new Map(baseSeries.benches.map(b => [b.name, b]));
      const rows = head.benches.filter(b => b.ran[hi]).map(b => {
        const bb = baseMap.get(b.name);
        const bvals = bb ? baseIdx.map(i => bb.values[i]).filter(Number.isFinite) : [];
        const base = bvals.length ? { median: median(bvals), min: Math.min(...bvals), max: Math.max(...bvals), n: bvals.length } : null;
        const value = b.values[hi];
        return {
          name: b.name, label: b.short || b.name, group: b.group, unit: b.unit, higher: b.higher,
          value, base, info: base ? ratioInfo(value, base.median, b.unit, b.higher) : { cls: 'na', text: 'new' },
        };
      });
      const scored = rows.filter(r => r.info.r);
      const count = cls => rows.filter(r => r.info.cls === cls).length;
      const unit = scored[0]?.unit ?? rows[0]?.unit ?? 'ms';
      const U = unitOf(unit);
      const gm = scored.length ? geomean(scored.map(r => r.info.r)) : NaN;
      const gmInfo = relInfo(gm, unit, scored[0]?.higher, U.groupTol ?? U.tol);
      const failedHere = rows.filter(r => !Number.isFinite(r.value) && r.base).length;
      const baseDesc = baseRuns.length > 1
        ? `the median of ${baseRuns.length} runs on ${baseLabel} up to ${fmtDate(baseRuns[0].date)} (${baseRuns.map(r => r.label).reverse().join(', ')}); whiskers show their range`
        : `${baseLabel} (${baseRuns[0].label}, ${fmtDate(baseRuns[0].date)})`;
      const summary = h('div', { class: 'pf-summary' },
        h('div', { class: 'pf-stat' }, h('strong', { class: deltaClass(gmInfo), text: gmInfo.text }), h('span', { text: `overall (geometric mean of ${scored.length})` })),
        h('div', { class: 'pf-stat' }, h('strong', {}, h('span', { class: 'key', style: 'background:var(--faster-2)' }), String(count('better'))), h('span', { text: U.better })),
        h('div', { class: 'pf-stat' }, h('strong', {}, h('span', { class: 'key', style: 'background:var(--neutral)' }), String(count('eq'))), h('span', { text: `about equal (within ${nf(U.tol, 3)}×${U.abs ? ` or ${U.fmt(U.abs)}` : ''})` })),
        h('div', { class: 'pf-stat' }, h('strong', {}, h('span', { class: 'key', style: 'background:var(--slower-2)' }), String(count('worse'))), h('span', { text: U.worse })),
        failedHere ? h('div', { class: 'pf-stat' }, h('strong', { text: String(failedHere) }), h('span', { text: 'failed' })) : null,
      );

      let shown = rows;
      let chips = null;
      const counts = Object.fromEntries(groups.map(gname => [gname, rows.filter(r => r.group === gname).length]));
      const present = groups.filter(gname => counts[gname]);
      if (present.length > 1) {
        chips = groupChips(present, { '*': rows.length, ...counts }, true);
        if (state.group !== '*') shown = shown.filter(r => r.group === state.group);
      }
      if (state.sort === 'change' && shown.length > 12) shown = [...shown].sort((a, b) => Math.abs(Math.log(b.info.r || 1)) - Math.abs(Math.log(a.info.r || 1)));
      // One plot per group and unit, each with its own axis, so small values are not squashed by large ones
      const sectionGroups = state.group === '*' ? present : [null];
      const sections = sectionGroups.flatMap(g => {
        const inGroup = shown.filter(r => g === null || r.group === g);
        const units = [...new Set(inGroup.map(r => r.unit))];
        return units.map(u => ({
          title: g === null ? (units.length > 1 ? u : null) : units.length > 1 ? `${groupLabel(g)}, ${u}` : groupLabel(g),
          rows: inGroup.filter(r => r.unit === u),
          unit: u,
        }));
      });
      const headLabel = `${refLabel(ref)} (${head.runs[hi].label})`;
      const legendNode = legend([
        h('span', { class: 'item' }, h('span', { class: 'dt', style: 'background:var(--mark);width:10px;height:10px' }), headLabel),
        h('span', { class: 'item' }, h('span', { class: 'dt', style: 'background:var(--base);width:10px;height:10px' }), baseLabel),
        h('span', { class: 'item' }, '✕ Failed'),
      ]);
      const labelWidth = Math.min(320, 30 + 6.6 * Math.max(...shown.map(r => Math.min(r.label.length, 44))));
      const plots = sections.map(sec => [
        sec.title ? h('h3', { class: 'pf-h3', text: sec.title }) : null,
        dotPlot(sec.rows, sec.unit, { baseLabel, headLabel, maxChars: 44, labelWidth }),
      ]);
      return [
        h('p', { class: 'pf-caption', text: `Comparing ${headLabel}, measured ${fmtDateTime(head.runs[hi].date)}, against ${baseDesc}.` }),
        summary, chips, legendNode, ...plots.flat(),
        tableToggle(() => h('table', { class: 'pf-table' },
          h('thead', {}, h('tr', {}, ['Benchmark', headLabel, baseLabel, 'Change'].map(t => h('th', { text: t })))),
          h('tbody', {}, shown.map(r => h('tr', {},
            h('td', { text: r.name }),
            h('td', { class: 'num', text: Number.isFinite(r.value) ? unitOf(r.unit).fmt(r.value) : 'failed' }),
            h('td', { class: 'num', text: r.base ? unitOf(r.unit).fmt(r.base.median) : '–' }),
            h('td', { text: r.info.text })))))),
      ];
    }

    async function releasesView(groups, multi) {
      const loaded = await Promise.all(tags.map(async t => ({ t, s: extract(await loadData(project.refs[t].kinds[kind].path)) })));
      const runs = loaded.map(({ t, s }) => ({ ...s.runs[s.runs.length - 1], tag: t, tickLabel: refLabel(t).replace(/^v/, '') }));
      runs.forEach((r, i) => { r.i = i; });
      const names = [...new Set(loaded.flatMap(({ s }) => s.benches.map(b => b.name)))];
      const benches = names.map(name => {
        const first = loaded.map(({ s }) => s.benches.find(b => b.name === name)).find(Boolean);
        const lastOf = key => loaded.map(({ s }) => { const b = s.benches.find(x => x.name === name); return b ? b[key][b[key].length - 1] : undefined; });
        return {
          name, unit: first.unit, higher: first.higher, ...splitName(name),
          values: lastOf('values').map(v => v ?? NaN), ran: lastOf('ran').map(v => !!v), extra: lastOf('extra'), range: [],
        };
      });
      const caption = h('p', { class: 'pf-caption', text: `One run per release tag, ${refLabel(tags[0])} to ${refLabel(tags[tags.length - 1])}. Benchmarks added later start at the release that introduced them.` });
      if (!multi) {
        return [caption, legend([
          h('span', { class: 'item' }, h('span', { class: 'dt', style: 'background:var(--mark-soft)' }), 'Release run'),
          h('span', { class: 'item' }, h('span', { class: 'ln' }), 'Rolling median of 3 releases'),
        ]), h('div', { class: 'pf-grid' }, benches.filter(b => b.values.some(Number.isFinite)).map(b => h('div', { class: 'pf-card' },
          h('div', { class: 'pf-card-head' }, h('h3', { class: 'pf-card-title', text: b.short || b.name }), b.group ? h('span', { class: 'pf-card-sub', text: groupLabel(b.group) }) : null),
          lineChart(b, runs, { log: scaleFor(b.unit), categorical: true, window: 3 }))))];
      }
      const counts = Object.fromEntries(groups.map(gname => [gname, benches.filter(b => b.group === gname).length]));
      const chips = groupChips(groups, counts);
      const shown = benches.filter(b => groups.length < 2 || b.group === state.group);
      const rows = heatmapRows(shown, 'trailing', 1);
      return [caption, chips, rows.length ? diverging(shown[0].unit, 'Each cell compared to the previous release') : null,
        heatmap(rows, runs, { categorical: true, baseLabel: 'vs. previous release', labelWidth: Math.min(280, 24 + 6.6 * Math.max(...rows.map(r => r.label.length))),
          emptyText: `No release includes ${groupLabel(state.group)} yet. It appears here from the first release that runs it.` })].filter(Boolean);
    }

    draw();
  }

  async function releaseMarkers(project, kind, isMain, series) {
    if (!isMain) return [];
    const byCommit = new Map(series.runs.map(r => [r.commit.id, r.i]));
    const out = [];
    for (const t of tagsOf(project, kind)) {
      const info = project.refs[t].kinds[kind];
      let i = byCommit.get(info.commit);
      if (i === undefined) { i = series.runs.findIndex(r => r.date >= info.first); if (i < 0) continue; }
      out.push({ i, label: refLabel(t) });
    }
    // Keep only the last patch of each minor version, so labels stay readable.
    const seen = new Set();
    return out.reverse().filter(r => { const k = r.label.replace(/\.\d+$/, ''); if (seen.has(k)) return false; seen.add(k); return true; }).reverse();
  }

  function valuesTable(benches, runs) {
    const off = benches[0] ? benches[0].values.length - runs.length : 0;
    return h('table', { class: 'pf-table' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Run' }), h('th', { text: 'Date' }), benches.map(b => h('th', { text: b.short || b.name })))),
      h('tbody', {}, runs.map((r, j) => h('tr', {},
        h('td', {}, h('a', { href: r.commit.url, text: r.label })),
        h('td', { text: fmtDate(r.date) }),
        benches.map(b => { const v = b.values[off + j]; return h('td', { class: 'num', text: Number.isFinite(v) ? unitOf(b.unit).fmt(v) : '–' }); })))));
  }

  (PATH ? renderView(PATH) : renderLanding()).catch(err => {
    document.getElementById('main').replaceChildren(h('p', { class: 'pf-note', text: `Could not load the results: ${err.message}` }));
  });
})();
