import { Engine } from './engine.js';
import { decodeFile, resizeArea, fitDims, isSupported, isRawName, ACCEPT } from './raw.js';
import { LOOKS, bakeLook, parseCube, parseHald } from './looks.js';
import { renderItem, downloadBlob, saveToDir } from './export.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const DEFAULTS = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temp: 0, tint: 0, vibrance: 0, saturation: 0,
  look: '', lookMix: 100,
  sharpen: 20, grain: 0, grainSize: 50, vignette: 0,
  rot: 0, flipH: false,
};
const SYNC_KEYS = Object.keys(DEFAULTS).filter((k) => k !== 'rot' && k !== 'flipH');

// [clave, etiqueta, min, max, paso]
const SECTIONS = [
  { title: 'Luz', rows: [
    ['exposure', 'Exposición', -5, 5, 0.05], ['contrast', 'Contraste'], ['highlights', 'Luces'],
    ['shadows', 'Sombras'], ['whites', 'Blancos'], ['blacks', 'Negros']] },
  { title: 'Color', rows: [
    ['temp', 'Temperatura'], ['tint', 'Matiz'], ['vibrance', 'Intensidad'], ['saturation', 'Saturación']] },
  { title: 'Película / LUT', look: true, rows: [['lookMix', 'Cantidad', 0, 100, 1]] },
  { title: 'Detalle y efectos', rows: [
    ['sharpen', 'Nitidez', 0, 100, 1], ['grain', 'Grano', 0, 100, 1],
    ['grainSize', 'Tamaño grano', 0, 100, 1], ['vignette', 'Viñeteado']] },
];

const PROXY_MAX = 2560;   // lado largo de la vista previa de trabajo
const THUMB_SRC = 360;
const PROXY_CACHE = 5;
const BG = [0.11, 0.11, 0.11];
const PRESET_KEY = 'reveladoraw.presets';

const canvas = $('gl');
let engine;
try {
  engine = new Engine(canvas);
} catch (e) {
  $('empty').querySelector('.drop').innerHTML = `<h1>No se puede iniciar</h1><p>${e.message}</p>`;
  throw e;
}

const state = {
  items: [], activeId: 0, selected: new Set(), anchor: 0,
  main: null, mainFor: 0, mainFull: false, fullLoading: 0,
  view: { mode: 'fit', scale: 1, cx: 0, cy: 0 },
  before: false, clipboard: null, userLuts: [], exporting: false, cancel: false,
};
let uid = 0, activeToken = 0, rafPending = false;
const lru = [];
const rows = {};
const lookCards = new Map();

const byId = (id) => state.items.find((i) => i.id === id);
const active = () => byId(state.activeId);
const odims = (it) => (it.settings.rot & 1 ? [it.fullH, it.fullW] : [it.fullW, it.fullH]);
const isEdited = (s) => Object.keys(DEFAULTS).some((k) => s[k] !== DEFAULTS[k]);
const lookName = (id) => (LOOKS.find((l) => l.id === id) || state.userLuts.find((l) => l.id === id) || {}).name || '';

// ---------- avisos ----------
let toastTimer = 0;
function toast(msg, err) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false; t.classList.toggle('err', !!err);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 2600);
}
const setStatus = (msg) => { $('status').textContent = msg || ''; };

// ---------- importacion ----------
function addFiles(fileList) {
  const all = [...fileList];
  const luts = all.filter((f) => /\.cube$/i.test(f.name));
  if (luts.length) loadLuts(luts);
  const files = all.filter((f) => isSupported(f.name));
  if (!files.length) {
    if (!luts.length) toast('Ningún archivo compatible entre los seleccionados.', true);
    return;
  }
  $('empty').hidden = true;
  for (const file of files) {
    const it = {
      id: ++uid, file, name: file.name, raw: isRawName(file.name), status: 'loading', error: '',
      settings: { ...DEFAULTS }, proxy: null, thumbSrc: null, meta: null, fullW: 0, fullH: 0,
    };
    state.items.push(it);
    makeThumb(it);
    loadItem(it);
  }
  updateCount();
}

