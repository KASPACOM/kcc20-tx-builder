import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as kw from '../examples/vendor/kaspa/kaspa.js';
import { createKcc20PsktBuilderEngine, buildKcc20ScriptForState, canonicalRegistryJson, BUNDLED_TOKEN_PROFILES, saleCommon } from '../dist/index.js';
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

test('previous snapshot reconstruction preserves commitments without enabling previous genesis', async () => {
  const { prepareSnapshotDeployment, reconstructSnapshotDeployment } = await import('../dist/snapshot-deployment.js');
  const selected = { kcc20Artifact: artifacts['Previous.KCC20.placeholder.json'],
    controllerArtifact: artifacts['Previous.KCC20SnapshotController.placeholder.json'],
    bootstrapArtifact: artifacts['Previous.KCC20SnapshotBootstrap.placeholder.json'] };
  const definition = { migrationId: '11'.repeat(32), manifestCommitment: '22'.repeat(32), context: '33'.repeat(32),
    creator: owner, ticker: 'OLD', displayScale: '1', totalSupply: '100', claimNotBeforeDaaScore: '1',
    shards: [{ shardIndex: 0, globalIndexStart: 0, holderCount: 1, depth: 1, allocationTotal: '100', initialRoot: '44'.repeat(32) }] };
  assert.throws(() => prepareSnapshotDeployment(kw, definition, selected), /artifact.*(hash|mismatch)/i);
  const result = reconstructSnapshotDeployment(kw, definition, selected, 'testnet-10');
  assert.equal(result.extension.protocolFeeRecipient, owner);
  assert.throws(() => reconstructSnapshotDeployment(kw, definition, selected, 'mainnet'), /DEV TN10 only/);
  assert.throws(() => reconstructSnapshotDeployment(kw, definition, { ...selected,
    controllerArtifact: artifacts['KCC20SnapshotController.placeholder.json'] }, 'testnet-10'), /exact matching/);
});

for (const builderKey of ['kcc20wrapper.deploy-market', 'kcc20fee.deploy-market-genesis']) {
  test(`${builderKey} rejects a previous program relabeled by an authenticated stale registry`, async () => {
    const profile = structuredClone(PREVIOUS_PROTOCOL.nativeProfile);
    profile.id = 'kaspacom-kcc20-last-call-v1';
    const manifest = { ...BUNDLED_TOKEN_PROFILES, profiles: [profile] };
    const state = { amount: 1n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0, borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) };
    const script = buildKcc20ScriptForState(artifacts['Previous.KCC20.placeholder.json'], state);
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc,
      tokenProfileRegistry: { manifest, sha256: createHash('sha256').update(canonicalRegistryJson(manifest)).digest('hex') } });
    await assert.rejects(engine.build(input(builderKey, { wrapperPrincipalSompi: '100000000', tokenId: '01'.repeat(32), canonicalCovenantId: '01'.repeat(32), priceScale: '1', tokenUtxo: {
      txidHex: '02'.repeat(32), vout: 0, address: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString(),
      state: { stateAmount: '1', owner, ownerScheme: 0, borrowScheme: 0, borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) },
    } })), /New wrapper markets require current artifacts|artifact hash mismatch/);
  });
}

test('current FeeTicket capability tolerates an explicitly absent archive, while provider failures and modified ABIs fail closed', async () => {
  const rootOwner = '03'.repeat(32), utilityTokenId = '04'.repeat(32);
  const script = saleCommon.buildKcc20FeeTicketScriptForState(artifacts['KCC20FeeTicket.placeholder.json'].script, {
    ownerIdentifier: Buffer.from(rootOwner, 'hex'), mode: 1, utilityTokenId: Buffer.from(utilityTokenId, 'hex'), denomination: 100n,
  });
  const args = { rootOwner, utilityTokenId, utilityTokenAmount: '100', rootAddress: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString(), network: 'testnet-10' };
  const engine = code => createKcc20PsktBuilderEngine({ wasm: kw, artifacts: { 'KCC20FeeTicket.placeholder.json': artifacts['KCC20FeeTicket.placeholder.json'] }, artifactProvider: async () => { const error = new Error('archive unavailable'); error.code = code; throw error; } });
  assert.equal((await engine('ARTIFACT_NOT_AVAILABLE').resolveFeeTicketBatchCreateCapability(args)).recognizedArtifact, true);
  assert.equal((await engine('ETIMEDOUT').resolveFeeTicketBatchCreateCapability(args)).recognizedArtifact, false);
  const altered = structuredClone(artifacts['Previous.KCC20FeeTicket.placeholder.json']);
  altered.abi[0].dispatch_tag = [255];
  const bad = createKcc20PsktBuilderEngine({ wasm: kw, artifacts: { ...artifacts, 'Previous.KCC20FeeTicket.placeholder.json': altered } });
  assert.equal((await bad.resolveFeeTicketBatchCreateCapability(args)).recognizedArtifact, false);
});

