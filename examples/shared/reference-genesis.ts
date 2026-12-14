import { BUNDLED_TOKEN_PROFILES, BUNDLED_TOKEN_PROFILE_DIGEST } from '@kaspacom/kcc20-tx-builder/token-profiles.generated';
import { validateTokenProfileRegistry, rebuildProfileToken } from '@kaspacom/kcc20-tx-builder/token-profiles';
import { createKcc20PsktBuilderEngine } from '@kaspacom/kcc20-tx-builder/engine';
import { priceNetworkFee, validateNetworkFeeQuote, type NetworkFeeQuote } from '@kaspacom/kcc20-tx-builder/network-fee';
import type { Runtime, Built, Wallet } from './build.ts';
import { withTimeout } from './timeout.ts';

export type ReferenceGenesisRequest = {
  network: 'testnet-10';
  wallet: Wallet;
  supplyBaseUnits: string;
  fundingOutpoint: { transactionId: string; index: number };
  maxNetworkFeeSompi: string;
};
const PROFILE = 'argent-reference-kcc20-v1';
const PRINCIPAL = 50_000_000n;
function integer(value: string, label: string, maximum = (1n << 63n) - 1n): bigint {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || BigInt(value) > maximum)
    throw new Error(`${label} must be a positive exact integer string within range`);
  return BigInt(value);
}

/** Fixed-supply reference genesis. Never uses the platform's native mint constructor. */
export async function buildReferenceGenesis(wasm: Runtime,
  rpc: Pick<InstanceType<Runtime['RpcClient']>, 'getServerInfo' | 'getUtxosByAddresses'>,
  loadArtifact: (key: string) => Promise<unknown>, request: ReferenceGenesisRequest,
  quote: NetworkFeeQuote): Promise<Built> {
  if (request.network !== 'testnet-10') throw new Error('Reference workflow requires testnet-10');
  const supply = integer(request.supplyBaseUnits, 'Supply');
  const maximumFee = integer(request.maxNetworkFeeSompi, 'Fee cap');
  const owner = request.wallet.kcc20Owner;
  if (!/^[0-9a-f]{64}$/.test(owner) ||
    new wasm.XOnlyPublicKey(owner).toAddress('testnet-10').toString() !== request.wallet.walletAddress)
    throw new Error('Wallet must be the matching testnet Schnorr address');
  if (!/^[0-9a-f]{64}$/.test(request.fundingOutpoint.transactionId) ||
    !Number.isInteger(request.fundingOutpoint.index) || request.fundingOutpoint.index < 0 || request.fundingOutpoint.index > 0xffffffff)
    throw new Error('Invalid funding outpoint');
  validateNetworkFeeQuote(quote, 'testnet-10');
  const info = await withTimeout(rpc.getServerInfo(), 'Node identity');
  if (info.networkId !== 'testnet-10' || !info.isSynced || !info.hasUtxoIndex)
    throw new Error('A synced, UTXO-indexed TN10 node is required');
  const profile = validateTokenProfileRegistry(BUNDLED_TOKEN_PROFILES, BUNDLED_TOKEN_PROFILE_DIGEST)
    .profiles.find(p => p.id === PROFILE);
  if (!profile || profile.nativeExtensions || profile.displayDecimals !== 0)
    throw new Error('Pinned reference profile unavailable');
  const state = { amount: supply.toString(), owner, ownerScheme: 0, borrowScheme: 0,
    borrowGuard: '00'.repeat(32), extensionCommitment: '00'.repeat(32) };
  const script = rebuildProfileToken(profile, await loadArtifact(profile.artifactKey), state);
  const spk = wasm.payToScriptHashScript(script);
  const address = wasm.addressFromScriptPublicKey(spk, 'testnet-10')!.toString();
  const { entries } = await withTimeout(rpc.getUtxosByAddresses({ addresses: [request.wallet.walletAddress] }), 'Funding lookup');
  const coin = entries.find(e => e.outpoint.transactionId === request.fundingOutpoint.transactionId && e.outpoint.index === request.fundingOutpoint.index);
  const walletScript = wasm.payToAddressScript(request.wallet.walletAddress);
  if (!coin || coin.isCoinbase || coin.entry.covenantId || coin.scriptPublicKey.version !== walletScript.version || coin.scriptPublicKey.script !== walletScript.script)
    throw new Error('Funding must be a current plain non-coinbase wallet UTXO');
  const protocol = createKcc20PsktBuilderEngine({ wasm, artifacts: {} }).protocol;
  let fee = 0n;
  for (let attempt = 0; attempt < 12; attempt++) {
    if (fee > maximumFee) throw new Error('Required network fee exceeds explicit cap');
    const change = coin.amount - PRINCIPAL - fee;
    if (change < PRINCIPAL) throw new Error('Choose a larger funding UTXO; change must retain at least 0.5 KAS');
    const tx = new wasm.Transaction({ version: 1, lockTime: 0n,
      inputs: [{ previousOutpoint: coin.outpoint, utxo: coin, sequence: 0n, sigOpCount: 0, computeBudget: 30 }],
      outputs: [new wasm.TransactionOutput(PRINCIPAL, spk), new wasm.TransactionOutput(change, walletScript)],
      subnetworkId: '00'.repeat(20), gas: 0n, payload: '' });
    tx.populateGenesisCovenants([new wasm.GenesisCovenantGroup(0, [0])]);
    tx.finalize();
    const covenantId = tx.outputs[0].covenant!.covenantId.toString();
    if (covenantId !== wasm.covenantId(coin.outpoint, [{ index: 0, output: tx.outputs[0] }]).toString())
      throw new Error('Genesis identity mismatch');
    const predicted = wasm.Transaction.deserializeFromSafeJSON(tx.serializeToSafeJSON());
    predicted.inputs[0].signatureScript = '41' + '00'.repeat(64) + '01';
    const masses = protocol.calculateToccataV1NonContextualMass(predicted, 'reference genesis');
    const storageMass = protocol.calculateToccataStorageMass(predicted, 'reference genesis');
    if (masses.computeMass > 450000n || masses.transientMass > 900000n || storageMass > 450000n)
      throw new Error('Reference genesis exceeds conservative signed mass target');
    const priced = priceNetworkFee(quote, { computeMass: masses.computeMass, transientMass: masses.transientMass, storageMass });
    const required = BigInt(priced.requiredFeeSompi);
    if (required > fee) { fee = required; continue; }
    validateNetworkFeeQuote(quote, 'testnet-10');
    return { psktTransactionJson: tx.serializeToSafeJSON(), signInputs: [{ index: 0, sighashType: 1 }],
      submitTransactionSupported: true,
      networkFee: { quote, requiredFeeSompi: required.toString(), paidFeeSompi: fee.toString() },
      metadata: { workflow: 'argent-reference-genesis/v1', network: request.network, profileId: PROFILE,
        covenantId, covenantOutputIndex: 0, contractAddress: address, redeemScriptHex: Buffer.from(script).toString('hex'),
        supplyBaseUnits: supply.toString(), decimals: 0, principalSompi: PRINCIPAL.toString(),
        state, expectedTransactionId: tx.id, status: 'unsigned', historyComplete: false } };
  }
  throw new Error('Network fee calculation did not converge');
}
