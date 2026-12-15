# Partial grouped buys

`kcc20fee.buy-two-asks-v2` uses the existing ask artifacts and accepts exactly two authenticated `asks`, two `fillAmounts` (integer base-unit strings), and a `tokenAmount` equal to their sum. Each fill must be positive, cannot exceed its ask, and must leave either no remainder or an exactly representable remainder worth at least 0.5 KAS.

The legacy `kcc20fee.buy-two-asks` key remains full-fill only and rejects explicit `fillAmounts`. Older SDKs reject the new key rather than silently buying the entire source orders. Deploy the new immutable package to consumers before emitting the v2 key.

Each partial ask retains its owner, price, market policy and exact native deposit in its continuation. Full fills refund that deposit to their seller. Buyer holder outputs, continuation outputs and seller outputs are indexed in `metadata.outputLayout`. One group creates one fee receipt, with per-fill protocol and creator fees. One eligible ticket waives the protocol share for that transaction only.

No artifact, fee minimum, buyer group size or seller sweep limit changes. Three- and five-ask workflows still require multiple transactions. Quote ordering remains price-priority; partial-first and both-partial builder cases do not enable arbitrary public order selection.

## Validation

Run `npm test` and `npm run test:consolidation:consensus`. The consensus command exports fully signed grouped fixtures and executes every input against the pinned interpreter, including a deliberately diverted continuation deposit that must fail at the leader covenant.

The local test matrix covers all four full/partial layouts, ticket/no-ticket, creator rates 0/100/500 bps, malformed amounts, mismatched totals, legacy-key misuse and separate sellers with different prices/deposits. Sell regressions include multiple bid continuations plus seller change. Shared sell quotes now reject a leg whose fees consume all its proceeds, matching the builder.

## Checklist (2026-12-15)

| Work | Result |
| --- | --- |
| Full/partial layout matrix, ticket/no-ticket, rates 0/1/5% | PASS: signed offline fixtures |
| Existing contract execution, including diverted-deposit rejection | PASS: 90 input executions |
| Full package suite | PASS: 347 main tests and 7 funding/network tests, plus script regressions |
| Different sellers, prices and deposits; legacy-key misuse | PASS |
| Multi-partial bid continuation and holder change | PASS offline; funded extension pending |
| Independent source review | PASS; two requested test additions completed |
| Funded grouped partial buy and continuation use | BLOCKED: prerequisites accepted but not indexed |
| Public backend plan and browser wallet journey | UNTESTED for the new key |
| Immutable release and consumer pins | PENDING reviewed main release |

## Release gates

Candidate: `0.8.3-fee.9`. Not yet published. Repository publishing requires reviewed main and publishes the same tarball to npm and GitHub Packages. This task does not authorize merge/deployment or weakening that gate.

Funded attempt on 2026-12-15: ticket creation `b04e3afce88c98e38332e5c40b7351fd40f338e4f9b92ce11642e0bc1ef3fc28` and ask creation `67e235d23e9708b0533e4156fb47ddeb00955866aba704e89d794b6895b6768b` were accepted by TN10 but backend recovery reported `EVIDENCE_UNAVAILABLE`. No partial grouped transaction was submitted. Preserve both wallet journals and reconcile these exact transactions before resuming; do not recreate prerequisites.

Remaining: funded partial buys and continuation cancellation/fill, expanded funded sell regressions, local backend journey through public submission, published package/consumer pins, deployed public planner verification and browser proof. Offline acceptance is not funded completion.
