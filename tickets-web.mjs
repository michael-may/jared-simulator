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

/* ---------- content catalogs: byte-exact splicing ----------
 *
 * WHY NOT JSON.parse -> JSON.stringify. The catalogs are HAND-FORMATTED: guns.json writes
 * `{ "grade": 1, "name": "Surplus" }` on one line and progression.json writes
 * `"slotThresholds": [-2000, 0, 500, 1500, 3000]` inline. A round-trip measured against
 * the files on disk grows guns.json 5933 -> 7204 bytes and unfolds every one of those
 * arrays, which is exactly the "a content edit must not reformat a data file" rule. So a
 * save replaces ONLY the bytes of the value that changed, and everything else — key order,
 * compact arrays, blank lines, hand alignment — survives untouched.
 */

const CONTENT_DIR = path.join(ROOT, "prototype", "src", "assets", "game");

/** Scan raw JSON into a node tree carrying byte offsets. These files are small; no need
 *  for anything clever. Escapes are handled so a `\"` inside a string cannot end it early. */
function scanJson(raw) {
  let i = 0;
  const ws = () => { while (i < raw.length && /\s/.test(raw[i])) i++; };

  function str() {
    const start = i;
    i++;
    while (i < raw.length) {
      if (raw[i] === "\\") { i += 2; continue; }
      if (raw[i] === '"') { i++; break; }
      i++;
    }
    return { start, end: i, kind: "string", text: raw.slice(start, i) };
  }
  // `isObj` is passed explicitly rather than derived from the closing character: an earlier
  // version tested `close === "{"` on a container called with `"}"`, so EVERY object was
  // parsed as a keyless array and every catalog reported one entry.
  function container(close, isObj) {
    const start = i;
    i++;
    const kids = [];
    const kind = isObj ? "object" : "array";
    ws();
    if (raw[i] === close) { i++; return { start, end: i, kind, kids }; }
    for (;;) {
      ws();
      let key;
      if (isObj) { const k = str(); key = JSON.parse(k.text); ws(); i++; /* colon */ }
      const v = value();
      if (key !== undefined) v.key = key;
      kids.push(v);
      ws();
      if (raw[i] === ",") { i++; continue; }
      if (raw[i] === close) { i++; break; }
      break;
    }
    return { start, end: i, kind, kids };
  }
  function value() {
    ws();
    const c = raw[i];
    if (c === "{") return container("}", true);
    if (c === "[") return container("]", false);
    if (c === '"') return str();
    const start = i;
    while (i < raw.length && !/[\s,}\]]/.test(raw[i])) i++;
    return { start, end: i, kind: "scalar", text: raw.slice(start, i) };
  }
  return value();
}

/** Walk a node by path segments (string keys, or array indices). */
function nodeAt(node, parts) {
  let n = node;
  for (const p of parts) {
    if (!n || n.kind !== "object" && n.kind !== "array") return null;
    if (n.kind === "object") n = n.kids.find((k) => k.key === p);
    else n = n.kids[Number(p)];
    if (!n) return null;
  }
  return n;
}

/** The catalog's main list: the largest array at the top level (or the node itself). */
function mainList(root) {
  if (root.kind === "array") return root;
  let best = null;
  for (const k of root.kids) {
    if (k.kind !== "array") continue;
    if (!best || k.kids.length > best.kids.length) best = k;
  }
  return best;
}

/** Every path in a subtree, so the UI can list an entry's editable fields. */
function pathsOf(node, prefix, out) {
  if (!node) return out;
  // Objects AND arrays recurse. Arrays used to be leaves, which made every element of a
  // list unreachable — fine while the only lists held numbers, fatal for modals.json,
  // where one card is one array of lines. nodeAt() already indexed arrays by number, so
  // this is the half that was missing, not new plumbing.
  if (node.kind === "object" || node.kind === "array") {
    node.kids.forEach(function (k, i) {
      pathsOf(k, prefix.concat(node.kind === "object" ? k.key : String(i)), out);
    });
    return out;
  }
  out.push(prefix);
  return out;
}

