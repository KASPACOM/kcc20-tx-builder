import { assertSignedPriorityFee, dynamicFeeOptions, dynamicFeeFunding } from "./helpers/network-fee-fixture.mjs";
import { signFeeAuthorityBuild, feeSigningHash } from "./helpers/fee-authority-signing.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { blake3 } from "@noble/hashes/blake3";
import * as kw from "../examples/vendor/kaspa/kaspa.js";
import {
  buildKcc20ScriptForState, createKcc20PsktBuilderEngine,
  prepareKcc20FeeMarketGenesis, prepareKcc20FeeMarketBinding,
  prepareKcc20FeeMarketWrappedHolder, prepareKcc20FeeMarketAsk,
  prepareKcc20FeeMarketBid, buildKcc20FeeEscrowScript, templateParts,
  kcc20CreatorFeeConsent, saleCommon,
  isKcc20BuilderKey,
} from "../dist/index.js";

kw.initSync({ module: readFileSync(new URL("../examples/vendor/kaspa/kaspa_bg.wasm", import.meta.url)) });
const previousRevision = process.env.KCC20_TEST_PREVIOUS_ARTIFACTS === "1";
const previousTicket = previousRevision || process.env.KCC20_TEST_PREVIOUS_TICKET === "1";
const artifactPrefix = role => previousRevision || (role === "ticket" && previousTicket) ? "Previous." : "";
const names = {
  receipt: "KCC20FeeEscrowV1", root: "KCC20OrderbookFeeRootV1",
  holder: "KCC20OrderbookFeeHolderV1", ask: "KCC20OrderbookFeeAskV1",
  bid: "KCC20OrderbookFeeBidV1", ticket: "KCC20FeeTicket",
  wrapper: "KCC20WrapperFeeV1", argentWrapper: "KCC20WrapperFeeArgentV2",
};
const globalArtifacts = Object.fromEntries(Object.entries(names).map(([role, name]) => [
  role, JSON.parse(readFileSync(new URL(`../artifacts/${artifactPrefix(role)}${name}.placeholder.json`, import.meta.url))),
]));
const artifacts = globalArtifacts;
const wrapperV2 = JSON.parse(readFileSync(new URL(`../artifacts/${artifactPrefix("wrapper")}KCC20WrapperFeeV2.placeholder.json`, import.meta.url)));
const artifactMap = Object.fromEntries(Object.entries(names).flatMap(([role, name]) => [
  [`${name}.placeholder.json`, JSON.parse(readFileSync(new URL(`../artifacts/${name}.placeholder.json`, import.meta.url)))],
  [`Previous.${name}.placeholder.json`, JSON.parse(readFileSync(new URL(`../artifacts/Previous.${name}.placeholder.json`, import.meta.url)))],
]));
for (const prefix of ["", "Previous."]) {
  const key = `${prefix}KCC20WrapperFeeV2.placeholder.json`;
  artifactMap[key] = JSON.parse(readFileSync(new URL(`../artifacts/${key}`, import.meta.url)));
}
const native = JSON.parse(readFileSync(new URL(`../artifacts/${artifactPrefix("native")}KCC20.placeholder.json`, import.meta.url)));
const argent = JSON.parse(readFileSync(new URL("../artifacts/ArgentKCC20.reference.json", import.meta.url)));
const hex = bytes => Buffer.from(bytes).toString("hex");
const tuple = role => {
  const parts = templateParts(artifacts[role]);
  return { hash: hex(parts.hash), prefixLength: parts.prefixLength, suffixLength: parts.suffixLength };
};
const policy = {
  version: 1, creatorFeeBps: 0,
  protocolAccountId: "04".repeat(32), creatorAccountId: "00".repeat(32),
  ...Object.fromEntries(["receipt", "root", "holder", "ask", "bid", "ticket"]
    .map(role => [`${role}Template`, tuple(role)])),
};
const tokenId = "01".repeat(32);
const marketId = "02".repeat(32);
const key = new kw.PrivateKey("03".padStart(64, "0"));
const owner = key.toKeypair().xOnlyPublicKey.toString();
const wallet = key.toAddress("testnet-10").toString();

function fixture(amount = 10n, wrap = 5n, marketPolicy = policy,
  creatorHolderExtension = null, wrapperProfile = "native", wrapperVersion = 1) {
  const artifacts = { ...globalArtifacts, ...(wrapperVersion === 2 ? { wrapper: wrapperV2 } : {}) };
  const tokenCommitment = creatorHolderExtension
    ? blake3(Buffer.concat([Buffer.from("KASPACOM/KCC20/HOLDER/V1"),
      creatorHolderExtension])) : new Uint8Array(32);
  const tokenState = {
    amount, owner: Buffer.from(owner, "hex"), ownerScheme: 0,
    borrowScheme: 0, borrowGuard: new Uint8Array(32),
    extensionCommitment: tokenCommitment,
  };
  const tokenScript = buildKcc20ScriptForState(wrapperProfile === "argent" ? argent : native, tokenState);
  const tokenSpk = kw.payToScriptHashScript(tokenScript);
  const tokenAddress = kw.addressFromScriptPublicKey(tokenSpk, "testnet-10").toString();
  const payoutSpk = kw.payToAddressScript(wallet);
  const payoutScript = Buffer.from(String(payoutSpk.script), "hex");
  const payoutSerialized = Buffer.alloc(11 + payoutScript.length);
  payoutSerialized[0] = 0xe3;
  payoutSerialized.writeUInt16LE(Number(payoutSpk.version), 1);
  payoutSerialized.writeBigUInt64LE(BigInt(payoutScript.length), 3);
  payoutScript.copy(payoutSerialized, 11);
  const holder = prepareKcc20FeeMarketWrappedHolder({
    tokenId, marketId, feeTicketId: "00".repeat(32), priceScale: 1n,
    policy: marketPolicy, wrapperProfile, artifacts, recipientOwner: owner,
    recipientOwnerScheme: 0, recipientPayoutScriptHash: hex(blake3(payoutSerialized)),
    tokenAmount: wrap,
  });
  const wrapperSpk = kw.payToScriptHashScript(holder.wrapper.redeemScript);
  const wrapperAddress = kw.addressFromScriptPublicKey(wrapperSpk, "testnet-10").toString();
  const tokenEntry = {
    outpoint: { transactionId: "0a".repeat(32), index: 0 }, amount: 50000000n,
    scriptPublicKey: tokenSpk, blockDaaScore: 0n, isCoinbase: false, covenantId: tokenId,
  };
  const wrapperEntry = {
    outpoint: { transactionId: "0b".repeat(32), index: 0 }, amount: 50000000n,
    scriptPublicKey: wrapperSpk, blockDaaScore: 0n, isCoinbase: false, covenantId: marketId,
  };
  const fundingEntry = {
    outpoint: { transactionId: "0c".repeat(32), index: 0 }, amount: 500000000n,
    scriptPublicKey: kw.payToAddressScript(wallet), blockDaaScore: 0n, isCoinbase: false,
  };
  const genesis = prepareKcc20FeeMarketGenesis({ tokenId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy: marketPolicy,
    wrapperProfile, artifacts });
  const source = {
    txidHex: tokenEntry.outpoint.transactionId, vout: 0, address: tokenAddress,
    amountSompiExact: "50000000",
    state: { stateAmount: amount.toString(), owner, ownerScheme: 0,
      borrowScheme: 0, borrowGuard: "00".repeat(32),
      extensionCommitment: hex(tokenCommitment) },
  };
  const wrapperUtxo = { txidHex: wrapperEntry.outpoint.transactionId,
    vout: 0, address: wrapperAddress, amountSompiExact: "50000000" };
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20fee.wrap", network: "testnet-10",
      owner: { walletAddress: wallet, kcc20Owner: owner },
      params: { wrapperVersion, marketId, contractCanonicalTokenId: tokenId,
        feeTicketId: "00".repeat(32), priceScale: "1", tokenAmount: wrap.toString(),
        feePolicy: marketPolicy, policyId: genesis.policyId, tokenUtxo: source, wrapperUtxo } } };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap,
      ...Object.fromEntries(["KCC20WrapperFeeV2.placeholder.json", "KCC20.placeholder.json"].flatMap(name =>
        ["", "Previous."].map(prefix => [prefix+name, JSON.parse(readFileSync(new URL(`../artifacts/${prefix}${name}`, import.meta.url)))]))),
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.includes(tokenAddress) ? [tokenEntry, wrapperEntry]
          : [fundingEntry] }) }) });
  return { engine, request, tokenEntry, wrapperEntry, fundingEntry,
    tokenSpk, holder, source, wrapperUtxo };
}

