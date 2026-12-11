// TailCheck agent core: resolve a token, gather facts, score, memo.
//
// Resolution order:
//   1. fixture name (healthy | mid | risky) — offline demo
//   2. Solana mint address (base58, 32-44 chars) — onchain endpoints (key)
//      + direct Solana RPC cross-check of mint/freeze authority
//   3. CoinGecko coin id / ticker search — public API
//
// Agent modes beyond a single check:
//   - scan: patrol CoinGecko new/trending Solana pools and screen the
//     base tokens nobody asked about yet, safest first, rugs flagged.
//   - watchlist: re-check saved tokens, keep a score history, and alert
//     on score moves, liquidity drains, concentration jumps and new
//     red flags. Run it on an interval for autonomous monitoring.

import { readFile, writeFile } from 'node:fs/promises';
import { CoinGecko, factsFromOnchain, factsFromCoin } from './coingecko.js';
import { fetchMintAuthorities } from './solana.js';
import { scoreToken, verdictFor } from './score.js';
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
    // The Solana RPC read runs alongside as an independent cross-check.
    const settled = await Promise.allSettled([
      cg.token(input), cg.tokenInfo(input), cg.tokenPools(input), cg.topHolders(input),
      fetchMintAuthorities(input),
    ]);
    const [token, info, pools, holders, onchain] = settled.map(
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
    if (onchain) {
      // The chain is ground truth for authority flags. Record whether
      // CoinGecko agreed, then score with the onchain values.
      facts.onchainCheck = {
        mintAuthorityLive: onchain.mintAuthorityLive,
        freezeAuthorityLive: onchain.freezeAuthorityLive,
        decimals: onchain.decimals,
        agreesWithCoinGecko:
          (facts.mintAuthorityLive == null || facts.mintAuthorityLive === onchain.mintAuthorityLive)
          && (facts.freezeAuthorityLive == null || facts.freezeAuthorityLive === onchain.freezeAuthorityLive),
      };
      facts.mintAuthorityLive = onchain.mintAuthorityLive;
      facts.freezeAuthorityLive = onchain.freezeAuthorityLive;
      provenance.push({ source: onchain.source, fetchedAt: onchain.fetchedAt });
    }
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
  result.verdict = verdictFor(result);
  const memo = buildMemo({ facts, result, provenance });
  return { input, facts, result, memo, provenance, checkedAt: new Date().toISOString() };
}

/** Extract base-token mints from a CoinGecko pools payload. */
export function mintsFromPools(payload) {
  const seen = new Set();
  const mints = [];
  for (const pool of payload?.data?.data ?? []) {
    const id = pool.relationships?.base_token?.data?.id ?? '';
    const mint = id.startsWith('solana_') ? id.slice('solana_'.length) : null;
    if (mint && MINT_RE.test(mint) && !seen.has(mint)) {
      seen.add(mint);
      mints.push({ mint, poolName: pool.attributes?.name ?? null, poolCreatedAt: pool.attributes?.pool_created_at ?? null });
    }
  }
  return mints;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }));
  return out;
}

/** Patrol mode: screen the newest (or trending) Solana pools' base tokens. */
export async function scanPools(kind = 'new', limit = 6, cg = new CoinGecko()) {
  if (!cg.hasKey) throw new Error('Pool scanning needs a CoinGecko API key (onchain endpoints). Set COINGECKO_API_KEY.');
  const payload = kind === 'trending' ? await cg.trendingPools() : await cg.newPools();
  const candidates = mintsFromPools(payload).slice(0, limit);
  const rows = await mapLimit(candidates, 3, async ({ mint, poolName, poolCreatedAt }) => {
    try {
      const r = await checkToken(mint, cg);
      return {
        mint, poolName, poolCreatedAt,
        name: r.facts.name, symbol: r.facts.symbol,
        score: r.result.score, grade: r.result.grade,
        verdict: r.result.verdict.level,
        confidence: r.result.confidence,
        liquidityUsd: r.facts.liquidityUsd,
        top10HolderPct: r.facts.top10HolderPct,
        penalties: r.result.penalties.map((x) => x.label),
      };
    } catch (err) {
      return { mint, poolName, poolCreatedAt, error: err.message };
    }
  });
  return {
    kind,
    scannedAt: new Date().toISOString(),
    source: payload.source,
    rows: rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
  };
}

