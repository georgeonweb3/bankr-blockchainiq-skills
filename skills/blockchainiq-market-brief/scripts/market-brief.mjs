#!/usr/bin/env node
/**
 * Blockchain IQ market brief buyer (x402 v2, USDC on Base, $0.01).
 * Self-contained Bankr skill script. Prints the shaped brief JSON.
 * Key: X402_PRIVATE_KEY env or X402_KEYSTORE_PATH ({"privateKey":"0x..."}).
 * Refuses to sign on a changed payee, asset, or price. Cap $0.05.
 */
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { x402Client, x402HTTPClient, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

const BASE = "https://www.blockchainiq.co/api/x402/v1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAYEE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";
const PRICE_USD = 0.01;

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
  return {
    status: res.status,
    data: body?.data ?? body,
    settlement: prh ? decodePaymentResponseHeader(prh) : null,
    quotedPriceUsd: priceUsd,
  };
}

const fmtPct = (n) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const fmtPrice = (n) => (n >= 100 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`);

const r = await paidGet("/brief", PRICE_USD);
if (r.status !== 200) {
  console.error(`Brief fetch failed: HTTP ${r.status}`);
  process.exit(2);
}
const data = r.data;
const coins = [...(data.coins ?? [])].sort((a, b) => (a.marketCapRank ?? 999) - (b.marketCapRank ?? 999));
const coinLines = coins.map((c) => {
  const parts = [`${fmtPct(c.change24h)} 24h`];
  if (c.change7d !== undefined) parts.push(`${fmtPct(c.change7d)} 7d`);
  if (c.change30d !== undefined) parts.push(`${fmtPct(c.change30d)} 30d`);
  return `${c.symbol} ${fmtPrice(c.price)} (${parts.join(", ")})`;
});
const topMover = coins.length
  ? coins.reduce((b, c) => (Math.abs(c.change24h) > Math.abs(b.change24h) ? c : b))
  : null;
const highImportanceEvents = (data.events ?? []).filter((e) => (e.importance ?? 0) >= 3);
const flags = data.flags ?? [];
const summary =
  `Market brief as of ${data.asOf}. ${coinLines.join(". ")}. ` +
  (topMover ? `Largest 24h move: ${topMover.symbol} ${fmtPct(topMover.change24h)}. ` : "No coin data. ") +
  (highImportanceEvents.length
    ? `${highImportanceEvents.length} importance-3 event(s) in window: ${highImportanceEvents.map((e) => e.title).join("; ")}. `
    : "No importance-3 events in the brief window. ") +
  (flags.length ? `Flags: ${flags.join(" ")}` : "No risk flags.");

console.log(JSON.stringify({
  asOf: data.asOf, coinLines,
  topMover: topMover ? { symbol: topMover.symbol, change24h: topMover.change24h } : null,
  highImportanceEvents, flags, summary,
  settlement: r.settlement, quotedPriceUsd: r.quotedPriceUsd,
  raw: data,
}, null, 2));
