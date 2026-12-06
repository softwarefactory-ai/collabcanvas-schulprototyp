'use strict';
(() => {
const $ = (id) => document.getElementById(id);
const COLORS = ['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea'];
const WIDTHS = [2, 5, 10];
const ROLE_LABEL = { designer: 'Designer', kunde: 'Kunde', po: 'Product Owner' };
const S = { sid: null, you: null, people: [], items: new Map(), comments: new Map(), chat: [], presenting: false };
const V = { tool: 'select', color: COLORS[0], width: 2, hidden: new Set(), x: 40, y: 40, z: 1, mode: 'alle', single: '',
  showFb: true, sel: null, selCmt: null, expanded: new Set(), cursors: new Map(), draft: null, pending: null };
const cv = $('cv'), ctx = cv.getContext('2d');
let es = null, dirty = false;

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e[k] = v; }
  for (const k of kids) e.append(k);
  return e;
}
let toastT;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3500); }
const isDesigner = () => S.you && S.you.role === 'designer';
const redraw = () => { if (!dirty) { dirty = true; requestAnimationFrame(() => { dirty = false; draw(); }); } };

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Fehler ' + r.status);
  return d;
}
async function act(body, quiet) {
  try { return await api('/api/act', { sid: S.sid, ...body }); } catch (e) { if (!quiet) toast(e.message); return null; }
}

// ---------- Beitritt ----------
$('joinForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('joinErr').textContent = '';
  try {
    const d = await api('/api/join', { name: $('nick').value, role: $('role').value, sid: sessionStorage.getItem('cc-sid') || undefined });
    sessionStorage.setItem('cc-sid', d.sid); S.sid = d.sid; S.you = d.you;
    $('join').hidden = true; $('app').hidden = false;
    buildToolbar(); resize(); connect();
  } catch (e) { $('joinErr').textContent = e.message; }
});

function connect() {
  es = new EventSource('/api/events?sid=' + encodeURIComponent(S.sid));
  es.onopen = () => setConn(true);
  es.onerror = () => {
    setConn(false);
    if (es.readyState === EventSource.CLOSED) { sessionStorage.removeItem('cc-sid'); $('conn').textContent = 'Sitzung beendet – Seite neu laden'; }
  };
  es.onmessage = (m) => { try { handle(JSON.parse(m.data)); } catch (e) { console.error(e); } };
}
function setConn(ok) { const c = $('conn'); c.textContent = ok ? 'Verbunden' : 'Getrennt, verbinde neu …'; c.classList.toggle('ok', ok); }

function handle(m) {
  switch (m.e) {
    case 'snap':
      S.you = m.you; S.people = m.people; S.chat = m.chat; S.presenting = m.presenting;
      S.items = new Map(m.items.map((i) => [i.id, i])); S.comments = new Map(m.comments.map((c) => [c.id, c]));
      buildToolbar(); renderAll(); break;
    case 'who': S.people = m.people; for (const id of [...V.cursors.keys()]) if (!m.people.some((p) => p.id === id && p.online)) V.cursors.delete(id); renderPeople(); renderLayers(); redraw(); break;
    case 'add': S.items.set(m.item.id, m.item); renderLayers(); redraw(); break;
    case 'upd': { const it = S.items.get(m.id); if (it) Object.assign(it, m.patch); redraw(); break; }
    case 'del': S.items.delete(m.id); if (V.sel === m.id) V.sel = null; renderLayers(); redraw(); break;
    case 'cmt': S.comments.set(m.comment.id, m.comment); renderComments(); redraw(); break;
    case 'reply': { const c = S.comments.get(m.id); if (c) c.replies.push(m.reply); renderComments(); break; }
    case 'chat': S.chat.push(m.msg); renderChat(); break;
    case 'present': S.presenting = m.on; renderPresent(); renderAll(); break;
    case 'cur': V.cursors.set(m.id, { name: m.name, color: m.color, x: m.x, y: m.y, t: Date.now() }); redraw(); break;
  }
}

