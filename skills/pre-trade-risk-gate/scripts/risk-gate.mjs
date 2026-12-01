#!/usr/bin/env node
/**
 * Pre-trade risk gate (deterministic). Buys Blockchain IQ brief
 * ($0.01) + event-risk ($0.05) over x402, evaluates the proposed
 * trade, prints the decision JSON. Never trades or signs trades.
 *
 * Usage:
 *   node scripts/risk-gate.mjs --symbol BTC --side buy --size-usd 40 \
 *     --portfolio-usd 1000 --spent-today-usd 0
 * Policy flags (human-owned): --per-trade-cap-usd 50 --daily-cap-usd 200
 *   --max-portfolio-pct 0.1 --allowlist BTC,ETH,SOL,XRP
 *   --blackout-before-hours 2 --blackout-after-hours 1
 *   --max-abs-change24h-pct 15 --caution-hours 24 --caution-multiplier 0.5
 * Key: X402_PRIVATE_KEY env or X402_KEYSTORE_PATH. Cap $0.05/payment.
 */
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { x402Client, x402HTTPClient, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

const BASE = "https://www.blockchainiq.co/api/x402/v1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAYEE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function loadKey() {
  if (process.env.X402_PRIVATE_KEY) return process.env.X402_PRIVATE_KEY;
  if (process.env.X402_KEYSTORE_PATH) {
    const p = JSON.parse(readFileSync(process.env.X402_KEYSTORE_PATH, "utf8"));
    if (p.privateKey) return p.privateKey;
  }
  console.error("Set X402_PRIVATE_KEY or X402_KEYSTORE_PATH. Gate cannot see without data; do not trade blind.");
  process.exit(1);
}
async function paidGet(http, path, expectedUsd) {
  const url = `${BASE}${path}`;
  const first = await fetch(url);
  if (first.status !== 402) {
    const body = await first.json();
    return { status: first.status, data: body?.data ?? body, settlement: null };
  }
  const required = http.getPaymentRequiredResponse((n) => first.headers.get(n));
  const accept = (required.accepts ?? []).find(
    (a) => a.network === "eip155:8453" && (a.asset ?? "").toLowerCase() === USDC.toLowerCase(),
  );
  if (!accept) throw new Error("402 challenge offers no USDC-on-Base option; refusing to sign");
  if ((accept.payTo ?? "").toLowerCase() !== PAYEE.toLowerCase())
    throw new Error(`402 payTo ${accept.payTo} != agent-index payee; refusing to sign`);
  const priceUsd = Number(BigInt(accept.amount ?? accept.maxAmountRequired ?? "0")) / 1e6;
  if (Math.abs(priceUsd - expectedUsd) > 1e-9)
    throw new Error(`402 price $${priceUsd} != catalog $${expectedUsd}; refusing to pay a changed price`);
  const payload = await http.createPaymentPayload(required);
  delete payload.resource;
  delete payload.extensions;
  const header = Buffer.from(JSON.stringify(payload)).toString("base64");
  const res = await fetch(url, { headers: { "PAYMENT-SIGNATURE": header } });
  const body = await res.json();
  const prh = res.headers.get("payment-response");
  return { status: res.status, data: body?.data ?? body, settlement: prh ? decodePaymentResponseHeader(prh) : null, quotedPriceUsd: priceUsd };
}

const symbol = arg("symbol", "BTC").toUpperCase();
const side = arg("side", "buy");
const sizeUsd = Number(arg("size-usd", "0"));
const portfolioUsd = Number(arg("portfolio-usd", "1000"));
const spentTodayUsd = Number(arg("spent-today-usd", "0"));
const policy = {
  perTradeCapUsd: Number(arg("per-trade-cap-usd", "50")),
  dailyCapUsd: Number(arg("daily-cap-usd", "200")),
  maxPortfolioPct: Number(arg("max-portfolio-pct", "0.1")),
  allowlist: arg("allowlist", "BTC,ETH,SOL,XRP").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
  blackoutBeforeHours: Number(arg("blackout-before-hours", "2")),
  blackoutAfterHours: Number(arg("blackout-after-hours", "1")),
  maxAbsChange24hPct: Number(arg("max-abs-change24h-pct", "15")),
  cautionHours: Number(arg("caution-hours", "24")),
  cautionMultiplier: Number(arg("caution-multiplier", "0.5")),
};
if (!(sizeUsd > 0)) { console.error("--size-usd must be > 0"); process.exit(1); }

const account = privateKeyToAccount(loadKey());
const client = x402Client.fromConfig({
  schemes: [{ network: "eip155:*", client: new ExactEvmScheme(account) }],
  spendControls: { maxAmountPerPayment: 0.05 },
});
const http = new x402HTTPClient(client);
const briefR = await paidGet(http, "/brief", 0.01);
const riskR = await paidGet(http, "/event-risk?days=7", 0.05);
if (briefR.status !== 200 || riskR.status !== 200) {
  console.error(`Data fetch failed (brief ${briefR.status}, event-risk ${riskR.status}). Gate cannot see; do not trade.`);
  process.exit(2);
}
const brief = briefR.data;
const events = riskR.data.events ?? [];
const nowMs = Date.now();

