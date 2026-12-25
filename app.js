/* Nudge: stop motion on your phone. Frames live in this phone's own storage (IndexedDB). */
(() => {
'use strict';
const VERSION = '1.0.0';
const $ = id => document.getElementById(id);
const SHAPES = { '4:3': [4, 3], '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1] };
const LONG_SIDE = 1280;
const CAPTURE_KEYS = new Set([' ', 'Spacebar', 'Enter', 'ArrowRight', 'ArrowDown', 'PageDown', 'AudioVolumeUp', 'AudioVolumeDown', 'VolumeUp', 'VolumeDown', 'MediaPlayPause', 'MediaTrackNext', 'Camera']);
const PLAY_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'MediaTrackPrevious']);

/* ---------------- storage ---------------- */
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('nudge', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('films', { keyPath: 'id' });
      d.createObjectStore('frames', { keyPath: 'id' }).createIndex('film', 'filmId');
      d.createObjectStore('music', { keyPath: 'filmId' });
    };
    r.onsuccess = () => { db = r.result; res(db); };
    r.onerror = () => rej(r.error);
  });
}
function req(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store);
    let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const dbGet = (st, k) => req(st, 'readonly', s => s.get(k));
const dbPut = (st, v) => req(st, 'readwrite', s => s.put(v));
const dbDel = (st, k) => req(st, 'readwrite', s => s.delete(k));
const dbAll = st => req(st, 'readonly', s => s.getAll());
const framesOf = filmId => req('frames', 'readonly', s => s.index('film').getAll(filmId));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------------- settings ---------------- */
const DEF = { onion: 40, ghost: 1, grid: false, sound: true, lock: true, facing: 'environment', interval: 3, seenHint: false };
let set = Object.assign({}, DEF);
try { Object.assign(set, JSON.parse(localStorage.getItem('nudge.settings') || '{}')); } catch (e) {}
const saveSet = () => { try { localStorage.setItem('nudge.settings', JSON.stringify(set)); } catch (e) {} };

/* ---------------- state ---------------- */
const S = {
  film: null, frames: new Map(), thumbURL: new Map(), fullURL: new Map(),
  sel: -1, undo: [], stream: null, camReady: false, timer: null, wake: null,
  capQueue: Promise.resolve(), lastCap: 0, pendingCaps: 0
};
window.Nudge = { S, version: VERSION };

/* ---------------- little helpers ---------------- */
let toastT;
function toast(msg, ms = 2200) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}
function fmtSec(s) { return s < 10 ? s.toFixed(1) + ' s' : Math.round(s) + ' s'; }
function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
function frameURL(id, kind) {
  const map = kind === 'thumb' ? S.thumbURL : S.fullURL;
  if (map.has(id)) return map.get(id);
  const f = S.frames.get(id); if (!f) return '';
  const u = URL.createObjectURL(kind === 'thumb' ? f.thumb : f.full); map.set(id, u); return u;
}
function revokeAll() {
  for (const u of S.thumbURL.values()) URL.revokeObjectURL(u);
  for (const u of S.fullURL.values()) URL.revokeObjectURL(u);
  S.thumbURL.clear(); S.fullURL.clear();
}
function show(id) { for (const s of ['home', 'studio']) $(s).hidden = s !== id; }
function setSeg(segId, attr, val) {
  for (const b of $(segId).querySelectorAll('button')) b.classList.toggle('on', b.dataset[attr] === String(val));
}
function onSeg(segId, attr, fn) {
  $(segId).addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    setSeg(segId, attr, b.dataset[attr]); fn(b.dataset[attr]);
  });
}
function setToggle(el, on) { el.setAttribute('aria-pressed', on ? 'true' : 'false'); }
const isOn = el => el.getAttribute('aria-pressed') === 'true';

/* ---------------- sounds ---------------- */
let actx;
function audio() {
  if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) actx = new AC(); }
  if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
function clickSound() {
  if (!set.sound) return; const a = audio(); if (!a) return;
  const t = a.currentTime;
  const len = Math.floor(a.sampleRate * 0.06); const buf = a.createBuffer(1, len, a.sampleRate); const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const n = a.createBufferSource(); n.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.8;
  const g = a.createGain(); g.gain.value = 0.5;
  n.connect(f).connect(g).connect(a.destination); n.start(t);
  const o = a.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(260, t + 0.08);
  const og = a.createGain(); og.gain.setValueAtTime(0.18, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  o.connect(og).connect(a.destination); o.start(t); o.stop(t + 0.12);
}
function beep(freq = 880) {
  if (!set.sound) return; const a = audio(); if (!a) return;
  const t = a.currentTime; const o = a.createOscillator(); o.frequency.value = freq;
  const g = a.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + 0.1);
}

/* ---------------- home ---------------- */
async function renderHome() {
  const films = (await dbAll('films')).sort((a, b) => b.updated - a.updated);
  const box = $('films'); box.textContent = '';
  $('emptyNote').hidden = films.length > 0;
  for (const [i, f] of films.entries()) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'film';
    b.style.setProperty('--tilt', ((i % 3) - 1) * 0.8 + 'deg');
    const th = document.createElement('div'); th.className = 'thumb';
    if (f.order.length) {
      const fr = await dbGet('frames', f.order[0]);
      if (fr) { const u = URL.createObjectURL(fr.thumb); th.style.backgroundImage = 'url(' + u + ')'; }
    } else th.textContent = 'No frames yet';
    const tape = document.createElement('div'); tape.className = 'tape';
    const meta = document.createElement('div'); meta.className = 'meta';
    const nm = document.createElement('div'); nm.className = 'name'; nm.textContent = f.name;
    const sub = document.createElement('div'); sub.className = 'sub';
    sub.textContent = plural(f.order.length, 'frame') + ' · ' + f.shape;
    meta.append(nm, sub); b.append(th, tape, meta);
    b.addEventListener('click', () => openFilm(f.id));
    box.append(b);
  }
}

