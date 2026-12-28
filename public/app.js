'use strict';
/* Entre dos · cliente */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushCapable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let token = localStorage.getItem('ed_token');
let S = JSON.parse(localStorage.getItem('ed_state') || 'null'); // último estado: abre al instante
let tab = localStorage.getItem('ed_tab') || 'hoy';
let draft = { answer: localStorage.getItem('ed_draft_answer') || '', letter: localStorage.getItem('ed_draft_letter') || '' };
let online = navigator.onLine;
let live = false;
let installEvt = null;
let swReg = null;
let pendingReload = false;
let onboard = { step: 'start', name: '', code: '' };
let seenLetters = new Set(JSON.parse(localStorage.getItem('ed_seen') || '[]'));
let showHistory = false;

const I = {
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
  today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/></svg>',
  letter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 6.5 8.5 7 8.5-7"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg>',
  pen: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/></svg>'
};

/* ---------- red ---------- */
async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token) { logout(true); throw new Error('Tu sesión terminó'); }
  if (!r.ok) throw new Error(j.error || 'Algo salió mal');
  return j;
}

async function refresh() {
  if (!token) return;
  try {
    const prev = S;
    S = await api('GET', '/api/state');
    localStorage.setItem('ed_state', JSON.stringify(S));
    online = true;
    if (S.realtime === false && !polling) { polling = true; es?.close(); es = null; live = true; }
    if (prev && S.touch.lastIn && S.touch.lastIn !== prev.touch.lastIn && Date.now() - S.touch.lastIn < 15000) gotTouch();
    if (S.version && window.__V && S.version !== window.__V) checkUpdate();
    window.__V ||= S.version;
    render();
  } catch (e) {
    if (!navigator.onLine) { online = false; render(); }
  }
}

/* Tiempo real: el servidor avisa cuando algo cambia y ambos teléfonos se ponen al día. */
let es = null, esRetry = 0;
// En Vercel no hay conexión en vivo: se consulta cada pocos segundos (modo "polling").
let polling = S?.realtime === false;
function connectStream() {
  if (!token || es) return;
  if (polling) { live = true; paintLive(); return; }
  es = new EventSource('/api/stream?t=' + encodeURIComponent(token));
  es.addEventListener('hello', e => {
    live = true; esRetry = 0;
    const v = JSON.parse(e.data).version;
    if (window.__V && v !== window.__V) checkUpdate();
    refresh();
  });
  es.addEventListener('sync', () => refresh());
  es.addEventListener('touch', () => refresh());
  es.onerror = () => {
    live = false; es.close(); es = null; paintLive();
    if (S?.realtime === false) { polling = true; live = true; paintLive(); return; }
    setTimeout(connectStream, Math.min(30000, 1500 * 2 ** esRetry++));
  };
}
function paintLive() { const el = $('#live'); if (el) el.className = live ? 'live' : 'offline-dot'; }

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { refresh(); if (!es) connectStream(); swReg?.update().catch(() => {}); }
});
addEventListener('online', () => { online = true; refresh(); connectStream(); });
addEventListener('offline', () => { online = false; render(); });
// Con la app a la vista: cada 4 s en modo polling (o cada 20 s si se cortó la conexión en vivo).
let lastPoll = 0;
setInterval(() => {
  if (document.visibilityState !== 'visible' || !token) return;
  const gap = polling ? 4000 : live ? Infinity : 20000;
  if (Date.now() - lastPoll >= gap) { lastPoll = Date.now(); refresh(); }
}, 1000);

/* ---------- actualización automática ---------- */
async function setupSW() {
  if (!('serviceWorker' in navigator)) return;
  swReg = await navigator.serviceWorker.register('/sw.js');
  const hadController = !!navigator.serviceWorker.controller;
  const activate = w => { if (w) w.postMessage('skip'); };
  if (swReg.waiting) activate(swReg.waiting);
  swReg.addEventListener('updatefound', () => {
    const w = swReg.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) activate(w); });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    pendingReload = true;
    reloadWhenIdle();
  });
  setInterval(() => swReg.update().catch(() => {}), 30 * 60 * 1000);
}
function checkUpdate() { swReg?.update().catch(() => {}); }
function reloadWhenIdle() {
  const busy = document.activeElement?.matches('input, textarea') || $('#sheet').classList.contains('open');
  if (busy) return setTimeout(reloadWhenIdle, 4000);
  sessionStorage.setItem('ed_updated', '1');
  location.reload();
}

