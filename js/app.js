import { Engine } from './engine.js';
import { decodeFile, resizeArea, fitDims, isSupported, isRawName, ACCEPT } from './raw.js';
import { LOOKS, bakeLook, parseCube, parseHald } from './looks.js';
import { renderItem, downloadBlob, saveToDir, freeName } from './export.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const DEFAULTS = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temp: 0, tint: 0, vibrance: 0, saturation: 0,
  look: '', lookMix: 100,
  sharpen: 20, grain: 0, grainSize: 50, halation: 0, vignette: 0,
  rot: 0, flipH: false, cropX: 0, cropY: 0, cropW: 1, cropH: 1, angle: 0, cropRatio: 'orig',
};
// La geometria es propia de cada foto: no se copia ni entra en los presets.
const GEO_KEYS = ['rot', 'flipH', 'cropX', 'cropY', 'cropW', 'cropH', 'angle', 'cropRatio'];
const SYNC_KEYS = Object.keys(DEFAULTS).filter((k) => !GEO_KEYS.includes(k));

const RATIOS = [
  ['orig', 'Original'], ['free', 'Libre'], ['1:1', '1:1 · cuadrado'], ['4:5', '4:5 · retrato Instagram'], ['5:4', '5:4'],
  ['2:3', '2:3'], ['3:2', '3:2'], ['3:4', '3:4'], ['4:3', '4:3'], ['5:7', '5:7'], ['7:5', '7:5'],
  ['9:16', '9:16 · stories / reels'], ['16:9', '16:9'], ['2:1', '2:1 · panorámico'], ['2.39:1', '2.39:1 · cine'],
];

// [clave, etiqueta, min, max, paso]
const SECTIONS = [
  { title: 'Luz', rows: [
    ['exposure', 'Exposición', -5, 5, 0.05], ['contrast', 'Contraste'], ['highlights', 'Luces'],
    ['shadows', 'Sombras'], ['whites', 'Blancos'], ['blacks', 'Negros']] },
  { title: 'Color', rows: [
    ['temp', 'Temperatura'], ['tint', 'Matiz'], ['vibrance', 'Intensidad'], ['saturation', 'Saturación']] },
  { title: 'Película / LUT', look: true, rows: [['lookMix', 'Cantidad', 0, 100, 1]] },
  { title: 'Detalle y efectos', rows: [
    ['sharpen', 'Nitidez', 0, 100, 1], ['grain', 'Grano', 0, 100, 1], ['grainSize', 'Tamaño grano', 0, 100, 1],
    ['halation', 'Halación', 0, 100, 1], ['vignette', 'Viñeteado']] },
];

const PROXY_MAX = 2560;   // lado largo de la vista previa de trabajo
const THUMB_SRC = 360;
const PROXY_CACHE = 5;
const BG = [0.11, 0.11, 0.11];
const PRESET_KEY = 'reveladoraw.presets';

const canvas = $('gl');
const overlay = $('cropOv');
let engine;
try {
  engine = new Engine(canvas);
} catch (e) {
  const d = $('empty').querySelector('.drop');
  d.textContent = '';
  d.append(el('h1', '', 'No se puede iniciar'), el('p', '', e.message));
  throw e;
}

const state = {
  items: [], activeId: 0, selected: new Set(), anchor: 0,
  main: null, mainFor: 0, mainFull: false, fullLoading: 0,
  view: { mode: 'fit', scale: 1, cx: 0, cy: 0 },
  before: false, cropping: false, frameRect: null,
  clipboard: null, userLuts: [], exporting: false, cancel: false,
};
let uid = 0, activeToken = 0, rafPending = false;
const lru = [];
const rows = {};
const lookCards = new Map();

const byId = (id) => state.items.find((i) => i.id === id);
const active = () => byId(state.activeId);
const frameDims = (it) => (it.settings.rot & 1 ? [it.fullH, it.fullW] : [it.fullW, it.fullH]);
const cropDims = (it) => { const [fw, fh] = frameDims(it); return [fw * it.settings.cropW, fh * it.settings.cropH]; };
const viewDims = (it) => (state.cropping ? frameDims(it) : cropDims(it));
const isEdited = (s) => Object.keys(DEFAULTS).some((k) => s[k] !== DEFAULTS[k]);
const findLook = (id) => LOOKS.find((l) => l.id === id);
const lookName = (id) => (findLook(id) || state.userLuts.find((l) => l.id === id) || {}).name || '';
const dpr = () => window.devicePixelRatio || 1;

