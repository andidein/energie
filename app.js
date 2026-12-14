'use strict';

/* ───────────────────────── Grunddaten ───────────────────────── */

const PEOPLE = {
  chomik: { id: 'chomik', name: 'Chomik', emoji: '🐹', partner: 'monkey' },
  monkey: { id: 'monkey', name: 'Monkey', emoji: '🐵', partner: 'chomik' }
};
const ORDER = ['chomik', 'monkey'];

const CFG = window.ENERGIE_CONFIG || {};
const API = String(CFG.apiUrl || '').trim().replace(/\/+$/, '');
const DEMO = !API;
const LS = { me: 'energie.me', code: 'energie.code', demo: 'energie.demo' };

const S = {
  me: PEOPLE[localStorage.getItem(LS.me)] ? localStorage.getItem(LS.me) : null,
  code: localStorage.getItem(LS.code) || '',
  levels: { chomik: null, monkey: null },
  vapidPublicKey: null,
  loaded: false,
  draft: null,        // { level, note } – noch nicht geteilte Änderung
  dragging: false,
  saving: false,
  pushState: 'unknown' // install | unsupported | denied | off | on | demo
};

const $ = (sel, root = document) => root.querySelector(sel);

/* ───────────────────────── Hilfsfunktionen ───────────────────────── */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function isToday(ts) {
  return !!ts && new Date(ts).toDateString() === new Date().toDateString();
}

/** Eintrag einer Person, aber nur wenn er von heute ist. */
function todayEntry(person) {
  const e = S.levels[person];
  return e && isToday(e.updatedAt) ? e : null;
}

/** Aktueller Wert inkl. eigenem, noch nicht geteiltem Entwurf. */
function effectiveLevel(person) {
  if (person === S.me && S.draft && S.draft.level != null) return S.draft.level;
  const e = todayEntry(person);
  return e ? e.level : null;
}

function levelColor(level) {
  return `hsl(${Math.round(level * 1.15)}, 62%, 50%)`;
}

function timeLabel(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'gerade eben';
  if (mins < 60) return `vor ${mins} Min.`;
  return `heute, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
}

function levelWord(level) {
  if (level <= 15) return 'Akku leer';
  if (level <= 35) return 'ziemlich müde';
  if (level <= 60) return 'geht so';
  if (level <= 85) return 'gut drauf';
  return 'voller Energie';
}

/** Wer unterstützt wen? (gleiche Logik wie im Backend) */
function recommendation(c, m) {
  const C = PEOPLE.chomik, M = PEOPLE.monkey;
  if (c == null && m == null) return { icon: '☀️', text: 'Neuer Tag! Wie viel Energie habt ihr heute?' };
  if (c == null) return { icon: '⏳', text: `${M.name} hat eingetragen – ${C.emoji} ${C.name}, wie geht's dir heute?` };
  if (m == null) return { icon: '⏳', text: `${C.name} hat eingetragen – ${M.emoji} ${M.name}, wie geht's dir heute?` };
  if (c <= 30 && m <= 30) return { icon: '🪫', text: 'Beide im Sparmodus. Heute nur das Nötigste – der Haushalt darf warten, Pizza ist okay. 🍕' };
  const diff = c - m;
  if (Math.abs(diff) < 15) return { icon: '🤝', text: 'Ihr seid ähnlich fit – teilt euch Haushalt und die Kleine heute fair auf.' };
  const strong = diff > 0 ? C : M;
  const weak = diff > 0 ? M : C;
  if (Math.abs(diff) >= 40 || Math.min(c, m) <= 15) {
    return { icon: '💪', supporter: strong.id, text: `${strong.emoji} ${strong.name} übernimmt heute das meiste – Abendroutine mit der Kleinen und Haushalt. ${weak.name} braucht eine Pause. 💛` };
  }
  return { icon: '💪', supporter: strong.id, text: `${strong.emoji} ${strong.name} hat mehr Energie und übernimmt heute etwas mehr, z. B. das Zubettbringen.` };
}