/* ---------------- sheets ---------------- */
let openSheetId = null;
function openSheet(id) {
  closeSheets(); openSheetId = id; $('scrim').hidden = false; $(id).hidden = false;
}
function closeSheets() {
  if (openSheetId === 'exportSheet' && exporting) return;
  for (const s of document.querySelectorAll('.sheet')) s.hidden = true;
  $('scrim').hidden = true; openSheetId = null; stopPreview();
}
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheets(); });
$('scrim').addEventListener('click', closeSheets);

/* ---------------- new / rename / delete ---------------- */
let newShape = '4:3';
$('newBtn').addEventListener('click', async () => {
  const n = (await dbAll('films')).length + 1;
  $('newName').value = 'Film ' + n; newShape = '4:3'; setSeg('shapeSeg', 'shape', newShape);
  openSheet('newSheet');
});
onSeg('shapeSeg', 'shape', v => { newShape = v; });
$('createBtn').addEventListener('click', async () => {
  audio();
  const name = $('newName').value.trim() || 'My film';
  const f = { id: uid(), name, shape: newShape, fps: 12, order: [], created: Date.now(), updated: Date.now(),
    hold: 1, ping: false, smooth: true, title: false, music: 'none', musicVol: 80 };
  await dbPut('films', f); closeSheets(); openFilm(f.id);
});
$('filmName').addEventListener('click', () => { $('renName').value = S.film.name; openSheet('renameSheet'); });
$('renSave').addEventListener('click', async () => {
  S.film.name = $('renName').value.trim() || S.film.name; await saveFilm(); $('filmName').textContent = S.film.name; closeSheets();
});
$('deleteFilmBtn').addEventListener('click', async () => {
  if (!confirm('Delete "' + S.film.name + '" and all its frames? This can\'t be undone.')) return;
  const id = S.film.id; const frs = await framesOf(id);
  await req('frames', 'readwrite', s => { for (const f of frs) s.delete(f.id); });
  await dbDel('music', id); await dbDel('films', id);
  closeSheets(); leaveStudio();
});

/* ---------------- studio ---------------- */
async function openFilm(id) {
  const f = await dbGet('films', id); if (!f) return;
  S.film = f; S.undo = []; S.frames.clear(); revokeAll();
  const frs = await framesOf(id); const keep = new Set(f.order); const orphans = [];
  for (const r of frs) { if (keep.has(r.id)) S.frames.set(r.id, r); else orphans.push(r.id); }
  if (orphans.length) req('frames', 'readwrite', s => { for (const k of orphans) s.delete(k); });
  f.order = f.order.filter(k => S.frames.has(k));
  S.sel = f.order.length - 1;
  const [aw, ah] = SHAPES[f.shape];
  document.documentElement.style.setProperty('--ar', aw + '/' + ah);
  $('filmName').textContent = f.name;
  $('tapHint').classList.toggle('gone', set.seenHint && f.order.length > 0);
  show('studio'); fitViewfinder(); renderStudio(); startCamera(); keepAwake(true);
  try { document.activeElement && document.activeElement.blur(); } catch (e) {}
}
function leaveStudio() {
  stopTimer(); stopCamera(); keepAwake(false); revokeAll(); S.film = null; show('home'); renderHome();
}
$('backBtn').addEventListener('click', leaveStudio);

async function saveFilm() { S.film.updated = Date.now(); await dbPut('films', S.film); }

function fitViewfinder() {
  if (!S.film) return;
  const area = document.querySelector('.stage-area'); const vf = $('viewfinder');
  const [aw, ah] = SHAPES[S.film.shape];
  const r = area.getBoundingClientRect(); const W = r.width - 20, H = r.height;
  let w = W, h = W * ah / aw; if (h > H) { h = H; w = H * aw / ah; }
  vf.style.width = Math.floor(w) + 'px'; vf.style.height = Math.floor(h) + 'px';
}
window.addEventListener('resize', () => setTimeout(fitViewfinder, 60));