// Los LUT de las peliculas se hornean la primera vez que hacen falta.
function needLut(id) {
  if (!id || engine.hasLut(id)) return;
  const l = findLook(id);
  if (l) engine.setLut(id, bakeLook(l));
}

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
      settings: { ...DEFAULTS }, cropAuto: true, proxy: null, thumbSrc: null, meta: null, fullW: 0, fullH: 0,
    };
    state.items.push(it);
    makeThumb(it);
    loadItem(it);
  }
  updateCount();
}

async function buildProxy(it, priority = false) {
  const d = await decodeFile(it.file, { half: true, priority });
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
    it.canvas.remove();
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
    if (e.shiftKey && state.anchor && byId(state.anchor)) {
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

// Dimensiones de salida (ya recortada) para una fuente de tamano sw×sh.
function outSize(s, sw, sh) {
  const odd = s.rot & 1;
  return [(odd ? sh : sw) * s.cropW, (odd ? sw : sh) * s.cropH];
}

function refreshThumb(it) {
  if (!it.thumbSrc) return;
  needLut(it.settings.look);
  const [cw, ch] = outSize(it.settings, it.thumbSrc.w, it.thumbSrc.h);
  const th = 168, tw = clamp(Math.round((th * cw) / ch), 24, 504);
  const src = engine.createSource(it.thumbSrc.data, it.thumbSrc.w, it.thumbSrc.h);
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
  if (state.anchor === it.id) state.anchor = 0;
  clearTimeout(thumbTimers.get(it.id)); thumbTimers.delete(it.id);
  it.el.remove();
  const k = lru.indexOf(it); if (k >= 0) lru.splice(k, 1);
  it.proxy = null; it.thumbSrc = null;
  if (it.id === state.activeId) {
    state.activeId = 0;
    const next = state.items.slice(i).concat(state.items.slice(0, i).reverse()).find((n) => n.status === 'ready');
    if (next) { state.selected = new Set([next.id]); state.anchor = next.id; setActive(next.id); }
    else {
      if (state.cropping) setCropping(false);
      engine.deleteSource(state.main); state.main = null; state.mainFor = 0;
      syncControls(); updateMeta(); requestRender();
    }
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
      const p = await buildProxy(it, true);
      if (!state.items.includes(it)) return;
      cacheProxy(it, p);
    } catch (e) {
      if (token === activeToken) { toast(`No se pudo abrir ${it.name}: ${e.message}`, true); setStatus(''); }
      return;
    }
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
    const d = await decodeFile(it.file, { half: false, priority: true });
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
    if (state.activeId === it.id) { state.mainFull = true; toast(`No se pudo cargar a resolución completa: ${e.message}`, true); }
  } finally {
    state.fullLoading = 0;
    setStatus('');
    requestRender();
  }
}

// ---------- vista ----------
function fitScale(it) {
  const [ow, oh] = viewDims(it);
  return Math.min(canvas.width / ow, canvas.height / oh) * (state.cropping ? 0.9 : 0.965);
}
function fitView() {
  const it = active();
  if (!it) return;
  const [ow, oh] = viewDims(it);
  state.view.scale = fitScale(it); state.view.cx = ow / 2; state.view.cy = oh / 2;
}
function clampView(it) {
  const [ow, oh] = viewDims(it), v = state.view;
  v.cx = clamp(v.cx, 0, ow); v.cy = clamp(v.cy, 0, oh);
}
function zoomAt(newScale, mx, my) {
  const it = active(); if (!it || state.cropping) return;
  const v = state.view, f = fitScale(it);
  newScale = clamp(newScale, f * 0.5, Math.max(8, f));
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
    state.frameRect = null; drawCropOverlay();
    return;
  }
  if (state.cropping || state.view.mode === 'fit') fitView();
  const [ow, oh] = viewDims(it), v = state.view;
  const rect = [canvas.width / 2 - v.cx * v.scale, canvas.height / 2 - v.cy * v.scale, ow * v.scale, oh * v.scale];
  const geo = {}; for (const k of GEO_KEYS) geo[k] = it.settings[k];
  const s = state.before ? { ...DEFAULTS, ...geo } : it.settings;
  needLut(s.look);
  const detail = Math.min(1, Math.max(state.main.w, state.main.h) / Math.max(it.fullW, it.fullH));
  const shown = state.cropping ? { ...s, cropX: 0, cropY: 0, cropW: 1, cropH: 1 } : s;
  engine.renderCanvas(state.main, shown, rect, detail, BG);
  state.frameRect = state.cropping ? rect : null;
  drawCropOverlay();

  $('zoomLabel').textContent = Math.round(v.scale * 100) + ' %';
  $('btnFit').classList.toggle('on', v.mode === 'fit');
  $('btn100').classList.toggle('on', Math.abs(v.scale - 1) < 0.005);
  if (state.cropping) {
    const [cw, ch] = cropDims(it);
    setStatus(`Recorte: ${Math.round(cw)} × ${Math.round(ch)} px`);
  }

  const [cw, ch] = cropDims(it);
  const hw = 256, hh = clamp(Math.round((256 * ch) / cw), 16, 512);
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
  const [cw, ch] = cropDims(it);
  p.push(`${Math.round(cw)}×${Math.round(ch)}`);
  $('meta').textContent = p.join('  ·  ');
  $('meta').title = it.name;
}