test('previous coupon keeps its released 200-unit sweep budget', () => {
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts });
  const ticket = artifacts['Previous.KCC20FeeTicket.placeholder.json'];
  const orderbook = artifacts['KCC20Orderbook.placeholder.json'];
  assert.equal(engine.protocol.assertSweepAskComputeBudgetArtifactCompatibility([orderbook], ticket).feeTicketComputeBudget, 200);
  assert.equal(engine.protocol.assertSweepBidComputeBudgetArtifactCompatibility(orderbook, ticket).feeTicketArtifactHash, 'c0e95cb8e5226462674647f86d5760626b5c38b7bd97a6e2ec9ba61fdef8941f');
});

for (const form of ['reordered', 'string', 'mutating']) {
  test(`snapshot authenticates raw bytes with a ${form} provider envelope`, async () => {
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, rpcClientFactory: noRpc,
      artifactProvider: async key => {
        const rawBytes = new Uint8Array(readFileSync(new URL(key, base)));
        const parsed = JSON.parse(new TextDecoder().decode(rawBytes));
        if (form === 'mutating') return { rawBytes, get artifact() { rawBytes[0] = 0; return parsed; } };
        return { rawBytes, artifact: form === 'string' ? JSON.stringify(parsed) : Object.fromEntries(Object.entries(parsed).reverse()) };
      },
    });
    const formattedPins = Object.fromEntries(Object.entries(pins('')).map(([key, value]) => [key, `  0x${value.toUpperCase()}  `]));
    await assert.rejects(engine.build(input('kcc20-snapshot.deploy-controller', { artifactPins: formattedPins })), error => {
      assert.doesNotMatch(error.message, /artifact|migration pin|raw bytes/i);
      return true;
    });
  });
}

test('a stale registry cannot make previous native inputs eligible on mainnet', async () => {
  const profile = structuredClone(PREVIOUS_PROTOCOL.nativeProfile); profile.id = 'kaspacom-kcc20-last-call-v1';
  const manifest = { ...BUNDLED_TOKEN_PROFILES, profiles: [profile] };
  const script = buildKcc20ScriptForState(artifacts['Previous.KCC20.placeholder.json'], { amount: 1n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0, borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) });
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc, tokenProfileRegistry: { manifest, sha256: createHash('sha256').update(canonicalRegistryJson(manifest)).digest('hex') } });
  const request = input('kcc20wrapper.deploy-market', { canonicalCovenantId: '01'.repeat(32), priceScale: '1', tokenUtxo: { txidHex: '02'.repeat(32), vout: 0, address: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'mainnet').toString(), state: { stateAmount: '1', owner, ownerScheme: 0, borrowScheme: 0, borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) } } });
  request.request.network = 'mainnet'; request.request.owner.walletAddress = key.toAddress('mainnet').toString();
  await assert.rejects(engine.build(request), /DEV TN10 only/);
});

test('uppercase previous receipt policy cannot authorize a new market', async () => {
  const script = buildKcc20ScriptForState(artifacts['KCC20.placeholder.json'], { amount: 1n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0, borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) });
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc });
  await assert.rejects(engine.build(input('kcc20fee.deploy-market-genesis', { canonicalCovenantId: '01'.repeat(32), wrapperPrincipalSompi: '100000000', priceScale: '1',
    feePolicy: { receiptTemplate: { hash: PREVIOUS_PROTOCOL.artifacts['KCC20FeeEscrowV1.placeholder.json'].templateHash.toUpperCase() } },
    tokenUtxo: { txidHex: '02'.repeat(32), vout: 0, address: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString(), state: { stateAmount: '1', owner, ownerScheme: 0, borrowScheme: 0, borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) } },
  })), /New fee markets require current artifacts/);
});

