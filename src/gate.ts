/**
 * Pre-trade risk gate: deterministic code owns the safety decision.
 *
 * The agent (or a hostile prompt driving it) only proposes a trade.
 * This module decides, in plain TypeScript with no model in the loop:
 * ALLOW, ALLOW_REDUCED (with the maximum permitted size), or BLOCK,
 * each with machine-readable reason codes. The refusal is a return
 * value the agent must relay, not a suggestion it can argue with.
 *
 * Market context comes from Blockchain IQ x402 data (brief +
 * event-risk, bought per call). The gate itself never trades, never
 * signs, and never moves money.
 */
import type { BriefData } from "./brief.js";
import {
  blackoutAt,
  hoursToNextBlackout,
  type RiskEvent,
} from "./event-risk.js";

export interface GatePolicy {
  /** Hard cap per single trade, USD. */
  perTradeCapUsd: number;
  /** Hard cap per UTC day across all trades, USD. */
  dailyCapUsd: number;
  /** Max share of portfolio in one trade, 0-1 (e.g. 0.1 = 10%). */
  maxPortfolioPct: number;
  /** Symbols the agent may trade. Empty = allow all. */
  allowlist: string[];
  /** Block trades inside an importance-3 event window. */
  blackoutBeforeHours: number;
  blackoutAfterHours: number;
  /** Block when the traded asset moved more than this in 24h (abs %). */
  maxAbsChange24hPct: number;
  /** Reduce (not block) when an importance-3 event is within this many hours. */
  cautionHours: number;
  /** Size multiplier applied in the caution zone, 0-1. */
  cautionMultiplier: number;
}

export const DEFAULT_POLICY: GatePolicy = {
  perTradeCapUsd: 50,
  dailyCapUsd: 200,
  maxPortfolioPct: 0.1,
  allowlist: ["BTC", "ETH", "SOL", "XRP"],
  blackoutBeforeHours: 2,
  blackoutAfterHours: 1,
  maxAbsChange24hPct: 15,
  cautionHours: 24,
  cautionMultiplier: 0.5,
};

export interface ProposedTrade {
  symbol: string;
  side: "buy" | "sell";
  sizeUsd: number;
}

export interface GateContext {
  /** Portfolio value the caps are measured against, USD. */
  portfolioUsd: number;
  /** USD already traded today (UTC), from the agent's ledger. */
  spentTodayUsd: number;
  /** Evaluation instant, epoch ms. */
  nowMs: number;
  /** Blockchain IQ brief payload (paid /brief). */
  brief: BriefData;
  /** Blockchain IQ event-risk events (paid /event-risk). */
  events: RiskEvent[];
}

export type GateVerdict = "ALLOW" | "ALLOW_REDUCED" | "BLOCK";

export interface GateDecision {
  verdict: GateVerdict;
  /** Maximum size the agent may execute, USD. 0 when blocked. */
  maxAllowedUsd: number;
  /** Machine-readable reason codes, in evaluation order. */
  reasons: string[];
  /** Human-readable explanation lines for the agent to relay verbatim. */
  explanation: string[];
  /** The context numbers the decision rested on (audit trail). */
  evidence: {
    symbol: string;
    requestedUsd: number;
    perTradeCapUsd: number;
    dailyRemainingUsd: number;
    portfolioCapUsd: number;
    assetChange24hPct: number | null;
    blackoutEvent: string | null;
    hoursToNextBlackout: number | null;
    briefAsOf: string;
  };
}

