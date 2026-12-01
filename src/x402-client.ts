/**
 * Blockchain IQ x402 paid-call client (Base, USDC, x402 v2).
 *
 * Flow: GET a paid resource -> HTTP 402 with PAYMENT-REQUIRED -> sign a
 * USDC payment (EIP-3009, gasless for the payer) -> retry with
 * PAYMENT-SIGNATURE -> data + PAYMENT-RESPONSE settlement proof.
 *
 * Safety rules enforced here, in code, before any signature:
 * - Hard per-payment cap (default $0.05). The x402 client refuses to
 *   sign above it.
 * - The 402 challenge must name the expected payee and USDC on Base;
 *   anything else aborts before signing.
 * - The quoted price must equal the catalog price for the endpoint;
 *   a changed price aborts (never pay a different price silently).
 *
 * Trimmed envelope: the x402 v2 payload echoes server `resource` and
 * `extensions` metadata, inflating the header past 3 KB; some proxies
 * stall on headers that large (observed in production). The EIP-3009
 * signature covers only `payload.authorization`, so the optional
 * echoes are stripped before encoding. The ~900-char header settles
 * identically. (Same proven path as georgeonweb3/blockchainiq-x402-langchain,
 * first live settlement tx
 * 0x971d5ec7017ec9759eb389f7951c3371025dc257694e9babecd81c3c7dea734b.)
 */
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  x402Client,
  x402HTTPClient,
  decodePaymentResponseHeader,
} from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

export const BIQ_BASE_URL = "https://www.blockchainiq.co/api/x402/v1";
export const BIQ_AGENT_INDEX = "https://www.blockchainiq.co/agent-index.json";
/** USDC on Base (eip155:8453). */
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** Blockchain IQ payee on Base, from the public agent index. */
export const BIQ_PAYEE_BASE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";
export const BASE_CHAIN_ID = 8453;

/** Catalog prices (USD) verified against the live agent index, 2026-12-01. */
export const CATALOG_PRICES_USD: Record<string, number> = {
  brief: 0.01,
  "event-risk": 0.05,
  calendar: 0.03,
  macro: 0.05,
  stablecoins: 0.02,
};

export interface X402ClientOptions {
  /** 0x-prefixed key of a wallet holding USDC on Base. Never logged. */
  privateKey: string;
  /** Hard cap per single payment, USD. Default 0.05. */
  maxAmountPerPaymentUsd?: number;
  /** Injectable fetch for tests. */
  fetchImpl?: typeof fetch;
}

export interface PaidCallResult {
  status: number;
  /** The `data` payload of the resource response. */
  data: unknown;
  /** Full response body (source, disclaimer, terms, data). */
  body: unknown;
  /** Decoded PAYMENT-RESPONSE: payer, network, transaction hash. */
  settlement: { transaction?: string; network?: string; payer?: string } | null;
  /** Price actually quoted by the 402 challenge, USD. */
  quotedPriceUsd: number | null;
}

export function createHttpClient(opts: X402ClientOptions): x402HTTPClient {
  const account: PrivateKeyAccount = privateKeyToAccount(
    opts.privateKey as `0x${string}`,
  );
  const client = x402Client.fromConfig({
    schemes: [{ network: "eip155:*", client: new ExactEvmScheme(account) }],
    spendControls: {
      maxAmountPerPayment: opts.maxAmountPerPaymentUsd ?? 0.05,
    },
  });
  return new x402HTTPClient(client);
}

interface PaymentRequirement {
  scheme?: string;
  network?: string;
  asset?: string;
  payTo?: string;
  amount?: string;
  maxAmountRequired?: string;
}

/**
 * Validate a 402 challenge before signing. Throws on any mismatch:
 * wrong payee, wrong asset/network, or a price that differs from the
 * catalog price for the endpoint. Deterministic code owns this call;
 * the agent never negotiates a price.
 */
export function validateChallenge(
  required: { accepts?: PaymentRequirement[] },
  endpointId: string,
): { priceUsd: number } {
  const accepts = required.accepts ?? [];
  const baseUsdc = accepts.find(
    (a) =>
      (a.network === "eip155:8453" || a.network === "base") &&
      (a.asset ?? "").toLowerCase() === USDC_BASE.toLowerCase(),
  );
  if (!baseUsdc) {
    throw new Error(
      `402 challenge for ${endpointId} offers no USDC-on-Base option; refusing to sign`,
    );
  }
  if ((baseUsdc.payTo ?? "").toLowerCase() !== BIQ_PAYEE_BASE.toLowerCase()) {
    throw new Error(
      `402 challenge payTo ${baseUsdc.payTo} does not match the Blockchain IQ payee in the agent index; refusing to sign`,
    );
  }
  const atomic = BigInt(baseUsdc.amount ?? baseUsdc.maxAmountRequired ?? "0");
  const priceUsd = Number(atomic) / 1e6;
  const catalog = CATALOG_PRICES_USD[endpointId];
  if (catalog !== undefined && Math.abs(priceUsd - catalog) > 1e-9) {
    throw new Error(
      `402 price for ${endpointId} is $${priceUsd}, catalog says $${catalog}; refusing to pay a changed price`,
    );
  }
  return { priceUsd };
}

/** One paid GET against a Blockchain IQ resource, with settlement proof. */
export async function paidGet(
  http: x402HTTPClient,
  endpointId: string,
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PaidCallResult> {
  const url = `${BIQ_BASE_URL}${path}`;
  const first = await fetchImpl(url);
  if (first.status !== 402) {
    const body = (await first.json()) as { data?: unknown };
    return {
      status: first.status,
      data: body?.data ?? body,
      body,
      settlement: null,
      quotedPriceUsd: null,
    };
  }
  const required = http.getPaymentRequiredResponse((n: string) =>
    first.headers.get(n),
  ) as { accepts?: PaymentRequirement[] };
  const { priceUsd } = validateChallenge(required, endpointId);
  const payload = (await http.createPaymentPayload(
    required as never,
  )) as Record<string, unknown>;
  delete payload.resource;
  delete payload.extensions;
  const header = Buffer.from(JSON.stringify(payload)).toString("base64");
  const res = await fetchImpl(url, {
    headers: { "PAYMENT-SIGNATURE": header },
  });
  const body = (await res.json()) as { data?: unknown };
  const prh = res.headers.get("payment-response");
  return {
    status: res.status,
    data: body?.data ?? body,
    body,
    settlement: prh
      ? (decodePaymentResponseHeader(prh) as PaidCallResult["settlement"])
      : null,
    quotedPriceUsd: priceUsd,
  };
}

/** Free GET (catalog, sample, free dashboards). Never signs anything. */
export async function freeGet(
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; body: unknown }> {
  const res = await fetchImpl(`${BIQ_BASE_URL}${path}`);
  return { status: res.status, body: await res.json() };
}