/* ---------- instalación ---------- */
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; render(); });
addEventListener('appinstalled', () => { installEvt = null; toast('Listo. Ya la tienes en tu inicio.'); render(); });

function installSheet() {
  if (installEvt) {
    installEvt.prompt();
    installEvt.userChoice.finally(() => { installEvt = null; render(); });
    return;
  }
  openSheet(`
    <h2>Tenerla en tu inicio</h2>
    <p class="muted">Así se abre como una app, sin buscar el link, y te llegan los avisos.</p>
    ${isIOS ? `
      <ol class="steps">
        <li><span>Abre este link en <b>Safari</b>.</span></li>
        <li><span>Toca <b>Compartir</b> ${I.share} abajo en la barra.</span></li>
        <li><span>Elige <b>Agregar a inicio</b> ${I.plus} y luego <b>Agregar</b>.</span></li>
        <li><span>Abre <b>Entre dos</b> desde el ícono nuevo.</span></li>
      </ol>` : `
      <ol class="steps">
        <li><span>Toca el menú <b>⋮</b> de Chrome, arriba a la derecha.</span></li>
        <li><span>Elige <b>Instalar app</b> o <b>Agregar a pantalla principal</b>.</span></li>
        <li><span>Abre <b>Entre dos</b> desde el ícono nuevo.</span></li>
      </ol>`}
    <div class="row"><button class="btn btn-primary" data-act="close">Entendido</button></div>`);
}

/* ---------- notificaciones ---------- */
function b64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function enablePush() {
  if (isIOS && !standalone()) return installSheet();
  if (!pushCapable) return toast('Este navegador no permite avisos');
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Activa los avisos en los ajustes del teléfono');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(S.vapidPublic) });
    await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
    toast('Avisos activados');
    refresh();
  } catch (e) { toast('No se pudieron activar: ' + e.message); }
}
/* Mantiene la suscripción al día si el navegador la renovó. */
async function syncPush() {
  if (!pushCapable || Notification.permission !== 'granted' || !S) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
  } catch {}
}

/* ---------- formato ---------- */
const fmt = (ms, o) => new Intl.DateTimeFormat('es-CL', o).format(ms);
const fechaLarga = ms => fmt(ms, { weekday: 'long', day: 'numeric', month: 'long' });
const hora = ms => fmt(ms, { hour: '2-digit', minute: '2-digit' });
function hace(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'recién';
  const m = Math.round(s / 60); if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24); return d === 1 ? 'ayer' : `hace ${d} días`;
}
const P = () => S?.partner?.name || 'tu pareja';

/* ---------- vistas ---------- */
function render() {
  const root = $('#root');
  if (!token) return (root.innerHTML = viewWelcome());
  if (!S) return (root.innerHTML = '<div class="boot"><span class="mark"></span></div>');
  const a = document.activeElement;
  if (a && a.matches('textarea, input') && root.contains(a)) return; // no interrumpir mientras escribe

  const keepY = scrollY;
  const unseen = S.letters.some(l => !l.fromMe && l.ready && !l.openedAt);
  root.innerHTML = `
    <div class="app">
      <header class="top">
        <div>
          <p class="eyebrow"><span id="live" class="${live ? 'live' : 'offline-dot'}"></span>${esc(fechaLarga(Date.now()))}</p>
          <h1 class="hello">${S.partner ? `${esc(S.me.name)} <span class="muted">&amp;</span> <em>${esc(S.partner.name)}</em>` : 'Entre <em>dos</em>'}</h1>
        </div>
        <button class="icon-btn" data-act="settings" aria-label="Ajustes">${I.gear}</button>
      </header>
      ${notices()}
      <main class="view" data-tab="${tab}">${tab === 'cartas' ? viewLetters() : tab === 'reencuentro' ? viewReunion() : viewToday()}</main>
      <nav class="tabs" aria-label="Secciones">
        ${tabBtn('hoy', 'Hoy', I.today)}
        ${tabBtn('cartas', 'Cartas', I.letter, unseen)}
        ${tabBtn('reencuentro', 'Vernos', I.cal)}
      </nav>
    </div>`;
  if (render.lastTab === tab) { $('main.view').style.animation = 'none'; scrollTo(0, keepY); }
  render.lastTab = tab;
  tickCount();
}
const tabBtn = (id, label, icon, dot) =>
  `<button class="tab" data-act="tab" data-tab="${id}" ${tab === id ? 'aria-current="page"' : ''}>${icon}<span>${label}</span>${dot ? '<i class="dot"></i>' : ''}</button>`;

