'use strict';
// CollabCanvas Erweitert: ein gemeinsamer Canvas, nur im RAM, nur Node-Built-ins.
// SSE (GET /api/events) verteilt Ereignisse, POST /api/join und POST /api/act nehmen Aktionen an.
// Rollen werden hier serverseitig geprueft; der Client wird nie als vertrauenswuerdig behandelt.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const L = Object.freeze({
  nameMax: 24, maxPeople: 40, maxStreams: 80, maxItems: 3000, maxPts: 400, maxBody: 32768,
  maxComments: 300, maxReplies: 50, maxChat: 200, textMax: 300, chatMax: 300,
  rate: 150, windowMs: 10000, graceMs: 30000, heartbeatMs: 15000, undoMax: 50, coord: 20000, maxBuffered: 1 << 20,
});
const ROLES = Object.freeze(['designer', 'kunde', 'po']);
const COLORS = Object.freeze(['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea']);
const WIDTHS = Object.freeze([2, 5, 10]);
const PUBLIC = path.join(__dirname, 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const HEAD = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = (m) => new HttpError(400, m);
const forbid = (m) => new HttpError(403, m);

function cleanText(v, max, multiline) {
  if (typeof v !== 'string') return null;
  let t = v.replace(multiline ? /[^\P{C}\n]/gu : /\p{C}/gu, '');
  t = multiline ? t.replace(/[ \t]+/g, ' ').trim() : t.replace(/\s+/gu, ' ').trim();
  const a = Array.from(t);
  if (!a.length) return null;
  return a.slice(0, max).join('');
}
function num(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > L.coord) throw bad('Ungueltige Zahl.');
  return Math.round(v * 10) / 10;
}

