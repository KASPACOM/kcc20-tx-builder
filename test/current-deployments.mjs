import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as kw from '../examples/vendor/kaspa/kaspa.js';
import { createKcc20PsktBuilderEngine, buildKcc20ScriptForState, canonicalRegistryJson, BUNDLED_TOKEN_PROFILES } from '../dist/index.js';
import { PREVIOUS_PROTOCOL } from '../dist/artifact-revisions.js';
kw.initSync({ module: readFileSync(new URL('../examples/vendor/kaspa/kaspa_bg.wasm', import.meta.url)) });
const base = new URL('../artifacts/', import.meta.url);
const artifacts = Object.fromEntries(readdirSync(base).filter(key => key.endsWith('.json'))
  .map(key => [key, JSON.parse(readFileSync(new URL(key, base)))]));
const key = new kw.PrivateKey('03'.padStart(64, '0'));
const owner = key.toKeypair().xOnlyPublicKey.toString();
const wallet = key.toAddress('testnet-10').toString();
const input = (builderKey, params) => ({ schema: 'kcc20-in-process-pskt-builder-input/v1', request: {
  builderKey, network: 'testnet-10', owner: { walletAddress: wallet, kcc20Owner: owner }, params,
}});
const noRpc = () => { throw new Error('deployment must reject before RPC'); };
const deployParams = { ticker: 'CURRENT', tokenName: 'Current deployment', maxSupply: '100',
  premintSupply: '100', decimals: 0, mintPolicy: 'fixed' };

test('native genesis rejects an old artifact even with its old authenticated registry', async () => {
  const profile = structuredClone(PREVIOUS_PROTOCOL.nativeProfile);
  profile.artifactKey = 'KCC20.placeholder.json';
  const manifest = { ...BUNDLED_TOKEN_PROFILES, profiles: [profile] };
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, rpcClientFactory: noRpc,
    artifacts: { ...artifacts, 'KCC20.placeholder.json': artifacts['Previous.KCC20.placeholder.json'] },
    tokenProfileRegistry: { manifest, sha256: createHash('sha256').update(canonicalRegistryJson(manifest)).digest('hex') },
  });
  await assert.rejects(engine.build(input('kcc20.deploy-token', deployParams)), /artifact.*(hash|mismatch)/i);
});

test('wrapper genesis cannot deploy the previous wrapper around a previous DEV token', async () => {
  const state = { amount: 1n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0,
    borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) };
  const spk = kw.payToScriptHashScript(buildKcc20ScriptForState(artifacts['Previous.KCC20.placeholder.json'], state));
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc });
  await assert.rejects(engine.build(input('kcc20wrapper.deploy-market', {
    canonicalCovenantId: '01'.repeat(32), priceScale: '1', tokenUtxo: {
      txidHex: '02'.repeat(32), vout: 0, address: kw.addressFromScriptPublicKey(spk, 'testnet-10').toString(),
      state: { stateAmount: '1', owner, ownerScheme: 0, borrowScheme: 0,
        borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) },
    },
  })), /New wrapper markets require current artifacts/);
});

const pins = prefix => Object.fromEntries([
  ['kcc20ArtifactSha256', 'KCC20.placeholder.json'],
  ['controllerArtifactSha256', 'KCC20SnapshotController.placeholder.json'],
  ['bootstrapArtifactSha256', 'KCC20SnapshotBootstrap.placeholder.json'],
].map(([field, key]) => [field, createHash('sha256').update(readFileSync(new URL(prefix + key, base))).digest('hex')]));
for (const operation of ['deploy-bootstrap', 'deploy-controller']) {
  test(`snapshot ${operation} rejects previous pins before construction`, async () => {
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc });
    await assert.rejects(engine.build(input(`kcc20-snapshot.${operation}`, { artifactPins: pins('Previous.') })),
      /New snapshot deployments require current artifacts/);
  });
  test(`snapshot ${operation} rejects current raw bytes paired with an old parsed artifact`, async () => {
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, rpcClientFactory: noRpc,
      artifactProvider: async key => ({ rawBytes: readFileSync(new URL(key, base)), artifact: artifacts['Previous.' + key] }),
    });
    await assert.rejects(engine.build(input(`kcc20-snapshot.${operation}`, { artifactPins: pins('') })),
      /parsed artifact differs from its raw bytes/);
  });
}

test('previous DEV archive matches its committed raw and canonical artifact pins', () => {
  assert.deepEqual(artifacts['Previous.manifest.json'], PREVIOUS_PROTOCOL);
  assert.equal(PREVIOUS_PROTOCOL.newDeployments, false);
  assert.equal(PREVIOUS_PROTOCOL.network, 'testnet-10');
  for (const pin of Object.values(PREVIOUS_PROTOCOL.artifacts)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(pin.key, base))).digest('hex'), pin.sha256, pin.key);
    assert.equal(createHash('sha256').update(JSON.stringify(artifacts[pin.key])).digest('hex'), pin.canonicalSha256, pin.key);
  }
});
