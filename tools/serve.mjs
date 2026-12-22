// 內網靜態伺服器，不需安裝任何 npm 套件。只提供 app/ 內的檔案。
// 有 mkcert：HTTPS，供手機與平板使用；沒有 mkcert：HTTP，僅限本機測試。
import http from 'node:http';
import https from 'node:https';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'app'), certs = join(root, 'certs');
const localOnly = process.argv.includes('--local');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };

function handler(req, res) {
  const fail = (c) => { res.writeHead(c, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(String(c)); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  let file;
  try { file = normalize(join(app, decodeURIComponent(new URL(req.url, 'http://x').pathname))); } catch { return fail(400); }
  if (file !== app && !file.startsWith(app + sep)) return fail(403);
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html');
    const { size } = statSync(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
    req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res);
  } catch { fail(404); }
}

const ips = Object.values(networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')).map((i) => i.address);
function certificate() {
  if (localOnly) return null;
  try { execFileSync('mkcert', ['-version'], { stdio: 'ignore' }); } catch { return null; }
  mkdirSync(certs, { recursive: true });
  const [cert, key, list] = ['cert.pem', 'key.pem', 'hosts.json'].map((f) => join(certs, f));
  const hosts = JSON.stringify(['localhost', '127.0.0.1', ...ips]);
  // 內網 IP 改變，或憑證已使用超過一年時重新產生
  const fresh = [cert, key, list].every(existsSync) && readFileSync(list, 'utf8') === hosts && Date.now() - statSync(cert).mtimeMs < 365 * 864e5;
  if (!fresh) {
    execFileSync('mkcert', ['-cert-file', cert, '-key-file', key, ...JSON.parse(hosts)], { stdio: 'inherit' });
    writeFileSync(list, hosts);
  }
  return { cert: readFileSync(cert), key: readFileSync(key) };
}

const tls = certificate();
const port = Number(process.env.PORT) || (tls ? 8443 : 8080);
const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `連接埠 ${port} 已被使用，可能已經啟動過了。` : e.message); process.exit(1); });
server.listen(port, tls ? '0.0.0.0' : '127.0.0.1', () => {
  console.log('\n姿勢量測已啟動，關閉此視窗即停止。\n');
  if (tls) {
    console.log(`  這台電腦：  https://localhost:${port}`);
    ips.forEach((ip) => console.log(`  手機／平板：https://${ip}:${port}`));
    console.log('\n手機第一次使用前，需先信任憑證，步驟請見 README.md。');
  } else {
    console.log(`  這台電腦：  http://localhost:${port}`);
    if (!localOnly) console.log('\n尚未安裝 mkcert，目前只能在這台電腦使用。手機使用方式請見 README.md。');
  }
});
