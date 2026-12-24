#!/usr/bin/env node
// Builds the GitHub Pages site into an output directory, leaving the repository untouched:
// every <owner>/<project>/<ref>/<kind>/ gets the dashboard page as index.html (the original page is kept as classic.html),
// plus a landing page, the dashboard assets and dashboard/manifest.json.
// Usage: node tools/build-site.js [outDir=_site] [root=repository root]
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[3] || path.join(__dirname, '..'));
const out = path.resolve(process.argv[2] || path.join(root, '_site'));
// Results live under CyclopsMC/<project>/<ref>/<kind>, so a project id is its first two path segments
const PROJECT_DEPTH = 2;
// Version lines such as master-26 or master-1.21-lts
const isMainRef = ref => /^(master|main)(-|$)/.test(ref);
const SUMMARY_KINDS = ['benchmarks'];
// Tools for which github-action-benchmark treats a higher value as better
const BIGGER_IS_BETTER = new Set(['customBiggerIsBetter', 'benchmarkjs', 'pytest']);
const SKIP_DIRS = new Set(['node_modules', 'dashboard', 'tools']);
const SUMMARY_RUNS = 150;
const SUMMARY_DAYS = 100;
const RECENT_DAYS = 90;

const skip = full => {
  const name = path.basename(full);
  return name.startsWith('.') || SKIP_DIRS.has(name) || full === out;
};

function* walkDirs(dir) {
  yield dir;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !skip(full)) yield* walkDirs(full);
  }
}

function loadDataJs(file) {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text.slice(text.indexOf('{')));
}

// Each benchmark job stores its own entry list; runs of the same commit are paired up (the k-th run of a commit with the k-th run in every list).
// dashboard/assets/perf.js pairs them the same way.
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

const round = v => (typeof v === 'number' ? Number(v.toPrecision(5)) : null);

function summarize(runs) {
  // The last 150 runs, extended to cover at least 100 days so the landing page can compare against 90 days ago
  const since = runs[runs.length - 1].date - SUMMARY_DAYS * 864e5;
  const recent = runs.filter((r, i) => i >= runs.length - SUMMARY_RUNS || r.date >= since);
  const benches = new Map();
  recent.forEach((run, i) => {
    for (const bench of run.benches) {
      if (!benches.has(bench.name)) benches.set(bench.name, { name: bench.name, unit: bench.unit, values: new Array(recent.length).fill(null) });
      const b = benches.get(bench.name);
      b.values[i] = round(bench.value);
      if (bench.higher) b.higher = true;
    }
  });
  return { dates: recent.map(r => r.date), benches: [...benches.values()] };
}

function buildManifest(dataDirs) {
  const projects = new Map();
  for (const dir of dataDirs) {
    const parts = dir.split('/');
    if (parts.length < PROJECT_DEPTH + 2) continue;
    const project = parts.slice(0, PROJECT_DEPTH).join('/');
    const kind = parts[parts.length - 1];
    const ref = parts.slice(PROJECT_DEPTH, -1).join('/');
    const data = loadDataJs(path.join(root, dir, 'data.js'));
    const runs = mergeRuns(data);
    if (runs.length === 0) continue;

    if (!projects.has(project)) projects.set(project, { id: project, repoUrl: data.repoUrl, refs: {} });
    const p = projects.get(project);
    const type = ref.startsWith('refs/tags/') ? 'tag' : isMainRef(ref) ? 'main' : 'branch';
    p.refs[ref] = p.refs[ref] || { ref, type, kinds: {} };
    p.refs[ref].kinds[kind] = {
      path: dir,
      name: Object.keys(data.entries).join(', '),
      runs: runs.length,
      dates: runs.map(r => r.date),
      benches: new Set(runs.flatMap(r => r.benches.map(b => b.name))).size,
      first: runs[0].date,
      last: runs[runs.length - 1].date,
      commit: runs[runs.length - 1].commit.id,
    };
  }

  for (const p of projects.values()) {
    const refs = Object.values(p.refs);
    const lastOf = r => Math.max(...Object.values(r.kinds).map(k => k.last));
    // A ref's activity is its number of runs in the 90 days up to the project's latest run
    const until = Math.max(...refs.map(lastOf));
    for (const r of refs) {
      const k = r.kinds[SUMMARY_KINDS.find(x => r.kinds[x]) ?? Object.keys(r.kinds).sort()[0]];
      r.recent = k.dates.filter(d => d > until - RECENT_DAYS * 864e5).length;
    }
    for (const r of refs) for (const k of Object.values(r.kinds)) delete k.dates;
    // The home ref is the most active version line, else the most recently updated ref; the landing page summarizes it
    const mains = refs.filter(r => r.type === 'main').sort((a, b) => b.recent - a.recent || lastOf(b) - lastOf(a));
    p.homeRef = (mains[0] ?? [...refs].sort((a, b) => lastOf(b) - lastOf(a))[0]).ref;
    const kinds = p.refs[p.homeRef].kinds;
    p.summaryKind = SUMMARY_KINDS.find(k => kinds[k]) ?? Object.keys(kinds).sort()[0];
    p.summary = summarize(mergeRuns(loadDataJs(path.join(root, kinds[p.summaryKind].path, 'data.js'))));
  }
  // Projects with a version line first, then by how much their home ref has run
  const rank = p => [p.refs[p.homeRef].type === 'main' ? 0 : 1, -p.refs[p.homeRef].kinds[p.summaryKind].runs];
  return {
    generated: Date.now(),
    projects: [...projects.values()].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || a.id.localeCompare(b.id); }),
  };
}

