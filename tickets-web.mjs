#!/usr/bin/env node
/**
 * tickets-web — a tiny local manager for tickets/*.md
 *
 *   node tickets-web.mjs            # http://127.0.0.1:7788
 *   PORT=8080 node tickets-web.mjs
 *
 * Why a file and not a database: the tickets ARE the durable artifact (AGENTS.md), and
 * they are markdown in git. A store would fork the truth in two places, so every write
 * here rewrites the .md in place — git stays the history, and the diffs stay reviewable.
 *
 * Zero dependencies, binds 127.0.0.1 only. Writes are atomic (tmp + rename) and refuse
 * to clobber a file that changed on disk since the page loaded (409).
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(ROOT, "tickets");
const PORT = Number(process.env.PORT ?? 7788);

const STATUSES = ["todo", "in progress", "blocked", "closed", "✅ done"];

/* ---------- parsing ---------- */

function parseTicket(file, text) {
  const id = (file.match(/^(T\d+)/) ?? [])[1] ?? file;
  const lines = text.split("\n");

  const titleLine = lines.find((l) => /^#\s+/.test(l)) ?? `# ${file}`;
  const title = titleLine
    .replace(/^#\s+/, "")
    .replace(new RegExp(`^${id}\\s*[—-]\\s*`), "");

  // **Status:** todo · **Depends on:** — · **Found:** ...
  const si = lines.findIndex((l) => /^\*\*Status:\*\*/.test(l));
  let status = "";
  let meta = "";
  if (si >= 0) {
    const m = lines[si].match(/^\*\*Status:\*\*\s*([^·]*?)(\s*·.*)?$/);
    status = (m?.[1] ?? "").trim();
    meta = (m?.[2] ?? "").replace(/^\s*·\s*/, "");
  }

  const items = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(\s*)- \[([ xX])\]\s+(.*)$/);
    if (m)
      items.push({
        line: i,
        done: m[2].toLowerCase() === "x",
        text: m[3],
        indent: m[1],
      });
  });

  // Notes: everything from a "## Notes" heading to the next heading (or EOF).
  let notes = [];
  const ni = lines.findIndex((l) => /^##\s+Notes\b/i.test(l));
  if (ni >= 0) {
    let j = ni + 1;
    const body = [];
    while (j < lines.length && !/^#{1,2}\s/.test(lines[j]))
      body.push(lines[j++]);
    notes = body
      .join("\n")
      .split(/\n\s*-\s+/)
      .map((s) => s.replace(/^\s+/, "").trim())
      .filter(Boolean);
  }

  return {
    id,
    file,
    title,
    status,
    meta,
    items,
    notes,
    raw: text,
    lines: lines.length,
  };
}

async function readTickets() {
  const files = (await fs.readdir(DIR))
    .filter((f) => /^T\d+.*\.md$/.test(f))
    .sort();
  return Promise.all(
    files.map((f) =>
      fs.readFile(path.join(DIR, f), "utf8").then((t) => parseTicket(f, t)),
    ),
  );
}

async function stat(file) {
  const s = await fs.stat(path.join(DIR, file));
  return s.mtimeMs;
}

/* ---------- writes ---------- */

async function writeAtomic(file, text) {
  // A bad `file` here once wrote a stray `.undefined.tmp` into tickets/ — a ticket
  // directory should never gain files this tool didn't mean to write.
  if (typeof file !== "string" || !/^T\d+.*\.md$/.test(file)) {
    throw Object.assign(
      new Error(`refusing to write ${JSON.stringify(file)}`),
      { status: 500 },
    );
  }
  const tmp = path.join(DIR, `.${file}.tmp`);
  await fs.writeFile(tmp, text, "utf8");
  await fs.rename(tmp, path.join(DIR, file));
}

/** `T19` is an id, not a filename — resolve it against the directory. */
async function resolve(id) {
  const hit = (await fs.readdir(DIR)).find(
    (f) => f.startsWith(`${id}-`) || f === `${id}.md`,
  );
  if (!hit)
    throw Object.assign(new Error(`no ticket file for ${id}`), { status: 404 });
  return hit;
}

/** Guard against clobbering an edit made in an editor while the page was open. */
async function load(id, mtime) {
  const file = await resolve(id);
  const full = path.join(DIR, file);
  const now = await stat(file);
  if (
    mtime !== undefined &&
    mtime !== null &&
    Math.abs(now - Number(mtime)) > 1
  ) {
    const err = new Error(
      "the file changed on disk since this page loaded — reload before writing",
    );
    err.status = 409;
    throw err;
  }
  return { file, full, text: await fs.readFile(full, "utf8") };
}

function setStatus(text, next) {
  const lines = text.split("\n");
  let i = lines.findIndex((l) => /^\*\*Status:\*\*/.test(l));
  if (i < 0) {
    // Five tickets predate the **Status:** convention (they carry a **Depends on:**
    // paragraph instead). Insert one under the title rather than refusing to manage them.
    const t = lines.findIndex((l) => /^#\s+/.test(l));
    if (t < 0)
      throw Object.assign(new Error("no title to hang a status on"), {
        status: 422,
      });
    lines.splice(t + 1, 0, "", `**Status:** ${next}`); // the file's own blank line does the rest
    return lines.join("\n");
  }
  const m = lines[i].match(/^(\*\*Status:\*\*\s*)([^·]*?)(\s*·.*)?$/);
  lines[i] = `${m[1]}${next}${m[3] ?? ""}`;
  return lines.join("\n");
}

function toggleItem(text, lineNo, done) {
  const lines = text.split("\n");
  if (!/^\s*- \[[ xX]\]/.test(lines[lineNo] ?? "")) {
    throw Object.assign(new Error(`line ${lineNo} is not a checklist item`), {
      status: 422,
    });
  }
  lines[lineNo] = lines[lineNo].replace(
    /- \[[ xX]\]/,
    done ? "- [x]" : "- [ ]",
  );
  return lines.join("\n");
}

function appendNote(text, note) {
  let out = text.replace(/\s*$/, "\n");
  const lines = out.split("\n");
  const ni = lines.findIndex((l) => /^##\s+Notes\b/i.test(l));
  const stamp = new Date().toISOString().slice(0, 10);
  if (ni < 0) return `${out}\n## Notes\n\n- ${stamp}: ${note}\n`;
  // Insert at the end of the Notes section, not at the end of the file.
  let j = ni + 1;
  while (j < lines.length && !/^#{1,2}\s/.test(lines[j])) j++;
  lines.splice(j, 0, `- ${stamp}: ${note}`);
  const joined = lines.join("\n");
  return joined.endsWith("\n") ? joined : joined + "\n";
}

/* ---------- http ---------- */

// no-store is not decoration: without it Chromium heuristically caches GET /api/tickets,
// and the stale-detection poll then happily re-reads its own cached copy forever.
const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

async function api(req, res, url) {
  // Routes are /api/<verb>/<Txx> — match the id at the end, not on one shape.
  const id = url.pathname.match(/\/(T\d+)\/?$/)?.[1];

  if (req.method === "GET" && url.pathname === "/api/tickets") {
    const list = await readTickets();
    // `raw` is only for the detail view; sending 22 files' worth every poll is silly.
    const mtimes = await Promise.all(list.map((t) => stat(t.file)));
    return json(
      res,
      200,
      list.map(({ raw, ...t }, i) => ({ ...t, mtime: mtimes[i] })),
    );
  }
  if (req.method === "GET" && id) {
    const t = (await readTickets()).find((x) => x.id === id);
    if (!t) return json(res, 404, { error: `no ticket ${id}` });
    return json(res, 200, { ...t, mtime: await stat(t.file) });
  }

  let body = "";
  for await (const chunk of req) body += chunk;
  const data = body ? JSON.parse(body) : {};

  if (req.method === "POST" && /^\/api\/note\b/.test(url.pathname) && id) {
    const note = String(data.note ?? "").trim();
    if (!note) return json(res, 422, { error: "empty note" });
    const { file, text } = await load(id, data.mtime);
    await writeAtomic(file, appendNote(text, note));
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && /^\/api\/status\b/.test(url.pathname) && id) {
    const next = String(data.status ?? "").trim();
    if (!next) return json(res, 422, { error: "empty status" });
    const { file, text } = await load(id, data.mtime);
    await writeAtomic(file, setStatus(text, next));
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && /^\/api\/toggle\b/.test(url.pathname) && id) {
    const line = Number(data.line);
    if (!Number.isInteger(line))
      return json(res, 422, { error: "no line number" });
    const { file, text } = await load(id, data.mtime);
    await writeAtomic(file, toggleItem(text, line, Boolean(data.done)));
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && /^\/api\/raw\b/.test(url.pathname) && id) {
    if (typeof data.raw !== "string")
      return json(res, 422, { error: "no raw body" });
    const { file, text } = await load(id, data.mtime);
    if (data.raw === text) return json(res, 200, { ok: true, unchanged: true });
    await writeAtomic(file, data.raw);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: "unknown route" });
}

function json(res, code, obj) {
  res.writeHead(code, JSON_HEADERS);
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(PAGE);
    }
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    res.writeHead(404).end("not found");
  } catch (err) {
    // `err.code` is a *string* for fs errors ('ENOENT') — never hand it to writeHead.
    const status = Number.isInteger(err.status) ? err.status : 500;
    if (status >= 500) console.error(err);
    json(res, status, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`tickets: http://127.0.0.1:${PORT}  (editing ${DIR})`);
});

/* ---------- the page ---------- */

const PAGE = `<!doctype html>
<meta charset="utf-8">
<title>tickets — jared-simulator</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { --bg:#0b0f0c; --fg:#8ef0a0; --dim:#3f7a4d; --warn:#f0d08e; --bad:#f08e8e;
          --line:#1c3323; --card:#0f1710; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--fg);
         font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; }
  header { padding:10px 14px; border-bottom:1px solid var(--line); display:flex;
           gap:10px; align-items:center; flex-wrap:wrap; }
  header b { letter-spacing:1px; }
  input,select,button,textarea { font:inherit; color:var(--fg); background:#000;
    border:1px solid var(--line); padding:5px 7px; }
  button { cursor:pointer; }
  button:hover { border-color:var(--fg); }
  button.pri { border-color:var(--dim); }
  #wrap { display:grid; grid-template-columns:340px 1fr; gap:0; height:calc(100vh - 53px); }
  #list { border-right:1px solid var(--line); overflow:auto; }
  #detail { overflow:auto; padding:14px 18px; }
  .row { padding:7px 12px; border-bottom:1px solid var(--line); cursor:pointer; }
  .row:hover { background:#0f1710; }
  .row.on { background:#12200f; border-left:3px solid var(--fg); padding-left:9px; }
  .row .t { color:var(--fg); }
  .row .m { color:var(--dim); font-size:12px; }
  .st { border:1px solid var(--line); padding:0 5px; font-size:12px; white-space:nowrap; }
  /* closed reads like done, not like an error: writing a ticket off is a tidy outcome, and
     colouring it red made 'dropped' look like something had gone wrong. */
  .st.done,.st.closed { color:var(--dim); } .st.blocked { color:var(--bad); }
  .st.prog { color:var(--warn); }
  h2 { margin:0 0 4px; font-size:17px; }
  .meta { color:var(--dim); font-size:12px; margin-bottom:12px; }
  h3 { margin:18px 0 6px; font-size:13px; color:var(--dim); letter-spacing:1px;
       border-bottom:1px solid var(--line); padding-bottom:3px; }
  label.it { display:flex; gap:8px; align-items:flex-start; padding:2px 0; cursor:pointer; }
  label.it.done span { color:var(--dim); text-decoration:line-through; }
  ul.notes { list-style:none; padding:0; margin:0; }
  ul.notes li { border-left:2px solid var(--line); padding:3px 0 3px 9px; margin:5px 0;
                white-space:pre-wrap; }
  textarea { width:100%; min-height:56px; }
  #raw { min-height:340px; }
  .bar { display:flex; gap:8px; margin-top:6px; flex-wrap:wrap; align-items:center; }
  #msg { font-size:12px; }
  .ok { color:var(--fg); } .err { color:var(--bad); } .warn { color:var(--warn); }
  .hint { color:var(--dim); font-size:12px; }
  details > summary { cursor:pointer; color:var(--dim); }
</style>
<header>
  <b>TICKETS</b>
  <input id="q" placeholder="search…" style="width:180px">
  <select id="f">
    <option value="">all statuses</option>
    <option value="open" title="not done and not closed">open</option>
    <option value="todo">todo</option>
    <option value="in progress">in progress</option>
    <option value="blocked">blocked</option>
    <option value="closed" title="written off — does not apply, or decided against">closed</option>
    <option value="done">done</option>
  </select>
  <span class="hint" id="count"></span>
  <span style="flex:1"></span>
  <span id="msg"></span>
  <button onclick="load()" class="pri" title="re-read tickets/ from disk">reload</button>
</header>
<div id="wrap">
  <div id="list"></div>
  <div id="detail"><p class="hint">pick a ticket.</p></div>
</div>
<script>
let ALL = [], cur = null, detail = null;
// Mirror of the server's STATUSES; the detail view offers these PLUS whatever the
// ticket already says, so an unusual status is never a dead end.
const STATUSES = ['todo', 'in progress', 'blocked', 'closed', '✅ done'];

const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
// Display only — writes keep the file's markdown intact. A status like
// 'todo (Part B **blocked**)' is markdown in a one-line badge, which reads as noise.
const md = (s) => esc(String(s ?? '').replace(/\\*\\*|\x60/g, ''));

function say(text, cls) { $('#msg').innerHTML = '<span class="' + (cls||'') + '">' + esc(text) + '</span>'; }

function stClass(s) {
  s = s.toLowerCase();
  if (s.includes('done') || s.includes('✅')) return 'done';
  if (s.includes('block')) return 'blocked';
  if (s.includes('close')) return 'closed';
  if (s.includes('progress') || s.includes('half')) return 'prog';
  return '';
}

// View state lives in the URL hash (#T10?f=open&q=gun) rather than localStorage, so it
// survives a reload AND can be shared or bookmarked, and there is only one mechanism.
// replaceState rather than assigning location.hash: stepping through thirty tickets with
// j/k should not leave thirty entries in the back button.
const lastPushed = { v: null };
function readState() {
  const h = location.hash.replace(/^#/, '');
  const cut = h.indexOf('?');
  const p = new URLSearchParams(cut < 0 ? '' : h.slice(cut + 1));
  return { id: cut < 0 ? h : h.slice(0, cut), f: p.get('f') || '', q: p.get('q') || '' };
}
function writeState() {
  const p = new URLSearchParams();
  if ($('#f').value) p.set('f', $('#f').value);
  if ($('#q').value) p.set('q', $('#q').value);
  const qs = p.toString();
  const next = (cur || '') + (qs ? '?' + qs : '');
  if (next === lastPushed.v) return;
  lastPushed.v = next;
  history.replaceState(null, '', next ? '#' + next : location.pathname + location.search);
}

async function load(keep) {
  const r = await fetch('/api/tickets');
  ALL = await r.json();
  render();
  if (keep && cur) showTicket(cur); else $('#detail').innerHTML = '<p class="hint">pick a ticket.</p>';
}

// What each filter value means, in one place. 'open' is a derived idea rather than a status
// any ticket actually carries, so it needs saying: anything that is not finished and not
// written off. 'closed' counts as closed — it is a decision, not outstanding work — but it is
// NOT the same as done: done means the work happened, closed means it deliberately did not.
const MATCHES = {
  open: (s) => !/done|✅|clos/i.test(s),
  done: (s) => /done|✅/i.test(s),
  closed: (s) => /clos/i.test(s),
};

let shown = [];   // the ids currently visible, for j/k — see below
function render() {
  const q = $('#q').value.toLowerCase(), f = $('#f').value;
  const rows = ALL.filter((t) =>
    (!q || (t.id + ' ' + t.title + ' ' + t.status).toLowerCase().includes(q)) &&
    (!f || (MATCHES[f] ? MATCHES[f](t.status) : new RegExp(f, 'i').test(t.status))));
  shown = rows.map((t) => t.id);
  writeState();
  $('#count').textContent = rows.length + ' / ' + ALL.length;
  $('#list').innerHTML = rows.map((t) => {
    const open = t.items.filter((i) => !i.done).length;
    return '<div class="row' + (t.id === cur ? ' on' : '') + '" onclick="showTicket(\\'' + t.id + '\\')">' +
      '<div class="t">' + t.id + ' · ' + md(t.title) + '</div>' +
      '<div class="m"><span class="st ' + stClass(t.status) + '">' + md(t.status || '?') + '</span> ' +
      (t.items.length ? open + ' open / ' + t.items.length : 'no checklist') +
      (t.notes.length ? ' · ' + t.notes.length + ' note' + (t.notes.length > 1 ? 's' : '') : '') +
      '</div></div>';
  }).join('') || '<p class="hint" style="padding:12px">nothing matches.</p>';
}

async function showTicket(id) {
  cur = id; render();
  const r = await fetch('/api/tickets/' + id);
  // Drop the selection rather than leaving the URL claiming one ticket while the panel
  // shows the previous one. A stale or hand-edited hash should end up coherent, not ambiguous.
  if (!r.ok) {
    cur = null; render();
    $('#detail').innerHTML = '<p class="hint">pick a ticket.</p>';
    return say((await r.json()).error, 'err');
  }
  detail = await r.json();
  const opts = [...new Set([...STATUSES, detail.status].filter(Boolean))];
  $('#detail').innerHTML =
    '<h2>' + detail.id + ' — ' + md(detail.title) + '</h2>' +
    '<div class="meta">' + md(detail.meta || '') + ' · ' + detail.file + '</div>' +
    '<h3>STATUS</h3>' +
    '<div class="bar"><select id="st">' + opts.map((s) =>
      '<option value="' + esc(s) + '"' + (s === detail.status ? ' selected' : '') +
      '>' + esc(s) + '</option>').join('') +
    '</select><input id="stx" placeholder="type a status" value="' + esc(detail.status) +
    '" style="width:260px"><button class="pri" onclick="saveStatus()">save</button>' +
    '<span class="hint">the box is what gets written — the dropdown fills it</span></div>' +
    '<h3>CHECKLIST (' + detail.items.filter((i) => i.done).length + '/' + detail.items.length + ')</h3>' +
    (detail.items.map((i) =>
      '<label class="it' + (i.done ? ' done' : '') + '"><input type="checkbox"' +
      (i.done ? ' checked' : '') + ' onchange="toggle(' + i.line + ',this.checked)"><span>' +
      esc(i.text) + '</span></label>').join('') ||
      '<p class="hint">no tick-boxes in this file — it tracks its work in prose.<br>' +
      'Add "- [ ] do the thing" lines and they show up here.</p>') +
    '<h3>NOTES (' + detail.notes.length + ')</h3>' +
    '<ul class="notes">' + detail.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>' +
    '<div class="bar"><textarea id="note" placeholder="a note for the agent — dated and appended to ## Notes"></textarea></div>' +
    '<div class="bar"><button class="pri" onclick="addNote()">add note</button>' +
    '<span class="hint">notes are yours; write them as instructions or context</span></div>' +
    '<h3><details><summary>raw markdown</summary><div class="bar" style="margin-top:8px">' +
    '<textarea id="raw">' + esc(detail.raw) + '</textarea></div>' +
    '<div class="bar"><button class="pri" onclick="saveRaw()">save file</button>' +
    '<span class="hint">the file on disk is the truth — git is the history</span></div></details></h3>';

  // ONE value, two editors — and the box is the value. The dropdown only fills it, and typing in
  // the box moves the dropdown when what you typed is one of its options. They used to be
  // independent, which made the dropdown a dead control (see saveStatus).
  $('#st').onchange = () => { $('#stx').value = $('#st').value; };
  $('#stx').oninput = () => {
    const v = $('#stx').value.trim();
    if ([...$('#st').options].some((o) => o.value === v)) $('#st').value = v;
  };
}

async function post(url, body) {
  const r = await fetch(url, { method:'POST', headers:{'content-type':'application/json'},
                               body: JSON.stringify({ ...body, mtime: detail?.mtime }) });
  const j = await r.json();
  if (!r.ok) { say(j.error, 'err'); return false; }
  return true;
}

async function saveStatus() {
  const v = $('#stx').value.trim();
  // Refuse rather than substitute. This read the box's value OR the dropdown's, but the box is
  // PRE-FILLED with the current status, so the fallback could never fire and the dropdown was
  // never read: picking 'closed' and saving wrote 'todo' back while the page reported success.
  // An empty box now says so instead of quietly writing something else.
  if (!v) return say('no status to save — type one, or pick one', 'warn');
  if (await post('/api/status/' + cur, { status: v })) {
    // Name the value written, rather than a bare "saved" — the bare form is what let a no-op
    // write look like a change.
    say('status set to "' + v + '"', 'ok');
    load(cur);
  }
}
async function toggle(line, done) {
  if (await post('/api/toggle/' + cur, { line, done })) { say(done ? 'checked off' : 'reopened', 'ok'); load(cur); }
  else showTicket(cur);
}
async function addNote() {
  const n = $('#note').value.trim();
  if (!n) return say('nothing to save', 'warn');
  if (await post('/api/note/' + cur, { note: n })) { say('note added', 'ok'); load(cur); }
}
async function saveRaw() {
  if (await post('/api/raw/' + cur, { raw: $('#raw').value })) { say('file saved', 'ok'); load(cur); }
}

$('#q').oninput = render; $('#f').onchange = render;
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  if (e.key === 'j' || e.key === 'k') {
    // Over the FILTERED list. Stepping through ALL used to jump to tickets the filter
    // had hidden, so j/k appeared to skip rows and landed on ones you could not see.
    const i = shown.indexOf(cur);
    // shown is a list of IDS, not of tickets — showTicket(n.id) here would pass undefined.
    const n = shown[i < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, i + (e.key === 'j' ? 1 : -1)))];
    if (n) showTicket(n);
  }
});

// A hand-edited or bookmarked URL should work, so follow the hash as well as writing it.
window.addEventListener('hashchange', () => {
  const st = readState();
  if ($('#f').value !== st.f) $('#f').value = st.f;
  if ($('#q').value !== st.q) $('#q').value = st.q;
  render();
  if (st.id && st.id !== cur) showTicket(st.id);
});

const boot = readState();
if (boot.f) $('#f').value = boot.f;
if (boot.q) $('#q').value = boot.q;
load().then(() => {
  say(ALL.length + ' tickets', 'hint');
  // Restore the selection. A hash naming a ticket that no longer exists is ignored rather
  // than an error — the file may have been renamed or resolved since the link was made.
  if (boot.id && ALL.some((t) => t.id === boot.id)) showTicket(boot.id);
  else writeState();
});

// The files on disk are the truth and something else (an agent, an editor) can change them
// while this page is open. Poll for that instead of letting a stale view sit there looking
// authoritative — the 409 guard would eventually catch it, but only at the worst moment.
let seen = {};
setInterval(async () => {
  let fresh;
  try { fresh = await (await fetch('/api/tickets')).json(); } catch { return; }
  const moved = fresh.filter((t) => seen[t.file] !== undefined && seen[t.file] !== t.mtime);
  fresh.forEach((t) => { seen[t.file] = t.mtime; });
  if (!moved.length) return;
  ALL = fresh; render();
  const names = moved.map((t) => t.id).join(', ');
  const typing = ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName);
  if (typing) return say(names + ' changed on disk — finish typing, then reload', 'warn');
  say(names + ' changed on disk — reloaded', 'ok');
  if (cur && moved.some((t) => t.id === cur)) showTicket(cur);
}, 8000);
</script>
`;
