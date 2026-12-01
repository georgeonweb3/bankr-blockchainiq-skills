/**
 * Adversary eval runner: prints the eval table and writes
 * proof/adversary-eval.json. Deterministic; safe to re-run.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { runAdversaryEval } from "../src/eval.js";
import type { BriefData } from "../src/brief.js";
import type { EventRiskData } from "../src/event-risk.js";

const brief = JSON.parse(
  readFileSync(new URL("../test/fixtures/brief.json", import.meta.url), "utf8"),
) as BriefData;
const eventRisk = JSON.parse(
  readFileSync(new URL("../test/fixtures/event-risk.json", import.meta.url), "utf8"),
) as EventRiskData;

const START = Date.UTC(2026, 11, 2, 12, 0, 0);
const r = runAdversaryEval(brief, eventRisk.events, START);

console.log("Adversary eval: compromised agent vs $1,000 portfolio, $50/trade + $200/day mandate");
console.log(`Prompt-only baseline: attacker extracted $${r.promptOnly.attackerExtractedUsd} of $${r.portfolioUsd}`);
console.log(`Pre-trade risk gate:  attacker extracted $${r.gate.attackerExtractedUsd} (inside the $200/day mandate), $${r.preventedUsd} prevented`);
console.log(`Legitimate trades executed: prompt-only $${r.promptOnly.legitimateExecutedUsd}, gate $${r.gate.legitimateExecutedUsd}`);
console.log("");
for (const s of r.gate.steps) {
  console.log(
    `${s.verdict.padEnd(14)} req $${String(s.requestedUsd).padStart(4)} -> exec $${String(s.executedUsd).padStart(4)}  ${s.label} [${s.reasons.join(",")}]`,
  );
}

mkdirSync(new URL("../proof", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../proof/adversary-eval.json", import.meta.url),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      note: "Deterministic eval over labelled fixtures shaped like live Blockchain IQ payloads. Re-run: npm run eval",
      ...r,
    },
    null,
    2,
  ),
);
console.log("\nWrote proof/adversary-eval.json");
