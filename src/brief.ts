/**
 * Market brief shaping: turns the raw Blockchain IQ /brief payload
 * into the compact, numbers-first summary a Bankr agent relays.
 * Pure functions, no I/O, fully testable against fixtures.
 */

export interface BriefCoin {
  coinId?: string;
  symbol: string;
  price: number;
  change24h: number;
  change7d?: number;
  change30d?: number;
  marketCapRank?: number;
  priceSource?: string;
}

export interface BriefEvent {
  date?: string;
  time?: string | null;
  category?: string;
  title: string;
  importance?: number;
}

export interface BriefData {
  asOf: string;
  coins: BriefCoin[];
  events: BriefEvent[];
  flags: string[];
}

export interface MarketBrief {
  asOf: string;
  /** One line per coin: "BTC $97,210 (-2.4% 24h, +5.1% 7d)". */
  coinLines: string[];
  /** Largest absolute 24h mover, or null when no coins. */
  topMover: { symbol: string; change24h: number } | null;
  /** Importance-3 events inside the brief window. */
  highImportanceEvents: BriefEvent[];
  flags: string[];
  /** Deterministic one-paragraph summary. No model prose. */
  summary: string;
}

function fmtPct(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}%`;
}

function fmtPrice(n: number): string {
  return n >= 100
    ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
    : `$${n.toFixed(2)}`;
}

export function shapeMarketBrief(data: BriefData): MarketBrief {
  const coins = [...(data.coins ?? [])].sort(
    (a, b) => (a.marketCapRank ?? 999) - (b.marketCapRank ?? 999),
  );
  const coinLines = coins.map((c) => {
    const parts = [`${fmtPct(c.change24h)} 24h`];
    if (c.change7d !== undefined) parts.push(`${fmtPct(c.change7d)} 7d`);
    if (c.change30d !== undefined) parts.push(`${fmtPct(c.change30d)} 30d`);
    return `${c.symbol} ${fmtPrice(c.price)} (${parts.join(", ")})`;
  });
  const topMover =
    coins.length === 0
      ? null
      : coins.reduce((best, c) =>
          Math.abs(c.change24h) > Math.abs(best.change24h) ? c : best,
        );
  const highImportanceEvents = (data.events ?? []).filter(
    (e) => (e.importance ?? 0) >= 3,
  );
  const flags = data.flags ?? [];
  const moverText = topMover
    ? `Largest 24h move: ${topMover.symbol} ${fmtPct(topMover.change24h)}.`
    : "No coin data in this brief.";
  const eventText =
    highImportanceEvents.length === 0
      ? "No importance-3 events in the brief window."
      : `${highImportanceEvents.length} importance-3 event(s) in window: ${highImportanceEvents
          .map((e) => e.title)
          .join("; ")}.`;
  const flagText =
    flags.length === 0 ? "No risk flags." : `Flags: ${flags.join(" ")}`;
  return {
    asOf: data.asOf,
    coinLines,
    topMover: topMover
      ? { symbol: topMover.symbol, change24h: topMover.change24h }
      : null,
    highImportanceEvents,
    flags,
    summary: `Market brief as of ${data.asOf}. ${coinLines.join(". ")}. ${moverText} ${eventText} ${flagText}`,
  };
}
