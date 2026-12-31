import { requireHex32 } from './sale-common.js';
import { copyArtifactData, isPreviousArtifact, requirePreviousProtocolNetwork } from './artifact-revisions.js';
import { KCC20_PLATFORM_PROTOCOL_FEE_RECIPIENT } from "./protocol.js";
import { bytesToHex, asciiToBytes32 } from "./encoding.js";
import { assertKcc20ArtifactScriptHash } from "./artifacts.js";
import {
  buildControllerGenesisPlan, buildBootstrapGenesisPlan,
  buildSnapshotStartPlan, buildSnapshotTokenMetadata, snapshotPeerPlanCommitment,
} from "./snapshot-signerless.js";
import { deriveSnapshotTokenId } from "./snapshot-signerless-transactions.js";

export const SNAPSHOT_DEPLOYMENT_PROTOCOL = "signerless-start-v2" as const;
// A covenant UTXO occupies two Toccata storage units. Two KAS keeps all
// sixteen covenant outputs at the supported eight-shard maximum safely below
// the 500k persistent-storage mass limit; 0.5 KAS does not.
export const SNAPSHOT_DEPLOYMENT_CELL_SOMPI = 200_000_000n;
export interface SnapshotDeploymentShard {
  shardIndex: number;
  globalIndexStart: number;
  holderCount: number;
  depth: number;
  allocationTotal: string;
  initialRoot: string;
  controllerId?: string;
  genesisOutpoint?: { transactionId: string; index: number };
}
export interface SnapshotDeploymentDefinition {
  migrationId: string;
  manifestCommitment: string;
  context: string;
  creator: string;
  ticker: string;
  displayScale: string;
  totalSupply: string;
  claimNotBeforeDaaScore: string;
  shards: SnapshotDeploymentShard[];
  /** Exact committed controller, reserve and bootstrap principal; defaults to 2 KAS. */
  cellSompi?: string;
  /** Approved historical commitments, used only to reconstruct previous DEV deployments. */
  historicalMetadata?: { name?: string; treasury?: string; protocolFeeRecipient?: string; protocolFeeBps?: string };
  bootstrapId?: string;
  bootstrapOutpoint?: { transactionId: string; index: number };
}
export interface SnapshotArtifacts {
  controllerArtifact: any;
  bootstrapArtifact: any;
  kcc20Artifact: any;
}

/** Shared current-deployment metadata rules, before any genesis funding. */
export function normalizeCurrentSnapshotMetadata(metadata: Record<string, any>) {
  for (const field of ["ticker", "name"]) {
    const text = metadata[field];
    if (typeof text !== "string" || text !== text.trim() || !/^[\x20-\x7e]{1,32}$/.test(text)) {
      throw new Error(`snapshot ${field} must be 1..32 canonical printable ASCII bytes`);
    }
  }
  const creator = requireHex32(metadata.creator, "snapshot creator");
  const recipient = requireHex32(metadata.protocolFeeRecipient ?? KCC20_PLATFORM_PROTOCOL_FEE_RECIPIENT, "snapshot protocol recipient");
  if (recipient !== KCC20_PLATFORM_PROTOCOL_FEE_RECIPIENT) throw new Error("snapshot requires the fixed KaspaCom protocol recipient");
  if (requireHex32(metadata.treasury ?? creator, "snapshot treasury") !== creator ||
    metadata.name !== metadata.ticker || BigInt(metadata.protocolFeeBps ?? 0) !== 0n) {
    throw new Error("new snapshot metadata differs from the supported deployment policy");
  }
  return { ...metadata, ticker: metadata.ticker as string, name: metadata.name as string, creator, treasury: creator, protocolFeeRecipient: recipient, protocolFeeBps: 0 };
}

/** Pure deterministic planning. IDs must come from independently confirmed genesis outputs. */
export function prepareSnapshotDeployment(kw: any, definition: SnapshotDeploymentDefinition, artifacts: SnapshotArtifacts) {
  artifacts = copyArtifactData(artifacts);
  assertKcc20ArtifactScriptHash("KCC20.placeholder.json", artifacts.kcc20Artifact);
  assertKcc20ArtifactScriptHash("KCC20SnapshotBootstrap.placeholder.json", artifacts.bootstrapArtifact);
  assertKcc20ArtifactScriptHash("KCC20SnapshotController.placeholder.json", artifacts.controllerArtifact);
  const metadata = normalizeCurrentSnapshotMetadata({ creator: definition.creator, ticker: definition.ticker, name: definition.ticker });
  return planSnapshotDeployment(kw, { ...definition, creator: metadata.creator, ticker: metadata.ticker }, artifacts, KCC20_PLATFORM_PROTOCOL_FEE_RECIPIENT);
}

/** Read-side reconstruction of already accepted DEV programs; never used by genesis builders. */
export function reconstructSnapshotDeployment(kw: any, definition: SnapshotDeploymentDefinition, artifacts: SnapshotArtifacts, network: string) {
  artifacts = copyArtifactData(artifacts);
  const previous = isPreviousArtifact("KCC20.placeholder.json", artifacts.kcc20Artifact);
  if (!previous) return prepareSnapshotDeployment(kw, definition, artifacts);
  requirePreviousProtocolNetwork(network);
  if (!isPreviousArtifact("KCC20SnapshotBootstrap.placeholder.json", artifacts.bootstrapArtifact)
    || !isPreviousArtifact("KCC20SnapshotController.placeholder.json", artifacts.controllerArtifact)) {
    throw new Error("Previous snapshot reconstruction requires exact matching artifacts");
  }
  return planSnapshotDeployment(kw, definition, artifacts, definition.historicalMetadata?.protocolFeeRecipient ?? definition.creator, definition.historicalMetadata);
}

