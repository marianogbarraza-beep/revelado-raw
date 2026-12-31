# Revelado RAW

Revelador de archivos RAW en el navegador: simulaciones de película, LUTs, ajustes tipo Lightroom y exportación por lotes. Todo se procesa en tu equipo, a 16 bits; ninguna foto sale a internet.

## Usarlo

Hace falta Python 3 (no hay que instalar nada más):

```
python serve.py
```

o doble clic en `iniciar.bat` en Windows. Se abre en `http://localhost:5173`.

No funciona abriendo `index.html` con doble clic: el decodificador usa WebAssembly con hilos y necesita un servidor. En un alojamiento estático (GitHub Pages, etc.) `sw.js` añade las cabeceras necesarias y la página se recarga sola una vez.

## Qué hace

- Lee ARW, CR2, CR3, NEF, RAF, DNG, ORF, RW2 y demás formatos de LibRaw, además de JPEG y PNG.
- 69 simulaciones de película con buscador: negativo color (Portra, Ektar, Gold, Pro 400H, CineStill…), diapositiva (Velvia, Provia, Kodachrome, Ektachrome), cine (Vision3, copia 2383), estilos Fujifilm, blanco y negro (Tri-X, HP5, T-Max, Delta, Acros…) e instantáneas y creativas. Cada una aplica su curva, su cruce de color, su grano y su halación.
- Carga de LUT propios (`.cube` 3D o HaldCLUT `.png`).
- Recorte con proporciones fijas (1:1, 4:5, 3:2, 16:9, 9:16, 2.39:1…) o libre, enderezado, giro de 90° y volteo.
- Exposición, contraste, luces, sombras, blancos, negros, temperatura, matiz, intensidad, saturación, nitidez, grano, halación y viñeteado.
- Lotes: selección múltiple, copiar y pegar ajustes, aplicar a todas, presets.
- Exporta JPEG, PNG o TIFF de 16 bits sin compresión, a tamaño original o reducido.

## Estructura

| Archivo | Contenido |
| --- | --- |
| `js/engine.js` | Motor de revelado (shader WebGL2) |
| `js/looks.js` | Recetas de película y lectura de LUTs |
| `js/raw.js` | Decodificación y reescalado |
| `js/export.js` | Exportación y escritura de TIFF |
| `js/app.js` | Interfaz |
| `vendor/libraw/` | [libraw-wasm](https://github.com/ybouane/LibRaw-Wasm) 1.6.0 |

Las simulaciones son interpretaciones propias del carácter de cada emulsión, no perfiles medidos, y no están afiliadas a Kodak, Fujifilm, Ilford ni a ningún otro fabricante; los nombres se usan solo para identificar el estilo que se emula.

## Licencias de terceros

`vendor/libraw/` contiene una compilación de [LibRaw](https://www.libraw.org/) (LGPL 2.1 / CDDL 1.0) distribuida por el paquete `libraw-wasm`.
