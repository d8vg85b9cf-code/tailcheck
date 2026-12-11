// Direct Solana RPC cross-check.
//
// CoinGecko tells us whether mint/freeze authority is live; the chain
// itself is the ground truth. TailCheck reads the mint account via a
// public Solana RPC endpoint and parses the SPL mint layout, then
// compares. Agreement raises trust in the memo; disagreement is reported
// explicitly and the onchain value wins for scoring.
//
// SPL mint account layout (82 bytes):
//   0..4    mint_authority COption tag (u32 LE: 0 = none, 1 = some)
//   4..36   mint_authority pubkey (if present)
//   36..44  supply (u64 LE)
//   44      decimals (u8)
//   45      is_initialized (bool)
//   46..50  freeze_authority COption tag
//   50..82  freeze_authority pubkey (if present)

const DEFAULT_RPC = 'https://api.mainnet-beta.solana.com';

export function parseMintAccount(buf) {
  if (!buf || buf.length < 82) return null;
  return {
    mintAuthorityLive: buf.readUInt32LE(0) === 1,
    freezeAuthorityLive: buf.readUInt32LE(46) === 1,
    supply: buf.readBigUInt64LE(36).toString(),
    decimals: buf[44],
  };
}

/** Fetch and parse a mint account. Returns null on any failure — the
 *  cross-check is an enhancement, never a single point of failure. */
export async function fetchMintAuthorities(mint, rpcUrl = process.env.SOLANA_RPC_URL || DEFAULT_RPC) {
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'getAccountInfo',
        params: [mint, { encoding: 'base64' }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const data = json?.result?.value?.data?.[0];
    if (!data) return null;
    const parsed = parseMintAccount(Buffer.from(data, 'base64'));
    if (!parsed) return null;
    return {
      ...parsed,
      source: `Solana RPC getAccountInfo (${new URL(rpcUrl).host})`,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
