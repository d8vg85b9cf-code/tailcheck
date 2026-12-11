#!/usr/bin/env node
// Usage:
//   node src/cli.js <mint|coin-id|healthy|mid|risky> [--json]
//   node src/cli.js compare <token1> <token2> ...
//   node src/cli.js scan [new|trending] [limit]     patrol fresh Solana pools
//   node src/cli.js watch <token1> ... [--every <sec>] [--rounds <n>]
import './env.js';
import { checkToken, watchlist, compareTokens, scanPools } from './agent.js';

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : dflt;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--every', '--rounds'].includes(args[i - 1])));

if (!args.length) {
  console.error('Usage: node src/cli.js <mint|coin-id|healthy|mid|risky> [--json]');
  console.error('       node src/cli.js compare <token1> <token2> ...');
  console.error('       node src/cli.js scan [new|trending] [limit]');
  console.error('       node src/cli.js watch <token1> ... [--every <sec>] [--rounds <n>]');
  process.exit(1);
}

const usd = (v) => v == null ? 'n/a' : `$${Math.round(v).toLocaleString()}`;

try {
  if (args[0] === 'compare') {
    const rows = await compareTokens(positional.slice(1));
    if (args.includes('--json')) {
      console.log(JSON.stringify(rows, null, 2));
    } else {
      console.log('TailCheck comparison (safest first) — data by CoinGecko');
      for (const r of rows) {
        if (r.error) { console.log(`  ✗ ${r.input}: ${r.error}`); continue; }
        const top10 = r.top10HolderPct == null ? 'n/a' : `${r.top10HolderPct.toFixed(1)}%`;
        console.log(`  ${String(r.score).padStart(3)}/100 (${r.grade}) [${r.verdict}] ${r.name ?? r.input} (${r.symbol ?? '?'}) · liquidity ${usd(r.liquidityUsd)} · top-10 ${top10} · confidence ${r.confidence}${r.penalties.length ? ' · ⚠️ ' + r.penalties.join('; ') : ''}`);
      }
    }
  } else if (args[0] === 'scan') {
    const kind = positional[1] === 'trending' ? 'trending' : 'new';
    const limit = Math.min(10, Math.max(1, Number(positional[2]) || 6));
    const r = await scanPools(kind, limit);
    if (args.includes('--json')) {
      console.log(JSON.stringify(r, null, 2));
    } else {
      console.log(`TailCheck patrol — ${kind} Solana pools screened ${r.scannedAt} (source: ${r.source})`);
      for (const row of r.rows) {
        if (row.error) { console.log(`  ✗ ${row.poolName ?? row.mint}: ${row.error}`); continue; }
        const top10 = row.top10HolderPct == null ? 'n/a' : `${row.top10HolderPct.toFixed(1)}%`;
        console.log(`  ${String(row.score).padStart(3)}/100 (${row.grade}) [${row.verdict}] ${row.name ?? row.poolName ?? row.mint} (${row.symbol ?? '?'}) · liquidity ${usd(row.liquidityUsd)} · top-10 ${top10} · confidence ${row.confidence}${row.penalties.length ? ' · ⚠️ ' + row.penalties.join('; ') : ''}`);
        console.log(`      mint ${row.mint}`);
      }
    }
  } else if (args[0] === 'watch') {
    const inputs = positional.slice(1);
    const everySec = flag('--every', 0);
    const rounds = everySec > 0 ? flag('--rounds', Infinity) : 1;
    for (let round = 1; round <= rounds; round++) {
      const reports = await watchlist(inputs);
      for (const r of reports) {
        const trend = r.history.length > 1 ? ` · history ${r.history.join('→')}` : '';
        console.log(`[${new Date().toISOString()}] ${r.input}: ${r.score}/100 (${r.grade}) [${r.verdict}]${trend}${r.alerts.length ? ' ⚠️ ' + r.alerts.join('; ') : ''}`);
      }
      if (round < rounds) await new Promise((res) => setTimeout(res, everySec * 1000));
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
