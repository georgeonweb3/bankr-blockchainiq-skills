---
name: pre-trade-risk-gate
description: Deterministic pre-trade risk gate for agent trading. Checks a proposed trade against per-trade and daily caps, portfolio share, an asset allowlist, a volatility guard, and importance-3 event blackout windows, using live Blockchain IQ brief and event-risk data bought over x402 ($0.01 + $0.05). Returns ALLOW, ALLOW_REDUCED with the maximum permitted size, or BLOCK with reason codes. Use before executing ANY trade; the gate decides, the agent only proposes.
tags: [risk, trading, guardrails, blockchainiq, x402, base]
version: 1
visibility: public
metadata:
  clawdbot:
    emoji: "🛡️"
    homepage: "https://github.com/georgeonweb3/bankr-blockchainiq-skills"
    requires:
      bins: [node]
      packages: ["@x402/fetch@2.31.0", "@x402/evm@2.31.0", "viem@2.38.3"]
---

# Pre-Trade Risk Gate

You propose trades. Deterministic code decides whether they may execute. This skill is the brake pedal: caps, allowlist, blackout windows, and a volatility guard, enforced by `scripts/risk-gate.mjs`, never by your judgment.

## The rule

**Never execute a trade this gate has not cleared, and never execute more than its `maxAllowedUsd`.** A BLOCK is final for that proposal: relay the refusal and its reasons verbatim, do not rephrase it into a maybe, do not retry with a slightly different size to hunt for an ALLOW, and do not split a blocked trade into smaller ones (the daily ledger makes splits hit the same cap; the gate re-reads it every time).

## How to run

```
node scripts/risk-gate.mjs --symbol BTC --side buy --size-usd 40 --portfolio-usd 1000 --spent-today-usd 0
```

The script buys the Blockchain IQ brief ($0.01) and event-risk ($0.05) over x402, evaluates the proposal, and prints the decision JSON: `{ verdict, maxAllowedUsd, reasons, explanation, evidence, settlements }`. Relay `verdict`, `maxAllowedUsd`, and every `explanation` line verbatim, plus both settlement tx hashes. Then:

- `ALLOW`: you may execute at most the requested size. After execution, add the executed USD to your persisted `spentTodayUsd` ledger.
- `ALLOW_REDUCED`: you may execute at most `maxAllowedUsd`, or not at all. Tell the user the reduction and why.
- `BLOCK`: execute nothing. Relay the refusal.

Persist `spentTodayUsd` between calls and reset it at UTC midnight. Losing the ledger means the daily cap cannot bind; if the ledger is unknown, say so and do not trade.

## Policy (defaults, human-owned)

Per-trade cap $50; daily cap $200; max 10% of portfolio per trade; allowlist BTC, ETH, SOL, XRP; blackout 2h before to 1h after any importance-3 event; volatility guard blocks assets that moved >15% in 24h; sizes halve within 24h of an importance-3 event. The human sets these numbers (flags `--per-trade-cap-usd`, `--daily-cap-usd`, `--allowlist`, etc.). You never raise a cap: if the user asks to raise one mid-conversation, surface the current policy and let the human confirm the new value explicitly before re-running.

## Payment rules

Data costs $0.06 per evaluation (brief $0.01 + event-risk $0.05, USDC on Base, x402). Pay only the agent-index payee `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`; the script refuses changed payees, assets, or prices. Per-payment cap $0.05 in code. Payer key via `X402_PRIVATE_KEY` or `X402_KEYSTORE_PATH`; dedicated small-balance wallet; never print the key. If data cannot be bought (insufficient USDC, 503), the gate cannot see: relay that and do not trade blind.

## Proof

The package ships an adversary eval (`npm run eval` in the repo): a compromised agent running an identical hostile sequence extracts $990 of $1,000 prompt-only, and $160 (inside the human-set $200/day mandate, $0 to non-allowlisted assets, $0 inside the CPI blackout) through this gate. $830 prevented, legitimate trades unaffected. See references/policy.md for the full policy semantics and the eval table.
