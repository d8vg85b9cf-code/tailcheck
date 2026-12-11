import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToken, verdictFor } from '../src/score.js';
import { FIXTURES } from '../src/fixtures.js';
import { checkToken, diffAlerts } from '../src/agent.js';
import { factsFromCoin } from '../src/coingecko.js';

test('missing factors use a below-average prior, not renormalization', () => {
  // Coin-id path: no liquidity/concentration data must not score near 100.
  const facts = factsFromCoin({ data: { name: 'Solana', symbol: 'sol', genesis_date: '2020-03-16',
    market_data: { total_volume: { usd: 1e9 }, market_cap: { usd: 8e10 }, fully_diluted_valuation: { usd: 9e10 } } } });
  const r = scoreToken(facts);
  assert.ok(r.score < 70, `score=${r.score}`);
  assert.equal(r.confidence, 'low');
  assert.ok(r.factors.some((f) => f.missing && f.key === 'liquidity'));
});

test('all-null facts: low confidence, no crash, not ok', () => {
  const r = scoreToken({ liquidityUsd: null, top10HolderPct: null, poolAgeDays: null,
    volume24hUsd: null, marketCapUsd: null, fdvUsd: null,
    mintAuthorityLive: null, freezeAuthorityLive: null });
  assert.equal(r.confidence, 'low');
  assert.notEqual(verdictFor(r).level, 'ok');
  assert.equal(r.factors.filter((f) => f.missing).length, 5);
});

test('volume quality is smooth around the healthy boundary', () => {
  const at = (ratio) => scoreToken({ ...FIXTURES.healthy, liquidityUsd: 1_000_000, volume24hUsd: ratio * 1_000_000 })
    .factors.find((f) => f.key === 'volumeQuality').score;
  assert.ok(Math.abs(at(2.0) - at(2.15)) < 0.05, 'no cliff at 2x');
  assert.ok(at(0.5) > at(5) && at(5) > at(30), 'monotonic decline into wash territory');
  assert.ok(at(0.001) < at(0.1), 'dead volume scores below healthy volume');
});

test('zero liquidity and extreme concentration score near floor', () => {
  const r = scoreToken({ liquidityUsd: 0, top10HolderPct: 100, poolAgeDays: 0,
    volume24hUsd: 0, marketCapUsd: 1000, fdvUsd: 100000,
    mintAuthorityLive: true, freezeAuthorityLive: true });
  assert.ok(r.score <= 10, `score=${r.score}`);
  assert.equal(verdictFor(r).level, 'avoid');
});

test('low GT score flags and forces caution; honeypot unknown is stated', () => {
  const r = scoreToken({ ...FIXTURES.healthy, gtScore: 25, isHoneypot: null });
  assert.ok(r.flags.some((x) => x.includes('GT score is low')));
  assert.ok(r.flags.some((x) => x.includes('Honeypot check inconclusive')));
  assert.equal(verdictFor(r).level, 'caution');
});

test('established-token concentration note does not overclaim dump risk', () => {
  const r = scoreToken({ ...FIXTURES.healthy, top10HolderPct: 83, gtVerified: true, holdersCount: 214388 });
  const note = r.factors.find((f) => f.key === 'concentration').note;
  assert.match(note, /pools\/vesting\/exchanges/);
});

test('diffAlerts ignores liquidity swings on tiny pools', () => {
  const before = { score: 40, liquidityUsd: 2000, top10HolderPct: 50, penalties: [] };
  const now = { score: 40, liquidityUsd: 800, top10HolderPct: 50, penalties: [] };
  assert.deepEqual(diffAlerts(before, now), []);
});

test('nonexistent mint errors clearly instead of scoring', async () => {
  const deadCg = {
    hasKey: true,
    token: async () => { throw new Error('CoinGecko 404 on /onchain/.../tokens/x'); },
    tokenInfo: async () => { throw new Error('CoinGecko 404'); },
    tokenPools: async () => { throw new Error('CoinGecko 404'); },
    topHolders: async () => { throw new Error('CoinGecko 404'); },
  };
  await assert.rejects(() => checkToken('11111111111111111111111111111111', deadCg), /lookup failed/);
});

test('partial endpoint failure degrades to missing data, still scores', async () => {
  const wrap = (attributes) => ({ data: { data: { attributes } }, source: 'stub', fetchedAt: 'now' });
  const partialCg = {
    hasKey: true,
    token: async () => wrap({ name: 'New', symbol: 'NEW', price_usd: '0.001', market_cap_usd: '50000', fdv_usd: '50000', total_reserve_in_usd: '3000', volume_usd: { h24: '800' } }),
    tokenInfo: async () => { throw new Error('CoinGecko 500'); },
    tokenPools: async () => ({ data: { data: [{ attributes: { name: 'NEW / SOL', reserve_in_usd: '3000', pool_created_at: new Date().toISOString(), volume_usd: { h24: '800' } } }] }, source: 'stub', fetchedAt: 'now' }),
    topHolders: async () => { throw new Error('CoinGecko 404'); },
  };
  const r = await checkToken('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', partialCg);
  assert.equal(r.facts.top10HolderPct, null);
  assert.ok(r.result.missing.includes('top10HolderPct'));
  assert.match(r.memo, /no data/);
  assert.notEqual(r.result.verdict.level, 'ok');
});