function createApp() {
  const files = new Map();
  for (const [r, [f, type]] of Object.entries(STATIC)) files.set(r, { body: fs.readFileSync(path.join(PUBLIC, f)), type });
  const people = new Map(); // sid -> {id,name,role,color,res,timer,undo[],hits[]}
  const items = new Map(); // id -> item
  const comments = new Map();
  const chat = [];
  let seq = 0;
  let presenting = false;
  const nid = (p) => p + (++seq).toString(36);

  const pub = (p) => ({ id: p.id, name: p.name, role: p.role, color: p.color, online: !!p.res });
  const send = (res, o) => { if (res.writableLength > L.maxBuffered) { res.destroy(); return; } res.write('data: ' + JSON.stringify(o) + '\n\n'); };
  const broadcast = (o, exceptSid) => { for (const [sid, p] of people) if (p.res && sid !== exceptSid) send(p.res, o); };
  const peopleList = () => [...people.values()].map(pub);
  const snapshot = (p) => ({
    e: 'snap', you: pub(p), people: peopleList(), items: [...items.values()], comments: [...comments.values()], chat, presenting,
  });

  function join(body) {
    const role = body.role;
    if (!ROLES.includes(role)) throw bad('Ungueltige Rolle.');
    if (typeof body.sid === 'string' && people.has(body.sid)) { // Wiedereintritt nach Neuladen
      const p = people.get(body.sid);
      return { sid: body.sid, you: pub(p) };
    }
    const name = cleanText(body.name, L.nameMax, false);
    if (!name) throw bad('Nickname fehlt (1-24 Zeichen).');
    if (people.size >= L.maxPeople) throw new HttpError(503, 'Zu viele Teilnehmende.');
    const sid = crypto.randomBytes(16).toString('hex');
    const p = { id: nid('u'), name, role, color: COLORS[people.size % COLORS.length], res: null, timer: null, undo: [], hits: [] };
    people.set(sid, p);
    broadcast({ e: 'who', people: peopleList() });
    return { sid, you: pub(p) };
  }

  function events(req, res, sid) {
    const p = people.get(sid);
    if (!p) { res.writeHead(401, HEAD); res.end('Unbekannte Sitzung'); return; }
    if ([...people.values()].filter((x) => x.res).length >= L.maxStreams) { res.writeHead(503, HEAD); res.end(); return; }
    if (p.res) p.res.destroy();
    clearTimeout(p.timer);
    res.writeHead(200, { ...HEAD, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    p.res = res;
    send(res, snapshot(p));
    broadcast({ e: 'who', people: peopleList() }, sid);
    req.on('close', () => {
      if (p.res !== res) return;
      p.res = null;
      broadcast({ e: 'who', people: peopleList() });
      p.timer = setTimeout(() => { people.delete(sid); broadcast({ e: 'who', people: peopleList() }); }, L.graceMs);
    });
  }

  // ---- Elemente pruefen ----
  function cleanItem(raw, p) {
    if (!raw || typeof raw !== 'object') throw bad('Element fehlt.');
    const kind = raw.kind, type = raw.type;
    const okTypes = kind === 'wire' ? ['pen', 'rect', 'text'] : kind === 'fb' ? ['arrow', 'mark'] : null;
    if (!okTypes || !okTypes.includes(type)) throw bad('Ungueltiger Typ.');
    if (kind === 'wire' && p.role !== 'designer') throw forbid('Nur Designer duerfen den Wireframe bearbeiten.');
    const color = COLORS.includes(raw.color) ? raw.color : COLORS[0];
    const width = WIDTHS.includes(raw.width) ? raw.width : 2;
    const it = { id: nid('i'), kind, type, owner: p.id, ownerName: p.name, color, width, x: num(raw.x), y: num(raw.y) };
    if (type === 'pen') {
      if (!Array.isArray(raw.points) || raw.points.length < 1 || raw.points.length > L.maxPts) throw bad('Strich ungueltig.');
      it.points = raw.points.map((q) => { if (!Array.isArray(q) || q.length !== 2) throw bad('Punkt ungueltig.'); return [num(q[0]), num(q[1])]; });
    } else if (type === 'rect' || type === 'mark') { it.w = num(raw.w); it.h = num(raw.h); }
    else if (type === 'arrow') { it.x2 = num(raw.x2); it.y2 = num(raw.y2); }
    else if (type === 'text') {
      const t = cleanText(raw.text, L.textMax, true);
      if (!t) throw bad('Text fehlt.');
      it.text = t;
    }
    return it;
  }
  const FIELDS = { pen: ['x', 'y'], rect: ['x', 'y', 'w', 'h'], mark: ['x', 'y', 'w', 'h'], arrow: ['x', 'y', 'x2', 'y2'], text: ['x', 'y', 'text'] };
  const pushUndo = (p, u) => { p.undo.push(u); if (p.undo.length > L.undoMax) p.undo.shift(); };
  const mayEdit = (it, p) => {
    if (!it) throw new HttpError(404, 'Element nicht gefunden.');
    if (it.owner !== p.id) throw forbid('Nur eigene Elemente.');
    if (it.kind === 'wire' && p.role !== 'designer') throw forbid('Nur Designer.');
  };

  function act(sid, b) {
    const p = people.get(sid);
    if (!p) throw new HttpError(401, 'Sitzung unbekannt, bitte neu beitreten.');
    const now = Date.now();
    p.hits = p.hits.filter((t) => now - t < L.windowMs);
    if (b.t !== 'cur' && p.hits.length >= L.rate) throw new HttpError(429, 'Zu viele Aktionen, kurz warten.');
    if (b.t !== 'cur') p.hits.push(now);
    switch (b.t) {
      case 'cur': {
        broadcast({ e: 'cur', id: p.id, name: p.name, color: p.color, x: num(b.x), y: num(b.y) }, sid);
        return {};
      }
      case 'add': {
        if (items.size >= L.maxItems) throw new HttpError(409, 'Zeichenflaeche voll.');
        const it = cleanItem(b.item, p);
        items.set(it.id, it); pushUndo(p, { k: 'add', id: it.id });
        broadcast({ e: 'add', item: it });
        return { id: it.id };
      }
      case 'upd': {
        const it = items.get(b.id); mayEdit(it, p);
        const patch = {}, before = {};
        const patchIn = b.patch && typeof b.patch === 'object' ? b.patch : {};
        for (const f of FIELDS[it.type]) {
          if (!(f in patchIn)) continue;
          if (f === 'text') { const t = cleanText(patchIn.text, L.textMax, true); if (!t) throw bad('Text fehlt.'); patch.text = t; }
          else patch[f] = num(patchIn[f]);
          before[f] = it[f];
        }
        if (!Object.keys(patch).length) throw bad('Keine Aenderung.');
        Object.assign(it, patch); pushUndo(p, { k: 'upd', id: it.id, before });
        broadcast({ e: 'upd', id: it.id, patch });
        return {};
      }
      case 'del': {
        const it = items.get(b.id); mayEdit(it, p);
        items.delete(it.id); pushUndo(p, { k: 'del', item: it });
        broadcast({ e: 'del', id: it.id });
        return {};
      }
      case 'undo': {
        const u = p.undo.pop();
        if (!u) return { empty: true };
        if (u.k === 'add') { if (items.delete(u.id)) broadcast({ e: 'del', id: u.id }); }
        else if (u.k === 'upd') { const it = items.get(u.id); if (it) { Object.assign(it, u.before); broadcast({ e: 'upd', id: u.id, patch: u.before }); } }
        else if (u.k === 'del') { items.set(u.item.id, u.item); broadcast({ e: 'add', item: u.item }); }
        return {};
      }
      case 'cmt': {
        if (comments.size >= L.maxComments) throw new HttpError(409, 'Zu viele Kommentare.');
        const text = cleanText(b.text, L.textMax, true); if (!text) throw bad('Kommentar fehlt.');
        const c = { id: nid('c'), authorName: p.name, authorRole: p.role, x: num(b.x), y: num(b.y), text, replies: [] };
        comments.set(c.id, c); broadcast({ e: 'cmt', comment: c });
        return { id: c.id };
      }
      case 'reply': {
        const c = comments.get(b.id); if (!c) throw new HttpError(404, 'Kommentar nicht gefunden.');
        if (c.replies.length >= L.maxReplies) throw new HttpError(409, 'Zu viele Antworten.');
        const text = cleanText(b.text, L.textMax, true); if (!text) throw bad('Antwort fehlt.');
        const r = { id: nid('r'), authorName: p.name, authorRole: p.role, text };
        c.replies.push(r); broadcast({ e: 'reply', id: c.id, reply: r });
        return {};
      }
      case 'chat': {
        const text = cleanText(b.text, L.chatMax, false); if (!text) throw bad('Nachricht fehlt.');
        const m = { id: nid('m'), name: p.name, role: p.role, text };
        chat.push(m); if (chat.length > L.maxChat) chat.shift();
        broadcast({ e: 'chat', msg: m });
        return {};
      }
      case 'present': {
        if (p.role !== 'designer') throw forbid('Nur Designer steuern die Praesentation.');
        presenting = b.on === true; broadcast({ e: 'present', on: presenting });
        return {};
      }
      default: throw bad('Unbekannte Aktion.');
    }
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let n = 0; const chunks = [];
      req.on('data', (c) => { n += c.length; if (n > L.maxBody) { reject(new HttpError(413, 'Anfrage zu gross.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { const o = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!o || typeof o !== 'object') throw 0; resolve(o); } catch { reject(bad('Ungueltiges JSON.')); } });
      req.on('error', reject);
    });
  }
  const json = (res, status, o) => { res.writeHead(status, { ...HEAD, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && files.has(url.pathname)) { const f = files.get(url.pathname); res.writeHead(200, { ...HEAD, 'Content-Type': f.type }); res.end(f.body); return; }
      if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true, people: people.size, items: items.size, comments: comments.size });
      if (req.method === 'GET' && url.pathname === '/api/events') return events(req, res, url.searchParams.get('sid') || '');
      if (req.method === 'POST' && url.pathname === '/api/join') return json(res, 200, join(await readJson(req)));
      if (req.method === 'POST' && url.pathname === '/api/act') {
        const b = await readJson(req);
        return json(res, 200, act(typeof b.sid === 'string' ? b.sid : '', b));
      }
      throw new HttpError(404, 'Nicht gefunden.');
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      json(res, e instanceof HttpError ? e.status : 500, { error: e instanceof HttpError ? e.message : 'Serverfehler.' });
    }
  });
  const hb = setInterval(() => { for (const p of people.values()) if (p.res) p.res.write(': hb\n\n'); }, L.heartbeatMs);
  hb.unref();
  const stop = () => { clearInterval(hb); for (const p of people.values()) { clearTimeout(p.timer); if (p.res) p.res.destroy(); } server.close(); };
  return { server, stop, state: { people, items, comments, chat } };
}

module.exports = { createApp, cleanText, L };
if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('PORT ungueltig.'); process.exit(2); }
  const app = createApp();
  app.server.listen(port, host, () => console.log(`CollabCanvas Erweitert laeuft auf http://${host}:${port} (Beenden mit Ctrl-C)`));
  const quit = () => { app.stop(); process.exit(0); };
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
}