// ---------- recorte ----------
const getCrop = (s) => ({ x: s.cropX, y: s.cropY, w: s.cropW, h: s.cropH });
function setCrop(it, c) {
  const s = it.settings, snap = (v) => (Math.abs(v) < 1e-4 ? 0 : Math.abs(v - 1) < 1e-4 ? 1 : v);
  let x = clamp(c.x, 0, 1), y = clamp(c.y, 0, 1);
  const w = clamp(c.w, 0.01, 1 - x), h = clamp(c.h, 0.01, 1 - y);
  x = snap(x); y = snap(y);
  s.cropX = x; s.cropY = y; s.cropW = snap(x + w) - x; s.cropH = snap(y + h) - y;
}

// Proporcion ancho/alto en pixeles (0 = libre).
function ratioPx(it) {
  const id = it.settings.cropRatio;
  if (id === 'free') return 0;
  const [fw, fh] = frameDims(it);
  if (id === 'orig') return fw / fh;
  const [a, b] = id.split(':').map(Number);
  return a > 0 && b > 0 ? a / b : 0;
}
// La misma proporcion en coordenadas normalizadas del encuadre.
function ratioNorm(it) { const [fw, fh] = frameDims(it); return (ratioPx(it) * fh) / fw; }

// Con enderezado, el recorte debe caber dentro de la imagen girada (mismo giro que el shader).
function cropValid(c, angleDeg, fw, fh) {
  if (!angleDeg) return true;
  const a = (angleDeg * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
  const hx = fw / 2 + 0.5, hy = fh / 2 + 0.5;
  for (const [u, v] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]]) {
    const px = (u - 0.5) * fw, py = (v - 0.5) * fh;
    if (Math.abs(cs * px - sn * py) > hx || Math.abs(sn * px + cs * py) > hy) return false;
  }
  return true;
}
function shrinkToValid(c, angleDeg, fw, fh) {
  if (cropValid(c, angleDeg, fw, fh)) return c;
  const ox = c.x + c.w / 2, oy = c.y + c.h / 2;
  // Un recorte arrinconado puede quedar casi fuera de la imagen girada. Se prueba a acercar
  // su centro al del encuadre en pasos y se queda con la posicion que menos obliga a encoger.
  let best = null;
  for (let m = 0; m <= 1.0001; m += 0.1) {
    const cx = ox + (0.5 - ox) * m, cy = oy + (0.5 - oy) * m;
    const at = (t) => ({ x: cx - (c.w * t) / 2, y: cy - (c.h * t) / 2, w: c.w * t, h: c.h * t });
    if (!cropValid(at(0.02), angleDeg, fw, fh)) continue;
    let lo = 0.02, hi = 1;
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (cropValid(at(mid), angleDeg, fw, fh)) lo = mid; else hi = mid; }
    if (cropValid(at(1), angleDeg, fw, fh)) lo = 1;
    if (!best || lo > best.t + 1e-3) best = { t: lo, r: at(lo) };
    if (lo === 1) break;
  }
  return best ? best.r : { x: 0.49, y: 0.49, w: 0.02, h: 0.02 };
}
// Mayor rectangulo de proporcion rn (normalizada) centrado dentro de base.
function ratioInside(base, rn) {
  if (!rn) return base;
  let w = base.w, h = w / rn;
  if (h > base.h) { h = base.h; w = h * rn; }
  return { x: base.x + (base.w - w) / 2, y: base.y + (base.h - h) / 2, w, h };
}
function refitCrop(it) {
  const [fw, fh] = frameDims(it), s = it.settings;
  const base = it.cropAuto ? { x: 0, y: 0, w: 1, h: 1 } : getCrop(s);
  setCrop(it, shrinkToValid(ratioInside(base, ratioNorm(it)), s.angle, fw, fh));
}
function resetCrop(it) {
  Object.assign(it.settings, { cropX: 0, cropY: 0, cropW: 1, cropH: 1, angle: 0, cropRatio: 'orig' });
  it.cropAuto = true;
}

