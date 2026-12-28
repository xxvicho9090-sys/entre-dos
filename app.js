import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';
import { init, get, set } from './db.js';
import { questionForDay } from './questions.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(dir, 'public');
const TZ = process.env.TZ_PAREJA || 'America/Santiago';
// Cambia en cada despliegue: Vercel/Render exponen el commit; en local, la hora de arranque.
const VERSION = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || String(Date.now())).slice(0, 12);
// En Vercel cada petición es una función corta: no hay conexiones abiertas ni temporizadores.
const SERVERLESS = !!process.env.VERCEL;

await init();
let vapid = process.env.VAPID_PUBLIC && process.env.VAPID_PRIVATE
  ? { publicKey: process.env.VAPID_PUBLIC, privateKey: process.env.VAPID_PRIVATE }
  : await get('vapid');
if (!vapid) { vapid = webpush.generateVAPIDKeys(); await set('vapid', vapid); }
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:entre-dos@example.com', vapid.publicKey, vapid.privateKey);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// ---------- utilidades ----------
const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
const dayKey = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
const fmtFecha = ms => new Intl.DateTimeFormat('es-CL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
const saveCouple = c => set('c:' + c.code, c);
const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);

// ---------- tiempo real (SSE) ----------
const streams = new Map(); // code -> Set<res>
function broadcast(code, type = 'sync') {
  for (const res of streams.get(code) || []) res.write(`event: ${type}\ndata: {}\n\n`);
}

async function notify(member, payload) {
  if (!member?.subs?.length) return;
  const alive = [];
  await Promise.all(member.subs.map(async s => {
    try { await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 86400, urgency: 'high' }); alive.push(s); }
    catch (e) { if (e.statusCode !== 404 && e.statusCode !== 410) alive.push(s); }
  }));
  member.subs = alive;
}

async function tokenInfo(tok) {
  const t = tok && await get('tok:' + tok);
  if (!t) return null;
  const couple = await get('c:' + t.code);
  if (!couple) return null;
  const me = couple.members.find(m => m.id === t.memberId);
  if (!me) return null;
  return { couple, me, partner: couple.members.find(m => m.id !== me.id) || null };
}

const auth = wrap(async (req, res, next) => {
  const info = await tokenInfo((req.headers.authorization || '').replace(/^Bearer\s+/, ''));
  if (!info) return res.status(401).json({ error: 'Sesión no válida' });
  Object.assign(req, info);
  next();
});

async function addIndex(code) {
  const list = (await get('index')) || [];
  if (!list.includes(code)) { list.push(code); await set('index', list); }
}

// ---------- rutas ----------
app.get('/api/version', (_req, res) => res.json({ version: VERSION }));

app.post('/api/couple', wrap(async (req, res) => {
  const name = clean(req.body.name, 30);
  if (!name) return res.status(400).json({ error: 'Escribe tu nombre' });
  let code; do { code = newCode(); } while (await get('c:' + code));
  const me = { id: rid(8), name, subs: [] };
  await saveCouple({ code, createdAt: Date.now(), members: [me], reunion: null, answers: {}, letters: [], touches: [] });
  await addIndex(code);
  const token = rid(24);
  await set('tok:' + token, { code, memberId: me.id });
  res.json({ token });
}));

app.post('/api/join', wrap(async (req, res) => {
  const name = clean(req.body.name, 30);
  const code = clean(req.body.code, 10).toUpperCase().replace(/\s/g, '');
  if (!name) return res.status(400).json({ error: 'Escribe tu nombre' });
  const c = code && await get('c:' + code);
  if (!c) return res.status(404).json({ error: 'Ese código no existe' });
  // Volver a entrar (otro teléfono o link nuevo): mismo código + mismo nombre recupera su sesión con todo.
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const back = c.members.find(m => norm(m.name) === norm(name));
  if (back) {
    back.subs = []; // los avisos del link anterior ya no sirven; se vuelven a activar aquí
    await saveCouple(c);
    const token = rid(24);
    await set('tok:' + token, { code, memberId: back.id });
    return res.json({ token, returning: true });
  }
  if (c.members.length >= 2) return res.status(409).json({ error: 'Este espacio ya tiene a sus dos personas. Si eres una de ellas, escribe tu nombre tal como lo pusiste la primera vez.' });
  const me = { id: rid(8), name, subs: [] };
  c.members.push(me);
  await notify(c.members[0], { title: 'Entre dos', body: `${name} acaba de llegar. Ya están los dos.`, tag: 'join' });
  await saveCouple(c);
  const token = rid(24);
  await set('tok:' + token, { code, memberId: me.id });
  broadcast(code);
  res.json({ token });
}));

