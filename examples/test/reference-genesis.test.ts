import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, loadArtifact } from '../backend/runtime.ts';
import { fixture } from '../shared/fixture.ts';
import { buildReferenceGenesis, type ReferenceGenesisRequest } from '../shared/reference-genesis.ts';
import { attachScripts } from '../shared/signing.ts';
import { signedMass } from '../shared/wallet-send.ts';
const wasm = await runtime();
function setup() {
  const data = fixture(wasm);
  const row = data.rows.get(data.wallet.walletAddress)![0];
  const coin = { ...row, entry: { covenantId: null } };
  const rpc: any = { async getServerInfo() { return { networkId: 'testnet-10', isSynced: true, hasUtxoIndex: true }; },
    async getUtxosByAddresses() { return { entries: [coin] }; } };
  const request: ReferenceGenesisRequest = { network: 'testnet-10', wallet: data.wallet,
    supplyBaseUnits: '1000000', fundingOutpoint: row.outpoint, maxNetworkFeeSompi: '10000000' };
  const quote = { network: 'testnet-10', source: 'offline-fixture', observedAtMs: Date.now(), tier: 'priority' as const, sompiPerNormalizedMass: '1' };
  return { request, rpc, quote, coin };
}
test('reference genesis uses exact profile, supply and genesis binding; signs with existing adapter', async () => {
  const { request, rpc, quote } = setup();
  const result = await buildReferenceGenesis(wasm, rpc, loadArtifact, request, quote);
  const tx = wasm.Transaction.deserializeFromSafeJSON(result.psktTransactionJson);
  assert.equal(tx.version, 1);
  assert.equal(tx.outputs[0].value, 50000000n);
  assert.equal(tx.outputs[1].covenant, undefined);
  assert.equal(result.metadata.profileId, 'argent-reference-kcc20-v1');
  assert.equal(result.metadata.redeemScriptHex.length / 2, 4031);
  assert.equal(result.metadata.redeemScriptHex.slice(4, 68), '9703112ee6e3555107cd168858992b77d3b74f655205b2b463b1f9ec2ec73cf7');
  assert.equal(result.metadata.state.amount, request.supplyBaseUnits);
  assert.equal(tx.inputs[0].utxo!.amount - tx.outputs.reduce((sum,o) => sum + o.value, 0n), BigInt(result.networkFee!.paidFeeSompi));
  const key = new wasm.PrivateKey('01'.padStart(64, '0')); // Public fixture only.
  const signed = wasm.signTransaction(tx, [key], true);
  const assembled = attachScripts(wasm, signed.serializeToSafeJSON(), result);
  assert.equal(wasm.Transaction.deserializeFromSafeJSON(assembled).id, result.metadata.expectedTransactionId);
  assert(BigInt(signedMass(wasm, assembled).storage) <= 450000n);
  signed.outputs[1].value -= 1n;
  assert.throws(() => attachScripts(wasm, signed.serializeToSafeJSON(), result), /intent/);
});
test('supply preserves integers above JS precision and rejects malformed/negative/overflow values', async () => {
  for (const supply of ['9007199254740993', '9223372036854775807']) {
    const { request, rpc, quote } = setup(); request.supplyBaseUnits = supply;
    assert.equal((await buildReferenceGenesis(wasm, rpc, loadArtifact, request, quote)).metadata.state.amount, supply);
  }
  for (const supply of ['', '0', '-1', '1.5', '1e6', '01', '9223372036854775808', 1000]) {
    const { request, rpc, quote } = setup(); request.supplyBaseUnits = supply as string;
    await assert.rejects(buildReferenceGenesis(wasm, rpc, loadArtifact, request, quote), /Supply/);
  }
});
test('wrong network, owner, spent funding, stale quote, tampered artifact and fee cap fail before signing', async () => {
  const cases = [
    (s: any) => { s.request.network = 'mainnet'; },
    (s: any) => { s.request.wallet.kcc20Owner = '11'.repeat(32); },
    (s: any) => { s.rpc.getServerInfo = async () => ({ networkId: 'testnet-10', isSynced: false }); },
    (s: any) => { s.rpc.getUtxosByAddresses = async () => ({ entries: [] }); },
    (s: any) => { s.quote.observedAtMs -= 20000; },
    (s: any) => { s.request.maxNetworkFeeSompi = '1'; },
    (s: any) => { s.coin.entry.covenantId = 'ab'.repeat(32); },
    (s: any) => { s.coin.isCoinbase = true; },
    (s: any) => { s.coin.amount = 50000000n; },
    (s: any) => { s.rpc.getServerInfo = async () => ({ networkId: 'testnet-12', isSynced: true, hasUtxoIndex: true }); },
  ];
  for (const change of cases) { const s = setup(); change(s); await assert.rejects(buildReferenceGenesis(wasm, s.rpc, loadArtifact, s.request, s.quote)); }
  const s = setup();
  await assert.rejects(buildReferenceGenesis(wasm, s.rpc, async key => ({ ...await loadArtifact(key), contract_name: 'forged' }), s.request, s.quote), /artifact/);
});
