// Drafts: what the team has prepared in __OWNER__'s name (`team-draft`, ~/.omniloy-biz/drafts.json), served by EVERY
// floor so the draft view opens from "For you" anywhere, not only on the Business floor. Shared file: the same in the
// three office apps (edit it in team-office, copy it to the other two). hub.mjs calls draftsRoute() after the office
// token has been checked. Mail content (threads, attachments) is read live from Gmail and kept a few minutes in
// memory, never on disk. Nothing is sent from here unless __OWNER__ presses Send (`team-draft send --by-owner`).
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const HOME = os.homedir(), BIN = path.join(HOME, '.local', 'bin');
const TEAM_DRAFT = path.join(BIN, 'team-draft'), TEAM_GMAIL = path.join(BIN, 'team-gmail');
const run = (cmd, args, { timeout = 30000, binary = false } = {}) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 40 * 1024 * 1024, cwd: HOME, encoding: binary ? 'buffer' : 'utf8' }, (err, stdout, stderr) =>
    resolve({ ok: !err, stdout, stderr: String(stderr || (err && err.message) || '') }));
});
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 64_000) => new Promise((resolve, reject) => {
  let s = ''; req.setEncoding('utf8'); req.on('data', (c) => { s += c; if (s.length > max) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { reject(new Error('bad json')); } });
});
const cache = new Map(); // key -> { at, d }   threads, calendar checks, attachment lists and bytes
const remember = (k, d) => { cache.set(k, { at: Date.now(), d }); let bytes = 0; for (const [key, v] of [...cache].reverse()) { bytes += Buffer.isBuffer(v.d) ? v.d.length : 0; if (cache.size > 60 || bytes > 80e6) cache.delete(key); } };
const fresh = (k, ms) => { const h = cache.get(k); return h && Date.now() - h.at < ms ? h.d : null; };