test("fee-market partial wrap signs exact reserve, holder and wrapper outputs", async () => {
  const f = fixture();
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 2, sighashType: 1 }]);
  assert.equal(json.inputs[0].computeBudget, 100);
  assert.equal(json.inputs[1].computeBudget, 300);
  assert.equal(json.outputs[0].covenant.covenantId, tokenId);
  assert.equal(json.outputs[1].covenant.covenantId, marketId);
  assert.equal(json.outputs[2].covenant.covenantId, marketId);
  assert.equal(json.outputs[0].covenant.authorizingInput, 0);
  assert.equal(json.outputs[1].covenant.authorizingInput, 1);
  assert.equal(json.outputs[2].covenant.authorizingInput, 1);
  assert.equal(String(json.outputs[1].scriptPublicKey).slice(-70), f.holder.holder.scriptPublicKey.scriptHex);
  assert.equal(String(json.outputs[2].scriptPublicKey).slice(-70), f.holder.wrapper.scriptPublicKey.scriptHex);
  assert.equal(json.outputs[3].covenant.covenantId, tokenId);
  assert.equal(BigInt(json.outputs[3].value), f.tokenEntry.amount);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "byte") args.addData(Uint8Array.of(arg.value));
    else if (arg.type === "signature") args.addData(Buffer.concat([
      Buffer.from(arg.prefixHex ?? "", "hex"), signature]));
    else throw new Error(`unsupported token argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[2].signatureScript = kw.createInputSignature(signed, 2, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const { transactionMass } = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market wrap");
  const storageMass = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market wrap");
  assert(transactionMass <= 450000n);
  assert(storageMass <= 450000n);
  const paidFee = f.tokenEntry.amount + f.wrapperEntry.amount + f.fundingEntry.amount -
    json.outputs.reduce((sum, output) => sum + BigInt(output.value), 0n);
  assert(paidFee >= (transactionMass > storageMass ? transactionMass : storageMass) * 100n);
});

test("fee-market wrap rejects wrong live wrapper lineage", async () => {
  const f = fixture();
  f.wrapperEntry.covenantId = "ff".repeat(32);
  await assert.rejects(f.engine.build(f.request), /covenant/i);
});

test("fee-market final wrap has no native holder change output", async () => {
  const f = fixture(5n, 5n);
  const built = await f.engine.build(f.request);
  assert.equal(built.metadata.tokenChangeOutputIndex, -1);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(json.outputs[3].covenant, null);
});

test("creator-fee wrap reuses exact signed setup consent and rejects altered evidence", async () => {
  const creatorPolicy = { ...policy, creatorFeeBps: 100,
    creatorAccountId: "07".repeat(32) };
  const extension = Buffer.alloc(202);
  extension[0] = 1;
  Buffer.from(owner, "hex").copy(extension, 1);
  extension.writeBigInt64LE(1n, 97);
  const f = fixture(10n, 5n, creatorPolicy, extension);
  const params = f.request.request.params;
  const consent = kcc20CreatorFeeConsent({ tokenId, marketId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy: creatorPolicy });
  params.creatorEvidence = { contractCanonicalTokenId: tokenId,
    creatorOwner: owner, claimVerified: true, verificationStatus: "verified",
    classificationStatus: "matched", ownerScheme: 0,
    creatorConsentAvailable: true };
  params.creatorConsent = { creatorOwner: owner,
    signature: kw.signMessage({ message: consent.message, privateKey: key }) };
  params.creatorHolderExtensionHex = hex(extension);
  const built = await f.engine.build(f.request);
  assert.equal(built.metadata.policyId, params.policyId);
  params.creatorHolderExtensionHex = "00".repeat(202);
  await assert.rejects(f.engine.build(f.request), /creator holder extension differs/);
  params.creatorHolderExtensionHex = hex(extension);
  params.creatorEvidence.classificationStatus = "unrevealed";
  await assert.rejects(f.engine.build(f.request), /verified token creator evidence/);
  params.creatorEvidence.classificationStatus = "matched";
  params.creatorConsent.signature = kw.signMessage({ message: "another market",
    privateKey: key });
  await assert.rejects(f.engine.build(f.request), /does not authorize this exact market/);
});

function unwrapFixture(unwrapAmount = 10n, creatorFeeBps = 0, wrapperProfile = "native", wrapperVersion = 1) {
  const artifacts = { ...globalArtifacts, ...(wrapperVersion === 2 ? { wrapper: wrapperV2 } : {}) };
  const marketPolicy = creatorFeeBps > 0 ? { ...policy, creatorFeeBps,
    creatorAccountId: "07".repeat(32) } : policy;
  const payoutSpk = kw.payToAddressScript(wallet);
  const payoutScript = Buffer.from(String(payoutSpk.script), "hex");
  const payoutSerialized = Buffer.alloc(11 + payoutScript.length);
  payoutSerialized[0] = 0xe3;
  payoutSerialized.writeUInt16LE(Number(payoutSpk.version), 1);
  payoutSerialized.writeBigUInt64LE(BigInt(payoutScript.length), 3);
  payoutScript.copy(payoutSerialized, 11);
  const holder = prepareKcc20FeeMarketWrappedHolder({
    tokenId, marketId, feeTicketId: "00".repeat(32), priceScale: 1n,
    policy: marketPolicy, wrapperProfile, artifacts, recipientOwner: owner,
    recipientOwnerScheme: 0, recipientPayoutScriptHash: hex(blake3(payoutSerialized)),
    tokenAmount: 10n,
  });
  const reserveState = { amount: 10n,
    owner: Buffer.from(holder.wrapper.scriptHash, "hex"), ownerScheme: 3,
    borrowScheme: 0, borrowGuard: new Uint8Array(32),
    extensionCommitment: new Uint8Array(32) };
  const reserveScript = buildKcc20ScriptForState(wrapperProfile === "argent" ? argent : native, reserveState);
  const reserveSpk = kw.payToScriptHashScript(reserveScript);
  const reserveAddress = kw.addressFromScriptPublicKey(reserveSpk, "testnet-10").toString();
  const holderSpk = kw.payToScriptHashScript(holder.holder.redeemScript);
  const holderAddress = kw.addressFromScriptPublicKey(holderSpk, "testnet-10").toString();
  const wrapperSpk = kw.payToScriptHashScript(holder.wrapper.redeemScript);
  const wrapperAddress = kw.addressFromScriptPublicKey(wrapperSpk, "testnet-10").toString();
  const wrappedEntry = { outpoint: { transactionId: "0a".repeat(32), index: 0 },
    amount: 50000000n, scriptPublicKey: holderSpk, blockDaaScore: 0n,
    isCoinbase: false, covenantId: marketId };
  const reserveEntry = { outpoint: { transactionId: "0b".repeat(32), index: 0 },
    amount: 50000000n, scriptPublicKey: reserveSpk, blockDaaScore: 0n,
    isCoinbase: false, covenantId: tokenId };
  const wrapperEntry = { outpoint: { transactionId: "0c".repeat(32), index: 0 },
    amount: 50000000n, scriptPublicKey: wrapperSpk, blockDaaScore: 0n,
    isCoinbase: false, covenantId: marketId };
  const fundingEntry = { outpoint: { transactionId: "0d".repeat(32), index: 0 },
    amount: 500000000n, scriptPublicKey: payoutSpk, blockDaaScore: 0n,
    isCoinbase: false };
  const wrappedUtxo = { txidHex: wrappedEntry.outpoint.transactionId, vout: 0,
    address: holderAddress, amountSompiExact: "50000000", state: holder.holderState };
  const reserveUtxo = { txidHex: reserveEntry.outpoint.transactionId, vout: 0,
    address: reserveAddress, amountSompiExact: "50000000", state: {
      stateAmount: "10", owner: holder.wrapper.scriptHash, ownerScheme: 3,
      borrowScheme: 0, borrowGuard: "00".repeat(32),
      extensionCommitment: "00".repeat(32) } };
  const wrapperUtxo = { txidHex: wrapperEntry.outpoint.transactionId, vout: 0,
    address: wrapperAddress, amountSompiExact: "50000000" };
  const genesis = prepareKcc20FeeMarketGenesis({ tokenId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy: marketPolicy,
    wrapperProfile, artifacts });
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20fee.unwrap", network: "testnet-10",
      owner: { walletAddress: wallet, kcc20Owner: owner },
      params: { wrapperVersion, marketId, contractCanonicalTokenId: tokenId,
        feeTicketId: "00".repeat(32), priceScale: "1", tokenAmount: unwrapAmount.toString(),
        feePolicy: marketPolicy, policyId: genesis.policyId,
        wrappedUtxo, reserveUtxo, wrapperUtxo } } };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap,
      ...Object.fromEntries(["KCC20WrapperFeeV2.placeholder.json", "KCC20.placeholder.json"].flatMap(name =>
        ["", "Previous."].map(prefix => [prefix+name, JSON.parse(readFileSync(new URL(`../artifacts/${prefix}${name}`, import.meta.url)))]))),
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.includes(wallet) ? [fundingEntry]
          : [wrappedEntry, reserveEntry, wrapperEntry] }) }) });
  return { engine, request, wrappedEntry, reserveEntry, wrapperEntry, fundingEntry,
    holder, wrappedUtxo, reserveUtxo };
}

function mergeFixture(count = 3, wrapperVersion = 1) {
  const artifacts = { ...globalArtifacts, ...(wrapperVersion === 2 ? { wrapper: wrapperV2 } : {}) };
  const payoutSpk = kw.payToAddressScript(wallet);
  const payoutScript = Buffer.from(String(payoutSpk.script), "hex");
  const payoutSerialized = Buffer.alloc(11 + payoutScript.length);
  payoutSerialized[0] = 0xe3;
  payoutSerialized.writeUInt16LE(Number(payoutSpk.version), 1);
  payoutSerialized.writeBigUInt64LE(BigInt(payoutScript.length), 3);
  payoutScript.copy(payoutSerialized, 11);
  const payoutHash = hex(blake3(payoutSerialized));
  const marketPolicy = { ...policy, creatorFeeBps: 100,
    creatorAccountId: "07".repeat(32) };
  const plans = Array.from({ length: count }, (_, index) =>
    prepareKcc20FeeMarketWrappedHolder({ tokenId, marketId,
      feeTicketId: "00".repeat(32), priceScale: 1n, policy: marketPolicy,
      wrapperProfile: "native", artifacts, recipientOwner: owner,
      recipientOwnerScheme: 0, recipientPayoutScriptHash: payoutHash,
      tokenAmount: BigInt(index + 1) }));
  const entries = plans.map((plan, index) => {
    const spk = kw.payToScriptHashScript(plan.holder.redeemScript);
    return { outpoint: { transactionId: (index + 10).toString(16).padStart(2, "0").repeat(32),
      index: 0 }, amount: BigInt(50_000_000 + index * 10_000_000),
      scriptPublicKey: spk, blockDaaScore: 0n,
      isCoinbase: false, covenantId: marketId };
  });
  const holderUtxos = entries.map((entry, index) => ({
    txidHex: entry.outpoint.transactionId, vout: 0,
    address: kw.addressFromScriptPublicKey(entry.scriptPublicKey,
      "testnet-10").toString(),
    amountSompiExact: entry.amount.toString(), state: plans[index].holderState,
  }));
  const fundingEntry = { outpoint: { transactionId: "ee".repeat(32), index: 0 },
    amount: 500000000n, scriptPublicKey: payoutSpk,
    blockDaaScore: 0n, isCoinbase: false };
  const genesis = prepareKcc20FeeMarketGenesis({ tokenId,
    feeTicketId: "00".repeat(32), priceScale: 1n,
    policy: marketPolicy, wrapperProfile: "native", artifacts });
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1", request: {
    builderKey: "kcc20fee.merge-holders", network: "testnet-10",
    owner: { walletAddress: wallet, kcc20Owner: owner }, params: {
      marketId, contractCanonicalTokenId: tokenId,
      feeTicketId: "00".repeat(32), priceScale: "1",
      feePolicy: marketPolicy, policyId: genesis.policyId, holderUtxos,
    },
  } };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw, artifacts: artifactMap,
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.includes(wallet) ? [fundingEntry] : entries }),
    }) });
  return { engine, request, entries, holderUtxos, fundingEntry };
}

test("creator-fee holders merge three UTXOs with exact deposit refund and signed mass", async () => {
  const f = mergeFixture(3);
  assert.equal(isKcc20BuilderKey(f.request.request.builderKey), true);
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  const refund = f.entries.reduce((sum, entry) => sum + entry.amount, 0n) - 50_000_000n;
  assert.equal(built.metadata.mergedAmount, "6");
  assert.equal(built.metadata.refundSompi, refund.toString());
  assert.equal(json.outputs[0].covenant.covenantId, marketId);
  assert.equal(BigInt(json.outputs[0].value), 50_000_000n);
  assert.equal(BigInt(json.outputs[1].value), refund);
  assert.equal(json.outputs[1].covenant, null);
  assert.deepEqual(built.signInputs, [{ index: 3, sighashType: 1 }]);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  for (const script of built.scripts) {
    let signature = Buffer.from(kw.createInputSignature(signed, script.inputIndex,
      key, kw.SighashType.All), "hex");
    if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
    const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
    for (const arg of script.signatureScript.args) {
      if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
      else if (arg.type === "i64") args.addI64(BigInt(arg.value));
      else if (arg.type === "signature") args.addData(signature);
      else throw new Error(`unsupported merge argument ${arg.type}`);
    }
    signed.inputs[script.inputIndex].signatureScript = kw.ScriptBuilder.fromScript(
      Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
    ).encodePayToScriptHashSignatureScript(args.drain());
  }
  signed.inputs[3].signatureScript = kw.createInputSignature(signed, 3,
    key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const { computeMass, transientMass } = f.engine.protocol.calculateToccataV1NonContextualMass(
    signed, "fee-market holder merge");
  const storageMass = f.engine.protocol.calculateToccataStorageMass(signed,
    "fee-market holder merge");
  assert(computeMass <= 450000n);
  assert(transientMass <= 900000n);
  assert(storageMass <= 450000n);
});

test("holder merge rejects unsupported fan-in, incompatible states and spent inputs", async () => {
  const oversized = mergeFixture(4);
  await assert.rejects(oversized.engine.build(oversized.request),
    /requires two or three current holders/);
  const incompatible = mergeFixture(2);
  incompatible.holderUtxos[1].state = { ...incompatible.holderUtxos[1].state,
    feeTicketId: "ff".repeat(32) };
  await assert.rejects(incompatible.engine.build(incompatible.request),
    /differs from fixed policy/);
  const spent = mergeFixture(2);
  spent.holderUtxos[1].txidHex = "ff".repeat(32);
  await assert.rejects(spent.engine.build(spent.request),
    /spent or unavailable/);
});

test("fee-market full unwrap returns the exact holder deposit and native reserve", async () => {
  const f = unwrapFixture();
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 3, sighashType: 1 }]);
  assert.equal(built.metadata.refundIndex, 1);
  assert.equal(built.metadata.reserveChangeIndex, -1);
  assert.equal(built.metadata.wrappedChangeIndex, -1);
  assert.equal(json.outputs[0].covenant.covenantId, tokenId);
  assert.equal(BigInt(json.outputs[0].value), f.reserveEntry.amount);
  assert.equal(json.outputs[1].covenant, null);
  assert.equal(BigInt(json.outputs[1].value), f.wrappedEntry.amount);
  assert.equal(json.outputs[2].covenant.covenantId, marketId);
  assert.equal(BigInt(json.outputs[2].value), f.wrapperEntry.amount);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported holder argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[3].signatureScript = kw.createInputSignature(signed, 3, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const { transactionMass } = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market unwrap");
  const storageMass = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market unwrap");
  assert(transactionMass <= 450000n);
  assert(storageMass <= 450000n);
  const paidFee = f.wrappedEntry.amount + f.reserveEntry.amount +
    f.wrapperEntry.amount + f.fundingEntry.amount -
    json.outputs.reduce((sum, output) => sum + BigInt(output.value), 0n);
  assert(paidFee >= (transactionMass > storageMass ? transactionMass : storageMass) * 100n);
});

test("creator-fee market unwrap conserves reserve and deposit under its fixed policy", async () => {
  const f = unwrapFixture(10n, 500);
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(json.outputs[0].covenant.covenantId, tokenId);
  assert.equal(BigInt(json.outputs[0].value), f.reserveEntry.amount);
  assert.equal(BigInt(json.outputs[1].value), f.wrappedEntry.amount);
  assert.equal(BigInt(json.outputs[2].value), f.wrapperEntry.amount);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key,
    kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported holder argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[3].signatureScript = kw.createInputSignature(signed, 3, key,
    kw.SighashType.All);
  const { transactionMass } = f.engine.protocol.calculateToccataV1NonContextualMass(
    signed, "creator-fee unwrap");
  const storageMass = f.engine.protocol.calculateToccataStorageMass(signed,
    "creator-fee unwrap");
  assert(transactionMass <= 450000n);
  assert(storageMass <= 450000n);
});

test("fee-market partial unwrap preserves both reserve and wrapped holder deposits", async () => {
  const f = unwrapFixture(5n);
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.reserveChangeIndex, 1);
  assert.equal(built.metadata.wrappedChangeIndex, 2);
  assert.equal(built.metadata.refundIndex, -1);
  assert.equal(BigInt(json.outputs[1].value), f.reserveEntry.amount);
  assert.equal(BigInt(json.outputs[2].value), f.wrappedEntry.amount);
  assert.equal(json.outputs[1].covenant.covenantId, tokenId);
  assert.equal(json.outputs[2].covenant.covenantId, marketId);
});

test("fee-market unwrap rejects a reserve from a different wrapper", async () => {
  const f = unwrapFixture();
  f.reserveUtxo.state.owner = "ff".repeat(32);
  await assert.rejects(f.engine.build(f.request),
    /different wrapper script|reserve address|does not match a bundled token profile/);
});

test("fee-market ask creation signs the exact order and holder change", async () => {
  const f = unwrapFixture();
  f.request.request.builderKey = "kcc20fee.create-ask";
  f.request.request.params = { ...f.request.request.params,
    holderUtxo: f.wrappedUtxo, askAmount: "5", askUnitPriceSompi: "100000000" };
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
  assert.equal(built.metadata.holderChangeIndex, 1);
  assert.equal(built.metadata.grossSompi, "500000000");
  assert.equal(BigInt(json.outputs[0].value), f.wrappedEntry.amount);
  assert.equal(BigInt(json.outputs[1].value), 50000000n);
  assert.equal(json.outputs[0].covenant.authorizingInput, 0);
  assert.equal(json.outputs[1].covenant.authorizingInput, 0);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported ask argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[1].signatureScript = kw.createInputSignature(signed, 1, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market ask");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market ask");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
  const fee = f.wrappedEntry.amount + f.fundingEntry.amount -
    json.outputs.reduce((sum, output) => sum + BigInt(output.value), 0n);
  assert(fee >= (non.transactionMass > storage ? non.transactionMass : storage) * 100n);
});

test("fee-market ask rejects a holder from another policy", async () => {
  const f = unwrapFixture();
  f.request.request.builderKey = "kcc20fee.create-ask";
  f.request.request.params = { ...f.request.request.params,
    holderUtxo: f.wrappedUtxo, askAmount: "5", askUnitPriceSompi: "100000000" };
  f.wrappedUtxo.state.feePolicy = "ff".repeat(361);
  await assert.rejects(f.engine.build(f.request), /holder state differs from fixed policy/);
});

test("fee-market final ask retains one market output and refunds no holder deposit", async () => {
  const f = unwrapFixture();
  f.request.request.builderKey = "kcc20fee.create-ask";
  f.request.request.params = { ...f.request.request.params,
    holderUtxo: f.wrappedUtxo, askAmount: "10", askUnitPriceSompi: "100000000" };
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.holderChangeIndex, -1);
  assert.equal(json.outputs.filter(output => output.covenant?.covenantId === marketId).length, 1);
  assert.equal(BigInt(json.outputs[0].value), f.wrappedEntry.amount);
});

test("fee-market ask rejects gross above the signed contract range", async () => {
  const f = unwrapFixture();
  f.request.request.builderKey = "kcc20fee.create-ask";
  f.request.request.params = { ...f.request.request.params,
    holderUtxo: f.wrappedUtxo, askAmount: "10",
    askUnitPriceSompi: "9223372036854775807" };
  await assert.rejects(f.engine.build(f.request), /gross exceeds contract range/);
});

test("fee-market cancel ask signs the exact holder restoration and deposit", async () => {
  const f = unwrapFixture();
  const plan = prepareKcc20FeeMarketAsk({ tokenId, marketId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy,
    wrapperProfile: "native", artifacts, owner, ownerScheme: 0,
    payoutScriptHash: f.holder.holderState.payout_script_hash,
    holderAmount: 10n, askAmount: 10n, askUnitPrice: 100000000n });
  const askSpk = kw.payToScriptHashScript(plan.ask.redeemScript);
  const askAddress = kw.addressFromScriptPublicKey(askSpk, "testnet-10").toString();
  f.wrappedEntry.scriptPublicKey = askSpk;
  f.wrappedUtxo.address = askAddress;
  f.wrappedUtxo.state = plan.askState;
  f.request.request.builderKey = "kcc20fee.cancel-ask";
  f.request.request.params = { ...f.request.request.params, askUtxo: f.wrappedUtxo };
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
  assert.equal(BigInt(json.outputs[0].value), f.wrappedEntry.amount);
  assert.equal(json.outputs[0].covenant.authorizingInput, 0);
  assert.equal(String(json.outputs[0].scriptPublicKey).slice(-70),
    plan.holder.holder.scriptPublicKey.scriptHex);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported cancel argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[1].signatureScript = kw.createInputSignature(signed, 1, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market cancel ask");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market cancel ask");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
});

function bidFixture(wrapperProfile = "native") {
  const base = unwrapFixture(10n, 0, wrapperProfile);
  const binding = prepareKcc20FeeMarketBinding({ tokenId, marketId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy,
    wrapperProfile, artifacts, rootOwner: owner,
    rootOwnerScheme: 0,
    rootPayoutScriptHash: base.holder.holderState.payout_script_hash });
  const rootSpk = kw.payToScriptHashScript(binding.root.redeemScript);
  const rootAddress = kw.addressFromScriptPublicKey(rootSpk, "testnet-10").toString();
  const rootEntry = { outpoint: { transactionId: "0e".repeat(32), index: 0 },
    amount: 50000000n, scriptPublicKey: rootSpk, blockDaaScore: 0n,
    isCoinbase: false, covenantId: marketId };
  const fundingEntry = { outpoint: { transactionId: "0f".repeat(32), index: 0 },
    amount: 3000000000n, scriptPublicKey: kw.payToAddressScript(wallet),
    blockDaaScore: 0n, isCoinbase: false };
  const rootUtxo = { txidHex: rootEntry.outpoint.transactionId,
    vout: 0, address: rootAddress, amountSompiExact: "50000000",
    state: binding.rootState };
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20fee.create-bid", network: "testnet-10",
      owner: { walletAddress: wallet, kcc20Owner: owner },
      params: { marketId, contractCanonicalTokenId: tokenId,
        feeTicketId: "00".repeat(32), priceScale: "1",
        bidAmount: "5", bidUnitPriceSompi: "100000000",
        feePolicy: policy, policyId: binding.genesis.policyId, rootUtxo } } };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.includes(wallet) ? [fundingEntry] : [rootEntry] }) }) });
  return { engine, request, rootEntry, fundingEntry, rootUtxo, binding };
}

test("fee-market bid creation signs exact 2 KAS deposit and preserves root", async () => {
  const f = bidFixture();
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
  assert.equal(built.metadata.grossSompi, "500000000");
  assert.equal(built.metadata.bidDepositSompi, "200000000");
  assert.equal(BigInt(json.outputs[0].value), 700000000n);
  assert.equal(BigInt(json.outputs[1].value), f.rootEntry.amount);
  assert.equal(json.outputs[0].covenant.authorizingInput, 0);
  assert.equal(json.outputs[1].covenant.authorizingInput, 0);
  assert.equal(String(json.outputs[1].scriptPublicKey).slice(-70),
    f.binding.root.scriptPublicKey.scriptHex);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  signed.inputs[1].signatureScript = kw.createInputSignature(signed, 1, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market create bid");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market create bid");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
});

test("fee-market bid rejects a root with changed policy", async () => {
  const f = bidFixture();
  f.rootUtxo.state.feePolicy = "ff".repeat(361);
  await assert.rejects(f.engine.build(f.request), /root feePolicy differs from fixed policy/);
});

test("fee-market cancel bid refunds gross and the full 2 KAS deposit", async () => {
  const f = bidFixture();
  const plan = prepareKcc20FeeMarketBid({ tokenId, marketId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy,
    wrapperProfile: "native", artifacts, rootOwner: owner,
    rootOwnerScheme: 0,
    rootPayoutScriptHash: f.binding.rootState.payout_script_hash,
    buyer: owner, buyerScheme: 0,
    buyerPayoutScriptHash: f.binding.rootState.payout_script_hash,
    bidAmount: 5n, bidUnitPrice: 100000000n });
  const bidSpk = kw.payToScriptHashScript(plan.bid.redeemScript);
  const bidAddress = kw.addressFromScriptPublicKey(bidSpk, "testnet-10").toString();
  f.rootEntry.amount = 700000000n;
  f.rootEntry.scriptPublicKey = bidSpk;
  f.rootUtxo.address = bidAddress;
  f.rootUtxo.amountSompiExact = "700000000";
  f.rootUtxo.state = plan.bidState;
  f.request.request.builderKey = "kcc20fee.cancel-bid";
  f.request.request.params = { ...f.request.request.params, bidUtxo: f.rootUtxo };
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
  assert.equal(json.outputs[0].covenant, null);
  assert.equal(BigInt(json.outputs[0].value), 700000000n);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 0, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported bid cancel argument ${arg.type}`);
  }
  signed.inputs[0].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[1].signatureScript = kw.createInputSignature(signed, 1, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market cancel bid");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market cancel bid");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
});

