'use strict';
// CollabCanvas Schul-Demo: genau eine gemeinsame Zeichenflaeche im Server-RAM.
// Nur Node-Built-ins. Server-Sent Events (SSE) verteilen Snapshot und neue Striche, HTTP POST nimmt Striche an.
// Keine Datenbank, keine Dateien, keine Konten: beim Beenden des Prozesses ist alles weg.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LIMITS = Object.freeze({
  canvasWidth: 1600,
  canvasHeight: 1000,
  nameMaxChars: 24,
  maxParticipants: 40,
  maxEventStreams: 60,
  maxPointsPerStroke: 500,
  maxTotalPoints: 200000,
  maxStrokes: 5000,
  maxBodyBytes: 16384,
  strokesPerWindow: 30,
  windowMs: 10000,
  sessionGraceMs: 30000,
  heartbeatMs: 15000,
  maxBufferedBytes: 1048576,
  widths: Object.freeze([2, 5, 10]),
  colors: Object.freeze(['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea']),
});

const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC_FILES = Object.freeze({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
});
const BASE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function loadStatic() {
  const files = new Map();
  for (const [route, [file, type]] of Object.entries(STATIC_FILES)) {
    files.set(route, { body: fs.readFileSync(path.join(PUBLIC_DIR, file)), type });
  }
  return files;
}

// Spitzname: Text ohne Steuerzeichen, Leerraum zusammengefasst, 1 bis nameMaxChars Zeichen.
function cleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\p{C}]/gu, '').replace(/\s+/gu, ' ').trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= LIMITS.nameMaxChars ? name : null;
}

// Strich: bekannte Farbe und Breite, gerade Anzahl endlicher Koordinaten innerhalb der Flaeche, 2 bis maxPointsPerStroke Punkte.
function cleanStroke(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { color, width, points } = body;
  if (!LIMITS.colors.includes(color) || !LIMITS.widths.includes(width)) return null;
  if (!Array.isArray(points) || points.length % 2 !== 0) return null;
  if (points.length < 4 || points.length > LIMITS.maxPointsPerStroke * 2) return null;
  const clean = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const v = points[i];
    const max = i % 2 === 0 ? LIMITS.canvasWidth : LIMITS.canvasHeight;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return null;
    clean[i] = Math.round(v * 10) / 10;
  }
  return { color, width, points: clean };
}