// ---------- Werkzeugleiste ----------
function buildToolbar() {
  const tools = [['select', '➤ Wählen'], ['hand', '✋ Hand']];
  if (isDesigner()) tools.push(['pen', '✎ Stift'], ['rect', '▭ Rechteck'], ['text', 'T Text']);
  tools.push(['arrow', '↗ Pfeil FB'], ['mark', '◯ Markier. FB'], ['comment', '💬 Komm.']);
  if (!tools.some((t) => t[0] === V.tool)) V.tool = 'select';
  const box = $('tools'); box.textContent = '';
  for (const [k, label] of tools) box.append(el('button', { textContent: label, title: label, class: V.tool === k ? 'on' : '', onclick: () => { V.tool = k; buildToolbar(); } }));
  const sg = $('styleGrp'); sg.textContent = '';
  COLORS.forEach((c) => sg.append(el('button', { class: 'sw' + (V.color === c ? ' on' : ''), title: c, style: 'background:' + c, onclick: () => { V.color = c; buildToolbar(); } })));
  WIDTHS.forEach((w) => sg.append(el('button', { textContent: String(w), class: V.width === w ? 'on' : '', onclick: () => { V.width = w; buildToolbar(); } })));
  $('me').textContent = S.you.name + ' (' + ROLE_LABEL[S.you.role] + ')';
  $('present').hidden = !isDesigner(); $('layersBox').hidden = !isDesigner();
  renderPresent();
}
function renderPresent() {
  const b = $('present'); b.textContent = S.presenting ? 'Präsentation beenden' : 'Präsentation starten'; b.classList.toggle('on', S.presenting);
  $('viewMode').disabled = S.presenting; $('single').disabled = S.presenting;
  if (S.presenting) toast('Präsentationsmodus: nur Wireframe, alle Layer');
}
$('present').onclick = () => act({ t: 'present', on: !S.presenting });
$('viewMode').onchange = (e) => { V.mode = e.target.value; $('single').hidden = V.mode !== 'einzeln'; renderLayers(); redraw(); };
$('single').onchange = (e) => { V.single = e.target.value; redraw(); };
$('showFb').onchange = (e) => { V.showFb = e.target.checked; redraw(); };
$('undo').onclick = () => act({ t: 'undo' }).then((d) => { if (d && d.empty) toast('Nichts zum Rückgängigmachen'); });
$('del').onclick = deleteSel;
function deleteSel() { if (V.sel) { act({ t: 'del', id: V.sel }); V.sel = null; redraw(); } }
$('zin').onclick = () => zoomAt(1.25, cv.clientWidth / 2, cv.clientHeight / 2);
$('zout').onclick = () => zoomAt(0.8, cv.clientWidth / 2, cv.clientHeight / 2);
$('zfit').onclick = () => { V.z = 1; V.x = 40; V.y = 40; redraw(); updateZoom(); };
function zoomAt(f, sx, sy) {
  const nz = Math.min(5, Math.max(0.1, V.z * f)), r = nz / V.z;
  V.x = sx - (sx - V.x) * r; V.y = sy - (sy - V.y) * r; V.z = nz; updateZoom(); redraw();
}
const updateZoom = () => { $('zlabel').textContent = Math.round(V.z * 100) + '%'; };
cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - r.left, e.clientY - r.top); }, { passive: false });

// ---------- Sichtbarkeit ----------
const effMode = () => (S.presenting ? 'alle' : V.mode);
function wireVisible(it) {
  if (it.kind !== 'wire') return false;
  if (S.presenting) return true;
  if (V.hidden.has(it.owner)) return false;
  return V.mode !== 'einzeln' || it.owner === V.single;
}
const fbVisible = (it) => it.kind === 'fb' && !S.presenting && V.showFb && !V.hidden.has(it.owner) && (effMode() !== 'einzeln' || it.owner === V.single);
const visible = (it) => wireVisible(it) || fbVisible(it);
const canEdit = (it) => it.owner === S.you.id && (it.kind === 'fb' || isDesigner());

// ---------- Geometrie ----------
const FONT = '16px system-ui, sans-serif';
function textBox(it) {
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = FONT;
  const lines = it.text.split('\n'); const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
  ctx.restore();
  return { x: it.x, y: it.y, w, h: lines.length * 20 };
}
function bbox(it) {
  switch (it.type) {
    case 'rect': case 'mark': return { x: it.x, y: it.y, w: it.w, h: it.h };
    case 'text': return textBox(it);
    case 'arrow': return { x: Math.min(it.x, it.x2), y: Math.min(it.y, it.y2), w: Math.abs(it.x2 - it.x), h: Math.abs(it.y2 - it.y) };
    default: { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [px, py] of it.points) { a = Math.min(a, it.x + px); b = Math.min(b, it.y + py); c = Math.max(c, it.x + px); d = Math.max(d, it.y + py); } return { x: a, y: b, w: c - a, h: d - b }; }
  }
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function hit(it, x, y, tol) {
  if (it.type === 'arrow') return segDist(x, y, it.x, it.y, it.x2, it.y2) < tol;
  if (it.type === 'pen') {
    const p = it.points.map(([a, b]) => [it.x + a, it.y + b]);
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) < tol + it.width;
    for (let i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) < tol + it.width) return true;
    return false;
  }
  const b = bbox(it); return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
}

