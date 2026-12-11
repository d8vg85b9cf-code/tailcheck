// TailCheck agent core: resolve a token, gather facts, score, memo.
//
// Resolution order:
//   1. fixture name (healthy | mid | risky) — offline demo
//   2. Solana mint address (base58, 32-44 chars) — onchain endpoints (key)
//   3. CoinGecko coin id / ticker search — public API
//
// The watchlist mode is the "agent" part: it re-checks saved tokens and
// reports score changes and new red flags since the last run.

import { readFile, writeFile } from 'node:fs/promises';
import { CoinGecko, factsFromOnchain, factsFromCoin } from './coingecko.js';
import { scoreToken } from './score.js';
import { buildMemo } from './memo.js';
import { FIXTURES } from './fixtures.js';

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function checkToken(input, cg = new CoinGecko()) {
  let facts, provenance = [];

  if (FIXTURES[input]) {
    facts = { ...FIXTURES[input] };
    provenance = [{ source: 'Bundled sample fixture (offline demo data)', fetchedAt: new Date().toISOString() }];
  } else if (MINT_RE.test(input)) {
    if (!cg.hasKey) {
      throw new Error('Mint-address checks need a CoinGecko API key (onchain endpoints). Set COINGECKO_API_KEY, or try a coin id like "solana", or a fixture: healthy | mid | risky.');
    }
    // Fetch in parallel but degrade gracefully: a brand-new token may have
    // no holder data yet, and one failing endpoint must not sink the check.
    // Failed endpoints are reported as missing data, never filled in.
    const settled = await Promise.allSettled([
      cg.token(input), cg.tokenInfo(input), cg.tokenPools(input), cg.topHolders(input),
    ]);
    const [token, info, pools, holders] = settled.map(
      (r) => (r.status === 'fulfilled' ? r.value : null),
    );
    if (!token && !info && !pools) {
      const firstErr = settled.find((r) => r.status === 'rejected');
      throw new Error(`CoinGecko onchain lookup failed for mint ${input}: ${firstErr?.reason?.message ?? 'no data'}`);
    }
    facts = factsFromOnchain({ token, info, pools, holders });
    provenance = [token, info, pools, holders]
      .filter(Boolean)
      .map(({ source, fetchedAt }) => ({ source, fetchedAt }));
  } else {
    let coin;
    try {
      coin = await cg.coin(input.toLowerCase());
    } catch {
      const found = await cg.search(input);
      const first = found.data?.coins?.[0];
      if (!first) throw new Error(`No CoinGecko coin found for "${input}".`);
      coin = await cg.coin(first.id);
      provenance.push({ source: found.source, fetchedAt: found.fetchedAt });
    }
    facts = factsFromCoin(coin);
    provenance.push({ source: coin.source, fetchedAt: coin.fetchedAt });
  }

  const result = scoreToken(facts);
  const memo = buildMemo({ facts, result, provenance });
  return { input, facts, result, memo, provenance, checkedAt: new Date().toISOString() };
}

const STATE_FILE = new URL('../.tailcheck-state.json', import.meta.url);

export async function watchlist(inputs, cg = new CoinGecko()) {
  let prev = {};
  try { prev = JSON.parse(await readFile(STATE_FILE, 'utf8')); } catch { /* first run */ }
  const reports = [];
  const next = { ...prev };
  for (const input of inputs) {
    const r = await checkToken(input, cg);
    const before = prev[input];
    const alerts = [];
    if (before) {
      const delta = r.result.score - before.score;
      if (Math.abs(delta) >= 10) alerts.push(`score moved ${delta > 0 ? '+' : ''}${delta} (${before.score} → ${r.result.score})`);
      const newPenalties = r.result.penalties.filter(
        (p) => !before.penalties?.some((q) => q.label === p.label),
      );
      for (const p of newPenalties) alerts.push(`new red flag: ${p.label}`);
    }
    next[input] = { score: r.result.score, penalties: r.result.penalties, checkedAt: r.checkedAt };
    reports.push({ input, score: r.result.score, grade: r.result.grade, alerts, memo: r.memo });
  }
  await writeFile(STATE_FILE, JSON.stringify(next, null, 2));
  return reports;
}

/** Compare several tokens side by side, safest first. */
export async function compareTokens(inputs, cg = new CoinGecko()) {
  const results = [];
  for (const input of inputs) {
    try {
      const r = await checkToken(input, cg);
      results.push({
        input, name: r.facts.name, symbol: r.facts.symbol,
        score: r.result.score, grade: r.result.grade,
        confidence: r.result.confidence,
        liquidityUsd: r.facts.liquidityUsd,
        top10HolderPct: r.facts.top10HolderPct,
        poolAgeDays: r.facts.poolAgeDays,
        marketCapUsd: r.facts.marketCapUsd,
        penalties: r.result.penalties.map((x) => x.label),
        memo: r.memo,
      });
    } catch (err) {
      results.push({ input, error: err.message });
    }
  }
  return results.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