function b64uToBytes(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

/* ───────────────────────── Server-Kommunikation ───────────────────────── */

class AuthError extends Error {}

async function api(path, body) {
  if (DEMO) return demoApi(path, body);
  let res;
  try {
    res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Household-Code': S.code },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
  } catch (e) {
    throw new Error('Keine Verbindung zum Server. Bist du online?');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new AuthError('Der Haushalts-Code stimmt nicht.');
  if (!res.ok) throw new Error(data.error || `Serverfehler (${res.status})`);
  return data;
}

/** Demo-Modus: alles bleibt im Browser, Partner bekommt einen Beispielwert. */
function demoApi(path, body) {
  let db;
  try { db = JSON.parse(localStorage.getItem(LS.demo)) || {}; } catch (e) { db = {}; }
  const partner = S.me ? PEOPLE[S.me].partner : 'monkey';
  if (!db[partner] || !isToday(db[partner].updatedAt)) {
    db[partner] = { level: 35, note: 'Die Kleine hat schlecht geschlafen 😴', updatedAt: Date.now() - 47 * 60000 };
  }
  if (path === '/api/level') db[body.person] = { level: body.level, note: body.note, updatedAt: Date.now() };
  localStorage.setItem(LS.demo, JSON.stringify(db));
  return Promise.resolve({ levels: { chomik: db.chomik || null, monkey: db.monkey || null }, vapidPublicKey: null });
}

function applyState(data) {
  S.levels = { chomik: data.levels?.chomik || null, monkey: data.levels?.monkey || null };
  if (data.vapidPublicKey) S.vapidPublicKey = data.vapidPublicKey;
  S.loaded = true;
}

async function refresh(force) {
  if (!S.me || (!force && (S.dragging || S.saving))) return;
  try {
    applyState(await api('/api/state'));
    showError('');
  } catch (e) {
    showError(e.message);
  }
  update();
}

async function share() {
  if (!S.draft || S.draft.level == null || S.saving) return;
  S.saving = true;
  update();
  try {
    const data = await api('/api/level', {
      person: S.me,
      level: S.draft.level,
      note: (S.draft.note || '').trim(),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone
    });
    applyState(data);
    S.draft = null;
    showError('');
    const p = PEOPLE[PEOPLE[S.me].partner];
    flash(DEMO ? 'Gespeichert ✓ (Demo)' : `Geteilt ✓ ${p.emoji} ${p.name} bekommt Bescheid`);
  } catch (e) {
    showError(e.message);
  } finally {
    S.saving = false;
    update();
  }
}

/* ───────────────────────── Push-Benachrichtigungen ───────────────────────── */

function detectPush() {
  if (DEMO) return 'demo';
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !standalone) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'off';
}

async function initPush() {
  S.pushState = detectPush();
  if (S.pushState !== 'off' || Notification.permission !== 'granted') return update();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      S.pushState = 'on';
      // Abo beim Server auffrischen (falls Person gewechselt oder Server neu)
      api('/api/subscribe', { person: S.me, subscription: sub.toJSON() }).catch(() => {});
    }
  } catch (e) { /* ignorieren */ }
  update();
}

async function enablePush() {
  // Muss direkt im Klick passieren (iOS-Vorgabe) – daher als Erstes.
  let perm;
  try { perm = await Notification.requestPermission(); } catch (e) { perm = Notification.permission; }
  if (perm !== 'granted') {
    S.pushState = perm === 'denied' ? 'denied' : 'off';
    return update();
  }
  try {
    if (!S.vapidPublicKey) await refresh(true);
    if (!S.vapidPublicKey) throw new Error('Server hat keinen Push-Schlüssel geliefert.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(S.vapidPublicKey) });
    }
    await api('/api/subscribe', { person: S.me, subscription: sub.toJSON() });
    S.pushState = 'on';
    flash('Benachrichtigungen aktiv 🔔');
  } catch (e) {
    const msg = 'Benachrichtigungen konnten nicht aktiviert werden: ' + e.message;
    showError(msg);
    update();
    return msg;
  }
  update();
  return null;
}

const PUSH_STATE_TEXT = {
  install: 'Die App wurde nicht über das Symbol am Home-Bildschirm geöffnet.',
  unsupported: 'Dieses Gerät unterstützt keine Benachrichtigungen (iOS 16.4 oder neuer nötig).',
  denied: 'Benachrichtigungen sind blockiert: iPhone-Einstellungen → Mitteilungen → Energie.',
  off: 'Benachrichtigungen sind auf diesem Gerät noch nicht aktiviert.',
  on: 'Benachrichtigungen sind auf diesem Gerät aktiv ✓',
  demo: 'Demo-Modus – keine Benachrichtigungen.',
  unknown: 'Status wird geprüft…'
};

function setStatus(msg) {
  const el = $('#set-status');
  if (el) el.textContent = msg;
}

