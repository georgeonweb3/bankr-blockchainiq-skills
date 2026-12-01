/**
 * Paid-call proof script: buys ONE Blockchain IQ resource over x402
 * and records the settlement (tx hash) + response to
 * proof/paid-call.json.
 *
 *   npm run paid-call -- --endpoint brief
 *   npm run paid-call -- --endpoint event-risk --days 7
 *
 * Funding rules, enforced before any signature:
 * - Total spend cap for this script: $0.05 (brief $0.01 fits;
 *   event-risk $0.05 fits; brief+event-risk together do not).
 * - The payer wallet must already hold enough USDC on Base. This
 *   script never buys, swaps, or bridges anything. If the balance
 *   is short it prints the exact shortfall and exits.
 * - The 402 challenge is validated (payee, asset, catalog price)
 *   before signing; see validateChallenge in src/x402-client.ts.
 *
 * Key source (never printed, never committed):
 * - X402_PRIVATE_KEY env var, or
 * - X402_KEYSTORE_PATH pointing at a JSON file {"privateKey": "0x..."}
 *   (chmod 600). The key is read blind inside this script.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createPublicClient, http, formatUnits } from "viem";
import { base } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import {
  createHttpClient,
  paidGet,
  CATALOG_PRICES_USD,
  USDC_BASE,
} from "../src/x402-client.js";

const TOTAL_CAP_USD = 0.05;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function loadKey(): string {
  if (process.env.X402_PRIVATE_KEY) return process.env.X402_PRIVATE_KEY;
  const path = process.env.X402_KEYSTORE_PATH;
  if (path) {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      privateKey?: string;
    };
    if (parsed.privateKey) return parsed.privateKey;
  }
  console.error(
    "No payer key. Set X402_PRIVATE_KEY or X402_KEYSTORE_PATH (JSON with privateKey).",
  );
  process.exit(1);
}

const endpoint = arg("endpoint", "brief");
const days = arg("days", "7");
const price = CATALOG_PRICES_USD[endpoint];
if (price === undefined) {
  console.error(
    `Unknown endpoint "${endpoint}". Known: ${Object.keys(CATALOG_PRICES_USD).join(", ")}`,
  );
  process.exit(1);
}
if (price > TOTAL_CAP_USD) {
  console.error(
    `Endpoint ${endpoint} costs $${price}, above this script's $${TOTAL_CAP_USD} total cap. Refusing.`,
  );
  process.exit(1);
}

const key = loadKey();
const account = privateKeyToAccount(key as `0x${string}`);

const publicClient = createPublicClient({
  chain: base,
  transport: http("https://base-rpc.publicnode.com"),
});
const balanceAtomic = (await publicClient.readContract({
  address: USDC_BASE as `0x${string}`,
  abi: [
    {
      name: "balanceOf",
      type: "function",
      stateMutability: "view",
      inputs: [{ name: "account", type: "address" }],
      outputs: [{ name: "", type: "uint256" }],
    },
  ],
  functionName: "balanceOf",
  args: [account.address],
})) as bigint;
const balanceUsd = Number(formatUnits(balanceAtomic, 6));
console.log(`Payer ${account.address} holds ${balanceUsd} USDC on Base.`);
if (balanceUsd < price) {
  console.error(
    `Insufficient USDC: need $${price} for /${endpoint}, hold $${balanceUsd}. ` +
      `Shortfall $${(price - balanceUsd).toFixed(6)}. ` +
      `Fund the payer wallet with at least $${price} USDC on Base, then re-run. Nothing was signed.`,
  );
  process.exit(2);
}

const path =
  endpoint === "event-risk" ? `/event-risk?days=${days}` : `/${endpoint}`;
const httpClient = createHttpClient({
  privateKey: key,
  maxAmountPerPaymentUsd: TOTAL_CAP_USD,
});
const result = await paidGet(httpClient, endpoint, path);
console.log(`Status ${result.status}, quoted $${result.quotedPriceUsd}`);
console.log("Settlement:", JSON.stringify(result.settlement, null, 2));

mkdirSync(new URL("../proof", import.meta.url), { recursive: true });
const proofPath = new URL("../proof/paid-call.json", import.meta.url);
writeFileSync(
  proofPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      endpoint,
      path,
      quotedPriceUsd: result.quotedPriceUsd,
      status: result.status,
      settlement: result.settlement,
      payer: account.address,
      network: "eip155:8453 (Base)",
      explorerTx: result.settlement?.transaction
        ? `https://basescan.org/tx/${result.settlement.transaction}`
        : null,
      responseData: result.data,
    },
    null,
    2,
  ),
);
console.log("Wrote proof/paid-call.json");
if (!result.settlement?.transaction) {
  console.error("No settlement transaction in response; see proof file.");
  process.exit(3);
}
