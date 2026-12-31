# DEV protocol recipient candidate

Contracts: https://github.com/KASPACOM/kaspa-covenants/pull/904.

New native token deployments and current-program protocol escrow claim payouts use
`ce2100e68197c8e695bd781d07e2bd5de7ed77f5a97668884190531bdc632c01`.
Creator destinations, fee amounts and account authorization are unchanged.
Previous DEV receipts retain their original payout entitlement.

Backend, frontend and TX builder creation paths use current artifacts only.
Existing DEV TN10 inputs support the current and immediately previous release.
The archived previous programs are exact bytes from contracts revision
`abe30449edb61435e2cebeb11cee404934fe245c`; unknown artifacts are rejected.
Existing KCOM campaign fixtures use their original token binding. New fee markets
can bind the existing DEV FeeTicket root without using an old wrapper or receipt.
Production creation remains current-only; previous-input selection is DEV-only.

## Verification

- `npm test`: current creation guards, payouts, trading and claim regressions.
- `npm run test:previous-dev`: existing wraps, unwraps, orders and sweeps, then
  current markets using previous DEV tickets.
- `node --test test/escrow-recipient-pskt.mjs`: 1–5 receipt claims for both revisions,
  preserved opposing entitlements and funding change returned to its owner.
- KCOM fixture tests retain exact original contract pins.
- Review regressions cover stale registries, explicit missing archives, altered ticket ABIs, normalized pins, independent provider bytes, and nondefault historical snapshot metadata.
- Previous coupon sweep budgets retain the exact released c0e95cb8 program and its 200-unit allowance.
- Hosted contracts CI covers consensus execution and mass proof.

Run `scripts/sync-reviewed-artifacts.mjs <contracts>` for current programs and
`scripts/sync-previous-artifacts.mjs <contracts>` for the immutable previous set.
Both must run before publishing the package. Artifact manifest verification runs
in CI. Funded DEV proof and deployed consumer verification remain separate gates.

The candidate is not yet published or deployed.
