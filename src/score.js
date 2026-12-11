// TailCheck risk-scoring model.
//
// Pure functions only: given normalized token facts, produce a 0-100
// "safety score" (higher = safer) with a per-factor breakdown. Every factor
// carries the raw figure it came from so the memo layer can cite it.
//
// The model is deliberately transparent: fixed weights, log-scaled liquidity,
// and explicit penalties for the classic Solana rug patterns (live mint
// authority, freeze authority, extreme holder concentration, thin pools).

export const WEIGHTS = {
  liquidity: 0.30,
  concentration: 0.25,
  age: 0.15,
  volumeQuality: 0.15,
  fdvGap: 0.15,
};

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const logScale = (value, lo, hi) =>
  clamp01((Math.log10(Math.max(value, 1)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)));

/**
 * @param {object} f normalized facts
 * @param {number|null} f.liquidityUsd   deepest pool reserve, USD
 * @param {number|null} f.top10HolderPct share of supply held by top 10 wallets, 0-100
 * @param {number|null} f.poolAgeDays    age of deepest pool in days
 * @param {number|null} f.volume24hUsd   24h volume across pools, USD
 * @param {number|null} f.marketCapUsd
 * @param {number|null} f.fdvUsd
 * @param {boolean|null} f.mintAuthorityLive
 * @param {boolean|null} f.freezeAuthorityLive
 */