function buyAskFixture(fillAmount = 5n, { useTicket = false,
  creatorFeeBps = 0, wrapperProfile = "native" } = {}) {
  const ticketRoot = useTicket ? "06".repeat(32) : "00".repeat(32);
  const marketPolicy = creatorFeeBps > 0 ? { ...policy, creatorFeeBps,
    creatorAccountId: "07".repeat(32) } : policy;
  const sellerKey = new kw.PrivateKey("04".padStart(64, "0"));
  const seller = sellerKey.toKeypair().xOnlyPublicKey.toString();
  const sellerWallet = sellerKey.toAddress("testnet-10").toString();
  const sellerSpk = kw.payToAddressScript(sellerWallet);
  const sellerScript = Buffer.from(String(sellerSpk.script), "hex");
  const payoutBytes = Buffer.alloc(11 + sellerScript.length);
  payoutBytes[0] = 0xe3;
  payoutBytes.writeUInt16LE(Number(sellerSpk.version), 1);
  payoutBytes.writeBigUInt64LE(BigInt(sellerScript.length), 3);
  sellerScript.copy(payoutBytes, 11);
  const sellerPayoutHash = hex(blake3(payoutBytes));
  const plan = prepareKcc20FeeMarketAsk({ tokenId, marketId,
    feeTicketId: ticketRoot, priceScale: 1n, policy: marketPolicy,
    wrapperProfile, artifacts, owner: seller,
    ownerScheme: 0, payoutScriptHash: sellerPayoutHash,
    holderAmount: 5n, askAmount: 5n, askUnitPrice: 100000000n });
  const askSpk = kw.payToScriptHashScript(plan.ask.redeemScript);
  const askAddress = kw.addressFromScriptPublicKey(askSpk, "testnet-10").toString();
  const askEntry = { outpoint: { transactionId: "1a".repeat(32), index: 0 },
    amount: 50000000n, scriptPublicKey: askSpk, blockDaaScore: 0n,
    isCoinbase: false, covenantId: marketId };
  const fundingEntry = { outpoint: { transactionId: "1b".repeat(32), index: 0 },
    amount: 3000000000n, scriptPublicKey: kw.payToAddressScript(wallet),
    blockDaaScore: 0n, isCoinbase: false };
  const askUtxo = { txidHex: askEntry.outpoint.transactionId, vout: 0,
    address: askAddress, amountSompiExact: "50000000",
    state: { ...plan.askState, feePolicyVersion: 1, creatorFeeBps } };
  const genesis = prepareKcc20FeeMarketGenesis({ tokenId,
    feeTicketId: ticketRoot, priceScale: 1n, policy: marketPolicy,
    wrapperProfile, artifacts });
  const ticket = useTicket ? (() => {
    const utilityTokenId = "08".repeat(32);
    const script = saleCommon.buildKcc20FeeTicketScriptForState(artifacts.ticket.script, {
      ownerIdentifier: Buffer.from(owner, "hex"), ownerScheme: 0, mode: 2,
      utilityTokenId: Buffer.from(utilityTokenId, "hex"), denomination: 1n,
    });
    const spk = kw.payToScriptHashScript(script);
    const address = kw.addressFromScriptPublicKey(spk, "testnet-10").toString();
    const entry = { outpoint: { transactionId: "aa".repeat(32), index: 0 },
      amount: 100000000n, scriptPublicKey: spk, blockDaaScore: 0n,
      isCoinbase: false, covenantId: ticketRoot };
    const utxo = { txidHex: entry.outpoint.transactionId, vout: 0, address,
      amountSompiExact: "100000000",
      state: { stateOwner: owner, ownerScheme: 0, stateMode: 2,
        utilityTokenId, denomination: "1" } };
    return { entry, utxo };
  })() : null;
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20fee.buy-ask", network: "testnet-10",
      owner: { walletAddress: wallet, kcc20Owner: owner },
      params: { marketId, contractCanonicalTokenId: tokenId,
        feeTicketId: ticketRoot, priceScale: "1",
        fillAmount: fillAmount.toString(), feePolicy: marketPolicy,
        policyId: genesis.policyId, askUtxo,
        ...(ticket ? { feeTicketUtxo: ticket.utxo } : {}) } } };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.flatMap(address => address === wallet ? [fundingEntry] :
          address === ticket?.utxo.address ? [ticket.entry] : [askEntry]) }) }) });
  return { engine, request, askEntry, fundingEntry, askUtxo, plan,
    sellerWallet, ticket, marketPolicy };
}