async function testPush() {
  if (S.pushState !== 'on') {
    setStatus(PUSH_STATE_TEXT[S.pushState] + ' Tippe zuerst auf „Benachrichtigungen (neu) aktivieren“.');
    return;
  }
  setStatus('Sende Test…');
  try {
    const r = await api('/api/test-push', { person: S.me });
    const list = r.results || [];
    if (!list.length) {
      setStatus(`Für ${PEOPLE[S.me].name} ist auf dem Server kein Gerät registriert. Bitte „Benachrichtigungen (neu) aktivieren“ tippen.`);
    } else if (r.sent > 0) {
      setStatus(`Gesendet ✓ – Apple hat die Nachricht angenommen (${r.sent}/${list.length} Geräte). Kommt nichts an: Fokus / „Nicht stören“ prüfen und das iPhone kurz sperren.`);
    } else {
      setStatus('Apple hat abgelehnt: ' + list.map((x) => `${x.status || ''} ${x.reason || x.error || ''}`.trim()).join(' | '));
    }
  } catch (e) {
    setStatus('Fehler: ' + e.message);
  }
}

async function reenablePush() {
  setStatus('Aktiviere…');
  const err = await enablePush();
  setStatus(err || PUSH_STATE_TEXT[S.pushState] || '');
}

/* ───────────────────────── Oberfläche ───────────────────────── */

function render() {
  if (!S.me || (!DEMO && !S.code)) renderSetup();
  else renderMain();
}

function renderSetup() {
  let chosen = S.me;
  const app = $('#app');
  app.innerHTML = `
    <section class="setup">
      <div class="hero">🐹<span>⚡</span>🐵</div>
      <h1>Energie</h1>
      <p class="lead">Wer bist du?</p>
      <div class="who">
        ${ORDER.map((id) => `
          <button type="button" class="who-btn${chosen === id ? ' selected' : ''}" data-who="${id}">
            <span class="who-emoji">${PEOPLE[id].emoji}</span>${PEOPLE[id].name}
          </button>`).join('')}
      </div>
      ${DEMO ? '<p class="hint">Demo-Modus: Es ist noch kein Server eingetragen. Daten bleiben nur auf diesem Gerät.</p>' : `
      <label class="field">Haushalts-Code
        <input id="setup-code" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(S.code)}" placeholder="Euer gemeinsamer Code">
      </label>`}
      <button id="setup-go" class="primary" type="button" ${chosen ? '' : 'disabled'}>Los geht's</button>
      <p class="error" id="setup-error"></p>
    </section>`;

  app.querySelectorAll('.who-btn').forEach((btn) => btn.addEventListener('click', () => {
    chosen = btn.dataset.who;
    app.querySelectorAll('.who-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    $('#setup-go').disabled = false;
  }));

  $('#setup-go').addEventListener('click', async () => {
    const go = $('#setup-go');
    const err = $('#setup-error');
    const code = DEMO ? '' : $('#setup-code').value.trim();
    if (!DEMO && !code) { err.textContent = 'Bitte den Haushalts-Code eingeben.'; return; }
    S.me = chosen;
    S.code = code;
    go.disabled = true;
    go.textContent = 'Prüfe…';
    try {
      applyState(await api('/api/state'));
    } catch (e) {
      err.textContent = e.message;
      go.disabled = false;
      go.textContent = "Los geht's";
      return;
    }
    localStorage.setItem(LS.me, S.me);
    localStorage.setItem(LS.code, S.code);
    renderMain();
    initPush();
  });
}

function leverCard(id) {
  const p = PEOPLE[id];
  const mine = id === S.me;
  return `
    <article class="person${mine ? ' mine' : ''}" data-person="${id}">
      <div class="avatar" aria-hidden="true">${p.emoji}</div>
      <div class="name">${p.name}${mine ? ' <small>(du)</small>' : ''}</div>
      <div class="lever"${mine ? ' role="slider" tabindex="0" aria-label="Meine Energie" aria-valuemin="0" aria-valuemax="100"' : ''}>
        <div class="fill"></div>
        <div class="knob"></div>
        <div class="empty">?</div>
      </div>
      <div class="pct"></div>
      <div class="word"></div>
      <div class="when"></div>
      <div class="pnote"></div>
    </article>`;
}