test('supported Argent wrapper deployment passes artifact qualification', async () => {
  const profile = BUNDLED_TOKEN_PROFILES.profiles.find(p => p.id === 'argent-reference-kcc20-v1');
  const script = buildKcc20ScriptForState(artifacts[profile.artifactKey], { amount: 1n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0, borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) });
  const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: noRpc });
  await assert.rejects(engine.build(input('kcc20wrapper.deploy-market', { canonicalCovenantId: '01'.repeat(32), tokenUtxo: { txidHex: '02'.repeat(32), vout: 0, address: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString(), state: { stateAmount: '1', owner, ownerScheme: 0, borrowScheme: 0, borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) } } })), /deployment must reject before RPC/);
});

for (const stage of ['controller', 'bootstrap']) {
  test(`snapshot ${stage} genesis rejects unusable metadata before funding`, async () => {
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, rpcClientFactory: noRpc,
      artifactProvider: async key => ({ rawBytes: readFileSync(new URL(key, base)) }),
    });
    const tokenMetadata = { creator: owner, ticker: 'TEST', name: 'TEST', displayScale: '1', protocolFeeRecipient: 'ce2100e68197c8e695bd781d07e2bd5de7ed77f5a97668884190531bdc632c01' };
    const params = { artifactPins: pins(''), migrationId: '01'.repeat(32), totalSupply: '100', holderExtensionCommitment: '00'.repeat(32), tokenMetadata };
    await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, { ...params, tokenMetadata: { ...tokenMetadata, protocolFeeRecipient: owner } })), /fixed KaspaCom protocol recipient/);
    await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, params)), /holder commitment differs/);
    for (const text of [undefined, ' TEST ', 'TÉST', '', 'A'.repeat(33)]) {
      await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, { ...params, tokenMetadata: { ...tokenMetadata, name: text } })), /canonical printable ASCII/);
    }
    await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, { ...params, tokenMetadata: { ...tokenMetadata, ticker: ' TEST ', name: ' TEST ' } })), /canonical printable ASCII/);

  });
  test(`historical verifier cannot approve new previous ${stage} genesis`, async () => {
    const { verifyExistingSnapshotDeploymentTransaction } = await import('../dist/snapshot-verification.js');
    const selected = { kcc20Artifact: artifacts['Previous.KCC20.placeholder.json'], controllerArtifact: artifacts['Previous.KCC20SnapshotController.placeholder.json'], bootstrapArtifact: artifacts['Previous.KCC20SnapshotBootstrap.placeholder.json'] };
    assert.throws(() => verifyExistingSnapshotDeploymentTransaction(kw, { stage: `${stage}-deploy`, definition: {}, artifacts: selected }, 'testnet-10'), /artifact.*(hash|mismatch)/i);
  });
}

