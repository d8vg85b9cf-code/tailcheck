# TailCheck 🕵️

**A Solana token due-diligence agent powered by CoinGecko API data.**
Built for the Superteam × CoinGecko "Long Tail" hackathon (AI Agents track, Dec 2026).

Paste a Solana mint address (or a CoinGecko coin id) and TailCheck gathers
liquidity, holder concentration, pool age, trading activity and authority
flags, scores the token 0–100 for safety, and writes a short memo in which
**every figure is printed next to its source**. Nothing is invented: missing
data is stated as missing and lowers the stated confidence.

![TailCheck dashboard checking BONK with live CoinGecko onchain data](docs/screenshots/dashboard-check.png)

## Quick start

No dependencies. Node ≥ 20.12 (for built-in `.env` loading).

```bash
node src/cli.js risky        # offline sample: textbook rug-risk profile
node src/cli.js healthy      # offline sample: established token
node src/cli.js solana       # live coin-level data via CoinGecko public API
npm start                    # web dashboard → http://localhost:8787
npm test                     # scoring-model tests
```

With a CoinGecko API key, mint-address checks unlock the full onchain picture:

```bash
cp .env.example .env         # then set COINGECKO_API_KEY in .env (never commit it)
node src/cli.js DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263   # BONK
node src/cli.js compare <mint1> <mint2> <mint3>   # side-by-side, safest first
node src/cli.js scan new 6                        # patrol: screen newest Solana pools
node src/cli.js scan trending 6                   # patrol: screen trending pools
node src/cli.js watch <mint1> <mint2> --every 300 # autonomous monitoring loop
```

The web dashboard does the same: paste one mint to check it, several
comma-separated mints to compare them, or hit **Scan new pools** to patrol
the freshest Solana launches.

## Agent modes

TailCheck is not just a lookup box — it works on its own:

- **Patrol (`scan`)** — pulls CoinGecko's newest/trending Solana pools,
  screens each base token end-to-end (score, verdict, red flags) and ranks
  them safest-first. This is the long-tail problem in action: most brand-new
  pools score in the avoid/caution range within minutes of launch.
  Real run, 2026-12-11: the eight newest pools scored 22–35 (caution/avoid,
  low confidence — holder data not yet available), while established
  tokens checked the same day scored 68–89.
- **Watch (`watch --every <sec>`)** — re-checks saved tokens on an interval,
  keeps a score history, and alerts on score moves ≥10, liquidity drains
  ≥30%, top-10 concentration jumps ≥10pt, and newly appeared red flags.
- **Verdict** — every memo ends the guessing with a bottom line
  (OK / CAUTION / AVOID) derived only from the score, penalties and data
  confidence.

![Comparing POPCAT, WIF, BONK, USDC and JUP with live data](docs/screenshots/comparison.png)

## How CoinGecko API is used

CoinGecko data is the core of the product — every score factor is computed
from it, and each memo cites the exact endpoints and fetch timestamps.

- **Onchain token** (`/onchain/networks/solana/tokens/{mint}`) — price,
  market cap, FDV, total reserve, 24h DEX volume.
- **Onchain token info** (`.../tokens/{mint}/info`) — name/symbol, holder
  count and top-10 supply share, mint/freeze authority flags, honeypot
  flag, GT score and verified status, categories.
- **Onchain pools** (`.../tokens/{mint}/pools`) — up to 20 pools: deepest
  pool liquidity (reserve USD) and the oldest tracked pool's age.
- **Top holders** (`.../tokens/{mint}/top_holders`) — top-10 holder
  percentages, cross-checked against the info endpoint's distribution.
- **New / trending pools** (`.../new_pools`, `.../trending_pools`) — the
  patrol mode's discovery feed.
- **Coin data** (`/coins/{id}`, `/search`) — fallback for listed coins when
  no API key is configured.

The four onchain calls run in parallel and degrade gracefully: a brand-new
token with no holder data yet still gets a score, with the gaps named in
the memo and confidence lowered. Missing factors are scored at a
below-average prior (35/100) instead of being renormalized away, so a
data-poor token cannot outscore a fully documented one. Verified against
the live Analyst-plan API on 2026-12-11 across 10 established tokens
(BONK 77, WIF 83, POPCAT 84, JUP 72, USDC 68 caution by design, wSOL 75,
PYTH 75, RAY 72, MEW 72, FARTCOIN 89) plus new/trending pool patrols;
CoinGecko authority flags agreed with direct Solana RPC reads on all 10.
Edge cases covered by tests (`npm test`, 19 tests): nonexistent mint,
zero liquidity, partial endpoint failure, all-data-missing, wash-trading
volume ratios, and alert false-positive guards.

Data by CoinGecko.

## How Solana is used

TailCheck is built around Solana's long tail: it reads Solana onchain token,
pool and holder data (network id `solana`) and screens exactly the tokens
that trade on Solana DEXes, where live mint/freeze authority, concentrated
holders and thin-pool rugs are the everyday risk. On top of the CoinGecko
data, TailCheck reads the mint account **directly from Solana RPC**
(`getAccountInfo`, SPL mint layout parsed in `src/solana.js`) and
cross-checks the mint/freeze authority flags against the chain itself —
agreement is stated in the memo, disagreement is flagged and the onchain
value wins for scoring. The watchlist mode monitors saved Solana mints and
alerts when a score drops or a new red flag appears — the autonomous,
repeatable check an agent should run before any trade in an unknown
Solana token.

## Scoring model

Transparent fixed weights — liquidity depth 30%, holder concentration 25%,
pool age (oldest tracked pool) 15%, volume quality (wash-trading pattern)
15%, FDV overhang 15% — plus hard penalties for a honeypot flag (−40),
live mint authority (−35) and freeze authority (−20). Authority penalties
are scaled down only when a token shows an established track record (deep
liquidity, 100k+ holders, GT-verified or a 180+ day pool — e.g. a regulated
stablecoin, where freeze authority is by design), and the memo says so
explicitly. See `src/score.js`; every factor explains itself in the memo.

![CLI memo for the offline rug-risk sample](docs/screenshots/cli-memo.png)

## Screenshots

- `docs/screenshots/dashboard-check.png` — dashboard check (BONK, live data)
- `docs/screenshots/comparison.png` — comparison table (live data)
- `docs/screenshots/cli-memo.png` — CLI memo (offline sample)

## License

MIT. Scores are a heuristic, not financial advice.