function valueOf(node) {
  if (!node) return undefined;
  if (node.kind === "string") { try { return JSON.parse(node.text); } catch { return node.text; } }
  if (node.kind === "scalar") {
    if (node.text === "true") return true;
    if (node.text === "false") return false;
    if (node.text === "null") return null;
    const n = Number(node.text);
    return Number.isNaN(n) ? node.text : n;
  }
  return undefined; // object / array — not directly editable in this pass
}

/* ---------- a card's `lines` array as one text area ----------
 *
 * A card body was one input PER LEAF, so `lines` became LINES.0, LINES.1, LINES.7.REDACTED,
 * LINES.7.INDENT, LINES.7.BLOCKS — sixteen boxes for thirteen rows, and no way at all to add
 * or remove a row, which is most of what editing a card means. The array is now one text area:
 * one row per card line, a redacted row shown as its own indent followed by the block glyph.
 *
 * The glyph never reaches the file. modals.json says a line is blacked out and how wide; the
 * block character and its ink stay in code. Showing it here is the editor rendering the card,
 * not the editor inventing syntax — and it makes the block count directly editable, because the
 * number of glyphs IS the number.
 */
const REDACT_GLYPH = "\u2588";

/** One card line -> one text row. */
function lineToText(node) {
  if (node.kind === "string") return valueOf(node) ?? "";
  if (node.kind !== "object") return String(valueOf(node) ?? "");
  const get = (key) => valueOf(node.kids.find((k) => k.key === key));
  const blocks = Number(get("blocks")) || 0;
  return String(get("indent") ?? "") + REDACT_GLYPH.repeat(blocks);
}

/** The whole array -> the text area's value. */
const linesToText = (node) => node.kids.map(lineToText).join("\n");

/** The indentation of whatever line a byte offset sits on. */
const lineIndent = (raw, at) => raw.slice(raw.lastIndexOf("\n", at) + 1).match(/^\s*/)[0];

