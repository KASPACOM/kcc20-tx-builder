# Published-release TN10 proof, 2026-12-30

Engine: `@kaspacom/kcc20-tx-builder@0.8.3-marker.20261229.1`, fetched anonymously
from npm with matching SHA-512 integrity. Transactions use the published engine,
its bundled artifacts and WASM, a host-supplied signer and dedicated TN10 wallets.
The local orchestration selects public UTXOs, records intent and stops on ambiguous
submission. No contract or engine patch was applied.

## Results

40 new transactions were accepted on TN10. All were indexed; 39 returned decoded
results. Recipient creation is the exception described below. Two separate
wallet-funding transfers are recorded outside the 40-operation count.

The run covered:

- Three partial bid fills, then cancellation of all remaining bids.
- Two asks owned by different sellers, filled by a third wallet: one full fill,
  one partial fill, then cancellation of the remaining ask.
- A single sale into ten bids owned by two buyers.
- Utility-token burn to create two coupons, coupon transfer, a two-ask coupon
  buy and a three-bid coupon sale. Both consumed a ticket, refunded its principal
  and waived only protocol fees.
- A creator claim selecting three receipts, followed by the protocol's retained
  entitlement claim.
- Recipient creation, creator-account delegation, a two-receipt creator claim
  through the recipient covenant, and restoration of wallet authority.
- Authenticated backend native transfer and fee-market ask/cancel. Local rebuilds
  matched backend PSKTs using their funding outpoints and network-fee quotes.

Final one-percent market balances: seller 95,800, buyer 3,550 and third wallet
650 base units. Their 100,000 wrapped units match the native reserve. Native
supply remains 1,000,000 base units. No open orders or unclaimed fee receipts
remain at the recorded checkpoint. Creator account principal and wallet
ownership were retained/restored.

Per-fill protocol and creator entitlements total 7.5 KAS and 10 KAS respectively.
The creator received 7.5 KAS through wallet claims and 2.5 KAS through the recipient
adapter. The protocol received 7.5 KAS. Network fees and account principals are
separate from these totals.

[Transaction IDs, mass and checks](evidence/public-release-20261230.json).
The ledger checks compare chain inputs/outputs with signed transactions and
recalculate selected fee, coupon and claim rules. They do not independently
execute every covenant or decode every output script. The token reconciliation
uses current API UTXOs and is distinct from historical verification.

## Public API checks

All 62 method/path pairs in the fetched public OpenAPI were exercised:
49 GET and 13 POST routes. The two metadata lookups returned 404 for a CLI-created
token with no submitted application metadata. Other requests returned successful
HTTP responses. Build-only responses are distinguished from funded submissions.
[Route observations](evidence/public-api-20261230.json).

20 additional wallet tests passed: canonical/market identity agreement with
positions, native/wrapped amount agreement, pagination, sorting, text and token
filters, capability filters, amount filters, refresh, and invalid query rejection.

Source and receipt freshness remain separate checks. HTTP 200 alone does not
establish trading readiness or complete historical coverage.

## Open gates

- `/trading/freshness` reports `ok:false`, `stale:true` with missing cursor fields.
  The current backend forwards `/kcc20/freshness` through its response projection.
  This run did not change the indexer or establish the underlying cause.
- Recipient creation was accepted and indexed but returned `decoded:false`.
  The subsequent delegated claim and authority restoration worked using the
  accepted public genesis/continuation hints. Recipient discovery through the
  indexer remains unverified.
- Fee-receipt responses still declare historical coverage incomplete. Zero current
  entitlements do not close that gate.
- Schemes 1–3, forced disconnect/restart/reorg cases, every backend trade variant,
  and browser wallet/platform UI remain outside this run's completed coverage.
- Fresh 0%/5% deployments, mint/wrap/unwrap and the broader 1–5 receipt matrix are
  in the separate earlier 98-transaction handoff. Some earlier runs used a local
  candidate; they are not relabeled as marker.1 registry proof.
- The ticket-backed two-ask buy used 465,233 compute mass, 878,732 transient mass
  and 204,886 storage mass. It passed the package's existing shape-specific
  allowance and node checks. The generic 450,000 compute target was not met;
  this run changed no limit.

## Delivery

The example lockfile and current installation guides now pin marker.1. The
partial grouped-buy recipe exposes `buy-two-asks-v2` with explicit base-unit
`fillAmounts`. The example Vite dependency is patched to 6.4.6; npm reports zero
known dependency vulnerabilities for that lockfile. The revised examples pass
72 local tests and their TypeScript/browser build on Node 22.24.0 and 24.22.0.
Funded tests used Node 24.22.0.

Builder documentation and evidence:
https://github.com/KASPACOM/kcc20-tx-builder/pull/102

Backend documentation follow-up:
https://github.com/KASPACOM/kcc20-backend/pull/910

That PR documents existing login request fields and updates the served guide's
builder pin. It is open, not deployed. No frontend or indexer changes were made.
