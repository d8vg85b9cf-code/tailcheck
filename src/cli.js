#!/usr/bin/env node
// Usage:
//   node src/cli.js <mint|coin-id|healthy|mid|risky> [--json]
//   node src/cli.js watch <token1> <token2> ...
import './env.js';
import { checkToken, watchlist, compareTokens } from './agent.js';

const args = process.argv.slice(2);
if (!args.length) {
  console.error('Usage: node src/cli.js <mint|coin-id|healthy|mid|risky> [--json]');
  console.error('       node src/cli.js watch <token1> <token2> ...');
  console.error('       node src/cli.js compare <token1> <token2> ...');
  process.exit(1);
}

try {
  if (args[0] === 'compare') {
    const rows = await compareTokens(args.slice(1).filter((a) => a !== '--json'));
    if (args.includes('--json')) {
      console.log(JSON.stringify(rows, null, 2));
    } else {
      console.log('TailCheck comparison (safest first) — data by CoinGecko');
      for (const r of rows) {
        if (r.error) { console.log(`  ✗ ${r.input}: ${r.error}`); continue; }
        const liq = r.liquidityUsd == null ? 'n/a' : `$${Math.round(r.liquidityUsd).toLocaleString()}`;
        const top10 = r.top10HolderPct == null ? 'n/a' : `${r.top10HolderPct.toFixed(1)}%`;
        console.log(`  ${String(r.score).padStart(3)}/100 (${r.grade}) ${r.name ?? r.input} (${r.symbol ?? '?'}) · liquidity ${liq} · top-10 ${top10} · confidence ${r.confidence}${r.penalties.length ? ' · ⚠️ ' + r.penalties.join('; ') : ''}`);
      }
    }
  } else if (args[0] === 'watch') {
    const reports = await watchlist(args.slice(1));
    for (const r of reports) {
      console.log(`${r.input}: ${r.score}/100 (${r.grade})${r.alerts.length ? ' ⚠️ ' + r.alerts.join('; ') : ''}`);
    }
  } else {
    const json = args.includes('--json');
    const r = await checkToken(args[0]);
    console.log(json ? JSON.stringify(r, null, 2) : r.memo);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