function signBuyerTicketBuild(built) {
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  for (const script of built.scripts) {
    const args = new kw.ScriptBuilder();
    let signature = Buffer.from(kw.createInputSignature(signed,
      script.inputIndex, key, kw.SighashType.All), "hex");
    if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
    if (script.signatureScript.mode === "signature-first-args") args.addData(signature);
    for (const arg of script.signatureScript.args) {
      if (arg.type === "signature") args.addData(signature);
      else if (arg.type === "i64") args.addI64(BigInt(arg.value));
      else if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
      else throw new Error(`unsupported buyer ticket witness ${arg.type}`);
    }
    signed.inputs[script.inputIndex].signatureScript = kw.ScriptBuilder.fromScript(
      Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
    ).encodePayToScriptHashSignatureScript(args.drain());
  }
  const fundingIndex = built.signInputs[0].index;
  signed.inputs[fundingIndex].signatureScript = kw.createInputSignature(
    signed, fundingIndex, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  return signed;
}

test("fee-market buyer fills an ask with one authenticated fee receipt", async () => {
  const f = buyAskFixture();
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
  assert.equal(built.metadata.protocolFeeSompi, "50000000");
  assert.equal(built.metadata.creatorFeeSompi, "0");
  assert.equal(built.metadata.askContinuationOutputIndex, -1);
  assert.equal(BigInt(json.outputs[0].value), 50000000n);
  assert.equal(BigInt(json.outputs[1].value), 550000000n);
  assert.equal(BigInt(json.outputs[2].value), 50000000n);
  assert.equal(json.outputs[0].covenant.covenantId, marketId);
  assert.equal(json.outputs[2].covenant.covenantId, marketId);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  signed.inputs[1].signatureScript = kw.createInputSignature(signed, 1, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market buy ask");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market buy ask");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
});

test("fee-market buyer burns one ticket and receives its exact deposit refund", async () => {
  const f = buyAskFixture(5n, { useTicket: true });
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.protocolFeeSompi, "0");
  assert.equal(built.metadata.creatorFeeSompi, "0");
  assert.equal(built.metadata.receiptOutputIndex, -1);
  assert.equal(built.metadata.ticketInputIndex, 1);
  assert.equal(built.metadata.ticketRefundIndex, 2);
  assert.equal(BigInt(json.outputs[2].value), f.ticket.entry.amount);
  assert.deepEqual(built.signInputs, [{ index: 2, sighashType: 1 }]);
  const signed = signBuyerTicketBuild(built);
  assertSignedPriorityFee(kw, built, signed);
  const mass = f.engine.protocol.calculateToccataV1NonContextualMass(signed,
    "fee-market ticket buy");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed,
    "fee-market ticket buy");
  assert(mass.computeMass <= 450000n);
  assert(mass.transientMass <= 900000n);
  assert(storage <= 450000n);
});

test("fee-market buyer ticket waives protocol fees while preserving creator fees", async () => {
  const f = buyAskFixture(5n, { useTicket: true, creatorFeeBps: 500 });
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.protocolFeeSompi, "0");
  assert.equal(built.metadata.creatorFeeSompi, "50000000");
  assert.equal(BigInt(json.outputs[built.metadata.receiptOutputIndex].value), 50000000n);
  assert.equal(BigInt(json.outputs[built.metadata.ticketRefundIndex].value),
    f.ticket.entry.amount);
});

test("fee-market buyer rejects a ticket from another root", async () => {
  const f = buyAskFixture(5n, { useTicket: true });
  f.ticket.entry.covenantId = "ff".repeat(32);
  await assert.rejects(f.engine.build(f.request), /covenant ID|FeeTicket/);
});

test("fee-market buyer group fills two asks with one receipt and exact refunds", async () => {
  const f = buyAskFixture();
  const secondEntry = { ...f.askEntry,
    outpoint: { transactionId: "1c".repeat(32), index: 0 } };
  const secondAsk = { ...f.askUtxo, txidHex: secondEntry.outpoint.transactionId };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.includes(wallet) ? [f.fundingEntry] : [f.askEntry, secondEntry] }) }) });
  f.request.request.builderKey = "kcc20fee.buy-two-asks";
  f.request.request.params.asks = [f.askUtxo, secondAsk];
  const built = await engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.submitTransactionSupported, true);
  assert.equal(json.inputs[0].computeBudget, 1500);
  assert.equal(json.inputs[1].computeBudget, 600);
  assert.deepEqual(built.signInputs, [{ index: 2, sighashType: 1 }]);
  assert.equal(json.outputs.length, 6);
  assert.equal(built.metadata.protocolFeeSompi, "100000000");
  assert.equal(built.metadata.creatorFeeSompi, "0");
  assert.equal(built.metadata.receiptOutputIndex, 4);
  for (const index of [0, 2]) {
    assert.equal(BigInt(json.outputs[index].value), 50000000n);
    assert.equal(json.outputs[index].covenant.covenantId, marketId);
  }
  for (const index of [1, 3]) assert.equal(BigInt(json.outputs[index].value), 550000000n);
  assert.equal(BigInt(json.outputs[4].value), 100000000n);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  signed.inputs[2].signatureScript = kw.createInputSignature(signed, 2, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const mass = engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market two asks");
  const storage = engine.protocol.calculateToccataStorageMass(signed, "fee-market two asks");
  assert(mass.computeMass <= 450000n);
  assert(mass.transientMass <= 900000n);
  assert(storage <= 450000n);
});

test("fee-market buyer group burns one ticket across both asks", async () => {
  const f = buyAskFixture(5n, { useTicket: true });
  const secondEntry = { ...f.askEntry,
    outpoint: { transactionId: "1c".repeat(32), index: 0 } };
  const secondAsk = { ...f.askUtxo, txidHex: secondEntry.outpoint.transactionId };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.flatMap(address => address === wallet ? [f.fundingEntry] :
          address === f.ticket.utxo.address ? [f.ticket.entry] :
            [f.askEntry, secondEntry]) }) }) });
  f.request.request.builderKey = "kcc20fee.buy-two-asks";
  f.request.request.params.asks = [f.askUtxo, secondAsk];
  const built = await engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.fillCount, 2);
  assert.equal(built.submitTransactionSupported, true);
  assert.equal(json.inputs[1].computeBudget, 600);
  assert.equal(json.inputs[2].computeBudget, 300);
  assert.equal(built.metadata.protocolFeeSompi, "0");
  assert.equal(built.metadata.receiptOutputIndex, -1);
  assert.equal(built.metadata.ticketInputIndex, 2);
  assert.equal(built.metadata.ticketRefundIndex, 4);
  assert.equal(BigInt(json.outputs[4].value), f.ticket.entry.amount);
  assert.deepEqual(built.signInputs, [{ index: 3, sighashType: 1 }]);
  const signed = signBuyerTicketBuild(built);
  assertSignedPriorityFee(kw, built, signed);
  const mass = engine.protocol.calculateToccataV1NonContextualMass(signed,
    "fee-market ticket buyer group");
  const storage = engine.protocol.calculateToccataStorageMass(signed,
    "fee-market ticket buyer group");
  assert(mass.computeMass <= 450000n);
  assert(mass.transientMass <= 900000n);
  assert(storage <= 450000n);
});

test("fee-market buyer group burns one ticket and preserves per-fill creator fees above consolidation target", async () => {
  const f = buyAskFixture(5n, { useTicket: true, creatorFeeBps: 100 });
  const secondEntry = { ...f.askEntry,
    outpoint: { transactionId: "1c".repeat(32), index: 0 } };
  const secondAsk = { ...f.askUtxo, txidHex: secondEntry.outpoint.transactionId };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries:
        addresses.flatMap(address => address === wallet ? [f.fundingEntry] :
          address === f.ticket.utxo.address ? [f.ticket.entry] :
            [f.askEntry, secondEntry]) }) }) });
  f.request.request.builderKey = "kcc20fee.buy-two-asks";
  f.request.request.params.asks = [f.askUtxo, secondAsk];
  const built = await engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.fillCount, 2);
  assert.equal(built.submitTransactionSupported, true);
  assert.equal(json.inputs[1].computeBudget, 600);
  assert.equal(json.inputs[2].computeBudget, 300);
  assert.equal(built.metadata.protocolFeeSompi, "0");
  assert.equal(built.metadata.creatorFeeSompi, "100000000");
  assert.equal(built.metadata.receiptOutputIndex, 4);
  assert.equal(BigInt(json.outputs[4].value), 100000000n);
  assert.equal(built.metadata.ticketInputIndex, 2);
  assert.equal(built.metadata.ticketRefundIndex, 5);
  assert.equal(BigInt(json.outputs[5].value), f.ticket.entry.amount);
  assert.deepEqual(built.signInputs, [{ index: 3, sighashType: 1 }]);
  const signed = signBuyerTicketBuild(built);
  assertSignedPriorityFee(kw, built, signed);
  const mass = engine.protocol.calculateToccataV1NonContextualMass(signed,
    "fee-market ticket buyer group");
  const storage = engine.protocol.calculateToccataStorageMass(signed,
    "fee-market ticket buyer group");
  assert(mass.computeMass > 450000n);
  assert(mass.computeMass <= 500000n);
  assert(mass.transientMass <= 900000n);
  assert(storage <= 450000n);
});

test("fee-market buyer group rejects duplicate asks before selecting funding", async () => {
  const f = buyAskFixture();
  f.request.request.builderKey = "kcc20fee.buy-two-asks";
  f.request.request.params.asks = [f.askUtxo, f.askUtxo];
  await assert.rejects(f.engine.build(f.request), /same ask twice/);
});

test("fee-market partial buy preserves the seller's remaining ask deposit", async () => {
  const f = buyAskFixture(2n);
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(built.metadata.askContinuationOutputIndex, 1);
  assert.equal(built.metadata.sellerOutputIndex, 2);
  assert.equal(built.metadata.receiptOutputIndex, 3);
  assert.equal(BigInt(json.outputs[1].value), f.askEntry.amount);
  assert.equal(BigInt(json.outputs[2].value), 200000000n);
  assert.equal(BigInt(json.outputs[3].value), 50000000n);
});