test('artifact sync rejects an archive whose manifest authorizes its own replacement', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kcc20-archive-pin-'));
  try {
    const path = join(dir, 'wallet-lab/vendor/previous'); mkdirSync(path, { recursive: true });
    const changed = structuredClone(PREVIOUS_PROTOCOL); changed.artifacts['KCC20.placeholder.json'].sha256 = '00'.repeat(32);
    writeFileSync(join(path, 'manifest.json'), JSON.stringify(changed, null, 2) + '\n');
    const result = spawnSync(process.execPath, ['scripts/sync-previous-artifacts.mjs', dir], { encoding: 'utf8' });
    assert.notEqual(result.status, 0); assert.match(result.stderr, /independently approved archive/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('artifact sync rejects local files absent from the source commit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kcc20-untracked-artifact-'));
  try {
    for (const args of [['init', '-q'], ['-c', 'user.name=Artifact test', '-c', 'user.email=artifact-test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'fixture']]) {
      assert.equal(spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).status, 0);
    }
    mkdirSync(join(dir, 'contracts')); writeFileSync(join(dir, 'contracts/kcc20.sil'), '// untracked fixture');
    const result = spawnSync(process.execPath, ['scripts/sync-reviewed-artifacts.mjs', dir], { encoding: 'utf8' });
    assert.notEqual(result.status, 0); assert.match(result.stderr, /contracts input contracts\/kcc20.sil differs from pinned commit/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const stage of ['controller', 'bootstrap']) {
  test(`current snapshot ${stage} metadata passes before requesting funding`, async () => {
    const { prepareSnapshotDeployment } = await import('../dist/snapshot-deployment.js');
    const selected = { kcc20Artifact: artifacts['KCC20.placeholder.json'], controllerArtifact: artifacts['KCC20SnapshotController.placeholder.json'], bootstrapArtifact: artifacts['KCC20SnapshotBootstrap.placeholder.json'] };
    const shard = { shardIndex: 0, globalIndexStart: 0, holderCount: 1, depth: 1, allocationTotal: '100', initialRoot: '44'.repeat(32) };
    const definition = { migrationId: '11'.repeat(32), manifestCommitment: '22'.repeat(32), context: '33'.repeat(32), creator: owner, ticker: 'TEST', displayScale: '1', totalSupply: '100', claimNotBeforeDaaScore: '1', shards: [shard] };
    const prepared = prepareSnapshotDeployment(kw, definition, selected);
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, rpcClientFactory: noRpc, artifactProvider: async key => ({ rawBytes: readFileSync(new URL(key, base)) }) });
    const params = { artifactPins: pins(''), migrationId: definition.migrationId, manifestCommitment: definition.manifestCommitment, snapshotContext: definition.context, totalSupply: '100', holderExtensionCommitment: prepared.holderExtensionCommitment,
      tokenMetadata: { creator: owner, ticker: 'TEST', name: 'TEST', displayScale: '1', protocolFeeRecipient: prepared.extension.protocolFeeRecipient, protocolFeeBps: 0 },
      shard, allShards: [{ ...shard, controllerId: '55'.repeat(32), controllerSource: { txidHex: '66'.repeat(32), vout: 0 } }],
      claimNotBeforeDaaScore: '1', controllerCellKas: '200000000', reserveCellKas: '200000000', bootstrapCellKas: '200000000', recipientMinCellKas: '50000000',
    };
    await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, params)), /deployment must reject before RPC/);
    await assert.rejects(engine.build(input(`kcc20-snapshot.deploy-${stage}`, { ...params, tokenMetadata: { ...params.tokenMetadata, protocolFeeRecipient: '0x' + params.tokenMetadata.protocolFeeRecipient.toUpperCase() } })), /deployment must reject before RPC/);
    const startParams = { ...params, bootstrapId: '77'.repeat(32), bootstrapSource: { txidHex: '88'.repeat(32), vout: 0 }, tokenMetadata: { ...params.tokenMetadata, protocolFeeRecipient: '0x' + params.tokenMetadata.protocolFeeRecipient.toUpperCase() } };
    await assert.rejects(engine.build(input('kcc20-snapshot.start', startParams)), /deployment must reject before RPC/);
    await assert.rejects(engine.build(input('kcc20-snapshot.start', { ...startParams, tokenMetadata: { ...startParams.tokenMetadata, protocolFeeRecipient: owner } })), /fixed KaspaCom protocol recipient/);


  });
}

test('previous artifact identity ignores JSON key order but preserves the complete ABI and script', async () => {
  const { isPreviousArtifact } = await import('../dist/artifact-revisions.js');
  const reorder = value => value === null || typeof value !== 'object' ? value
    : Array.isArray(value) ? value.map(reorder)
    : Object.fromEntries(Object.keys(value).reverse().map(key => [key, reorder(value[key])]));
  for (const [key, pin] of Object.entries(PREVIOUS_PROTOCOL.artifacts)) {
    const reordered = reorder(artifacts[pin.key]);
    assert.equal(isPreviousArtifact(key, reordered), true, key);
    reordered.script[0] ^= 1;
    assert.equal(isPreviousArtifact(key, reordered), false, key);
  }
  const { reconstructSnapshotDeployment } = await import('../dist/snapshot-deployment.js');
  const selected = { kcc20Artifact: artifacts['Previous.KCC20.placeholder.json'], controllerArtifact: artifacts['Previous.KCC20SnapshotController.placeholder.json'], bootstrapArtifact: artifacts['Previous.KCC20SnapshotBootstrap.placeholder.json'] };
  const definition = { migrationId: '11'.repeat(32), manifestCommitment: '22'.repeat(32), context: '33'.repeat(32), creator: owner, ticker: 'OLD', displayScale: '1', totalSupply: '100', claimNotBeforeDaaScore: '1', shards: [{ shardIndex: 0, globalIndexStart: 0, holderCount: 1, depth: 1, allocationTotal: '100', initialRoot: '44'.repeat(32) }] };
  assert.deepEqual(reconstructSnapshotDeployment(kw, definition, reorder(selected), 'testnet-10'), reconstructSnapshotDeployment(kw, definition, selected, 'testnet-10'));
});

