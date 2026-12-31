// Exportacion a resolucion completa: se vuelve a decodificar el RAW con demosaico
// de calidad y se renderiza por franjas, para no depender del tamano del canvas.
import { decodeFile, resizeArea } from './raw.js';

const STRIP = 512;
const tick = () => new Promise((r) => setTimeout(r, 0));

function tiff16(w, h, rgb) {
  const dataLen = rgb.byteLength;
  const ifdOff = 8 + dataLen;
  const N = 10;
  const ifdLen = 2 + N * 12 + 4;
  const head = new DataView(new ArrayBuffer(8));
  head.setUint16(0, 0x4949, false); head.setUint16(2, 42, true); head.setUint32(4, ifdOff, true);
  const tail = new DataView(new ArrayBuffer(ifdLen + 6));
  let o = 0;
  tail.setUint16(o, N, true); o += 2;
  const ent = (tag, type, count, val) => {
    tail.setUint16(o, tag, true); tail.setUint16(o + 2, type, true); tail.setUint32(o + 4, count, true);
    if (type === 3 && count === 1) tail.setUint16(o + 8, val, true); else tail.setUint32(o + 8, val, true);
    o += 12;
  };
  ent(256, 4, 1, w); ent(257, 4, 1, h);
  ent(258, 3, 3, ifdOff + ifdLen);   // BitsPerSample -> 16,16,16
  ent(259, 3, 1, 1);                 // sin compresion
  ent(262, 3, 1, 2);                 // RGB
  ent(273, 4, 1, 8);                 // StripOffsets
  ent(277, 3, 1, 3);
  ent(278, 4, 1, h);
  ent(279, 4, 1, dataLen);
  ent(284, 3, 1, 1);
  tail.setUint32(o, 0, true); o += 4;
  tail.setUint16(o, 16, true); tail.setUint16(o + 2, 16, true); tail.setUint16(o + 4, 16, true);
  return new Blob([head.buffer, rgb.buffer, tail.buffer], { type: 'image/tiff' });
}

// opts: { format: 'jpeg'|'png'|'tiff', quality: 0..1, longEdge: px|0 }
export async function renderItem(engine, item, settings, opts, onProgress = () => {}, isCancelled = () => false) {
  onProgress(0, 'decodificando');
  let img = await decodeFile(item.file, { half: false, priority: true });
  let { data, w, h } = img;
  img = null;
  const odd = settings.rot & 1;
  // El tamano pedido se refiere al resultado ya recortado, no al fotograma entero.
  const outDims = () => {
    const fw = odd ? h : w, fh = odd ? w : h;
    return [Math.max(1, Math.round(fw * settings.cropW)), Math.max(1, Math.round(fh * settings.cropH))];
  };
  let [ow, oh] = outDims();
  const k = Math.min(1, (opts.longEdge || Infinity) / Math.max(ow, oh), engine.maxTex / Math.max(w, h));
  if (k < 1) {
    const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
    data = resizeArea(data, w, h, nw, nh);
    w = nw; h = nh;
    [ow, oh] = outDims();
    await tick();
  }
  const src = engine.createSource(data, w, h);
  data = null;
  try {
    if (opts.format === 'tiff') {
      const rgb = new Uint16Array(ow * oh * 3);
      for (let y = 0; y < oh; y += STRIP) {
        if (isCancelled()) throw new DOMException('cancelado', 'AbortError');
        const rows = Math.min(STRIP, oh - y);
        const px = engine.renderPixels(src, settings, ow, oh, y, rows, 'u16');
        let o = y * ow * 3;
        for (let i = 0, n = ow * rows * 4; i < n; i += 4) { rgb[o++] = px[i]; rgb[o++] = px[i + 1]; rgb[o++] = px[i + 2]; }
        onProgress((y + rows) / oh, 'revelando');
        await tick();
      }
      return { blob: tiff16(ow, oh, rgb), w: ow, h: oh, ext: 'tif' };
    }
    const cv = new OffscreenCanvas(ow, oh);
    const cx = cv.getContext('2d');
    for (let y = 0; y < oh; y += STRIP) {
      if (isCancelled()) throw new DOMException('cancelado', 'AbortError');
      const rows = Math.min(STRIP, oh - y);
      const px = engine.renderPixels(src, settings, ow, oh, y, rows, 'u8');
      cx.putImageData(new ImageData(px, ow, rows), 0, y);
      onProgress((y + rows) / oh, 'revelando');
      await tick();
    }
    const png = opts.format === 'png';
    const blob = await cv.convertToBlob(png ? { type: 'image/png' } : { type: 'image/jpeg', quality: opts.quality ?? 0.95 });
    return { blob, w: ow, h: oh, ext: png ? 'png' : 'jpg' };
  } finally {
    engine.deleteSource(src);
  }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}

// Nombre libre en el lote y, si se guarda en carpeta, tambien en disco: nunca se
// sobrescribe un archivo existente (podria ser el original).
export async function freeName(dir, base, ext, used) {
  for (let n = 1; n < 10000; n++) {
    const name = n === 1 ? `${base}.${ext}` : `${base}-${n}.${ext}`;
    if (used.has(name.toLowerCase())) continue;
    if (dir) {
      try { await dir.getFileHandle(name); continue; }
      catch (e) { if (e.name !== 'NotFoundError') throw e; }
    }
    used.add(name.toLowerCase());
    return name;
  }
  throw new Error('No se encontró un nombre de archivo libre.');
}

export async function saveToDir(dir, blob, name) {
  const fh = await dir.getFileHandle(name, { create: true });
  const ws = await fh.createWritable();
  await ws.write(blob);
  await ws.close();
}
