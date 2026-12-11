import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToken } from '../src/score.js';
import { FIXTURES } from '../src/fixtures.js';
import { checkToken } from '../src/agent.js';

test('healthy fixture scores high, risky fixture scores low', () => {
  const healthy = scoreToken(FIXTURES.healthy);
  const risky = scoreToken(FIXTURES.risky);
  assert.ok(healthy.score >= 75, `healthy=${healthy.score}`);
  assert.ok(risky.score <= 25, `risky=${risky.score}`);
  assert.ok(healthy.score > risky.score);
});

test('mint authority penalty applies', () => {
  const base = { ...FIXTURES.healthy };
  const withMint = scoreToken({ ...base, mintAuthorityLive: true });
  const without = scoreToken(base);
  assert.ok(without.score - withMint.score >= 30);
  assert.equal(withMint.penalties.length, 1);
});

test('missing data lowers confidence, does not crash', () => {
  const r = scoreToken({ liquidityUsd: null, top10HolderPct: null, poolAgeDays: null, volume24hUsd: null, marketCapUsd: null, fdvUsd: null, mintAuthorityLive: null, freezeAuthorityLive: null });
  assert.equal(r.confidence, 'low');
  assert.ok(r.missing.length >= 4);
});

test('checkToken fixture end-to-end produces grounded memo', async () => {
  const r = await checkToken('risky');
  assert.match(r.memo, /Safety score/);
  assert.match(r.memo, /Mint authority/);
  assert.match(r.memo, /Data by CoinGecko/);
  assert.ok(r.provenance.length >= 1);
});

import { factsFromOnchain } from '../src/coingecko.js';

test('factsFromOnchain parses live Analyst-plan payload shapes', () => {
  // Shapes verified against the live API on 2026-12-11 (values trimmed).
  const wrap = (attributes) => ({ data: { data: { attributes } } });
  const facts = factsFromOnchain({
    token: wrap({ name: 'Bonk', symbol: 'Bonk', price_usd: '0.00000185', market_cap_usd: '162934904', fdv_usd: '162934904', total_reserve_in_usd: '1304766', volume_usd: { h24: '415730' } }),
    info: wrap({ name: 'Bonk', symbol: 'Bonk', mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'unknown', gt_score: 58.9, gt_verified: true, holders: { count: 1015527, distribution_percentage: { top_10: '40.4103' } }, categories: [] }),
    pools: { data: { data: [
      { attributes: { name: 'Bonk / SOL', reserve_in_usd: '180322', pool_created_at: '2026-05-01T00:00:04Z', volume_usd: { h24: '172480' } } },
      { attributes: { name: 'Bonk / USDC', reserve_in_usd: '187943', pool_created_at: '2022-12-30T00:00:00Z', volume_usd: { h24: '90000' } } },
    ] } },
    holders: { data: { data: { attributes: { holders: [{ percentage: '20.0' }, { percentage: '20.4103' }] } } } },
  });
  assert.equal(facts.marketCapUsd, 162934904);
  assert.equal(facts.liquidityUsd, 187943);
  assert.ok(Math.abs(facts.top10HolderPct - 40.4103) < 1e-9);
  assert.equal(facts.mintAuthorityLive, false);
  assert.equal(facts.isHoneypot, null);
  assert.ok(facts.poolAgeDays > 1000, 'oldest pool wins');
});

test('factsFromOnchain tolerates missing payloads (new token)', () => {
  const facts = factsFromOnchain({ token: null, info: null, pools: null, holders: null });
  assert.equal(facts.liquidityUsd, null);
  assert.equal(facts.top10HolderPct, null);
  assert.equal(scoreToken(facts).confidence, 'low');
});
