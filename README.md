# vAPI x402 research agent

A small Base AI agent that buys the data it needs, one request at a time. Give it a coin, and it:

1. **Discovers** providers on [vAPI Call](https://vapinetwork.ai): it searches the registry and keeps only live x402 partner APIs that vAPI reports as healthy.
2. **Plans** the run: it reads each provider's request contract and price, adds up the cost, and stops before paying if the total is over your budget.
3. **Pays** each call in USDC on Base over x402, signed by your local wallet, inside that wallet's spend caps.
4. **Reports** a briefing with market data and recent news, and lists each payment with its BaseScan transaction.

The default plan uses two paid partner APIs:

| Step | Provider (vAPI ref) | Price per call |
| --- | --- | --- |
| Market data | CoinGecko (`coingecko-x402`) | $0.005 |
| News | Exa (`exa`) | $0.007 |

One run costs about **$0.012**. The agent does not use mocked responses. Every result comes from a live paid call.

**Demo video** (unedited, end to end): [watch on Google Drive](https://drive.google.com/file/d/1DjaPgNbHYWd6om8IlL0Nq7mMmgkg-f5O/view?usp=sharing)

**Base mainnet payment** from that run: [0x84310d71…3649e5](https://basescan.org/tx/0x84310d71c8337d9d1195968f118c2b89d67e5c7237e4715d0e2f679c5d3649e5) (0.005 USDC to CoinGecko over x402)

## Why it is useful for agents

An autonomous agent has no API keys and no accounts. It has a wallet. This agent shows the pattern end to end:

- It discovers a provider at runtime instead of hard-coding one.
- It prices the work before it starts.
- It pays only what the plan allows, and the wallet's own caps apply as well.
- It keeps a receipt for every payment that anyone can check on chain.

Each run also writes a JSON record to `runs/` that another agent can read.

## Requirements

- Node.js **22.18 or newer**. The agent runs TypeScript directly with Node's built-in type stripping, so no build step is needed.
- About **$0.10 of USDC on Base** in the agent wallet. That covers several runs.
- No API keys. Payments are signed locally by the vAPI wallet. The private key never leaves your machine and is never in this repository.

## Run it (under 10 minutes)

```bash
git clone https://github.com/marshine520/vapi-x402-research-agent.git
cd vapi-x402-research-agent
npm install

# 1. Create the local agent wallet (once). Prompt-free variant shown.
npx vapi-network setup --yes --no-link
npx vapi-network status          # prints the wallet address

# 2. Send a little USDC on Base to that address (for example 0.10 USDC).
#    `npx vapi-network fund` opens a funding page for it.

# 3. Free dry run: discovery, contracts and the cost plan, no payment.
npm run plan -- aerodrome-finance

# 4. Live run: pays about $0.012 over x402 and prints the briefing.
npm start -- aerodrome-finance
```

The argument is a CoinGecko coin id, such as `ethereum`, `aerodrome-finance` or `usd-coin`.

Options:

| Flag or variable | Default | Meaning |
| --- | --- | --- |
| `--budget <usd>` / `AGENT_BUDGET_USD` | `0.05` | Hard limit for one run |
| `--news <n>` | `5` | Number of articles in the briefing |
| `--dry-run` | off | Plan only, never pay |
| `VAPI_ACCOUNT` | default account | Which local vAPI account pays |

See [.env.example](./.env.example).

## A real run

`npm start -- aerodrome-finance` on 31 December 2026, the run shown in the demo video. Progress goes to stderr:

```text
agent wallet main 0x5FA621E48D85B5D61eeFFbd7638151F2d33AB2B3 | budget $0.05 | live
plan  market data  -> coingecko-x402 (CoinGecko) at $0.005
plan  news         -> exa (Exa) at $0.007
plan  total $0.012 of $0.05
pay   market data  coingecko-x402 ...
paid  market data  $0.005  https://basescan.org/tx/0x84310d71c8337d9d1195968f118c2b89d67e5c7237e4715d0e2f679c5d3649e5
pay   news         exa ...
paid  news         $0.007  https://basescan.org/tx/0xf26bc0f8de2bc7cbbe096136b8c0a6fcc09b087ea8becae22f00c949c17dccca
```

The briefing goes to stdout (news list shortened):

| Price | 24h change | Market cap | 24h volume | Source updated |
| --- | --- | --- | --- | --- |
| $0.403493 | +1.50% | $71.49M | $7.29M | 2026-12-31T17:35:32.000Z |

- 2026-12-29: $AERO LPs can pick fees or rewards (kucoin.com)
- 2026-12-25: Aerodrome Tops $1.4B Trading Volume in First Two Months on Arbitrum (mempoolbrief.com)

Both payments are USDC transfers on Base mainnet from the agent wallet, and anyone can check them:

| Step | Provider | Paid | Base mainnet transaction |
| --- | --- | --- | --- |
| Market data | `coingecko-x402` | 0.005 USDC | [0x84310d71…3649e5](https://basescan.org/tx/0x84310d71c8337d9d1195968f118c2b89d67e5c7237e4715d0e2f679c5d3649e5) |
| News | `exa` | 0.007 USDC | [0xf26bc0f8…7dccca](https://basescan.org/tx/0xf26bc0f8de2bc7cbbe096136b8c0a6fcc09b087ea8becae22f00c949c17dccca) |

If the agent stops with `ETIMEDOUT` while paying, your network may need a proxy for outbound HTTPS. Set `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` (for example `http://127.0.0.1:7890`) in the same shell before `npm start`.

## How it works

| File | What it does |
| --- | --- |
| `src/agent.ts` | Discover, plan, pay and report, using the [`vapi-network`](https://www.npmjs.com/package/vapi-network) SDK (`call.search`, `call.inspect`, `call.pay`) |
| `src/lib.ts` | Pure helpers: the budget, price parsing, settlement hash extraction and response normalisation |
| `test/lib.test.ts` | Unit tests for those helpers (`npm test`, no network, no wallet) |

Safety:

- The run budget is checked before the first payment, and again before every call.
- The vAPI wallet's per-call and per-day caps are applied before anything is signed. A call over a cap stops with `spend_cap_exceeded` and signs nothing.
- `maxPriceUsd` is set to the price quoted by the contract, so a provider cannot charge more than the plan.
- The coin id is validated as a slug before it reaches a URL.

## License

MIT
