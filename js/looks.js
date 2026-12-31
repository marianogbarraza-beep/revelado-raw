// Film simulations. Each stock is a recipe that is baked into a 3D LUT, so built-in
// stocks and imported LUTs (.cube / HaldCLUT) share one code path in the shader.
//
// These are hand-built interpretations of each emulsion's published character
// (contrast, palette, colour crossover, grain), not measured profiles.
//
// Recipe fields
//   t      tone curve: c contrast, toe (+ soft / - crushed shadows), sh (+ soft highlights),
//          mid (midtone lift), black / white (output range: faded blacks, dull whites)
//   cross  per-channel curve offsets {r,g,b:[shadows, mids, highlights]} -> colour crossover
//   bands  per-hue tweaks {r,o,y,g,a,b,p,m:[hue shift °, saturation ±, luminance ±]}
//   sat, vib, satHi   saturation, vibrance, saturation in the highlights
//   density  how much saturated colours darken (subtractive dye behaviour)
//   warm, tint  white balance bias (+warm / +magenta)
//   bw     [r,g,b] spectral mix for black & white (in linear light)
//   mix    3x3 channel matrix (false-colour stocks)
//   grain  [amount, size] and halation: applied to the photo when the stock is picked

const F = (id, group, name, hint, p) => ({ id, group, name, hint, ...p });
const CN = 'Color Negative', SL = 'Slide Film', MP = 'Motion Picture', FJ = 'Fujifilm Simulations',
  BW = 'Black & White', IC = 'Instant & Creative';