function notices() {
  const out = [];
  if (!online) out.push(`<div class="notice">${I.phone}<div><b>Sin conexión.</b> Lo que ves es lo último guardado.</div></div>`);
  if (!S.partner) out.push(`
    <div class="notice">${I.heart}<div>
      <b>Falta tu pareja.</b> Comparte el código <b style="letter-spacing:.15em">${esc(S.code)}</b> para que entre desde su teléfono.
      <div><button class="btn btn-primary" data-act="share-code">Compartir invitación</button></div>
    </div></div>`);
  const dismissed = localStorage.getItem('ed_hide_install');
  if (!standalone() && !dismissed) out.push(`
    <div class="notice">${I.phone}<div>
      <b>Instálala en tu teléfono.</b> Se abre desde un ícono, sin entrar al link, y recibes los toques al instante.
      <div><button class="btn btn-primary" data-act="install">${installEvt ? 'Instalar' : 'Ver cómo'}</button></div>
    </div><button class="x" data-act="hide-install" aria-label="Cerrar">${I.x}</button></div>`);
  else if (pushCapable && !S.me.pushOn && (standalone() || !isIOS) && Notification.permission !== 'denied') out.push(`
    <div class="notice">${I.bell}<div>
      <b>Activa los avisos</b> para enterarte cuando ${esc(P())} piense en ti o te deje una carta.
      <div><button class="btn btn-primary" data-act="push">Activar avisos</button></div>
    </div></div>`);
  return out.join('');
}

function viewWelcome() {
  const st = onboard.step;
  if (st === 'start') return `
    <div class="welcome view">
      <span class="mark"></span>
      <h1>Entre <em>dos</em></h1>
      <p class="lede">Un lugar pequeño para estar cerca cuando están lejos. Solo ustedes dos.</p>
      <div class="grow"></div>
      <div class="actions">
        <button class="btn btn-accent btn-block" data-act="ob" data-step="create">Crear nuestro espacio</button>
        <button class="btn btn-ghost btn-block" data-act="ob" data-step="join">Tengo un código o ya teníamos espacio</button>
      </div>
    </div>`;
  const join = st === 'join';
  return `
    <form class="welcome view" data-form="${st}">
      <button type="button" class="back" data-act="ob" data-step="start">${I.back} Volver</button>
      <h1 style="font-size:38px">${join ? 'Entrar con <em>código</em>' : 'Empecemos'}</h1>
      <p class="lede">${join ? 'Escribe el código de su espacio. Si ya lo usaban, pon tu nombre igual que la primera vez y vuelve todo: cartas, respuestas y la cuenta regresiva.' : 'Después te daremos un código para invitar a tu pareja.'}</p>
      <label class="field"><span>Tu nombre o como te dice</span>
        <input class="input" name="name" maxlength="30" autocomplete="given-name" required value="${esc(onboard.name)}"></label>
      ${join ? `<label class="field"><span>Código</span>
        <input class="input code" name="code" maxlength="6" autocapitalize="characters" autocomplete="off" spellcheck="false" required value="${esc(onboard.code)}"></label>` : ''}
      <div class="grow"></div>
      <button class="btn btn-accent btn-block" type="submit">${join ? 'Entrar' : 'Crear'}</button>
    </form>`;
}

