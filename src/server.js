#!/usr/bin/env node
// Minimal zero-dependency web dashboard.
//   node src/server.js   → http://localhost:8787
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import './env.js';
import { checkToken, compareTokens, scanPools } from './agent.js';

const PORT = process.env.PORT || 8787;
const indexHtml = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
    } else if (url.pathname === '/api/check') {
      const q = url.searchParams.get('q') || '';
      const r = await checkToken(q);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r));
    } else if (url.pathname === '/api/compare') {
      const inputs = (url.searchParams.get('q') || '').split(',').map((x) => x.trim()).filter(Boolean);
      const rows = await compareTokens(inputs);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(rows));
    } else if (url.pathname === '/api/scan') {
      const kind = url.searchParams.get('kind') === 'trending' ? 'trending' : 'new';
      const limit = Math.min(10, Math.max(1, Number(url.searchParams.get('limit')) || 6));
      const r = await scanPools(kind, limit);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r));
    } else {
      res.writeHead(404).end('not found');
    }
  } catch (err) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
}).listen(PORT, () => console.log(`TailCheck dashboard: http://localhost:${PORT}`));
