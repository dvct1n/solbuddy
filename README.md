# SolBuddy: the Solana token checker that keeps receipts

Every token checker says its score is accurate. SolBuddy proves it in public.

**Proof-of-Call** ([`/calls`](https://solbuddy.vercel.app/calls)). Every hour SolBuddy scores the newest Solana tokens from CoinGecko's `new_pools` feed, plus a sample of established tokens (from `trending_pools` and the top Solana pools by 24h volume, at least 3 days old; each can be called again once a day) so the record spans every score range, hashes the whole batch of calls and writes the sha256 to Solana in a memo transaction, *before* anyone knows how those tokens will end. 24 hours later it grades each call from CoinGecko's hourly candles (crashed = lost 70% or more). The result is a live scoreboard of crash rates by verdict and by score, a share page for every call, and, on every check of a brand-new token, a line a newcomer understands: *"N out of 10 new tokens with a score like this lost 70%+ within 24 hours"* (shown only once that score bucket has at least 20 graded calls). The "Verify on Solana" button recomputes a batch hash in your browser and compares it with the memo read straight from a Solana RPC node, so a bad call can't be edited away. Only batches whose memo landed count in the numbers; a failed memo is retried for 2 hours, then the batch stays "not committed". Batch text format (v4): `solbuddy-calls-v4`, the batch id, then one line per call `mint|pool|at|priceUsd|score|verdict|source|liquidityUsd|launch`, sorted by mint in byte order, joined with `\n` (get it at `/api/calls?batch=<id>&format=text`). Older batches use v3 (no launch field), v2 (the first six fields) or v1.

**Launch score** (brand-new tokens, since 11 Dec 2026). The safety score marks almost every token under 3 days old as high risk, which is right but can't tell launches apart. Each token whose pool is under 72h old also gets a launch score (0-100) that leaves age out and weighs what differs between launches: mint and freeze authority, top-10 holder share, creator share, whether it left the launchpad, liquidity, holder count, 24h volume and the GeckoTerminal score (a freeze authority caps it at 15, a honeypot is 0). It is committed on Solana with the call, graded the same way (`/calls#launch`), shown on token checks of brand-new tokens, and used by the Beat the Bot bot ("survive" only at launch 60+).

**Daily rug report** ([`/report`](https://solbuddy.vercel.app/report)). One page per UTC day: how many tokens SolBuddy flagged high-risk, how many of them crashed within 24h, the crash rate of every verdict that day, a "Called it" list (flagged, then crashed) and a "Missed" list (crashed without a high-risk call, shown so the record stays honest). Every row links to its call and on-chain receipt, and each day has a share card (`/report/<day>/opengraph-image`).

**Beat the Bot** ([`/play`](https://solbuddy.vercel.app/play)). Every hourly batch becomes a round: up to 5 of its tokens (at most 2 trending, the rest new tokens with a tradable pool; picked deterministically from hashed fields, so the chain proves the set). Players call crash or survive for each and sign with their wallet (a message, not a transaction). Each player is graded on the 24 hours from the first full hour after they signed, and SolBuddy's committed call is graded on those same hours, so nobody wins on price moves they could already see; the grading hour is part of the signed message. Picks stay hidden while the round is open; when it closes, the exact set of entries is frozen and its sha256 written to Solana in a memo, and only entries in that memo count. At most 3 wallets per network per round, and the leaderboard ranks players after 3 graded rounds.

The scoreboard then powers a wallet companion for newcomers:

1. **Check before you buy.** Paste any Solana token (address or symbol) and get a 0–100 safety score with plain explanations: liquidity, pool age, holder concentration, mint and freeze authority, honeypot flags. SolBuddy says when it could not verify something instead of guessing. If it looks OK you can swap right away through Jupiter, in the app or through a shareable **Blink**. High-risk tokens are blocked.
2. **Save steadily with a piggy bank.** Set a goal ("Trip to Da Nang, $300"), pick a token that passes the check, and save a fixed dollar amount each week in one tap (DCA). The check runs again every week; if the token turns risky, saving pauses.
3. **Understand your week.** A weekly digest for any wallet: value, 7-day change, best and worst token, risk warnings for what you hold, and piggy bank progress. Delivered every Monday on **Telegram**, with a one-tap Blink for this week's deposit.

The loop is **check → buy → track → come back every week**, and every score comes with a track record.

Plus three extras:

- **Rug Replay** (`/replay`): paste a token that crashed. SolBuddy replays its real hourly CoinGecko price history through the same safety rules and shows when the score would have turned red compared to when the token crashed (−70% from peak). Only signals that have real history are replayed (pool age, 24h price change, 24h volume); the page says so.
- **Ask SolBuddy** (`/t/<mint>`): a share link for any token. Reply to a shill tweet with it: people see the safety score, it has a generated preview image, and `actions.json` maps it to the swap Action so Blink-enabled wallets on X show the score and a buy button inside the tweet.
- **Wallet Health Score + weekly Wrapped**: every digest grades the wallet A–F (risky exposure, concentration, spam tokens, holdings we could not check) and produces a shareable card (`/w/<wallet>`) with the grade, weekly change, best token and how many high-risk tokens the wallet holds, all from live data.
- **KarmaSplit** (`/split`): split a group bill (in VND) between friends' Solana wallets. SolBuddy reads each wallet's 7-day change (CoinGecko prices) and a karma slider lets whoever gained the most chip in more (0 = even split). The VND→USDC rate comes from CoinGecko and is frozen with the bill. Everyone gets a Solana Pay link/QR (and a Blink) to send their share in USDC to whoever paid; payments are found on chain by a one-time reference key, so the bill page ticks itself off. Only the weekly % is shown, never balances.

> Built for the Superteam Earn "Long Tail: Consumer Apps with CoinGecko Data" track.

## Live demo

https://solbuddy.vercel.app

**Track record so far (12 Dec 2026, 500 graded calls):** 20.8% of high-risk calls crashed (lost 70% or more within 24 hours, 94 of 452); none of the 48 "looks OK" or "be careful" calls did. 1,557 calls are committed on Solana. Live numbers: [/calls](https://solbuddy.vercel.app/calls).

## Screenshots

Live images rendered by the app from current CoinGecko data:

| Ask SolBuddy share card (`/t/<mint>`) | Weekly Wrapped card (`/api/card`) |
|---|---|
| ![JUP safety card](https://solbuddy.vercel.app/t/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN/opengraph-image) | ![Wrapped card](https://solbuddy.vercel.app/api/card?wallet=9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM) |

_TODO before submitting: add 2 UI screenshots (token check, `/calls` scoreboard with receipts) to `docs/`._

UI: a "snowy night" theme (night mountain hero, falling snow, frosted cards) with a light "snowy day" mode. The header toggle switches them with a sunset / moonrise animation, and the choice is remembered. Figtree and Plus Jakarta Sans type, with fallbacks for reduced motion.

## Quick start

Requirements: Node.js 20+.

```bash
git clone <this repo>
cd solbuddy
npm install
cp .env.example .env.local   # then fill in COINGECKO_API_KEY at minimum
npm run dev                  # http://localhost:3000
npm test                     # unit tests for the safety scoring
```

Only `COINGECKO_API_KEY` is required to try the token check and the wallet digest. Swapping needs a browser wallet (Phantom, Solflare, Backpack…) with a little SOL or USDC on mainnet.

### Environment variables

See [`.env.example`](.env.example). Summary:

| Variable | Required | What for |
|---|---|---|
| `COINGECKO_API_KEY`, `COINGECKO_PLAN` | yes | All market and onchain data. `pro` for Analyst/Pro keys, `demo` for a Demo key (top holders need Analyst). |
| `SOLANA_RPC_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL` | recommended | Reading wallet balances and sending transactions. |
| `JUPITER_API_KEY` | optional | Higher Jupiter rate limits. Works keyless. |
| `NEXT_PUBLIC_APP_URL` | for Blinks/Telegram | Public https URL of your deployment. |
| `TELEGRAM_BOT_TOKEN`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` | for Telegram | The weekly digest bot. The webhook refuses every request (401) until `TELEGRAM_WEBHOOK_SECRET` is set and passed as `secret_token` to `setWebhook`. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | for Telegram | Stores which chat follows which wallet. Without it, an in-memory store is used (dev only). |
| `CRON_SECRET` | for Telegram | Protects the weekly cron. The hourly Proof-of-Call run needs no secret: [`.github/workflows/calls.yml`](.github/workflows/calls.yml) sends a GitHub OIDC token that the app verifies against this repo's main branch (`CALLS_GITHUB_REPO`, default `dvct1n/solbuddy`). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | alternative | Set automatically when Upstash is connected through Vercel Storage; used if the `UPSTASH_*` names are absent. |
| `RECEIPT_CLUSTER` | optional | `devnet` (default, free SOL from a faucet) or `mainnet` for Proof-of-Call receipts. |
| `RECEIPT_SIGNER_KEY` | optional | Secret key (base58 or JSON array) of the receipt wallet. If unset, the app creates its own dedicated receipt wallet on first use and keeps it in Redis; `GET /api/calls?wallet=1` shows its address so you can fund it (devnet SOL is free). It only signs memo transactions. |

API keys are only read on the server. Nothing secret is sent to the browser.

### Deploy (Vercel)

1. Import the repo in Vercel and add the env vars above.
2. `vercel.json` already schedules `/api/cron/weekly` every Monday 01:00 UTC (08:00 in Vietnam).
3. Telegram: create a bot with [@BotFather](https://t.me/BotFather), then register the webhook:

```bash
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d "url=$NEXT_PUBLIC_APP_URL/api/telegram" \
  -d "secret_token=$TELEGRAM_WEBHOOK_SECRET"
```

Bot commands: `/wallet <address>`, `/digest`, `/check <token>`, `/piggy <symbol> <weekly $> <goal $> [name]`, `/stop`.

## How CoinGecko API is used

CoinGecko is the data core of every feature. All calls are in [`lib/coingecko.ts`](lib/coingecko.ts).

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/tokens/{address}/info` | Safety check: mint authority, freeze authority, honeypot flag, holder count and top-10 holder share, developer holding %, launchpad status, GeckoTerminal trust score. |
| `GET /onchain/networks/solana/tokens/{address}?include=top_pools` | Safety check: price, liquidity (`total_reserve_in_usd`), 24h volume, market cap/FDV, pool creation dates (pool age), 24h price change. |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Weekly digest: prices for every token in a wallet in a few batched calls. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?token=…` | Weekly digest: the price exactly 7 days ago (picked by timestamp, since hours without trades have no candle), for weekly change and biggest movers. Safety check: a token's own 24h change when it only appears as the quote token of its pools. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=…` | Rug Replay: hourly history from the pool's creation (up to about 3,000 trading hours; the page says when it stops early), re-scored hour by hour with real 24-hour windows. |
| `GET /onchain/networks/solana/new_pools?include=base_token` | Proof-of-Call: the newest Solana pools every hour (price, liquidity, volume, price change at the moment of the call). |
| `GET /onchain/networks/solana/trending_pools?include=base_token&duration=24h` | Proof-of-Call: established tokens people are trading now, so the record covers every score range. |
| `GET /onchain/networks/solana/pools?sort=h24_volume_usd_desc` | Proof-of-Call: the top Solana pools by 24h volume (more established tokens). |
| `GET /onchain/pools/megafilter?networks=solana&pool_created_hour_min=72&reserve_in_usd_min=50000…` | Proof-of-Call: a wider set of established pools (3+ days old, $50K+ liquidity) so each hour still has tokens that were not called in the last 24h. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=…` (24h after each call) | Proof-of-Call grading: the price exactly 24 hours after the call and the worst low in between. |
| `GET /coins/{id}/market_chart/range?vs_currency=usd&from=…&to=…` | Weekly digest and KarmaSplit: the price 7 days ago for listed coins (SOL, USDC…) when their pools give no hourly candle that far back. |
| `GET /search?query=…` + `GET /coins/{id}` | Resolve a typed symbol (e.g. "RENDER") to the real listed Solana mint, so look-alike scam tokens with the same ticker are not picked. |
| `GET /onchain/search/pools?network=solana&query=…` | Lets newcomers type a symbol like "JUP" instead of an address. |
| `GET /simple/price?ids=usd-coin&vs_currencies=vnd` | KarmaSplit: how many VND one USDC is worth, so a bill in VND becomes exact USDC amounts. |

The scoring rules live in [`lib/scoring.ts`](lib/scoring.ts) and are unit tested. Every screen, Blink and Telegram message that shows data says "Data provided by CoinGecko" with a link.

## How Solana is used

- **Wallet connection and signed transactions:** Solana Wallet Adapter (Wallet Standard), so Phantom, Solflare, Backpack and others work. Users sign every swap themselves.
- **Ask SolBuddy links:** `/t/<mint>` is mapped in `actions.json` to the swap Action, so the plain share link becomes a Blink on X once the domain is registered with the Blinks registry (https://dial.to/register).
- **Solana Actions / Blinks:** [`/api/actions/swap`](app/api/actions/swap/route.ts) (buy a token after a safety check) and [`/api/actions/dca`](app/api/actions/dca/route.ts) (this week's piggy bank deposit) follow the Actions spec, with [`/actions.json`](app/actions.json/route.ts). The safety check runs again when the transaction is built, so an old Blink can never buy a token that has since turned dangerous. Blinks are shared from the app and sent as Telegram buttons (via dial.to).
- **KarmaSplit payments:** each share is a [Solana Pay](https://docs.solanapay.com) transfer request (`solana:<payee>?amount=…&spl-token=<USDC>&reference=…`) shown as a QR, plus a Solana Action ([`/api/actions/split`](app/api/actions/split/route.ts)) that builds a USDC `TransferChecked` (creating the payee's USDC account if needed) with the reference key attached. The bill page finds payments with `getSignaturesForAddress(reference)` (every page, oldest first) and checks the payee's USDC balance change in the transaction. Because references are public, a transaction that carries another share's reference pays nothing, and one transaction can pay only one share app-wide. See [`lib/split.ts`](lib/split.ts) and [`lib/split-core.ts`](lib/split-core.ts).
- **Swaps:** transactions are built by Jupiter's Swap API (`api.jup.ag/swap/v1`) and returned unsigned to the user's wallet.
- **Proof-of-Call receipts:** each hourly batch of calls is committed on Solana (devnet by default, mainnet with `RECEIPT_CLUSTER=mainnet`) with the SPL Memo program (`SolBuddy calls <hour> n=<count> sha256=<hash>`), signed by SolBuddy's receipt wallet. Because the memo is on-chain before the 24h outcome exists, the track record can't be edited after the fact. See [`lib/receipt.ts`](lib/receipt.ts) and [`lib/calls-core.ts`](lib/calls-core.ts).
- **Onchain reads:** wallet SOL and SPL / Token-2022 balances are read directly from a Solana RPC (`getBalance`, `getParsedTokenAccountsByOwner`) for the weekly digest.

## Project structure

```
app/
  page.tsx              Token safety check + swap + Blink link
  wallet/page.tsx       Weekly wallet digest
  piggy/page.tsx        DCA piggy bank
  replay/page.tsx       Rug Replay
  calls/page.tsx        Proof-of-Call track record (scoreboard, receipts, calibration, launch score)
  report/[day]          Daily rug report + share card
  play/                 Beat the Bot rounds, leaderboard, share pages
  split/                KarmaSplit: bill form + shared bill page with Solana Pay QRs
  c/[batch]/[mint]      Share page for one call + OG image
  t/[mint]              "Ask SolBuddy" share page + OG image (Blink via actions.json)
  w/[wallet]            Weekly Wrapped share page
  api/card              Wrapped card image
  api/replay            JSON replay
  api/safety            JSON safety report
  api/digest            JSON wallet digest
  api/actions/swap      Solana Action: safe buy
  api/actions/dca       Solana Action: weekly piggy bank deposit
  api/actions/split     Solana Action: pay your KarmaSplit share in USDC
  api/split             KarmaSplit preview (weekly %), create, payment status
  api/telegram          Telegram bot webhook
  api/cron/weekly       Monday digest sender
  api/calls             Batches, verify text, hourly tick and kick
  api/play              Round entries (wallet-signed picks)
  actions.json          Actions rules for Blink clients
lib/                    coingecko, scoring, safety, digest, split, solana, jupiter, telegram, store
tests/                  unit tests (scoring, Proof-of-Call, Beat the Bot, reports, KarmaSplit)
```

## Limitations

- The 7-day change assumes you held the same amounts all week. It is not a full trade-by-trade PnL.
- Rug Replay has no history for liquidity, holders or authorities. Liquidity and holder checks are left out; mint/freeze authority and developer share use today's values (an authority can be revoked but never re-added on Solana, so "enabled today" was enabled all along). The warning lead time only counts the red stretch that ran unbroken into the crash.
- The wallet grade only trusts tokens it could check. Holdings it could not check count as unknown risk, and the grade can't be an A unless at least 90% of the value was checked.
- The safety score is a set of simple, transparent rules on CoinGecko data. It is not financial advice and can't catch every scam.

## License

MIT