function viewToday() {
  const q = S.question;
  const t = S.touch;
  const day = Math.max(1, Math.floor((Date.now() - S.createdAt) / 86400000) + 1);
  let status = '';
  if (t.lastIn && Date.now() - t.lastIn < 86400000) status = `${esc(P())} pensó en ti ${hace(t.lastIn)}${t.todayIn > 1 ? ` · ${t.todayIn} veces hoy` : ''}`;
  else if (t.lastOut) status = `Tu último toque fue ${hace(t.lastOut)}`;
  else status = 'Tócalo y le llega al instante';

  let answers;
  if (!q.mine) {
    answers = `
      ${q.partnerAnswered ? `<p class="small muted" style="margin-bottom:12px">${esc(P())} ya respondió. Responde tú para leer lo que dijo.</p>` : ''}
      <form data-form="answer">
        <textarea class="textarea" name="text" maxlength="800" placeholder="Escribe con calma…" data-draft="answer">${esc(draft.answer)}</textarea>
        <button class="btn btn-primary btn-block" style="margin-top:12px" type="submit">Guardar respuesta</button>
      </form>`;
  } else {
    answers = `
      <div class="answer"><p class="who">Tú</p><p class="txt">${esc(q.mine)}</p></div>
      <div class="answer ${q.theirs ? '' : 'waiting'}"><p class="who">${esc(P())}</p>
        <p class="txt">${q.theirs ? esc(q.theirs) : S.partner ? 'Todavía no responde. Le avisamos que tú ya lo hiciste.' : 'Cuando entre, podrá responder.'}</p></div>`;
  }

  return `
    <section class="card touch">
      <p class="label" style="justify-content:center">Un toque</p>
      <button class="touch-btn" data-act="touch" aria-label="Mandar un toque a ${esc(P())}" ${S.partner ? '' : 'disabled'}>
        <span class="ring"></span><span class="ring"></span><span class="ring"></span>${I.heart}
      </button>
      <h2>Estoy pensando en ti</h2>
      <p class="status small muted">${status}</p>
    </section>

    <section class="card">
      <p class="label"><span>La pregunta de hoy</span><span>Día ${day}</span></p>
      <p class="q-text">${esc(q.text)}</p>
      ${answers}
    </section>

    ${S.history.length ? `
    <section class="card">
      <button class="label" style="width:100%" data-act="history">
        <span>Conversaciones anteriores · ${S.history.length}</span><span>${showHistory ? 'Ocultar' : 'Ver'}</span>
      </button>
      ${showHistory ? `<div style="margin-top:14px">${S.history.map(h => `
        <div class="history-item">
          <p class="tiny">${esc(fechaLarga(Date.parse(h.day + 'T12:00:00')))}</p>
          <p class="q">${esc(h.question)}</p>
          <div class="answer"><p class="who">Tú</p><p class="txt">${esc(h.mine)}</p></div>
          <div class="answer"><p class="who">${esc(P())}</p><p class="txt">${esc(h.theirs)}</p></div>
        </div>`).join('')}</div>` : ''}
    </section>` : ''}`;
}

function viewLetters() {
  const received = S.letters.filter(l => !l.fromMe);
  const sent = S.letters.filter(l => l.fromMe);
  const env = l => {
    if (l.fromMe) return `
      <div class="envelope mine opened">
        <p class="tiny">${l.openedAt ? `Abierta ${hace(l.openedAt)}` : l.ready ? 'Lista para que la abra' : `Se abre el ${esc(fechaLarga(l.openAt))}`}</p>
        <p class="letter-body" style="font-size:16px">${esc(l.body.length > 180 ? l.body.slice(0, 180) + '…' : l.body)}</p>
      </div>`;
    if (l.openedAt) return `
      <article class="envelope opened ${seenLetters.has(l.id) ? '' : 'letter-open'}">
        <p class="tiny">De ${esc(P())} · escrita el ${esc(fechaLarga(l.createdAt))}</p>
        <p class="letter-body">${esc(l.body)}</p>
      </article>`;
    return `
      <button class="envelope ${l.ready ? 'ready' : ''}" ${l.ready ? `data-act="open-letter" data-id="${l.id}"` : 'disabled'}>
        <span class="seal">${esc((S.partner?.name || '·')[0])}</span>
        <p class="title">Carta de ${esc(P())}</p>
        <p class="meta">${l.ready ? 'Toca para abrirla' : `Sellada hasta el ${esc(fechaLarga(l.openAt))}`}</p>
      </button>`;
  };
  queueMicrotask(() => {
    received.filter(l => l.openedAt).forEach(l => seenLetters.add(l.id));
    localStorage.setItem('ed_seen', JSON.stringify([...seenLetters]));
  });
  return `
    <button class="btn btn-accent btn-block" data-act="compose" ${S.partner ? '' : 'disabled'}>${I.pen} Escribir una carta</button>
    <div class="section-head"><h2>Para ti</h2><span class="tiny">${received.length}</span></div>
    ${received.length ? `<div class="letters">${received.map(env).join('')}</div>` : `
      <div class="card empty"><h3>Todavía nada por aquí</h3><p class="small">Cuando ${esc(P())} te escriba, la carta llega sellada hasta el día que elija.</p></div>`}
    ${sent.length ? `<div class="section-head"><h2>Las que enviaste</h2><span class="tiny">${sent.length}</span></div>
      <div class="letters">${sent.map(env).join('')}</div>` : ''}`;
}

