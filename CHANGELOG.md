# Changelog

## 0.8.3-marker.20261229.1

- Filter API metadata out of fee-market bid state before rebuilding its contract script.
- Preserve policy, owner-scheme and on-chain address validation; include regression coverage for enriched API responses and altered owner/price rejection.
- Retain the marker release artifacts and publish under the next prerelease tag.

## 0.8.3-fee.8

- Keep KCOM campaign approval commitments stable when the live priority-fee quote changes between approval preparation and final transaction construction.
- Add a regression test that prepares and finalizes the same approved campaign graph with different priority-fee quotes.
- Keep npm latest unchanged; this release uses the next prerelease tag.

## 0.8.3-fee.7

- Ship public lifecycle examples pinned to the fee.6 engine, with fresh node or backend priority quotes and signed-fee validation.
- Document authenticated backend submission and record funded TN10 acceptance plus receipt ownership and intent checks.
- Keep npm latest unchanged; this release uses the next prerelease tag.

## 0.8.3-fee.5

- Package wallet integration guidance and funded TN10 evidence for native sends, wrap/unwrap and public minting.
- Pin runnable examples to the verified fee.4 builder; contract artifacts and transaction construction are unchanged.

## 0.8.3-fee.4

- Add shared wallet discovery, sending and wrapping examples with exact quantity formatting and pre-broadcast input checks.

## 0.8.3-fee.3

- Preserve an explicitly committed snapshot cell principal through deterministic deployment planning and verification. Existing backend 0.5 KAS commitments can be reconstructed; new callers retain the 2 KAS default from fee.1. Mass checks and contract artifacts are unchanged.
- Retain the reviewed, funded ECDSA and exact-P2SH fee-account builders from fee.2.

## 0.8.3-fee.2 (integration prerelease)

- Add explicit ECDSA and exact-P2SH fee-account claims and authority rotation, preserving account principal and the opposing entitlement.
- Retain the compact snapshot artifacts from fee.1 and the configurable KCOM builders.
- Keep the `next` integration tag; browser wallet support, historical parity and market enablement remain separate gates.

## 0.8.3-fee.1 (integration prerelease)

- Pin the packaged four-argument snapshot-controller start ABI and regenerated artifacts to merged `kaspa-covenants` commit `f9239cfe09bce02be33811f0ba8f586e28ec06e7`.
- Give the compact snapshot artifacts a distinct package version from the previously released seven-argument `0.8.3-fee.0` artifact set.
- Publish only under the `next` tag. Exact-candidate funded TN10 deploy, transfer, wrap, trade and snapshot evidence remains required before stable publication or market enablement.

## 0.8.3-fee.0 (integration prerelease)

- Package the reviewed wide-snapshot supply and exact Nacho deployment-payload fixes in the next fee-integration candidate.
- Include the fee-wrapper activation integration changes from `0.8.2-fee.0`.
- Publish only under the `next` tag. Exact-candidate funded TN10 deploy, transfer, wrap, trade and snapshot evidence remains required before stable publication or market enablement.

## 0.8.2-fee.0 (integration prerelease)

- Add explicit `wrapperVersion: 2` for native fee-market deployment, activation, wrapping and unwrapping; keep V1 dispatch for existing markets.
- Verify creator approval once during V2 activation, returning its authenticated canonical token input with the same script, lineage and principal. V2 wrapping carries no creator signature.
- Resolve trade and consolidation wrapper versions from the exact wrapper commitment in source UTXOs.
- Include the latest wide-snapshot controller fix and synchronize the compatibility manifest version.
- This prerelease supports integration testing; funded V2 lifecycle proof and market enablement remain separate gates.

## 0.8.1-kcom.4 (unpublished)

- Combine the fee-market builder through `0.8.0-fee.14` with the KCOM vesting and claim transaction builders.
- Encode wide fixed snapshot `maxSupply` and `premintSupply` claims as canonical base-2^63 `u64[2]` limbs instead of overflowing scalar `u64` values.
- Parse and validate the final KCC20 deployment payload, including limb reconstruction, reserve conservation and the V2 holder commitment opening.
- Build and parse Nacho's exact funded five-controller snapshot-start transaction as an integration regression.
- Keep package publication and runtime enablement pending independent review.

## 0.8.0-fee.13

- Accept the indexer ownerScheme alias in seller-sweep bid inputs after checking it agrees with owner_scheme; preserve strict runtime state and script checks.

## 0.8.0-fee.12 (unreleased)

- Build imported Argent fee-market wrap/unwrap and profile-aware trades with the corrected V2 wrapper.
- Preserve old artifacts and native/snapshot flows; reject the obsolete wrapper for new Argent setup.
- Execute the exact packaged transaction shapes in signed consensus.

## 0.8.0-fee.11

- Build the pinned recipient covenant, delegated fee claims and rotation back to wallet control through the shared PSKT flow.
- Revalidate recipient authority and live UTXOs; preserve account and recipient principals and the other party's fees.
- Execute signed recipient claims and rotation in pinned consensus, including re-signed invalid payout rejection.

## 0.8.0-fee.10

- Add fee-market crossed settlement to the backend-only matcher, with exact payouts, preserved order deposits and one receipt.
- Require a positive total matcher spending limit and reject mismatched or stale sources before submission.
- Allow a hash-controlled fee account to rotate back to its underlying key and reject unchanged key/hash authorities.

## 0.8.0-fee.9

- Allow the funded two-ask FeeTicket and creator-fee shape through its operation-specific compute check. Keep transient, storage and consolidation limits unchanged.
- Add the signed creator-fee regression missing from the original ticket-group test.

