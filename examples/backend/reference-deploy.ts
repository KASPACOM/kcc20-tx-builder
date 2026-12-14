import { readFile } from 'node:fs/promises';
import { runtime, loadArtifact } from './runtime.ts';
import { buildReferenceGenesis } from '../shared/reference-genesis.ts';
import { nodePriorityQuote } from '../shared/priority-fee.ts';
import { withTimeout } from '../shared/timeout.ts';
if (!process.argv[2] || !process.env.KASPA_WRPC_URL)
  throw new Error('Usage: KASPA_WRPC_URL=<TN10 node> npm run reference:deploy -- request.json');
const wasm = await runtime();
const rpc = new wasm.RpcClient({ url: process.env.KASPA_WRPC_URL, networkId: 'testnet-10', encoding: wasm.Encoding.Borsh });
try {
  const request = JSON.parse(await readFile(process.argv[2], 'utf8'));
  await withTimeout(rpc.connect(), 'Connect');
  console.log(JSON.stringify(await buildReferenceGenesis(wasm, rpc, loadArtifact, request, await nodePriorityQuote(rpc)), null, 2));
} finally { await withTimeout(rpc.disconnect(), 'Disconnect', 5000); }