app.get('/api/state', auth, wrap(async (req, res) => {
  if (SERVERLESS) await maybeCheckLetters();
  const { couple: c, me, partner } = req;
  const now = Date.now();
  const today = dayKey();
  const ans = c.answers[today] || {};
  const mine = ans[me.id] || null;
  const theirs = partner ? ans[partner.id] || null : null;
  const history = Object.keys(c.answers).filter(d => d !== today).sort().reverse().slice(0, 60)
    .map(d => ({ day: d, question: questionForDay(d), mine: c.answers[d][me.id]?.text || null, theirs: partner ? c.answers[d][partner.id]?.text || null : null }))
    .filter(h => h.mine && h.theirs);
  const letters = c.letters.map(l => {
    const fromMe = l.from === me.id;
    const ready = l.openAt <= now;
    return { id: l.id, fromMe, openAt: l.openAt, createdAt: l.createdAt, openedAt: l.openedAt || null, ready,
      body: fromMe || l.openedAt ? l.body : null };
  }).sort((a, b) => b.createdAt - a.createdAt);
  const lastIn = [...c.touches].reverse().find(t => t.from !== me.id) || null;
  const lastOut = [...c.touches].reverse().find(t => t.from === me.id) || null;
  res.json({
    version: VERSION,
    me: { name: me.name, pushOn: me.subs.length > 0 },
    partner: partner ? { name: partner.name } : null,
    code: c.code, createdAt: c.createdAt, today,
    question: { text: questionForDay(today), mine: mine?.text || null, theirs: mine ? theirs?.text || null : null, partnerAnswered: !!theirs },
    reunion: c.reunion, letters,
    touch: { lastIn: lastIn?.at || null, lastOut: lastOut?.at || null, todayIn: c.touches.filter(t => t.from !== me.id && dayKey(new Date(t.at)) === today).length },
    history, vapidPublic: vapid.publicKey, realtime: !SERVERLESS
  });
}));

app.post('/api/touch', auth, wrap(async (req, res) => {
  const { couple: c, me, partner } = req;
  const last = [...c.touches].reverse().find(t => t.from === me.id);
  if (last && Date.now() - last.at < 2500) return res.json({ ok: true });
  c.touches.push({ from: me.id, at: Date.now() });
  c.touches = c.touches.slice(-80);
  await notify(partner, { title: me.name, body: 'Está pensando en ti.', tag: 'toque', renotify: true });
  await saveCouple(c);
  broadcast(c.code, 'touch');
  res.json({ ok: true });
}));

app.post('/api/answer', auth, wrap(async (req, res) => {
  const { couple: c, me, partner } = req;
  const text = clean(req.body.text, 800);
  if (!text) return res.status(400).json({ error: 'Escribe tu respuesta' });
  const today = dayKey();
  c.answers[today] ||= {};
  if (c.answers[today][me.id]) return res.status(409).json({ error: 'Ya respondiste hoy' });
  c.answers[today][me.id] = { text, at: Date.now() };
  const both = partner && c.answers[today][partner.id];
  await notify(partner, { title: 'La pregunta de hoy', body: both ? `${me.name} respondió. Ya pueden leerse.` : `${me.name} ya respondió. Te toca.`, tag: 'pregunta' });
  await saveCouple(c);
  broadcast(c.code);
  res.json({ ok: true });
}));

app.put('/api/reunion', auth, wrap(async (req, res) => {
  const { couple: c, me, partner } = req;
  if (req.body.at == null) { c.reunion = null; }
  else {
    const at = Number(req.body.at);
    if (!Number.isFinite(at) || at < Date.now() - 86400000 * 2) return res.status(400).json({ error: 'Elige una fecha futura' });
    c.reunion = { at, note: clean(req.body.note, 80), by: me.id, setAt: Date.now() };
    await notify(partner, { title: 'Reencuentro', body: `${me.name} marcó el ${fmtFecha(at)}. Empieza la cuenta.`, tag: 'reunion' });
  }
  await saveCouple(c);
  broadcast(c.code);
  res.json({ ok: true });
}));

app.post('/api/letters', auth, wrap(async (req, res) => {
  const { couple: c, me, partner } = req;
  const body = clean(req.body.body, 5000);
  const openAt = Number(req.body.openAt);
  if (!body) return res.status(400).json({ error: 'La carta está vacía' });
  if (!Number.isFinite(openAt) || openAt > Date.now() + 86400000 * 365 * 5) return res.status(400).json({ error: 'Fecha no válida' });
  const ready = openAt <= Date.now();
  c.letters.push({ id: rid(8), from: me.id, body, openAt: Math.max(openAt, Date.now() - 1000), createdAt: Date.now(), openedAt: null, notifiedReady: ready });
  if (!ready) pendingLetters++;
  await notify(partner, { title: 'Te llegó una carta', body: ready ? `De ${me.name}. Puedes abrirla cuando quieras.` : `De ${me.name}. Sellada hasta el ${fmtFecha(openAt)}.`, tag: 'carta' });
  await saveCouple(c);
  broadcast(c.code);
  res.json({ ok: true });
}));

