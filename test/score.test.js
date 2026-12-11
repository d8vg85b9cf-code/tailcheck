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

import { verdictFor } from '../src/score.js';
import { parseMintAccount } from '../src/solana.js';
import { diffAlerts, mintsFromPools } from '../src/agent.js';

test('verdict: honeypot and low score avoid, clean high score ok', () => {
  assert.equal(verdictFor({ score: 90, confidence: 'high', penalties: [{ key: 'honeypot' }] }).level, 'avoid');
  assert.equal(verdictFor(scoreToken(FIXTURES.risky)).level, 'avoid');
  assert.equal(verdictFor(scoreToken(FIXTURES.healthy)).level, 'ok');
  assert.equal(verdictFor(scoreToken(FIXTURES.mid)).level, 'caution');
});

test('parseMintAccount reads SPL mint layout', () => {
  const buf = Buffer.alloc(82);
  buf.writeUInt32LE(1, 0);            // mint authority present
  buf.writeBigUInt64LE(123456789n, 36);
  buf[44] = 6; buf[45] = 1;
  buf.writeUInt32LE(0, 46);           // freeze authority revoked
  const p = parseMintAccount(buf);
  assert.equal(p.mintAuthorityLive, true);
  assert.equal(p.freezeAuthorityLive, false);
  assert.equal(p.decimals, 6);
  assert.equal(parseMintAccount(Buffer.alloc(10)), null);
});

test('diffAlerts catches drains, concentration jumps, new flags', () => {
  const before = { score: 70, liquidityUsd: 100000, top10HolderPct: 20, penalties: [] };
  const now = { score: 55, liquidityUsd: 40000, top10HolderPct: 35, penalties: [{ key: 'mint', label: 'Mint authority still live' }] };
  const alerts = diffAlerts(before, now);
  assert.equal(alerts.length, 4);
  assert.deepEqual(diffAlerts(null, now), []);
  assert.deepEqual(diffAlerts(before, before), []);
});

test('mintsFromPools extracts and dedupes base mints', () => {
  const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const payload = { data: { data: [
    { attributes: { name: 'Bonk / SOL' }, relationships: { base_token: { data: { id: `solana_${mint}` } } } },
    { attributes: { name: 'Bonk / USDC' }, relationships: { base_token: { data: { id: `solana_${mint}` } } } },
    { attributes: { name: 'Bad' }, relationships: { base_token: { data: { id: 'ethereum_0xabc' } } } },
  ] } };
  const mints = mintsFromPools(payload);
  assert.equal(mints.length, 1);
  assert.equal(mints[0].mint, mint);
});