function renderStudio() {
  const f = S.film; const n = f.order.length;
  $('counter').textContent = plural(n, 'frame') + ' · ' + fmtSec(n / f.fps) + ' at ' + f.fps + ' fps';
  const tl = $('timeline'); tl.textContent = '';
  if (!n) { const e = document.createElement('div'); e.className = 'tl-empty'; e.textContent = 'Your frames will line up here.'; tl.append(e); }
  f.order.forEach((id, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tl-frame' + (i === S.sel ? ' sel' : '');
    b.style.backgroundImage = 'url(' + frameURL(id, 'thumb') + ')';
    b.setAttribute('aria-label', 'Frame ' + (i + 1));
    const s = document.createElement('span'); s.textContent = i + 1; b.append(s);
    b.addEventListener('click', () => { S.sel = i; renderStudio(); });
    tl.append(b);
  });
  const selEl = tl.querySelector('.sel'); if (selEl) selEl.scrollIntoView({ block: 'nearest', inline: 'center' });
  const has = n > 0 && S.sel >= 0;
  $('moveLeftBtn').disabled = !has || S.sel === 0; $('moveRightBtn').disabled = !has || S.sel >= n - 1;
  $('dupBtn').disabled = !has; $('delBtn').disabled = !has;
  $('undoBtn').disabled = !S.undo.length; $('playBtn').disabled = !n; $('exportBtn').disabled = !n;
  updateOnion();
}
function updateOnion() {
  const o1 = $('onion1'), o2 = $('onion2'); const f = S.film; const n = f.order.length;
  const at = S.sel >= 0 ? S.sel : 0;
  if (!n || set.onion <= 0) { o1.hidden = o2.hidden = true; return; }
  o1.src = frameURL(f.order[at], 'full'); o1.style.opacity = set.onion / 100; o1.hidden = false;
  if (set.ghost === 2 && at > 0) { o2.src = frameURL(f.order[at - 1], 'full'); o2.style.opacity = set.onion / 220; o2.hidden = false; }
  else o2.hidden = true;
  $('grid').hidden = !set.grid;
}

/* ---------------- camera ---------------- */
function camMsg(html, retry) {
  const m = $('camMsg'); m.hidden = !html; if (!html) return;
  m.innerHTML = '<div>' + html + (retry ? '<br><button type="button" class="clay orange" id="camRetry">Try again</button>' : '') + '</div>';
  const r = $('camRetry'); if (r) r.addEventListener('click', e => { e.stopPropagation(); startCamera(); });
}
async function startCamera() {
  stopCamera(); S.camReady = false;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    camMsg('This browser can\'t open the camera. On iPhone, use Safari, and open Nudge from its https web address.'); return;
  }
  camMsg('');
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: { ideal: set.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    camMsg(e && e.name === 'NotAllowedError'
      ? 'Nudge needs the camera to take frames.<br>On iPhone: Settings, Safari, Camera, Allow. Then tap Try again.'
      : 'The camera didn\'t start (' + (e && e.name || 'error') + ').', true);
    return;
  }
  if (!S.film) { stopCamera(); return; }
  const v = $('cam'); v.srcObject = S.stream;
  try { await v.play(); } catch (e) {}
  if (!v.videoWidth) await new Promise(r => { v.onloadedmetadata = r; setTimeout(r, 2000); });
  S.camReady = true;
  setTimeout(applyLock, 1200);
}
function stopCamera() {
  if (S.stream) { for (const t of S.stream.getTracks()) t.stop(); }
  S.stream = null; S.camReady = false; $('cam').srcObject = null;
}
async function applyLock() {
  const note = $('lockNote');
  const t = S.stream && S.stream.getVideoTracks()[0]; if (!t) return;
  const caps = t.getCapabilities ? t.getCapabilities() : {}; const cur = t.getSettings ? t.getSettings() : {};
  const adv = []; const locked = [];
  const can = (k, m) => Array.isArray(caps[k]) && caps[k].includes(m);
  if (set.lock) {
    if (can('focusMode', 'manual') && cur.focusDistance != null) { adv.push({ focusMode: 'manual', focusDistance: cur.focusDistance }); locked.push('focus'); }
    else if (can('focusMode', 'single-shot')) { adv.push({ focusMode: 'single-shot' }); locked.push('focus'); }
    if (can('exposureMode', 'manual') && cur.exposureTime != null) { adv.push({ exposureMode: 'manual', exposureTime: cur.exposureTime }); locked.push('light'); }
    if (can('whiteBalanceMode', 'manual') && cur.colorTemperature != null) { adv.push({ whiteBalanceMode: 'manual', colorTemperature: cur.colorTemperature }); locked.push('colour'); }
  } else {
    for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode']) if (can(k, 'continuous')) adv.push({ [k]: 'continuous' });
  }
  let ok = true;
  if (adv.length) { try { await t.applyConstraints({ advanced: adv }); } catch (e) { ok = false; } }
  if (!set.lock) note.textContent = 'The camera adjusts on its own. Frames may flicker if the light changes.';
  else if (locked.length && ok) note.textContent = 'Locked: ' + locked.join(', ') + '. Frames should stay steady.';
  else note.textContent = 'This browser doesn\'t let web pages lock the camera (iPhone Safari doesn\'t). Use a lamp instead of window light, and leave "Smooth out flicker" on when you make the video.';
}

