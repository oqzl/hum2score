// Static server for the harness. Usage: node serve.mjs [port] [plain|coop]
// "coop" adds Cross-Origin-Opener-Policy/Embedder-Policy (cross-origin isolation).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.argv[2] || 8931);
const mode = process.argv[3] || 'plain';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

createServer(async (req, res) => {
  try {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!path.startsWith(root)) { res.writeHead(403); return res.end(); }
    const data = await readFile(path);
    const headers = { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' };
    if (mode === 'coop') {
      headers['Cross-Origin-Opener-Policy'] = 'same-origin';
      headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(port, () => console.log(`serving ${root} on http://127.0.0.1:${port} mode=${mode}`));