function planSnapshotDeployment(kw: any, definition: SnapshotDeploymentDefinition, artifacts: SnapshotArtifacts, protocolRecipient: string, historical?: SnapshotDeploymentDefinition["historicalMetadata"]) {
  const rawCell = definition.cellSompi === undefined
    ? SNAPSHOT_DEPLOYMENT_CELL_SOMPI.toString() : definition.cellSompi;
  if (typeof rawCell !== "string" || !/^[1-9][0-9]*$/.test(rawCell)) {
    throw new Error("snapshot cellSompi must be a canonical positive integer");
  }
  const cellSompi = BigInt(rawCell);
  if (cellSompi < 50_000_000n || cellSompi > 9_223_372_036_854_775_807n) {
    throw new Error("snapshot cellSompi must be at least 0.5 KAS and fit signed 64 bits");
  }
  const shards = [...definition.shards].sort((a, b) => a.shardIndex - b.shardIndex);
  if (!shards.length || shards.length > 8 || shards.some((s, i) => s.shardIndex !== i)) {
    throw new Error("snapshot requires 1..8 contiguous shards");
  }
  if (shards.reduce((sum, shard) => sum + BigInt(shard.allocationTotal), 0n) !== BigInt(definition.totalSupply)) {
    throw new Error("shard allocations do not equal fixed token supply");
  }
  const extension = {
    kind: BigInt(definition.totalSupply) > 9_223_372_036_854_775_807n ? 2 : 1,
    creator: definition.creator, ticker: bytesToHex(asciiToBytes32(definition.ticker)),
    name: bytesToHex(asciiToBytes32(historical?.name ?? definition.ticker)), displayScale: definition.displayScale,
    maxSupply: definition.totalSupply, mintLaneCount: 1, mintPolicy: 0, mintPriceSompi: "0",
    treasury: historical?.treasury ?? definition.creator, protocolFeeRecipient: protocolRecipient, protocolFeeBps: historical?.protocolFeeBps ?? "0",
  };
  const metadata = buildSnapshotTokenMetadata({
    ...extension, migrationId: definition.migrationId, totalAllocation: definition.totalSupply,
  } as any);
  const common = {
    ...artifacts, migrationId: definition.migrationId, migrationCommitment: definition.migrationId,
    manifestCommitment: definition.manifestCommitment, context: definition.context,
    holderExtensionCommitment: metadata.holderExtensionCommitment,
    claimNotBeforeDaaScore: definition.claimNotBeforeDaaScore, shardCount: shards.length,
    controllerCellKas: cellSompi,
    reserveCellKas: cellSompi,
  };
  const placeholder = "01".repeat(32);
  const controllerPlans = shards.map(shard => buildControllerGenesisPlan({
    ...common, shard, deploymentGuardCommitment: shard.shardIndex === 0 ? placeholder : "00".repeat(32),
  } as any));
  const peerPending = shards.slice(1).find(s => !s.controllerId || !s.genesisOutpoint);
  if (peerPending) return {
    stage: "controller-deploy" as const, shard: peerPending.shardIndex,
    plan: controllerPlans[peerPending.shardIndex], holderExtensionCommitment: metadata.holderExtensionCommitment,
    extension,
  };
  const peerCommitment = snapshotPeerPlanCommitment({
    migrationCommitment: definition.migrationId, manifestCommitment: definition.manifestCommitment,
    shards: shards.map((shard, i) => ({ controllerId: shard.controllerId ?? placeholder, state: controllerPlans[i].controllerState })),
  });
  controllerPlans[0] = buildControllerGenesisPlan({
    ...common, shard: shards[0], deploymentGuardCommitment: peerCommitment,
  } as any);
  if (!shards[0].controllerId || !shards[0].genesisOutpoint) return {
    stage: "controller-deploy" as const, shard: 0, plan: controllerPlans[0],
    holderExtensionCommitment: metadata.holderExtensionCommitment, extension,
  };
  const committedShards = shards.map((shard, i) => ({ controllerId: shard.controllerId!, state: controllerPlans[i].controllerState }));
  const reserves = shards.map(shard => ({
    amount: shard.allocationTotal, owner: shard.controllerId!, ownerScheme: 4,
    borrowScheme: 0, borrowGuard: "00".repeat(32), extensionCommitment: metadata.holderExtensionCommitment,
  }));
  const tokenId = deriveSnapshotTokenId(kw, {
    controllerGenesisOutpoint: shards[0].genesisOutpoint, reserves, kcc20Artifact: artifacts.kcc20Artifact,
    reserveCellKas: cellSompi,
  });
  const bootstrapPlan = buildBootstrapGenesisPlan({
    ...common, expectedTokenId: tokenId, totalSupply: definition.totalSupply, shards: committedShards,
    bootstrapCellKas: cellSompi,
  } as any);
  return {
    stage: definition.bootstrapId ? "snapshot-start" as const : "bootstrap-deploy" as const,
    plan: definition.bootstrapId ? buildSnapshotStartPlan({
      ...artifacts, migrationId: definition.migrationId, bootstrapId: definition.bootstrapId,
      bootstrapState: bootstrapPlan.bootstrapState, shards: committedShards,
    }) : bootstrapPlan,
    tokenId, holderExtensionCommitment: metadata.holderExtensionCommitment,
    extension, controllers: committedShards,
  };
}
