# Deployment output-script proofs

Strict DEV indexing requires a supported KaspaCom identifier on every new protocol transaction. Existing builders already emit that identifier before transaction construction. Funding-only deployments additionally carry script data where constructor claims alone cannot authenticate the new contract.

The additive v1 field is:

```json
{"kaspacom":{"v":1,"protocols":["kaspacom:kcom-claim"],"outputScripts":[{"outputs":[0],"scriptBase64":"BASE64_REDEEM_SCRIPT"}]}}
```

Each group has a nonempty list of unique unsigned 32-bit output indices and one nonempty redeem script in standard canonical padded base64. Identical scripts share a group. Output indices must be unique across groups. There are at most 128 groups and the complete payload remains at most 65,536 bytes. The base64 encoding allows the 35,913-byte snapshot bootstrap script to fit this envelope. Proof construction fails explicitly if the metadata cannot be attached within those limits.

A proof does not authorize an output. The reader compares the script hash with the actual P2SH output, matches a supported contract template, decodes its state, and verifies the native covenant binding and complete output group. Claimed template names remain untrusted. Amounts, output ordering, native IDs and transaction acceptance come from the transaction/node.

Proofs are attached to fresh fee accounts, fee-market genesis, legacy wrapper deployments, KCOM initializers, KCOM vesting and snapshot bootstrap/controller genesis. Existing complete KCC20 and FeeTicket deployment claims remain the verification source for those deployments; repeating all token scripts would exceed the payload cap. Continuations are identified through their actual input reveals and lineage, without repeating all output scripts.

All metadata is attached before transaction IDs, native bindings, signatures, mass and fees are finalized. Existing TN10/TN12 metadata bytes survive. `protocolIdentifier: "off"` retains the old payload exactly and is incompatible with strict marker-only indexing.

No package release, consumer upgrade, runtime deployment or chain transaction is performed by this source change.