test('artifact authentication rejects serialization hooks and accessors without executing them', async () => {
  const { isPreviousArtifact, copyArtifactData } = await import('../dist/artifact-revisions.js');
  const { reconstructSnapshotDeployment } = await import('../dist/snapshot-deployment.js');
  const original = artifacts['Previous.KCC20.placeholder.json'];
  let called = false;
  const forged = { ...original, script: [1], toJSON() { called = true; return original; } };
  assert.equal(isPreviousArtifact('KCC20.placeholder.json', forged), false);
  assert.throws(() => reconstructSnapshotDeployment(kw, {}, { kcc20Artifact: forged }, 'testnet-10'), /JSON data/);
  const accessor = { ...original };
  Object.defineProperty(accessor, 'script', { enumerable: true, get() { called = true; return original.script; } });
  assert.equal(isPreviousArtifact('KCC20.placeholder.json', accessor), false);
  assert.throws(() => copyArtifactData(accessor), /JSON data/);
  assert.equal(called, false);
  const copied = copyArtifactData(original);
  assert.notEqual(copied.script, original.script);
  copied.script[0] ^= 1;
  assert.equal(isPreviousArtifact('KCC20.placeholder.json', original), true);
  assert.equal(isPreviousArtifact('KCC20.placeholder.json', copied), false);
});

test('previous market roles and policies accept reordered authenticated artifacts', async () => {
  const { buildKcc20FeeMarketRoleScript, verifyKcc20FeeMarketArtifacts } = await import('../dist/escrow-market-artifacts.js');
  const { templateParts, normalizeSilverScriptArtifact } = await import('../dist/abi.js');
  const reorder = value => value === null || typeof value !== 'object' ? value : Array.isArray(value) ? value.map(reorder) : Object.fromEntries(Object.keys(value).reverse().map(key => [key, reorder(value[key])]));
  const names = { receipt: 'KCC20FeeEscrowV1', root: 'KCC20OrderbookFeeRootV1', holder: 'KCC20OrderbookFeeHolderV1', ask: 'KCC20OrderbookFeeAskV1', bid: 'KCC20OrderbookFeeBidV1', ticket: 'KCC20FeeTicket', wrapper: 'KCC20WrapperFeeV1' };
  const selected = Object.fromEntries(Object.entries(names).map(([role, name]) => [role, artifacts[`Previous.${name}.placeholder.json`]]));
  const policy = { version: 1, creatorFeeBps: 0, protocolAccountId: '04'.repeat(32), creatorAccountId: '00'.repeat(32) };
  for (const role of ['receipt', 'root', 'holder', 'ask', 'bid', 'ticket']) {
    const parts = templateParts(normalizeSilverScriptArtifact(selected[role]));
    policy[`${role}Template`] = { hash: Buffer.from(parts.hash).toString('hex'), prefixLength: parts.prefixLength, suffixLength: parts.suffixLength };
  }
  assert.deepEqual(verifyKcc20FeeMarketArtifacts({ policy, artifacts: reorder(selected), wrapperProfile: 'native' }), verifyKcc20FeeMarketArtifacts({ policy, artifacts: selected, wrapperProfile: 'native' }));
  for (const role of ['root', 'holder', 'ask', 'bid', 'wrapper']) {
    const fields = Object.values(selected[role].contracts)[0].runtime_state.fields;
    const state = Object.fromEntries(fields.map(({name, type}) => [name, type.kind === 'fixed_bytes' ? '00'.repeat(type.len) : type.kind === 'bool' ? false : type.kind === 'byte' ? 0 : '0']));
    assert.deepEqual(buildKcc20FeeMarketRoleScript({ role, state, artifact: reorder(selected[role]) }), buildKcc20FeeMarketRoleScript({ role, state, artifact: selected[role] }));
  }
});