const STATE_FILE = new URL('../.tailcheck-state.json', import.meta.url);

/** Pure alert logic: what changed between the previous snapshot and now. */
export function diffAlerts(before, now) {
  const alerts = [];
  if (!before) return alerts;
  const delta = now.score - before.score;
  if (Math.abs(delta) >= 10) alerts.push(`score moved ${delta > 0 ? '+' : ''}${delta} (${before.score} → ${now.score})`);
  // Guard: on a sub-$10k pool, routine trades swing reserve by >30% —
  // alerting on that is noise, not a drain signal.
  if (before.liquidityUsd >= 10_000 && now.liquidityUsd != null && now.liquidityUsd < before.liquidityUsd * 0.7) {
    alerts.push(`liquidity drained ${Math.round((1 - now.liquidityUsd / before.liquidityUsd) * 100)}% ($${Math.round(before.liquidityUsd).toLocaleString()} → $${Math.round(now.liquidityUsd).toLocaleString()})`);
  }
  if (before.top10HolderPct != null && now.top10HolderPct != null && now.top10HolderPct - before.top10HolderPct >= 10) {
    alerts.push(`top-10 concentration jumped ${before.top10HolderPct.toFixed(1)}% → ${now.top10HolderPct.toFixed(1)}%`);
  }
  const beforeKeys = new Set((before.penalties ?? []).map((p) => p.key ?? p.label));
  for (const p of now.penalties ?? []) {
    if (!beforeKeys.has(p.key ?? p.label)) alerts.push(`new red flag: ${p.label}`);
  }
  return alerts;
}

export async function watchlist(inputs, cg = new CoinGecko()) {
  let prev = {};
  try { prev = JSON.parse(await readFile(STATE_FILE, 'utf8')); } catch { /* first run */ }
  const reports = [];
  const next = { ...prev };
  for (const input of inputs) {
    const r = await checkToken(input, cg);
    const snapshot = {
      score: r.result.score,
      liquidityUsd: r.facts.liquidityUsd,
      top10HolderPct: r.facts.top10HolderPct,
      penalties: r.result.penalties,
      checkedAt: r.checkedAt,
    };
    const alerts = diffAlerts(prev[input], snapshot);
    const history = [...(prev[input]?.history ?? []), { score: snapshot.score, checkedAt: snapshot.checkedAt }].slice(-20);
    next[input] = { ...snapshot, history };
    reports.push({
      input, score: r.result.score, grade: r.result.grade,
      verdict: r.result.verdict.level, alerts,
      history: history.map((h) => h.score), memo: r.memo,
    });
  }
  await writeFile(STATE_FILE, JSON.stringify(next, null, 2));
  return reports;
}

/** Compare several tokens side by side, safest first. */
export async function compareTokens(inputs, cg = new CoinGecko()) {
  const results = await mapLimit(inputs, 3, async (input) => {
    try {
      const r = await checkToken(input, cg);
      return {
        input, name: r.facts.name, symbol: r.facts.symbol,
        score: r.result.score, grade: r.result.grade,
        verdict: r.result.verdict.level,
        confidence: r.result.confidence,
        liquidityUsd: r.facts.liquidityUsd,
        top10HolderPct: r.facts.top10HolderPct,
        poolAgeDays: r.facts.poolAgeDays,
        marketCapUsd: r.facts.marketCapUsd,
        penalties: r.result.penalties.map((x) => x.label),
        memo: r.memo,
      };
    } catch (err) {
      return { input, error: err.message };
    }
  });
  return results.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
