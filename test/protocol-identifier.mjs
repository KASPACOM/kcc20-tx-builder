import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  readProtocolIdentifier, withProtocolIdentifier, protocolsForBuilder,
  MAX_PROTOCOL_HINT_PAYLOAD_BYTES, KCC20_BUILDER_KEYS, BACKEND_ONLY_BUILDER_KEYS,
  createKcc20PsktBuilderEngine, KCC20_CURRENT_NATIVE_ARTIFACT_KEY,
} from "../dist/index.js";
import { loadPinnedKaspaWasm } from "./load-kaspa-wasm.mjs";
const enc = text => new TextEncoder().encode(text);
const dec = bytes => new TextDecoder().decode(bytes);
const ids = ["kaspacom:kcc20"];
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/protocol-identifier-v1.json", import.meta.url)));
for (const fixture of fixtures) test(`shared wire fixture: ${fixture.name}`, () => {
  assert.deepEqual(readProtocolIdentifier(enc(fixture.payload)) ?? null, fixture.protocols);
  assert.deepEqual(readProtocolIdentifier(Buffer.from(fixture.payload).toString("hex")) ?? null, fixture.protocols);
});

test("construction preserves metadata bytes, escaped keys and wide integers", () => {
  const original = '{ "tn12":{"v":1,"tmpl":"KCC20","args":[]},"big":9007199254740993,"other":"} , \\\"" }';
  const marked = dec(withProtocolIdentifier(enc(original), ids));
  assert(marked.endsWith(original.slice(1)));
  assert.deepEqual(JSON.parse(marked).tn12, JSON.parse(original).tn12);
  assert.deepEqual(readProtocolIdentifier(enc(marked)), ids);
  const existing = '{"kaspa\\u0063om":{"v":1,"protocols":["kaspacom:kcc20"],"big":9007199254740993},"metadata":"keep"}';
  const combined = dec(withProtocolIdentifier(enc(existing), ["kaspacom:fee-ticket"]));
  assert(combined.includes('"big":9007199254740993'));
  assert.deepEqual(readProtocolIdentifier(enc(combined)), ["kaspacom:fee-ticket", ...ids]);
  assert.equal(dec(withProtocolIdentifier(enc(combined), ids)), combined);
});

test("off, opaque and conflicting payloads retain exact bytes", () => {
  for (const fixture of fixtures) {
    const bytes = enc(fixture.payload);
    assert.strictEqual(withProtocolIdentifier(bytes, ids, "off"), bytes);
    if (fixture.protocols === null && fixture.name !== "empty" && fixture.name !== "plain transfer"
        && fixture.name !== "nested decoy") assert.strictEqual(withProtocolIdentifier(bytes, ids), bytes);
  }
  assert.throws(() => withProtocolIdentifier("", ids, "invalid"), /unsupported/);
});

test("bounded hint parsing, including malformed UTF-8/hex and oversized JSON", () => {
  assert.equal(readProtocolIdentifier(Uint8Array.of(0xff)), undefined);
  for (const hex of ["a", "gg", "0x00"]) assert.equal(readProtocolIdentifier(hex), undefined);
  const bytes = enc(JSON.stringify({ kaspacom: { v: 1, protocols: ids }, padding: " ".repeat(MAX_PROTOCOL_HINT_PAYLOAD_BYTES) }));
  assert.equal(readProtocolIdentifier(bytes), undefined);
  assert.strictEqual(withProtocolIdentifier(bytes, ids), bytes);
});

test("valid hint union over the cap preserves original payload", () => {
  const existing = enc(JSON.stringify({kaspacom: {v: 1,
    protocols: Array.from({length: 16}, (_, i) => `example:p${i}`)}, tn10: {v: 1}}));
  assert.equal(readProtocolIdentifier(existing).length, 16);
  assert.strictEqual(withProtocolIdentifier(existing, protocolsForBuilder("kcc20-snapshot.transaction")), existing);
  const hex = Buffer.from(existing).toString("hex");
  assert.equal(withProtocolIdentifier(hex, ids), hex);
  assert.throws(() => withProtocolIdentifier(existing, ["invalid identifier"]), /invalid/);
});

test("all registered public and backend-only paths have complete family hints", () => {
  for (const key of [...KCC20_BUILDER_KEYS, ...BACKEND_ONLY_BUILDER_KEYS]) {
    const list = protocolsForBuilder(key);
    assert(list.includes(`kaspacom:${key.split(".")[0]}`), key);
    assert.deepEqual(list, [...new Set(list)].sort(), key);
    assert.deepEqual(readProtocolIdentifier(withProtocolIdentifier("", list)), list, key);
  }
  assert(protocolsForBuilder("kcc20fee.buy-two-asks-v2").includes("kaspacom:fee-ticket"));
});

