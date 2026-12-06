'use strict';
// Browser-Teil der Demo: Beitritt mit Spitzname, SSE fuer Snapshot und neue Striche, POST pro fertigem Strich.
// Namen werden nur als Text (textContent) gesetzt. Inhalte werden im Browser nicht gespeichert.
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const strokes = new Map();
  const pending = new Map();
  let token = null;
  let selfId = null;
  let limits = null;
  let source = null;
  let color = null;
  let width = null;
  let current = null;
  let pendingKey = 0;
  let frame = 0;

  function setStatus(text, kind) { const el = $('status'); el.textContent = text; el.className = 'status ' + (kind || ''); }
  function showError(id, text) { $(id).textContent = text || ''; }

  async function post(url, body, headers) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    } catch {
      throw new Error('Server nicht erreichbar.');
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) { const err = new Error((data && data.error) || `Fehler ${res.status}.`); err.status = res.status; throw err; }
    return data;
  }

  function drawStroke(s, alpha) {
    const p = s.points;
    if (!p || p.length < 4) return;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = s.color; ctx.lineWidth = s.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function redraw() {
    frame = 0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes.values()) drawStroke(s, 1);
    for (const s of pending.values()) drawStroke(s, 0.5);
    if (current) drawStroke(current, 0.5);
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(redraw); }

  function showPeople(list) {
    const ul = $('people');
    ul.replaceChildren();
    for (const p of list) {
      const li = document.createElement('li');
      li.textContent = p.id === selfId ? `${p.name} (du)` : p.name;
      ul.append(li);
    }
  }

  function connect() {
    if (source) source.close();
    setStatus('Verbinde ...', 'warn');
    source = new EventSource('/api/events?token=' + encodeURIComponent(token));
    source.addEventListener('snapshot', (e) => {
      const data = JSON.parse(e.data);
      strokes.clear();
      for (const s of data.strokes) strokes.set(s.id, s);
      for (const [key, s] of pending) if (s.id && strokes.has(s.id)) pending.delete(key);
      showPeople(data.participants);
      setStatus('Verbunden', 'ok');
      schedule();
    });
    source.addEventListener('stroke', (e) => {
      const s = JSON.parse(e.data);
      strokes.set(s.id, s);
      for (const [key, p] of pending) if (p.id === s.id) pending.delete(key);
      schedule();
    });
    source.addEventListener('presence', (e) => showPeople(JSON.parse(e.data).participants));
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) {
        setStatus('Sitzung beendet', 'bad');
        showError('draw-error', 'Die Verbindung wurde vom Server abgelehnt (z. B. Sitzung abgelaufen). Bitte neu beitreten.');
        $('rejoin').hidden = false;
      } else {
        setStatus('Verbindung getrennt – erneuter Verbindungsaufbau ...', 'warn');
      }
    };
  }

  function buildTools() {
    const box = $('colors');
    box.replaceChildren();
    for (const c of limits.colors) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'swatch'; b.style.background = c;
      b.setAttribute('aria-label', 'Farbe ' + c);
      b.setAttribute('aria-pressed', String(c === color));
      b.addEventListener('click', () => { color = c; for (const x of box.children) x.setAttribute('aria-pressed', String(x === b)); });
      box.append(b);
    }
    const sel = $('width');
    sel.replaceChildren();
    for (const w of limits.widths) { const o = document.createElement('option'); o.value = String(w); o.textContent = `${w} px`; sel.append(o); }
    sel.value = String(width);
    sel.addEventListener('change', () => { width = Number(sel.value); });
  }

  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    const x = Math.min(limits.canvasWidth, Math.max(0, ((e.clientX - r.left) / r.width) * limits.canvasWidth));
    const y = Math.min(limits.canvasHeight, Math.max(0, ((e.clientY - r.top) / r.height) * limits.canvasHeight));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }

  async function submit(stroke) {
    if (stroke.points.length < 4) return;
    const key = ++pendingKey;
    pending.set(key, stroke);
    schedule();
    try {
      const data = await post('/api/stroke', { color: stroke.color, width: stroke.width, points: stroke.points }, { 'X-Session-Token': token });
      if (strokes.has(data.id)) pending.delete(key); else stroke.id = data.id;
      showError('draw-error', '');
    } catch (err) {
      pending.delete(key);
      showError('draw-error', 'Strich nicht gespeichert: ' + err.message);
      if (err.status === 401) $('rejoin').hidden = false;
    }
    schedule();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!token || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = toCanvas(e);
    current = { color, width, points: [x, y] };
    schedule();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    const [x, y] = toCanvas(e);
    const p = current.points;
    if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < 2) return;
    p.push(x, y);
    if (p.length >= limits.maxPointsPerStroke * 2) {
      const done = current;
      current = { color, width, points: [x, y] };
      submit(done);
    }
    schedule();
  });
  function finish() {
    if (!current) return;
    const done = current; current = null;
    if (done.points.length === 2) done.points.push(Math.min(limits.canvasWidth, done.points[0] + 0.1), done.points[1]);
    submit(done);
  }
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  $('join-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('join-error', '');
    const button = e.submitter || $('join-form').querySelector('button');
    button.disabled = true;
    try {
      const data = await post('/api/join', { name: $('name').value });
      token = data.token; selfId = data.id; limits = data.limits;
      color = limits.colors[0]; width = limits.widths[1];
      buildTools();
      $('me').textContent = 'Du: ' + data.name;
      $('join').hidden = true; $('board').hidden = false;
      connect();
    } catch (err) {
      showError('join-error', err.message);
    } finally {
      button.disabled = false;
    }
  });
  $('rejoin').addEventListener('click', () => location.reload());
})();