/** Escape non-ASCII the way the catalogs do: `\u2014`, not the character. */
const toAscii = (t) =>
  t.replace(/[\u0080-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

/**
 * Serialise a new array in the file's OWN hand, which is read off the array being replaced
 * rather than assumed. Three things are measured, because guessing all three reformatted
 * nine of the eleven cards on the first fidelity run:
 *
 *  - ELEMENT indent comes from the first element's line, not from the key's indent + 2.
 *    modals.json is not internally consistent: warehouse-intro puts `"lines"` at 6 with
 *    elements at 8, desk-debt-goal puts the key at 4 and the elements at 8.
 *  - the CLOSING bracket sits under the KEY (6 and 4 respectively), not under the elements.
 *  - ESCAPING follows the array being written. Some cards store an em dash as `\u2014` and
 *    others store the character; rewriting one with the other's convention is a diff, and a
 *    diff here is a reformat.
 *
 * A compact array stays compact, so progression.json's `[-2000, 0, 500, 1500, 3000]` on one
 * line does not unfold.
 */
function serialiseArray(raw, node, value) {
  if (!value.length) return "[]";
  const first = node.kids[0];
  const escaped = !/[^\x00-\x7f]/.test(raw.slice(node.start, node.end));
  const enc = (v, space) => {
    const t = JSON.stringify(v, null, space);
    return escaped ? toAscii(t) : t;
  };
  if (!first || !raw.slice(node.start + 1, first.start).includes("\n")) {
    return enc(value);
  }
  const keyIndent = lineIndent(raw, node.start);
  const elemIndent = lineIndent(raw, first.start);
  const body = value
    .map((v) => {
      const t = typeof v === "object" && v !== null ? enc(v, 2) : enc(v);
      return t
        .split("\n")
        .map((l) => elemIndent + l)
        .join("\n");
    })
    .join(",\n");
  return "[\n" + body + "\n" + keyIndent + "]";
}

/** Apply edits as byte splices. Returns the new text, or throws with a readable reason. */
function spliceEdits(raw, edits) {
  const root = scanJson(raw);
  // Sort by offset DESCENDING so earlier splices do not shift the offsets of later ones.
  const found = edits.map((e) => {
    const node = nodeAt(root, e.path);
    if (!node) throw Object.assign(new Error(`no field at ${e.path.join(".")}`), { status: 422 });
    // An array is editable only as a WHOLE, and only when the client says so explicitly.
    // Replacing one element's bytes cannot change the row count, which is the entire point of
    // the text-area editor — so the array node's own span is what gets spliced.
    if (e.kind === "array") {
      if (node.kind !== "array")
        throw Object.assign(new Error(`${e.path.join(".")} is not a list`), { status: 422 });
      if (!Array.isArray(e.value))
        throw Object.assign(new Error(`${e.path.join(".")} needs an array`), { status: 422 });
      return { node, text: serialiseArray(raw, node, e.value) };
    }
    if (node.kind === "object" || node.kind === "array")
      throw Object.assign(new Error(`${e.path.join(".")} is not a plain value`), { status: 422 });
    return { node, text: JSON.stringify(e.value) };
  });
  found.sort((a, b) => b.node.start - a.node.start);

  let out = raw;
  for (const f of found) {
    out = out.slice(0, f.node.start) + f.text + out.slice(f.node.end);
  }
  // A splice that produces unparseable JSON has failed, and the file must not be written.
  try { JSON.parse(out); } catch (err) {
    throw Object.assign(new Error(`the edit produced invalid JSON: ${err.message}`), { status: 422 });
  }
  return out;
}

const CONTENT_FILES = ["mail.json", "rules.json", "events.json", "guns.json",
                       "investables.json", "progression.json", "modals.json"];

async function statFile(p) {
  try { return (await fs.stat(p)).mtimeMs; } catch { return 0; }
}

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

  /* ---- content catalogs ---- */

  if (url.pathname === "/api/content") {
    const out = [];
    for (const f of CONTENT_FILES) {
      const full = path.join(CONTENT_DIR, f);
      let raw = "";
      try { raw = await fs.readFile(full, "utf8"); } catch { continue; }
      let entries = 0, note = "";
      try {
        const root = scanJson(raw);
        const listNode = mainList(root);
        entries = listNode ? listNode.kids.length : 1;
      } catch (err) { note = "unparseable: " + err.message; }
      out.push({ file: f, bytes: raw.length, entries, note, mtime: await statFile(full) });
    }
    return json(res, 200, out);
  }

  const contentMatch = url.pathname.match(/^\/api\/content\/([\w.-]+\.json)\/?$/);
  if (contentMatch) {
    const file = contentMatch[1];
    if (!CONTENT_FILES.includes(file))
      return json(res, 404, { error: `unknown catalog ${file}` });
    const full = path.join(CONTENT_DIR, file);
    const raw = await fs.readFile(full, "utf8");
    if (req.method === "GET") {
      const root = scanJson(raw);
      // List the entries with their editable scalar fields, so the UI never has to guess.
      const listNode = mainList(root);
      // Paths must resolve against the ROOT, because that is what spliceEdits walks — but
      // pathsOf() yields them relative to the entry. A catalog is either a bare array
      // (rules.json) or an object holding one list (mail.json's "mail"), so the prefix
      // differs and has to be prepended here rather than guessed at in the browser.
      const listPrefix = root.kind === "array" ? [] : [listNode?.key];
      const entries = (listNode?.kids ?? []).map((e, i) => {
        const fields = pathsOf(e, [], [])
          // A card's `lines` array is ONE field, not thirteen leaves. Its rows are addressed
          // as a whole because the row count is what changes when you edit a card.
          .filter((p) => !(p[0] === "lines" && p.length > 1))
          .map((p) => {
            const n = nodeAt(e, p);
            const v = valueOf(n);
            return {
              path: [...listPrefix, i, ...p],
              // The full trail, not just the leaf. A card's lines are an array of
              // strings-and-objects, so two redacted lines both end in "indent" and the form
              // showed two identical "indent" boxes with no way to tell which was which.
              name: p.length > 1 ? p.join('.') : p[p.length - 1],
              kind: n.kind,
              value: v,
            };
          });
        const linesNode = nodeAt(e, ["lines"]);
        if (linesNode && linesNode.kind === "array") {
          fields.push({
            path: [...listPrefix, i, "lines"],
            name: "lines",
            kind: "lines",
            value: linesToText(linesNode),
            // modal-content.ts throws AT IMPORT on a line wider than width - 4, so the editor
            // can say so before the app refuses to start rather than after.
            limit: (valueOf(nodeAt(e, ["width"])) ?? 0) - 4,
          });
        }
        const label =
          fields.find((f) => ["key", "id", "name", "subject", "grade", "ticker", "symbol"].includes(f.name))?.value ??
          // no conventional label: say something true rather than an index nobody recognises
          String(fields.find((f) => typeof f.value === "string")?.value ?? `#${i}`).slice(0, 34);
        return { index: i, label: String(label), fields };
      });
      return json(res, 200, { file, raw, entries, mtime: await statFile(full) });
    }
    if (req.method === "POST") {
      // `data` is already parsed by api() above — the request stream is spent by the time
      // we get here, so re-reading it yields "req is not iterable".
      const edits = Array.isArray(data.edits) ? data.edits : [];
      if (!edits.length) return json(res, 422, { error: "no edits" });
      const now = await statFile(full);
      if (data.mtime !== undefined && data.mtime !== null && Math.abs(now - Number(data.mtime)) > 1)
        return json(res, 409, { error: "the file changed on disk since this page loaded — reload before writing" });
      const before = await fs.readFile(full, "utf8");
      let out;
      try { out = spliceEdits(before, edits); }
      catch (err) { return json(res, err.status ?? 500, { error: err.message }); }
      if (out === before) return json(res, 200, { ok: true, unchanged: true });
      const tmp = full + ".tmp";
      await fs.writeFile(tmp, out, "utf8");
      await fs.rename(tmp, full);
      return json(res, 200, { ok: true, bytes: out.length - before.length });
    }
  }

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
  /* The hidden attribute is only a UA-stylesheet display:none, which an author
     display:flex rule overrides. Every pane here toggles it, so it has to win.
     (No backticks in this comment: PAGE is a template literal.) */
  [hidden] { display:none !important; }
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
  /* Same reason: the raw editor holds whole JSON files. */
  #raw { min-height:340px; white-space:pre-wrap; overflow-wrap:break-word; }
  .bar { display:flex; gap:8px; margin-top:6px; flex-wrap:wrap; align-items:center; }
  #msg { font-size:12px; }
  .ok { color:var(--fg); } .err { color:var(--bad); } .warn { color:var(--warn); }
  .hint { color:var(--dim); font-size:12px; }
  details > summary { cursor:pointer; color:var(--dim); }

  /* ---- content catalogs ---- */
  #tabs { display:flex; gap:2px; padding:6px 10px 0; border-bottom:1px solid var(--line);
          background:var(--card); flex-wrap:wrap; }
  #tabs button { background:none; border:1px solid transparent; border-bottom:none; color:var(--dim);
                 padding:5px 11px; cursor:pointer; font:inherit; font-size:12px;
                 border-radius:3px 3px 0 0; }
  #tabs button:hover { color:var(--fg); }
  #tabs button.on { color:var(--bg); background:var(--fg); font-weight:bold; }
  #tabs .spacer { flex:1; }
  #subtabs { display:flex; gap:2px; padding:5px 10px; background:#0d130f;
             border-bottom:1px solid var(--line); flex-wrap:wrap; align-items:center; }
  #subtabs button { background:none; border:1px solid var(--line); color:var(--dim);
                    padding:3px 9px; cursor:pointer; font:inherit; font-size:11px; border-radius:3px; }
  #subtabs button:hover { color:var(--fg); border-color:var(--dim); }
  #subtabs button.on { color:var(--bg); background:var(--fg); border-color:var(--fg); font-weight:bold; }
  #subtabs .lead { font-size:10px; letter-spacing:1px; color:var(--dim); margin-right:6px; }
  #paneContent { display:flex; gap:10px; padding:10px; align-items:flex-start; }
  #cList { width:230px; flex:none; max-height:82vh; overflow:auto; border:1px solid var(--line); }
  #cList div { padding:5px 9px; cursor:pointer; font-size:12px; border-bottom:1px solid var(--line); }
  #cList div:hover { background:#122016; }
  #cList div.on { background:var(--fg); color:var(--bg); font-weight:bold; }
  #cEdit { flex:1; min-width:0; }
  #cEdit label { display:block; font-size:11px; color:var(--dim); margin:9px 0 3px;
                 text-transform:uppercase; letter-spacing:.5px; }
  #cEdit input, #cEdit textarea { width:100%; background:#0a0f0b; color:var(--fg);
                 border:1px solid var(--line); font:inherit; font-size:13px; padding:5px 7px; }
  /* pre-wrap, not pre: a letter body is one long line of prose and pre would
     push it off the right edge. Newlines and indentation are still kept. */
  #cEdit textarea { min-height:230px; white-space:pre-wrap; overflow-wrap:break-word;
                 line-height:1.45; }
  #cEdit input[type=number] { width:120px; }
  /* A card body is monospace and never wraps: the thing being edited is a fixed-width box on
     screen, and a wrapped view would hide the overflow that makes modal-content.ts throw. */
  #cEdit textarea.lines { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px;
                 min-height:0; white-space:pre; overflow-x:auto; line-height:1.35; tab-size:4; }
  #cEdit .linewidth { font:11px ui-monospace,Menlo,monospace; color:var(--dim); margin-top:4px; }
  #cEdit .linewidth.over { color:var(--warn); }
  .fieldwrap { position:relative; }
  .dirty { border-color:var(--warn) !important; }
  .nested { color:var(--dim); font-size:11px; margin-top:10px; }
  pre.raw { background:#0a0f0b; border:1px solid var(--line); padding:8px; overflow:auto;
            max-height:46vh; font-size:11px; line-height:1.4; }
  #cHead { font-size:12px; color:var(--dim); margin-bottom:6px; }