function viewReunion() {
  const r = S.reunion;
  if (!r || r.at < Date.now() - 86400000) return `
    <section class="card empty" style="padding:44px 24px">
      <h3 style="font-size:26px">¿Cuándo se vuelven a ver?</h3>
      <p class="small" style="margin:8px 0 20px">Marquen la fecha y los dos verán la misma cuenta regresiva.</p>
      <button class="btn btn-accent" data-act="edit-reunion">Marcar la fecha</button>
    </section>`;
  return `
    <section class="card count">
      <p class="label" style="justify-content:center">Para volver a vernos</p>
      <div style="margin-top:22px"><p class="num" data-cd="d">–</p><p class="unit" data-cd="u">días</p></div>
      <div class="clock">
        <div><b data-cd="h">–</b><span>horas</span></div>
        <div><b data-cd="m">–</b><span>min</span></div>
        <div><b data-cd="s">–</b><span>seg</span></div>
      </div>
      <div class="progress"><i data-cd="p" style="width:0"></i></div>
      <p class="when muted">${esc(fechaLarga(r.at))} · ${esc(hora(r.at))}</p>
      ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
    </section>
    <div style="text-align:center;margin-top:16px"><button class="link" data-act="edit-reunion">Cambiar fecha</button></div>`;
}

function tickCount() {
  const r = S?.reunion;
  const d = $('[data-cd="d"]');
  if (!r || !d) return;
  const left = Math.max(0, r.at - Date.now());
  const days = Math.floor(left / 864e5);
  d.textContent = left === 0 ? '¡Hoy!' : days;
  $('[data-cd="u"]').textContent = left === 0 ? 'ya están juntos' : days === 1 ? 'día' : 'días';
  $('[data-cd="h"]').textContent = Math.floor(left / 36e5) % 24;
  $('[data-cd="m"]').textContent = String(Math.floor(left / 6e4) % 60).padStart(2, '0');
  $('[data-cd="s"]').textContent = String(Math.floor(left / 1e3) % 60).padStart(2, '0');
  const set = r.setAt || S.createdAt;
  const total = Math.max(864e5, r.at - set);
  $('[data-cd="p"]').style.width = Math.min(100, 100 - (left / total) * 100) + '%';
}
setInterval(tickCount, 1000);

/* ---------- hojas ---------- */
function openSheet(html) {
  const sh = $('#sheet');
  sh.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grip"></div>${html}</div>`;
  requestAnimationFrame(() => requestAnimationFrame(() => sh.classList.add('open')));
}
function closeSheet() {
  const sh = $('#sheet');
  sh.classList.remove('open');
  setTimeout(() => { if (!sh.classList.contains('open')) sh.innerHTML = ''; render(); }, 420);
}

let letterWhen = 'week';
function composeSheet() {
  const opt = (k, l) => `<button type="button" class="chip" data-act="when" data-when="${k}" aria-pressed="${letterWhen === k}">${l}</button>`;
  const min = new Date(Date.now() + 36e5); min.setMinutes(min.getMinutes() - min.getTimezoneOffset());
  openSheet(`
    <form data-form="letter">
      <h2>Una carta para ${esc(P())}</h2>
      <p class="muted small">Llega sellada y solo se puede abrir el día que elijas.</p>
      <label class="field"><textarea class="textarea" name="body" maxlength="5000" style="min-height:200px;font-family:var(--serif);font-size:18px" placeholder="Querida/o…" data-draft="letter">${esc(draft.letter)}</textarea></label>
      <p class="field"><span>Se abre</span></p>
      <div class="chips">${opt('now', 'Cuando quiera')}${opt('tomorrow', 'Mañana')}${opt('week', 'En una semana')}${opt('reunion', 'El día que nos veamos')}${opt('custom', 'Otra fecha')}</div>
      <input class="input" type="datetime-local" name="custom" min="${min.toISOString().slice(0, 16)}" style="margin-top:10px;${letterWhen === 'custom' ? '' : 'display:none'}">
      <div class="row"><button type="button" class="btn btn-ghost" data-act="close">Guardar borrador</button><button class="btn btn-accent" type="submit">Sellar y enviar</button></div>
    </form>`);
}