function adjustCrop(c0, mode, dx, dy, rn) {
  const MIN = 0.04;
  if (mode === 'move') return { x: clamp(c0.x + dx, 0, 1 - c0.w), y: clamp(c0.y + dy, 0, 1 - c0.h), w: c0.w, h: c0.h };
  const W = mode.includes('w'), E = mode.includes('e'), N = mode.includes('n'), S = mode.includes('s');
  let x0 = c0.x, y0 = c0.y, x1 = c0.x + c0.w, y1 = c0.y + c0.h;
  if (W) x0 = clamp(x0 + dx, 0, x1 - MIN);
  if (E) x1 = clamp(x1 + dx, x0 + MIN, 1);
  if (N) y0 = clamp(y0 + dy, 0, y1 - MIN);
  if (S) y1 = clamp(y1 + dy, y0 + MIN, 1);
  let w = x1 - x0, h = y1 - y0;
  if (!rn) return { x: x0, y: y0, w, h };
  if (mode.length === 2) {            // esquina: la opuesta queda fija
    const ax = W ? c0.x + c0.w : c0.x, ay = N ? c0.y + c0.h : c0.y;
    w = Math.min(Math.max(w, h * rn), W ? ax : 1 - ax, (N ? ay : 1 - ay) * rn); h = w / rn;
    return { x: W ? ax - w : ax, y: N ? ay - h : ay, w, h };
  }
  if (W || E) {                       // lado vertical: el alto crece centrado
    const cy = c0.y + c0.h / 2, ax = W ? c0.x + c0.w : c0.x;
    w = Math.min(w, W ? ax : 1 - ax, 2 * Math.min(cy, 1 - cy) * rn); h = w / rn;
    return { x: W ? ax - w : ax, y: cy - h / 2, w, h };
  }
  const cx = c0.x + c0.w / 2, ay = N ? c0.y + c0.h : c0.y;
  h = Math.min(h, N ? ay : 1 - ay, (2 * Math.min(cx, 1 - cx)) / rn); w = h * rn;
  return { x: cx - w / 2, y: N ? ay - h : ay, w, h };
}

function setCropping(on) {
  if (state.cropping === on) return;
  if (on && !active()) return;
  state.cropping = on;
  overlay.hidden = !on;
  $('btnCrop').textContent = on ? 'Listo' : 'Recortar';
  $('btnCrop').classList.toggle('primary', on);
  $('btnCropTool').classList.toggle('on', on);
  state.view.mode = 'fit';
  if (!on) { setStatus(''); const it = active(); if (it) { refreshThumb(it); scheduleLookThumbs(100); } updateMeta(); updateStrip(); }
  requestRender();
}

function cropScreenRect() {
  const it = active(), f = state.frameRect;
  if (!it || !f) return null;
  const s = it.settings;
  return [f[0] + s.cropX * f[2], f[1] + s.cropY * f[3], s.cropW * f[2], s.cropH * f[3]];
}

function drawCropOverlay() {
  if (overlay.width !== canvas.width || overlay.height !== canvas.height) { overlay.width = canvas.width; overlay.height = canvas.height; }
  const g = overlay.getContext('2d'), W = overlay.width, H = overlay.height;
  g.clearRect(0, 0, W, H);
  const r = state.cropping ? cropScreenRect() : null;
  if (!r) return;
  const [x, y, w, h] = r, d = dpr();
  g.fillStyle = 'rgba(0,0,0,0.62)';
  g.fillRect(0, 0, W, y); g.fillRect(0, y + h, W, H - y - h);
  g.fillRect(0, y, x, h); g.fillRect(x + w, y, W - x - w, h);
  g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = d;
  g.beginPath();
  for (let i = 1; i < 3; i++) {
    g.moveTo(x + (w * i) / 3, y); g.lineTo(x + (w * i) / 3, y + h);
    g.moveTo(x, y + (h * i) / 3); g.lineTo(x + w, y + (h * i) / 3);
  }
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = d;
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const L = Math.min(22 * d, w / 3, h / 3), T = 3 * d;
  g.fillStyle = '#fff';
  for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    g.fillRect(Math.min(cx, cx + sx * L), Math.min(cy, cy + sy * T), L, T);
    g.fillRect(Math.min(cx, cx + sx * T), Math.min(cy, cy + sy * L), T, L);
  }
  for (const [cx, cy, hz] of [[x + w / 2, y, 1], [x + w / 2, y + h - T, 1], [x, y + h / 2, 0], [x + w - T, y + h / 2, 0]]) {
    if (hz) g.fillRect(cx - L / 2, cy, L, T); else g.fillRect(cx, cy - L / 2, T, L);
  }
}

