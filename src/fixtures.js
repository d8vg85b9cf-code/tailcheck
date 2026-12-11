// Offline demo fixtures, shaped exactly like normalized facts.
// Used when no API key is configured, so judges can run the full flow
// before wiring their own key. Clearly labelled as sample data in the UI.

export const FIXTURES = {
  // A healthy, established Solana token profile.
  healthy: {
    name: 'Sample Established Token', symbol: 'SET',
    liquidityUsd: 2_400_000, top10HolderPct: 18, poolAgeDays: 420,
    volume24hUsd: 890_000, marketCapUsd: 48_000_000, fdvUsd: 52_000_000,
    mintAuthorityLive: false, freezeAuthorityLive: false,
    poolCount: 14, deepestPool: 'SET / SOL',
  },
  // A textbook rug-risk profile: thin, concentrated, brand new, mint live.
  risky: {
    name: 'Sample Moon Rocket', symbol: 'MOONX',
    liquidityUsd: 6_500, top10HolderPct: 68, poolAgeDays: 2,
    volume24hUsd: 210_000, marketCapUsd: 1_900_000, fdvUsd: 19_000_000,
    mintAuthorityLive: true, freezeAuthorityLive: true,
    poolCount: 1, deepestPool: 'MOONX / SOL',
  },
  // Middling: real but young and concentrated.
  mid: {
    name: 'Sample Midcap', symbol: 'MID',
    liquidityUsd: 140_000, top10HolderPct: 41, poolAgeDays: 26,
    volume24hUsd: 95_000, marketCapUsd: 6_200_000, fdvUsd: 15_500_000,
    mintAuthorityLive: false, freezeAuthorityLive: false,
    poolCount: 3, deepestPool: 'MID / USDC',
  },
};
