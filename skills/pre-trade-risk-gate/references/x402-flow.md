# x402 flow for Blockchain IQ resources

Blockchain IQ sells market data per call over x402 v2. No account, no API key.

## Discovery (free)

- Agent index (every operation, price, parameters, payees): `https://www.blockchainiq.co/agent-index.json`
- Catalog: `GET https://www.blockchainiq.co/api/x402/v1`
- Free sample (test parsing before paying): `GET https://www.blockchainiq.co/api/x402/v1/sample`
- OpenAPI: `https://www.blockchainiq.co/openapi.json`

## Paid call

1. `GET` the resource. An unpaid request returns **HTTP 402** with a `PAYMENT-REQUIRED` header naming price, asset, network, and payee.
2. Validate the challenge before signing: network `eip155:8453` (Base), asset USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, payee `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`, price equal to the catalog price. Any mismatch: refuse, never pay around it.
3. Sign the EIP-3009 USDC authorization (gasless for the payer; no ETH needed) with a hard per-payment cap ($0.05 in these skills).
4. Retry with the `PAYMENT-SIGNATURE` header. The response carries the data plus a `PAYMENT-RESPONSE` header with payer, network, and transaction hash. Relay the tx hash as the receipt.
5. A 404 or error is never charged. A 503 means the underlying figures are missing or stale; report it instead of paying again.

Header-size note: the x402 v2 payload echoes server `resource`/`extensions` metadata, inflating the header past 3 KB; some proxies stall on headers that large. The signature covers only `payload.authorization`, so these skills strip the optional echoes before encoding (~900-char header, settles identically).

## Prices used by this package (live agent index, 2026-12-01)

| Resource | Price |
|---|---|
| `GET /api/x402/v1/brief` | $0.01 |
| `GET /api/x402/v1/event-risk` | $0.05 |
| `GET /api/x402/v1/calendar` | $0.03 |
| `GET /api/x402/v1/macro` | $0.05 |
| `GET /api/x402/v1/stablecoins` | $0.02 |

The live 402 challenge controls the current price; the skills refuse any price that differs from the table above.