function cropHit(mx, my) {
  const r = cropScreenRect();
  if (!r) return null;
  const [x, y, w, h] = r, t = 12 * dpr();
  if (mx < x - t || mx > x + w + t || my < y - t || my > y + h + t) return null;
  const tx = Math.min(t, w / 4), ty = Math.min(t, h / 4);
  const v = my < y + ty ? 'n' : my > y + h - ty ? 's' : '';
  const hz = mx < x + tx ? 'w' : mx > x + w - tx ? 'e' : '';
  return v + hz || 'move';
}
const CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', move: 'move' };

function wireCrop() {
  const pos = (e) => { const r = overlay.getBoundingClientRect(); return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]; };
  let drag = null;
  overlay.addEventListener('pointerdown', (e) => {
    const it = active(); if (!it || !state.frameRect) return;
    const [mx, my] = pos(e), mode = cropHit(mx, my);
    if (!mode) return;
    drag = { mode, mx, my, c0: getCrop(it.settings) };
    overlay.setPointerCapture(e.pointerId);
  });
  overlay.addEventListener('pointermove', (e) => {
    const it = active(); if (!it || !state.frameRect) return;
    const [mx, my] = pos(e);
    if (!drag) { overlay.style.cursor = CURSORS[cropHit(mx, my)] || 'default'; return; }
    const f = state.frameRect, [fw, fh] = frameDims(it);
    const c = adjustCrop(drag.c0, drag.mode, (mx - drag.mx) / f[2], (my - drag.my) / f[3], ratioNorm(it));
    if (!cropValid(c, it.settings.angle, fw, fh)) return;
    setCrop(it, c);
    it.cropAuto = false;
    requestRender();
  });
  const end = () => { if (drag) { drag = null; updateMeta(); const it = active(); if (it) scheduleThumb(it); } };
  overlay.addEventListener('pointerup', end);
  overlay.addEventListener('pointercancel', end);
  overlay.addEventListener('dblclick', () => setCropping(false));
}

// Girar 90° o voltear arrastra consigo el recorte.
function rotate(d) {
  const it = active(); if (!it) return;
  const s = it.settings, c = getCrop(s);
  setCrop(it, d > 0 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w });
  // En la cadena del shader el volteo va antes del giro: con volteo, el sentido se invierte.
  s.rot = (s.rot + (s.flipH ? -d : d) + 4) & 3;
  if (s.cropRatio.includes(':')) {
    const sw = s.cropRatio.split(':').reverse().join(':');
    s.cropRatio = RATIOS.some((r) => r[0] === sw) ? sw : 'free';
  }
  state.view.mode = 'fit';
  afterBulkChange([it]); updateMeta();
}
function flip() {
  const it = active(); if (!it) return;
  const s = it.settings;
  s.flipH = !s.flipH; s.cropX = 1 - s.cropX - s.cropW; s.angle = -s.angle;
  if (Math.abs(s.cropX) < 1e-4) s.cropX = 0;
  afterBulkChange([it]);
}

// ---------- controles ----------
function fmt(key, v, min) {
  if (key === 'exposure') return (v > 0 ? '+' : '') + v.toFixed(2);
  if (key === 'angle') return (v > 0 ? '+' : '') + v.toFixed(1) + '°';
  return (min < 0 && v > 0 ? '+' : '') + Math.round(v);
}