test("fee-market buy rejects an ask from a different fixed policy", async () => {
  const f = buyAskFixture();
  f.askUtxo.state.feePolicy = "ff".repeat(361);
  await assert.rejects(f.engine.build(f.request), /fixed market policy/);
});

test("fee-market buy honors a covenant-owned ask's committed payout", async () => {
  const f = buyAskFixture();
  const seller = "aa".repeat(32);
  const plan = prepareKcc20FeeMarketAsk({ tokenId, marketId,
    feeTicketId: "00".repeat(32), priceScale: 1n, policy,
    wrapperProfile: "native", artifacts, owner: seller,
    ownerScheme: 3,
    payoutScriptHash: f.plan.askState.payout_script_hash,
    holderAmount: 5n, askAmount: 5n, askUnitPrice: 100000000n });
  const spk = kw.payToScriptHashScript(plan.ask.redeemScript);
  f.askEntry.scriptPublicKey = spk;
  f.askUtxo.address = kw.addressFromScriptPublicKey(spk, "testnet-10").toString();
  f.askUtxo.state = { ...plan.askState, feePolicyVersion: 1, creatorFeeBps: 0 };
  f.request.request.params.sellerPayoutAddress = f.sellerWallet;
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.equal(BigInt(json.outputs[built.metadata.sellerOutputIndex].value), 550000000n);
});

function claimFixture(party = "protocol", count = 1, accountOwnerScheme = 0, enabled = false, signedAuthority = false) {
  const authorityScript = signedAuthority ? Buffer.from(`20${owner}ac`, "hex") : Uint8Array.of(0x51);
  const escrow = artifacts.receipt;
  const parts = templateParts(escrow);
  const common = { token: tokenId, market: marketId,
    policy: "03".repeat(32), owner_scheme: 0,
    guard_template: "00".repeat(32), guard_prefix: "0", guard_suffix: "0",
    self_template: hex(parts.hash),
    self_prefix: String(parts.prefixLength), self_suffix: String(parts.suffixLength) };
  const receiptState = { ...common, role: "0",
    protocol_account: "04".repeat(32), creator_account: "05".repeat(32),
    protocol_amount: "50000000", creator_amount: "50000000",
    owner: "00".repeat(32), action_hash: "06".repeat(32), roleName: "receipt" };
  const accountId = party === "protocol" ? "04".repeat(32) : "05".repeat(32);
  const accountState = { ...common, role: "1",
    protocol_account: "00".repeat(32), creator_account: "00".repeat(32),
    protocol_amount: "0", creator_amount: "0",
    owner: accountOwnerScheme === 1
      ? hex(blake3(Buffer.from(owner, "hex")))
      : accountOwnerScheme === 2
        ? hex(blake3(Buffer.from(key.toKeypair().publicKey, "hex")))
        : accountOwnerScheme === 3
          ? String(kw.payToScriptHashScript(authorityScript).script).slice(4, 68)
          : owner,
    owner_scheme: accountOwnerScheme,
    // Exact-P2SH account authorization also requires this action-signing key.
    ...(accountOwnerScheme === 3 ? { guard_template: owner } : {}),
    action_hash: "00".repeat(32), roleName: "account" };
  const receiptScript = buildKcc20FeeEscrowScript(escrow, receiptState);
  const accountScript = buildKcc20FeeEscrowScript(escrow, accountState);
  const receiptSpk = kw.payToScriptHashScript(receiptScript.redeemScript);
  const accountSpk = kw.payToScriptHashScript(accountScript.redeemScript);
  const receiptAddress = kw.addressFromScriptPublicKey(receiptSpk, "testnet-10").toString();
  const accountAddress = kw.addressFromScriptPublicKey(accountSpk, "testnet-10").toString();
  const receiptEntries = Array.from({ length: count }, (_, index) => ({
    outpoint: { transactionId: (0x4a + index).toString(16).repeat(32), index: 0 },
    amount: 100000000n, scriptPublicKey: receiptSpk, blockDaaScore: 0n,
    isCoinbase: false, entry: { covenantId: marketId } }));
  const accountEntry = { outpoint: { transactionId: "2b".repeat(32), index: 0 },
    amount: 500000000n, scriptPublicKey: accountSpk, blockDaaScore: 0n,
    isCoinbase: false, entry: { covenantId: accountId } };
  const fundingEntry = { outpoint: { transactionId: "2c".repeat(32), index: 0 },
    amount: 500000000n, scriptPublicKey: kw.payToAddressScript(wallet),
    blockDaaScore: 0n, isCoinbase: false };
  const receipts = receiptEntries.map(entry => ({
    txidHex: entry.outpoint.transactionId, vout: 0,
    covenantIdHex: marketId, address: receiptAddress,
    scriptHashHex: receiptScript.scriptHash,
    amountSompiExact: "100000000", status: "active", spentByTxidHex: null,
    state: receiptState }));
  const account = { txidHex: accountEntry.outpoint.transactionId, vout: 0,
    covenantIdHex: accountId, address: accountAddress,
    scriptHashHex: accountScript.scriptHash,
    amountSompiExact: "500000000", status: "active", spentByTxidHex: null,
    state: accountState };
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20fee.claim", network: "testnet-10",
      owner: { walletAddress: wallet, kcc20Owner: owner },
      params: { party, marketId, contractCanonicalTokenId: tokenId,
        policyId: "03".repeat(32), protocolAccountId: "04".repeat(32),
        creatorAccountId: "05".repeat(32), receipts, account } } };
  if (enabled && accountOwnerScheme === 2) request.request.owner.publicKey = key.toKeypair().publicKey;
  const authorityEntry = { outpoint: { transactionId: "2d".repeat(32), index: 0 },
    amount: 70000000n, scriptPublicKey: kw.payToScriptHashScript(authorityScript),
    blockDaaScore: 0n, isCoinbase: false };
  if (enabled && accountOwnerScheme === 3) request.request.params.authority = {
    txidHex: authorityEntry.outpoint.transactionId, vout: 0,
    address: kw.addressFromScriptPublicKey(authorityEntry.scriptPublicKey, "testnet-10").toString(),
    redeemScriptHex: hex(authorityScript), arguments: signedAuthority ? [{ type: "signature" }] : [], computeBudget: 30,
  };
  const rpcCalls = { connect: 0, read: 0, disconnect: 0 };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    walletSigningCapabilities: { schnorr: true, ecdsa: enabled },
    artifacts: { ...artifactMap, "KCC20.placeholder.json": native,
      "ArgentKCC20.reference.json": argent },
    rpcClientFactory: () => ({
      connect: async () => { rpcCalls.connect++; },
      disconnect: async () => { rpcCalls.disconnect++; },
      getUtxosByAddresses: async ({ addresses }) => {
        rpcCalls.read++;
        return { entries: addresses.includes(wallet) ? [fundingEntry]
          : [...receiptEntries, accountEntry, ...(enabled && accountOwnerScheme === 3 ? [authorityEntry] : [])] };
      },
    }) });
  return { engine, request, receiptEntry: receiptEntries[0], receiptEntries,
    accountEntry, authorityEntry, fundingEntry, receipt: receipts[0], receipts, account, rpcCalls };
}

// Missing signing capability or authority evidence must fail before RPC.
for (const scheme of [2, 3]) {
  for (const party of ["protocol", "creator"]) {
    for (const operation of ["claim", "rotate-account"]) {
      test(`fee ${party} ${operation} rejects incomplete authority ${scheme} before RPC`, async () => {
        const f = claimFixture(party, 1, scheme);
        if (operation === "rotate-account") {
          f.request.request.builderKey = "kcc20fee.rotate-account";
          f.request.request.params = {
            contractCanonicalTokenId: tokenId, marketId,
            policyId: "03".repeat(32), accountId: f.account.covenantIdHex,
            account: f.account, newOwner: owner, newOwnerScheme: 0,
          };
        }
        const before = structuredClone(f.request);
        await assert.rejects(f.engine.build(f.request),
          /fee account|ECDSA|authority/);
        assert.deepEqual(f.rpcCalls, { connect: 0, read: 0, disconnect: 0 });
        assert.deepEqual(f.request, before);
      });
    }
  }
}

