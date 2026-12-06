'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server.js');

let app, base;
test.before(async () => { app = createApp(); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + app.server.address().port; });
test.after(() => app.stop());

const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
const join = async (name, role) => (await post('/api/join', { name, role })).body;
const act = (sid, b) => post('/api/act', { sid, ...b });
async function listen(sid) {
  const ctl = new AbortController(); const r = await fetch(base + '/api/events?sid=' + sid, { signal: ctl.signal });
  const msgs = []; const waiters = [];
  (async () => { const dec = new TextDecoder(); let buf = ''; try { for await (const ch of r.body) { buf += dec.decode(ch); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const f = buf.slice(0, i); buf = buf.slice(i + 2); if (f.startsWith('data: ')) { msgs.push(JSON.parse(f.slice(6))); waiters.splice(0).forEach((w) => w()); } } } } catch {} })();
  const next = async (e) => { for (let n = 0; n < 50; n++) { const m = msgs.find((x) => x.e === e && !x.seen); if (m) { m.seen = true; return m; } await new Promise((res) => { waiters.push(res); setTimeout(res, 100); }); } throw new Error('Timeout ' + e); };
  return { next, close: () => ctl.abort() };
}
const rect = { kind: 'wire', type: 'rect', x: 10, y: 10, w: 50, h: 40, color: '#1f2937', width: 2 };

test('Rollen serverseitig: Kunde darf keinen Wireframe aendern, aber Feedback/Kommentar/Chat', async () => {
  const k = await join('Kora', 'kunde');
  assert.equal((await act(k.sid, { t: 'add', item: rect })).status, 403);
  assert.equal((await act(k.sid, { t: 'add', item: { kind: 'fb', type: 'arrow', x: 0, y: 0, x2: 30, y2: 30 } })).status, 200);
  assert.equal((await act(k.sid, { t: 'cmt', x: 5, y: 5, text: 'Hallo' })).status, 200);
  assert.equal((await act(k.sid, { t: 'chat', text: 'Hi' })).status, 200);
  assert.equal((await act(k.sid, { t: 'present', on: true })).status, 403);
  assert.equal((await post('/api/join', { name: 'X', role: 'admin' })).status, 400);
});

test('Echtzeit, spaeter Einstieg, Layer-Besitz, Undo', async () => {
  const d1 = await join('Dana', 'designer'), d2 = await join('Eli', 'designer');
  const l2 = await listen(d2.sid); await l2.next('snap');
  const r = await act(d1.sid, { t: 'add', item: rect });
  assert.equal(r.status, 200);
  const ev = await l2.next('add'); assert.equal(ev.item.ownerName, 'Dana');
  assert.equal((await act(d2.sid, { t: 'upd', id: r.body.id, patch: { x: 99 } })).status, 403, 'fremdes Element');
  assert.equal((await act(d2.sid, { t: 'del', id: r.body.id })).status, 403);
  assert.equal((await act(d1.sid, { t: 'upd', id: r.body.id, patch: { x: 99, y: 5 } })).status, 200);
  assert.equal((await l2.next('upd')).patch.x, 99);
  const late = await join('Spaet', 'po'); const ll = await listen(late.sid); const snap = await ll.next('snap');
  assert.ok(snap.items.some((i) => i.id === r.body.id && i.x === 99), 'Snapshot hat aktuellen Stand');
  await act(d1.sid, { t: 'undo' }); assert.equal((await l2.next('upd')).patch.x, 10);
  await act(d1.sid, { t: 'undo' }); assert.equal((await l2.next('del')).id, r.body.id);
  assert.equal((await act(d2.sid, { t: 'undo' })).body.empty, true, 'Undo nur eigene Aenderungen');
  l2.close(); ll.close();
});

test('Kommentar-Antworten, Chat als Text, Eingabepruefung', async () => {
  const p = await join('Paul', 'po'), d = await join('Dora', 'designer');
  const c = (await act(p.sid, { t: 'cmt', x: 1, y: 2, text: '<img src=x onerror=alert(1)>' })).body.id;
  assert.equal((await act(d.sid, { t: 'reply', id: c, text: 'ok' })).status, 200);
  const late = await listen((await join('L', 'kunde')).sid); const s = await late.next('snap');
  const cm = s.comments.find((x) => x.id === c); assert.equal(cm.replies.length, 1); assert.equal(cm.text, '<img src=x onerror=alert(1)>');
  assert.equal((await act(d.sid, { t: 'add', item: { ...rect, x: 'a' } })).status, 400);
  assert.equal((await act(d.sid, { t: 'add', item: { ...rect, x: 1e9 } })).status, 400);
  assert.equal((await act('nope', { t: 'chat', text: 'x' })).status, 401);
  assert.equal((await post('/api/join', { name: '   ', role: 'kunde' })).status, 400);
  late.close();
});

test('Praesentation nur durch Designer und Live-Cursor', async () => {
  const d = await join('Pia', 'designer'), k = await join('Kai', 'kunde');
  const lk = await listen(k.sid); await lk.next('snap');
  assert.equal((await act(d.sid, { t: 'present', on: true })).status, 200);
  assert.equal((await lk.next('present')).on, true);
  await act(d.sid, { t: 'cur', x: 3, y: 4 }); const cur = await lk.next('cur'); assert.equal(cur.name, 'Pia');
  lk.close();
});