function reunionSheet() {
  const r = S.reunion;
  let v = '';
  if (r) { const d = new Date(r.at); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); v = d.toISOString().slice(0, 16); }
  openSheet(`
    <form data-form="reunion">
      <h2>El reencuentro</h2>
      <p class="muted small">${esc(P())} verá la misma cuenta regresiva.</p>
      <label class="field"><span>Fecha y hora</span><input class="input" type="datetime-local" name="at" required value="${v}"></label>
      <label class="field"><span>Una nota (opcional)</span><input class="input" name="note" maxlength="80" placeholder="Llego en el vuelo de la tarde" value="${esc(r?.note || '')}"></label>
      <div class="row">${r ? '<button type="button" class="btn btn-ghost" data-act="clear-reunion">Quitar</button>' : ''}<button class="btn btn-accent" type="submit">Guardar</button></div>
    </form>`);
}

function settingsSheet() {
  openSheet(`
    <h2>Ajustes</h2>
    <div class="setting"><div><p>Código de su espacio</p><p class="tiny">Para entrar desde otro teléfono</p></div>
      <button class="btn btn-ghost" style="height:40px;letter-spacing:.15em" data-act="share-code">${esc(S.code)}</button></div>
    <div class="setting"><div><p>Avisos</p><p class="tiny">${S.me.pushOn ? 'Activados en este teléfono' : 'Desactivados'}</p></div>
      ${S.me.pushOn ? '<span class="tiny">✓</span>' : '<button class="btn btn-ghost" style="height:40px" data-act="push">Activar</button>'}</div>
    <div class="setting"><div><p>App en el inicio</p><p class="tiny">${standalone() ? 'Instalada' : 'Aún no instalada'}</p></div>
      ${standalone() ? '<span class="tiny">✓</span>' : '<button class="btn btn-ghost" style="height:40px" data-act="install">Instalar</button>'}</div>
    <div class="setting"><div><p>Sincronización</p><p class="tiny">${live ? 'En vivo con el servidor' : 'Reconectando…'} · v${esc((S.version || '').slice(0, 7))}</p></div>
      <button class="btn btn-ghost" style="height:40px" data-act="force-update">Buscar novedades</button></div>
    <div class="setting"><div><p>Salir en este teléfono</p><p class="tiny">Podrás volver a entrar con el código</p></div>
      <button class="btn btn-ghost" style="height:40px" data-act="logout">Salir</button></div>`);
}

/* ---------- acciones ---------- */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}
function gotTouch() {
  navigator.vibrate?.([30, 80, 30]);
  const b = $('.touch-btn'); if (b) { b.classList.remove('got'); void b.offsetWidth; b.classList.add('got'); }
  toast(`${P()} está pensando en ti`);
}
function logout(silent) {
  token = null; S = null;
  ['ed_token', 'ed_state', 'ed_tab'].forEach(k => localStorage.removeItem(k));
  es?.close(); es = null;
  onboard = { step: 'start', name: '', code: '' };
  if (!silent) closeSheet();
  render();
}
async function shareCode() {
  const text = `Entra a nuestro espacio en Entre dos con el código ${S.code}`;
  const data = { title: 'Entre dos', text, url: location.origin };
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(`${text}\n${location.origin}`); toast('Invitación copiada'); }
  } catch {}
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  switch (act) {
    case 'tab': tab = el.dataset.tab; showHistory = false; localStorage.setItem('ed_tab', tab); render.lastTab = null; render(); scrollTo({ top: 0 }); break;
    case 'ob': onboard.step = el.dataset.step; render(); break;
    case 'settings': settingsSheet(); break;
    case 'close': closeSheet(); break;
    case 'install': installSheet(); break;
    case 'hide-install': localStorage.setItem('ed_hide_install', '1'); render(); break;
    case 'push': enablePush(); break;
    case 'share-code': shareCode(); break;
    case 'history': showHistory = !showHistory; render(); break;
    case 'logout': if (confirm('¿Salir en este teléfono?')) logout(); break;
    case 'force-update': swReg?.update(); refresh(); toast('Estás en la última versión'); break;
    case 'touch': {
      el.classList.remove('sent'); void el.offsetWidth; el.classList.add('sent');
      navigator.vibrate?.(25);
      S.touch.lastOut = Date.now(); localStorage.setItem('ed_state', JSON.stringify(S));
      const st = $('.touch .status'); if (st) st.textContent = `Le llegó a ${P()}`;
      api('POST', '/api/touch').catch(err => toast(err.message));
      break;
    }
    case 'compose': composeSheet(); break;
    case 'when': {
      letterWhen = el.dataset.when;
      document.querySelectorAll('[data-act="when"]').forEach(c => c.setAttribute('aria-pressed', c === el));
      const c = $('[name="custom"]'); c.style.display = letterWhen === 'custom' ? '' : 'none';
      if (letterWhen === 'reunion' && !S.reunion) toast('Primero marquen la fecha en “Vernos”');
      break;
    }
    case 'open-letter': {
      el.disabled = true;
      try {
        const { body } = await api('POST', `/api/letters/${el.dataset.id}/open`);
        const l = S.letters.find(x => x.id === el.dataset.id);
        Object.assign(l, { body, openedAt: Date.now() });
        render();
      } catch (err) { toast(err.message); el.disabled = false; }
      break;
    }
    case 'edit-reunion': reunionSheet(); break;
    case 'clear-reunion': await api('PUT', '/api/reunion', { at: null }).catch(err => toast(err.message)); closeSheet(); refresh(); break;
  }
});