function addRow(box, key, label, min = -100, max = 100, step = 1) {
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

function buildControls() {
  const root = $('controls');

  const crop = el('div', 'sect');
  crop.append(el('h2', '', 'Recorte'));
  const rr = el('div', 'row wide');
  const rl = el('label', '', 'Proporción'); rl.htmlFor = 'cropRatio';
  const sel = el('select'); sel.id = 'cropRatio';
  for (const [v, t] of RATIOS) { const o = el('option', '', t); o.value = v; sel.append(o); }
  rr.append(rl, sel); crop.append(rr);
  addRow(crop, 'angle', 'Enderezar', -45, 45, 0.1);
  const cb = el('div', 'tools');
  const bCrop = el('button', 'btn small', 'Recortar'); bCrop.type = 'button'; bCrop.id = 'btnCrop';
  const bCropReset = el('button', 'btn small', 'Quitar recorte'); bCropReset.type = 'button';
  cb.append(bCrop, bCropReset); crop.append(cb);
  root.append(crop);
  bCrop.onclick = () => setCropping(!state.cropping);
  bCropReset.onclick = () => { const it = active(); if (!it) return; resetCrop(it); afterBulkChange([it]); updateMeta(); };
  sel.onchange = () => {
    const it = active(); if (!it) return;
    it.settings.cropRatio = sel.value;
    if (sel.value !== 'free') refitCrop(it);
    setCropping(true); syncControls(); updateMeta(); requestRender(); scheduleThumb(it);
  };

  for (const sec of SECTIONS) {
    const box = el('div', 'sect');
    const h = el('h2', '', sec.title);
    if (sec.look) { const em = el('em'); em.id = 'lookName'; h.append(em); }
    box.append(h);
    for (const r of sec.rows) addRow(box, ...r);
    root.append(box);
  }
  const tools = el('div', 'sect');
  tools.append(el('h2', '', 'Ajustes preestablecidos'));
  const bar = el('div', 'tools');
  const bReset = el('button', 'btn small', 'Restablecer foto'); bReset.type = 'button';
  bReset.onclick = () => { const it = active(); if (!it) return; Object.assign(it.settings, DEFAULTS); it.cropAuto = true; state.view.mode = 'fit'; afterBulkChange([it]); updateMeta(); };
  const bSave = el('button', 'btn small', 'Guardar como preset'); bSave.type = 'button';
  bSave.onclick = savePreset;
  bar.append(bReset, bSave);
  const list = el('div', 'presets'); list.id = 'presets';
  tools.append(bar, list, el('p', 'hint', 'Rueda: zoom · Arrastrar: mover · Doble clic: 100 % · ← →: cambiar de foto · R: recortar · \\: antes/después'));
  root.append(tools);
  renderPresets();
}

function setParam(key, val) {
  const it = active();
  if (!it) return;
  it.settings[key] = val;
  if (key === 'angle') { refitCrop(it); setCropping(true); updateMeta(); }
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
  $('cropRatio').value = s.cropRatio; $('cropRatio').disabled = !it;
  const hasLook = !!s.look && (!!findLook(s.look) || engine.hasLut(s.look));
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
const loadPresets = () => { try { const p = JSON.parse(localStorage.getItem(PRESET_KEY)); return Array.isArray(p) ? p : []; } catch { return []; } };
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
    if (!p || typeof p.name !== 'string' || !p.settings) continue;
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
  for (const it of items) {
    for (const k of SYNC_KEYS) if (k in s && typeof s[k] === typeof DEFAULTS[k]) it.settings[k] = s[k];
  }
  afterBulkChange(items);
}

// ---------- looks ----------
function pickLook(id) {
  const it = active(); if (!it) return;
  const s = it.settings, l = findLook(id);
  needLut(id);
  s.look = id;
  // Cada emulsion trae su grano y su halacion; un LUT importado no los toca.
  if (!id) { s.grain = 0; s.grainSize = DEFAULTS.grainSize; s.halation = 0; }
  else if (l) { s.grain = l.grain ? l.grain[0] : 0; s.grainSize = l.grain ? l.grain[1] : DEFAULTS.grainSize; s.halation = l.halation || 0; }
  syncControls(); requestRender(); scheduleThumb(it); updateStrip();
}

function lookCard(id, name, hint, group, removable) {
  const b = el('button', 'look'); b.type = 'button'; b.title = hint ? `${name} — ${hint}` : name;
  const c = el('canvas'); c.width = 168; c.height = 112;
  b.append(c, el('span', '', name));
  if (removable) {
    const x = el('span', 'del', '×'); x.title = 'Quitar LUT';
    b.append(x);
    x.addEventListener('click', (e) => { e.stopPropagation(); removeUserLut(id); });
  }
  b.addEventListener('click', () => pickLook(id));
  lookCards.set(id, { btn: b, canvas: c, text: `${name} ${hint || ''} ${group || ''}`.toLowerCase() });
  return b;
}

function buildLooks() {
  const root = $('looks'); root.textContent = ''; lookCards.clear();
  const group = (title, cards) => {
    const g = el('div', 'look-group');
    if (title) g.append(el('h3', '', title));
    const grid = el('div', 'look-grid'); grid.append(...cards); g.append(grid); root.append(g);
  };
  group('', [lookCard('', 'None', 'Neutral development')]);
  if (state.userLuts.length) group('My LUTs', state.userLuts.map((l) => lookCard(l.id, l.name, 'Imported LUT', 'my luts', true)));
  const seen = [];
  for (const l of LOOKS) if (!seen.includes(l.group)) seen.push(l.group);
  for (const g of seen) group(g, LOOKS.filter((l) => l.group === g).map((l) => lookCard(l.id, l.name, l.hint, g)));
  filterLooks();
  syncControls();
}

function filterLooks() {
  const q = $('lookFilter').value.trim().toLowerCase();
  for (const [, card] of lookCards) card.btn.hidden = !!q && !card.text.includes(q);
  for (const g of $('looks').querySelectorAll('.look-group')) g.hidden = !g.querySelector('.look:not([hidden])');
}

// Las miniaturas de pelicula se pintan por tandas para no bloquear la interfaz.
let lookTimer = 0, lookJob = 0;
function scheduleLookThumbs(ms) { clearTimeout(lookTimer); lookTimer = setTimeout(renderLookThumbs, ms); }
function renderLookThumbs() {
  const it = active();
  if (!it || !it.thumbSrc) return;
  const job = ++lookJob, cards = [...lookCards];
  let i = 0;
  const step = () => {
    if (job !== lookJob || active() !== it || !it.thumbSrc) return;
    const t = it.thumbSrc, [cw, ch] = outSize(it.settings, t.w, t.h);
    const k = Math.max(168 / cw, 112 / ch);
    const w = clamp(Math.round(cw * k), 8, 672), h = clamp(Math.round(ch * k), 8, 672);
    const src = engine.createSource(t.data, t.w, t.h);
    const t0 = performance.now();
    while (i < cards.length && performance.now() - t0 < 14) {
      const [id, card] = cards[i++];
      needLut(id);
      const px = engine.renderPixels(src, { ...it.settings, look: id, lookMix: 100, grain: 0, halation: 0 }, w, h, 0, h, 'u8', 0.3);
      card.canvas.width = w; card.canvas.height = h;
      card.canvas.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
    }
    engine.deleteSource(src);
    if (i < cards.length) setTimeout(step, 0);
  };
  step();
}

async function loadLuts(files, photoFallback = false) {
  let last = '';
  for (const f of files) {
    try {
      const lut = /\.cube$/i.test(f.name) ? parseCube(await f.text()) : await parseHald(f);
      const name = f.name.replace(/\.[^.]+$/, '');
      const id = 'user:' + name;
      engine.setLut(id, lut);
      if (!state.userLuts.some((l) => l.id === id)) state.userLuts.push({ id, name });
      last = id;
    } catch (e) {
      // Un PNG soltado que resulta no ser un HaldCLUT es simplemente una foto.
      if (photoFallback && /\.png$/i.test(f.name)) addFiles([f]);
      else toast(`${f.name}: ${e.message}`, true);
    }
  }
  if (!last) return;
  buildLooks();
  if (active()) pickLook(last);
  requestRender(); scheduleLookThumbs(0);
}

function removeUserLut(id) {
  state.userLuts = state.userLuts.filter((l) => l.id !== id);
  engine.dropLut(id);
  const hit = state.items.filter((i) => i.settings.look === id);
  for (const it of hit) it.settings.look = '';
  buildLooks(); afterBulkChange(hit.filter((i) => i.status === 'ready'));
}

// ---------- exportacion ----------
function openExport() {
  const ready = state.items.filter((i) => i.status === 'ready');
  if (!ready.length) { toast('Importa alguna foto primero.'); return; }
  setCropping(false);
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
  if (state.exporting) return;
  const ready = state.items.filter((i) => i.status === 'ready');
  const scope = $('exScope').value;
  const items = scope === 'all' ? ready : scope === 'selected' ? ready.filter((i) => state.selected.has(i.id)) : [active()].filter(Boolean);
  if (!items.length) return;
  const opts = { format: $('exFormat').value, quality: +$('exQuality').value / 100, longEdge: +$('exSize').value };
  const suffix = $('exSuffix').value.replace(/[\\/:*?"<>|]/g, '');
  state.exporting = true; state.cancel = false;
  $('exGo').disabled = true;
  let dir = null;
  if (window.showDirectoryPicker && $('exDir').checked) {
    try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); }
    catch (e) {
      if (e.name === 'AbortError') { state.exporting = false; $('exGo').disabled = false; return; }
      dir = null;
    }
  }
  $('exCancel').textContent = 'Detener';
  $('exProgress').hidden = false;
  const used = new Set(), fails = [];
  let ok = 0;
  const prog = (f, msg) => { $('exBar').style.width = (f * 100).toFixed(1) + '%'; $('exMsg').textContent = msg; };
  for (let i = 0; i < items.length && !state.cancel; i++) {
    const it = items[i];
    try {
      needLut(it.settings.look);
      const r = await renderItem(engine, it, { ...it.settings }, opts,
        (p, stage) => prog((i + p) / items.length, `${i + 1} de ${items.length} · ${it.name} · ${stage}`), () => state.cancel);
      const name = await freeName(dir, it.name.replace(/\.[^.]+$/, '') + suffix, r.ext, used);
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
  $('lookFilter').oninput = filterLooks;

  let depth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); depth++; document.body.classList.add('dragover'); });
  addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('dragover'); } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; document.body.classList.remove('dragover');
    if ($('exportDlg').open) return;
    const files = [...e.dataTransfer.files];
    const hald = files.filter((f) => /\.png$/i.test(f.name) && /hald|clut|lut/i.test(f.name));
    if (hald.length) loadLuts(hald, true);
    const rest = files.filter((f) => !hald.includes(f));
    if (rest.length) addFiles(rest);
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
  // Con teclado (Enter o espacio) el boton alterna en vez de mantenerse pulsado.
  $('btnBefore').addEventListener('click', (e) => { if (e.detail === 0) before(!state.before); });
  $('exportForm').addEventListener('submit', (e) => { e.preventDefault(); if (!state.exporting) runExport(); });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    toast('La GPU se quedó sin memoria. Recarga la página (F5) para continuar.', true);
  });

  $('btnFit').onclick = () => { state.view.mode = 'fit'; fitView(); requestRender(); };
  $('btn100').onclick = () => zoomAt(1, canvas.width / 2, canvas.height / 2);
  $('btnRotL').onclick = () => rotate(-1);
  $('btnRotR').onclick = () => rotate(1);
  $('btnFlip').onclick = flip;
  $('btnCropTool').onclick = () => setCropping(!state.cropping);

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
  wireCrop();

  new ResizeObserver(() => {
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr())), h = Math.max(1, Math.round(canvas.clientHeight * dpr()));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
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
    const t = e.target;
    const text = (t instanceof HTMLInputElement && t.type !== 'range') || t instanceof HTMLTextAreaElement;
    const typing = text || t instanceof HTMLInputElement || t instanceof HTMLSelectElement;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (text) return;
    if (e.key === '\\' && !e.repeat) { before(!state.before); return; }
    if (mod && key === 'e') { e.preventDefault(); openExport(); return; }
    if (state.cropping && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); setCropping(false); return; }
    if (!mod && !typing && key === 'r' && !e.repeat) { setCropping(!state.cropping); return; }
    if (mod && key === 'c') { if (!String(getSelection())) copySettings(); }
    else if (mod && key === 'v') { pasteSettings(); }
    else if (mod && key === 'a') {
      e.preventDefault();
      state.selected = new Set(state.items.filter((i) => i.status === 'ready').map((i) => i.id)); updateStrip();
    } else if (!typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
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

// Sin aislamiento de origen el decodificador RAW no puede arrancar: mejor decirlo que fallar en silencio.
if (!window.crossOriginIsolated) {
  setTimeout(() => {
    if (window.crossOriginIsolated) return;
    $('empty').querySelector('.drop').append(el('p', 'warn',
      'El decodificador RAW aún no está activo en esta pestaña. Recarga con F5 (sin Ctrl ni Mayús). Si sigue igual, tu navegador bloquea los service workers aquí; JPEG y PNG funcionan de todos modos.'));
  }, 2500);
}

// Acceso desde la consola para depurar o automatizar.
window.revelado = { state, engine, addFiles, setActive, renderItem, setCropping, LOOKS };
