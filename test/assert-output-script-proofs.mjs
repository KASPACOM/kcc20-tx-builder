import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function assertOutputScriptProofs(name, kw, transaction) {
  const tx = JSON.parse(transaction.serializeToSafeJSON());
  const payload = JSON.parse(Buffer.from(tx.payload, 'hex').toString('utf8'));
  const groups = payload.kaspacom?.outputScripts;
  assert(Array.isArray(groups) && groups.length, `${name}: missing deployment proof`);
  assert(Buffer.from(tx.payload, 'hex').length <= 65536);
  const seen = new Set();
  for (const group of groups) {
    const script = Uint8Array.from(Buffer.from(group.scriptBase64, 'base64'));
    assert(script.length > 0);
    assert.equal(Buffer.from(script).toString('base64'), group.scriptBase64);
    assert(group.outputs.length > 0);
    for (const index of group.outputs) {
      assert(!seen.has(index), `${name}: duplicate proof output`); seen.add(index);
      assert.equal(transaction.outputs[index].scriptPublicKey.script, kw.payToScriptHashScript(script).script);
      assert(transaction.outputs[index].covenant?.covenantId, `${name}: missing native genesis binding`);
    }
  }
  if (process.env.OUTPUT_SCRIPT_FIXTURE_DIR) {
    mkdirSync(process.env.OUTPUT_SCRIPT_FIXTURE_DIR, {recursive:true});
    writeFileSync(join(process.env.OUTPUT_SCRIPT_FIXTURE_DIR, `${name}.json`), JSON.stringify({
      format:'builder-output-script-proof-fixture/v1', network:'testnet-10', accepted:false,
      signed:false, broadcast:false, transaction:tx,
    }, null, 2)+'\n');
  }
}