async function buildProxy(it) {
  const d = await decodeFile(it.file, { half: true });
  it.meta = d.meta;
  if (!it.fullW) { it.fullW = it.raw ? d.w * 2 : d.w; it.fullH = it.raw ? d.h * 2 : d.h; }
  const [pw, ph] = fitDims(d.w, d.h, PROXY_MAX);
  return { data: resizeArea(d.data, d.w, d.h, pw, ph), w: pw, h: ph };
}

function cacheProxy(it, p) {
  it.proxy = p;
  const i = lru.indexOf(it);
  if (i >= 0) lru.splice(i, 1);
  lru.unshift(it);
  for (let k = lru.length - 1; k >= 0 && lru.length > PROXY_CACHE; k--) {
    if (lru[k].id !== state.activeId) { lru[k].proxy = null; lru.splice(k, 1); }
  }
}

async function loadItem(it) {
  try {
    const p = await buildProxy(it);
    if (!state.items.includes(it)) return;
    const [tw, th] = fitDims(p.w, p.h, THUMB_SRC);
    it.thumbSrc = { data: resizeArea(p.data, p.w, p.h, tw, th), w: tw, h: th };
    it.status = 'ready';
    cacheProxy(it, p);
    it.el.classList.remove('loading');
    refreshThumb(it);
    if (!state.activeId) { state.selected = new Set([it.id]); state.anchor = it.id; setActive(it.id); }
  } catch (e) {
    console.error(e);
    it.status = 'error'; it.error = e.message || String(e);
    it.el.classList.remove('loading'); it.el.classList.add('error');
    it.el.title = `${it.name}: ${it.error}`;
    it.el.querySelector('canvas').remove();
    it.el.prepend(document.createTextNode('No se pudo leer'));
  }
}

// ---------- tira de fotos ----------
function makeThumb(it) {
  const b = el('button', 'thumb loading');
  b.type = 'button';
  b.title = it.name;
  const c = el('canvas'); c.width = 4; c.height = 4; c.hidden = true;
  const x = el('span', 'x', '×'); x.title = 'Quitar del lote';
  b.append(c, el('span', 'tname', it.name), x);
  b.addEventListener('click', (e) => {
    if (e.target === x) { removeItem(it); return; }
    if (it.status !== 'ready') return;
    if (e.shiftKey && state.anchor) {
      const a = state.items.findIndex((i) => i.id === state.anchor), z = state.items.indexOf(it);
      state.selected = new Set(state.items.slice(Math.min(a, z), Math.max(a, z) + 1).filter((i) => i.status === 'ready').map((i) => i.id));
    } else if (e.ctrlKey || e.metaKey) {
      if (state.selected.has(it.id) && state.selected.size > 1 && it.id !== state.activeId) { state.selected.delete(it.id); updateStrip(); return; }
      state.selected.add(it.id); state.anchor = it.id;
    } else {
      state.selected = new Set([it.id]); state.anchor = it.id;
    }
    setActive(it.id);
  });
  it.el = b; it.canvas = c;
  $('strip').append(b);
}

function updateStrip() {
  for (const it of state.items) {
    it.el.classList.toggle('active', it.id === state.activeId);
    it.el.classList.toggle('sel', state.selected.has(it.id));
    it.el.classList.toggle('edited', it.status === 'ready' && isEdited(it.settings));
  }
  updateCount();
}

function updateCount() {
  const n = state.items.length, s = state.selected.size;
  $('count').textContent = n ? `${n} ${n === 1 ? 'foto' : 'fotos'}${s > 1 ? ` · ${s} seleccionadas` : ''}` : '';
}

function refreshThumb(it) {
  if (!it.thumbSrc) return;
  const src = engine.createSource(it.thumbSrc.data, it.thumbSrc.w, it.thumbSrc.h);
  const odd = it.settings.rot & 1;
  const sw = odd ? it.thumbSrc.h : it.thumbSrc.w, sh = odd ? it.thumbSrc.w : it.thumbSrc.h;
  const th = 168, tw = Math.max(8, Math.round((th * sw) / sh));
  const px = engine.renderPixels(src, it.settings, tw, th, 0, th, 'u8', 0.3);
  engine.deleteSource(src);
  it.canvas.width = tw; it.canvas.height = th; it.canvas.hidden = false;
  it.canvas.getContext('2d').putImageData(new ImageData(px, tw, th), 0, 0);
  it.el.classList.toggle('edited', isEdited(it.settings));
}