test("fee-market protocol claim preserves creator share and account principal", async () => {
  const f = claimFixture();
  const built = await f.engine.build(f.request);
  const json = JSON.parse(built.psktTransactionJson);
  assert.deepEqual(built.signInputs, [{ index: 2, sighashType: 1 }]);
  assert.equal(built.metadata.claimSompi, "50000000");
  assert.equal(built.metadata.remainderSompi, "50000000");
  assert.equal(BigInt(json.outputs[0].value), 50000000n);
  assert.equal(BigInt(json.outputs[1].value), f.accountEntry.amount);
  assert.equal(BigInt(json.outputs[2].value), 50000000n);
  assert.equal(json.outputs[1].covenant.covenantId, "04".repeat(32));
  assert.equal(json.outputs[2].covenant.covenantId, marketId);
  const signed = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  const script = built.scripts[0];
  let signature = Buffer.from(kw.createInputSignature(signed, 1, key, kw.SighashType.All), "hex");
  if (signature.length === 66 && signature[0] === 0x41) signature = signature.subarray(1);
  const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
  for (const arg of script.signatureScript.args) {
    if (arg.type === "data") args.addData(Buffer.from(arg.hex, "hex"));
    else if (arg.type === "i64") args.addI64(BigInt(arg.value));
    else if (arg.type === "byte") args.addData(Uint8Array.of(arg.value));
    else if (arg.type === "signature") args.addData(signature);
    else throw new Error(`unsupported claim argument ${arg.type}`);
  }
  signed.inputs[1].signatureScript = kw.ScriptBuilder.fromScript(
    Buffer.from(script.scriptHex, "hex"), { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(args.drain());
  signed.inputs[2].signatureScript = kw.createInputSignature(signed, 2, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, signed);
  const non = f.engine.protocol.calculateToccataV1NonContextualMass(signed, "fee-market claim");
  const storage = f.engine.protocol.calculateToccataStorageMass(signed, "fee-market claim");
  assert(non.transactionMass <= 450000n);
  assert(storage <= 450000n);
});

test("fee-market Schnorr public-key-hash account can claim and rotate", async () => {
  const f = claimFixture("protocol", 1, 1);
  const claim = await f.engine.build(f.request);
  assert.equal(claim.scripts[0].signatureScript.args.find(arg =>
    arg.type === "signature").prefixHex, owner);
  assert.equal(claim.metadata.claimSompi, "50000000");
  f.request.request.builderKey = "kcc20fee.rotate-account";
  f.request.request.params = { account: f.account,
    marketId, contractCanonicalTokenId: tokenId,
    policyId: "03".repeat(32), accountId: "04".repeat(32),
    newOwnerScheme: 0, newOwner: "aa".repeat(32) };
  const rotation = await f.engine.build(f.request);
  assert.equal(rotation.scripts[0].signatureScript.args.find(arg =>
    arg.type === "signature").prefixHex, owner);
  assert.equal(BigInt(JSON.parse(rotation.psktTransactionJson).outputs[0].value),
    f.accountEntry.amount);
});

test("fee-market hash authority rotates back to the same underlying key", async () => {
  const f = claimFixture("protocol", 1, 1);
  f.request.request.builderKey = "kcc20fee.rotate-account";
  f.request.request.params = { account: f.account,
    marketId, contractCanonicalTokenId: tokenId,
    policyId: "03".repeat(32), accountId: "04".repeat(32),
    newOwnerScheme: 0, newOwner: owner };
  const rotated = await f.engine.build(f.request);
  assert.equal(rotated.metadata.newOwnerScheme, 0);
  assert.equal(BigInt(JSON.parse(rotated.psktTransactionJson).outputs[0].value), f.accountEntry.amount);
  assert.equal(rotated.scripts[0].signatureScript.args.find(arg => arg.type === "signature").prefixHex, owner);
});

test("fee-market rotation rejects unchanged key and hash authorities", async () => {
  for (const scheme of [0, 1]) {
    const f = claimFixture("protocol", 1, scheme);
    f.request.request.builderKey = "kcc20fee.rotate-account";
    f.request.request.params = { account: f.account,
      marketId, contractCanonicalTokenId: tokenId,
      policyId: "03".repeat(32), accountId: "04".repeat(32),
      newOwnerScheme: scheme, newOwner: scheme ? hex(blake3(Buffer.from(owner, "hex"))) : owner,
      newOwnerPublicKey: owner };
    await assert.rejects(f.engine.build(f.request), /must change authority/);
  }
});

test("fee-market creator claim preserves protocol share", async () => {
  const f = claimFixture("creator");
  const built = await f.engine.build(f.request);
  assert.equal(built.metadata.claimSompi, "50000000");
  assert.equal(built.metadata.remainderSompi, "50000000");
  assert.equal(built.metadata.accountId, "05".repeat(32));
});

test("fee-market claims one through five receipts without spending principal", async () => {
  for (const count of [1, 2, 3, 4, 5]) {
    const f = claimFixture("protocol", count);
    const built = await f.engine.build(f.request);
    const json = JSON.parse(built.psktTransactionJson);
    assert.equal(built.metadata.receiptCount, count);
    assert.equal(built.metadata.claimSompi, String(count * 50000000));
    assert.equal(built.metadata.remainderSompi, String(count * 50000000));
    assert.equal(BigInt(json.outputs[1].value), f.accountEntry.amount);
    assert.deepEqual(built.signInputs, [{ index: count + 1, sighashType: 1 }]);
  }
});

test("fee-market account rotation preserves principal and changes only its authority", async () => {
  for (const next of [
    { newOwnerScheme: 0, newOwner: "aa".repeat(32) },
    { newOwnerScheme: 1, newOwner: hex(blake3(Buffer.from(owner, "hex"))),
      newOwnerPublicKey: owner },
    { newOwnerScheme: 2,
      newOwner: hex(blake3(Buffer.from(key.toKeypair().publicKey, "hex"))),
      newOwnerPublicKey: key.toKeypair().publicKey },
    { newOwnerScheme: 3,
      newOwner: String(kw.payToScriptHashScript(Uint8Array.of(0x51)).script).slice(4, 68),
      newOwnerP2shRedeemScriptHex: "51",
      newGuardTemplate: "bb".repeat(32) },
    { newOwnerScheme: 4, newOwner: "aa".repeat(32),
      newGuardTemplate: "bb".repeat(32), newGuardPrefix: "1", newGuardSuffix: "2" },
  ]) {
    const f = claimFixture();
    f.request.request.builderKey = "kcc20fee.rotate-account";
    f.request.request.params = { account: f.account,
      marketId, contractCanonicalTokenId: tokenId,
      policyId: "03".repeat(32), accountId: "04".repeat(32), ...next };
    const built = await f.engine.build(f.request);
    const json = JSON.parse(built.psktTransactionJson);
    assert.equal(built.metadata.newOwnerScheme, next.newOwnerScheme);
    assert.equal(BigInt(json.outputs[0].value), f.accountEntry.amount);
    assert.equal(json.outputs[0].covenant.covenantId, "04".repeat(32));
    assert.deepEqual(built.signInputs, [{ index: 1, sighashType: 1 }]);
    assert.equal(built.metadata.transfersAllUnclaimedEntitlements, true);
  }
});

test("fee-market rotation rejects a mismatched new key or P2SH program", async () => {
  for (const next of [
    { newOwnerScheme: 1, newOwner: "aa".repeat(32), newOwnerPublicKey: owner },
    { newOwnerScheme: 2, newOwner: "aa".repeat(32),
      newOwnerPublicKey: key.toKeypair().publicKey },
    { newOwnerScheme: 3, newOwner: "aa".repeat(32),
      newOwnerP2shRedeemScriptHex: "51", newGuardTemplate: "bb".repeat(32) },
  ]) {
    const f = claimFixture();
    f.request.request.builderKey = "kcc20fee.rotate-account";
    f.request.request.params = { account: f.account,
      marketId, contractCanonicalTokenId: tokenId,
      policyId: "03".repeat(32), accountId: "04".repeat(32), ...next };
    await assert.rejects(f.engine.build(f.request), /does not match/);
  }
});


const importedEvidence = [];
function signImported(built) {
  const tx = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  for (const hint of built.scripts) {
    let sig = kw.createInputSignature(tx, hint.inputIndex, key, kw.SighashType.All);
    if (sig.length === 132 && sig.startsWith("41")) sig = sig.slice(2);
    const args = new kw.ScriptBuilder({ flags: { covenantsEnabled: true } });
    if (hint.signatureScript.mode === "signature-first-args") args.addData(Buffer.from(sig, "hex"));
    for (const a of hint.signatureScript.args) {
      if (a.type === "data") args.addData(Buffer.from(a.hex, "hex"));
      else if (a.type === "i64") args.addI64(BigInt(a.value));
      else if (a.type === "byte") args.addData(Uint8Array.of(a.value));
      else if (a.type === "signature") args.addData(Buffer.from((a.prefixHex || "") + sig, "hex"));
      else throw Error(a.type);
    }
    tx.inputs[hint.inputIndex].signatureScript = kw.ScriptBuilder.fromScript(
      Buffer.from(hint.scriptHex, "hex"), { flags: { covenantsEnabled: true } })
      .encodePayToScriptHashSignatureScript(args.drain());
  }
  for (const h of built.signInputs) tx.inputs[h.index].signatureScript = kw.createInputSignature(tx, h.index, key, kw.SighashType.All);
  assertSignedPriorityFee(kw, built, tx);
  return tx;
}
for (const direction of ["wrap", "unwrap"]) for (const amount of [5n, 10n]) {
  test(`Argent fee market signed ${direction} ${amount} preserves native and market lineages`, async () => {
    const f = direction === "wrap" ? fixture(10n, amount, policy, null, "argent") : unwrapFixture(amount, 0, "argent");
    const built = await f.engine.build(f.request), tx = signImported(built), j = JSON.parse(tx.serializeToSafeJSON());
    const mass = f.engine.protocol.calculateToccataV1NonContextualMass(tx, "Argent fee " + direction);
    assert(mass.computeMass <= 450000n); assert(mass.transientMass <= 900000n);
    assert(f.engine.protocol.calculateToccataStorageMass(tx, "Argent fee " + direction) <= 450000n);
    assert.equal(j.outputs[0].covenant.covenantId, tokenId);
    assert.equal(j.outputs[built.metadata.wrapperOutputIndex].covenant.covenantId, marketId);
    if (direction === "wrap") {
      assert.equal(j.outputs[1].covenant.covenantId, marketId);
      assert.equal(built.metadata.tokenAmount, String(amount));
      assert.equal(built.metadata.remainingTokenAmount, String(10n - amount));
    } else if (amount === 10n) assert.equal(j.outputs[built.metadata.refundIndex].value, "50000000");
    importedEvidence.push({ name: `argent-fee-${direction}-${amount}`, profileId: "argent-fee",
      count: direction === "wrap" ? 2 : 3,
      covenantIds: direction === "wrap" ? [tokenId, marketId, null] : [marketId, tokenId, marketId, null],
      signedTransaction: j, built: { metadata: { covenantId: marketId } } });
    if (process.env.ARGENT_FEE_EVIDENCE) {
      mkdirSync(process.env.ARGENT_FEE_EVIDENCE, { recursive: true });
      writeFileSync(process.env.ARGENT_FEE_EVIDENCE + "/argent-fee-transactions.json", JSON.stringify(importedEvidence, null, 2));
    }
  });
}
test("Argent fee market rejects a native wrapper substituted for its bound profile", async () => {
  const f = fixture(10n, 5n, policy, null, "argent"), nativeFixture = fixture();
  f.request.request.params.wrapperUtxo = nativeFixture.wrapperUtxo;
  await assert.rejects(() => f.engine.build(f.request), /wrapper address/);
});

function recordImported(f, built, name, ids) {
  const tx = signImported(built), j = JSON.parse(tx.serializeToSafeJSON());
  const mass = f.engine.protocol.calculateToccataV1NonContextualMass(tx, name);
  assert(mass.computeMass <= 450000n); assert(mass.transientMass <= 900000n);
  assert(f.engine.protocol.calculateToccataStorageMass(tx, name) <= 450000n);
  importedEvidence.push({ name, profileId: "argent-fee", count: ids.length - 1,
    covenantIds: ids, signedTransaction: j, built: { metadata: { covenantId: marketId } } });
  if (process.env.ARGENT_FEE_EVIDENCE) writeFileSync(process.env.ARGENT_FEE_EVIDENCE + "/argent-fee-transactions.json", JSON.stringify(importedEvidence, null, 2));
  return j;
}
for (const cancel of [false, true]) test(`Argent fee ask ${cancel ? "cancel" : "create"} preserves bound wrapper and deposits`, async () => {
  const f = unwrapFixture(10n, 0, "argent");
  const plan = prepareKcc20FeeMarketAsk({ tokenId, marketId, feeTicketId: "00".repeat(32),
    priceScale: 1n, policy, wrapperProfile: "argent", artifacts, owner, ownerScheme: 0,
    payoutScriptHash: f.holder.holderState.payout_script_hash,
    holderAmount: 10n, askAmount: 10n, askUnitPrice: 100000000n });
  if (cancel) {
    f.wrappedEntry.scriptPublicKey = kw.payToScriptHashScript(plan.ask.redeemScript);
    f.wrappedUtxo.address = kw.addressFromScriptPublicKey(f.wrappedEntry.scriptPublicKey, "testnet-10").toString();
    f.wrappedUtxo.state = plan.askState;
  }
  f.request.request.builderKey = cancel ? "kcc20fee.cancel-ask" : "kcc20fee.create-ask";
  f.request.request.params = { ...f.request.request.params, holderUtxo: f.wrappedUtxo,
    askUtxo: f.wrappedUtxo, askAmount: "10", askUnitPriceSompi: "100000000" };
  const built = await f.engine.build(f.request);
  const j = recordImported(f, built, "argent-ask-" + cancel, [marketId, null]);
  assert.equal(j.outputs[0].value, "50000000");
});
for (const cancel of [false, true]) test(`Argent fee bid ${cancel ? "cancel" : "create"} preserves bound wrapper and deposit refund`, async () => {
  const f = bidFixture("argent");
  if (cancel) {
    const plan = prepareKcc20FeeMarketBid({ tokenId, marketId, feeTicketId: "00".repeat(32),
      priceScale: 1n, policy, wrapperProfile: "argent", artifacts, rootOwner: owner,
      rootOwnerScheme: 0, rootPayoutScriptHash: f.binding.rootState.payout_script_hash,
      buyer: owner, buyerScheme: 0, buyerPayoutScriptHash: f.binding.rootState.payout_script_hash,
      bidAmount: 5n, bidUnitPrice: 100000000n });
    f.rootEntry.amount = 700000000n;
    f.rootEntry.scriptPublicKey = kw.payToScriptHashScript(plan.bid.redeemScript);
    f.rootUtxo.address = kw.addressFromScriptPublicKey(f.rootEntry.scriptPublicKey, "testnet-10").toString();
    f.rootUtxo.amountSompiExact = "700000000"; f.rootUtxo.state = plan.bidState;
    f.request.request.builderKey = "kcc20fee.cancel-bid";
    f.request.request.params.bidUtxo = f.rootUtxo;
  }
  const built = await f.engine.build(f.request);
  const j = recordImported(f, built, "argent-bid-" + cancel, [marketId, null]);
  assert.equal(j.outputs[0].value, "700000000");
});
for (const fill of [3n,5n]) test(`Argent fee buy ${fill} uses bound wrapper and one protocol receipt`, async () => {
  const f = buyAskFixture(fill, { wrapperProfile: "argent" });
  const built = await f.engine.build(f.request);
  const j = recordImported(f, built, "argent-buy-" + fill, [marketId, null]);
  assert.equal(built.metadata.protocolFeeSompi, "50000000");
  assert.equal(built.metadata.creatorFeeSompi, "0");
  assert.equal(j.outputs[built.metadata.receiptOutputIndex].value, "50000000");
});

for (const useTicket of [false,true]) test(`Argent two-ask group ticket=${useTicket} retains one grouped fee obligation`, async () => {
  const f = buyAskFixture(5n,{wrapperProfile:"argent",useTicket});
  const secondEntry={...f.askEntry,outpoint:{transactionId:"1c".repeat(32),index:0}};
  const secondAsk={...f.askUtxo,txidHex:secondEntry.outpoint.transactionId};
  f.engine=createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(),wasm:kw,artifacts:artifactMap,
    rpcClientFactory:()=>({connect:async()=>{},disconnect:async()=>{},getUtxosByAddresses:async({addresses})=>({entries:addresses.flatMap(a=>a===wallet?[f.fundingEntry]:a===f.ticket?.utxo.address?[f.ticket.entry]:[f.askEntry,secondEntry])})})});
  f.request.request.builderKey="kcc20fee.buy-two-asks";f.request.request.params.asks=[f.askUtxo,secondAsk];
  const built=await f.engine.build(f.request);
  const ids=[marketId,marketId];if(useTicket)ids.push("06".repeat(32));ids.push(null);
  recordImported(f,built,"argent-two-asks-"+useTicket,ids);
  assert.equal(built.metadata.protocolFeeSompi,useTicket?"0":"100000000");
});