// ---------- Zeichnen ----------
function drawItem(c, it, alpha) {
  c.save(); c.globalAlpha = alpha || 1; c.strokeStyle = it.color; c.fillStyle = it.color; c.lineWidth = it.width; c.lineCap = 'round'; c.lineJoin = 'round';
  switch (it.type) {
    case 'pen': c.beginPath(); it.points.forEach(([px, py], i) => (i ? c.lineTo(it.x + px, it.y + py) : c.moveTo(it.x + px, it.y + py))); if (it.points.length === 1) c.lineTo(it.x + it.points[0][0] + 0.1, it.y + it.points[0][1]); c.stroke(); break;
    case 'rect': c.globalAlpha *= 0.08; c.fillRect(it.x, it.y, it.w, it.h); c.globalAlpha = alpha || 1; c.strokeRect(it.x, it.y, it.w, it.h); break;
    case 'text': c.font = FONT; c.textBaseline = 'top'; it.text.split('\n').forEach((l, i) => c.fillText(l, it.x, it.y + i * 20)); break;
    case 'arrow': {
      const a = Math.atan2(it.y2 - it.y, it.x2 - it.x), h = 12 + it.width * 2;
      c.beginPath(); c.moveTo(it.x, it.y); c.lineTo(it.x2, it.y2); c.stroke();
      c.beginPath(); c.moveTo(it.x2, it.y2); c.lineTo(it.x2 - h * Math.cos(a - 0.4), it.y2 - h * Math.sin(a - 0.4)); c.lineTo(it.x2 - h * Math.cos(a + 0.4), it.y2 - h * Math.sin(a + 0.4)); c.closePath(); c.fill(); break;
    }
    case 'mark': c.setLineDash([8, 5]); c.lineWidth = Math.max(3, it.width); c.beginPath(); c.ellipse(it.x + it.w / 2, it.y + it.h / 2, Math.abs(it.w / 2) || 1, Math.abs(it.h / 2) || 1, 0, 0, Math.PI * 2); c.stroke(); break;
  }
  c.restore();
}
function resize() {
  const d = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  cv.width = Math.max(1, Math.round(w * d)); cv.height = Math.max(1, Math.round(h * d)); redraw();
}
window.addEventListener('resize', resize);
function draw() {
  if ($('app').hidden) return;
  const d = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.setTransform(d * V.z, 0, 0, d * V.z, d * V.x, d * V.y);
  const all = [...S.items.values()];
  for (const it of all) if (wireVisible(it)) drawItem(ctx, it);
  for (const it of all) if (fbVisible(it)) drawItem(ctx, it);
  if (V.draft) drawItem(ctx, V.draft, 0.7);
  if (V.sel && S.items.has(V.sel) && visible(S.items.get(V.sel))) {
    const b = bbox(S.items.get(V.sel)); ctx.save(); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 1 / V.z; ctx.setLineDash([4 / V.z, 3 / V.z]); ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); ctx.restore();
  }
  ctx.setTransform(d, 0, 0, d, 0, 0);
  if (!S.presenting) {
    let n = 0;
    for (const c of S.comments.values()) {
      n++; const sx = c.x * V.z + V.x, sy = c.y * V.z + V.y;
      ctx.fillStyle = V.selCmt === c.id ? '#2563eb' : '#f59e0b'; ctx.beginPath(); ctx.arc(sx, sy, 11, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), sx, sy);
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const now = Date.now();
    for (const [id, c] of V.cursors) {
      if (now - c.t > 6000) { V.cursors.delete(id); continue; }
      const sx = c.x * V.z + V.x, sy = c.y * V.z + V.y;
      ctx.fillStyle = c.color; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + 12, sy + 4); ctx.lineTo(sx + 4, sy + 12); ctx.closePath(); ctx.fill();
      ctx.font = '12px system-ui'; const tw = ctx.measureText(c.name).width;
      ctx.fillRect(sx + 10, sy + 12, tw + 8, 16); ctx.fillStyle = '#fff'; ctx.fillText(c.name, sx + 14, sy + 24);
    }
    if (V.cursors.size) setTimeout(redraw, 1500);
  }
  if (V.pending) { const sx = V.pending.x * V.z + V.x, sy = V.pending.y * V.z + V.y; ctx.strokeStyle = '#2563eb'; ctx.beginPath(); ctx.arc(sx, sy, 13, 0, 7); ctx.stroke(); }
}