function removeItem(it) {
  const i = state.items.indexOf(it);
  if (i < 0) return;
  state.items.splice(i, 1);
  state.selected.delete(it.id);
  it.el.remove();
  const k = lru.indexOf(it); if (k >= 0) lru.splice(k, 1);
  it.proxy = null; it.thumbSrc = null;
  if (it.id === state.activeId) {
    state.activeId = 0;
    const next = state.items.slice(i).concat(state.items.slice(0, i).reverse()).find((n) => n.status === 'ready');
    if (next) { state.selected = new Set([next.id]); setActive(next.id); }
    else { engine.deleteSource(state.main); state.main = null; state.mainFor = 0; syncControls(); updateMeta(); requestRender(); }
  }
  if (!state.items.length) $('empty').hidden = false;
  updateStrip();
}

// ---------- foto activa ----------
async function setActive(id) {
  const it = byId(id);
  if (!it || it.status !== 'ready') return;
  const changed = state.activeId !== id;
  state.activeId = id;
  const token = ++activeToken;
  updateStrip(); syncControls(); updateMeta();
  if (!changed && state.mainFor === id) return;
  it.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (!it.proxy) {
    setStatus(`Cargando ${it.name}…`);
    requestRender();
    try {
      const p = await buildProxy(it);
      cacheProxy(it, p);
    } catch (e) { toast(`No se pudo abrir ${it.name}: ${e.message}`, true); setStatus(''); return; }
    if (token !== activeToken) return;
  } else {
    cacheProxy(it, it.proxy);
  }
  engine.deleteSource(state.main);
  state.main = engine.createSource(it.proxy.data, it.proxy.w, it.proxy.h);
  state.mainFor = id;
  state.mainFull = it.proxy.w >= it.fullW;
  state.view.mode = 'fit';
  fitView();
  setStatus('');
  requestRender();
  scheduleLookThumbs(0);
}

async function loadFull(it) {
  if (state.fullLoading) return;
  state.fullLoading = it.id;
  setStatus('Cargando resolución completa…');
  try {
    const d = await decodeFile(it.file, { half: false });
    if (state.activeId !== it.id || state.mainFor !== it.id) return;
    if (Math.max(d.w, d.h) > engine.maxTex) { state.mainFull = true; return; }
    const k = d.w / it.fullW;
    state.view.scale /= k; state.view.cx *= k; state.view.cy *= k;
    it.fullW = d.w; it.fullH = d.h;
    engine.deleteSource(state.main);
    state.main = engine.createSource(d.data, d.w, d.h);
    state.mainFull = true;
    updateMeta();
  } catch (e) {
    state.mainFull = true;
    toast(`No se pudo cargar a resolución completa: ${e.message}`, true);
  } finally {
    state.fullLoading = 0;
    setStatus('');
    requestRender();
  }
}

// ---------- vista ----------
function fitScale(it) {
  const [ow, oh] = odims(it);
  return Math.min(canvas.width / ow, canvas.height / oh) * 0.965;
}
function fitView() {
  const it = active();
  if (!it) return;
  const [ow, oh] = odims(it);
  state.view.scale = fitScale(it); state.view.cx = ow / 2; state.view.cy = oh / 2;
}
function clampView(it) {
  const [ow, oh] = odims(it), v = state.view;
  v.cx = Math.min(ow, Math.max(0, v.cx)); v.cy = Math.min(oh, Math.max(0, v.cy));
}
function zoomAt(newScale, mx, my) {
  const it = active(); if (!it) return;
  const v = state.view, f = fitScale(it);
  newScale = Math.min(8, Math.max(f * 0.5, newScale));
  const ix = v.cx + (mx - canvas.width / 2) / v.scale, iy = v.cy + (my - canvas.height / 2) / v.scale;
  v.cx = ix - (mx - canvas.width / 2) / newScale; v.cy = iy - (my - canvas.height / 2) / newScale;
  v.scale = newScale; v.mode = 'free';
  clampView(it);
  requestRender();
}

function requestRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(render);
}

