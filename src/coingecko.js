// CoinGecko API client.
//
// With COINGECKO_API_KEY set (hackathon Analyst plan) it uses the Pro base
// URL and the onchain endpoints (token info, pools, top holders). Without a
// key it falls back to the public API for coin-level data, and the caller
// fills onchain gaps from fixtures so the demo still runs end to end.
//
// Every response is wrapped with provenance: { data, source, fetchedAt } so
// the memo can cite exactly where each figure came from.

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';

export class CoinGecko {
  constructor(apiKey = process.env.COINGECKO_API_KEY || null) {
    this.apiKey = apiKey;
    this.base = apiKey ? PRO_BASE : PUBLIC_BASE;
  }

  get hasKey() { return Boolean(this.apiKey); }

  async get(path, params = {}) {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const headers = { accept: 'application/json' };
    if (this.apiKey) headers['x-cg-pro-api-key'] = this.apiKey;
    // One retry with backoff on rate-limit / transient server errors, and a
    // hard timeout so a hung request never stalls the agent loop.
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
      if (res.ok || attempt >= 1 || ![429, 500, 502, 503].includes(res.status)) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`CoinGecko ${res.status} on ${path}: ${body.slice(0, 200)}`);
    }
    return { data: await res.json(), source: `CoinGecko API ${path}`, fetchedAt: new Date().toISOString() };
  }

  // --- Onchain (Solana) endpoints: Analyst plan ---
  token(mint) {
    return this.get(`/onchain/networks/solana/tokens/${mint}`);
  }
  tokenInfo(mint) {
    return this.get(`/onchain/networks/solana/tokens/${mint}/info`);
  }
  tokenPools(mint) {
    return this.get(`/onchain/networks/solana/tokens/${mint}/pools`);
  }
  topHolders(mint) {
    return this.get(`/onchain/networks/solana/tokens/${mint}/top_holders`);
  }
  trendingPools() {
    return this.get('/onchain/networks/solana/trending_pools');
  }
  newPools() {
    return this.get('/onchain/networks/solana/new_pools');
  }

  // --- Coin-level endpoints: public API works without a key ---
  coin(id) {
    return this.get(`/coins/${id}`, {
      localization: 'false', tickers: 'false', community_data: 'false', developer_data: 'false',
    });
  }
  search(query) {
    return this.get('/search', { query });
  }
  simplePrice(ids) {
    return this.get('/simple/price', { ids: ids.join(','), vs_currencies: 'usd' });
  }
}

const num = (v) => (v == null || v === '' ? null : Number(v));

/** Normalize CoinGecko onchain payloads into score.js facts.
 *
 * Verified against the live Analyst-plan API on 2026-12-11:
 * - /tokens/{mint}        price, market cap, FDV, total reserve, 24h volume
 * - /tokens/{mint}/info   name, holders count + top-10 share, mint/freeze
 *                         authority ("yes" | "no" | "unknown"), honeypot
 *                         flag, GT score, categories
 * - /tokens/{mint}/pools  up to 20 pools: reserve USD, created-at, volume
 * - /tokens/{mint}/top_holders  top-10 holder percentages (may be empty
 *                         for brand-new tokens)
 * Any payload may be null (endpoint failed / no data): facts stay null and
 * the memo reports them as missing instead of inventing values.
 */
export function factsFromOnchain({ token, info, pools, holders }) {
  const t = token?.data?.data?.attributes ?? {};
  const attrs = info?.data?.data?.attributes ?? {};
  const poolList = pools?.data?.data ?? [];
  const deepest = [...poolList].sort(
    (a, b) => (num(b.attributes?.reserve_in_usd) ?? 0) - (num(a.attributes?.reserve_in_usd) ?? 0),
  )[0];
  const holderList = holders?.data?.data?.attributes?.holders ?? [];
  const top10FromList = holderList.length
    ? holderList.slice(0, 10).reduce((s2, h) => s2 + (num(h.percentage) ?? 0), 0)
    : null;
  const top10 = top10FromList ?? num(attrs.holders?.distribution_percentage?.top_10);
  // Track record = age of the OLDEST tracked pool, not the deepest:
  // an established token's deepest pool can be days old (new pair) while
  // the token itself has traded for years.
  const created = poolList
    .map((p2) => p2.attributes?.pool_created_at)
    .filter(Boolean)
    .sort()[0];
  const authority = (v) => (v === 'yes' ? true : v === 'no' ? false : null);
  return {
    name: attrs.name ?? t.name ?? null,
    symbol: attrs.symbol ?? t.symbol ?? null,
    priceUsd: num(t.price_usd),
    liquidityUsd: num(deepest?.attributes?.reserve_in_usd),
    totalReserveUsd: num(t.total_reserve_in_usd),
    top10HolderPct: top10,
    holdersCount: num(attrs.holders?.count),
    poolAgeDays: created ? Math.max(0, (Date.now() - Date.parse(created)) / 86_400_000) : null,
    volume24hUsd: num(t.volume_usd?.h24)
      ?? (poolList.length
        ? poolList.reduce((s2, p2) => s2 + (num(p2.attributes?.volume_usd?.h24) ?? 0), 0) || null
        : null),
    marketCapUsd: num(t.market_cap_usd) ?? num(deepest?.attributes?.market_cap_usd),
    fdvUsd: num(t.fdv_usd) ?? num(deepest?.attributes?.fdv_usd),
    mintAuthorityLive: authority(attrs.mint_authority),
    freezeAuthorityLive: authority(attrs.freeze_authority),
    isHoneypot: authority(attrs.is_honeypot),
    gtScore: num(attrs.gt_score),
    gtVerified: attrs.gt_verified ?? null,
    categories: attrs.categories ?? [],
    poolCount: poolList.length || null,
    deepestPool: deepest?.attributes?.name ?? null,
  };
}

/** Normalize a public-API coin payload into score.js facts (partial). */
export function factsFromCoin(coin) {
  const d = coin?.data ?? {};
  const m = d.market_data ?? {};
  return {
    name: d.name ?? null,
    symbol: (d.symbol ?? '').toUpperCase() || null,
    liquidityUsd: null, // needs onchain endpoints
    top10HolderPct: null,
    poolAgeDays: d.genesis_date
      ? Math.max(0, (Date.now() - Date.parse(d.genesis_date)) / 86_400_000)
      : null,
    volume24hUsd: num(m.total_volume?.usd),
    marketCapUsd: num(m.market_cap?.usd),
    fdvUsd: num(m.fully_diluted_valuation?.usd),
    mintAuthorityLive: null,
    freezeAuthorityLive: null,
    poolCount: null,
    deepestPool: null,
  };
}
