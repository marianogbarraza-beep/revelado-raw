// Decodificacion: RAW via LibRaw (WebAssembly) a RGB lineal de 16 bits.
import LibRaw from '../vendor/libraw/index.js';

const RAW_EXT = new Set(['arw', 'srf', 'sr2', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'raf', 'dng', 'orf', 'rw2', 'raw',
  'pef', 'srw', 'x3f', '3fr', 'fff', 'iiq', 'erf', 'kdc', 'dcr', 'mrw', 'mos', 'mef', 'rwl', 'gpr']);
const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif']);

export const ACCEPT = [...RAW_EXT, ...IMG_EXT].map((e) => '.' + e).join(',');

const ext = (name) => (name.split('.').pop() || '').toLowerCase();
export const isRawName = (name) => RAW_EXT.has(ext(name));
export const isSupported = (name) => RAW_EXT.has(ext(name)) || IMG_EXT.has(ext(name));

export function fitDims(w, h, longEdge) {
  const m = Math.max(w, h);
  if (m <= longEdge) return [w, h];
  const k = longEdge / m;
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

async function decodeRaw(file, half) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const raw = new LibRaw();
  // Si el worker no arranca (pagina sin aislamiento de origen) o se cuelga, dispose() rechaza
  // las llamadas pendientes en vez de dejar la cola bloqueada para siempre.
  let failure = '';
  const fail = (msg) => { failure = msg; raw.dispose(); };
  if (raw.worker) raw.worker.onerror = () => fail('No se pudo iniciar el decodificador RAW. Recarga la página con F5.');
  const timer = setTimeout(() => fail('El decodificador RAW no respondió a tiempo.'), 120000);
  try {
    await raw.open(bytes, {
      halfSize: !!half,       // mitad de tamano: rapido, para la vista previa
      outputBps: 16,
      gamm: [1, 1],           // salida lineal, sin curva
      noAutoBright: true,     // sin estirar el histograma
      useCameraWb: true,
      outputColor: 1,         // primarios sRGB
      userQual: 3,            // demosaico AHD
      highlight: 0,
    });
    const meta = (await raw.metadata(false)) || {};
    const img = await raw.imageData();
    if (!img || !img.data) throw new Error('El decodificador no devolvió imagen.');
    let d = img.data;
    const w = img.width, h = img.height, colors = img.colors || 3;
    if (!(d instanceof Uint16Array)) {
      if ((img.bits || 8) === 16) {
        d = d.byteOffset % 2 === 0
          ? new Uint16Array(d.buffer, d.byteOffset, d.byteLength >> 1)
          : new Uint16Array(d.slice().buffer);
      } else {
        const o = new Uint16Array(d.length);
        for (let i = 0; i < d.length; i++) o[i] = d[i] * 257;
        d = o;
      }
    }
    if (colors !== 3) {
      const o = new Uint16Array(w * h * 3);
      for (let i = 0, n = w * h; i < n; i++) {
        o[i * 3] = d[i * colors];
        o[i * 3 + 1] = d[i * colors + (colors > 1 ? 1 : 0)];
        o[i * 3 + 2] = d[i * colors + (colors > 2 ? 2 : 0)];
      }
      d = o;
    }
    return { data: d, w, h, meta: pickMeta(meta) };
  } catch (e) {
    throw failure ? new Error(failure) : e;
  } finally {
    clearTimeout(timer);
    raw.dispose();
  }
}

function pickMeta(m) {
  return {
    camera: [m.camera_make, m.camera_model].filter(Boolean).join(' ').trim(),
    iso: m.iso_speed || 0,
    shutter: m.shutter || 0,
    aperture: m.aperture || 0,
    focal: m.focal_len || 0,
  };
}