test('current snapshot planner and payload use the same canonical metadata', async () => {
  const { normalizeCurrentSnapshotMetadata, prepareSnapshotDeployment } = await import('../dist/snapshot-deployment.js');
  const { buildSnapshotKcc20DeploymentPayload } = await import('../dist/snapshot-signerless-transactions.js');
  const selected = { kcc20Artifact: artifacts['KCC20.placeholder.json'], controllerArtifact: artifacts['KCC20SnapshotController.placeholder.json'], bootstrapArtifact: artifacts['KCC20SnapshotBootstrap.placeholder.json'] };
  const definition = { migrationId: '11'.repeat(32), manifestCommitment: '22'.repeat(32), context: '33'.repeat(32), creator: owner, ticker: 'TEST', displayScale: '1', totalSupply: '100', claimNotBeforeDaaScore: '1', shards: [{ shardIndex: 0, globalIndexStart: 0, holderCount: 1, depth: 1, allocationTotal: '100', initialRoot: '44'.repeat(32) }] };
  for (const ticker of [' TEST ', 'TÉST', '', 'A'.repeat(33)]) assert.throws(() => prepareSnapshotDeployment(kw, { ...definition, ticker }, selected), /canonical printable ASCII/);
  const prepared = prepareSnapshotDeployment(kw, definition, selected);
  const raw = { creator: ' 0X' + owner.toUpperCase() + ' ', treasury: '0X' + owner.toUpperCase(), ticker: 'TEST', name: 'TEST', displayScale: '1', protocolFeeRecipient: '0X' + prepared.extension.protocolFeeRecipient.toUpperCase() };
  const metadata = normalizeCurrentSnapshotMetadata(raw);
  assert.equal(metadata.creator, owner); assert.equal(metadata.treasury, owner);
  const common = { totalSupply: '100', holderExtensionCommitment: prepared.holderExtensionCommitment, migrationId: definition.migrationId, manifestCommitment: definition.manifestCommitment, reserves: [{ amount: '100', owner: '55'.repeat(32), ownerScheme: 4 }] };
  assert.deepEqual(buildSnapshotKcc20DeploymentPayload({ ...metadata, ...common }), buildSnapshotKcc20DeploymentPayload({ ...metadata, creator: owner, treasury: owner, protocolFeeRecipient: prepared.extension.protocolFeeRecipient, ...common }));
});

for (const quantity of [1, 3]) for (const previousRoot of [false, true]) for (const previousToken of [false, true]) {
  test(`FeeTicket issuance quantity=${quantity} rootPrevious=${previousRoot} tokenPrevious=${previousToken}`, async () => {
    const rootOwner = owner, utilityTokenId = '04'.repeat(32);
    const root = artifacts[`${previousRoot ? 'Previous.' : ''}KCC20FeeTicket.placeholder.json`];
    const native = artifacts[`${previousToken ? 'Previous.' : ''}KCC20.placeholder.json`];
    const rootScript = saleCommon.buildKcc20FeeTicketScriptForState(root.script, { ownerIdentifier: Buffer.from(rootOwner, 'hex'), ownerScheme: 0, mode: 1, utilityTokenId: Buffer.from(utilityTokenId, 'hex'), denomination: 10n });
    const state = { amount: 100n, owner: Buffer.from(owner, 'hex'), ownerScheme: 0, borrowScheme: 0, borrowGuard: new Uint8Array(32), extensionCommitment: new Uint8Array(32) };
    const address = script => kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString();
    const engine = createKcc20PsktBuilderEngine({ wasm: kw, artifacts, rpcClientFactory: () => { throw new Error('matched FeeTicket pair reached RPC'); } });
    const params = { rootId: '05'.repeat(32), rootOwner, ticketOwner: owner, utilityTokenId, utilityTokenAmount: '10', quantity,
      activeRootUtxo: { txidHex: '06'.repeat(32), vout: 0, address: address(rootScript) },
      utilityTokenUtxo: { txidHex: '07'.repeat(32), vout: 0, address: address(buildKcc20ScriptForState(native, state)), state: { stateAmount: '100', owner, ownerScheme: 0, borrowScheme: 0, borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) } } };
    await assert.rejects(engine.build(input('fee-ticket.create-from-utility-burn', params)), previousRoot === previousToken ? /matched FeeTicket pair reached RPC/ : /root and utility token must use compatible artifacts/);
  });
}

test('previous FeeTicket provider accepts parsed and JSON-string archives identically', async () => {
  const rootOwner = owner, utilityTokenId = '04'.repeat(32), ticket = artifacts['Previous.KCC20FeeTicket.placeholder.json'];
  const script = saleCommon.buildKcc20FeeTicketScriptForState(ticket.script, { ownerIdentifier: Buffer.from(rootOwner, 'hex'), ownerScheme: 0, mode: 1, utilityTokenId: Buffer.from(utilityTokenId, 'hex'), denomination: 10n });
  const args = { rootOwner, utilityTokenId, utilityTokenAmount: '10', rootAddress: kw.addressFromScriptPublicKey(kw.payToScriptHashScript(script), 'testnet-10').toString(), network: 'testnet-10' };
  const result = async archived => createKcc20PsktBuilderEngine({ wasm: kw, artifacts: { ...artifacts, 'Previous.KCC20FeeTicket.placeholder.json': archived } }).resolveFeeTicketBatchCreateCapability(args);
  assert.equal((await result(ticket)).recognizedArtifact, true);
  assert.deepEqual(await result(JSON.stringify(ticket)), await result(ticket));
});