/* ---------------- capture ---------------- */
function capture(source) {
  if (!S.film || !S.camReady) { if (S.film) toast('The camera isn\'t ready yet'); return; }
  const now = performance.now(); if (now - S.lastCap < 220) return; S.lastCap = now;
  const v = $('cam'); const vw = v.videoWidth, vh = v.videoHeight; if (!vw || !vh) return;
  const [aw, ah] = SHAPES[S.film.shape]; const r = aw / ah;
  let cw, ch; if (vw / vh > r) { ch = vh; cw = vh * r; } else { cw = vw; ch = vw / r; }
  const cx = (vw - cw) / 2, cy = (vh - ch) / 2;
  let W, H; if (aw >= ah) { W = Math.min(LONG_SIDE, Math.round(cw)); H = W / r; } else { H = Math.min(LONG_SIDE, Math.round(ch)); W = H * r; }
  W = Math.round(W / 2) * 2; H = Math.round(H / 2) * 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d').drawImage(v, cx, cy, cw, ch, 0, 0, W, H);
  const th = document.createElement('canvas'); th.height = 120; th.width = Math.round(120 * r);
  th.getContext('2d').drawImage(c, 0, 0, th.width, th.height);
  // feedback right away; storing happens in order behind the scenes
  const fl = $('flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
  const sh = $('shutter'); sh.classList.add('snap'); setTimeout(() => sh.classList.remove('snap'), 120);
  clickSound();
  if (!set.seenHint) { set.seenHint = true; saveSet(); }
  $('tapHint').classList.add('gone');
  const film = S.film; S.pendingCaps++;
  S.capQueue = S.capQueue.then(async () => {
    try {
      const [full, thumb] = await Promise.all([toBlob(c, 0.9), toBlob(th, 0.72)]);
      const rec = { id: uid(), filmId: film.id, full, thumb, at: Date.now() };
      await dbPut('frames', rec);
      if (S.film !== film) return;
      S.frames.set(rec.id, rec);
      pushUndo();
      film.order.splice(S.sel + 1, 0, rec.id); S.sel++;
      await saveFilm(); renderStudio();
    } catch (e) {
      toast(/quota/i.test(e && (e.name + e.message)) ? 'Your phone\'s storage is full' : 'That frame didn\'t save');
    } finally { S.pendingCaps--; }
  });
}
function toBlob(c, q) { return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', q)); }
$('viewfinder').addEventListener('click', e => { if (e.target.closest('#camMsg')) return; capture('tap'); });
$('shutter').addEventListener('click', () => { if (S.timer) { stopTimer(); return; } capture('button'); });

/* ---------------- frame editing + undo ---------------- */
function pushUndo() { S.undo.push({ order: S.film.order.slice(), sel: S.sel }); if (S.undo.length > 60) S.undo.shift(); }
async function edit(fn) { pushUndo(); fn(S.film.order); await saveFilm(); renderStudio(); }
$('delBtn').addEventListener('click', () => edit(o => { o.splice(S.sel, 1); S.sel = Math.min(S.sel - 1, o.length - 1); if (S.sel < 0 && o.length) S.sel = 0; }));
$('dupBtn').addEventListener('click', () => edit(o => { o.splice(S.sel + 1, 0, o[S.sel]); S.sel++; }));
$('moveLeftBtn').addEventListener('click', () => edit(o => { const i = S.sel; [o[i - 1], o[i]] = [o[i], o[i - 1]]; S.sel--; }));
$('moveRightBtn').addEventListener('click', () => edit(o => { const i = S.sel; [o[i + 1], o[i]] = [o[i], o[i + 1]]; S.sel++; }));
$('undoBtn').addEventListener('click', undo);
async function undo() {
  const u = S.undo.pop(); if (!u) return;
  S.film.order = u.order; S.sel = u.sel; await saveFilm(); renderStudio(); toast('Undone', 900);
}

/* ---------------- settings sheet ---------------- */
function syncSettingsUI() {
  $('onionRange').value = set.onion; $('onionVal').textContent = set.onion + '%';
  setSeg('ghostSeg', 'ghost', set.ghost); setSeg('facingSeg', 'facing', set.facing);
  setToggle($('gridBtn'), set.grid); setToggle($('soundBtn'), set.sound); setToggle($('lockBtn'), set.lock);
}
$('settingsBtn').addEventListener('click', () => { syncSettingsUI(); openSheet('settingsSheet'); applyLock(); });
$('onionRange').addEventListener('input', e => { set.onion = +e.target.value; $('onionVal').textContent = set.onion + '%'; saveSet(); updateOnion(); });
onSeg('ghostSeg', 'ghost', v => { set.ghost = +v; saveSet(); updateOnion(); });
onSeg('facingSeg', 'facing', v => { set.facing = v; saveSet(); startCamera(); });
$('gridBtn').addEventListener('click', e => { set.grid = !set.grid; setToggle(e.currentTarget, set.grid); saveSet(); updateOnion(); });
$('soundBtn').addEventListener('click', e => { set.sound = !set.sound; setToggle(e.currentTarget, set.sound); saveSet(); });
$('lockBtn').addEventListener('click', e => { set.lock = !set.lock; setToggle(e.currentTarget, set.lock); saveSet(); applyLock(); });

/* ---------------- timer ---------------- */
$('timerBtn').addEventListener('click', () => {
  if (S.timer) { stopTimer(); return; }
  setSeg('intervalSeg', 'sec', set.interval); openSheet('timerSheet');
});
onSeg('intervalSeg', 'sec', v => { set.interval = +v; saveSet(); });
$('timerStartBtn').addEventListener('click', () => { audio(); closeSheets(); startTimer(set.interval); });
function startTimer(sec) {
  stopTimer();
  S.timer = { sec, next: performance.now() + sec * 1000, lastShown: -1 };
  $('shutter').classList.add('timing'); $('timerBtn').classList.add('on'); $('timerBadge').hidden = false;
  const tick = () => {
    if (!S.timer) return;
    const left = S.timer.next - performance.now();
    const shown = Math.max(1, Math.ceil(left / 1000));
    if (shown !== S.timer.lastShown) { $('timerBadge').textContent = shown; if (shown <= 3 && left > 150) beep(shown === 1 ? 1175 : 880); S.timer.lastShown = shown; }
    if (left <= 0) { capture('timer'); S.timer.next += S.timer.sec * 1000; S.timer.lastShown = -1; if (S.timer.next < performance.now()) S.timer.next = performance.now() + S.timer.sec * 1000; }
    S.timer.raf = setTimeout(tick, 50);
  };
  tick();
}
function stopTimer() {
  if (!S.timer) return; clearTimeout(S.timer.raf); S.timer = null;
  $('shutter').classList.remove('timing'); $('timerBtn').classList.remove('on'); $('timerBadge').hidden = true;
}

/* ---------------- keep the screen on ---------------- */
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !S.wake && document.visibilityState === 'visible') {
      S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; });
    } else if (!on && S.wake) { await S.wake.release(); S.wake = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { stopTimer(); return; }
  if (S.film && !$('studio').hidden) {
    keepAwake(true);
    const t = S.stream && S.stream.getVideoTracks()[0];
    if (!t || t.readyState === 'ended') startCamera();
  }
});

