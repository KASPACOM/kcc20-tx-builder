# Funded Argent reference import proof, December 14, 2026

Result: **PASS for the funded API and shared-builder journey on DEV TN10**. Browser UI testing and original Orange Cat historical recovery remain separate.

Implementation tested: `a24f3bb988c2d5e2ec09d475632b3c2d1577675a`, PR #87. The unsigned genesis builder, signer checks and broadcast journal came from that revision. The remaining transactions used the existing shared profile-transfer and fee-market builders. Every signed transaction passed the pinned consensus engine before submission.

Token: `5df8c42eb4e903eaa2956268d74f82f43d824f2bed8cf47b29fda1ccb3efff9b`.
Market: `5fd6b9cb0c68c9595e1a864ad4b3266b90ad8d15e85c37f04613696adc91c2f3`.

Profile: `argent-reference-kcc20-v1`. Fixed supply: 1,000,000 base units, zero display decimals. This holder profile has no authenticated name/ticker. Creator trading fee: 0%. Protocol trading fee: 1%, minimum 0.5 KAS.

| Step | Accepted transaction | Compute | Transient | Storage |
| --- | --- | ---: | ---: | ---: |
| genesis | `7c89e66ad04b9b02d27e2cff05d3036631f38a35bbd6a516f618b72e6eb5d6d5` | 4083 | 1412 | 80056 |
| reveal | `5c0b228b3c49405c99db7f1712667896b41b889de29cb4723b70aceaa734539c` | 108355 | 18500 | 72390 |
| wrap | `10ca23ddee0f4f714a7e1f6c75a91632073e8b43f7c685790dd6211fe63d438e` | 117585 | 290980 | 275116 |
| ask | `be2286136da4d7008f3d8cda3b2ac7d81205b8013ddd28d0696b5df2488099ae` | 156678 | 491792 | 78339 |
| buy | `a32e555362e989c2956cdc7afcb2090ad93dcca860ba5c0cebe5fd7c991f84b8` | 302282 | 591288 | 163932 |
| unwrap | `57ebef36ee96cf7de00567eab148c53c0207ff0604e2d0e3b99b5e2600609548` | 147648 | 292752 | 122921 |

## Public import and market setup

The first authenticated import arrived before the reveal was indexed and returned `READINESS_UNAVAILABLE`. Once indexing caught up, the same covenant resolved as `argent-reference-kcc20-v1`, with transfer, wrap, unwrap and trade capabilities. A fresh authenticated import continued the saved request and created the market through the existing backend operator. The final import status was `imported`.

Market genesis: `6d3f675c581a72df52e6d1c7cd76751308a150c512cffe102fac9c663032512d`. Bound wrapper/root activation: `347eb9cefeed082a6167756ff8ea8b51a03bccfc8c281c0d06f6b8e81701dce3`.

The protocol account is active and bound to this market/policy, controlled by the configured protocol recipient. The creator account is absent, as required for 0%. No creator authorization was inferred from importer ownership.

## Accounting

- Wrapped 100 native units; retained 999,900 native units with the seller.
- Sold all 100 wrapped units for 1 KAS to a second controlled wallet.
- Seller received 1 KAS proceeds plus the full 0.5 KAS order deposit.
- One escrow receipt holds 0.5 KAS owed to the protocol; creator entitlement is zero.
- Buyer unwrapped all 100 units and recovered the full 0.5 KAS holder deposit.
- Final native supply is 1,000,000: seller 999,900, buyer 100. No native reserve or wrapped balance remains.
- Six test-wallet transactions consumed 1.160453 KAS in network fees. Backend operator setup fees are separate.

Accepted chain transactions match the signed input outpoints, signatures, output values, scripts and covenant bindings. Resolved parent amounts match every signed input amount. All six transactions resolve through the indexer. Final API outpoints were rechecked against the owned TN10 node UTXO set. General token and dedicated fee-market responses agree on the market.

## Evidence and limits

Restricted local evidence: `/root/work/evidence/reference-import-20261214/`. `audit.json` and `audit.mjs` contain the assertions and reproducible read-only checks. `current-node-proof-final.json` records final live outpoints and node watermarks. Signed transaction files and broadcast journals stay outside Git.

The backend still reports `fee_receipt_history_not_yet_verified`; this run proves its own receipt and balances, not complete prior history. Browser UX, creator-fee claims, FeeTickets, protocol escrow withdrawal, restart/reorg testing and unsupported external profiles were not exercised. Original Orange Cat import recovery remains unresolved.

The backend UTXO snapshot exposes exact decimal strings as `amountSompi`; the fee builder expects `amountSompiExact`. The test adapter preserved that string when mapping the response. No floating-point conversion or live-input validation bypass was used.