function createApp() {
  const files = loadStatic();
  const sessions = new Map();
  const streams = new Set();
  const strokes = [];
  let totalPoints = 0;
  let nextStrokeId = 1;

  const participants = () => Array.from(sessions.values())
    .filter((s) => s.streams.size > 0)
    .map((s) => ({ id: s.id, name: s.name }));

  function writeEvent(res, event, data) {
    if (res.writableLength > LIMITS.maxBufferedBytes) { res.destroy(); return; }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  function broadcast(event, data) { for (const res of streams) writeEvent(res, event, data); }

  function expireLater(session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      if (session.streams.size === 0) { sessions.delete(session.token); broadcast('presence', { participants: participants() }); }
    }, LIMITS.sessionGraceMs);
    session.timer.unref();
  }

  function send(res, status, body, extra = {}) {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, ...extra });
    res.end(data);
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) { reject(new HttpError(415, 'Erwartet wird JSON.')); return; }
      const declared = Number(req.headers['content-length'] || 0);
      if (declared > LIMITS.maxBodyBytes) { reject(new HttpError(413, 'Anfrage zu gross.')); return; }
      const chunks = []; let size = 0; let done = false;
      req.on('data', (chunk) => {
        if (done) return;
        size += chunk.length;
        if (size > LIMITS.maxBodyBytes) { done = true; reject(new HttpError(413, 'Anfrage zu gross.')); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (done) return; done = true;
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Ungueltiges JSON.')); }
      });
      req.on('error', () => { if (!done) { done = true; reject(new HttpError(400, 'Anfrage abgebrochen.')); } });
    });
  }

  async function join(req, res) {
    const body = await readJson(req);
    const name = cleanName(body && body.name);
    if (!name) throw new HttpError(400, `Bitte einen Spitznamen mit 1 bis ${LIMITS.nameMaxChars} Zeichen eingeben.`);
    if (sessions.size >= LIMITS.maxParticipants) throw new HttpError(503, 'Die Demo ist voll. Bitte spaeter erneut versuchen.');
    const session = { id: crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(24).toString('hex'), name, streams: new Set(), recent: [], timer: null };
    sessions.set(session.token, session);
    expireLater(session);
    send(res, 201, {
      token: session.token, id: session.id, name,
      limits: { canvasWidth: LIMITS.canvasWidth, canvasHeight: LIMITS.canvasHeight, maxPointsPerStroke: LIMITS.maxPointsPerStroke, colors: LIMITS.colors, widths: LIMITS.widths, nameMaxChars: LIMITS.nameMaxChars },
    });
  }

  function events(req, res, url) {
    const session = sessions.get(url.searchParams.get('token') || '');
    if (!session) throw new HttpError(401, 'Sitzung unbekannt oder abgelaufen. Bitte neu beitreten.');
    if (streams.size >= LIMITS.maxEventStreams) throw new HttpError(503, 'Zu viele Verbindungen.');
    res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const wasOnline = session.streams.size > 0;
    session.streams.add(res); streams.add(res); clearTimeout(session.timer);
    writeEvent(res, 'snapshot', { self: { id: session.id, name: session.name }, strokes, participants: participants() });
    if (!wasOnline) broadcast('presence', { participants: participants() });
    req.on('close', () => {
      session.streams.delete(res); streams.delete(res);
      if (session.streams.size === 0 && sessions.get(session.token) === session) { expireLater(session); broadcast('presence', { participants: participants() }); }
    });
  }

  async function addStroke(req, res) {
    const session = sessions.get(String(req.headers['x-session-token'] || ''));
    if (!session) throw new HttpError(401, 'Sitzung unbekannt oder abgelaufen. Bitte neu beitreten.');
    const now = Date.now();
    session.recent = session.recent.filter((t) => now - t < LIMITS.windowMs);
    if (session.recent.length >= LIMITS.strokesPerWindow) throw new HttpError(429, 'Zu viele Striche in kurzer Zeit. Bitte kurz warten.');
    const stroke = cleanStroke(await readJson(req));
    if (!stroke) throw new HttpError(400, 'Ungueltiger Strich (Farbe, Breite oder Punkte).');
    const count = stroke.points.length / 2;
    if (strokes.length >= LIMITS.maxStrokes || totalPoints + count > LIMITS.maxTotalPoints) throw new HttpError(409, 'Die Zeichenflaeche ist voll (Demo-Grenze). Ein Server-Neustart leert sie.');
    session.recent.push(now);
    const saved = { id: nextStrokeId++, authorId: session.id, author: session.name, ...stroke };
    strokes.push(saved); totalPoints += count;
    broadcast('stroke', saved);
    send(res, 201, { id: saved.id });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const file = files.get(url.pathname);
    if (file) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Methode nicht erlaubt.');
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': file.type, 'Content-Length': file.body.length });
      res.end(req.method === 'HEAD' ? undefined : file.body);
      return;
    }
    const route = `${req.method} ${url.pathname}`;
    if (route === 'POST /api/join') return join(req, res);
    if (route === 'GET /api/events') return events(req, res, url);
    if (route === 'POST /api/stroke') return addStroke(req, res);
    if (route === 'GET /healthz') return send(res, 200, { ok: true, participants: participants().length, strokes: strokes.length });
    throw new HttpError(404, 'Nicht gefunden.');
  }

  const server = http.createServer((req, res) => {
    Promise.resolve().then(() => handle(req, res)).catch((err) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (res.headersSent) { res.destroy(); return; }
      send(res, status, { error: err instanceof HttpError ? err.message : 'Interner Fehler.' }, status === 413 ? { Connection: 'close' } : {});
    });
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  server.maxHeadersCount = 50;

  const heartbeat = setInterval(() => { for (const res of streams) res.write(': ping\n\n'); }, LIMITS.heartbeatMs);
  heartbeat.unref();

  function close() {
    clearInterval(heartbeat);
    for (const s of sessions.values()) clearTimeout(s.timer);
    for (const res of streams) res.end();
    return new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  }

  return { server, close, state: { sessions, strokes } };
}

module.exports = { createApp, cleanName, cleanStroke, LIMITS };

if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('PORT muss eine Zahl von 1 bis 65535 sein.'); process.exit(2); }
  const app = createApp();
  app.server.on('error', (err) => { console.error(`Server konnte nicht starten: ${err.code || err.message}`); process.exit(1); });
  app.server.listen(port, host, () => {
    console.log(`CollabCanvas Demo laeuft auf http://${host}:${port} (Beenden mit Ctrl-C)`);
    if (host === '0.0.0.0') console.log('Im Browser die IP-Adresse dieser Maschine mit dem Port oeffnen.');
  });
  const stop = () => { console.log('Beende Server ...'); app.close().then(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
