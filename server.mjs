#!/usr/bin/env node
/**
 * Servidor estático mínimo para SoundRelay (sin dependencias).
 *
 *   npm start                      → http://localhost:4173
 *   node server.mjs --port 8080    → otro puerto
 *   node server.mjs --host         → escucha en toda la red local (HTTP, no apto
 *                                    para getUserMedia en el móvil: usa un túnel HTTPS)
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./site', import.meta.url)));

const args = process.argv.slice(2);
let port = Number(process.env.PORT) || 4173;
let host = '127.0.0.1';

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--port' || arg === '-p') {
    port = Number(args[i + 1]);
    i += 1;
  } else if (arg.startsWith('--port=')) {
    port = Number(arg.slice('--port='.length));
  } else if (arg === '--host') {
    host = '0.0.0.0';
  } else if (arg === '--help' || arg === '-h') {
    console.log('Uso: node server.mjs [--port 4173] [--host]');
    process.exit(0);
  }
}

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Puerto no válido.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'Método no permitido', { Allow: 'GET, HEAD' });
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      send(res, 400, 'Petición no válida');
      return;
    }

    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = normalize(join(ROOT, pathname));
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      send(res, 403, 'Acceso denegado');
      return;
    }

    let info;
    try {
      info = await stat(filePath);
    } catch {
      send(res, 404, 'No encontrado');
      return;
    }

    if (info.isDirectory()) {
      res.writeHead(302, { Location: `${url.pathname.replace(/\/?$/, '/')}` });
      res.end();
      return;
    }

    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  } catch (error) {
    console.error(error);
    send(res, 500, 'Error interno');
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`El puerto ${port} ya está en uso. Prueba: node server.mjs --port ${port + 1}`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const shownHost = host === '0.0.0.0' ? 'localhost' : host;
  console.log(`SoundRelay disponible en http://${shownHost}:${port}`);
  if (host === '0.0.0.0') {
    console.log('Escuchando también en la red local (HTTP). Para el móvil usa un túnel HTTPS o localhost por USB.');
  }
});
