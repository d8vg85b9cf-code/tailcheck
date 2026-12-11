// Grounded due-diligence memo generation.
//
// Rule of the house: every number in the memo is printed next to the figure
// it came from and the source that supplied it. Nothing is invented; missing
// data is stated as missing and lowers the stated confidence.

const fmtUsd = (v) => v == null ? 'n/a'
  : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B`
  : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M`
  : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k`
  : `$${v.toFixed(0)}`;

const fmtFigure = (factor) => {
  const { figure, unit } = factor;
  if (unit === 'USD') return fmtUsd(figure);
  if (unit === '% top-10') return `${figure.toFixed(1)}%`;
  if (unit === 'days') return `${Math.round(figure)} days`;
  return `${figure.toFixed(2)}${unit}`;
};

export function buildMemo({ facts, result, provenance }) {
  const lines = [];
  const title = `${facts.name ?? 'Unknown token'}${facts.symbol ? ` (${facts.symbol})` : ''}`;
  lines.push(`# TailCheck memo — ${title}`);
  lines.push('');
  lines.push(`**Safety score: ${result.score}/100 (grade ${result.grade}, confidence ${result.confidence})**`);
  if (result.verdict) lines.push(`**Verdict: ${result.verdict.text}**`);
  lines.push('');
  lines.push('## Why');
  for (const f of result.factors) {
    lines.push(f.missing
      ? `- **${f.label}: no data** — ${f.note}`
      : `- **${f.label}: ${fmtFigure(f)}** — ${f.note} (factor score ${(f.score * 100).toFixed(0)}/100)`);
  }
  for (const p of result.penalties) {
    lines.push(`- ⚠️ **Penalty −${p.points}:** ${p.label}.`);
  }
  for (const flag of result.flags ?? []) {
    lines.push(`- ℹ️ ${flag}`);
  }
  if (result.missing.length) {
    lines.push(`- ℹ️ Missing data: ${result.missing.join(', ')}. Score uses available factors only.`);
  }
  lines.push('');
  lines.push('## Market snapshot');
  lines.push(`- Market cap: ${fmtUsd(facts.marketCapUsd)} · FDV: ${fmtUsd(facts.fdvUsd)} · 24h volume: ${fmtUsd(facts.volume24hUsd)}`);
  if (facts.deepestPool) lines.push(`- Deepest pool: ${facts.deepestPool} (${facts.poolCount} pools tracked)`);
  if (facts.totalReserveUsd != null) lines.push(`- Total reserve across pools: ${fmtUsd(facts.totalReserveUsd)}`);
  if (facts.holdersCount != null) lines.push(`- Holders: ${facts.holdersCount.toLocaleString()}`);
  if (facts.gtScore != null) lines.push(`- CoinGecko GT score: ${facts.gtScore.toFixed(1)}${facts.gtVerified ? ' (GT-verified)' : ''}`);
  if (facts.onchainCheck) {
    const oc = facts.onchainCheck;
    lines.push(`- Solana RPC cross-check: mint authority ${oc.mintAuthorityLive ? 'LIVE' : 'revoked'}, freeze authority ${oc.freezeAuthorityLive ? 'LIVE' : 'revoked'} — ${oc.agreesWithCoinGecko ? 'agrees with CoinGecko' : 'DISAGREES with CoinGecko; onchain values used for scoring'}.`);
  }
  lines.push('');
  lines.push('## Sources');
  for (const p of provenance) lines.push(`- ${p.source} — fetched ${p.fetchedAt}`);
  lines.push('- Data by CoinGecko. Scores are a transparent heuristic, not financial advice.');
  return lines.join('\n');
}