function render() {
  rafPending = false;
  const it = active();
  if (!it || !state.main || state.mainFor !== it.id) {
    engine.clear(BG); drawHisto(null); $('zoomLabel').textContent = '';
    return;
  }
  const [ow, oh] = odims(it), v = state.view;
  const rect = [canvas.width / 2 - v.cx * v.scale, canvas.height / 2 - v.cy * v.scale, ow * v.scale, oh * v.scale];
  const s = state.before ? { ...DEFAULTS, rot: it.settings.rot, flipH: it.settings.flipH } : it.settings;
  const detail = Math.min(1, Math.max(state.main.w, state.main.h) / Math.max(it.fullW, it.fullH));
  engine.renderCanvas(state.main, s, rect, detail, BG);
  $('zoomLabel').textContent = Math.round(v.scale * 100) + ' %';
  $('btnFit').classList.toggle('on', v.mode === 'fit');
  $('btn100').classList.toggle('on', Math.abs(v.scale - 1) < 0.005);

  const hw = 256, hh = Math.max(16, Math.min(256, Math.round((256 * oh) / ow)));
  drawHisto(engine.renderPixels(state.main, s, hw, hh, 0, hh, 'u8', detail));

  if (!state.mainFull && !state.fullLoading && v.scale > (state.main.w / it.fullW) * 1.15) loadFull(it);
}

const hcv = $('histo'), hcx = hcv.getContext('2d');
function drawHisto(px) {
  const W = hcv.width, H = hcv.height;
  hcx.globalCompositeOperation = 'source-over';
  hcx.fillStyle = '#0d0d0d'; hcx.fillRect(0, 0, W, H);
  if (!px) return;
  const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < px.length; i += 4) { bins[0][px[i]]++; bins[1][px[i + 1]]++; bins[2][px[i + 2]]++; }
  let mx = 1;
  for (const b of bins) for (let i = 2; i < 254; i++) if (b[i] > mx) mx = b[i];
  mx *= 1.08;
  hcx.globalCompositeOperation = 'lighter';
  const cols = ['#c23b36', '#2f9a48', '#3565c9'];
  for (let c = 0; c < 3; c++) {
    hcx.beginPath(); hcx.moveTo(0, H);
    for (let i = 0; i < 256; i++) hcx.lineTo((i / 255) * W, H - Math.min(1, bins[c][i] / mx) * (H - 6));
    hcx.lineTo(W, H); hcx.closePath();
    hcx.fillStyle = cols[c]; hcx.fill();
  }
}

function updateMeta() {
  const it = active(), m = it && it.meta;
  if (!it) { $('meta').innerHTML = '&nbsp;'; return; }
  const p = [];
  if (m && m.camera) p.push(m.camera);
  if (m && m.iso) p.push('ISO ' + Math.round(m.iso));
  if (m && m.aperture) p.push('f/' + (+m.aperture.toFixed(1)));
  if (m && m.shutter) p.push(m.shutter >= 1 ? (+m.shutter.toFixed(1)) + ' s' : '1/' + Math.round(1 / m.shutter) + ' s');
  if (m && m.focal) p.push(Math.round(m.focal) + ' mm');
  p.push(`${it.fullW}×${it.fullH}`);
  $('meta').textContent = p.join('  ·  ');
  $('meta').title = it.name;
}

// ---------- controles ----------
function fmt(key, v, min) {
  if (key === 'exposure') return (v > 0 ? '+' : '') + v.toFixed(2);
  return (min < 0 && v > 0 ? '+' : '') + Math.round(v);
}

