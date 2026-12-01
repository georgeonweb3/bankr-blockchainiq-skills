#!/usr/bin/env node
/**
 * Blockchain IQ event-risk buyer (x402 v2, USDC on Base, $0.05).
 * Usage: node scripts/event-risk.mjs --days 7 [--min-importance 2]
 * Self-contained Bankr skill script. Refuses changed payee/price.
 */
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { x402Client, x402HTTPClient, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

const BASE = "https://www.blockchainiq.co/api/x402/v1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAYEE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";
const PRICE_USD = 0.05;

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
  console.error("Set X402_PRIVATE_KEY or X402_KEYSTORE_PATH.");
  process.exit(1);
}
async function paidGet(path, expectedUsd) {
  const account = privateKeyToAccount(loadKey());
  const client = x402Client.fromConfig({
    schemes: [{ network: "eip155:*", client: new ExactEvmScheme(account) }],
    spendControls: { maxAmountPerPayment: 0.05 },
  });
  const http = new x402HTTPClient(client);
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

const days = arg("days", "7");
const minImportance = Number(arg("min-importance", "2"));
const r = await paidGet(`/event-risk?days=${days}`, PRICE_USD);
if (r.status !== 200) {
  console.error(`Event-risk fetch failed: HTTP ${r.status}`);
  process.exit(2);
}
const data = r.data;
const epoch = (e) => {
  const [y, m, d] = e.date.split("-").map(Number);
  const [hh, mm] = (e.time ?? "00:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh + 5, mm); // ET as EST: conservative blackout
};
const events = [...(data.events ?? [])].filter((e) => e.importance >= minImportance).sort((a, b) => epoch(a) - epoch(b));
const blackoutEvents = events.filter((e) => e.importance >= 3);
const lines = blackoutEvents.map((e) => `${e.date} ${e.time ?? "all day"} ET — ${e.title} (importance 3${e.category ? `, ${e.category}` : ""})`);
const summary = blackoutEvents.length === 0
  ? `No importance-3 events in the next ${data.days} day(s) from ${data.from}. ${events.length} lower-importance event(s) on the calendar.`
  : `${blackoutEvents.length} importance-3 event(s) in the next ${data.days} day(s): ${lines.join("; ")}.`;

console.log(JSON.stringify({
  from: data.from, days: data.days, events, blackoutEvents, lines, summary,
  settlement: r.settlement, quotedPriceUsd: r.quotedPriceUsd,
}, null, 2));
