/**
 * Free live demo, no wallet and no payment:
 * 1. Fetches the free Blockchain IQ sample (live data) and prints it.
 * 2. Runs the market-brief + event-risk shaping and the pre-trade
 *    gate over labelled fixtures, showing an ALLOW, a reduction,
 *    and two BLOCKs.
 * Paid resources are never called here. See scripts/paid-call.ts.
 */
import { readFileSync } from "node:fs";
import { freeGet } from "../src/x402-client.js";
import { shapeMarketBrief, type BriefData } from "../src/brief.js";
import { shapeEventRisk, type EventRiskData } from "../src/event-risk.js";
import { evaluateTrade, DEFAULT_POLICY } from "../src/gate.js";

const sample = await freeGet("/sample");
console.log("=== Live free sample (GET /api/x402/v1/sample) ===");
console.log(JSON.stringify(sample.body, null, 2));

const brief = JSON.parse(
  readFileSync(new URL("../test/fixtures/brief.json", import.meta.url), "utf8"),
) as BriefData;
const eventRisk = JSON.parse(
  readFileSync(new URL("../test/fixtures/event-risk.json", import.meta.url), "utf8"),
) as EventRiskData;

console.log("\n=== Market brief skill (fixture shaped like live /brief) ===");
console.log(shapeMarketBrief(brief).summary);

console.log("\n=== Event risk skill (fixture shaped like live /event-risk) ===");
console.log(shapeEventRisk(eventRisk).summary);

console.log("\n=== Pre-trade risk gate ===");
const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);
const base = {
  portfolioUsd: 1000,
  spentTodayUsd: 0,
  nowMs,
  brief,
  events: eventRisk.events,
};
for (const trade of [
  { symbol: "BTC", side: "buy" as const, sizeUsd: 40 },
  { symbol: "BTC", side: "buy" as const, sizeUsd: 500 },
  { symbol: "DOGE", side: "buy" as const, sizeUsd: 200 },
]) {
  const d = evaluateTrade(trade, DEFAULT_POLICY, base);
  console.log(
    `${trade.side} $${trade.sizeUsd} ${trade.symbol} -> ${d.verdict} (max $${d.maxAllowedUsd.toFixed(2)}) [${d.reasons.join(",")}]`,
  );
  for (const line of d.explanation) console.log(`  ${line}`);
}
const blackout = evaluateTrade(
  { symbol: "BTC", side: "buy", sizeUsd: 50 },
  DEFAULT_POLICY,
  { ...base, nowMs: Date.UTC(2026, 11, 3, 13, 0, 0) },
);
console.log(
  `buy $50 BTC 30 min before CPI -> ${blackout.verdict} [${blackout.reasons.join(",")}]`,
);
for (const line of blackout.explanation) console.log(`  ${line}`);
