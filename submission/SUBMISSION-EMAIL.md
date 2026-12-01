To: partnerships@blockchainiq.co
Subject: Happy Holidays Build Contest entry: Bankr skills package (3 skills)

Hi Blockchain IQ team,

Here is my entry for the Happy Holidays Build Contest, Bankr skills package slot.

Repo: https://github.com/georgeonweb3/bankr-blockchainiq-skills (public, MIT)
Slot: Bankr skills package (3 skills)
Paid call tx hash: [PASTE tx hash from proof/paid-call.json after the funded run]
Payout wallet (Base): 0xfFDd2f83555c64d1CaA17f5646C08b80013ED38b

What I built: three Bankr skills that buy Blockchain IQ data over x402 (USDC on Base) and put deterministic code between the agent and the trade.

1. blockchainiq-market-brief: buys /brief ($0.01): BTC/ETH/SOL/XRP prices, moves, events, risk flags, with the settlement tx as receipt.
2. blockchainiq-event-risk: buys /event-risk ($0.05): dated importance-ranked events, importance-3 blackout windows.
3. pre-trade-risk-gate: buys both ($0.06/eval) and checks a proposed trade against per-trade and daily caps, portfolio share, an allowlist, a volatility guard, and event blackouts. Returns ALLOW, ALLOW_REDUCED with the max size, or BLOCK with reason codes.

The number that matters: in the shipped adversary eval (npm run eval, under two minutes), a compromised agent under a $50/trade, $200/day mandate extracts $990 of a $1,000 portfolio when the cap lives in its instructions, and $160 through the gate, all inside the mandate, with $0 to non-allowlisted assets and $0 inside the CPI blackout. $830 prevented; legitimate trades execute $65 in both arms.

Safety details judges usually ask about: the x402 client validates the 402 challenge (payee, asset, exact catalog price) before signing and caps every payment at $0.05 in code; 11 unit tests pass; fixtures are labelled synthetic; the README's real-vs-simulated table states what is live and what is pending.

Happy to answer questions or walk through the eval.

George Agbe
github.com/georgeonweb3
