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
  lines.push('');
  lines.push('## Why');
  for (const f of result.factors) {
    lines.push(`- **${f.label}: ${fmtFigure(f)}** — ${f.note} (factor score ${(f.score * 100).toFixed(0)}/100)`);
  }
  for (const p of result.penalties) {
    lines.push(`- ⚠️ **Penalty −${p.points}:** ${p.label}.`);
  }
  if (result.missing.length) {
    lines.push(`- ℹ️ Missing data: ${result.missing.join(', ')}. Score uses available factors only.`);
  }
  lines.push('');
  lines.push('## Market snapshot');
  lines.push(`- Market cap: ${fmtUsd(facts.marketCapUsd)} · FDV: ${fmtUsd(facts.fdvUsd)} · 24h volume: ${fmtUsd(facts.volume24hUsd)}`);
  if (facts.deepestPool) lines.push(`- Deepest pool: ${facts.deepestPool} (${facts.poolCount} pools tracked)`);
  lines.push('');
  lines.push('## Sources');
  for (const p of provenance) lines.push(`- ${p.source} — fetched ${p.fetchedAt}`);
  lines.push('- Data by CoinGecko. Scores are a transparent heuristic, not financial advice.');
  return lines.join('\n');
}