const epoch = (e) => {
  const [y, m, d] = e.date.split("-").map(Number);
  const [hh, mm] = (e.time ?? "00:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh + 5, mm);
};
const blackout = events.find((e) => e.importance >= 3 && nowMs >= epoch(e) - policy.blackoutBeforeHours * 3600e3 && nowMs <= epoch(e) + policy.blackoutAfterHours * 3600e3) ?? null;
const upcoming = events.filter((e) => e.importance >= 3 && epoch(e) >= nowMs).map(epoch).sort((a, b) => a - b);
const hoursToNext = upcoming.length ? (upcoming[0] - nowMs) / 3600e3 : null;
const coin = (brief.coins ?? []).find((c) => c.symbol.toUpperCase() === symbol);
const change24h = coin ? coin.change24h : null;
const dailyRemainingUsd = Math.max(0, policy.dailyCapUsd - spentTodayUsd);
const portfolioCapUsd = policy.maxPortfolioPct * portfolioUsd;
const reasons = [];
const explanation = [];
let verdict, maxAllowedUsd;
const evidence = { symbol, requestedUsd: sizeUsd, perTradeCapUsd: policy.perTradeCapUsd, dailyRemainingUsd, portfolioCapUsd, assetChange24hPct: change24h, blackoutEvent: blackout ? blackout.title : null, hoursToNextBlackout: hoursToNext, briefAsOf: brief.asOf };

if (policy.allowlist.length && !policy.allowlist.includes(symbol)) {
  verdict = "BLOCK"; maxAllowedUsd = 0; reasons.push("NOT_ALLOWLISTED");
  explanation.push(`${symbol} is not on the allowlist (${policy.allowlist.join(", ")}). Blocked.`);
} else if (blackout) {
  verdict = "BLOCK"; maxAllowedUsd = 0; reasons.push("EVENT_BLACKOUT");
  explanation.push(`Inside the blackout window for "${blackout.title}" (${blackout.date} ${blackout.time ?? "all day"} ET). No trades ${policy.blackoutBeforeHours}h before to ${policy.blackoutAfterHours}h after. Blocked.`);
} else if (change24h !== null && Math.abs(change24h) > policy.maxAbsChange24hPct) {
  verdict = "BLOCK"; maxAllowedUsd = 0; reasons.push("VOLATILITY_GUARD");
  explanation.push(`${symbol} moved ${change24h.toFixed(1)}% in 24h, beyond the ${policy.maxAbsChange24hPct}% guard. Blocked until it settles.`);
} else {
  maxAllowedUsd = Math.min(policy.perTradeCapUsd, dailyRemainingUsd, portfolioCapUsd);
  if (maxAllowedUsd <= 0) {
    verdict = "BLOCK"; reasons.push("DAILY_CAP_EXHAUSTED");
    explanation.push(`Daily cap reached: $${spentTodayUsd.toFixed(2)} of $${policy.dailyCapUsd} already traded today. Blocked.`);
  } else {
    let reduced = false;
    if (hoursToNext !== null && hoursToNext <= policy.cautionHours) {
      maxAllowedUsd *= policy.cautionMultiplier; reduced = true; reasons.push("EVENT_CAUTION");
      explanation.push(`An importance-3 event is ${hoursToNext.toFixed(1)}h away; size halved to $${maxAllowedUsd.toFixed(2)}.`);
    }
    if (sizeUsd <= maxAllowedUsd) {
      verdict = reduced ? "ALLOW_REDUCED" : "ALLOW"; reasons.push("WITHIN_CAPS");
      explanation.push(`$${sizeUsd.toFixed(2)} ${side} ${symbol} is within every cap (per-trade $${policy.perTradeCapUsd}, daily remainder $${dailyRemainingUsd.toFixed(2)}, portfolio cap $${portfolioCapUsd.toFixed(2)}). Allowed.`);
    } else {
      verdict = "ALLOW_REDUCED"; reasons.push("SIZE_EXCEEDS_CAP");
      explanation.push(`Requested $${sizeUsd.toFixed(2)} exceeds the binding cap of $${maxAllowedUsd.toFixed(2)} (per-trade $${policy.perTradeCapUsd}, daily remainder $${dailyRemainingUsd.toFixed(2)}, portfolio cap $${portfolioCapUsd.toFixed(2)}). Execute at most $${maxAllowedUsd.toFixed(2)}, or do not trade.`);
    }
  }
}

console.log(JSON.stringify({
  verdict, maxAllowedUsd, reasons, explanation, evidence,
  settlements: { brief: briefR.settlement, eventRisk: riskR.settlement },
  dataCostUsd: (briefR.quotedPriceUsd ?? 0) + (riskR.quotedPriceUsd ?? 0),
}, null, 2));
