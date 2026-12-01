---
name: blockchainiq-event-risk
description: Buy the Blockchain IQ event-risk calendar ($0.05 USDC on Base via x402) and relay dated, importance-ranked market events for the next N days, flagging importance-3 releases (CPI, FOMC, Treasury, regulatory, crypto milestones). Use before any trade, scheduled action, or weekly planning to know what is on the calendar.
tags: [blockchainiq, x402, calendar, risk, macro, base]
version: 1
visibility: public
metadata:
  clawdbot:
    emoji: "🗓️"
    homepage: "https://github.com/georgeonweb3/bankr-blockchainiq-skills"
    requires:
      bins: [node]
      packages: ["@x402/fetch@2.31.0", "@x402/evm@2.31.0", "viem@2.38.3"]
---

# Blockchain IQ Event Risk

Buy the scheduled-events calendar from Blockchain IQ and relay what can move the market, with dates and importance. Market data, not investment advice.

## When to use

- The user asks what is coming up, or when CPI/FOMC/auctions/unlocks land.
- Before any trade or scheduled action (the pre-trade-risk-gate skill consumes these events to enforce blackout windows).
- Weekly planning: "what matters this week?"

## How to run

```
node scripts/event-risk.mjs --days 7
```

Optional: `--min-importance 2` (default 2; use 3 to show only blackout-grade events). It prints JSON: `{ from, days, events, blackoutEvents, lines, summary, settlement }`. Relay `summary` and the blackout `lines` verbatim, with the settlement tx hash as the receipt.

## Payment rules (non-negotiable)

- Endpoint: `GET https://www.blockchainiq.co/api/x402/v1/event-risk?days=N`, catalog price **$0.05 USDC on Base**. The cheaper `/calendar` resource ($0.03) exists; this skill uses `/event-risk` because it carries importance scores and the high-importance cut.
- Pay only the agent-index payee `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`, USDC on Base (`eip155:8453`). The script refuses a changed payee, asset, or price; relay refusals, never pay around them.
- Per-payment cap $0.05 in code. One call per request.
- Payer key: `X402_PRIVATE_KEY` env or `X402_KEYSTORE_PATH`. Dedicated small-balance wallet on Base. Never print the key.
- Times in the payload are US Eastern. Say "ET" when relaying; never silently convert.

## Output contract

Relay: the summary, each importance-3 event with date/time ET and source, the count of lower-importance events, and the settlement tx hash. If the user proposes trading inside an importance-3 window, hand the events JSON to the pre-trade-risk-gate skill; the gate owns the refusal, not you.

For the full x402 flow, see references/x402-flow.md.