app.post('/api/letters/:id/open', auth, wrap(async (req, res) => {
  const { couple: c, me, partner } = req;
  const l = c.letters.find(x => x.id === req.params.id);
  if (!l || l.from === me.id) return res.status(404).json({ error: 'Carta no encontrada' });
  if (l.openAt > Date.now()) return res.status(403).json({ error: 'Todavía está sellada' });
  if (!l.openedAt) {
    l.openedAt = Date.now();
    await notify(partner, { title: 'Carta abierta', body: `${me.name} acaba de abrir tu carta.`, tag: 'carta-abierta' });
    await saveCouple(c);
    broadcast(c.code);
  }
  res.json({ body: l.body });
}));

app.post('/api/push/subscribe', auth, wrap(async (req, res) => {
  const { couple: c, me } = req;
  const sub = req.body.subscription;
  if (!sub?.endpoint) return res.status(400).json({ error: 'Suscripción no válida' });
  me.subs = [sub, ...me.subs.filter(s => s.endpoint !== sub.endpoint)].slice(0, 5);
  await saveCouple(c);
  res.json({ ok: true });
}));

app.get('/api/stream', wrap(async (req, res) => {
  if (SERVERLESS) return res.status(204).end(); // el cliente pasa a consultar cada pocos segundos
  const info = await tokenInfo(String(req.query.t || ''));
  if (!info) return res.status(401).end();
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ version: VERSION })}\n\n`);
  const code = info.couple.code;
  if (!streams.has(code)) streams.set(code, new Set());
  streams.get(code).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); streams.get(code)?.delete(res); });
}));

// GitHub Actions llama aquí cada 10 min para avisar las cartas que ya se pueden abrir.
// Es inofensivo e idempotente: solo envía avisos que ya tocaban.
app.all('/api/cron/letters', wrap(async (_req, res) => {
  await maybeCheckLetters(20000);
  res.json({ ok: true, pending: pendingLetters });
}));

// Service worker con la versión inyectada: cambia el archivo => el navegador actualiza la app.
const swSource = fs.readFileSync(path.join(dir, 'sw.template.js'), 'utf8').replaceAll('__VERSION__', VERSION);
app.get('/sw.js', (_req, res) => {
  res.set({ 'Content-Type': 'application/javascript', 'Cache-Control': 'no-cache' }).send(swSource);
});
app.use(express.static(PUB, { setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));

app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: 'Error del servidor' }); });

// ---------- aviso al celular cuando una carta sellada ya se puede abrir ----------
let pendingLetters = 0; // cartas selladas que aún esperan su aviso
let checking = false;
async function checkLetters() {
  if (checking) return;
  checking = true;
  try {
    let pending = 0;
    for (const code of (await get('index')) || []) {
      const c = await get('c:' + code);
      if (!c) continue;
      let dirty = false;
      for (const l of c.letters) {
        if (l.notifiedReady) continue;
        if (l.openAt > Date.now()) { pending++; continue; }
        const to = c.members.find(m => m.id !== l.from);
        const from = c.members.find(m => m.id === l.from);
        await notify(to, { title: 'Tu carta ya se puede abrir', body: `La carta de ${from?.name || 'tu pareja'} terminó de esperar. Ábrela cuando quieras.`, tag: 'carta-' + l.id, renotify: true });
        l.notifiedReady = true; dirty = true;
      }
      if (dirty) { await saveCouple(c); broadcast(code); }
    }
    pendingLetters = pending;
  } catch (e) { console.error('cartas', e); }
  finally { checking = false; }
}
let lastCheck = 0;
async function maybeCheckLetters(minGap = 45000) {
  if (Date.now() - lastCheck < minGap) return;
  lastCheck = Date.now();
  await checkLetters();
}
if (!SERVERLESS) {
  checkLetters();                     // al despertar, revisa de inmediato las que vencieron mientras dormía
  setInterval(checkLetters, 20000);
}

// Sin visita automática: en el plan gratis de Render el servidor se duerme tras 15 min sin uso
// para no gastar las horas compartidas. Al despertar, checkLetters() avisa las cartas que vencieron.

export default app;