function buildControls() {
  const root = $('controls');
  for (const sec of SECTIONS) {
    const box = el('div', 'sect');
    const h = el('h2', '', sec.title);
    if (sec.look) { const em = el('em'); em.id = 'lookName'; h.append(em); }
    box.append(h);
    for (const [key, label, min = -100, max = 100, step = 1] of sec.rows) {
      const row = el('div', 'row ' + key);
      const lab = el('label', '', label); lab.htmlFor = 'sl_' + key; lab.title = 'Doble clic para restablecer';
      const inp = el('input'); inp.type = 'range'; inp.id = 'sl_' + key; inp.min = min; inp.max = max; inp.step = step;
      const out = el('output');
      row.append(lab, inp, out);
      box.append(row);
      rows[key] = { row, inp, out, min };
      inp.addEventListener('input', () => setParam(key, +inp.value));
      const reset = () => { setParam(key, DEFAULTS[key]); syncControls(); };
      lab.addEventListener('dblclick', reset);
      inp.addEventListener('dblclick', reset);
    }
    root.append(box);
  }
  const tools = el('div', 'sect');
  tools.append(el('h2', '', 'Ajustes preestablecidos'));
  const bar = el('div', 'tools');
  const bReset = el('button', 'btn small', 'Restablecer foto'); bReset.type = 'button';
  bReset.onclick = () => { const it = active(); if (!it) return; Object.assign(it.settings, DEFAULTS); afterBulkChange([it]); };
  const bSave = el('button', 'btn small', 'Guardar como preset'); bSave.type = 'button';
  bSave.onclick = savePreset;
  bar.append(bReset, bSave);
  const list = el('div', 'presets'); list.id = 'presets';
  tools.append(bar, list, el('p', 'hint', 'Rueda: zoom · Arrastrar: mover · Doble clic: 100 % · ← →: cambiar de foto · \\: antes/después'));
  root.append(tools);
  renderPresets();
}

function setParam(key, val) {
  const it = active();
  if (!it) return;
  it.settings[key] = val;
  const r = rows[key];
  if (r) { r.out.textContent = fmt(key, val, r.min); r.row.classList.toggle('changed', val !== DEFAULTS[key]); }
  requestRender();
  scheduleThumb(it);
  scheduleLookThumbs(500);
}

function syncControls() {
  const it = active();
  const s = it ? it.settings : DEFAULTS;
  for (const key in rows) {
    const r = rows[key];
    r.inp.value = s[key]; r.inp.disabled = !it;
    r.out.textContent = fmt(key, s[key], r.min);
    r.row.classList.toggle('changed', s[key] !== DEFAULTS[key]);
  }
  const hasLook = !!(s.look && engine.hasLut(s.look));
  rows.lookMix.row.classList.toggle('disabled', !hasLook);
  $('lookName').textContent = hasLook ? lookName(s.look) : 'Ninguno';
  for (const [id, card] of lookCards) card.btn.classList.toggle('sel', id === (hasLook ? s.look : ''));
}

const thumbTimers = new Map();
function scheduleThumb(it) {
  clearTimeout(thumbTimers.get(it.id));
  thumbTimers.set(it.id, setTimeout(() => { thumbTimers.delete(it.id); if (state.items.includes(it)) refreshThumb(it); }, 220));
}

function afterBulkChange(items) {
  for (const it of items) refreshThumb(it);
  syncControls(); updateStrip(); requestRender(); scheduleLookThumbs(200);
}

// ---------- presets ----------
const loadPresets = () => { try { return JSON.parse(localStorage.getItem(PRESET_KEY)) || []; } catch { return []; } };
const storePresets = (p) => { try { localStorage.setItem(PRESET_KEY, JSON.stringify(p)); } catch { /* sin almacenamiento */ } };
function savePreset() {
  const it = active();
  if (!it) return;
  const name = (prompt('Nombre del preset:', lookName(it.settings.look) || 'Mi revelado') || '').trim();
  if (!name) return;
  const s = {}; for (const k of SYNC_KEYS) s[k] = it.settings[k];
  const all = loadPresets().filter((p) => p.name !== name);
  all.push({ name, settings: s });
  storePresets(all); renderPresets();
}
function renderPresets() {
  const list = $('presets'); list.textContent = '';
  for (const p of loadPresets()) {
    const row = el('div', 'preset');
    const b = el('button', 'btn small name', p.name); b.type = 'button'; b.title = 'Aplicar a las fotos seleccionadas';
    b.onclick = () => applySettings(p.settings, targets());
    const x = el('button', 'btn small x', '×'); x.type = 'button'; x.title = 'Borrar preset';
    x.onclick = () => { storePresets(loadPresets().filter((q) => q.name !== p.name)); renderPresets(); };
    row.append(b, x); list.append(row);
  }
}

function targets() {
  const sel = state.items.filter((i) => state.selected.has(i.id) && i.status === 'ready');
  const it = active();
  return sel.length ? sel : it ? [it] : [];
}
function applySettings(s, items) {
  if (!items.length) return;
  for (const it of items) for (const k of SYNC_KEYS) if (k in s) it.settings[k] = s[k];
  afterBulkChange(items);
}

