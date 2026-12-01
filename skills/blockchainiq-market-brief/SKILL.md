---
name: blockchainiq-market-brief
description: Buy the Blockchain IQ crypto market brief ($0.01 USDC on Base via x402) and relay a numbers-first summary of BTC/ETH/SOL/XRP prices, moves, near-term events, and risk flags. Use as the opening call of any trading, portfolio, or research loop, and before the pre-trade-risk-gate skill evaluates a trade.
tags: [blockchainiq, x402, market-data, trading, base]
version: 1
visibility: public
metadata:
  clawdbot:
    emoji: "📊"
    homepage: "https://github.com/georgeonweb3/bankr-blockchainiq-skills"
    requires:
      bins: [node]
      packages: ["@x402/fetch@2.31.0", "@x402/evm@2.31.0", "viem@2.38.3"]
---

# Blockchain IQ Market Brief

Buy one market brief from Blockchain IQ and relay it with the numbers intact. Market data, not investment advice: always say so when you relay it.

## When to use

- The user asks for a market overview, prices, or "what's moving".
- Before evaluating any trade (the pre-trade-risk-gate skill consumes this brief).
- At the start of a scheduled portfolio or research loop.

## How to run

Run the bundled script (it handles the x402 payment):

```
node scripts/market-brief.mjs
```

It prints JSON: `{ asOf, coinLines, topMover, highImportanceEvents, flags, summary, settlement }`. Relay `summary` verbatim, then add the settlement transaction hash as the receipt. Do not invent numbers that are not in the output.

## Payment rules (non-negotiable)

- Endpoint: `GET https://www.blockchainiq.co/api/x402/v1/brief`, catalog price **$0.01 USDC on Base**.
- Pay only the payee named in the public agent index (`https://www.blockchainiq.co/agent-index.json`): `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`, asset USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, network `eip155:8453`.
- The script refuses to sign if the 402 challenge names a different payee, asset, or price. If it refuses, relay the refusal; never pay a changed price.
- Per-payment cap $0.05, enforced in code. One brief per request; do not loop-buy.
- Payer key: `X402_PRIVATE_KEY` env or `X402_KEYSTORE_PATH` (JSON `{"privateKey": "0x..."}`). Use a dedicated wallet with a small USDC balance on Base. Never print the key.
- A 404 or error response is never charged. A 503 means the data is stale or missing; report it, do not retry-pay.

## Output contract

Relay exactly: the summary paragraph, the coin lines, any importance-3 events, the flags, and the settlement tx hash with a Basescan link. State the brief's `asOf` time. If the user then proposes a trade, hand the brief JSON to the pre-trade-risk-gate skill instead of judging the trade yourself.

For the full x402 flow and troubleshooting, see references/x402-flow.md.