function renderMain() {
  const me = PEOPLE[S.me];
  const partner = PEOPLE[me.partner];
  const own = todayEntry(S.me);
  $('#app').innerHTML = `
    <header class="top">
      <h1>Energie</h1>
      <button id="btn-settings" class="icon-btn" type="button" aria-label="Einstellungen">⚙️</button>
    </header>
    ${DEMO ? '<p class="notice">Demo-Modus – noch kein Server verbunden.</p>' : ''}
    <section id="rec" class="rec">
      <span class="rec-icon"></span>
      <p class="rec-text"></p>
    </section>
    <section class="levers">${ORDER.map(leverCard).join('')}</section>
    <section class="compose">
      <label for="note" class="small-label">Notiz für ${partner.name} (optional)</label>
      <input id="note" type="text" maxlength="140" enterkeyhint="send" placeholder="z. B. schlecht geschlafen 😴" value="${esc(own ? own.note : '')}">
      <button id="btn-share" class="primary" type="button"></button>
      <p id="note-hint" class="tiny"></p>
      <p id="status" class="status"></p>
    </section>
    <section id="push-card" class="card push" hidden></section>
    <p id="error" class="error"></p>
    ${settingsDialog()}`;

  bindLever();
  $('#note').addEventListener('input', (e) => {
    if (!S.draft) S.draft = { level: effectiveLevel(S.me), note: '' };
    S.draft.note = e.target.value;
    update();
  });
  $('#note').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); share(); }
  });
  $('#btn-share').addEventListener('click', share);
  $('#btn-settings').addEventListener('click', openSettings);
  update();
}

function bindLever() {
  const lever = $(`.person[data-person="${S.me}"] .lever`);
  const setFromPointer = (e) => {
    const r = lever.getBoundingClientRect();
    const raw = ((r.bottom - e.clientY) / r.height) * 100;
    setDraftLevel(Math.round(Math.max(0, Math.min(100, raw)) / 5) * 5);
  };
  lever.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    lever.setPointerCapture(e.pointerId);
    S.dragging = true;
    lever.classList.add('active');
    setFromPointer(e);
  });
  lever.addEventListener('pointermove', (e) => { if (S.dragging) setFromPointer(e); });
  const stop = () => { S.dragging = false; lever.classList.remove('active'); };
  lever.addEventListener('pointerup', stop);
  lever.addEventListener('pointercancel', stop);
  lever.addEventListener('keydown', (e) => {
    const cur = effectiveLevel(S.me) ?? 50;
    const step = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 20, PageDown: -20 }[e.key];
    if (step) { e.preventDefault(); setDraftLevel(Math.max(0, Math.min(100, cur + step))); }
  });
}

function setDraftLevel(level) {
  if (!S.draft) S.draft = { level, note: $('#note') ? $('#note').value : '' };
  if (S.draft.level === level) return;
  S.draft.level = level;
  update();
}

/** Aktualisiert die Anzeige, ohne das Layout neu aufzubauen. */
function update() {
  if (!$('.levers')) return;

  for (const id of ORDER) {
    const card = $(`.person[data-person="${id}"]`);
    const level = effectiveLevel(id);
    const entry = todayEntry(id);
    const has = level != null;
    card.classList.toggle('unset', !has);
    card.querySelector('.fill').style.height = has ? `${level}%` : '0%';
    card.querySelector('.fill').style.background = has ? levelColor(level) : 'transparent';
    card.querySelector('.knob').style.bottom = has ? `calc(${level}% - 7px)` : '-7px';
    card.querySelector('.pct').textContent = has ? `${level} %` : '–';
    card.querySelector('.word').textContent = has ? levelWord(level) : '';
    const lever = card.querySelector('.lever');
    if (id === S.me) {
      lever.setAttribute('aria-valuenow', has ? level : 0);
      card.querySelector('.when').textContent = S.draft ? 'noch nicht geteilt' : entry ? timeLabel(entry.updatedAt) : 'Hebel ziehen ↕';
    } else {
      card.querySelector('.when').textContent = entry ? timeLabel(entry.updatedAt) : S.loaded ? 'heute noch nichts' : 'lädt…';
    }
    // Notiz so anzeigen, wie der/die andere sie sieht (eigene: zuletzt geteilte)
    card.querySelector('.pnote').textContent = entry && entry.note ? `„${entry.note}“` : '';
  }

  const rec = recommendation(effectiveLevel('chomik'), effectiveLevel('monkey'));
  $('#rec .rec-icon').textContent = rec.icon;
  $('#rec .rec-text').textContent = rec.text;
  document.querySelectorAll('.person').forEach((c) => c.classList.toggle('supporter', c.dataset.person === rec.supporter));

  // Notizfeld mit der zuletzt geteilten Notiz füllen (solange nicht bearbeitet wird)
  const noteInput = $('#note');
  if (!S.draft && document.activeElement !== noteInput) {
    const own = todayEntry(S.me);
    noteInput.value = own && own.note ? own.note : '';
  }

  const btn = $('#btn-share');
  const partner = PEOPLE[PEOPLE[S.me].partner];
  const ready = S.draft && S.draft.level != null;
  const done = !ready && !S.saving && !!todayEntry(S.me);
  btn.disabled = !ready || S.saving;
  btn.classList.toggle('done', done);
  btn.textContent = S.saving ? 'Wird geteilt…'
    : done ? `✓ ${partner.name} sieht deinen Stand`
    : !ready ? 'Erst den Hebel einstellen'
    : `Mit ${partner.name} teilen ${partner.emoji}`;
  $('#note-hint').textContent = done ? 'Hebel bewegen oder Notiz ändern, um neu zu teilen.' : '';

  renderPushCard();
}

