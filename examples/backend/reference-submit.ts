import { readFile, open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { runtime } from './runtime.ts';
import { attachScripts } from '../shared/signing.ts';
import { broadcastSend } from '../shared/wallet-send.ts';
import { withTimeout } from '../shared/timeout.ts';
import type { Built } from '../shared/build.ts';
// Signing belongs to the wallet. This command accepts its signed safe JSON only.
const [builtPath, signedPath, journalPath] = process.argv.slice(2);
if (!builtPath || !signedPath || !journalPath || !process.env.KASPA_WRPC_URL)
  throw new Error('Usage: KASPA_WRPC_URL=<TN10 node> npm run reference:submit -- built.json signed.json NEW-journal.json');
const wasm = await runtime();
const built: Built = JSON.parse(await readFile(builtPath, 'utf8'));
if (built.metadata.workflow !== 'argent-reference-genesis/v1' || built.metadata.network !== 'testnet-10')
  throw new Error('Expected the reference genesis workflow result');
const signed = attachScripts(wasm, await readFile(signedPath, 'utf8'), built);
const rpc = new wasm.RpcClient({ url: process.env.KASPA_WRPC_URL, networkId: 'testnet-10', encoding: wasm.Encoding.Borsh });
try {
  await withTimeout(rpc.connect(), 'Connect');
  const response = await broadcastSend(wasm, rpc, signed, async record => {
    // Exclusive create: an ambiguous earlier submission must be reconciled, not repeated.
    const file = await open(journalPath, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify({ ...record, metadata: built.metadata,
        state: 'signed-before-broadcast', createdAt: new Date().toISOString() }, null, 2));
      await file.sync();
    } finally { await file.close(); }
    const directory = await open(dirname(resolve(journalPath)), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  });
  console.log(JSON.stringify({ state: 'broadcast-response', transactionId: response.transactionId,
    covenantId: built.metadata.covenantId, journalPath, indexed: false, marketActive: false }, null, 2));
} finally { await withTimeout(rpc.disconnect(), 'Disconnect', 5000); }