## 0.8.0-fee.8

- Preserve fixed snapshot supplies up to the existing unsigned two-limb limit in the final deployment payload.
- Select the V2 holder extension commitment for wide supplies while keeping every controller reserve signed-64-bit.
- Cover Nacho's exact five-controller allocation totals through payload and funded snapshot-start transaction tests.

## 0.8.0-fee.7

- Accept the indexer's verified policy summary fields when reconstructing live bid scripts for seller sweeps.
- Enable two-ask grouped buy submission after the pinned follower budget passed signed consensus proof and a funded TN10 transaction.
- Keep fee policy, contract artifacts, legacy operations and snapshot operations unchanged.

## 0.8.0-fee.6

- Expose the existing fee-market holder merge and seller sweep PSKT handlers through the public builder key registry.
- Keep transaction construction, contract artifacts, legacy operations and snapshot operations unchanged.

## 0.8.0-fee.5

- Add signed fee-market setup, wrap, unwrap, orders, fills, two-ask buyer groups, seller sweeps, holder consolidation, claims and account rotation.
- Check live covenant inputs and fixed market policy before signing. Carry reusable creator consent and the authenticated token holder extension in creator-fee wraps.
- Keep legacy and snapshot builders available. New fee-market creation remains disabled in the application.

## 0.8.0-fee.4

- Require the fee-account owner key to match the connected Schnorr funding wallet for creation and binding.
- Exclude the account source outpoint from binding funding and reject duplicate inputs.

## 0.8.0-fee.3

- Build wallet-signable fee-account genesis and one-time market binding PSKTs from the pinned escrow artifact.
- Keep the account's full KAS principal and lineage during binding; check current node UTXOs, signed fees and mass.
- Return a creation hint for the first bind, since the account state is not visible from an unspent P2SH genesis output.
- Keep fee-market trading, claims, rotation and new-market creation disabled in this prerelease.

## 0.8.0-fee.2

- Verify fee receipts and fee accounts against the pinned escrow artifact and fresh node UTXOs before claim construction.
- Plan independent protocol or creator claims while preserving the other share and matching the signed consensus commitment.
- Keep signing, complete transaction mass checks, and market creation disabled in this prerelease.

## 0.8.0-fee.1

- Package the pinned fee v1 contract artifacts and fixed policy manifest for integration work.
- Verify the raw artifact bytes and policy template tuples in the package test.
- Signed fee-market trade and claim construction remains unavailable in this prerelease.

## 0.8.0-fee.0

- Add fee arithmetic, grouped quotes, policy encoding, creator consent and claim commitments for DEV integration tests.
- Keep transaction construction on the legacy market path; this prerelease does not build or authorize fee-market spends.

## 0.7.0

- Remove duplicate nested snapshot artifact files while preserving their public package subpaths as aliases to the canonical root artifacts.
- Support fixed snapshot supplies above one signed-64-bit KCC1 integer while keeping every holder and reserve amount signed-64-bit.
- Bind wide fixed supplies with the domain-separated `KASPACOM/KCC20/HOLDER/V2` commitment and preserve V1 commitments for ordinary supplies.
- Package the two-limb snapshot bootstrap/controller artifacts and encode their updated immutable state and start-plan commitments.

## 0.6.2

- Reuse authenticated profile scripts during native holder consolidation, including the independent Argent implementation.
- Use each authenticated token profile's consolidation input limit: eight for platform KCC20 and three for Argent. Keep transaction mass and signature checks. Wrapped orderbook limits are unchanged.
- Native consolidation planning now requires `tokenProfileId` from authenticated token readiness; unknown profiles fail before signing. The engine independently authenticates source scripts and does not trust requested limits.


## 0.6.0

- Remove manual token profile review and funded proof flags from runtime capability checks.
- Keep authenticated registry digests, artifact hashes, operation limits, and transaction validation.
- Publish one verified tarball to npmjs and GitHub Packages after a successful version bump on `main`.

## 0.5.0 (unreleased)

- Remove the obsolete operator-controlled snapshot cancellation constant and
  builders; signerless start is the only supported snapshot lifecycle.
- Return canonical start payload bytes from `snapshotStartPayload` so callers
  cannot accidentally reinterpret binary payload data as text.

- Add signerless snapshot deployment, start, claim, transfer, and verification builders with pinned contract artifacts and transaction tests.
- Reject conflicting explicit native covenant IDs during transfer while retaining legacy alias resolution.
- Preserve pre-authorized covenant witnesses and validate wallet signature encodings and sighash bytes.
- Add 24 executable operation scenarios, a validated live-transfer source adapter, and tests run from extracted package contents.
- Add integration and API guides, including amount examples, host-supplied WASM,
  artifact loading, source transport, request schemas, signing, and errors.
- Include guides, release instructions, and security reporting in the npm tarball.
- Replace the README's host-specific bridge example with the exported engine API.
- Document public npm registry overrides and replace obsolete first-release steps.

The engine RPC adapter now supports frozen WASM exports from browser bundlers.

### Public integration examples

- Add runnable browser and Node deploy/transfer examples with WASM and offline fixtures.
- Fix the engine RPC adapter for frozen WASM module exports produced by bundlers.
- Verify packed-package browser/Node parity without external network requests.

## 0.8.3-fee.9 (candidate)

- Add `kcc20fee.buy-two-asks-v2` with explicit per-ask amounts and partial order continuations; preserve legacy full-fill behavior.
- Reject zero-proceeds bid fills in shared fee quotes, matching transaction construction.
- Add signed partial-group accounting, authority-output layout and consensus regression coverage.