// ---------- looks ----------
function ensureLuts() {
  for (const l of LOOKS) if (!engine.hasLut(l.id)) engine.setLut(l.id, bakeLook(l));
}

function lookCard(id, name, hint, removable) {
  const b = el('button', 'look'); b.type = 'button'; b.title = hint ? `${name} — ${hint}` : name;
  const c = el('canvas'); c.width = 168; c.height = 112;
  b.append(c, el('span', '', name));
  if (removable) {
    const x = el('span', 'del', '×'); x.title = 'Quitar LUT';
    b.append(x);
    x.addEventListener('click', (e) => { e.stopPropagation(); removeUserLut(id); });
  }
  b.addEventListener('click', () => {
    const it = active(); if (!it) return;
    ensureLuts();
    it.settings.look = id;
    syncControls(); requestRender(); scheduleThumb(it); updateStrip();
  });
  lookCards.set(id, { btn: b, canvas: c });
  return b;
}

function buildLooks() {
  const root = $('looks'); root.textContent = ''; lookCards.clear();
  const group = (title, cards) => {
    const g = el('div', 'look-group');
    if (title) g.append(el('h3', '', title));
    const grid = el('div', 'look-grid'); grid.append(...cards); g.append(grid); root.append(g);
  };
  group('', [lookCard('', 'Ninguno', 'Revelado neutro')]);
  if (state.userLuts.length) group('Mis LUTs', state.userLuts.map((l) => lookCard(l.id, l.name, 'LUT importado', true)));
  const seen = [];
  for (const l of LOOKS) if (!seen.includes(l.group)) seen.push(l.group);
  for (const g of seen) group(g, LOOKS.filter((l) => l.group === g).map((l) => lookCard(l.id, l.name, l.hint)));
  syncControls();
}

let lookTimer = 0;
function scheduleLookThumbs(ms) { clearTimeout(lookTimer); lookTimer = setTimeout(renderLookThumbs, ms); }
function renderLookThumbs() {
  const it = active();
  if (!it || !it.thumbSrc) return;
  ensureLuts();
  const t = it.thumbSrc, odd = it.settings.rot & 1;
  const sw = odd ? t.h : t.w, sh = odd ? t.w : t.h;
  const k = Math.max(168 / sw, 112 / sh);
  const w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k));
  const src = engine.createSource(t.data, t.w, t.h);
  for (const [id, card] of lookCards) {
    const px = engine.renderPixels(src, { ...it.settings, look: id, lookMix: 100, grain: 0 }, w, h, 0, h, 'u8', 0.3);
    card.canvas.width = w; card.canvas.height = h;
    card.canvas.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
  }
  engine.deleteSource(src);
}

async function loadLuts(files) {
  let last = '';
  for (const f of files) {
    try {
      const lut = /\.cube$/i.test(f.name) ? parseCube(await f.text()) : await parseHald(f);
      const name = f.name.replace(/\.[^.]+$/, '');
      const id = 'user:' + name;
      engine.setLut(id, lut);
      if (!state.userLuts.some((l) => l.id === id)) state.userLuts.push({ id, name });
      last = id;
    } catch (e) { toast(`${f.name}: ${e.message}`, true); }
  }
  if (!last) return;
  const it = active();
  if (it) { it.settings.look = last; scheduleThumb(it); }
  buildLooks(); requestRender(); scheduleLookThumbs(0);
}

function removeUserLut(id) {
  state.userLuts = state.userLuts.filter((l) => l.id !== id);
  const hit = state.items.filter((i) => i.settings.look === id);
  for (const it of hit) it.settings.look = '';
  buildLooks(); afterBulkChange(hit.filter((i) => i.status === 'ready'));
}