// ---------- Zeigerinteraktion ----------
const world = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - V.x) / V.z, y: (e.clientY - r.top - V.y) / V.z, sx: e.clientX, sy: e.clientY }; };
let drag = null, lastCur = 0;
function commentAt(p) {
  let n = 0;
  for (const c of S.comments.values()) { n++; if (Math.hypot(c.x * V.z + V.x - (p.sx - cv.getBoundingClientRect().left), c.y * V.z + V.y - (p.sy - cv.getBoundingClientRect().top)) < 13) return c; }
  return null;
}
function topHit(p) {
  const tol = 6 / V.z, all = [...S.items.values()];
  for (let i = all.length - 1; i >= 0; i--) if (visible(all[i]) && canEdit(all[i]) && hit(all[i], p.x, p.y, tol)) return all[i];
  return null;
}
cv.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  closeTextInput(false);
  const p = world(e); cv.setPointerCapture(e.pointerId);
  if (e.button === 1 || V.tool === 'hand') { drag = { k: 'pan', sx: e.clientX, sy: e.clientY, ox: V.x, oy: V.y }; return; }
  if (V.tool === 'select' || V.tool === 'comment') { const c = !S.presenting && commentAt(p); if (c) { selectComment(c.id); return; } }
  switch (V.tool) {
    case 'select': {
      const it = topHit(p); V.sel = it ? it.id : null; redraw();
      if (it) drag = { k: 'move', id: it.id, p0: p, orig: { x: it.x, y: it.y, x2: it.x2, y2: it.y2 }, moved: false };
      else drag = { k: 'pan', sx: e.clientX, sy: e.clientY, ox: V.x, oy: V.y };
      break;
    }
    case 'pen': drag = { k: 'pen', pts: [[p.x, p.y]] }; V.draft = { type: 'pen', kind: 'wire', x: p.x, y: p.y, points: [[0, 0]], color: V.color, width: V.width }; break;
    case 'rect': case 'mark': case 'arrow': drag = { k: 'shape', p0: p }; break;
    case 'text': openTextInput(p, null); break;
    case 'comment': V.pending = { x: p.x, y: p.y }; $('cmtForm').hidden = false; $('cmtText').focus(); redraw(); break;
  }
});
cv.addEventListener('pointermove', (e) => {
  const p = world(e), now = Date.now();
  $('coord').textContent = 'x: ' + Math.round(p.x) + '  y: ' + Math.round(p.y);
  if (!S.presenting && now - lastCur > 70 && S.sid) { lastCur = now; act({ t: 'cur', x: p.x, y: p.y }, true); }
  if (!drag) return;
  if (drag.k === 'pan') { V.x = drag.ox + e.clientX - drag.sx; V.y = drag.oy + e.clientY - drag.sy; }
  else if (drag.k === 'move') {
    const it = S.items.get(drag.id), dx = p.x - drag.p0.x, dy = p.y - drag.p0.y; if (!it) return;
    if (Math.abs(dx) + Math.abs(dy) > 1) drag.moved = true;
    it.x = drag.orig.x + dx; it.y = drag.orig.y + dy;
    if (it.type === 'arrow') { it.x2 = drag.orig.x2 + dx; it.y2 = drag.orig.y2 + dy; }
  } else if (drag.k === 'pen') {
    const l = drag.pts[drag.pts.length - 1];
    if (Math.hypot(p.x - l[0], p.y - l[1]) * V.z > 2) { drag.pts.push([p.x, p.y]); V.draft.points = drag.pts.map(([a, b]) => [a - drag.pts[0][0], b - drag.pts[0][1]]); }
  } else if (drag.k === 'shape') {
    const a = drag.p0, t = V.tool;
    V.draft = t === 'arrow' ? { kind: 'fb', type: 'arrow', x: a.x, y: a.y, x2: p.x, y2: p.y, color: V.color, width: V.width }
      : { kind: t === 'rect' ? 'wire' : 'fb', type: t, x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y), color: V.color, width: V.width };
  }
  redraw();
});
function endDrag() {
  const d = drag; drag = null; if (!d) return;
  if (d.k === 'move') {
    const it = S.items.get(d.id);
    if (it && d.moved) { const patch = { x: it.x, y: it.y }; if (it.type === 'arrow') { patch.x2 = it.x2; patch.y2 = it.y2; } act({ t: 'upd', id: it.id, patch }).then((r) => { if (!r) { Object.assign(it, d.orig); redraw(); } }); }
  } else if (d.k === 'pen' && V.draft) {
    let pts = V.draft.points; const x = V.draft.x, y = V.draft.y;
    if (pts.length > 400) { const s = Math.ceil(pts.length / 400); pts = pts.filter((_, i) => i % s === 0 || i === pts.length - 1).slice(0, 400); }
    act({ t: 'add', item: { kind: 'wire', type: 'pen', x, y, points: pts, color: V.color, width: V.width } });
  } else if (d.k === 'shape' && V.draft) {
    const s = V.draft;
    if ((s.type === 'arrow' && Math.hypot(s.x2 - s.x, s.y2 - s.y) > 5) || (s.type !== 'arrow' && s.w > 4 && s.h > 4)) act({ t: 'add', item: s });
  }
  V.draft = null; redraw();
}
cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('dblclick', (e) => { const p = world(e), it = topHit(p); if (it && it.type === 'text') openTextInput({ x: it.x, y: it.y }, it); });