/* ---------------- playback ---------------- */
let play = null;
function sequence(order, ping) {
  const seq = order.map((id, i) => i);
  if (ping && order.length > 2) for (let i = order.length - 2; i > 0; i--) seq.push(i);
  return seq;
}
function openPlayer() {
  const f = S.film; if (!f.order.length) return;
  stopTimer();
  $('fpsRange').value = f.fps; $('fpsVal').textContent = f.fps + ' fps'; setToggle($('pingBtn'), !!f.ping);
  for (const id of new Set(f.order)) { const im = new Image(); im.src = frameURL(id, 'full'); } // warm the cache
  $('player').hidden = false;
  play = { i: 0, paused: false, t: performance.now() };
  $('pauseBtn').textContent = 'Pause';
  const step = () => {
    if (!play) return;
    const seq = sequence(f.order, f.ping);
    if (!play.paused) {
      const now = performance.now();
      if (now - play.t >= 1000 / f.fps) { play.t = now; play.i = (play.i + 1) % seq.length; }
    }
    const idx = seq[play.i % seq.length];
    const u = frameURL(f.order[idx], 'full'); const img = $('playImg'); if (img.getAttribute('src') !== u) img.src = u;
    $('playPos').textContent = (idx + 1) + ' / ' + f.order.length;
    $('playLen').textContent = fmtSec(seq.length / f.fps) + ' loop';
    play.raf = requestAnimationFrame(step);
  };
  step();
}
function closePlayer() { if (play) cancelAnimationFrame(play.raf); play = null; $('player').hidden = true; }
$('playBtn').addEventListener('click', openPlayer);
$('closePlayBtn').addEventListener('click', closePlayer);
$('pauseBtn').addEventListener('click', () => { if (!play) return; play.paused = !play.paused; $('pauseBtn').textContent = play.paused ? 'Play' : 'Pause'; });
$('fpsRange').addEventListener('input', e => { S.film.fps = +e.target.value; $('fpsVal').textContent = S.film.fps + ' fps'; });
$('fpsRange').addEventListener('change', async () => { await saveFilm(); renderStudio(); });
$('pingBtn').addEventListener('click', async e => { S.film.ping = !S.film.ping; setToggle(e.currentTarget, S.film.ping); await saveFilm(); });

/* ---------------- keys and remotes ---------------- */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (openSheetId) closeSheets(); else if (play) closePlayer(); return; }
  const tag = (e.target && e.target.tagName) || '';
  if ((tag === 'INPUT' && e.target.type !== 'range') || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { if (S.film && !openSheetId) { e.preventDefault(); undo(); } return; }
  if (!S.film || openSheetId || e.repeat) return;
  const cap = CAPTURE_KEYS.has(e.key), pl = PLAY_KEYS.has(e.key);
  if (!cap && !pl) return;
  e.preventDefault();
  if (play) { closePlayer(); return; }
  if (cap) capture('key'); else openPlayer();
});
// stop double-tap and pinch zoom on iPhone
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });

$('remoteHelpBtn').addEventListener('click', () => openSheet('helpSheet'));