for (const rate of [0, 100, 500]) {
  test(`V2 wrap with ${rate} creator bps builds without creator metadata or signature`, async () => {
    const feePolicy = { ...policy, creatorFeeBps: rate,
      creatorAccountId: rate ? "07".repeat(32) : "00".repeat(32) };
    const f = fixture(10n, 5n, feePolicy, null, "native", 2);
    const built = await f.engine.build(f.request);
    assert.equal(built.metadata.policyId, f.request.request.params.policyId);
    assert.equal(built.scripts.length, 1); // token holder signature, no creator signer
    assert.equal(built.scripts[0].inputIndex, 0);
    const wrapAbi = wrapperV2.abi.find(entry => entry.name === "wrap");
    assert.equal(wrapAbi.inputs.some(input => /creator|consent/i.test(input.name)), false);
    f.request.request.params.wrapperVersion = 1;
    await assert.rejects(f.engine.build(f.request)); // cannot reinterpret a V2 input as V1
  });
}

test("V2 holders select their bound wrapper for asks without a caller version hint", async () => {
  const f = unwrapFixture(10n, 100, "native", 2);
  delete f.request.request.params.wrapperVersion;
  f.request.request.builderKey = "kcc20fee.create-ask";
  Object.assign(f.request.request.params, { holderUtxo: f.wrappedUtxo,
    askAmount: "5", askUnitPriceSompi: "100000000" });
  const built = await f.engine.build(f.request);
  assert.equal(built.metadata.grossSompi, "500000000");
  f.request.request.params.wrapperVersion = 1;
  await assert.rejects(f.engine.build(f.request), /bound wrapper/);
});
test("V2 holder consolidation selects its bound wrapper automatically", async () => {
  const f = mergeFixture(3, 2);
  const built = await f.engine.build(f.request);
  assert.equal(built.scripts.length, 3);
});
for (const amount of [5n, 10n]) {
  test(`V2 unwrap ${amount} requires no creator approval and preserves the bound reserve`, async () => {
    const f = unwrapFixture(amount, 100, "native", 2);
    const built = await f.engine.build(f.request);
    assert.equal(built.metadata.policyId, f.request.request.params.policyId);
  });
}

for (const scheme of [2, 3]) for (const party of ["protocol", "creator"]) {
  for (const operation of ["claim", "rotate-account"]) {
    test(`fee ${party} ${operation} builds authority ${scheme}`, async () => {
      const f = claimFixture(party, 1, scheme, true);
      if (operation === "rotate-account") {
        f.request.request.builderKey = "kcc20fee.rotate-account";
        f.request.request.params = { ...f.request.request.params,
          accountId: f.account.covenantIdHex, newOwner: owner, newOwnerScheme: 0 };
      }
      const built = await f.engine.build(f.request);
      const json = JSON.parse(built.psktTransactionJson);
      const hint = built.scripts[0];
      const sig = hint.signatureScript.args.find(a => a.type === "signature");
      assert.equal(hint.signatureAlgorithm, scheme === 2 ? "ecdsa" : "schnorr");
      assert.equal(sig.prefixHex, scheme === 2 ? key.toKeypair().publicKey
        : (operation === "claim" ? "02" : "01"));
      assert.equal(json.outputs[operation === "claim" ? 1 : 0].value, "500000000");
      if (scheme === 3) {
        assert.equal(json.outputs[built.metadata.authorityOutputIndex].value, "70000000");
        assert.equal(json.inputs[built.metadata.authorityInputIndex].signatureScript, "0151");
      }
    });
  }
}

const authorityEvidence = [];
function recordAuthority(f, built, tx, name, extra = {}) {
  const json = JSON.parse(tx.serializeToSafeJSON());
  authorityEvidence.push({ name, profileId: "fee-account-authority", count: json.inputs.length - 1,
    covenantIds: json.inputs.map(i => i.transactionId === f.account.txidHex && i.index === f.account.vout ? f.account.covenantIdHex
      : f.receipts.some(r => r.txidHex === i.transactionId && r.vout === i.index) ? marketId : null),
    signedTransaction: json, built: { metadata: { covenantId: marketId } },
    signingHashes: json.inputs.map((_, i) => ({ schnorr: hex(feeSigningHash(kw, tx, i)), ecdsa: hex(feeSigningHash(kw, tx, i, true)) })),
    ...extra });
  // Reused parent txids do not make funding/authority outputs covenant receipts.
  assert.equal(authorityEvidence.at(-1).covenantIds[built.signInputs[0].index], null);
  if (built.metadata.authorityInputIndex >= 0)
    assert.equal(authorityEvidence.at(-1).covenantIds[built.metadata.authorityInputIndex], null);
  if (process.env.RECIPIENT_EVIDENCE) {
    mkdirSync(process.env.RECIPIENT_EVIDENCE, { recursive: true });
    writeFileSync(process.env.RECIPIENT_EVIDENCE + "/authority-transactions.json", JSON.stringify(authorityEvidence, null, 2));
  }
}
for (const scheme of [2, 3]) for (const party of ["protocol", "creator"]) {
  for (const count of [1, 2, 3, 4, 5]) {
    test(`signed fee authority ${scheme} ${party} claim ${count}`, async () => {
      const f = claimFixture(party, count, scheme, true, true);
      const built = await f.engine.build(f.request);
      const tx = signFeeAuthorityBuild(kw, built, key);
      const json = JSON.parse(tx.serializeToSafeJSON());
      const mass = f.engine.protocol.calculateToccataV1NonContextualMass(tx, "authority claim");
      const storage = f.engine.protocol.calculateToccataStorageMass(tx, "authority claim");
      assert(mass.computeMass <= 450000n && mass.transientMass <= 900000n && storage <= 450000n);
      assert.equal(BigInt(json.outputs[0].value), BigInt(count) * 50000000n);
      assert.equal(BigInt(json.outputs[2].value), BigInt(count) * 50000000n);
      assert.equal(BigInt(json.outputs[1].value), f.accountEntry.amount);
      const total = f.accountEntry.amount + f.fundingEntry.amount + BigInt(count) * 100000000n + (scheme === 3 ? f.authorityEntry.amount : 0n);
      assert(total - json.outputs.reduce((s, o) => s + BigInt(o.value), 0n) >= mass.transactionMass * 100n);
      const name = `authority-${scheme}-${party}-${count}`;
      recordAuthority(f, built, tx, name);
      if (count === 1) {
        const diverted = signFeeAuthorityBuild(kw, built, key, tx => { tx.outputs[2].scriptPublicKey = kw.payToAddressScript(wallet); });
        recordAuthority(f, built, diverted, name + "-diverted-other-share", { expectFailure: true, expectedFailureInputs: [0] });
        const bad = signFeeAuthorityBuild(kw, built, key, () => {}, (w, hint) => {
          if (hint.inputIndex !== count) return w;
          const b = Buffer.from(w); b[scheme === 2 ? 33 : 1] ^= 1; return b;
        });
        recordAuthority(f, built, bad, name + "-invalid-account-signature", { expectFailure: true, expectedFailureInputs: [count] });
        if (scheme === 3) {
          const wrongIndex = signFeeAuthorityBuild(kw, built, key, () => {}, (w, hint) => {
            if (hint.inputIndex !== count) return w;
            const b = Buffer.from(w); b[0] = built.signInputs[0].index; return b;
          });
          recordAuthority(f, built, wrongIndex, name + "-wrong-authority-index", { expectFailure: true, expectedFailureInputs: [count] });
          const diverted = signFeeAuthorityBuild(kw, built, key);
          diverted.outputs[built.metadata.authorityOutputIndex].value = f.authorityEntry.amount - 1n;
          recordAuthority(f, built, diverted, name + "-changed-authority-principal", { expectFailure: true,
            expectedFailureInputs: [count, built.metadata.authorityInputIndex, built.signInputs[0].index] });
          const wrongSourceJson = JSON.parse(tx.serializeToSafeJSON());
          wrongSourceJson.inputs[built.metadata.authorityInputIndex].utxo.scriptPublicKey =
            "0000" + String(kw.payToScriptHashScript(Uint8Array.of(0x51)).script);
          const wrongSource = kw.Transaction.deserializeFromSafeJSON(JSON.stringify(wrongSourceJson));
          recordAuthority(f, built, wrongSource, name + "-changed-authority-source", { expectFailure: true,
            expectedFailureInputs: [count, built.metadata.authorityInputIndex] });
        }
      }
    });
  }
  test(`signed fee authority ${scheme} ${party} rotates back`, async () => {
    const f = claimFixture(party, 1, scheme, true, true);
    f.request.request.builderKey = "kcc20fee.rotate-account";
    f.request.request.params = { ...f.request.request.params, accountId: f.account.covenantIdHex, newOwnerScheme: 0, newOwner: owner };
    const built = await f.engine.build(f.request), tx = signFeeAuthorityBuild(kw, built, key);
    const j = JSON.parse(tx.serializeToSafeJSON());
    assert.equal(BigInt(j.outputs[0].value), f.accountEntry.amount);
    const mass = f.engine.protocol.calculateToccataV1NonContextualMass(tx, "authority rotation");
    assert(mass.computeMass <= 450000n && mass.transientMass <= 900000n);
    assert(f.engine.protocol.calculateToccataStorageMass(tx, "authority rotation") <= 450000n);
    recordAuthority(f, built, tx, `authority-${scheme}-${party}-rotate`);
    const bad = signFeeAuthorityBuild(kw, built, key, () => {}, (w, hint) => {
      if (hint.inputIndex !== 0) return w;
      const b = Buffer.from(w); b[b.length - 3] ^= 1; return b;
    });
    recordAuthority(f, built, bad, `authority-${scheme}-${party}-unauthorized-rotate`, { expectFailure: true, expectedFailureInputs: [0] });
  });
}
for (const [name, mutate, early] of [
  ["wrong authority script", f => { f.request.request.params.authority.redeemScriptHex = "52"; }, true],
  ["wrong action key", f => { f.account.state.guard_template = "ff".repeat(32); }, true],
  ["missing authority", f => { f.authorityEntry.outpoint.transactionId = "ff".repeat(32); }, false],
  ["wrong live program", f => { f.authorityEntry.scriptPublicKey = kw.payToAddressScript(wallet); }, false],
  ["lineage authority", f => { f.authorityEntry.covenantId = marketId; }, false],
  ["oversized budget", f => { f.request.request.params.authority.computeBudget = 65535; }, true],
  ["duplicate signature slots", f => { f.request.request.params.authority.arguments = [{type:"signature"},{type:"signature"}]; }, true],
]) test(`P2SH rejects ${name}`, async () => {
  const f = claimFixture("creator", 1, 3, true); mutate(f);
  await assert.rejects(f.engine.build(f.request));
  if (early) assert.equal(f.rpcCalls.connect, 0);
});
for (const invalid of ["04" + owner, "02" + "ff".repeat(32), "03"]) test(`ECDSA rejects invalid account key ${invalid.slice(0, 8)}`, async () => {
  const f = claimFixture("creator", 1, 2, true); f.request.request.owner.publicKey = invalid;
  await assert.rejects(f.engine.build(f.request), /ECDSA/); assert.equal(f.rpcCalls.connect, 0);
});

