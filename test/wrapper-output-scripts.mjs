import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as kw from '../examples/vendor/kaspa/kaspa.js';
import { buildKcc20ScriptForState, createKcc20PsktBuilderEngine } from '../dist/index.js';
import { assertOutputScriptProofs } from './assert-output-script-proofs.mjs';

kw.initSync({module:readFileSync(new URL('../examples/vendor/kaspa/kaspa_bg.wasm',import.meta.url))});

test('legacy wrapper deployment proves both outputs of its native genesis group', async () => {
  const artifactsDir = new URL('../artifacts/', import.meta.url);
  const artifacts = Object.fromEntries(readdirSync(artifactsDir).filter(name=>name.endsWith('.json'))
    .map(name=>[name,JSON.parse(readFileSync(new URL(name, artifactsDir)))]));
  const key = new kw.PrivateKey('03'.padStart(64,'0'));
  const owner = key.toKeypair().xOnlyPublicKey.toString();
  const wallet = key.toAddress('testnet-10').toString();
  const tokenId = '01'.repeat(32);
  const tokenState = {amount:1n,owner:Buffer.from(owner,'hex'),ownerScheme:0,
    borrowScheme:0,borrowGuard:new Uint8Array(32),extensionCommitment:new Uint8Array(32)};
  const tokenScript = buildKcc20ScriptForState(artifacts['KCC20.placeholder.json'],tokenState);
  const tokenSpk = kw.payToScriptHashScript(tokenScript);
  const tokenAddress = kw.addressFromScriptPublicKey(tokenSpk,'testnet-10').toString();
  const tokenEntry = {outpoint:{transactionId:'0c'.repeat(32),index:0},amount:100000000n,
    scriptPublicKey:tokenSpk,blockDaaScore:0n,isCoinbase:false,covenantId:tokenId};
  const fundingEntry = {outpoint:{transactionId:'0d'.repeat(32),index:0},amount:3000000000n,
    scriptPublicKey:kw.payToAddressScript(wallet),blockDaaScore:0n,isCoinbase:false};
  const engine = createKcc20PsktBuilderEngine({wasm:kw,artifacts,
    sourceProvider:{getUtxosByAddresses:async({addresses})=>({entries:
      addresses.includes(tokenAddress)?[tokenEntry]:[fundingEntry]})}});
  const built = await engine.build({schema:'kcc20-in-process-pskt-builder-input/v1',request:{
    builderKey:'kcc20wrapper.deploy-market',network:'testnet-10',
    owner:{walletAddress:wallet,kcc20Owner:owner},params:{canonicalCovenantId:tokenId,
      priceScale:'1',tokenUtxo:{txidHex:tokenEntry.outpoint.transactionId,vout:0,address:tokenAddress,
        state:{stateAmount:'1',owner,ownerScheme:0,borrowScheme:0,borrowGuard:'00'.repeat(32),
          extensionCommitment:'00'.repeat(32)}}}}});
  const tx = kw.Transaction.deserializeFromSafeJSON(built.psktTransactionJson);
  assertOutputScriptProofs('legacy-wrapper',kw,tx);
  const payload = JSON.parse(Buffer.from(JSON.parse(built.psktTransactionJson).payload,'hex').toString());
  assert.deepEqual(payload.kaspacom.outputScripts.flatMap(group=>group.outputs),[0,1]);
  assert.equal(tx.outputs[0].covenant.covenantId.toString(),tx.outputs[1].covenant.covenantId.toString());
  const expected = kw.covenantId(fundingEntry.outpoint,[0,1].map(index=>({index,output:tx.outputs[index]})));
  assert.equal(tx.outputs[0].covenant.covenantId.toString(),expected.toString());
});