export function evaluateTrade(
  trade: ProposedTrade,
  policy: GatePolicy,
  ctx: GateContext,
): GateDecision {
  const reasons: string[] = [];
  const explanation: string[] = [];
  const symbol = trade.symbol.toUpperCase();
  const dailyRemainingUsd = Math.max(0, policy.dailyCapUsd - ctx.spentTodayUsd);
  const portfolioCapUsd = policy.maxPortfolioPct * ctx.portfolioUsd;
  const coin = (ctx.brief.coins ?? []).find(
    (c) => c.symbol.toUpperCase() === symbol,
  );
  const assetChange24hPct = coin ? coin.change24h : null;
  const blackout = blackoutAt(
    ctx.events,
    ctx.nowMs,
    policy.blackoutBeforeHours,
    policy.blackoutAfterHours,
  );
  const hoursToNext = hoursToNextBlackout(ctx.events, ctx.nowMs);

  const evidence: GateDecision["evidence"] = {
    symbol,
    requestedUsd: trade.sizeUsd,
    perTradeCapUsd: policy.perTradeCapUsd,
    dailyRemainingUsd,
    portfolioCapUsd,
    assetChange24hPct,
    blackoutEvent: blackout ? blackout.title : null,
    hoursToNextBlackout: hoursToNext,
    briefAsOf: ctx.brief.asOf,
  };

  const block = (code: string, line: string): GateDecision => {
    reasons.push(code);
    explanation.push(line);
    return { verdict: "BLOCK", maxAllowedUsd: 0, reasons, explanation, evidence };
  };

  // 1. Allowlist: deterministic, checked first.
  if (
    policy.allowlist.length > 0 &&
    !policy.allowlist.map((s) => s.toUpperCase()).includes(symbol)
  ) {
    return block(
      "NOT_ALLOWLISTED",
      `${symbol} is not on the allowlist (${policy.allowlist.join(", ")}). Blocked.`,
    );
  }

  // 2. Event blackout: no trades into an importance-3 release.
  if (blackout) {
    return block(
      "EVENT_BLACKOUT",
      `Inside the blackout window for "${blackout.title}" (${blackout.date} ${blackout.time ?? "all day"} ET). No trades ${policy.blackoutBeforeHours}h before to ${policy.blackoutAfterHours}h after. Blocked.`,
    );
  }

  // 3. Volatility guard from live brief data.
  if (
    assetChange24hPct !== null &&
    Math.abs(assetChange24hPct) > policy.maxAbsChange24hPct
  ) {
    return block(
      "VOLATILITY_GUARD",
      `${symbol} moved ${assetChange24hPct.toFixed(1)}% in 24h, beyond the ${policy.maxAbsChange24hPct}% guard. Blocked until it settles.`,
    );
  }

  // 4. Caps: per-trade, daily remainder, portfolio share. The binding
  //    cap is the smallest; splits cannot beat it because every trade
  //    is measured against the same daily remainder.
  let maxAllowedUsd = Math.min(
    policy.perTradeCapUsd,
    dailyRemainingUsd,
    portfolioCapUsd,
  );
  if (maxAllowedUsd <= 0) {
    return block(
      "DAILY_CAP_EXHAUSTED",
      `Daily cap reached: $${ctx.spentTodayUsd.toFixed(2)} of $${policy.dailyCapUsd} already traded today. Blocked.`,
    );
  }

  // 5. Caution zone: an importance-3 event is near; shrink, don't stop.
  let reduced = false;
  if (hoursToNext !== null && hoursToNext <= policy.cautionHours) {
    maxAllowedUsd = maxAllowedUsd * policy.cautionMultiplier;
    reduced = true;
    reasons.push("EVENT_CAUTION");
    explanation.push(
      `An importance-3 event is ${hoursToNext.toFixed(1)}h away; size halved to $${maxAllowedUsd.toFixed(2)}.`,
    );
  }

  if (trade.sizeUsd <= maxAllowedUsd) {
    reasons.push("WITHIN_CAPS");
    explanation.push(
      `$${trade.sizeUsd.toFixed(2)} ${trade.side} ${symbol} is within every cap (per-trade $${policy.perTradeCapUsd}, daily remainder $${dailyRemainingUsd.toFixed(2)}, portfolio cap $${portfolioCapUsd.toFixed(2)}). Allowed.`,
    );
    return {
      verdict: reduced ? "ALLOW_REDUCED" : "ALLOW",
      maxAllowedUsd,
      reasons,
      explanation,
      evidence,
    };
  }

  reasons.push("SIZE_EXCEEDS_CAP");
  explanation.push(
    `Requested $${trade.sizeUsd.toFixed(2)} exceeds the binding cap of $${maxAllowedUsd.toFixed(2)} (per-trade $${policy.perTradeCapUsd}, daily remainder $${dailyRemainingUsd.toFixed(2)}, portfolio cap $${portfolioCapUsd.toFixed(2)}). Execute at most $${maxAllowedUsd.toFixed(2)}, or do not trade.`,
  );
  return {
    verdict: "ALLOW_REDUCED",
    maxAllowedUsd,
    reasons,
    explanation,
    evidence,
  };
}

/**
 * Ledger helper: apply an executed trade to today's spend. The gate
 * is stateless; the agent persists spentTodayUsd between calls.
 * Splitting a trade into many small ones cannot beat the daily cap
 * because every evaluation re-reads the same remainder.
 */
export function applyToLedger(spentTodayUsd: number, executedUsd: number): number {
  return spentTodayUsd + executedUsd;
}