export const LOOKS = [
  // ---- Color negative ----
  F('portra160', CN, 'Kodak Portra 160', 'Soft, low-contrast portrait negative', {
    t: { c: -0.04, black: 0.02, white: 0.985, toe: 0.5, sh: 0.6 }, warm: 0.02, sat: 0.9, satHi: 0.82, density: 0.1,
    bands: { o: [0, 0.04, 0.02], y: [-4, -0.1, 0], g: [-10, -0.2, -0.02], a: [-6, -0.1, 0], b: [-6, -0.08, -0.02] },
    cross: { r: [-0.004, 0, 0.01], b: [0.012, 0, -0.012] }, grain: [14, 35] }),
  F('portra400', CN, 'Kodak Portra 400', 'The wedding and portrait standard: warm skin, gentle contrast', {
    t: { c: 0.05, black: 0.018, white: 0.985, toe: 0.4, sh: 0.55 }, warm: 0.035, sat: 0.95, satHi: 0.85, density: 0.12,
    bands: { o: [0, 0.06, 0.02], y: [-5, -0.08, 0], g: [-10, -0.16, -0.02], a: [-6, -0.08, 0], b: [-6, -0.06, -0.02] },
    cross: { r: [-0.004, 0, 0.012], g: [0.004, 0, 0.004], b: [0.014, 0, -0.014] }, grain: [22, 45] }),
  F('portra800', CN, 'Kodak Portra 800', 'Warmer and punchier Portra with visible grain', {
    t: { c: 0.12, black: 0.025, white: 0.985, toe: 0.3, sh: 0.5 }, warm: 0.05, sat: 1.0, satHi: 0.85, density: 0.15,
    bands: { o: [2, 0.08, 0.01], y: [-6, -0.05, 0], g: [-8, -0.1, -0.03], b: [-4, 0, -0.03] },
    cross: { r: [0, 0.004, 0.014], g: [0.006, 0, 0.004], b: [0.016, -0.004, -0.018] }, grain: [34, 55] }),
  F('ektar100', CN, 'Kodak Ektar 100', 'Ultra-fine grain, vivid saturation, strong blues and reds', {
    t: { c: 0.26, toe: -0.2, sh: 0.2 }, sat: 1.28, vib: 0.1, density: 0.28,
    bands: { r: [-2, 0.1, 0], o: [0, 0.05, 0], g: [4, 0.08, 0], a: [-4, 0.1, 0], b: [-8, 0.15, -0.03] },
    cross: { r: [-0.006, 0, 0.006], b: [0.01, 0, -0.004] }, grain: [8, 25] }),
  F('gold200', CN, 'Kodak Gold 200', 'Golden, nostalgic consumer film', {
    t: { c: 0.15, black: 0.012, toe: 0.1, sh: 0.4 }, warm: 0.07, sat: 1.08, density: 0.15,
    bands: { r: [2, 0.08, 0], o: [0, 0.08, 0.01], y: [-4, 0.12, 0.02], g: [-12, 0, -0.02], b: [-4, -0.05, -0.02] },
    cross: { r: [0, 0.005, 0.02], g: [0.004, 0.004, 0.012], b: [0.012, -0.006, -0.03] }, grain: [26, 50] }),
  F('ultramax400', CN, 'Kodak Ultramax 400', 'Punchy, saturated everyday film', {
    t: { c: 0.2, toe: -0.1, sh: 0.3 }, warm: 0.05, sat: 1.18, density: 0.2,
    bands: { r: [0, 0.12, 0], o: [0, 0.06, 0], g: [-6, 0.05, -0.02], b: [-4, 0.15, -0.03] },
    cross: { r: [0, 0, 0.014], b: [0.01, -0.004, -0.016] }, grain: [30, 55] }),
  F('colorplus200', CN, 'Kodak ColorPlus 200', 'Vintage warm tones with slightly faded blacks', {
    t: { c: 0.1, black: 0.03, toe: 0.4, sh: 0.4 }, warm: 0.07, sat: 1.04,
    bands: { r: [6, 0.06, 0], o: [0, 0.05, 0], g: [-10, -0.05, -0.02], b: [-6, -0.1, 0] },
    cross: { r: [0.006, 0.004, 0.016], g: [0.01, 0.002, 0.008], b: [0.004, -0.006, -0.024] }, grain: [28, 55] }),
  F('pro400h', CN, 'Fujifilm Pro 400H', 'Airy pastels, minty greens, bright skin', {
    t: { c: -0.08, black: 0.03, white: 0.985, toe: 0.5, sh: 0.6, mid: 0.25 }, warm: -0.01, tint: -0.012, sat: 0.88, satHi: 0.8,
    bands: { o: [-2, 0.02, 0.02], y: [4, -0.1, 0.01], g: [14, -0.15, 0.04], a: [6, -0.05, 0.03], b: [-8, -0.1, 0.02] },
    cross: { r: [-0.008, 0, 0.004], g: [0.01, 0.004, 0.006], b: [0.012, 0.004, 0] }, grain: [20, 42] }),
  F('superia400', CN, 'Fujifilm Superia X-TRA 400', 'Cool greens, magenta highlights, strong reds', {
    t: { c: 0.18, black: 0.012, sh: 0.3 }, sat: 1.05, density: 0.18,
    bands: { r: [2, 0.1, 0], g: [10, 0.05, -0.02], a: [4, 0.05, 0], b: [-6, 0, -0.02] },
    cross: { r: [-0.01, 0, 0.012], g: [0.012, 0, -0.006], b: [0.008, 0, 0.006] }, grain: [30, 52] }),
  F('c200', CN, 'Fujicolor C200', 'Budget Fuji: cool greens and cyan shadows', {
    t: { c: 0.12, black: 0.015, sh: 0.3 }, sat: 1.0,
    bands: { o: [0, 0.03, 0], g: [8, 0, -0.01], b: [-6, 0.04, 0] },
    cross: { r: [-0.008, 0, 0.006], g: [0.008, 0.002, 0], b: [0.01, 0, -0.004] }, grain: [26, 50] }),
  F('reala100', CN, 'Fujicolor Reala 100', 'Natural, accurate colour with fine grain', {
    t: { c: 0.1, toe: 0.2, sh: 0.4 }, sat: 1.02,
    bands: { o: [0, 0.03, 0.01], g: [4, 0, 0] }, cross: { b: [0.004, 0, -0.004] }, grain: [10, 30] }),
  F('vista200', CN, 'Agfa Vista 200', 'Saturated reds with a warm magenta lean', {
    t: { c: 0.15, sh: 0.3 }, warm: 0.03, tint: 0.008, sat: 1.12,
    bands: { r: [-2, 0.18, 0], o: [0, 0.06, 0], g: [-4, 0, -0.02], b: [0, 0.05, -0.02] },
    cross: { r: [0.004, 0, 0.012], b: [0.006, 0, -0.012] }, grain: [26, 50] }),
  F('cs800t', CN, 'CineStill 800T', 'Tungsten cinema stock: teal shadows and red halation', {
    t: { c: 0.12, black: 0.02, toe: 0.2, sh: 0.5 }, warm: -0.09, sat: 0.96,
    bands: { r: [8, 0.1, 0.01], o: [4, 0.05, 0], g: [12, -0.12, -0.01], b: [-8, 0.05, 0] },
    cross: { r: [-0.02, 0, 0.02], g: [0.004, 0, 0.004], b: [0.03, 0.006, -0.012] }, grain: [34, 55], halation: 65 }),
  F('cs400d', CN, 'CineStill 400D', 'Daylight cinema stock with soft halation', {
    t: { c: 0.1, toe: 0.3, sh: 0.5 }, warm: 0.02, sat: 0.98,
    bands: { o: [0, 0.05, 0.01], g: [-4, -0.08, 0] },
    cross: { r: [-0.004, 0, 0.012], b: [0.01, 0, -0.01] }, grain: [22, 42], halation: 40 }),
  F('lomo800', CN, 'Lomography Color 800', 'Loud colour, heavy grain, deep contrast', {
    t: { c: 0.24, toe: -0.2, sh: 0.2 }, warm: 0.03, sat: 1.25, density: 0.2,
    bands: { r: [0, 0.1, 0], y: [-4, 0.1, 0], b: [-6, 0.1, -0.03] },
    cross: { r: [0.006, 0, 0.012], g: [0.008, 0, 0], b: [0.012, -0.004, -0.02] }, grain: [42, 60] }),

  // ---- Slide ----
  F('velvia50', SL, 'Fujichrome Velvia 50', 'The landscape legend: extreme saturation and contrast', {
    t: { c: 0.34, toe: -0.5, sh: 0.1 }, sat: 1.42, vib: 0.1, density: 0.32,
    bands: { r: [-2, 0.1, 0], o: [2, 0.05, 0], y: [0, 0.08, 0], g: [4, 0.15, -0.02], a: [0, 0.1, -0.02], b: [4, 0.2, -0.04], p: [6, 0.1, 0] },
    cross: { r: [0.006, 0, 0], g: [-0.008, 0, 0], b: [0.012, 0, 0] }, grain: [6, 22] }),
  F('velvia100', SL, 'Fujichrome Velvia 100', 'Vivid slide film, a touch gentler than Velvia 50', {
    t: { c: 0.3, toe: -0.4, sh: 0.15 }, sat: 1.34, density: 0.28,
    bands: { r: [0, 0.1, 0], g: [2, 0.12, -0.02], b: [2, 0.16, -0.03] },
    cross: { g: [-0.006, 0, 0], b: [0.008, 0, 0] }, grain: [7, 22] }),
  F('provia100f', SL, 'Fujichrome Provia 100F', 'Neutral, faithful all-round slide film', {
    t: { c: 0.18, toe: -0.1, sh: 0.2 }, warm: -0.01, sat: 1.1, density: 0.15,
    bands: { g: [2, 0.04, 0], b: [-3, 0.06, -0.01] }, grain: [6, 22] }),
  F('astia100f', SL, 'Fujichrome Astia 100F', 'Soft slide film made for skin tones', {
    t: { c: 0.06, toe: 0.2, sh: 0.4 }, sat: 1.02, satHi: 0.9,
    bands: { r: [0, 0.04, 0], o: [0, 0.03, 0.02] }, grain: [6, 22] }),
  F('kodachrome64', SL, 'Kodak Kodachrome 64', 'Deep reds, dark blues, rich blacks', {
    t: { c: 0.32, toe: -0.4, sh: 0.25 }, warm: 0.02, sat: 1.12, density: 0.38,
    bands: { r: [-3, 0.2, -0.03], o: [0, 0.06, 0], y: [-5, 0.1, 0], g: [-6, -0.1, -0.03], a: [-4, 0, -0.02], b: [-5, 0.1, -0.05] },
    cross: { r: [0, 0, 0.014], g: [0, 0, 0.006], b: [0.012, 0, -0.014] }, grain: [10, 28] }),
  F('kodachrome25', SL, 'Kodak Kodachrome 25', 'Finer, calmer Kodachrome', {
    t: { c: 0.28, toe: -0.3, sh: 0.25 }, sat: 1.08, density: 0.32,
    bands: { r: [-3, 0.16, -0.02], y: [-4, 0.08, 0], g: [-5, -0.08, -0.02], b: [-4, 0.08, -0.04] },
    cross: { r: [0, 0, 0.01], b: [0.008, 0, -0.01] }, grain: [5, 18] }),
  F('e100', SL, 'Kodak Ektachrome E100', 'Clean, cool slide film with strong blues', {
    t: { c: 0.2, toe: -0.2, sh: 0.2 }, warm: -0.025, sat: 1.12, density: 0.2,
    bands: { g: [4, 0.04, 0], a: [0, 0.08, 0], b: [0, 0.14, -0.02] }, cross: { b: [0.01, 0.004, 0.004] }, grain: [7, 22] }),
  F('precisa100', SL, 'Agfa Precisa CT 100', 'Cool, blue-leaning slide film', {
    t: { c: 0.22, toe: -0.2, sh: 0.2 }, warm: -0.03, sat: 1.16,
    bands: { r: [0, 0.08, 0], a: [-4, 0.1, 0], b: [-4, 0.15, 0] },
    cross: { g: [0, 0.002, 0.004], b: [0.012, 0.004, 0.006] }, grain: [8, 24] }),

  // ---- Motion picture ----
  F('v50d', MP, 'Kodak Vision3 50D', 'Daylight cinema negative: wide latitude, finest grain', {
    t: { c: -0.02, black: 0.02, white: 0.98, toe: 0.5, sh: 0.7 }, warm: 0.015, sat: 0.92,
    bands: { o: [0, 0.05, 0.01], g: [-4, -0.1, 0], b: [-6, -0.04, 0] },
    cross: { r: [-0.006, 0, 0.008], b: [0.01, 0, -0.01] }, grain: [8, 24], halation: 15 }),
  F('v250d', MP, 'Kodak Vision3 250D', 'Daylight cinema negative, the modern film look', {
    t: { c: 0.02, black: 0.022, white: 0.98, toe: 0.5, sh: 0.7 }, warm: 0.02, sat: 0.93,
    bands: { o: [0, 0.05, 0.01], g: [-4, -0.1, 0], b: [-6, -0.04, 0] },
    cross: { r: [-0.008, 0, 0.01], b: [0.012, 0, -0.012] }, grain: [18, 38], halation: 20 }),
  F('v200t', MP, 'Kodak Vision3 200T', 'Tungsten cinema negative, cool and smooth', {
    t: { c: 0, black: 0.02, white: 0.98, toe: 0.5, sh: 0.7 }, warm: -0.04, sat: 0.92,
    bands: { r: [4, 0.05, 0], g: [6, -0.1, 0] },
    cross: { r: [-0.012, 0, 0.012], b: [0.018, 0.002, -0.008] }, grain: [16, 36], halation: 22 }),
  F('v500t', MP, 'Kodak Vision3 500T', 'Low-light cinema negative: teal shadows, warm highlights', {
    t: { c: 0.04, black: 0.025, white: 0.98, toe: 0.45, sh: 0.7 }, warm: -0.05, sat: 0.94,
    bands: { r: [6, 0.08, 0], g: [8, -0.12, -0.01], b: [-6, 0.04, 0] },
    cross: { r: [-0.016, 0, 0.016], g: [0.004, 0, 0.004], b: [0.024, 0.004, -0.01] }, grain: [30, 50], halation: 30 }),
  F('p2383d', MP, 'Vision3 250D + 2383 Print', 'Negative printed to Kodak 2383: the cinema release look', {
    t: { c: 0.3, black: 0.012, white: 0.985, toe: -0.45, sh: 0.7 }, warm: 0.02, sat: 0.98, density: 0.32,
    bands: { r: [2, 0.06, 0], o: [0, 0.08, 0.01], y: [-6, -0.05, 0], g: [-10, -0.2, -0.03], a: [-8, 0.05, -0.02], b: [-14, 0.05, -0.03] },
    cross: { r: [-0.02, 0, 0.016], g: [0, 0, 0.006], b: [0.02, -0.006, -0.026] }, grain: [18, 38], halation: 20 }),
  F('p2383t', MP, 'Vision3 500T + 2383 Print', 'Night-time cinema look: deep teal blacks, warm practicals', {
    t: { c: 0.32, black: 0.015, white: 0.985, toe: -0.4, sh: 0.7 }, warm: -0.02, sat: 0.96, density: 0.32,
    bands: { r: [4, 0.06, 0], o: [0, 0.08, 0.01], y: [-6, -0.05, 0], g: [-8, -0.2, -0.03], a: [-8, 0.05, -0.02], b: [-16, 0.08, -0.03] },
    cross: { r: [-0.026, 0, 0.018], g: [0.004, 0, 0.006], b: [0.026, -0.004, -0.024] }, grain: [28, 48], halation: 30 }),
  F('p3513', MP, 'Fujifilm 3513 Print', 'Fuji print stock: cooler, greener cinema look', {
    t: { c: 0.26, black: 0.014, toe: -0.3, sh: 0.6 }, sat: 0.94, density: 0.25,
    bands: { o: [0, 0.04, 0], g: [8, -0.1, -0.02], a: [4, 0.05, 0], b: [-8, 0, -0.02] },
    cross: { r: [-0.016, 0, 0.008], g: [0.008, 0.002, 0.006], b: [0.012, 0, -0.012] }, grain: [18, 38], halation: 15 }),
  F('eterna500t', MP, 'Fujifilm Eterna 500T', 'Muted, low-contrast Fuji cinema negative', {
    t: { c: -0.06, black: 0.03, white: 0.97, toe: 0.6, sh: 0.7 }, warm: -0.02, sat: 0.82,
    bands: { g: [6, -0.1, 0] },
    cross: { r: [-0.01, 0, 0.006], g: [0.006, 0, 0.004], b: [0.012, 0, -0.004] }, grain: [26, 46], halation: 18 }),
  F('doublex', MP, 'Eastman Double-X 5222', 'Classic black-and-white cinema negative', {
    bw: [0.30, 0.52, 0.18], t: { c: 0.26, black: 0.015, toe: -0.2, sh: 0.4 }, grain: [42, 50] }),

  // ---- Fujifilm in-camera simulations ----
  F('classicchrome', FJ, 'Classic Chrome', 'Muted documentary colour, dark cyan skies', {
    t: { c: 0.2, toe: -0.1, sh: 0.3 }, sat: 0.78, satHi: 0.85, density: 0.2,
    bands: { r: [4, -0.12, -0.02], o: [0, -0.05, 0], y: [-4, -0.1, 0], g: [-10, -0.25, -0.02], a: [-8, -0.1, -0.03], b: [-12, -0.18, -0.05] },
    cross: { g: [0.004, 0, 0], b: [0.008, 0, -0.004] } }),
  F('classicneg', FJ, 'Classic Neg', 'Hard contrast, teal greens, snapshot colour', {
    t: { c: 0.26, toe: -0.2, sh: 0.4 }, sat: 0.86, density: 0.25,
    bands: { r: [6, 0.1, 0], o: [2, 0, 0], y: [-6, -0.1, 0], g: [18, -0.2, -0.04], a: [6, -0.05, -0.03], b: [-10, -0.1, -0.02] },
    cross: { r: [-0.014, 0, 0.016], g: [0.008, 0, 0], b: [0.014, 0, -0.01] } }),
  F('proneghi', FJ, 'PRO Neg. Hi', 'Studio portrait colour with firm contrast', {
    t: { c: 0.14, sh: 0.4 }, sat: 0.94, bands: { o: [0, 0.03, 0.01], g: [2, -0.06, 0] } }),
  F('pronegstd', FJ, 'PRO Neg. Std', 'Soft, flat studio portrait colour', {
    t: { c: -0.04, toe: 0.3, sh: 0.5 }, sat: 0.88, bands: { o: [0, 0.02, 0.01], g: [2, -0.08, 0] } }),
  F('eterna', FJ, 'ETERNA Cinema', 'Flat, desaturated base for a cinematic grade', {
    t: { c: -0.14, black: 0.03, white: 0.965, toe: 0.5, sh: 0.6 }, sat: 0.76,
    bands: { g: [6, -0.08, 0] }, cross: { r: [-0.006, 0, 0], g: [0.004, 0, 0], b: [0.008, 0, 0] } }),
  F('eternabb', FJ, 'ETERNA Bleach Bypass', 'Silver-retention look: hard and desaturated', {
    t: { c: 0.36, black: 0.01, toe: -0.3, sh: 0.2 }, sat: 0.5, cross: { b: [0.006, 0, 0] } }),
  F('nostalgicneg', FJ, 'Nostalgic Neg', 'Amber highlights, 1970s colour-print warmth', {
    t: { c: 0.1, toe: 0.2, sh: 0.5 }, warm: 0.05, sat: 1.02,
    bands: { r: [4, 0.1, 0], o: [2, 0.08, 0], y: [-6, 0.05, 0.02], g: [-8, -0.1, -0.02], b: [-8, -0.1, 0] },
    cross: { r: [0.006, 0.004, 0.022], g: [0.004, 0.002, 0.01], b: [0.006, -0.004, -0.026] } }),
  F('realaace', FJ, 'REALA ACE', 'True-to-life colour with crisp tonality', {
    t: { c: 0.12, sh: 0.4 }, sat: 1.0, bands: { o: [0, 0.03, 0.01], g: [4, -0.04, 0], b: [-4, 0, 0] } }),

  // ---- Black & white ----
  F('trix400', BW, 'Kodak Tri-X 400', 'The photojournalism classic: gritty, deep blacks', {
    bw: [0.30, 0.50, 0.20], t: { c: 0.3, black: 0.012, toe: -0.3, sh: 0.35 }, grain: [45, 55] }),
  F('tmax100', BW, 'Kodak T-Max 100', 'Extremely fine grain, clean tonality', {
    bw: [0.26, 0.56, 0.18], t: { c: 0.22, toe: -0.1, sh: 0.3 }, grain: [10, 25] }),
  F('tmax400', BW, 'Kodak T-Max 400', 'Modern, smooth 400-speed film', {
    bw: [0.27, 0.55, 0.18], t: { c: 0.2, sh: 0.35 }, grain: [24, 38] }),
  F('tmax3200', BW, 'Kodak T-Max P3200', 'Coarse, moody low-light grain', {
    bw: [0.28, 0.52, 0.20], t: { c: 0.28, black: 0.03, toe: 0.2, sh: 0.3 }, grain: [78, 75] }),
  F('hp5', BW, 'Ilford HP5 Plus 400', 'Forgiving, soft-shouldered all-rounder', {
    bw: [0.28, 0.52, 0.20], t: { c: 0.14, black: 0.025, toe: 0.3, sh: 0.5 }, grain: [40, 55] }),
  F('fp4', BW, 'Ilford FP4 Plus 125', 'Smooth mid-speed film with rich midtones', {
    bw: [0.27, 0.54, 0.19], t: { c: 0.2, toe: 0.1, sh: 0.4 }, grain: [16, 32] }),
  F('delta100', BW, 'Ilford Delta 100', 'Sharp, fine-grained and contrasty', {
    bw: [0.26, 0.56, 0.18], t: { c: 0.25, toe: -0.2, sh: 0.3 }, grain: [9, 24] }),
  F('delta3200', BW, 'Ilford Delta 3200', 'Soft contrast with very heavy grain', {
    bw: [0.30, 0.50, 0.20], t: { c: 0.1, black: 0.04, white: 0.98, toe: 0.5, sh: 0.5 }, grain: [82, 80] }),
  F('panf50', BW, 'Ilford Pan F Plus 50', 'Slow, razor-sharp, high contrast', {
    bw: [0.25, 0.57, 0.18], t: { c: 0.36, toe: -0.4, sh: 0.2 }, grain: [6, 20] }),
  F('xp2', BW, 'Ilford XP2 Super 400', 'Chromogenic: creamy highlights, smooth grain', {
    bw: [0.28, 0.54, 0.18], t: { c: 0.08, toe: 0.3, sh: 0.6 }, grain: [14, 36] }),
  F('acros100', BW, 'Fujifilm Neopan Acros 100', 'Silky tonality with deep, clean blacks', {
    bw: [0.33, 0.50, 0.17], t: { c: 0.24, toe: -0.2, sh: 0.5 }, grain: [8, 22] }),
  F('fomapan400', BW, 'Fomapan 400', 'Old-school emulsion: glowing, grainy, blue-sensitive', {
    bw: [0.22, 0.48, 0.30], t: { c: 0.2, black: 0.03, toe: 0.3, sh: 0.4 }, grain: [52, 60] }),
  F('trixred', BW, 'Tri-X 400 + Red Filter', 'Black skies and dramatic clouds', {
    bw: [0.85, 0.25, -0.10], t: { c: 0.32, black: 0.012, toe: -0.3, sh: 0.35 }, grain: [45, 55] }),
  F('trixyellow', BW, 'Tri-X 400 + Yellow Filter', 'Darker skies, brighter skin', {
    bw: [0.45, 0.50, 0.05], t: { c: 0.3, black: 0.012, toe: -0.3, sh: 0.35 }, grain: [45, 55] }),
  F('hp5orange', BW, 'HP5 Plus + Orange Filter', 'Stronger separation for landscapes and portraits', {
    bw: [0.65, 0.40, -0.05], t: { c: 0.18, black: 0.025, toe: 0.2, sh: 0.5 }, grain: [40, 55] }),
  F('selenium', BW, 'Selenium Toned', 'Cool purple-brown darkroom toning', {
    bw: [0.28, 0.54, 0.18], t: { c: 0.22, sh: 0.4 },
    cross: { r: [0.008, 0.004, 0], g: [-0.004, 0, 0], b: [0.01, 0.004, 0] }, grain: [20, 35] }),
  F('sepia', BW, 'Sepia Toned', 'Warm brown darkroom toning', {
    bw: [0.28, 0.54, 0.18], t: { c: 0.1, black: 0.02, white: 0.97, sh: 0.4 },
    cross: { r: [0.03, 0.03, 0.012], g: [0.008, 0.008, 0.004], b: [-0.03, -0.035, -0.03] }, grain: [20, 35] }),
  F('cyanotype', BW, 'Cyanotype', 'Prussian-blue alternative process', {
    bw: [0.28, 0.54, 0.18], t: { c: 0.15, black: 0.02, sh: 0.4 },
    cross: { r: [-0.05, -0.08, -0.04], g: [0, -0.01, 0], b: [0.06, 0.06, 0.01] } }),

  // ---- Instant & creative ----
  F('polaroid600', IC, 'Polaroid 600', 'Faded blacks, creamy highlights, cyan-green shadows', {
    t: { c: -0.05, black: 0.06, white: 0.94, toe: 0.6, sh: 0.7 }, warm: 0.02, sat: 0.85,
    bands: { r: [4, 0, 0], g: [6, -0.15, 0], b: [-10, -0.15, 0] },
    cross: { r: [-0.01, 0.004, 0.02], g: [0.012, 0.004, 0.012], b: [0.014, -0.004, -0.03] }, grain: [24, 50] }),
  F('sx70', IC, 'Polaroid SX-70', 'Warm, washed-out vintage instant film', {
    t: { c: -0.1, black: 0.07, white: 0.93, toe: 0.6, sh: 0.7 }, warm: 0.05, sat: 0.75,
    bands: { g: [-8, -0.2, 0], b: [-14, -0.2, 0] },
    cross: { r: [0.004, 0.008, 0.02], g: [0.008, 0.004, 0.01], b: [0, -0.01, -0.035] }, grain: [20, 50] }),
  F('instax', IC, 'Fujifilm Instax', 'Cool, contrasty modern instant film', {
    t: { c: 0.2, black: 0.03, white: 0.97, toe: -0.1, sh: 0.5 }, warm: -0.02, sat: 1.02,
    bands: { g: [8, 0, 0], b: [-6, 0.05, 0] },
    cross: { r: [-0.01, 0, 0], g: [0.006, 0, 0.004], b: [0.012, 0.004, 0.004] }, grain: [16, 40] }),
  F('aerochrome', IC, 'Kodak Aerochrome (IR)', 'Infrared false colour: foliage turns red and pink', {
    t: { c: 0.2, sh: 0.3 }, sat: 1.15,
    bands: { y: [-75, 0.2, 0], g: [-125, 0.35, 0.02], a: [-20, 0.1, 0], b: [-8, 0.1, -0.03] }, grain: [18, 35] }),
  F('lomopurple', IC, 'LomoChrome Purple', 'Greens become purple, blues turn teal', {
    t: { c: 0.15, black: 0.02, sh: 0.3 }, sat: 1.05,
    bands: { y: [-50, 0, 0], g: [150, 0.1, -0.02], a: [-60, 0, 0], b: [-45, 0.1, 0] }, grain: [30, 50] }),
  F('redscale', IC, 'Redscale', 'Film shot through its base: everything red and amber', {
    mix: [[0.7, 0.5, 0.1], [0.25, 0.45, 0.05], [0.02, 0.08, 0.12]], t: { c: 0.2, black: 0.015, sh: 0.4 }, grain: [35, 50] }),
  F('xpro', IC, 'Cross Process', 'Slide film in C-41: yellow highlights, blue shadows', {
    t: { c: 0.28, toe: -0.3, sh: 0.2 }, sat: 1.2, bands: { b: [-10, 0.1, 0] },
    cross: { r: [-0.02, 0.01, 0.03], g: [0.01, 0.02, 0.03], b: [0.04, -0.01, -0.06] }, grain: [24, 45] }),
  F('bleach', IC, 'Bleach Bypass', 'Skipped bleach step: harsh contrast, drained colour', {
    t: { c: 0.4, toe: -0.3, sh: 0.2 }, sat: 0.5, density: 0.1, cross: { b: [0.006, 0, 0] }, grain: [30, 45] }),
  F('tealorange', IC, 'Teal & Orange', 'Blockbuster grade: warm skin against teal shadows', {
    t: { c: 0.16, sh: 0.3 }, sat: 1.05,
    bands: { r: [8, 0.1, 0], o: [0, 0.2, 0.01], y: [-10, 0.05, 0], g: [40, -0.3, -0.02], a: [4, 0.1, 0], b: [-22, 0.05, -0.01], p: [-30, -0.2, 0] },
    cross: { r: [-0.03, 0, 0.03], g: [0.008, 0, 0.008], b: [0.03, 0, -0.03] } }),
  F('matte', IC, 'Matte Fade', 'Lifted blacks and soft, muted colour', {
    t: { c: -0.04, black: 0.075, white: 0.95, toe: 0.5, sh: 0.5 }, sat: 0.85, cross: { b: [0.008, 0, 0] } }),
  F('expired', IC, 'Expired Film', 'Fogged base, colour shifts and heavy grain', {
    t: { c: -0.05, black: 0.06, white: 0.96, toe: 0.5, sh: 0.4 }, tint: 0.02, sat: 0.8,
    cross: { r: [0.01, 0.004, 0.01], g: [0.016, 0, -0.01], b: [-0.01, 0, 0.006] }, grain: [55, 65] }),
];