</style>
<nav id="tabs"></nav>
<nav id="subtabs" hidden></nav>
<div id="paneTickets">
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
</div>

<div id="paneContent" hidden>
  <div id="cList"></div>
  <div id="cEdit"><p class="hint">pick an entry.</p></div>
</div>
<script>
const REDACT_GLYPH = "\u2588"; // the card's block glyph — see the comment above the API
let ALL = [], cur = null, detail = null;
// Mirror of the server's STATUSES; the detail view offers these PLUS whatever the
// ticket already says, so an unusual status is never a dead end.
const STATUSES = ['todo', 'in progress', 'blocked', 'closed', '✅ done'];

const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
// Attribute values need quotes escaped too: esc() is for text, and a JSON path or a
// letter body both carry a double quote, which would close the attribute early.
// (No backticks in this comment — PAGE is a template literal, and a backtick here
// would end it and take the whole page with it.)
const attr = (s) => esc(String(s ?? '')).replace(/"/g, '&quot;');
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
/* ================= content catalogs ================= */
/* NOTE: no template literals in here. PAGE below is itself a JS template string, so a
   literal backtick in this code would close it early and take the whole page with it. */

// NOT a second copy of the server's list. This was one, and it went stale the moment a
// catalog was added: the API listed modals.json and the page rendered six buttons, with no
// error anywhere. The page now asks the server what exists, which is also the only list that
// can report a file that failed to parse.
let FILES = [];
let cFile = null, cData = null, cSel = -1, cRaw = "", cMtime = null, cLoadedFile = null;

// Two levels on purpose: TICKETS / STRINGS on top, the catalogs one row below. Six file
// names next to one section name read as seven peers, which implies the tickets are just
// another catalog — they are the work list, and the catalogs are what the work changes.
const TOP = [['', 'TICKETS'], ['strings', 'STRINGS']];

function tabs() {
  const el = $('#tabs');
  const active = cFile === null ? '' : 'strings';
  el.innerHTML = TOP.map(function (it) {
    const v = it[0], label = it[1];
    return '<button data-tab="' + v + '" class="' + (active === v ? 'on' : '') + '">' + label + '</button>';
  }).join('') + '<span class="spacer"></span>';
  el.querySelectorAll('button').forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });
}