test("every transaction construction site attaches metadata before WASM construction", () => {
  let count = 0;
  for (const file of readdirSync(new URL("../src", import.meta.url)).filter(name => name.endsWith(".ts"))) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node) {
      const construct = ts.isNewExpression(node) && /(?:^|\.)Transaction$/.test(node.expression.getText(ast));
      const generate = ts.isCallExpression(node) && node.expression.getText(ast) === "createTransactions";
      if (construct || generate) {
        const options = node.arguments?.[0];
        assert(options && ts.isObjectLiteralExpression(options), `${file}: explicit construction options required`);
        const payload = options.properties.find(property => property.name?.getText(ast) === "payload");
        assert(payload && ts.isPropertyAssignment(payload), `${file}: explicit payload required`);
        assert(ts.isCallExpression(payload.initializer) && payload.initializer.expression.getText(ast) === "withProtocolIdentifier", `${file}: unsigned payload missing identifier adapter`);
        count++;
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  assert(count >= 50, "construction inventory unexpectedly shrank");
});

test("real WASM deploy: opt-out, metadata, fees, signatures and IDs survive round trips", async () => {
  const wasm = await loadPinnedKaspaWasm(fileURLToPath(new URL("../examples/vendor/kaspa", import.meta.url)));
  const key = new wasm.PrivateKey("01".repeat(32)); // public offline fixture key
  const pair = key.toKeypair();
  const address = pair.toAddress("testnet-10").toString();
  const script = wasm.payToAddressScript(address);
  const sourceProvider = { getUtxosByAddresses: async () => ({ entries: [{
    outpoint: { transactionId: "ab".repeat(32), index: 0 }, amount: 3_000_000_000n,
    scriptPublicKey: script, blockDaaScore: 1n, isCoinbase: false,
  }] }) };
  const artifacts = { [KCC20_CURRENT_NATIVE_ARTIFACT_KEY]: JSON.parse(readFileSync(new URL(`../artifacts/${KCC20_CURRENT_NATIVE_ARTIFACT_KEY}`, import.meta.url))) };
  const request = { schema: "kcc20-in-process-pskt-builder-input/v1", request: {
    builderKey: "kcc20.deploy-token", network: "testnet-10",
    owner: { walletAddress: address, kcc20Owner: pair.xOnlyPublicKey.toString() },
    params: { ticker: "HINT", tokenName: "Payload fixture", maxSupply: "1000", premintSupply: "1000", decimals: "0", mintPolicy: "fixed" },
  } };
  const results = [];
  for (const mode of ["off", "v1"]) {
    const engine = createKcc20PsktBuilderEngine({ wasm, artifacts, sourceProvider, protocolIdentifier: mode,
      networkFeeQuoteProvider: async network => ({ network, source: "fixture", observedAtMs: Date.now(), tier: "priority", sompiPerNormalizedMass: "250" }),
    });
    const built = await engine.build(request);
    const transaction = wasm.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
    const initial = JSON.parse(transaction.serializeToSafeJSON());
    assert.deepEqual(readProtocolIdentifier(initial.payload), mode === "off" ? undefined : ids);
    for (const input of built.signInputs) transaction.inputs[input.index].signatureScript = wasm.createInputSignature(transaction, input.index, key, wasm.SighashType.All);
    transaction.finalize();
    engine.verifySignedNetworkFee(transaction.serializeToSafeJSON(), built.networkFee.quote);
    const roundtrip = wasm.Transaction.deserializeFromSafeJSON(transaction.serializeToSafeJSON());
    assert.equal(roundtrip.id, transaction.id);
    assert.equal(JSON.parse(roundtrip.serializeToSafeJSON()).payload, initial.payload);
    results.push({ json: initial, id: transaction.id, fee: built.networkFee });
  }
  const [unmarked, marked] = results;
  assert.notEqual(marked.id, unmarked.id);
  const oldMetadata = JSON.parse(Buffer.from(unmarked.json.payload, "hex").toString());
  const newMetadata = JSON.parse(Buffer.from(marked.json.payload, "hex").toString());
  delete newMetadata.kaspacom;
  assert.deepEqual(newMetadata, oldMetadata);
  console.log(JSON.stringify({ payloadEvidence: { extraBytes: (marked.json.payload.length - unmarked.json.payload.length) / 2,
    unmarkedFee: unmarked.fee, markedFee: marked.fee } }));
});