document.addEventListener('input', e => {
  const k = e.target.dataset?.draft;
  if (k) { draft[k] = e.target.value; localStorage.setItem('ed_draft_' + k, e.target.value); }
  if (e.target.name === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (e.target.name === 'name' && !token) onboard.name = e.target.value;
  if (e.target.name === 'code' && !token) onboard.code = e.target.value;
  if (e.target.tagName === 'TEXTAREA') { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px'; }
});
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches('textarea, input')) render(); }, 150));

document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const kind = f.dataset.form;
  const btn = f.querySelector('[type="submit"]');
  const fd = Object.fromEntries(new FormData(f));
  btn.disabled = true;
  try {
    if (kind === 'create' || kind === 'join') {
      const r = await api('POST', kind === 'create' ? '/api/couple' : '/api/join', { name: fd.name, code: fd.code });
      token = r.token; localStorage.setItem('ed_token', token);
      document.activeElement?.blur();
      await refresh(); connectStream(); syncPush();
      if (kind === 'join') toast(r.returning ? 'Bienvenido de vuelta. Está todo como lo dejaron.' : 'Listo. Ya están los dos.');
      return;
    }
    if (kind === 'answer') {
      S.question.mine = fd.text.trim();
      draft.answer = ''; localStorage.removeItem('ed_draft_answer');
      document.activeElement?.blur(); render();
      await api('POST', '/api/answer', { text: fd.text });
      refresh();
      return;
    }
    if (kind === 'letter') {
      const now = Date.now();
      const atStart = d => { d.setHours(8, 0, 0, 0); return d.getTime(); };
      const openAt = {
        now: () => now,
        tomorrow: () => atStart(new Date(now + 864e5)),
        week: () => atStart(new Date(now + 7 * 864e5)),
        reunion: () => S.reunion?.at,
        custom: () => fd.custom ? new Date(fd.custom).getTime() : null
      }[letterWhen]();
      if (!openAt) throw new Error(letterWhen === 'reunion' ? 'Primero marquen la fecha en “Vernos”' : 'Elige la fecha');
      await api('POST', '/api/letters', { body: fd.body, openAt });
      draft.letter = ''; localStorage.removeItem('ed_draft_letter');
      closeSheet(); toast('Carta sellada y enviada'); refresh();
      return;
    }
    if (kind === 'reunion') {
      await api('PUT', '/api/reunion', { at: new Date(fd.at).getTime(), note: fd.note });
      closeSheet(); toast('Fecha guardada'); refresh();
      return;
    }
  } catch (err) { toast(err.message); }
  finally { if (btn.isConnected) btn.disabled = false; }
});

/* ---------- arranque ---------- */
if (sessionStorage.getItem('ed_updated')) { sessionStorage.removeItem('ed_updated'); setTimeout(() => toast('Entre dos se actualizó'), 600); }
render();
setupSW().catch(() => {});
if (token) { refresh().then(syncPush); connectStream(); }
