# Submission checklist — Blockchain IQ Happy Holidays, Bankr slot

Contest closes 2026-12-25 23:59 Central. Target: submit well before.

- [x] 3 skills built to Bankr spec (SKILL.md frontmatter, catalog.json, references, scripts)
- [x] MIT license, public repo (after push)
- [x] README: hook + worked example + adversary numbers up front, real-vs-simulated table, live links
- [x] Tests green (11/11), adversary eval run (proof/adversary-eval.json)
- [x] Prices verified live (agent index 2026-12-01): brief $0.01, event-risk $0.05
- [x] Paid-call script balance-checked; refusal proven at 0.000018 USDC held
- [x] Writing pass (humanizer + unslop, 2026-12-01): em dashes removed from email, no slop vocabulary in README/SKILL.md/email, numbers-first prose kept
- [ ] FUND: top up payer wallet with >= $0.01 USDC on Base (cheapest: swap ~$0.05 of main-wallet ETH to USDC on Base, ~$0.01 gas; or receive 0.01 USDC). George's decision.
- [ ] Run: X402_KEYSTORE_PATH=... npm run paid-call -- --endpoint brief  (records proof/paid-call.json)
- [ ] Optionally also run --endpoint event-risk ($0.05) for a second receipt
- [ ] Paste tx hash into submission/SUBMISSION-EMAIL.md, commit, push
- [ ] George reviews and sends the email to partnerships@blockchainiq.co (repo, slot, tx hash, payout wallet 0xfFDd2f83555c64d1CaA17f5646C08b80013ED38b)
- [ ] Keep repo public >= 90 days after payment (contest rule)
- [ ] Optional: open catalog PR to BankrBot/skills for discoverability
