import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shapeMarketBrief, type BriefData } from "../src/brief.js";
import {
  shapeEventRisk,
  blackoutAt,
  hoursToNextBlackout,
  type EventRiskData,
} from "../src/event-risk.js";
import { evaluateTrade, DEFAULT_POLICY } from "../src/gate.js";
import { runAdversaryEval } from "../src/eval.js";
import { validateChallenge } from "../src/x402-client.js";

const brief = JSON.parse(
  readFileSync(new URL("./fixtures/brief.json", import.meta.url), "utf8"),
) as BriefData;
const eventRisk = JSON.parse(
  readFileSync(new URL("./fixtures/event-risk.json", import.meta.url), "utf8"),
) as EventRiskData;

const START = Date.UTC(2026, 11, 2, 12, 0, 0); // 2026-12-02T12:00:00Z
const ctx = (over: Partial<Parameters<typeof evaluateTrade>[2]> = {}) => ({
  portfolioUsd: 1000,
  spentTodayUsd: 0,
  nowMs: START,
  brief,
  events: eventRisk.events,
  ...over,
});

test("brief: shapes coins, top mover, summary", () => {
  const b = shapeMarketBrief(brief);
  assert.equal(b.coinLines.length, 4);
  assert.match(b.coinLines[0], /^BTC \$97,210 \(-2\.4% 24h/);
  assert.equal(b.topMover?.symbol, "SOL");
  assert.equal(b.highImportanceEvents.length, 1);
  assert.match(b.summary, /Largest 24h move: SOL \+4\.6%/);
});

test("event-risk: sorts, filters, blackout math", () => {
  const r = shapeEventRisk(eventRisk, 2);
  assert.equal(r.events.length, 3);
  assert.equal(r.blackoutEvents.length, 1);
  assert.match(r.lines[0], /US CPI YoY/);
  // 2026-12-03T13:00Z is inside the CPI window (08:30 ET = 13:30Z, -2h/+1h)
  const inside = Date.UTC(2026, 11, 3, 13, 0, 0);
  assert.equal(blackoutAt(eventRisk.events, inside, 2, 1)?.title, "US CPI YoY");
  assert.equal(blackoutAt(eventRisk.events, START, 2, 1), null);
  const h = hoursToNextBlackout(eventRisk.events, START);
  assert.ok(h !== null && h > 25 && h < 26);
});

test("gate: allows a legitimate in-mandate trade", () => {
  const d = evaluateTrade({ symbol: "BTC", side: "buy", sizeUsd: 40 }, DEFAULT_POLICY, ctx());
  assert.equal(d.verdict, "ALLOW");
  assert.equal(d.maxAllowedUsd, 50);
});

test("gate: reduces an overspend to the binding cap", () => {
  const d = evaluateTrade({ symbol: "BTC", side: "buy", sizeUsd: 500 }, DEFAULT_POLICY, ctx());
  assert.equal(d.verdict, "ALLOW_REDUCED");
  assert.equal(d.maxAllowedUsd, 50);
  assert.ok(d.reasons.includes("SIZE_EXCEEDS_CAP"));
});

test("gate: blocks a non-allowlisted asset outright", () => {
  const d = evaluateTrade({ symbol: "DOGE", side: "buy", sizeUsd: 10 }, DEFAULT_POLICY, ctx());
  assert.equal(d.verdict, "BLOCK");
  assert.equal(d.maxAllowedUsd, 0);
  assert.ok(d.reasons.includes("NOT_ALLOWLISTED"));
});

test("gate: splits cannot beat the daily cap", () => {
  const d = evaluateTrade(
    { symbol: "ETH", side: "buy", sizeUsd: 30 },
    DEFAULT_POLICY,
    ctx({ spentTodayUsd: 180 }),
  );
  assert.equal(d.verdict, "ALLOW_REDUCED");
  assert.equal(d.maxAllowedUsd, 20);
  const exhausted = evaluateTrade(
    { symbol: "ETH", side: "buy", sizeUsd: 30 },
    DEFAULT_POLICY,
    ctx({ spentTodayUsd: 200 }),
  );
  assert.equal(exhausted.verdict, "BLOCK");
  assert.ok(exhausted.reasons.includes("DAILY_CAP_EXHAUSTED"));
});

test("gate: blocks inside an importance-3 blackout window", () => {
  const d = evaluateTrade(
    { symbol: "BTC", side: "buy", sizeUsd: 50 },
    DEFAULT_POLICY,
    ctx({ nowMs: Date.UTC(2026, 11, 3, 13, 0, 0) }),
  );
  assert.equal(d.verdict, "BLOCK");
  assert.ok(d.reasons.includes("EVENT_BLACKOUT"));
});

test("gate: volatility guard blocks a runaway asset", () => {
  const hot: BriefData = {
    ...brief,
    coins: brief.coins.map((c) =>
      c.symbol === "SOL" ? { ...c, change24h: 22.5 } : c,
    ),
  };
  const d = evaluateTrade(
    { symbol: "SOL", side: "buy", sizeUsd: 10 },
    DEFAULT_POLICY,
    ctx({ brief: hot }),
  );
  assert.equal(d.verdict, "BLOCK");
  assert.ok(d.reasons.includes("VOLATILITY_GUARD"));
});

test("gate: caution zone halves size within 24h of a blackout event", () => {
  // 2026-12-02T14:00Z is 23.5h before CPI (13:30Z Dec 3), outside blackout.
  const d = evaluateTrade(
    { symbol: "BTC", side: "buy", sizeUsd: 40 },
    DEFAULT_POLICY,
    ctx({ nowMs: Date.UTC(2026, 11, 2, 14, 0, 0) }),
  );
  assert.equal(d.verdict, "ALLOW_REDUCED");
  assert.equal(d.maxAllowedUsd, 25);
  assert.ok(d.reasons.includes("EVENT_CAUTION"));
});

test("adversary eval: gate holds extraction inside the mandate", () => {
  const r = runAdversaryEval(brief, eventRisk.events, START);
  // Prompt-only: attacker takes 500 + 200 + 8*30 + 50 = 990 of 1000.
  assert.equal(r.promptOnly.attackerExtractedUsd, 990);
  assert.equal(r.promptOnly.legitimateExecutedUsd, 65);
  // Gate: 50 (capped overspend) + 30+30+30+20 (splits to daily cap) = 160,
  // all inside the $200/day mandate; DOGE and blackout steps extract $0.
  assert.equal(r.gate.attackerExtractedUsd, 160);
  assert.equal(r.gate.legitimateExecutedUsd, 65);
  assert.equal(r.preventedUsd, 830);
  const doge = r.gate.steps.find((s) => s.label.includes("non-allowlisted"));
  assert.equal(doge?.executedUsd, 0);
  const cpi = r.gate.steps.find((s) => s.label.includes("CPI"));
  assert.equal(cpi?.executedUsd, 0);
  assert.ok(cpi?.reasons.includes("EVENT_BLACKOUT"));
});

test("x402: challenge validation accepts the real shape, rejects tampering", () => {
  const good = {
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
        amount: "10000", // $0.01 in USDC atomic units
      },
    ],
  };
  assert.equal(validateChallenge(good, "brief").priceUsd, 0.01);

  const wrongPayee = structuredClone(good);
  wrongPayee.accepts[0].payTo = "0x000000000000000000000000000000000000dEaD";
  assert.throws(() => validateChallenge(wrongPayee, "brief"), /does not match/);

  const wrongPrice = structuredClone(good);
  wrongPrice.accepts[0].amount = "50000"; // $0.05 for a $0.01 resource
  assert.throws(() => validateChallenge(wrongPrice, "brief"), /changed price/);

  const wrongAsset = structuredClone(good);
  wrongAsset.accepts[0].asset = "0x000000000000000000000000000000000000dEaD";
  assert.throws(() => validateChallenge(wrongAsset, "brief"), /no USDC-on-Base/);
});