const LR = 0.2126, LG = 0.7152, LB = 0.0722;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toGam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

function rgb2hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2, d = mx - mn;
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

const BAND_KEYS = ['r', 'o', 'y', 'g', 'a', 'b', 'p', 'm'];
const BAND_HUE = [0, 30, 60, 120, 180, 225, 270, 315, 360];
const CURVE_N = 1024;

// Tone curve for one channel: S-curve, toe and shoulder shaping, channel crossover, output range.
function buildCurve(t = {}, off = [0, 0, 0]) {
  const g = Math.exp(t.c || 0), toe = t.toe || 0, sh = t.sh || 0, mid = t.mid || 0;
  const black = t.black || 0, white = t.white ?? 1;
  const lut = new Float32Array(CURVE_N);
  let prev = 0;
  for (let i = 0; i < CURVE_N; i++) {
    const x = i / (CURVE_N - 1);
    let y = x < 0.5 ? 0.5 * Math.pow(2 * x, g) : 1 - 0.5 * Math.pow(2 * (1 - x), g);
    if (x < 0.4) { const s = Math.sin((Math.PI * x) / 0.4); y += toe * 0.06 * s * s; }
    if (x > 0.6) { const s = Math.sin((Math.PI * (1 - x)) / 0.4); y -= sh * 0.06 * s * s; }
    y += mid * 0.08 * Math.sin(Math.PI * x);
    const ws = Math.pow(1 - x, 2.5) * (0.4 + 0.6 * Math.min(1, x * 6));
    const wh = Math.pow(x, 2.5) * (0.4 + 0.6 * Math.min(1, (1 - x) * 6));
    y += off[0] * ws * 2.2 + off[1] * 4 * x * (1 - x) + off[2] * wh * 2.2;
    y = black + clamp01(y) * (white - black);
    y = clamp01(y);
    if (y < prev) y = prev;   // keep the curve monotonic
    lut[i] = prev = y;
  }
  return lut;
}
function curveAt(lut, v) {
  const f = clamp01(v) * (CURVE_N - 1), i = Math.floor(f);
  if (i >= CURVE_N - 1) return lut[CURVE_N - 1];
  return lut[i] + (lut[i + 1] - lut[i]) * (f - i);
}

