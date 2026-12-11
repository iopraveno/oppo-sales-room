// Local preview that behaves like the Vercel deployment (middleware + /api + clean URLs).
// Usage: DASHBOARD_PASSWORD=test node tools/dev-server.mjs   ->  http://localhost:3000
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const mw = (await import(path.join(root, 'middleware.js'))).default;
const { config } = await import(path.join(root, 'middleware.js'));
const matcher = new RegExp('^' + config.matcher[0].replace(/\\\\/g, '\\') + '$');
const api = { '/api/login': await import(path.join(root, 'api/login.js')), '/api/logout': await import(path.join(root, 'api/logout.js')), '/api/runrates': await import(path.join(root, 'api/runrates.js')), '/api/prices': await import(path.join(root, 'api/prices.js')), '/api/pricewatch': await import(path.join(root, 'api/pricewatch.js')), '/api/warehouse': await import(path.join(root, 'api/warehouse.js')) };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const port = Number(process.env.PORT || 3000);

const send = async (res, r) => {
  const headers = {};
  r.headers.forEach((v, k) => { if (!k.startsWith('x-middleware')) headers[k] = v; });
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
  const request = new Request(url, { method: req.method, headers: req.headers, body });
  if (url.pathname === '/runrates') { res.writeHead(307, { Location: '/' }); return res.end(); }
  if (matcher.test(url.pathname)) {
    const r = await mw(request);
    if (!r.headers.get('x-middleware-next')) return send(res, r);
  }
  if (api[url.pathname]) {
    const h = api[url.pathname][req.method];
    return h ? send(res, await h(request)) : (res.writeHead(405), res.end());
  }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  let file = path.join(pub, path.normalize(p));
  if (!file.startsWith(pub)) { res.writeHead(403); return res.end(); }
  try { await stat(file); } catch { try { await stat(file + '.html'); file += '.html'; } catch { res.writeHead(404); return res.end('Not found'); } }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  res.end(await readFile(file));
}).listen(port, () => console.log(`Sales room preview on http://localhost:${port}`));