function subtabs() {
  const el = $('#subtabs');
  el.hidden = cFile === null;
  if (cFile === null) { el.innerHTML = ''; return; }
  el.innerHTML = '<span class="lead">CATALOG</span>' + FILES.map(function (f) {
    return '<button data-file="' + f + '" class="' + (cFile === f ? 'on' : '') + '">' + f + '</button>';
  }).join('');
  el.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { showTab(b.dataset.file); };
  });
}

// Called with '' for TICKETS, 'strings' for the STRINGS landing, or a file name.
// STRINGS without a chosen file opens the first catalog rather than showing an empty pane.
function showTab(f) {
  if (f === 'strings') f = cFile || FILES[0];
  cFile = f || null;
  $('#paneTickets').hidden = !!cFile;
  $('#paneContent').hidden = !cFile;
  tabs();
  subtabs();
  if (cFile) loadContent(cFile);
}

async function loadContent(file, keepSel) {
  const r = await fetch('/api/content/' + file);
  if (!r.ok) { say((await r.json()).error, 'err'); return; }
  cData = await r.json();
  cRaw = cData.raw; cMtime = cData.mtime;
  // A new file gets its first entry selected: entry indices do not carry across catalogs,
  // so keeping the old index would either point at the wrong row or at nothing at all.
  if (file !== cLoadedFile) { cLoadedFile = file; cSel = 0; }
  $('#cList').innerHTML = cData.entries.map(function (e, i) {
    return '<div data-i="' + i + '" class="' + (i === cSel ? 'on' : '') + '">' +
      esc(String(e.label)) + '</div>';
  }).join('');
  $('#cList').querySelectorAll('div').forEach(function (d) {
    d.onclick = function () { cSel = Number(d.dataset.i); loadContent(cFile, true); };
  });
  renderEdit(keepSel);
}