let srgbLut = null;
async function decodeBitmap(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const w = bmp.width, h = bmp.height;
  const cv = new OffscreenCanvas(w, h);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = cx.getImageData(0, 0, w, h).data;
  if (!srgbLut) {
    srgbLut = new Uint16Array(256);
    for (let i = 0; i < 256; i++) {
      const v = i / 255;
      srgbLut[i] = Math.round((v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)) * 65535);
    }
  }
  const d = new Uint16Array(w * h * 3);
  for (let i = 0, j = 0, n = w * h; i < n; i++, j += 4) {
    d[i * 3] = srgbLut[px[j]];
    d[i * 3 + 1] = srgbLut[px[j + 1]];
    d[i * 3 + 2] = srgbLut[px[j + 2]];
  }
  return { data: d, w, h, meta: { camera: '', iso: 0, shutter: 0, aperture: 0, focal: 0 } };
}

// Las decodificaciones van de una en una (cada RAW puede ocupar cientos de MB), pero lo que
// pide el usuario en ese momento (abrir una foto, ver al 100 %, exportar) pasa delante de la
// importacion en segundo plano.
const queue = [];
let busy = false;
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const j = queue.shift();
    try { j.res(await (isRawName(j.file.name) ? decodeRaw(j.file, j.half) : decodeBitmap(j.file))); }
    catch (e) { j.rej(e); }
  }
  busy = false;
}
export function decodeFile(file, { half = false, priority = false } = {}) {
  return new Promise((res, rej) => {
    const job = { file, half, res, rej };
    if (priority) queue.unshift(job); else queue.push(job);
    pump();
  });
}

// Reduccion por promedio de area en luz lineal (sin aliasing ni cambio de tono).
export function resizeArea(src, sw, sh, dw, dh) {
  if (dw >= sw && dh >= sh) return src;
  const dst = new Uint16Array(dw * dh * 3);
  const xs = sw / dw, ys = sh / dh;
  const x0 = new Int32Array(dw), x1 = new Int32Array(dw);
  const wl = new Float32Array(dw), wr = new Float32Array(dw);
  for (let dx = 0; dx < dw; dx++) {
    const a = dx * xs, b = Math.min(sw, (dx + 1) * xs);
    const i0 = Math.floor(a), i1 = Math.min(sw - 1, Math.ceil(b) - 1);
    x0[dx] = i0; x1[dx] = i1;
    if (i0 === i1) { wl[dx] = b - a; wr[dx] = 0; } else { wl[dx] = 1 - (a - i0); wr[dx] = b - i1; }
  }
  const acc = new Float32Array(dw * 3);
  const norm = 1 / (xs * ys);
  for (let dy = 0; dy < dh; dy++) {
    const a = dy * ys, b = Math.min(sh, (dy + 1) * ys);
    const j0 = Math.floor(a), j1 = Math.min(sh - 1, Math.ceil(b) - 1);
    acc.fill(0);
    for (let sy = j0; sy <= j1; sy++) {
      const wy = j0 === j1 ? b - a : sy === j0 ? 1 - (a - j0) : sy === j1 ? b - j1 : 1;
      const row = sy * sw * 3;
      for (let dx = 0; dx < dw; dx++) {
        const i0 = x0[dx], i1 = x1[dx];
        let p = row + i0 * 3;
        let r = src[p] * wl[dx], g = src[p + 1] * wl[dx], bl = src[p + 2] * wl[dx];
        for (let sx = i0 + 1; sx < i1; sx++) {
          p += 3;
          r += src[p]; g += src[p + 1]; bl += src[p + 2];
        }
        if (i1 > i0) {
          p = row + i1 * 3;
          r += src[p] * wr[dx]; g += src[p + 1] * wr[dx]; bl += src[p + 2] * wr[dx];
        }
        const o = dx * 3;
        acc[o] += r * wy; acc[o + 1] += g * wy; acc[o + 2] += bl * wy;
      }
    }
    const orow = dy * dw * 3;
    for (let i = 0; i < dw * 3; i++) {
      const v = acc[i] * norm + 0.5;
      dst[orow + i] = v > 65535 ? 65535 : v;
    }
  }
  return dst;
}
