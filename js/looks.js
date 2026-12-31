// Simulaciones de pelicula: cada una es una receta de color que se hornea a un LUT 3D,
// de modo que recetas propias y LUTs importados (.cube / HaldCLUT) siguen el mismo camino.
//
// Las recetas son interpretaciones propias "al estilo de" emulsiones clasicas, no perfiles
// medidos. Campos de una receta:
//   bw:[r,g,b]      mezcla de canales para blanco y negro
//   hue:[[centro°, ancho°, giro°, satMul, lumAdd], ...]  ajustes por gama de color
//   sat, satHi      saturacion global / en las luces
//   contrast, pivot curva en S;  gamma  medios tonos (<1 aclara)
//   black, white    niveles de salida (negro levantado, blanco apagado)
//   gain:[r,g,b]    ganancia por canal;  rgbGamma:[r,g,b]  gamma por canal
//   shadowTint / highTint:[r,g,b]  virado de sombras / luces

export const LOOKS = [
  // Negativo color
  { id: 'retrato400', group: 'Negativo color', name: 'Retrato 400', hint: 'estilo Portra 400',
    sat: 0.92, satHi: 0.85, contrast: 0.04, black: 0.02, gain: [1.02, 1.0, 0.97],
    hue: [[120, 50, -8, 0.85, 0], [220, 40, -6, 0.9, 0], [25, 30, 0, 1.05, 0.01]],
    shadowTint: [0, 0.008, 0.014], highTint: [0.015, 0.008, -0.01] },
  { id: 'retrato160', group: 'Negativo color', name: 'Retrato 160', hint: 'estilo Portra 160',
    sat: 0.86, satHi: 0.85, contrast: -0.06, black: 0.025, gamma: 0.96, gain: [1.015, 1.0, 0.98],
    hue: [[120, 50, -6, 0.85, 0], [220, 40, -5, 0.9, 0]],
    shadowTint: [0, 0.006, 0.01], highTint: [0.012, 0.006, -0.006] },
  { id: 'oro200', group: 'Negativo color', name: 'Oro 200', hint: 'estilo Gold 200',
    sat: 1.06, contrast: 0.12, black: 0.012, gain: [1.04, 1.01, 0.93],
    hue: [[110, 50, -12, 1.0, 0], [10, 30, 0, 1.1, 0], [50, 30, -4, 1.1, 0.01]],
    shadowTint: [0.01, 0, -0.01], highTint: [0.022, 0.012, -0.02] },
  { id: 'ultra400', group: 'Negativo color', name: 'Ultra 400', hint: 'estilo Ultramax 400',
    sat: 1.16, contrast: 0.2, black: 0.008, gain: [1.025, 1.0, 0.96],
    hue: [[215, 45, -4, 1.15, -0.02], [5, 30, 0, 1.1, 0]],
    shadowTint: [0, 0, 0.01], highTint: [0.015, 0.008, -0.012] },
  { id: 'ektar100', group: 'Negativo color', name: 'Vivo 100', hint: 'estilo Ektar 100',
    sat: 1.26, contrast: 0.22, black: 0.004,
    hue: [[215, 45, -8, 1.15, -0.02], [5, 30, -2, 1.1, 0], [120, 50, 4, 1.05, 0]],
    shadowTint: [-0.005, 0, 0.012], highTint: [0.008, 0.004, -0.004] },
  { id: 'superia400', group: 'Negativo color', name: 'Súper 400', hint: 'estilo Superia 400',
    sat: 1.03, contrast: 0.15, black: 0.012,
    hue: [[120, 60, 12, 1.05, -0.01], [215, 40, -6, 1.0, 0], [5, 25, 3, 1.05, 0]],
    shadowTint: [-0.01, 0.012, 0.008], highTint: [0.01, -0.004, 0.005] },
  { id: 'pro400h', group: 'Negativo color', name: 'Pastel 400', hint: 'estilo Pro 400H',
    sat: 0.9, satHi: 0.8, contrast: -0.08, black: 0.03, gamma: 0.93,
    hue: [[130, 60, 15, 0.85, 0.02], [215, 40, -8, 0.9, 0.02]],
    shadowTint: [-0.004, 0.008, 0.01], highTint: [0, 0.008, 0.004] },
  // Diapositiva
  { id: 'velvia50', group: 'Diapositiva', name: 'Intensa 50', hint: 'estilo Velvia 50',
    sat: 1.42, contrast: 0.3,
    hue: [[120, 55, 4, 1.15, -0.01], [225, 40, 4, 1.2, -0.03], [5, 25, -2, 1.1, 0]],
    shadowTint: [0.004, -0.006, 0.01] },
  { id: 'provia100', group: 'Diapositiva', name: 'Estándar 100', hint: 'estilo Provia 100F',
    sat: 1.1, contrast: 0.15, gain: [0.995, 1.0, 1.01],
    hue: [[215, 40, -3, 1.05, 0]] },
  { id: 'astia100', group: 'Diapositiva', name: 'Suave 100', hint: 'estilo Astia 100F',
    sat: 1.05, satHi: 0.9, contrast: 0.05, black: 0.008, gamma: 0.97,
    hue: [[25, 30, 0, 1.0, 0.012]] },
  { id: 'croma64', group: 'Diapositiva', name: 'Croma 64', hint: 'estilo Kodachrome 64',
    sat: 1.1, contrast: 0.28,
    hue: [[5, 30, -3, 1.2, -0.03], [220, 40, -5, 1.1, -0.04], [55, 30, -5, 1.1, 0], [120, 50, -6, 0.9, -0.02]],
    shadowTint: [0, 0, 0.01], highTint: [0.015, 0.008, -0.012] },
  // Cine
  { id: 'cine500t', group: 'Cine', name: 'Cine 500T', hint: 'negativo de tungsteno',
    sat: 0.95, contrast: 0.1, black: 0.025, gain: [0.96, 1.0, 1.05],
    hue: [[0, 30, 8, 1.1, 0.01], [120, 50, 14, 0.85, -0.01]],
    shadowTint: [-0.015, 0.005, 0.02], highTint: [0.02, 0.005, -0.01] },
  { id: 'cine250d', group: 'Cine', name: 'Cine 250D', hint: 'negativo de luz día',
    sat: 0.9, satHi: 0.85, contrast: 0.05, black: 0.03, white: 0.97,
    hue: [[120, 50, 8, 0.85, 0], [215, 40, -8, 0.95, -0.01]],
    shadowTint: [-0.008, 0.004, 0.012], highTint: [0.014, 0.006, -0.008] },
  { id: 'eterna', group: 'Cine', name: 'Cine suave', hint: 'estilo Eterna',
    sat: 0.75, contrast: -0.15, black: 0.035, white: 0.96,
    hue: [[120, 50, 6, 0.9, 0]],
    shadowTint: [-0.006, 0.004, 0.008] },
  { id: 'tealorange', group: 'Cine', name: 'Teal & Orange', hint: 'etalonaje de cine',
    sat: 1.05, contrast: 0.15, black: 0.01,
    hue: [[25, 40, 0, 1.2, 0.01], [200, 70, -12, 1.05, -0.01], [120, 50, 30, 0.7, -0.02]],
    shadowTint: [-0.025, 0.008, 0.03], highTint: [0.03, 0.01, -0.025] },
  { id: 'bleach', group: 'Cine', name: 'Bleach bypass', hint: 'sin blanqueo',
    sat: 0.55, contrast: 0.38, black: 0, gamma: 1.04,
    shadowTint: [-0.004, 0, 0.006] },
  // Digital clasico
  { id: 'cromoclasico', group: 'Estilos', name: 'Cromo clásico', hint: 'estilo Classic Chrome',
    sat: 0.78, contrast: 0.2, black: 0.008,
    hue: [[215, 50, -12, 0.8, -0.04], [0, 30, 4, 0.85, -0.02], [115, 50, -10, 0.75, -0.02]],
    shadowTint: [0, 0.004, 0.008] },
  { id: 'negclasico', group: 'Estilos', name: 'Negativo clásico', hint: 'estilo Classic Neg',
    sat: 0.86, contrast: 0.25, black: 0.01,
    hue: [[125, 55, 18, 0.8, -0.04], [5, 30, 6, 1.1, 0], [215, 45, -10, 0.9, -0.02]],
    shadowTint: [-0.012, 0.006, 0.012], highTint: [0.015, 0, -0.008] },
  { id: 'cruzado', group: 'Estilos', name: 'Proceso cruzado', hint: 'diapositiva en C-41',
    sat: 1.15, contrast: 0.22, rgbGamma: [0.88, 0.92, 1.2],
    shadowTint: [-0.01, 0, 0.03], highTint: [0.02, 0.025, -0.04] },
  { id: 'mate', group: 'Estilos', name: 'Mate', hint: 'negros levantados',
    sat: 0.85, contrast: -0.04, black: 0.07, white: 0.95,
    shadowTint: [0, 0.003, 0.008] },
  // Blanco y negro
  { id: 'tx400', group: 'Blanco y negro', name: 'TX 400', hint: 'estilo Tri-X 400',
    bw: [0.3, 0.55, 0.15], contrast: 0.3, black: 0.015 },
  { id: 'hp5', group: 'Blanco y negro', name: 'HP 400', hint: 'estilo HP5 Plus',
    bw: [0.25, 0.6, 0.15], contrast: 0.12, black: 0.03, gamma: 0.96 },
  { id: 'acros', group: 'Blanco y negro', name: 'Fino 100', hint: 'estilo Acros 100',
    bw: [0.35, 0.5, 0.15], contrast: 0.2, black: 0.004 },
  { id: 'rojo25', group: 'Blanco y negro', name: 'Filtro rojo', hint: 'cielos dramáticos',
    bw: [0.75, 0.3, -0.05], contrast: 0.26, black: 0.008 },
  { id: 'sepia', group: 'Blanco y negro', name: 'Sepia', hint: 'virado cálido',
    bw: [0.3, 0.55, 0.15], contrast: 0.1, black: 0.02, white: 0.97,
    gain: [1.04, 1.0, 0.9], shadowTint: [0.02, 0.008, -0.01], highTint: [0.02, 0.01, -0.02] },
];

