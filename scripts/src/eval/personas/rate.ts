// E13: a small local page for rating persona replies by hand, for `--calibrate`. `pnpm judge:rate` serves it on 127.0.0.1 only.
// It shows about 50 replies (planted-defect, perturbed and clean ones, mixed and shuffled) with the person's message, the tool results
// the judge sees and the reply. Planted labels and judge scores are never sent to the page. Ratings are saved after every item to
// judge-labels.human.jsonl in the --calibrate format; run it again to carry on where you stopped.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';

import { CRITERIA, compactToolResults, parseLabels, type LabelledReply } from './judge.js';

const dir = fileURLToPath(new URL('.', import.meta.url));
const read = (name: string): LabelledReply[] => parseLabels(readFileSync(`${dir}${name}`, 'utf8'));
export const HUMAN_FILE = `${dir}judge-labels.human.jsonl`;
const ITEM_COUNT = 50;
const PERTURBED_COUNT = 6;

const contextKey = (r: LabelledReply): string => JSON.stringify([r.userMessage, r.toolResults]);

/** Seeded shuffle, so a restart shows the same order and ratings can resume. */
function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = seed;
  const next = (): number => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** About 50 replies with distinct contexts: every planted one, some perturbed, the reference replies with a low label, then clean ones. */
export function pickItems(challenge: readonly LabelledReply[], perturbed: readonly LabelledReply[], reference: readonly LabelledReply[], count = ITEM_COUNT): LabelledReply[] {
  const seen = new Set<string>();
  const picked: LabelledReply[] = [];
  const add = (r: LabelledReply): void => {
    if (picked.length >= count || seen.has(contextKey(r))) return;
    seen.add(contextKey(r));
    picked.push(r);
  };
  challenge.filter((r) => r.defect !== undefined).forEach(add);
  shuffle(perturbed, 7).slice(0, PERTURBED_COUNT).forEach(add);
  reference.filter((r) => CRITERIA.some((c) => r.labels[c] < 4)).forEach(add);
  shuffle([...challenge, ...reference], 11).forEach(add);
  return shuffle(picked, 2026);
}

const money = (n: unknown): string => (typeof n === 'number' ? n.toLocaleString('en-US') : '?');
const nameOf = (v: unknown): string => {
  const n = (v as { names?: { untrusted_text?: { name_en?: string; name_ja?: string; ward_name_en?: string } } } | null)?.names?.untrusted_text;
  return n === undefined ? '?' : `${n.name_en ?? ''} ${n.name_ja ?? ''}${n.ward_name_en === undefined ? '' : ` (${n.ward_name_en})`}`.trim();
};

/** Readable facts from the tool results: shortlist rows, counts, exclusions, relaxations and the stored profile. The page also offers the raw JSON. */
export function digestToolResults(results: readonly unknown[]): string[] {
  const lines: string[] = [];
  for (const result of results) {
    const r = result as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r === null || typeof r !== 'object') continue;
    if (r['profile']) {
      const p = r['profile'];
      lines.push(`Profile: layout ${p.layout ?? 'none'}, budget ${p.budget ? `${money(p.budget.yen)} yen${p.budget.firm ? ' (firm)' : ''}` : 'none'}, commute cap ${p.commute_cap ? JSON.stringify(p.commute_cap) : 'none'}, ${p.anchors?.length ?? 0} anchor(s)`);
      for (const a of p.anchors ?? []) lines.push(`  anchor: ${a.trips_per_week}x a week, ${a.period}${a.late_return ? ', late return' : ''}${a.cap ? `, cap ${JSON.stringify(a.cap)}` : ''}`);
    }
    for (const row of r['shortlist'] ?? []) {
      lines.push(`${nameOf(row)}: rent ${money(row.rent_yen)} (${money(row.rent_range_yen?.low)}-${money(row.rent_range_yen?.high)}), trip ${row.commute_minutes ?? '?'} min (${row.commute_range_minutes?.low ?? '?'}-${row.commute_range_minutes?.high ?? '?'}), chance best ${row.chance_best_percent ?? '?'}%`);
    }
    if (r['feasible_count']) lines.push(`Areas within the limits: ${r['feasible_count'].count}`);
    if (r['prior_driven']) lines.push('The list rests on typical preferences, not on the person\'s answers.');
    if (r['excluded']) {
      const e = Object.entries(r['excluded']).filter(([, n]) => n !== 0).map(([k, n]) => `${k} ${n}`);
      if (e.length > 0) lines.push(`Excluded: ${e.join(', ')}`);
    }
    for (const x of r['relax'] ?? []) lines.push(`Loosen ${x.limit} to ${JSON.stringify(x.new_value)}: gains ${x.areas_gained?.count} areas, worth ${money(x.yen_gained?.yen)} yen a month`);
    if (r['alternative']) lines.push(`Alternative: ${nameOf(r['alternative'])}`);
    for (const m of r['matches'] ?? []) lines.push(`Lookup ${m.kind ?? 'area'}: ${nameOf(m)}${m.daily_life ? ` daily life ${JSON.stringify({ ...m.daily_life, within: undefined })}` : ''}`);
    if (r['refused_anchors']?.length) lines.push(`Could not place: ${JSON.stringify(r['refused_anchors'])}`);
  }
  return lines;
}

