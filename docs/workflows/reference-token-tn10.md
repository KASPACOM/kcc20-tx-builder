# Deploy an external reference token on DEV TN10

This workflow creates a fresh fixed-supply Argent reference token owned by your test wallet. It gives the external-token import tests their own spendable tokens. It does not repair or replace Orange Cat, change the normal platform deploy wizard, or establish that Orange Cat imports successfully.

## Why this lives beside the TX builder

The shared builder already pins and authenticates `argent-reference-kcc20-v1`. These examples reuse that registry, artifact reconstruction, fee calculations, signing checks and broadcast journal interface. No backend custody or new privileged deployment endpoint is needed.

Source: the supplied `KCC20-AI-GUIDE.md`, version 2, November 17, 2026, sections 1, 2.3, 3.5(a), 4, 6 and 7. The guide mixes mainnet observations, engine tests and explicitly untested wallet/RPC examples. Those are reference evidence, not proof of this workflow on TN10.

The guide's 145-byte state window includes the 33-byte template push. Our registry fixes that push as part of the authenticated template and exposes the remaining 112 bytes starting at offset 34. Both describe the same 4,031-byte reference program. Do not copy offsets from one representation into the other.

This path creates one holder genesis output, with 0.5 KAS principal and unbound wallet change. It does not create the reference application's optional TokenSeed or PublicMint programs. The holder has owner scheme 0, borrowing disabled and zero extension commitment. Supply is a positive integer base-unit string, up to 2^63-1; the currently qualified profile uses zero display decimals. Name/ticker are not authenticated fields in this holder program. No creator trading fee or market is created at this stage.

## 1. Build without signing

From the repository root, install/build the package and run the existing packaged-example verification to install the matching candidate into `examples`:

```sh
npm ci
npm run test:examples
cd examples
```

Prepare a request using a plain, non-coinbase KAS UTXO from the connected test wallet. The wallet public key must match its address. Use integer strings, never floating-point KAS amounts:

```json
{
  "network": "testnet-10",
  "wallet": { "walletAddress": "kaspatest:YOUR_ADDRESS", "kcc20Owner": "YOUR_64_HEX_XONLY_KEY" },
  "supplyBaseUnits": "1000000",
  "fundingOutpoint": { "transactionId": "YOUR_64_HEX_FUNDING_TXID", "index": 0 },
  "maxNetworkFeeSompi": "10000000"
}
```

```sh
KASPA_WRPC_URL=wss://tn10-node.kaspa.com/kaspa/testnet-10/wrpc/borsh \
  npm run --silent reference:deploy -- request.json > built.json
```

The builder verifies node identity/sync, the exact funding output and bundled program. It computes the genesis covenant ID from the selected input and bound output. Funding changes require rebuilding. Fee estimation includes the final signature length and v1 compute budget, uses the shared priority-fee calculation, and checks compute/transient/storage targets independently. The explicit fee cap and a minimum 0.5 KAS wallet change prevent unbounded spending and tiny change.

## 2. Sign through the existing wallet adapter

Pass `built.psktTransactionJson` and `built.signInputs` to the existing Wallet Lab or wallet `signPskt` flow. Save the returned safe transaction JSON as `signed.json`. This genesis has one ordinary P2PK input, so it needs no covenant witness assembly. The existing `attachScripts` check rejects changes to inputs, outputs, bindings, payload, sequences and budgets.

Run the exact signed transaction through the pinned consensus harness before a funded proof. Offline construction/signing tests are not node acceptance.

## 3. Broadcast once and reconcile

```sh
KASPA_WRPC_URL=wss://tn10-node.kaspa.com/kaspa/testnet-10/wrpc/borsh \
  npm run --silent reference:submit -- built.json signed.json NEW-journal.json
```

The command rechecks inputs and signed mass, saves and syncs a mode-0600 journal before submission, and refuses an existing journal. A timeout is ambiguous: use the saved transaction ID to inspect acceptance and live outputs; do not make a new journal and repeat the action. A broadcast response is reported as `broadcast-response`, never `indexed` or `marketActive`.

After canonical acceptance, query the owned node for `metadata.contractAddress` and verify the exact transaction output, covenant ID, amount and script. Keep the signed transaction, receipt, source watermark and returned UTXO as evidence.

## 4. Reveal, import and exercise the market

A genesis output contains the script hash, not the redeem script. Preserve `metadata.redeemScriptHex` and state. If discovery needs a reveal, use the shared `buildProfileTransferTransaction` with the authenticated registry to transfer a small amount to a second test wallet (or self-transfer) after the genesis is accepted. Verify both inputs against the node before signing. This reveals the reference program; it is not the native-token metadata-reveal operation.

Submit the new **covenant ID**, not a transaction ID, to the existing authenticated `POST /tokens/imports` with `wrapperSetupVersion: "fee-v2"` and `creatorFeeBps: 0`. Keep polling `/tokens/imports/me` until verified market activation. HTTP 200 with `needs_verification` or `blocked` is not success. Do not manufacture native metadata extensions or claim creator authority.

Then use existing fee-market builder flows to wrap, place/fill an order, cancel if applicable, and unwrap. Compare native, reserved and wrapped amounts, deposits, fees and escrow at the same chain watermark. Fresh-token success does not close historical recovery of Orange Cat.

## Checklist

- [x] Authenticated reference artifact and exact-integer fixed supply.
- [x] Unsigned v1 genesis, bound identity, exact KAS conservation and shared fee/mass checks.
- [x] Offline signed example and rejection of altered wallet intent.
- [x] Invalid supply, wrong network/owner, spent funding, stale quotes, forged artifacts and fee cap regressions.
- [x] Independent review, local package suite, example build and 72 example tests.
- [x] Hosted CI for implementation head `a24f3bb`: run `49390752265`.
- [x] Exact signed consensus-engine execution and funded TN10 genesis acceptance.
- [x] First transfer/reveal, indexer discovery and backend import.
- [x] Market activation, wrap, trade, unwrap and cross-system accounting.

Funded validation completed December 14, 2026. See [the transaction evidence](reference-token-tn10-proof-20261214.md). Public minting, other owner schemes and external minter/TokenSeed deployment remain outside this workflow.