/* ---------------- music ---------------- */
const midi = m => 440 * Math.pow(2, (m - 69) / 12);
function note(ctx, out, t, m, dur, vol, type) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = midi(m);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.02);
}
function knock(ctx, out, t, vol, freq) {
  const len = Math.floor(ctx.sampleRate * 0.05); const b = ctx.createBuffer(1, len, ctx.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const s = ctx.createBufferSource(); s.buffer = b;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 4;
  const g = ctx.createGain(); g.gain.value = vol; s.connect(f).connect(g).connect(out); s.start(t);
}
const TUNES = {
  // sneaky pizzicato in D minor
  tiptoe: { bpm: 112, steps: 32, play(ctx, out, s, t) {
    const bass = [50, 57, 53, 57, 50, 57, 53, 57, 48, 55, 52, 55, 49, 57, 52, 57];
    const mel = [74, 0, 0, 77, 0, 76, 74, 0, 72, 0, 0, 76, 0, 74, 73, 0, 69, 0, 0, 72, 0, 74, 0, 77, 76, 0, 74, 0, 73, 0, 0, 0];
    note(ctx, out, t, bass[s % 16] - 12, 0.22, 0.32, 'triangle');
    if (mel[s]) note(ctx, out, t, mel[s], 0.18, 0.16, 'square');
    if (s % 4 === 2) knock(ctx, out, t, 0.5, 1800);
  } },
  // bouncy oom-pah in C major
  romp: { bpm: 132, steps: 32, play(ctx, out, s, t) {
    const roots = [48, 43, 45, 41]; const fifths = [55, 50, 52, 48]; const chord = [[64, 67, 72], [62, 67, 71], [64, 69, 72], [65, 69, 72]];
    const bar = Math.floor(s / 8) % 4; const b8 = s % 8;
    if (b8 % 4 === 0) note(ctx, out, t, b8 === 0 ? roots[bar] : fifths[bar], 0.25, 0.4, 'triangle');
    if (b8 % 4 === 2) for (const m of chord[bar]) note(ctx, out, t, m, 0.12, 0.07, 'square');
    const mel = [72, 0, 76, 0, 79, 0, 76, 0, 74, 0, 71, 0, 74, 0, 79, 0, 76, 0, 72, 0, 69, 0, 72, 0, 77, 0, 76, 0, 74, 0, 72, 0];
    if (mel[s]) { note(ctx, out, t, mel[s] + 12, 0.3, 0.12, 'sine'); note(ctx, out, t, mel[s], 0.16, 0.08, 'triangle'); }
    if (b8 % 2 === 1) knock(ctx, out, t, 0.25, 6000);
  } }
};
async function renderTune(name, seconds) {
  const tune = TUNES[name]; const sr = 44100;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OAC(2, Math.ceil(sr * seconds), sr);
  const master = ctx.createGain(); master.gain.value = 0.8; master.connect(ctx.destination);
  const stepDur = 60 / tune.bpm / 2;
  for (let i = 0, t = 0.05; t < seconds; i++, t += stepDur) tune.play(ctx, master, i % tune.steps, t);
  return await ctx.startRendering();
}
let previewSrc = null;
function stopPreview() { if (previewSrc) { try { previewSrc.stop(); } catch (e) {} previewSrc = null; $('hearBtn').textContent = 'Listen'; } }
$('hearBtn').addEventListener('click', async () => {
  if (previewSrc) { stopPreview(); return; }
  const a = audio(); if (!a) return;
  const buf = await renderTune(S.film.music, 8);
  const s = a.createBufferSource(); s.buffer = buf; const g = a.createGain(); g.gain.value = S.film.musicVol / 100;
  s.connect(g).connect(a.destination); s.start(); previewSrc = s; $('hearBtn').textContent = 'Stop';
  s.onended = () => { if (previewSrc === s) stopPreview(); };
});

/* ---------------- export sheet ---------------- */
let exporting = false, cancelExport = false, lastVideo = null;
function expDuration() {
  const f = S.film; const n = sequence(f.order, f.ping).length;
  return n / f.fps + (+f.hold || 0) + (f.title ? 1.5 : 0);
}
async function syncExportUI() {
  const f = S.film;
  $('expFps').value = f.fps; $('expFpsVal').textContent = f.fps + ' fps';
  $('expLen').textContent = 'Your video will run about ' + fmtSec(expDuration()) + '.';
  setSeg('holdSeg', 'hold', f.hold); setToggle($('expPing'), !!f.ping); setToggle($('expSmooth'), f.smooth !== false); setToggle($('expTitle'), !!f.title);
  setSeg('musicSeg', 'music', f.music || 'none');
  const own = f.music === 'own'; const m = own ? await dbGet('music', f.id) : null;
  $('musicBtn').hidden = !own; $('musicBtn').textContent = m ? 'Pick another' : 'Pick a song';
  $('musicClear').hidden = !(own && m); $('musicName').textContent = own ? (m ? m.name : 'From the Files app') : '';
  $('hearBtn').hidden = !TUNES[f.music];
  $('musicVolRow').hidden = f.music === 'none' || !f.music; $('musicVol').value = f.musicVol; $('musicVolVal').textContent = f.musicVol + '%';
}
$('exportBtn').addEventListener('click', async () => {
  stopTimer(); await S.capQueue;
  $('expForm').hidden = false; $('expWork').hidden = true; $('expDone').hidden = true;
  await syncExportUI(); openSheet('exportSheet');
});
$('expFps').addEventListener('input', e => { S.film.fps = +e.target.value; $('expFpsVal').textContent = S.film.fps + ' fps'; $('expLen').textContent = 'Your video will run about ' + fmtSec(expDuration()) + '.'; });
$('expFps').addEventListener('change', () => { saveFilm(); renderStudio(); });
onSeg('holdSeg', 'hold', v => { S.film.hold = +v; saveFilm(); syncExportUI(); });
$('expPing').addEventListener('click', () => { S.film.ping = !S.film.ping; saveFilm(); syncExportUI(); });
$('expSmooth').addEventListener('click', () => { S.film.smooth = S.film.smooth === false; saveFilm(); syncExportUI(); });
$('expTitle').addEventListener('click', () => { S.film.title = !S.film.title; saveFilm(); syncExportUI(); });
onSeg('musicSeg', 'music', async v => { stopPreview(); S.film.music = v; await saveFilm(); await syncExportUI(); if (v === 'own' && !(await dbGet('music', S.film.id))) $('musicFile').click(); });
$('musicBtn').addEventListener('click', () => $('musicFile').click());
$('musicFile').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0]; e.target.value = ''; if (!file) return;
  await dbPut('music', { filmId: S.film.id, blob: file, name: file.name, type: file.type });
  S.film.music = 'own'; await saveFilm(); syncExportUI();
});
$('musicClear').addEventListener('click', async () => { await dbDel('music', S.film.id); S.film.music = 'none'; await saveFilm(); syncExportUI(); });
$('musicVol').addEventListener('input', e => { S.film.musicVol = +e.target.value; $('musicVolVal').textContent = S.film.musicVol + '%'; });
$('musicVol').addEventListener('change', () => saveFilm());
$('expCancel').addEventListener('click', () => { cancelExport = true; });
$('makeBtn').addEventListener('click', () => { const a = audio(); makeVideo(a); });