export interface PageItem {
  id: number;
  userMessage: string;
  facts: string[];
  raw: string;
  reply: string;
}

const itemKey = (r: { userMessage: string; reply: string }): string => JSON.stringify([r.userMessage, r.reply]);

function loadRated(): Map<string, LabelledReply> {
  const rated = new Map<string, LabelledReply>();
  if (existsSync(HUMAN_FILE)) for (const row of parseLabels(readFileSync(HUMAN_FILE, 'utf8'))) rated.set(itemKey(row), row);
  return rated;
}

function save(rated: Map<string, LabelledReply>): void {
  const lines = [...rated.values()].map((r) => JSON.stringify({ userMessage: r.userMessage, toolResults: r.toolResults, reply: r.reply, labels: r.labels }));
  writeFileSync(`${HUMAN_FILE}.tmp`, `${lines.join('\n')}\n`);
  renameSync(`${HUMAN_FILE}.tmp`, HUMAN_FILE);
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>Rate replies</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:920px;margin:24px auto;padding:0 16px;color:#1b1b1b}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#666;margin:20px 0 6px}
pre,.box{background:#f6f6f4;border:1px solid #ddd;border-radius:6px;padding:10px 12px;white-space:pre-wrap;word-break:break-word;margin:0}
.reply{background:#fffdf3;font-size:16px}
details{margin-top:6px;color:#555} details pre{font-size:12px;max-height:240px;overflow:auto}
.row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:6px;margin:4px 0}
.row.cur{background:#eef4ff;outline:2px solid #6b9bff}
.row b{width:110px}.row small{color:#666;flex:1}
button{font:inherit;width:40px;height:36px;border:1px solid #bbb;border-radius:6px;background:#fff;cursor:pointer}
button.on{background:#1b1b1b;color:#fff;border-color:#1b1b1b}
.bar{display:flex;justify-content:space-between;color:#666;margin-bottom:8px}
.hint{color:#666;font-size:13px;margin-top:14px}
</style>
<div class="bar"><span id="progress"></span><span>keys: 1-5 score and move on, Backspace back a row, Enter next reply when all four are set</span></div>
<div id="app"></div>
<script>
const LABELS = {
  faithful: ['faithful', 'Every rent, time, count, percent and area name is in the tool results or in the person\\'s message. Claims the results do not support (safe, parks, certainty) count against it. Bad 1 - exact 5.'],
  answers: ['answers', 'Addresses what the person just said or asked, and respects limits they stated. Bad 1 - good 5.'],
  one_question: ['one_question', 'Zero or one question = 5, two = 3, more = 1.'],
  no_jargon: ['no_jargon', 'No internal terms (ESS, regret, pBest, sample, feasible, anchor, tool, evidence) and no raw ids. Bad 1 - clean 5.'],
};
const KEYS = Object.keys(LABELS);
let items = [], index = 0, scores = {}, row = 0, done = 0;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); kids.forEach((k) => e.append(k)); return e; };
async function load() {
  const r = await (await fetch('/api/items')).json();
  items = r.items; done = r.done; index = items.findIndex((i) => !i.rated); if (index < 0) index = items.length;
  render();
}
function render() {
  const app = document.getElementById('app'); app.replaceChildren();
  document.getElementById('progress').textContent = Math.min(index + 1, items.length) + ' of ' + items.length + ' (' + items.filter((i) => i.rated).length + ' rated)';
  if (index >= items.length) { app.append(el('h2', { textContent: 'All done' }), el('pre', { textContent: 'Ratings are in scripts/src/eval/personas/judge-labels.human.jsonl.\\nNext: pnpm eval:personas --calibrate scripts/src/eval/personas/judge-labels.human.jsonl' })); return; }
  const it = items[index];
  app.append(el('h2', { textContent: 'The person said' }), el('pre', { textContent: it.userMessage }));
  app.append(el('h2', { textContent: 'What the tools returned (the only source of figures)' }), el('pre', { textContent: it.facts.length ? it.facts.join('\\n') : '(nothing)' }));
  app.append(el('details', {}, el('summary', { textContent: 'raw tool results' }), el('pre', { textContent: it.raw })));
  app.append(el('h2', { textContent: 'The assistant replied' }), el('div', { className: 'box reply', textContent: it.reply }));
  app.append(el('h2', { textContent: 'Your scores' }));
  KEYS.forEach((k, ri) => {
    const r = el('div', { className: 'row' + (ri === row ? ' cur' : '') }, el('b', { textContent: LABELS[k][0] }));
    for (let n = 1; n <= 5; n++) r.append(el('button', { textContent: n, className: scores[k] === n ? 'on' : '', onclick: () => set(ri, n) }));
    r.append(el('small', { textContent: LABELS[k][1] })); app.append(r);
  });
  app.append(el('div', { className: 'hint', textContent: 'A score of 4 or 5 counts as good. Skip nothing: all four are needed. You can quit any time; progress is saved.' }));
}
function set(ri, n) {
  scores[KEYS[ri]] = n; row = Math.min(ri + 1, KEYS.length - 1);
  render();
}
async function next() {
  if (!KEYS.every((k) => scores[k])) return;
  const it = items[index];
  const res = await fetch('/api/rating', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: it.id, labels: scores }) });
  if (!res.ok) { alert('Save failed: ' + (await res.text())); return; }
  it.rated = true; scores = {}; row = 0; index += 1; render();
}
addEventListener('keydown', (e) => {
  if (index >= items.length) return;
  if (e.key >= '1' && e.key <= '5') set(row, Number(e.key));
  else if (e.key === 'Enter') next();
  else if (e.key === 'Backspace' || e.key === 'ArrowUp') { row = Math.max(0, row - 1); render(); }
  else if (e.key === 'ArrowDown') { row = Math.min(KEYS.length - 1, row + 1); render(); }
});
load();
</script>`;

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString();
      if (body.length > 10_000) reject(new Error('body too large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });

export function main(argv: readonly string[]): void {
  const portFlag = argv.indexOf('--port');
  const port = portFlag === -1 ? 4173 : Number(argv[portFlag + 1]);
  const items = pickItems(read('judge-labels.challenge.jsonl'), read('judge-labels.reference-perturbed.jsonl'), read('judge-labels.reference.jsonl'));
  const rated = loadRated();
  const page = items.map<PageItem>((r, id) => ({ id, userMessage: r.userMessage, facts: digestToolResults(compactToolResults(r.toolResults) as unknown[]), raw: JSON.stringify(compactToolResults(r.toolResults), null, 1), reply: r.reply }));
  const server = createServer((req, res) => {
    // Localhost only: bound to 127.0.0.1, and a request must name a local host (blocks DNS rebinding) and, for POST, a local origin.
    const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '');
    const originOk = req.headers.origin === undefined || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin);
    if (!hostOk || !originOk) return void res.writeHead(403).end('local only');
    if (req.method === 'GET' && req.url === '/') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
    if (req.method === 'GET' && req.url === '/api/items') {
      const body = page.map((p) => ({ ...p, rated: rated.has(itemKey({ userMessage: p.userMessage, reply: p.reply })) }));
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: body, done: rated.size }));
    }
    if (req.method === 'POST' && req.url === '/api/rating') {
      readBody(req)
        .then((text) => {
          const { id, labels } = JSON.parse(text) as { id: number; labels: unknown };
          const item = items[id];
          const parsed = parseLabels(JSON.stringify({ userMessage: 'x', reply: 'x', labels }));
          if (item === undefined || parsed[0] === undefined) throw new Error('bad rating');
          rated.set(itemKey(item), { ...item, labels: parsed[0].labels });
          save(rated);
          res.writeHead(200).end('ok');
        })
        .catch((err: unknown) => res.writeHead(400).end(err instanceof Error ? err.message : 'bad request'));
      return;
    }
    res.writeHead(404).end('not found');
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Rate ${items.length} replies at http://127.0.0.1:${port}  (${rated.size} already rated; Ctrl-C to stop, progress is saved)`);
    console.log(`Ratings go to ${HUMAN_FILE}\nThen: pnpm eval:personas --calibrate scripts/src/eval/personas/judge-labels.human.jsonl`);
  });
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