function renderEdit(keep) {
  const box = $('#cEdit');
  if (cSel < 0 || !cData) { box.innerHTML = '<p class="hint">pick an entry.</p>'; return; }
  const e = cData.entries[cSel];
  const scalars = e.fields.filter(function (f) { return f.kind === 'string' || f.kind === 'scalar'; });
  const nested = e.fields.filter(function (f) { return f.kind === 'object' || f.kind === 'array'; });
  // Searched against e.fields, NOT against scalars.concat(nested): a lines field is neither a
  // string/scalar nor an object/array, so it is in neither of those two lists and the find
  // came back undefined — the card rendered with no editor at all and no error.

  let h = '<div id="cHead"><b>' + esc(cFile) + '</b> · entry ' + (cSel + 1) + '/' +
    cData.entries.length + ' · ' + esc(String(e.label)) +
    ' — a save rewrites only the bytes of the values that changed, so the formatting of the file survives.</div>';

  // A card's lines first, and as ONE text area. Everything else keeps the per-field form below.
  const linesField = e.fields.find(function (f) { return f.kind === 'lines'; });
  if (linesField) {
    const pstr = linesField.path.map(function (x) { return JSON.stringify(x); }).join(',');
    // The value goes in an ATTRIBUTE, not between the tags: the HTML parser eats one newline
    // immediately after <textarea>, and most cards OPEN with a blank line — that first row
    // would silently vanish on every load. Assigned from data-val below instead.
    h += '<label>' + esc(linesField.name) +
      ' — one row per card line · a blacked-out row is its indent then ' + REDACT_GLYPH + 's</label>';
    h += '<textarea class="lines" spellcheck="false" data-path="' + attr(pstr) +
      '" data-name="' + attr(linesField.name) + '" data-kind="array"' +
      ' data-orig="' + attr(linesField.value) + '" data-val="' + attr(linesField.value) + '">' +
      '</textarea><div class="linewidth" id="linewidth"></div>';
  }

  scalars.forEach(function (f) {
    if (f.kind === 'lines') return;
    const pstr = f.path.map(function (x) { return JSON.stringify(x); }).join(',');
    const val = f.value === undefined ? '' : String(f.value);
    const big = f.name === 'body' || val.length > 70;
    h += '<label>' + esc(f.name) + '</label>';
    if (big) {
      h += '<div class="fieldwrap"><textarea data-path="' + attr(pstr) + '" data-name="' +
        attr(f.name) + '" data-orig="' + attr(val) + '">' + esc(val) + '</textarea></div>';
    } else if (f.kind === 'scalar' && typeof f.value === 'number') {
      h += '<input type="number" step="any" data-path="' + attr(pstr) + '" data-name="' +
        attr(f.name) + '" data-orig="' + attr(val) + '" value="' + attr(val) + '">';
    } else {
      h += '<input type="text" data-path="' + attr(pstr) + '" data-name="' +
        attr(f.name) + '" data-orig="' + attr(val) + '" value="' + attr(val) + '">';
    }
  });

  if (nested.length) {
    h += '<div class="nested">Not editable here (structure, not prose): ' +
      nested.map(function (f) { return esc(f.name); }).join(', ') + '</div>';
  }
  h += '<div class="bar"><button class="pri" onclick="saveEdits()">save</button>' +
    '<button onclick="loadContent(cFile,true)">revert</button>' +
    '<span class="hint" id="cmsg"></span></div>' +
    '<details><summary>raw file</summary><pre class="raw">' + esc(cRaw) + '</pre></details>';
  box.innerHTML = h;

  box.querySelectorAll('input,textarea').forEach(function (el) {
    // See the note above: a value in the element's own text loses its first newline.
    if (el.dataset.val !== undefined) el.value = el.dataset.val;
    const mark = function () { el.classList.toggle('dirty', el.value !== el.dataset.orig); };
    el.oninput = mark;
    mark();
  });

  const la = box.querySelector('textarea.lines');
  if (la) {
    la.style.height = Math.max(6, la.value.split('\\n').length) * 1.35 + 1.35 + 'em';
    const check = function () {
      const el = document.getElementById('linewidth');
      if (!el) return;
      const lim = linesField.limit;
      const rows = la.value.split('\\n');
      const over = rows.filter(function (r) { return r.length > lim; });
      el.textContent = rows.length + ' rows · widest ' +
        rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0) + ' cols' +
        (lim ? ' · limit ' + lim : '') +
        (over.length ? '  ·  ' + over.length + ' OVER — modal-content.ts throws at import' : '');
      el.className = 'linewidth' + (over.length ? ' over' : '');
    };
    la.oninput = function () {
      la.classList.toggle('dirty', la.value !== la.dataset.orig);
      la.style.height = Math.max(6, la.value.split('\\n').length) * 1.35 + 1.35 + 'em';
      check();
    };
    check();
  }
}

