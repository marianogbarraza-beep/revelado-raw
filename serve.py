"""Servidor local para Revelado RAW.

Hace falta un servidor (no vale abrir index.html con doble clic) porque el
decodificador RAW usa WebAssembly con hilos, y eso exige las cabeceras
COOP/COEP que se envian aqui. Todo se procesa en tu equipo: nada sale a internet.

Uso:  python serve.py [puerto] [--no-browser]
"""
import http.server
import os
import sys
import threading
import webbrowser

args = [a for a in sys.argv[1:] if not a.startswith("--")]
PORT = int(args[0]) if args else 5173
OPEN = "--no-browser" not in sys.argv

os.chdir(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".css": "text/css",
        ".html": "text/html; charset=utf-8",
    }

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    url = f"http://localhost:{PORT}/"
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Revelado RAW en {url}  (Ctrl+C para salir)")
    if OPEN:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