const LR = 0.2126, LG = 0.7152, LB = 0.0722;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

function rgb2hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1) + 1e-6);
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, Math.min(s, 1), l];
}
function hsl2rgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; } else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; } else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
  const m = l - c / 2;
  return [r + m, g + m, b + m];
}
function scurve(x, k, p) {
  x = clamp01(x);
  const g = Math.exp(k);
  return x < p ? p * Math.pow(x / p, g) : 1 - (1 - p) * Math.pow((1 - x) / (1 - p), g);
}
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function applyLook(p, r, g, b) {
  if (p.bw) {
    const m = clamp01(p.bw[0] * r + p.bw[1] * g + p.bw[2] * b);
    r = g = b = m;
  } else {
    if (p.hue) {
      let [h, s, l] = rgb2hsl(r, g, b);
      let dh = 0, sm = 1, dl = 0;
      const gate = sstep(0.02, 0.2, s);
      for (const [c, w, shift, satMul, lum] of p.hue) {
        let d = Math.abs(h - c) % 360;
        if (d > 180) d = 360 - d;
        let k = 1 - d / w;
        if (k <= 0) continue;
        k = k * k * (3 - 2 * k) * gate;
        dh += shift * k; sm *= 1 + (satMul - 1) * k; dl += lum * k;
      }
      [r, g, b] = hsl2rgb(h + dh, clamp01(s * sm), clamp01(l + dl * s));
    }
    let L = LR * r + LG * g + LB * b;
    let k = p.sat ?? 1;
    if (p.satHi != null) k *= 1 + (p.satHi - 1) * sstep(0.55, 1, L);
    r = L + (r - L) * k; g = L + (g - L) * k; b = L + (b - L) * k;
  }
  const gn = p.gain || [1, 1, 1], gg = p.rgbGamma || [1, 1, 1];
  const out = [r * gn[0], g * gn[1], b * gn[2]];
  const piv = p.pivot ?? 0.45, bl = p.black ?? 0, wh = p.white ?? 1;
  for (let i = 0; i < 3; i++) {
    let v = clamp01(out[i]);
    if (p.gamma && p.gamma !== 1) v = Math.pow(v, p.gamma);
    if (gg[i] !== 1) v = Math.pow(v, gg[i]);
    if (p.contrast) v = scurve(v, p.contrast, piv);
    out[i] = bl + v * (wh - bl);
  }
  if (p.shadowTint || p.highTint) {
    const L = LR * out[0] + LG * out[1] + LB * out[2];
    const ws = (1 - L) * (1 - L) * 4 * Math.min(L * 4, 1) * 0.6, whi = L * L * Math.min((1 - L) * 5, 1) * 2.2;
    for (let i = 0; i < 3; i++) {
      if (p.shadowTint) out[i] += p.shadowTint[i] * ws;
      if (p.highTint) out[i] += p.highTint[i] * whi;
    }
  }
  return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2])];
}

