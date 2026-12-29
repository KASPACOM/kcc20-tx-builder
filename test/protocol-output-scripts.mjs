import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outputScriptProofs, withProtocolIdentifier, withRequiredProtocolIdentifier,
  readProtocolIdentifier } from '../dist/index.js';
const ids = ['kaspacom:kcc20wrapper'];
const enc = text => new TextEncoder().encode(text);
const dec = bytes => new TextDecoder().decode(bytes);
const proofs = outputScriptProofs([{outputIndex:1,script:Uint8Array.of(1,2,3)},
  {outputIndex:0,script:Uint8Array.of(1,2,3)}]);

test('output proofs group identical scripts and preserve exact unrelated metadata', () => {
  assert.deepEqual(proofs, [{outputs:[0,1],scriptBase64:'AQID'}]);
  const original = '{"tn10":{"v":1,"tmpl":"KCC20Wrapper","args":[]},"big":9007199254740993}';
  const marked = dec(withRequiredProtocolIdentifier(enc(original), ids, 'v1', proofs));
  assert(marked.endsWith(original.slice(1)));
  assert.deepEqual(JSON.parse(marked).kaspacom.outputScripts, proofs);
  assert.equal(dec(withRequiredProtocolIdentifier(enc(marked), ids, 'v1', proofs)), marked);
  assert.deepEqual(readProtocolIdentifier(enc(marked)), ids);
});

test('proof validation rejects duplicate indices, empty scripts and invalid canonical base64', () => {
  assert.throws(()=>outputScriptProofs([{outputIndex:0,script:Uint8Array.of(1)},{outputIndex:0,script:Uint8Array.of(2)}]),/duplicate/);
  for (const index of [-1,0.5,2**32]) assert.throws(()=>outputScriptProofs([{outputIndex:index,script:Uint8Array.of(1)}]),/index/);
  assert.throws(()=>outputScriptProofs([{outputIndex:0,script:new Uint8Array()}]),/nonempty/);
  for (const scriptBase64 of ['', 'AB==', 'AQ', 'AQ==\n', '____'])
    assert.throws(()=>withRequiredProtocolIdentifier('',ids,'v1',[{outputs:[0],scriptBase64}]),/proof|base64/);
});

test('required proof emission never silently loses metadata on conflicts or overflow', () => {
  assert.throws(()=>withRequiredProtocolIdentifier(enc('not-json'),ids,'v1',proofs),/required/);
  assert.throws(()=>withRequiredProtocolIdentifier(enc(JSON.stringify({kaspacom:{v:1,protocols:ids,outputScripts:[{outputs:[0],scriptBase64:'BA=='}]}})),ids,'v1',proofs),/conflicting/);
  const enormous = outputScriptProofs([{outputIndex:0,script:new Uint8Array(50000).fill(1)}]);
  assert.throws(()=>withRequiredProtocolIdentifier('',ids,'v1',enormous),/required/);
  assert.throws(()=>withRequiredProtocolIdentifier(enc('opaque'),ids),/required/);
  assert.throws(()=>withRequiredProtocolIdentifier(enc(JSON.stringify({padding:'a'.repeat(65536)})),ids),/required/);
  const original=enc('opaque');
  assert.strictEqual(withRequiredProtocolIdentifier(original,ids,'off',proofs),original);
  assert.strictEqual(withProtocolIdentifier(original,ids),original,'optional public helper retains its compatibility behavior');
});

test('existing equal proofs are emitted with canonical grouped indices', () => {
  const payload = '{"kaspacom":{"v":1,"protocols":["kaspacom:kcc20wrapper"],"outputScripts":[{"outputs":[1e0],"scriptBase64":"AQID"},{"outputs":[0],"scriptBase64":"AQID"}]}}';
  const result = dec(withRequiredProtocolIdentifier(enc(payload), ids, 'v1', proofs));
  assert.deepEqual(JSON.parse(result).kaspacom.outputScripts, proofs);
  assert(!result.includes('1e0'));
});

test('snapshot-size base64 proof fits the bounded envelope', () => {
  const script=new Uint8Array(35913).fill(42);
  const payload=withRequiredProtocolIdentifier('', ['kaspacom:kcc20-snapshot'], 'v1', outputScriptProofs([{outputIndex:0,script}]));
  assert(Buffer.from(payload,'hex').length<65536);
});