async function people() { // every floor's people, so a draft shows its author's name and colour anywhere
  const out = {};
  for (const d of await fs.readdir(HOME).catch(() => [])) {
    if (!d.startsWith('.omniloy-')) continue;
    try { for (const x of JSON.parse(await fs.readFile(path.join(HOME, d, 'team.json'), 'utf8')).personas || []) out[x.herdrName] = { name: x.name, color: x.color, role: x.role }; } catch { /* not a team folder */ }
  }
  return out;
}
async function draftById(id) {
  const r = await run(TEAM_DRAFT, ['json']); let d = {}; try { d = JSON.parse(r.stdout); } catch { /* none */ }
  return (d.drafts || []).find((x) => String(x.id) === String(id)) || null;
}
// The Gmail draft's own HTML body, cleaned for the preview. Agents write drafts with bold headings, lists, rules and
// links; the text in drafts.json is flat, so the preview reads the real body from Gmail. Mail HTML is untrusted: it is
// rebuilt from scratch out of an allowlist (anything not recognised is dropped or shown as text, never passed through),
// and the page then shows it in a sandboxed iframe with no scripts as a second wall. Small on purpose: no parser package.
const KEEP = new Set(['p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'sub', 'sup', 'small', 'big', 'font', 'center',
  'blockquote', 'pre', 'code', 'tt', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'img', 'abbr', 'cite', 'q', 'wbr',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col']);
const VOID = new Set(['br', 'hr', 'img', 'wbr', 'col']);
const RAWTEXT = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'noscript', 'noembed', 'noframes', 'iframe', 'plaintext']); // dropped with what they hold, up to their end tag
const SUBTREE = new Set(['head', 'template', 'svg', 'math', 'object', 'applet', 'select', 'video', 'audio', 'canvas', 'map', 'frameset']); // dropped with every child
const ATTRS = new Set(['title', 'dir', 'lang', 'align', 'valign', 'width', 'height', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing', 'bgcolor', 'color', 'face', 'size', 'start', 'type', 'alt', 'style']);
const CSS = new Set(['color', 'background-color', 'background', 'font', 'font-weight', 'font-style', 'font-size', 'font-family', 'text-decoration', 'text-align', 'text-indent', 'line-height',
  'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'border', 'border-top', 'border-bottom', 'border-left', 'border-right', 'border-color', 'border-collapse', 'list-style-type', 'vertical-align', 'white-space', 'width', 'max-width']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' };
const unentity = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
});
const attrEsc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Text between tags: kept as written (its entities included), but a stray < or > or a bare & cannot start markup.
const textEsc = (s) => s.replace(/&(?!(?:#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function safeUrl(v, img) {
  const u = unentity(v).replace(/[\u0000- \u007f-\u009f]/g, '');
  if (img) return /^data:image\/(png|gif|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(u) ? u : null; // a pasted picture; remote ones (trackers) never load
  return /^(https?:|mailto:|tel:)/i.test(u) ? u : null;
}
function safeStyle(v) {
  return unentity(v).split(';').map((d) => {
    const i = d.indexOf(':'); if (i < 0) return '';
    const k = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim();
    return CSS.has(k) && val && !/url\s*\(|expression|javascript|behavior|-moz-binding|[\\<>@{}]/i.test(val) ? `${k}: ${val}` : '';
  }).filter(Boolean).join('; ');
}
export function cleanMailHtml(src) {
  let s = String(src || '').slice(0, 1_000_000)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, '').replace(/<[!?][^>]*>/g, '');
  const out = [], TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let at = 0, m, skip = null; // skip: { name, depth } while inside an element dropped with its children
  while ((m = TAG.exec(s))) {
    const [all, close, raw, rest] = m, name = raw.toLowerCase();
    if (skip) { if (name === skip.name) skip.depth += close ? -1 : /\/\s*$/.test(rest) ? 0 : 1; if (skip.depth <= 0) skip = null; at = TAG.lastIndex; continue; }
    out.push(textEsc(s.slice(at, m.index))); at = TAG.lastIndex;
    if (!close && RAWTEXT.has(name)) { const end = s.toLowerCase().indexOf(`</${name}`, at); at = end < 0 ? s.length : s.indexOf('>', end) + 1 || s.length; TAG.lastIndex = at; continue; }
    const attrs = {}; for (const a of rest.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) { const k = a[1].toLowerCase(); if (!(k in attrs)) attrs[k] = a[2] ?? a[3] ?? a[4] ?? ''; }
    const quote = /\bgmail_quote/.test(attrs.class || ''); // the earlier mail Gmail quotes under a reply: the thread column already shows it
    if (!close && (SUBTREE.has(name) || quote)) { if (!/\/\s*$/.test(rest) && !VOID.has(name)) skip = { name, depth: 1 }; continue; }
    if (!KEEP.has(name)) continue; // an unknown or unsafe tag (html, body, form, input, link, meta, base...): its text stays, the tag goes
    if (close) { if (!VOID.has(name)) out.push(`</${name}>`); continue; }
    let keep = '';
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') { const st = safeStyle(v); if (st) keep += ` style="${attrEsc(st)}"`; }
      else if (ATTRS.has(k)) keep += ` ${k}="${attrEsc(unentity(v))}"`;
    }
    if (name === 'a') { const u = attrs.href !== undefined && safeUrl(attrs.href); if (u) keep += ` href="${attrEsc(u)}" target="_blank" rel="noopener noreferrer"`; }
    if (name === 'img') { const u = attrs.src !== undefined && safeUrl(attrs.src, true); if (!u) { if (attrs.alt) out.push(textEsc(`[${unentity(attrs.alt)}]`)); continue; } keep += ` src="${attrEsc(u)}"`; }
    out.push(`<${name}${keep}>`);
  }
  if (!skip) out.push(textEsc(s.slice(at)));
  const html = out.join('').trim();
  // "rich": formatting a plain-text edit would lose. The signature's one bold name does not count.
  const rich = /<(ul|ol|hr|h[1-6]|table|blockquote|pre|img|strong|em|i|u|s|strike|font)\b/i.test(html) || (html.match(/<b\b/gi) || []).length > 1;
  return { html, rich };
}

// Which files are safe to show inside the page; everything else is downloaded, never rendered on this origin.
const SHOWN = /^(image\/(png|jpe?g|gif|webp|bmp|heic|heif)|application\/pdf|text\/plain|video\/(mp4|webm|quicktime)|audio\/\w+)$/i;

export async function draftsRoute(req, res, p) {
  if (!p.startsWith('/api/drafts')) return false;
  const url = new URL(req.url, 'http://x'), q = (k) => url.searchParams.get(k) || '';
  try {
    if (p === '/api/drafts') {
      const r = await run(TEAM_DRAFT, ['json']);
      let d = { drafts: [] }; try { d = JSON.parse(r.stdout); } catch { /* no drafts yet */ }
      json(res, 200, { drafts: d.drafts || [], signature: d.signature || null, people: await people() }); return true;
    }
    if (p === '/api/drafts/thread') { // the mail a draft answers, with each message's attachments
      const id = String(Number(q('id')) || ''); if (!id) { json(res, 400, { error: 'id is required' }); return true; }
      const hit = fresh('th' + id, 120000); if (hit) { json(res, 200, hit); return true; }
      const r = await run(TEAM_DRAFT, ['thread', id], { timeout: 60000 });
      if (!r.ok) { json(res, 502, { error: clip(oneLine(r.stderr || r.stdout), 240) }); return true; }
      let d = { messages: [] }; try { d = JSON.parse(r.stdout); } catch { /* nothing readable */ }
      remember('th' + id, d); json(res, 200, d); return true;
    }
    if (p === '/api/drafts/files') { // what the Gmail draft itself carries attached
      const id = String(Number(q('id')) || ''); if (!id) { json(res, 400, { error: 'id is required' }); return true; }
      const hit = !url.searchParams.has('fresh') && fresh('fl' + id, 60000); if (hit) { json(res, 200, hit); return true; }
      const x = await draftById(id);
      if (!x || x.channel !== 'gmail' || !x.draftId) { json(res, 200, { files: [] }); return true; }
      const r = await run(TEAM_GMAIL, ['files', x.draftId], { timeout: 60000 });
      if (!r.ok) { json(res, 502, { error: clip(oneLine(r.stderr || r.stdout), 240) }); return true; }
      let d = { files: [] }; try { d = JSON.parse(r.stdout); } catch { /* nothing readable */ }
      remember('fl' + id, d); json(res, 200, d); return true;
    }
    if (p === '/api/drafts/body') { // the Gmail draft's formatted body, cleaned (cleanMailHtml); empty html means "show the text"
      const id = String(Number(q('id')) || ''); if (!id) { json(res, 400, { error: 'id is required' }); return true; }
      const x = await draftById(id);
      // Only a Gmail draft that matches the list: when the owner's edit has not reached Gmail yet, Gmail still holds the
      // older wording and the text here is what will go out, so the page keeps showing the text.
      if (!x || x.channel !== 'gmail' || !x.draftId || x.synced === false) { json(res, 200, { html: '', rich: false }); return true; }
      const k = `bd${id}:${x.draftId}:${x.updated || ''}`, hit = !url.searchParams.has('fresh') && fresh(k, 60000); if (hit) { json(res, 200, hit); return true; }
      const r = await run(TEAM_GMAIL, ['get', x.draftId], { timeout: 60000 });
      if (!r.ok) { json(res, 502, { error: clip(oneLine(r.stderr || r.stdout), 240) }); return true; }
      let g = {}; try { g = JSON.parse(r.stdout); } catch { /* nothing readable */ }
      const d = g.exists && g.html ? cleanMailHtml(g.html) : { html: '', rich: false };
      remember(k, d); json(res, 200, d); return true;
    }
    if (p === '/api/drafts/file') { // one attachment's bytes: pictures and PDFs open in the page, the rest downloads
      const msg = q('msg'), part = q('part'), name = q('name').replace(/[\r\n"\\]/g, '').slice(0, 200) || 'attachment', mime = q('mime');
      if (!/^[0-9a-zA-Z_-]{6,40}$/.test(msg) || !/^[0-9.]{1,20}$/.test(part)) { json(res, 400, { error: 'bad attachment' }); return true; }
      const k = `f${msg}:${part}`; let bytes = fresh(k, 600000);
      if (!bytes) {
        const r = await run(TEAM_GMAIL, ['file', msg, part], { timeout: 90000, binary: true });
        if (!r.ok) { json(res, 502, { error: clip(oneLine(r.stderr), 240) }); return true; }
        bytes = r.stdout; remember(k, bytes);
      }
      const show = SHOWN.test(mime) && !url.searchParams.has('download');
      res.writeHead(200, {
        'content-type': show ? mime : 'application/octet-stream', 'content-length': bytes.length, 'cache-control': 'private, max-age=600',
        'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
        'content-disposition': `${show ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      });
      res.end(bytes); return true;
    }
    if (p === '/api/drafts/event') { // a calendar draft: what else is in the calendar at that time
      const id = String(Number(q('id')) || ''); if (!id) { json(res, 400, { error: 'id is required' }); return true; }
      const hit = !url.searchParams.has('fresh') && fresh('ev' + id, 60000); if (hit) { json(res, 200, hit); return true; }
      const r = await run(TEAM_DRAFT, ['event', id], { timeout: 60000 });
      if (!r.ok) { json(res, 502, { error: clip(oneLine(r.stderr || r.stdout), 240) }); return true; }
      let d = { conflicts: [] }; try { d = JSON.parse(r.stdout); } catch { /* nothing readable */ }
      remember('ev' + id, d); json(res, 200, d); return true;
    }
    if (req.method === 'POST' && ['/api/drafts/edit', '/api/drafts/ask', '/api/drafts/status', '/api/drafts/send'].includes(p)) {
      if (!String(req.headers['content-type'] || '').includes('application/json')) { json(res, 415, { error: 'json only' }); return true; }
      const body = await readBody(req);
      const id = String(Number(body.id) || ''); if (!id) { json(res, 400, { error: 'id is required' }); return true; }
      let args;
      if (p.endsWith('/edit') && body.event && typeof body.event === 'object') { // a calendar draft: the fields of the event
        const e = {}; for (const k of ['title', 'start', 'end', 'location', 'description', 'response']) if (typeof body.event[k] === 'string') e[k] = body.event[k].slice(0, k === 'description' ? 8000 : 300);
        for (const k of ['guests', 'optional']) if (typeof body.event[k] === 'string') e[k] = body.event[k].slice(0, 4000);
        if (typeof body.event.meet === 'boolean') e.meet = body.event.meet;
        const tmp = path.join(os.tmpdir(), `biz-event-${id}-${Date.now()}.json`);
        await fs.writeFile(tmp, JSON.stringify(e)); cache.delete('ev' + id);
        args = ['edit', id, '--event-file', tmp];
      } else if (p.endsWith('/edit')) {
        const text = String(body.body || '').trim();
        if (!text || text.length > 20_000) { json(res, 400, { error: text ? `the message is too long: ${text.length.toLocaleString('en')} characters, and 20,000 is the most` : 'the message is empty' }); return true; }
        const tmp = path.join(os.tmpdir(), `biz-draft-${id}-${Date.now()}.txt`);
        await fs.writeFile(tmp, text);
        args = ['edit', id, '--body-file', tmp, ...(typeof body.subject === 'string' ? ['--subject', body.subject.slice(0, 300)] : [])];
      } else if (p.endsWith('/ask')) {
        const text = String(body.text || '').trim();
        if (!text || text.length > 20_000) { json(res, 400, { error: text ? `the question is too long: ${text.length.toLocaleString('en')} characters, and 20,000 is the most` : 'the question is empty' }); return true; }
        args = ['ask', id, text];
      } else if (p.endsWith('/send')) {
        args = ['send', id, '--by-owner']; // __OWNER__'s click in the popup; the Gmail draft goes out as it reads there, a Slack draft is handed to an agent to post
      } else {
        if (!['sent', 'discarded'].includes(body.status)) { json(res, 400, { error: 'status must be sent or discarded' }); return true; }
        args = [body.status === 'sent' ? 'sent' : 'discard', id, '--by-owner'];
      }
      const r = await run(TEAM_DRAFT, args, { timeout: 90000 });
      cache.delete('fl' + id);
      let made = null, handed = null;
      if (r.ok && p.endsWith('/send')) try {
        const o = JSON.parse(r.stdout);
        if (o.handed) handed = { by: String(o.handed), at: String(o.at || '') }; // a Slack draft: not out yet, an agent was asked to post it
        else made = { eventLink: String(o.eventLink || ''), meetLink: String(o.meetLink || '') };
      } catch { /* a Gmail send prints no links */ }
      json(res, r.ok ? 200 : 502, r.ok ? { ok: true, ...(made ? { made } : {}), ...(handed ? { handed } : {}) } : { error: clip(oneLine(r.stderr || r.stdout), 240) }); return true;
    }
    json(res, 404, { error: 'not found' }); return true;
  } catch (e) { json(res, 500, { error: e.message }); return true; }
}