export function bakeLook(p, size = 33) {
  const data = new Float32Array(size * size * size * 3);
  const k = 1 / (size - 1);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const o = applyLook(p, r * k, g * k, b * k);
    data[i++] = o[0]; data[i++] = o[1]; data[i++] = o[2];
  }
  return { size, data };
}

// Adobe/Resolve .cube (solo 3D). El rojo varia mas rapido, igual que en la textura.
export function parseCube(text) {
  let size = 0, title = '';
  let lo = [0, 0, 0], hi = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const c = line.charCodeAt(0);
    if ((c >= 48 && c <= 57) || c === 45 || c === 46 || c === 43) {
      const p = line.split(/\s+/);
      if (p.length >= 3) vals.push(+p[0], +p[1], +p[2]);
      continue;
    }
    const up = line.toUpperCase();
    if (up.startsWith('TITLE')) title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (up.startsWith('LUT_3D_SIZE')) size = parseInt(line.split(/\s+/)[1], 10);
    else if (up.startsWith('LUT_1D_SIZE')) throw new Error('Es un LUT 1D; solo se admiten LUT 3D.');
    else if (up.startsWith('DOMAIN_MIN')) lo = line.split(/\s+/).slice(1, 4).map(Number);
    else if (up.startsWith('DOMAIN_MAX')) hi = line.split(/\s+/).slice(1, 4).map(Number);
  }
  if (!size || size < 2 || size > 129) throw new Error('Falta LUT_3D_SIZE o el tamaño no es válido.');
  if (vals.length !== size * size * size * 3) {
    throw new Error(`El LUT está incompleto: ${vals.length / 3} entradas, se esperaban ${size ** 3}.`);
  }
  const data = new Float32Array(vals);
  if (lo.some((v) => v !== 0) || hi.some((v) => v !== 1)) {
    for (let i = 0; i < data.length; i++) { const ch = i % 3; data[i] = (data[i] - lo[ch]) / (hi[ch] - lo[ch]); }
  }
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) throw new Error('El LUT contiene valores no numéricos.');
  return { size, data, title };
}

// HaldCLUT en PNG (formato de las colecciones de RawTherapee / darktable).
export async function parseHald(file) {
  const bmp = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const w = bmp.width, h = bmp.height;
  const level = Math.round(Math.cbrt(w));
  const size = level * level;
  if (w !== h || level * level * level !== w) { bmp.close(); throw new Error('La imagen no es un HaldCLUT válido (debe ser cuadrada, p. ej. 512×512 o 1728×1728).'); }
  const cv = new OffscreenCanvas(w, h);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = cx.getImageData(0, 0, w, h).data;
  const data = new Float32Array(size * size * size * 3);
  for (let i = 0, n = w * h; i < n; i++) {
    data[i * 3] = px[i * 4] / 255; data[i * 3 + 1] = px[i * 4 + 1] / 255; data[i * 3 + 2] = px[i * 4 + 2] / 255;
  }
  return { size, data, title: '' };
}