function renderPushCard() {
  const card = $('#push-card');
  const partner = PEOPLE[PEOPLE[S.me].partner];
  const html = {
    install: `<p>📲 <b>Für Benachrichtigungen:</b> In Safari unten auf <b>Teilen</b> (□↑) tippen → <b>„Zum Home-Bildschirm“</b>. Dann die App über das neue Symbol öffnen.</p>`,
    denied: `<p>🔕 Benachrichtigungen sind blockiert. Du kannst sie in den iPhone-<b>Einstellungen → Mitteilungen → Energie</b> wieder erlauben.</p>`,
    off: `<p>🔔 Bekomme Bescheid, wenn ${partner.emoji} ${partner.name} etwas teilt.</p><button id="btn-push" class="secondary" type="button">Benachrichtigungen aktivieren</button>`
  }[S.pushState];
  card.hidden = !html;
  if (!html) return;
  if (card.dataset.state !== S.pushState) {
    card.innerHTML = html;
    card.dataset.state = S.pushState;
    const b = $('#btn-push');
    if (b) b.addEventListener('click', enablePush);
  }
}

/* ───────────────────────── Einstellungen ───────────────────────── */

function settingsDialog() {
  return `
    <dialog id="settings">
      <form method="dialog">
        <h2>Einstellungen</h2>
        <p class="small-label">Ich bin</p>
        <div class="who small">
          ${ORDER.map((id) => `
            <label class="who-btn"><input type="radio" name="who" value="${id}" ${S.me === id ? 'checked' : ''}>
              <span class="who-emoji">${PEOPLE[id].emoji}</span>${PEOPLE[id].name}</label>`).join('')}
        </div>
        ${DEMO ? '' : `
        <label class="field">Haushalts-Code
          <input id="set-code" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(S.code)}">
        </label>
        <button id="btn-test" class="secondary" type="button">🔔 Test-Benachrichtigung an mich</button>
        <button id="btn-repush" class="secondary" type="button">Benachrichtigungen (neu) aktivieren</button>
        <p id="set-status" class="set-status"></p>`}
        <p class="tiny">${DEMO ? 'Demo-Modus' : 'Verbunden mit ' + esc(API.replace(/^https?:\/\//, ''))}</p>
        <div class="dialog-actions">
          <button value="cancel" class="secondary" type="submit">Abbrechen</button>
          <button value="save" class="primary" type="submit">Speichern</button>
        </div>
      </form>
    </dialog>`;
}

function openSettings() {
  const dlg = $('#settings');
  const t = $('#btn-test');
  if (t) t.onclick = testPush;
  const rp = $('#btn-repush');
  if (rp) {
    rp.onclick = reenablePush;
    rp.hidden = ['install', 'unsupported', 'demo'].includes(S.pushState);
  }
  setStatus(PUSH_STATE_TEXT[S.pushState] || '');
  dlg.onclose = () => {
    if (dlg.returnValue !== 'save') return renderMain();
    const who = dlg.querySelector('input[name="who"]:checked').value;
    const code = DEMO ? '' : $('#set-code').value.trim();
    const changed = who !== S.me;
    S.me = who;
    if (code) S.code = code;
    localStorage.setItem(LS.me, S.me);
    localStorage.setItem(LS.code, S.code);
    S.draft = null;
    renderMain();
    refresh(true);
    if (changed && S.pushState === 'on') initPush();
  };
  dlg.showModal();
}

/* ───────────────────────── Meldungen ───────────────────────── */

let flashTimer;
function flash(msg) {
  const el = $('#status');
  if (!el) return;
  el.textContent = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.textContent = ''; }, 4000);
}

function showError(msg) {
  const el = $('#error');
  if (el) el.textContent = msg || '';
}

/* ───────────────────────── Start ───────────────────────── */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
if (S.me && (DEMO || S.code)) {
  refresh(true);
  initPush();
}

setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