for (const scheme of [2, 3]) for (const first of ["protocol", "creator"]) {
  test(`authority ${scheme} sequential ${first} then opposing claim`, async () => {
    const a = claimFixture(first, 1, scheme, true, true);
    const builtA = await a.engine.build(a.request), txA = signFeeAuthorityBuild(kw, builtA, key);
    const j = JSON.parse(txA.serializeToSafeJSON());
    const second = first === "protocol" ? "creator" : "protocol";
    const b = claimFixture(second, 1, scheme, true, true);
    b.accountEntry.outpoint.transactionId = "7b".repeat(32);
    b.account.txidHex = b.accountEntry.outpoint.transactionId;
    b.receipt.state[first + "_amount"] = "0";
    b.receipt.state.action_hash = "00".repeat(32);
    const remainder = buildKcc20FeeEscrowScript(artifacts.receipt, b.receipt.state);
    assert.equal(j.outputs[2].scriptPublicKey, "0000" + String(kw.payToScriptHashScript(remainder.redeemScript).script));
    b.receiptEntry.outpoint = { transactionId: txA.id, index: 2 };
    b.receiptEntry.amount = 50000000n;
    b.receiptEntry.scriptPublicKey = kw.payToScriptHashScript(remainder.redeemScript);
    Object.assign(b.receipt, { txidHex: txA.id, vout: 2, amountSompiExact: "50000000",
      scriptHashHex: remainder.scriptHash,
      address: kw.addressFromScriptPublicKey(b.receiptEntry.scriptPublicKey, "testnet-10").toString() });
    b.fundingEntry.outpoint = { transactionId: txA.id, index: j.outputs.length - 1 };
    b.fundingEntry.amount = BigInt(j.outputs.at(-1).value);
    if (scheme === 3) {
      b.authorityEntry.outpoint = { transactionId: txA.id, index: builtA.metadata.authorityOutputIndex };
      Object.assign(b.request.request.params.authority, { txidHex: txA.id, vout: builtA.metadata.authorityOutputIndex });
    }
    const builtB = await b.engine.build(b.request), txB = signFeeAuthorityBuild(kw, builtB, key);
    assert.equal(builtB.metadata.remainderOutputIndex, -1);
    assert.equal(builtB.metadata.remainderSompi, "0");
    assert.equal(builtB.metadata.claimSompi, "50000000");
    recordAuthority(a, builtA, txA, `authority-${scheme}-${first}-first`);
    recordAuthority(b, builtB, txB, `authority-${scheme}-${second}-second`);
  });
}

const groupedPartialEvidence = [];
function partialGroupFixture(fills, options = {}) {
  const f = buyAskFixture(5n, options);
  const secondEntry = { ...f.askEntry, outpoint: { transactionId: '1c'.repeat(32), index: 0 } };
  const secondAsk = { ...f.askUtxo, txidHex: secondEntry.outpoint.transactionId };
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw,
    artifacts: { ...artifactMap, 'KCC20.placeholder.json': native, 'ArgentKCC20.reference.json': argent },
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {},
      getUtxosByAddresses: async ({ addresses }) => ({ entries: addresses.flatMap(address =>
        address === wallet ? [f.fundingEntry] : address === f.ticket?.utxo.address ? [f.ticket.entry] : [f.askEntry, secondEntry]) }) }) });
  f.request.request.builderKey = 'kcc20fee.buy-two-asks-v2';
  f.request.request.params.asks = [f.askUtxo, secondAsk];
  f.request.request.params.fillAmounts = fills.map(String);
  f.request.request.params.tokenAmount = fills.reduce((s,n) => s + n, 0n).toString();
  return { ...f, engine, secondEntry, secondAsk };
}

for (const fills of [[5n,5n],[5n,2n],[2n,5n],[2n,3n]]) {
  for (const useTicket of [false,true]) for (const creatorFeeBps of [0,100,500]) {
    test(`partial group v2 ${fills} ticket=${useTicket} creator=${creatorFeeBps}`, async () => {
      const f = partialGroupFixture(fills, { useTicket, creatorFeeBps });
      const built = await f.engine.build(f.request);
      const tx = JSON.parse(built.psktTransactionJson);
      let out = 0;
      for (let i=0;i<2;i++) {
        const holder = tx.outputs[out++];
        assert.equal(holder.covenant.authorizingInput, i);
        assert.equal(BigInt(holder.value), 50000000n);
        if (fills[i]<5n) {
          const continuation = tx.outputs[out++];
          assert.equal(BigInt(continuation.value), f.askEntry.amount);
          assert.equal(continuation.covenant.authorizingInput, i);
          const expected = prepareKcc20FeeMarketAsk({ tokenId, marketId,
            feeTicketId:f.request.request.params.feeTicketId, priceScale:1n,
            policy:f.marketPolicy, wrapperProfile:'native', artifacts,
            owner:f.askUtxo.state.owner, ownerScheme:0,
            payoutScriptHash:f.askUtxo.state.payout_script_hash,
            holderAmount:5n-fills[i],askAmount:5n-fills[i],askUnitPrice:100000000n });
          assert.equal(continuation.scriptPublicKey, '0000'+expected.ask.scriptPublicKey.scriptHex);
        }
        assert.equal(BigInt(tx.outputs[out++].value), fills[i]*100000000n+(fills[i]===5n?f.askEntry.amount:0n));
      }
      assert.equal(built.metadata.tokenAmount, fills.reduce((s,n)=>s+n,0n).toString());
      assert.equal(built.metadata.protocolFeeSompi,useTicket?'0':'100000000');
      assert.equal(built.metadata.creatorFeeSompi,creatorFeeBps?'100000000':'0');
      const signed = signBuyerTicketBuild(built);
      assertSignedPriorityFee(kw,built,signed);
      if (process.env.GROUPED_PARTIAL_EVIDENCE) {
        groupedPartialEvidence.push({name:`partial-${fills}-${useTicket}-${creatorFeeBps}`,
          profileId:'grouped-partial',count:2,
          covenantIds:[marketId,marketId,...(useTicket?[f.request.request.params.feeTicketId]:[]),null],
          signedTransaction:JSON.parse(signed.serializeToSafeJSON()),built:{metadata:{covenantId:marketId}}});
        mkdirSync(process.env.GROUPED_PARTIAL_EVIDENCE,{recursive:true});
        writeFileSync(process.env.GROUPED_PARTIAL_EVIDENCE+'/grouped-partial-transactions.json',JSON.stringify(groupedPartialEvidence,null,2));
      }
      const mass = f.engine.protocol.calculateToccataV1NonContextualMass(signed,'partial group');
      assert(mass.computeMass<=500000n);
      assert(mass.transientMass<=1000000n);
      assert(f.engine.protocol.calculateToccataStorageMass(signed,'partial group')<=500000n);
    });
  }
}

test('partial group v2 rejects missing, excessive and mismatched fill amounts', async () => {
  for(const mutation of [p=>delete p.fillAmounts,p=>p.fillAmounts=['6','2'],p=>p.fillAmounts=['0','2'],p=>p.tokenAmount='8',p=>p.fillAmounts=['2']]) {
    const f=partialGroupFixture([2n,3n]);mutation(f.request.request.params);
    await assert.rejects(f.engine.build(f.request),/fill|amount|total/i);
  }
});


test('legacy buyer key rejects explicit partial amounts instead of overbuying', async()=>{
  const f=partialGroupFixture([2n,3n]);f.request.request.builderKey='kcc20fee.buy-two-asks';
  await assert.rejects(f.engine.build(f.request),/require buyer group v2/);
});


test('partial group v2 isolates different sellers, prices and native deposits',async()=>{
  const f=partialGroupFixture([5n,2n],{creatorFeeBps:100});
  const other=new kw.PrivateKey('09'.padStart(64,'0'));
  const otherOwner=other.toKeypair().xOnlyPublicKey.toString();
  const spk=kw.payToAddressScript(other.toAddress('testnet-10').toString());
  const script=Buffer.from(String(spk.script),'hex'),bytes=Buffer.alloc(11+script.length);
  bytes[0]=0xe3;bytes.writeUInt16LE(Number(spk.version),1);bytes.writeBigUInt64LE(BigInt(script.length),3);script.copy(bytes,11);
  const ask=prepareKcc20FeeMarketAsk({tokenId,marketId,feeTicketId:f.request.request.params.feeTicketId,
    priceScale:1n,policy:f.marketPolicy,wrapperProfile:'native',artifacts,owner:otherOwner,
    ownerScheme:0,payoutScriptHash:hex(blake3(bytes)),holderAmount:5n,askAmount:5n,askUnitPrice:300000000n});
  const askSpk=kw.payToScriptHashScript(ask.ask.redeemScript);
  Object.assign(f.secondEntry,{amount:125000000n,scriptPublicKey:askSpk});
  Object.assign(f.secondAsk,{amountSompiExact:'125000000',address:kw.addressFromScriptPublicKey(askSpk,'testnet-10').toString(),state:ask.askState});
  const built=await f.engine.build(f.request),tx=signBuyerTicketBuild(built),j=JSON.parse(tx.serializeToSafeJSON());
  assert.equal(j.outputs[1].value,'550000000');
  assert.equal(j.outputs[3].value,'125000000');
  assert.equal(j.outputs[4].value,'600000000');
  assert.equal(j.outputs[4].scriptPublicKey,'0000'+String(spk.script));
  if(process.env.GROUPED_PARTIAL_EVIDENCE){groupedPartialEvidence.push({name:'different-sellers-prices-deposits',profileId:'grouped-partial',count:2,covenantIds:[marketId,marketId,null],signedTransaction:j,built:{metadata:{covenantId:marketId}}});writeFileSync(process.env.GROUPED_PARTIAL_EVIDENCE+'/grouped-partial-transactions.json',JSON.stringify(groupedPartialEvidence,null,2));}
});

test('partial group v2 consensus rejects diverted continuation deposits',async()=>{
  const f=partialGroupFixture([5n,2n]);const built=await f.engine.build(f.request);
  const j=JSON.parse(built.psktTransactionJson),layout=built.metadata.outputLayout[1];
  j.outputs[layout.continuationOutput].value=String(BigInt(j.outputs[layout.continuationOutput].value)-1n);
  j.outputs[layout.sellerOutput].value=String(BigInt(j.outputs[layout.sellerOutput].value)+1n);
  const tx=signBuyerTicketBuild({...built,psktTransactionJson:JSON.stringify(j)});
  if(process.env.GROUPED_PARTIAL_EVIDENCE){groupedPartialEvidence.push({name:'reject-diverted-continuation-deposit',profileId:'grouped-partial',count:2,covenantIds:[marketId,marketId,null],expectFailure:true,expectedFailureInputs:[0],signedTransaction:JSON.parse(tx.serializeToSafeJSON()),built:{metadata:{covenantId:marketId}}});writeFileSync(process.env.GROUPED_PARTIAL_EVIDENCE+'/grouped-partial-transactions.json',JSON.stringify(groupedPartialEvidence,null,2));}
});

test('fee-market wrap retains authenticated artifacts when the provider mutates during RPC', async () => {
  const f = fixture();
  const expected = await f.engine.build(f.request);
  const supplied = structuredClone({ ...artifactMap, 'ArgentKCC20.reference.json': argent,
    ...Object.fromEntries(['', 'Previous.'].map(prefix => [prefix + 'KCC20.placeholder.json', JSON.parse(readFileSync(new URL(`../artifacts/${prefix}KCC20.placeholder.json`, import.meta.url)))])) });
  let mutated = false;
  const engine = createKcc20PsktBuilderEngine({ ...dynamicFeeOptions(), wasm: kw, artifacts: supplied,
    rpcClientFactory: () => ({ connect: async () => {}, disconnect: async () => {}, getUtxosByAddresses: async ({ addresses }) => {
      if (!mutated) {
        mutated = true;
        for (const role of ['KCC20OrderbookFeeHolderV1', 'KCC20WrapperFeeV1']) {
          for (const prefix of ['', 'Previous.']) {
            const artifact = supplied[`${prefix}${role}.placeholder.json`];
            artifact.script[0] ^= 1;
            for (const entry of artifact.abi) entry.dispatch_tag = [255];
          }
        }
      }
      return { entries: addresses.includes(f.source.address) ? [f.tokenEntry, f.wrapperEntry] : [f.fundingEntry] };
    } }) });
  const actual = await engine.build(f.request);
  assert.equal(mutated, true);
  assert.equal(actual.psktTransactionJson, expected.psktTransactionJson);
  assert.deepEqual(actual.scripts, expected.scripts);
});
