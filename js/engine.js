// Motor de revelado: una sola pasada WebGL2 sobre datos lineales de 16 bits.
// El mismo shader pinta la vista previa, las miniaturas y la exportacion,
// asi que lo que se ve es lo que se exporta.

const VERT = `#version 300 es
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler3D;

uniform usampler2D uSrc;
uniform sampler3D uLut;
uniform vec2 uSrcSize;
uniform vec4 uRect;       // x, y, ancho, alto de la imagen en px del destino (origen arriba-izquierda)
uniform float uTargetH;
uniform float uFlipY;
uniform int uRot;
uniform float uFlipH;
uniform vec3 uBg;
uniform float uAspect;

uniform float uGain;      // 2^exposicion
uniform float uWhite;     // punto blanco de entrada tras ganancia
uniform vec3 uWb;
uniform float uContrast, uHighlights, uShadows, uWhites, uBlacks;
uniform float uVibrance, uSaturation;
uniform float uLutSize, uLutMix;
uniform float uGrain, uGrainSize, uVignette, uSharpen;
uniform float uDither;
uniform vec4 uCrop;         // x, y, ancho, alto del recorte, normalizado al encuadre orientado
uniform float uAngle;       // enderezado, en radianes
uniform float uFrameAspect; // ancho/alto del encuadre orientado
uniform float uHalation, uHalRadius;

#ifdef OUT_UINT
out uvec4 oCol;
#else
out vec4 oCol;
#endif

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 fetchS(ivec2 p){
  p = clamp(p, ivec2(0), ivec2(uSrcSize) - 1);
  return vec3(texelFetch(uSrc, p, 0).rgb) * (1.0 / 65535.0);
}
vec3 bilin(vec2 px){
  vec2 q = px - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  return mix(mix(fetchS(i), fetchS(i + ivec2(1, 0)), f.x),
             mix(fetchS(i + ivec2(0, 1)), fetchS(i + ivec2(1, 1)), f.x), f.y);
}
// Al reducir (vista "ajustar") promedia 4 muestras para evitar aliasing.
vec3 sampleS(vec2 px, vec2 fp){
  if (max(fp.x, fp.y) < 1.2) return bilin(px);
  vec2 o = fp * 0.25;
  return (bilin(px + vec2(-o.x, -o.y)) + bilin(px + vec2(o.x, -o.y)) +
          bilin(px + vec2(-o.x, o.y)) + bilin(px + vec2(o.x, o.y))) * 0.25;
}

vec3 oetf(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
// Hombro: comprime las luces que la exposicion empuja por encima de 1 en vez de recortarlas.
vec3 shoulder(vec3 x, float W){
  const float t = 0.7;
  float m = (W - t) / (1.0 - t);
  vec3 u = max(x - t, 0.0) / (1.0 - t);
  u = min(u, vec3(m));
  vec3 f = u * (1.0 + u / (m * m)) / (1.0 + u);
  return mix(x, t + (1.0 - t) * f, step(vec3(t), x));
}
vec3 pcurve(vec3 x, float g, float p){
  x = clamp(x, 0.0, 1.0);
  vec3 lo = p * pow(x / p, vec3(g));
  vec3 hi = 1.0 - (1.0 - p) * pow((1.0 - x) / (1.0 - p), vec3(g));
  return mix(lo, hi, step(vec3(p), x));
}
float hash(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void emit(vec3 g){
#ifdef OUT_UINT
  oCol = uvec4(uvec3(clamp(g, 0.0, 1.0) * 65535.0 + 0.5), 65535u);
#else
  oCol = vec4(g, 1.0);
#endif
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  float y = mix(fc.y, uTargetH - fc.y, uFlipY);
  vec2 ouv = (vec2(fc.x, y) - uRect.xy) / uRect.zw;
  if (ouv.x < 0.0 || ouv.y < 0.0 || ouv.x > 1.0 || ouv.y > 1.0) { emit(uBg); return; }

  // Recorte y enderezado: del recorte al encuadre orientado, girando sobre su centro
  vec2 a = uCrop.xy + ouv * uCrop.zw;
  if (uAngle != 0.0) {
    vec2 q = (a - 0.5) * vec2(uFrameAspect, 1.0);
    float cs = cos(uAngle), sn = sin(uAngle);
    q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
    a = q / vec2(uFrameAspect, 1.0) + 0.5;
    // Tolerancia de un pixel en el borde: se repite el borde en vez de dejar un punto negro.
    if (a.x < -0.003 || a.y < -0.003 || a.x > 1.003 || a.y > 1.003) { emit(uBg); return; }
    a = clamp(a, 0.0, 1.0);
  }
  if (uFlipH > 0.5) a.x = 1.0 - a.x;
  vec2 suv = a;
  if (uRot == 1) suv = vec2(a.y, 1.0 - a.x);
  else if (uRot == 2) suv = vec2(1.0 - a.x, 1.0 - a.y);
  else if (uRot == 3) suv = vec2(1.0 - a.y, a.x);

  vec2 px = suv * uSrcSize;
  vec2 fp = fwidth(px);
  vec3 c = sampleS(px, fp);

  // Nitidez (mascara de enfoque sobre luminancia, en dominio perceptual)
  if (uSharpen > 0.0) {
    vec2 d = max(fp, vec2(1.0));
    vec3 b = (sampleS(px + vec2(d.x, 0.0), fp) + sampleS(px - vec2(d.x, 0.0), fp) +
              sampleS(px + vec2(0.0, d.y), fp) + sampleS(px - vec2(0.0, d.y), fp)) * 0.25;
    vec3 sc = sqrt(c), sb = sqrt(b);
    float dl = dot(sc - sb, LUMA);
    dl = clamp(dl, -0.08, 0.08);
    sc = max(sc + dl * uSharpen, 0.0);
    c = sc * sc;
  }

  // Balance de blancos y exposicion, en lineal
  c = max(c * uWb * uGain, 0.0);

  // Halacion: las altas luces se dispersan en la base de la pelicula y vuelven en rojo
  if (uHalation > 0.0) {
    float a0 = hash(fc + 3.1) * 6.2832;
    float acc = 0.0;
    for (int i = 0; i < 16; i++) {
      float fi = float(i) + 0.5;
      float an = a0 + fi * 2.39996;
      vec3 t = bilin(px + vec2(cos(an), sin(an)) * sqrt(fi / 16.0) * uHalRadius) * uWb * uGain;
      acc += dot(t, LUMA) * smoothstep(0.5, 1.0, max(t.r, max(t.g, t.b)));
    }
    c += vec3(1.0, 0.2, 0.05) * (acc / 16.0) * uHalation * 0.9;
  }

  c = shoulder(c, uWhite);
  vec3 g = oetf(clamp(c, 0.0, 1.0));

  // Curva base (equivale al contraste por defecto de una camara)
  g = pcurve(g, 1.18, 0.40);

  // Blancos / negros
  float bl = -uBlacks * 0.10;
  float wh = 1.0 - uWhites * 0.25;
  g = (g - bl) / (wh - bl);
  g = max(g, 0.0);

  // Sombras / luces
  float L = clamp(dot(g, LUMA), 0.0, 1.0);
  float Ln = L + uShadows * 0.95 * L * (1.0 - L) * (1.0 - L) + uHighlights * 0.95 * (1.0 - L) * L * L;
  g *= Ln / max(L, 1e-4);

  // Contraste
  g = pcurve(g, exp(uContrast * 0.8), 0.45);

  // Intensidad y saturacion
  L = dot(g, LUMA);
  float mx = max(g.r, max(g.g, g.b)), mn = min(g.r, min(g.g, g.b));
  float k = (1.0 + uSaturation) * (1.0 + uVibrance * (1.0 - (mx - mn)));
  g = clamp(mix(vec3(L), g, k), 0.0, 1.0);

  // LUT 3D / simulacion de pelicula
  if (uLutMix > 0.0) {
    vec3 lc = texture(uLut, g * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize).rgb;
    g = mix(g, lc, uLutMix);
  }

  // Vineteado
  if (uVignette != 0.0) {
    float dv = length((ouv - 0.5) * 2.0) / 1.41421;
    float v = smoothstep(0.25, 1.0, dv);
    g *= 1.0 + uVignette * 0.75 * v * v;
  }

  // Grano (ligado al encuadre, no a los pixeles: igual en vista previa y exportacion)
  if (uGrain > 0.0) {
    vec2 q = ouv * (uAspect >= 1.0 ? vec2(1.0, 1.0 / uAspect) : vec2(uAspect, 1.0));
    vec2 gp = q * (3600.0 / uGrainSize);
    float cell = 1.0 / max(fwidth(gp.x), 1e-6);
    float n = (vnoise(gp) + 0.5 * vnoise(gp * 1.93 + 17.0)) / 1.5 - 0.5;
    float gl = clamp(dot(g, LUMA), 0.0, 1.0);
    float w = mix(0.45, 1.0, 4.0 * gl * (1.0 - gl));
    g += n * uGrain * 0.42 * w * clamp(cell, 0.35, 1.0);
  }

  g += (hash(fc + 0.37) - 0.5) * uDither;
  emit(g);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class Engine {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false,
      preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('Este navegador no soporta WebGL2.');
    this.gl = gl;
    this.canvas = canvas;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.disable(gl.DITHER);
    gl.disable(gl.BLEND);
    this.vao = gl.createVertexArray();
    this.progF = this._program('');
    this.progU = this._program('#define OUT_UINT\n');
    this.luts = new Map();
    this.dummyLut = this._makeLut(2, new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,1,0, 0,0,1, 1,0,1, 0,1,1, 1,1,1]));
    this.fbos = {};
  }

  _program(defs) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, '#version 300 es\n' + defs + FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Programa: ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { prog: p, u };
  }

  createSource(data, w, h) {
    const gl = this.gl;
    if (w > this.maxTex || h > this.maxTex) throw new Error(`La imagen (${w}×${h}) supera el máximo de la GPU (${this.maxTex}px).`);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    while (gl.getError() !== gl.NO_ERROR) { /* vacia errores anteriores */ }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, w, h, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, data);
    if (gl.isContextLost() || gl.getError() === gl.OUT_OF_MEMORY) {
      gl.deleteTexture(tex);
      throw new Error(`No hay memoria de GPU suficiente para una imagen de ${w}×${h}.`);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, w, h };
  }

  deleteSource(src) {
    if (src && src.tex) { this.gl.deleteTexture(src.tex); src.tex = null; }
  }

  _makeLut(size, data) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, size, size, size, 0, gl.RGB, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return { tex, size };
  }

  setLut(id, lut) {
    const old = this.luts.get(id);
    if (old) this.gl.deleteTexture(old.tex);
    this.luts.set(id, this._makeLut(lut.size, lut.data));
  }
  hasLut(id) { return this.luts.has(id); }
  dropLut(id) {
    const old = this.luts.get(id);
    if (old) { this.gl.deleteTexture(old.tex); this.luts.delete(id); }
  }

  _draw(P, src, s, o) {
    const gl = this.gl, u = P.u;
    gl.useProgram(P.prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(u.uSrc, 0);
    const lut = s.look ? this.luts.get(s.look) : null;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, (lut || this.dummyLut).tex);
    gl.uniform1i(u.uLut, 1);
    gl.uniform1f(u.uLutSize, (lut || this.dummyLut).size);
    gl.uniform1f(u.uLutMix, lut ? s.lookMix / 100 : 0);

    gl.uniform2f(u.uSrcSize, src.w, src.h);
    gl.uniform4f(u.uRect, o.rect[0], o.rect[1], o.rect[2], o.rect[3]);
    gl.uniform1f(u.uTargetH, o.targetH);
    gl.uniform1f(u.uFlipY, o.flipY ? 1 : 0);
    gl.uniform1i(u.uRot, s.rot & 3);
    gl.uniform1f(u.uFlipH, s.flipH ? 1 : 0);
    const bg = o.bg || [0, 0, 0];
    gl.uniform3f(u.uBg, bg[0], bg[1], bg[2]);
    gl.uniform1f(u.uAspect, o.rect[2] / o.rect[3]);

    // Balance de blancos relativo al de camara, normalizado en luminancia
    const t = s.temp / 100, ti = s.tint / 100;
    let wr = Math.pow(2, t * 0.55), wg = Math.pow(2, -ti * 0.35), wb = Math.pow(2, -t * 0.55);
    const n = 0.2126 * wr + 0.7152 * wg + 0.0722 * wb;
    wr /= n; wg /= n; wb /= n;
    const gain = Math.pow(2, s.exposure);
    gl.uniform3f(u.uWb, wr, wg, wb);
    gl.uniform1f(u.uGain, gain);
    gl.uniform1f(u.uWhite, Math.max(1, gain * Math.max(wr, wg, wb)));

    gl.uniform1f(u.uContrast, s.contrast / 100);
    gl.uniform1f(u.uHighlights, s.highlights / 100);
    gl.uniform1f(u.uShadows, s.shadows / 100);
    gl.uniform1f(u.uWhites, s.whites / 100);
    gl.uniform1f(u.uBlacks, s.blacks / 100);
    gl.uniform1f(u.uVibrance, s.vibrance / 100);
    gl.uniform1f(u.uSaturation, s.saturation / 100);
    gl.uniform1f(u.uGrain, s.grain / 100);
    gl.uniform1f(u.uGrainSize, 0.6 + (s.grainSize / 100) * 2.4);
    gl.uniform1f(u.uVignette, s.vignette / 100);
    gl.uniform1f(u.uSharpen, (s.sharpen / 100) * 3.0 * (o.detail ?? 1));
    gl.uniform1f(u.uDither, o.dither || 0);
    const odd = s.rot & 1;
    gl.uniform4f(u.uCrop, s.cropX, s.cropY, s.cropW, s.cropH);
    gl.uniform1f(u.uAngle, (s.angle * Math.PI) / 180);
    gl.uniform1f(u.uFrameAspect, odd ? src.h / src.w : src.w / src.h);
    gl.uniform1f(u.uHalation, s.halation / 100);
    gl.uniform1f(u.uHalRadius, 0.014 * Math.max(src.w, src.h));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Pinta en el canvas visible. rect en px del canvas, origen arriba-izquierda.
  renderCanvas(src, s, rect, detail, bg) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    this._draw(this.progF, src, s, { rect, targetH: gl.drawingBufferHeight, flipY: true, detail, bg, dither: 1 / 255 });
  }

  clear(bg) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  _fbo(kind, w, h) {
    const gl = this.gl;
    let f = this.fbos[kind];
    if (!f || f.w !== w || f.h !== h) {
      if (f) { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fb); }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, kind === 'u16' ? gl.RGBA16UI : gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('No se pudo crear el búfer de render (' + kind + ').');
      }
      f = this.fbos[kind] = { tex, fb, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb);
    return f;
  }

  // Renderiza la franja [y0, y0+rows) de una salida outW×outH y devuelve los pixeles
  // de arriba abajo. kind 'u8' -> Uint8ClampedArray RGBA, 'u16' -> Uint32Array RGBA (0..65535).
  renderPixels(src, s, outW, outH, y0, rows, kind = 'u8', detail = 1) {
    const gl = this.gl;
    this._fbo(kind, outW, rows);
    gl.viewport(0, 0, outW, rows);
    const o = { rect: [0, -y0, outW, outH], targetH: rows, flipY: false, detail, dither: kind === 'u8' ? 1 / 255 : 0 };
    let out;
    if (kind === 'u16') {
      this._draw(this.progU, src, s, o);
      out = new Uint32Array(outW * rows * 4);
      gl.readPixels(0, 0, outW, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, out);
    } else {
      this._draw(this.progF, src, s, o);
      out = new Uint8ClampedArray(outW * rows * 4);
      gl.readPixels(0, 0, outW, rows, gl.RGBA, gl.UNSIGNED_BYTE, out);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Sin esto, una GPU sin memoria devolveria ceros y se exportaria una foto negra como buena.
    if (gl.isContextLost()) throw new Error('La GPU se quedó sin memoria. Recarga la página y prueba con un tamaño menor.');
    return out;
  }
}