/** A text area's rows back to the file's shape: a plain string, or a redacted line object.
 *  Kept here rather than on the server so the server keeps taking plain values. */
function parseLines(text) {
  return text.split('\\n').map(function (row) {
    // The glyph is EXCLUDED from the prefix class: a dot matches it, so a greedy prefix group
    // ate all but one block and wrote the row back as a 1-wide redaction with the other 23
    // shoved into the indent. Measured, not guessed — it reformatted warehouse-intro on the
    // first fidelity run, which is why this line carries the note. (No backticks in here: this
    // whole page is one template literal, and a backtick ends it.)
    const m = row.match(/^([^\u2588]*)([\u2588]+)\s*$/);
    if (m) return { redacted: true, indent: m[1], blocks: m[2].length };
    return row;
  });
}

async function saveEdits() {
  const edits = [];
  document.querySelectorAll('#cEdit [data-path]').forEach(function (el) {
    if (el.value === el.dataset.orig) return;
    const path = JSON.parse('[' + el.dataset.path + ']');
    if (el.dataset.kind === 'array') edits.push({ path: path, kind: 'array', value: parseLines(el.value) });
    else edits.push({ path: path, value: el.type === 'number' ? Number(el.value) : el.value });
  });
  const msg = $('#cmsg');
  if (!edits.length) { msg.textContent = 'nothing changed'; msg.className = 'hint'; return; }
  const r = await fetch('/api/content/' + cFile, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ edits: edits, mtime: cMtime }),
  });
  const out = await r.json();
  if (!r.ok) { msg.textContent = out.error; msg.className = 'err'; return; }
  const text = out.unchanged ? 'unchanged'
    : ('saved ' + edits.length + ' field' + (edits.length > 1 ? 's' : '') +
       ' (' + (out.bytes >= 0 ? '+' : '') + out.bytes + ' bytes)');
  // loadContent() rewrites #cEdit wholesale, so anything written into it first is gone by
  // the time this returns. Say it AFTER the reload, not before.
  await loadContent(cFile, true);
  const again = $('#cmsg');
  if (again) { again.textContent = text; again.className = 'ok'; }
}

tabs();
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
// The catalog row is built from what the server actually has.
fetch('/api/content').then((r) => r.json()).then((d) => {
  FILES = d.map((f) => f.file);
  subtabs();
}).catch(() => { FILES = []; });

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