function pickMime(withAudio) {
  if (!window.MediaRecorder) return null;
  const list = withAudio
    ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const m of list) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {} }
  return null;
}
async function decode(blob) {
  if (window.createImageBitmap) { try { return await createImageBitmap(blob); } catch (e) {} }
  const u = URL.createObjectURL(blob); const im = new Image(); im.src = u;
  try { await im.decode(); } catch (e) { await new Promise(r => { im.onload = r; im.onerror = r; }); }
  URL.revokeObjectURL(u); return im;
}
function lumOf(img) {
  const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 24, 24); const d = x.getImageData(0, 0, 24, 24).data; let s = 0;
  for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return s / (d.length / 4);
}
function drawFrame(ctx, img, gain, W, H) {
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(img, 0, 0, W, H);
  if (gain < 0.995) { const v = Math.round(255 * gain); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; ctx.fillRect(0, 0, W, H); }
  else if (gain > 1.005) { const v = Math.round(255 * (1 - 1 / gain)); ctx.globalCompositeOperation = 'color-dodge'; ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; ctx.fillRect(0, 0, W, H); }
  ctx.globalCompositeOperation = 'source-over';
}
function drawTitle(ctx, W, H, name, k) {
  ctx.fillStyle = 'rgba(16,24,19,' + (0.62 * k) + ')'; ctx.fillRect(0, 0, W, H);
  let size = Math.round(Math.min(W, H) * 0.13);
  ctx.font = '900 ' + size + 'px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
  while (ctx.measureText(name).width > W * 0.8 && size > 12) { size -= 2; ctx.font = '900 ' + size + 'px ui-rounded, "SF Pro Rounded", system-ui, sans-serif'; }
  const tw = ctx.measureText(name).width; const ph = size * 1.5, pw = tw + size * 1.2;
  const x = W / 2, y = H / 2;
  ctx.globalAlpha = k;
  ctx.fillStyle = '#a8461a'; roundRect(ctx, x - pw / 2, y - ph / 2 + size * 0.1, pw, ph, ph / 2); ctx.fill();
  ctx.fillStyle = '#e8692b'; roundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2); ctx.fill();
  ctx.fillStyle = '#fff8ee'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, x, y + size * 0.04);
  ctx.globalAlpha = 1;
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