// ---------- Text-Eingabe ----------
let textCtx = null;
function openTextInput(p, existing) {
  const i = $('txtIn'); textCtx = { p, existing };
  i.value = existing ? existing.text.replace(/\n/g, ' ') : ''; i.hidden = false;
  i.style.left = p.x * V.z + V.x + 10 + 'px'; i.style.top = p.y * V.z + V.y + 10 + 'px'; setTimeout(() => i.focus(), 0);
}
function closeTextInput(commit) {
  const i = $('txtIn'); if (i.hidden) return; i.hidden = true;
  const t = i.value.trim(), c = textCtx; textCtx = null;
  if (!commit || !t || !c) return;
  if (c.existing) { if (t !== c.existing.text) act({ t: 'upd', id: c.existing.id, patch: { text: t } }); }
  else act({ t: 'add', item: { kind: 'wire', type: 'text', x: c.p.x, y: c.p.y, text: t, color: V.color, width: 2 } });
}
$('txtIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') closeTextInput(true); else if (e.key === 'Escape') closeTextInput(false); });
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('undo').click(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') deleteSel();
});

// ---------- Seitenleiste ----------
function renderAll() { renderPeople(); renderLayers(); renderComments(); renderChat(); redraw(); }
function renderPeople() {
  $('online').textContent = S.people.filter((p) => p.online).length + ' online';
  const ul = $('people'); ul.textContent = '';
  for (const p of S.people) ul.append(el('li', { style: p.online ? '' : 'opacity:.45' }, el('span', { class: 'dot', style: 'background:' + p.color }), el('span', { textContent: p.name }), el('span', { class: 'role', textContent: ROLE_LABEL[p.role] + (p.online ? '' : ' (offline)') })));
}
function layerOwners() {
  const m = new Map();
  for (const p of S.people) if (p.role === 'designer') m.set(p.id, { name: p.name, color: p.color });
  for (const it of S.items.values()) if (it.kind === 'wire' && !m.has(it.owner)) m.set(it.owner, { name: it.ownerName, color: '#9ca3af' });
  return m;
}
function renderLayers() {
  const ul = $('layers'); ul.textContent = ''; const owners = layerOwners();
  for (const [id, o] of owners) {
    const cb = el('input', { type: 'checkbox', checked: !V.hidden.has(id), onchange: (e) => { if (e.target.checked) V.hidden.delete(id); else V.hidden.add(id); redraw(); } });
    const n = [...S.items.values()].filter((i) => i.kind === 'wire' && i.owner === id).length;
    ul.append(el('li', null, cb, el('span', { class: 'dot', style: 'background:' + o.color }), el('span', { textContent: o.name + (id === S.you.id ? ' (du)' : '') }), el('span', { class: 'role', textContent: n + ' El.' })));
  }
  if (!owners.size) ul.append(el('li', { class: 'role', textContent: 'Noch keine Layer.' }));
  const sel = $('single'); const keep = V.single; sel.textContent = '';
  for (const [id, o] of owners) sel.append(el('option', { value: id, textContent: o.name }));
  if (!owners.has(keep)) V.single = owners.size ? [...owners.keys()][0] : ''; sel.value = V.single;
}
function selectComment(id) { V.selCmt = id; V.expanded.add(id); renderComments(); redraw(); const t = document.querySelector('[data-c="' + id + '"]'); if (t) t.scrollIntoView({ block: 'nearest' }); }
function renderComments() {
  $('themes').textContent = S.comments.size + ' Themen';
  const box = $('cmts'); box.textContent = ''; let n = 0;
  for (const c of S.comments.values()) {
    n++; const open = V.expanded.has(c.id);
    const t = el('div', { class: 'thread' + (V.selCmt === c.id ? ' sel' : '') });
    t.dataset.c = c.id;
    t.append(el('div', { class: 'hd', onclick: () => { if (open) V.expanded.delete(c.id); else V.expanded.add(c.id); V.selCmt = c.id; renderComments(); redraw(); } },
      el('span', { textContent: '#' + n + ' ' + c.authorName + ' (' + ROLE_LABEL[c.authorRole] + ')' }), el('span', { textContent: (open ? '▾' : '▸') + (c.replies.length ? ' ' + c.replies.length : '') })));
    t.append(el('div', { class: 'pre', textContent: c.text }));
    if (open) {
      for (const r of c.replies) t.append(el('div', { class: 'reply' }, el('b', { textContent: r.authorName + ': ' }), el('span', { class: 'pre', textContent: r.text })));
      const inp = el('input', { maxLength: 300, placeholder: 'Antworten' });
      t.append(el('form', { onsubmit: (e) => { e.preventDefault(); const v = inp.value.trim(); if (v) { act({ t: 'reply', id: c.id, text: v }); inp.value = ''; } } }, inp, el('button', { textContent: '↵' })));
    }
    box.append(t);
  }
  if (!n) box.append(el('div', { class: 'role', textContent: 'Kommentartool wählen und in den Canvas klicken.' }));
}
$('cmtForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const v = $('cmtText').value.trim(); if (!v || !V.pending) return;
  const r = await act({ t: 'cmt', x: V.pending.x, y: V.pending.y, text: v });
  if (r) { $('cmtText').value = ''; $('cmtForm').hidden = true; V.pending = null; if (r.id) V.expanded.add(r.id); redraw(); }
});
$('cmtCancel').onclick = () => { $('cmtForm').hidden = true; V.pending = null; redraw(); };
function renderChat() {
  const c = $('chat'); c.textContent = '';
  for (const m of S.chat) c.append(el('div', null, el('b', { textContent: m.name + ': ' }), el('span', { textContent: m.text })));
  c.scrollTop = c.scrollHeight;
}
$('chatForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('chatIn').value.trim(); if (v) { act({ t: 'chat', text: v }); $('chatIn').value = ''; } });

// ---------- PNG-Export (nur sichtbarer Wireframe) ----------
$('export').onclick = () => {
  const list = [...S.items.values()].filter(wireVisible);
  if (!list.length) { toast('Kein sichtbarer Wireframe zum Exportieren'); return; }
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const it of list) { const x = bbox(it), pad = it.width; a = Math.min(a, x.x - pad); b = Math.min(b, x.y - pad); c = Math.max(c, x.x + x.w + pad); d = Math.max(d, x.y + x.h + pad); }
  a -= 20; b -= 20; c += 20; d += 20;
  const sc = Math.min(2, 4000 / Math.max(c - a, d - b)), oc = document.createElement('canvas');
  oc.width = Math.ceil((c - a) * sc); oc.height = Math.ceil((d - b) * sc);
  const o = oc.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, oc.width, oc.height); o.setTransform(sc, 0, 0, sc, -a * sc, -b * sc);
  for (const it of list) drawItem(o, it);
  oc.toBlob((blob) => { const u = URL.createObjectURL(blob); const l = el('a', { href: u, download: 'wireframe.png' }); document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }, 'image/png');
};

window.__cc = { S, V, handle };
})();