// ---------- exportacion ----------
function openExport() {
  const ready = state.items.filter((i) => i.status === 'ready');
  if (!ready.length) { toast('Importa alguna foto primero.'); return; }
  const sel = ready.filter((i) => state.selected.has(i.id));
  const sc = $('exScope'); sc.textContent = '';
  const opt = (v, t) => { const o = el('option', '', t); o.value = v; sc.append(o); };
  opt('active', 'Foto actual');
  if (sel.length > 1) opt('selected', `Fotos seleccionadas (${sel.length})`);
  if (ready.length > 1) opt('all', `Todo el lote (${ready.length})`);
  sc.value = sel.length > 1 ? 'selected' : 'active';
  $('exDirRow').hidden = !window.showDirectoryPicker;
  $('exProgress').hidden = true;
  $('exGo').disabled = false; $('exCancel').textContent = 'Cancelar';
  updateExportForm();
  $('exportDlg').showModal();
}
function updateExportForm() {
  $('exQualityRow').hidden = $('exFormat').value !== 'jpeg';
  $('exQualityVal').textContent = $('exQuality').value;
}

async function runExport() {
  const ready = state.items.filter((i) => i.status === 'ready');
  const scope = $('exScope').value;
  const items = scope === 'all' ? ready : scope === 'selected' ? ready.filter((i) => state.selected.has(i.id)) : [active()].filter(Boolean);
  if (!items.length) return;
  const opts = { format: $('exFormat').value, quality: +$('exQuality').value / 100, longEdge: +$('exSize').value };
  const suffix = $('exSuffix').value.replace(/[\\/:*?"<>|]/g, '');
  let dir = null;
  if (window.showDirectoryPicker && $('exDir').checked) {
    try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); }
    catch (e) { if (e.name === 'AbortError') return; dir = null; }
  }
  state.exporting = true; state.cancel = false;
  $('exGo').disabled = true; $('exCancel').textContent = 'Detener';
  $('exProgress').hidden = false;
  const used = new Set(), fails = [];
  let ok = 0;
  const prog = (f, msg) => { $('exBar').style.width = (f * 100).toFixed(1) + '%'; $('exMsg').textContent = msg; };
  for (let i = 0; i < items.length && !state.cancel; i++) {
    const it = items[i];
    try {
      const r = await renderItem(engine, it, { ...it.settings }, opts,
        (p, stage) => prog((i + p) / items.length, `${i + 1} de ${items.length} · ${it.name} · ${stage}`), () => state.cancel);
      const base = it.name.replace(/\.[^.]+$/, '') + suffix;
      let name = `${base}.${r.ext}`;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}-${n}.${r.ext}`;
      used.add(name.toLowerCase());
      if (dir) await saveToDir(dir, r.blob, name);
      else { downloadBlob(r.blob, name); await new Promise((res) => setTimeout(res, 400)); }
      ok++;
    } catch (e) {
      if (e.name === 'AbortError') break;
      console.error(e);
      fails.push(`${it.name}: ${e.message}`);
    }
  }
  state.exporting = false;
  $('exportDlg').close();
  requestRender();
  if (fails.length) toast(`${ok} exportadas, ${fails.length} con error. ${fails[0]}`, true);
  else if (state.cancel) toast(`Exportación detenida: ${ok} de ${items.length} guardadas.`);
  else toast(ok === 1 ? 'Foto exportada.' : `${ok} fotos exportadas.`);
}

// ---------- eventos ----------
function wire() {
  $('fileInput').accept = ACCEPT + ',.cube';
  const pick = () => $('fileInput').click();
  $('btnImport').onclick = pick; $('btnImport2').onclick = pick;
  $('fileInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('btnLut').onclick = () => $('lutInput').click();
  $('lutInput').onchange = (e) => { loadLuts([...e.target.files]); e.target.value = ''; };

  let depth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); depth++; document.body.classList.add('dragover'); });
  addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('dragover'); } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; document.body.classList.remove('dragover');
    const files = [...e.dataTransfer.files];
    const hald = files.filter((f) => /\.png$/i.test(f.name) && /hald|clut|lut/i.test(f.name));
    if (hald.length) loadLuts(hald);
    addFiles(files.filter((f) => !hald.includes(f)));
  });

  $('btnCopy').onclick = copySettings;
  $('btnPaste').onclick = pasteSettings;
  $('btnSyncAll').onclick = () => {
    const it = active(); if (!it) return;
    const all = state.items.filter((i) => i.status === 'ready');
    applySettings({ ...it.settings }, all);
    toast(`Ajustes aplicados a ${all.length} fotos.`);
  };
  const before = (on) => { if (state.before !== on) { state.before = on; $('btnBefore').classList.toggle('on', on); requestRender(); } };
  $('btnBefore').addEventListener('pointerdown', () => before(true));
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('btnBefore').addEventListener(ev, () => before(false));

  $('btnFit').onclick = () => { state.view.mode = 'fit'; fitView(); requestRender(); };
  $('btn100').onclick = () => zoomAt(1, canvas.width / 2, canvas.height / 2);
  const rot = (d) => { const it = active(); if (!it) return; it.settings.rot = (it.settings.rot + d + 4) & 3; state.view.mode = 'fit'; fitView(); afterBulkChange([it]); };
  $('btnRotL').onclick = () => rot(-1);
  $('btnRotR').onclick = () => rot(1);
  $('btnFlip').onclick = () => { const it = active(); if (!it) return; it.settings.flipH = !it.settings.flipH; afterBulkChange([it]); };

  const dpr = () => window.devicePixelRatio || 1;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]; };
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [mx, my] = pos(e);
    zoomAt(state.view.scale * Math.exp(-e.deltaY * 0.0015), mx, my);
  }, { passive: false });
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!active()) return;
    drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const it = active(); if (!it) return;
    const v = state.view;
    v.cx -= ((e.clientX - drag.x) * dpr()) / v.scale; v.cy -= ((e.clientY - drag.y) * dpr()) / v.scale;
    drag = { x: e.clientX, y: e.clientY }; v.mode = 'free';
    clampView(it); requestRender();
  });
  const endDrag = () => { drag = null; canvas.classList.remove('drag'); };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', (e) => {
    if (!active()) return;
    if (state.view.mode === 'fit') { const [mx, my] = pos(e); zoomAt(1, mx, my); }
    else { state.view.mode = 'fit'; fitView(); requestRender(); }
  });

  new ResizeObserver(() => {
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr())), h = Math.max(1, Math.round(canvas.clientHeight * dpr()));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (state.view.mode === 'fit') fitView();
    rafPending = false; render();
  }).observe(canvas);

  $('btnExport').onclick = openExport;
  $('exFormat').onchange = updateExportForm;
  $('exQuality').oninput = updateExportForm;
  $('exGo').onclick = runExport;
  $('exCancel').onclick = () => { if (state.exporting) state.cancel = true; else $('exportDlg').close(); };
  $('exportDlg').addEventListener('cancel', (e) => { if (state.exporting) { e.preventDefault(); state.cancel = true; } });

  addEventListener('keydown', (e) => {
    if ($('exportDlg').open) return;
    const t = e.target, typing = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === '\\' && !e.repeat) { before(!state.before); return; }
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); openExport(); return; }
    if (typing && !(t.type === 'range' && mod)) return;
    if (mod && e.key.toLowerCase() === 'c') { copySettings(); }
    else if (mod && e.key.toLowerCase() === 'v') { pasteSettings(); }
    else if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      state.selected = new Set(state.items.filter((i) => i.status === 'ready').map((i) => i.id)); updateStrip();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const ready = state.items.filter((i) => i.status === 'ready');
      const i = ready.findIndex((x) => x.id === state.activeId);
      const n = ready[i + (e.key === 'ArrowRight' ? 1 : -1)];
      if (n) { e.preventDefault(); state.selected = new Set([n.id]); state.anchor = n.id; setActive(n.id); }
    }
  });
}

function copySettings() {
  const it = active(); if (!it) return;
  state.clipboard = {}; for (const k of SYNC_KEYS) state.clipboard[k] = it.settings[k];
  toast('Ajustes copiados.');
}
function pasteSettings() {
  if (!state.clipboard) { toast('Copia primero los ajustes de una foto.'); return; }
  const t = targets();
  applySettings(state.clipboard, t);
  if (t.length) toast(t.length === 1 ? 'Ajustes pegados.' : `Ajustes pegados en ${t.length} fotos.`);
}

buildControls();
buildLooks();
wire();
requestRender();
setTimeout(ensureLuts, 300);

// Acceso desde la consola para depurar o automatizar.
window.revelado = { state, engine, addFiles, setActive, renderItem };