const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hashOf = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);

// Directory names come from branch names, so everything taken from them is escaped
function page({ rel, dataPath, title, fallback, versions }) {
  return `<!DOCTYPE html>
<html lang="en" data-root="${esc(rel)}"${dataPath ? ` data-path="${esc(dataPath)}"` : ''}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/png" href="${esc(rel)}/dashboard/assets/cable.png">
  <link rel="stylesheet" href="${esc(rel)}/dashboard/assets/perf.css?v=${versions.css}">
</head>
<body>
  <main class="pf-main" id="main"><p class="pf-loading">Loading…</p></main>
  <noscript><p class="pf-main">This page needs JavaScript. ${fallback}</p></noscript>
  <script src="${esc(rel)}/dashboard/assets/perf.js?v=${versions.js}" defer></script>
</body>
</html>
`;
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const assetsSrc = path.join(__dirname, '..', 'dashboard', 'assets');
fs.cpSync(assetsSrc, path.join(out, 'dashboard', 'assets'), { recursive: true });
const versions = { js: hashOf(path.join(assetsSrc, 'perf.js')), css: hashOf(path.join(assetsSrc, 'perf.css')) };

const dataDirs = [];
for (const dir of walkDirs(root)) {
  const rel = path.relative(root, dir).split(path.sep).join('/');
  const target = path.join(out, rel);
  fs.mkdirSync(target, { recursive: true });
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile());
  const isData = rel !== '' && files.some(e => e.name === 'data.js');
  for (const file of files) {
    if (file.name.startsWith('.')) continue;
    const dest = isData && file.name === 'index.html' ? 'classic.html' : file.name;
    fs.copyFileSync(path.join(dir, file.name), path.join(target, dest));
  }
  if (!isData) continue;
  dataDirs.push(rel);
  const parts = rel.split('/');
  fs.writeFileSync(path.join(target, 'index.html'), page({
    rel: parts.map(() => '..').join('/'),
    dataPath: rel,
    title: `${parts.slice(PROJECT_DEPTH - 1).join(' · ')} · Cyclops performance`,
    fallback: 'The raw results are in <a href="data.js">data.js</a>, and the original charts are in <a href="classic.html">classic.html</a>.',
    versions,
  }));
}

fs.writeFileSync(path.join(out, 'index.html'), page({
  rel: '.',
  title: 'Performance results · CyclopsMC',
  fallback: 'The raw results are in each results directory, as listed in the <a href="https://github.com/CyclopsMC/cyclops-performance-results">repository</a>.',
  versions,
}));

const manifest = buildManifest(dataDirs);
fs.writeFileSync(path.join(out, 'dashboard', 'manifest.json'), JSON.stringify(manifest));
if (!manifest.projects.length) throw new Error(`No results found under ${root}`);
console.log(`Built ${out}: ${dataDirs.length} result pages, ${manifest.projects.length} projects, ${manifest.projects.reduce((n, p) => n + Object.keys(p.refs).length, 0)} refs`);