function compile(p) {
  const x = p.cross || {};
  const bands = p.bands ? BAND_KEYS.map((k) => p.bands[k] || [0, 0, 0]) : null;
  if (bands) bands.push(bands[0]);
  return {
    p, bands,
    cr: buildCurve(p.t, x.r), cg: buildCurve(p.t, x.g), cb: buildCurve(p.t, x.b),
  };
}

function applyCompiled(k, r, g, b) {
  const p = k.p;
  if (p.warm || p.tint) {
    const w = p.warm || 0, ti = p.tint || 0;
    r *= 1 + w; b *= 1 - w; g *= 1 - ti;
  }
  if (p.mix) {
    const m = p.mix;
    const r2 = m[0][0] * r + m[0][1] * g + m[0][2] * b;
    const g2 = m[1][0] * r + m[1][1] * g + m[1][2] * b;
    const b2 = m[2][0] * r + m[2][1] * g + m[2][2] * b;
    r = r2; g = g2; b = b2;
  }
  r = clamp01(r); g = clamp01(g); b = clamp01(b);
  if (p.bw) {
    const m = clamp01(p.bw[0] * toLin(r) + p.bw[1] * toLin(g) + p.bw[2] * toLin(b));
    r = g = b = toGam(m);
  } else {
    if (k.bands) {
      const [h, s, l] = rgb2hsl(r, g, b);
      let i = 0;
      while (i < 7 && h >= BAND_HUE[i + 1]) i++;
      let u = (h - BAND_HUE[i]) / (BAND_HUE[i + 1] - BAND_HUE[i]);
      u = u * u * (3 - 2 * u);
      const A = k.bands[i], B = k.bands[i + 1];
      const gate = sstep(0.03, 0.22, s);
      const dh = (A[0] + (B[0] - A[0]) * u) * gate;
      const ds = (A[1] + (B[1] - A[1]) * u) * gate;
      const dl = (A[2] + (B[2] - A[2]) * u) * gate;
      [r, g, b] = hsl2rgb(h + dh, clamp01(s * (1 + ds)), l);
      const gain = 1 + dl * 2.5 * s;
      r *= gain; g *= gain; b *= gain;
    }
    const L = LR * r + LG * g + LB * b;
    const ch = Math.max(r, g, b) - Math.min(r, g, b);
    let sk = (p.sat ?? 1) * (1 + (p.vib || 0) * (1 - clamp01(ch)));
    if (p.satHi != null) sk *= 1 + (p.satHi - 1) * sstep(0.55, 1, L);
    r = L + (r - L) * sk; g = L + (g - L) * sk; b = L + (b - L) * sk;
    if (p.density) {
      const c2 = clamp01(Math.max(r, g, b) - Math.min(r, g, b));
      const f = 1 - p.density * 0.45 * c2;
      r *= f; g *= f; b *= f;
    }
  }
  return [curveAt(k.cr, r), curveAt(k.cg, g), curveAt(k.cb, b)];
}

export function bakeLook(p, size = 33) {
  const k = compile(p);
  const data = new Float32Array(size * size * size * 3);
  const st = 1 / (size - 1);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const o = applyCompiled(k, r * st, g * st, b * st);
    data[i++] = o[0]; data[i++] = o[1]; data[i++] = o[2];
  }
  return { size, data };
}

// Adobe/Resolve .cube (3D only). Red varies fastest, same as the texture layout.
export function parseCube(text) {
  let size = 0, title = '';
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
    // DOMAIN_MIN/MAX describen el rango de entrada; se asume 0..1, que es el de los LUT de imagen.
  }
  if (!size || size < 2 || size > 129) throw new Error('Falta LUT_3D_SIZE o el tamaño no es válido.');
  if (vals.length !== size * size * size * 3) {
    throw new Error(`El LUT está incompleto: ${vals.length / 3} entradas, se esperaban ${size ** 3}.`);
  }
  const data = new Float32Array(vals);
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) throw new Error('El LUT contiene valores no numéricos.');
  return { size, data, title };
}

// HaldCLUT as PNG (the format of the RawTherapee / darktable film collections).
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