export function scoreToken(f) {
  const factors = [];

  // Liquidity: $1k pool = 0, $1M+ pool = 1 (log scale).
  if (f.liquidityUsd != null) {
    factors.push({
      key: 'liquidity', label: 'Liquidity depth', weight: WEIGHTS.liquidity,
      score: logScale(f.liquidityUsd, 1e3, 1e6),
      figure: f.liquidityUsd, unit: 'USD',
      note: f.liquidityUsd < 10_000
        ? 'Very thin pool — a small sell can crash the price.'
        : f.liquidityUsd < 100_000
          ? 'Modest liquidity; size trades carefully.'
          : 'Deep enough pool for ordinary trade sizes.',
    });
  }

  // Holder concentration: top10 <=10% = 1, >=60% = 0.
  // Caveat: for established tokens the top holders are often liquidity
  // pools, vesting contracts and exchanges, not single dumpers — the
  // score stays conservative but the note must not overclaim.
  if (f.top10HolderPct != null) {
    const establishedHolders = f.gtVerified === true && (f.holdersCount ?? 0) >= 100_000;
    factors.push({
      key: 'concentration', label: 'Holder concentration', weight: WEIGHTS.concentration,
      score: clamp01(1 - (f.top10HolderPct - 10) / 50),
      figure: f.top10HolderPct, unit: '% top-10',
      note: f.top10HolderPct >= 50
        ? establishedHolders
          ? 'Top 10 wallets hold half the supply; for an established token these are often pools/vesting/exchanges, but concentration is still scored conservatively.'
          : 'Top 10 wallets control half the supply — dump risk is high.'
        : f.top10HolderPct >= 30
          ? 'Noticeable concentration among top holders.'
          : 'Supply is reasonably distributed.',
    });
  }

  // Age: 1 day = 0, 180+ days = 1 (log scale).
  if (f.poolAgeDays != null) {
    factors.push({
      key: 'age', label: 'Pool age (oldest tracked)', weight: WEIGHTS.age,
      score: logScale(f.poolAgeDays + 1, 1, 181),
      figure: f.poolAgeDays, unit: 'days',
      note: f.poolAgeDays < 7
        ? 'Brand-new pool; no track record yet.'
        : f.poolAgeDays < 30
          ? 'Young pool, still proving itself.'
          : 'Pool has survived for months.',
    });
  }

  // Volume quality: vol/liq ratio. Healthy ~0.05-2x. >10x smells like wash
  // trading; near-zero means nobody trades it. Smooth log curve — a step
  // function made BONK (ratio 2.15) drop from 100 to 60 overnight.
  if (f.volume24hUsd != null && f.liquidityUsd) {
    const ratio = f.volume24hUsd / f.liquidityUsd;
    const lr = Math.log10(Math.max(ratio, 1e-4));
    const score = ratio < 0.05
      ? clamp01(0.2 + 0.8 * (lr + 3) / (Math.log10(0.05) + 3)) // 0.001x→0.2, 0.05x→1
      : ratio <= 2 ? 1 // healthy plateau
      : clamp01(1 - 0.85 * (lr - Math.log10(2)) / (Math.log10(30) - Math.log10(2))); // 2x→1, 30x→0.15
    factors.push({
      key: 'volumeQuality', label: 'Volume quality', weight: WEIGHTS.volumeQuality,
      score, figure: ratio, unit: 'x vol/liq (24h)',
      note: ratio > 10
        ? 'Volume is >10x liquidity — wash-trading pattern.'
        : ratio < 0.01
          ? 'Almost no trading activity in 24h.'
          : 'Trading activity looks proportionate to liquidity.',
    });
  }

  // FDV gap: fdv/mcap near 1 = fully diluted already; large gap = future
  // unlock overhang.
  if (f.marketCapUsd && f.fdvUsd) {
    const gap = f.fdvUsd / f.marketCapUsd;
    factors.push({
      key: 'fdvGap', label: 'FDV overhang', weight: WEIGHTS.fdvGap,
      score: clamp01(1 - Math.log10(Math.max(gap, 1)) / 1.5),
      figure: gap, unit: 'x FDV/mcap',
      note: gap < 1
        ? 'Source FDV is below market cap (data quirk); treated as no overhang.'
        : gap > 5
        ? 'FDV is far above market cap — heavy future dilution overhang.'
        : gap > 2
          ? 'Some dilution overhang from uncirculated supply.'
          : 'Most supply is already circulating.',
    });
  }

  // Missing factors are NOT renormalized away: unknown is not neutral.
  // Each absent factor enters at a below-average prior (0.35) so a token
  // with little data cannot outscore a fully-documented one. (Before this,
  // a coin-id lookup with no onchain data scored 98/A.)
  const FACTOR_DEFS = [
    ['liquidity', 'Liquidity depth'], ['concentration', 'Holder concentration'],
    ['age', 'Pool age (oldest tracked)'], ['volumeQuality', 'Volume quality'],
    ['fdvGap', 'FDV overhang'],
  ];
  const present = new Set(factors.map((x) => x.key));
  for (const [key, label] of FACTOR_DEFS) {
    if (!present.has(key)) {
      factors.push({
        key, label, weight: WEIGHTS[key], score: 0.35, figure: null, unit: '',
        missing: true,
        note: 'No data from source — scored at a below-average prior (35/100), not assumed safe.',
      });
    }
  }
  // Keep canonical factor order for display.
  factors.sort((a, b) => FACTOR_DEFS.findIndex(([k]) => k === a.key) - FACTOR_DEFS.findIndex(([k]) => k === b.key));

  const totalWeight = factors.reduce((s, x) => s + x.weight, 0);
  let score = factors.reduce((s, x) => s + x.score * x.weight, 0) / totalWeight;

  // Hard penalties for authority risks — these override the weighted mean.
  // Nuance: a live mint/freeze authority on a brand-new token is a rug
  // lever; on a token with deep liquidity, a year-old pool and a large
  // holder base (e.g. a regulated stablecoin, where freeze authority is
  // by design) it is a residual trust risk instead. The penalty is scaled
  // down only when all three track-record signals are present, and the
  // memo says so explicitly.
  // Note: the pools endpoint returns only the top 20 pools, so the oldest
  // tracked pool understates true age for majors; GT-verified status is
  // accepted as an alternative track-record signal.
  const established = (f.liquidityUsd ?? 0) >= 1_000_000
    && (f.holdersCount ?? 0) >= 100_000
    && ((f.poolAgeDays ?? 0) >= 180 || f.gtVerified === true);
  const scale = established ? 0.3 : 1;
  const suffix = established
    ? ' (scaled down: deep liquidity, 100k+ holders, established track record — residual trust risk, e.g. stablecoin freeze-by-design)'
    : '';
  const penalties = [];
  if (f.isHoneypot) {
    penalties.push({ key: 'honeypot', label: 'Flagged as honeypot — sells may be blocked', points: 40 });
  }
  if (f.mintAuthorityLive) {
    penalties.push({ key: 'mint', label: `Mint authority still live — supply can be inflated at will${suffix}`, points: Math.round(35 * scale) });
  }
  if (f.freezeAuthorityLive) {
    penalties.push({ key: 'freeze', label: `Freeze authority live — wallets can be frozen${suffix}`, points: Math.round(20 * scale) });
  }
  score = clamp01(score - penalties.reduce((s, p) => s + p.points, 0) / 100);

  const missing = ['liquidityUsd', 'top10HolderPct', 'poolAgeDays', 'volume24hUsd', 'marketCapUsd']
    .filter((k) => f[k] == null);

  // Cross-check flag: if CoinGecko's own GT score strongly disagrees with
  // a benign read, surface it instead of silently overriding either way.
  const flags = [];
  if (f.gtScore != null && f.gtScore < 40) {
    flags.push(`CoinGecko GT score is low (${f.gtScore.toFixed(0)}/100) — source-side trust signals are weak.`);
  }
  if (f.isHoneypot == null && f.liquidityUsd != null) {
    flags.push('Honeypot check inconclusive — source reports "unknown", so sell-blocking was not ruled out.');
  }

  return {
    score: Math.round(score * 100),
    grade: score >= 0.75 ? 'A' : score >= 0.6 ? 'B' : score >= 0.45 ? 'C' : score >= 0.3 ? 'D' : 'F',
    factors,
    penalties,
    flags,
    missing,
    // Confidence tracks missing *factors* (volume quality also vanishes
    // without liquidity), not just missing raw fields.
    confidence: (() => {
      const n = factors.filter((x) => x.missing).length;
      return n === 0 ? 'high' : n === 1 ? 'medium' : 'low';
    })(),
  };
}

/** Bottom-line verdict for a human about to trade. Derived only from the
 *  score, penalties and confidence — no new data, no invented certainty. */
export function verdictFor(result) {
  const keys = new Set(result.penalties.map((p) => p.key));
  if (keys.has('honeypot')) {
    return { level: 'avoid', text: 'AVOID — flagged as a honeypot; selling may be blocked.' };
  }
  if (result.score < 30) {
    return { level: 'avoid', text: 'AVOID — risk profile matches the classic rug pattern. Do not trade without independent verification.' };
  }
  if (result.score < 70 || result.penalties.length > 0 || result.confidence === 'low'
    || (result.flags ?? []).some((x) => x.includes('GT score is low'))) {
    return { level: 'caution', text: 'CAUTION — tradable only with small size and eyes open; see the flags above.' };
  }
  return { level: 'ok', text: 'OK — no major red flags in the available data. Still not financial advice.' };
}