async function makeVideo(a) {
  const f = S.film; if (!f || !f.order.length || exporting) return;
  const st = $('expStatus'), bar = $('expBar');
  const work = $('work');
  const music = f.music && f.music !== 'none' ? f.music : null;
  const mime = pickMime(!!music && !!a);
  if (!mime || !work.captureStream) {
    $('expForm').hidden = true; $('expDone').hidden = false; $('expVideo').hidden = true; $('shareBtn').hidden = true;
    $('expInfo').textContent = 'This browser can\'t record video. You can still save the frames as photos and put them together in another app.';
    return;
  }
  exporting = true; cancelExport = false;
  $('expForm').hidden = true; $('expWork').hidden = false; $('expDone').hidden = true;
  const prog = p => { bar.style.width = Math.round(p * 100) + '%'; };
  try {
    st.textContent = 'Reading your frames…'; prog(0);
    const first = await decode(S.frames.get(f.order[0]).full);
    const W = (first.width || first.naturalWidth), H = (first.height || first.naturalHeight);
    work.width = W; work.height = H; const ctx = work.getContext('2d');
    // pass 1: brightness of each frame, to smooth out flicker
    const gains = f.order.map(() => 1);
    if (f.smooth !== false && f.order.length > 2) {
      const lum = []; const cache = new Map();
      for (let i = 0; i < f.order.length; i++) {
        if (cancelExport) throw new Error('cancel');
        const id = f.order[i];
        if (!cache.has(id)) { const im = i === 0 ? first : await decode(S.frames.get(id).full); cache.set(id, lumOf(im)); if (im.close && im !== first) im.close(); }
        lum.push(cache.get(id)); prog(0.25 * (i + 1) / f.order.length);
      }
      for (let i = 0; i < lum.length; i++) {
        let s = 0, n = 0; for (let j = Math.max(0, i - 3); j <= Math.min(lum.length - 1, i + 3); j++) { s += lum[j]; n++; }
        gains[i] = lum[i] > 4 ? Math.min(1.18, Math.max(0.85, (s / n) / lum[i])) : 1;
      }
    }
    // the plan: title card, frames, hold on the last one
    const seq = sequence(f.order, f.ping); const fd = 1 / f.fps;
    const titleDur = f.title ? 1.5 : 0; const hold = +f.hold || 0;
    const total = titleDur + seq.length * fd + hold;
    // music
    let audioBuf = null;
    if (music && a) {
      st.textContent = 'Getting the music ready…';
      if (TUNES[music]) audioBuf = await renderTune(music, total + 0.5);
      else { const m = await dbGet('music', f.id); if (m) { try { audioBuf = await a.decodeAudioData(await m.blob.arrayBuffer()); } catch (e) { toast('That song couldn\'t be read, so the video has no music'); } } }
    }
    const vstream = work.captureStream(30);
    const tracks = vstream.getVideoTracks().slice(); let src = null, gainNode = null;
    if (audioBuf) {
      const dest = a.createMediaStreamDestination();
      src = a.createBufferSource(); src.buffer = audioBuf; gainNode = a.createGain();
      src.connect(gainNode).connect(dest); tracks.push(dest.stream.getAudioTracks()[0]);
    }
    const useMime = audioBuf ? mime : pickMime(false);
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: useMime, videoBitsPerSecond: 8000000 });
    const chunks = []; rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise(r => { rec.onstop = r; });
    // bitmaps for the next few frames, decoded just ahead of time
    const bm = new Map();
    const want = async pos => { const id = f.order[seq[pos]]; if (pos >= seq.length || bm.has(id)) return; bm.set(id, decode(S.frames.get(id).full)); };
    for (let p = 0; p < Math.min(6, seq.length); p++) want(p);
    const img0 = await bm.get(f.order[seq[0]]);
    drawFrame(ctx, img0, gains[seq[0]], W, H); if (f.title) drawTitle(ctx, W, H, f.name, 1);
    st.textContent = 'Recording your film…';
    rec.start(1000);
    const t0 = performance.now();
    if (src) {
      const now = a.currentTime; const vol = f.musicVol / 100;
      gainNode.gain.setValueAtTime(vol, now); gainNode.gain.setValueAtTime(vol, now + Math.max(0, total - 0.9));
      gainNode.gain.linearRampToValueAtTime(0.0001, now + total); src.start(now);
    }
    let lastImg = img0, lastPos = -1;
    await new Promise((resolve, reject) => {
      const tick = async () => {
        if (cancelExport) { reject(new Error('cancel')); return; }
        const el = (performance.now() - t0) / 1000;
        if (el >= total + 0.12) { resolve(); return; }
        prog(0.25 + 0.75 * Math.min(1, el / total));
        let pos = el < titleDur ? 0 : Math.min(seq.length - 1, Math.floor((el - titleDur) / fd));
        if (pos !== lastPos) {
          const id = f.order[seq[pos]];
          if (!bm.has(id)) want(pos);
          lastImg = await bm.get(id); lastPos = pos;
          for (let p = pos + 1; p < pos + 6; p++) want(p);
          // let go of frames that are done, unless they come round again (back and forth)
          const ahead = new Set(); for (let p = pos; p < seq.length; p++) ahead.add(f.order[seq[p]]);
          for (const [k, v] of bm) { if (!ahead.has(k)) { v.then(im => im.close && im.close()); bm.delete(k); } }
        }
        drawFrame(ctx, lastImg, gains[seq[pos]], W, H);
        if (el < titleDur) drawTitle(ctx, W, H, f.name, Math.min(1, (titleDur - el) / 0.4));
        setTimeout(tick, 1000 / 30);
      };
      tick();
    });
    rec.stop(); if (src) { try { src.stop(); } catch (e) {} }
    await stopped; for (const t of tracks) t.stop();
    for (const v of bm.values()) v.then(im => im.close && im.close());
    const type = useMime.split(';')[0];
    const blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error('empty');
    if (lastVideo) URL.revokeObjectURL(lastVideo.url);
    lastVideo = { blob, url: URL.createObjectURL(blob), ext: type.includes('mp4') ? 'mp4' : 'webm', type };
    const v = $('expVideo'); v.hidden = false; v.src = lastVideo.url; $('shareBtn').hidden = false;
    $('expInfo').textContent = fmtSec(total) + ' · ' + lastVideo.ext.toUpperCase() + ' · ' + (blob.size / 1048576).toFixed(1) + ' MB' +
      (lastVideo.ext === 'webm' ? ' (this browser makes WebM; iPhone Safari makes MP4)' : '');
    $('expWork').hidden = true; $('expDone').hidden = false; prog(1);
  } catch (e) {
    $('expWork').hidden = true; $('expForm').hidden = false;
    if (e && e.message !== 'cancel') toast('The video didn\'t finish. Keep Nudge open while it records, then try again.', 3500);
  } finally { exporting = false; }
}
function safeName(n) { return (n || 'film').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'film'; }
async function deliver(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$('shareBtn').addEventListener('click', () => { if (lastVideo) deliver(lastVideo.blob, safeName(S.film.name) + '.' + lastVideo.ext, S.film.name); });

/* ---------------- zip of frames (no compression, JPEGs are already small) ---------------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function makeZip(files) {
  const parts = [], central = []; let offset = 0; const enc = new TextEncoder();
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()); const name = enc.encode(f.name); const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true); central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  let csize = 0; for (const p of central) csize += p.byteLength;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
$('zipBtn').addEventListener('click', async () => {
  const f = S.film; toast('Packing ' + plural(f.order.length, 'frame') + '…');
  const files = f.order.map((id, i) => ({ name: safeName(f.name) + '_' + String(i + 1).padStart(4, '0') + '.jpg', blob: S.frames.get(id).full }));
  const zip = await makeZip(files); deliver(zip, safeName(f.name) + '-frames.zip', f.name);
});

/* ---------------- start ---------------- */
$('ver').textContent = 'Nudge ' + VERSION;
openDB().then(renderHome).catch(() => { $('emptyNote').hidden = false; toast('This browser won\'t let Nudge save frames.'); });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
