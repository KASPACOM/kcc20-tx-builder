// @ts-nocheck
import { withRequiredProtocolIdentifier as withProtocolIdentifier, protocolsForBuilder, outputScriptProofs } from "./protocol-identifier.js";
import {
  buildKcc20ScriptForState,
  buildKcc20TransferSigScript,
  holderExtensionCommitment,
  ownerAuthorizationWitness,
  p2pkOwnerWitness,
  templateParts,
} from "./abi.js";
import {
  buildClaimSignatureScripts,
  buildSnapshotStartSignatureScripts,
  encodeSnapshotBootstrapState,
  encodeSnapshotControllerState,
  parseSnapshotBootstrapState,
  parseSnapshotControllerState,
  transitionClaim,
  ZERO_32,
} from "./snapshot-signerless.js";

const NATIVE_SUBNETWORK_ID = "00".repeat(20);
const MAX_I64 = 9_223_372_036_854_775_807n;
const WIDE_SUPPLY_ARGUMENT_TYPE = "u64[2]";
const MAX_COMPUTE_BUDGET = 65_535;
const DEFAULT_COVENANT_COMPUTE_BUDGET = 1_000;
const START_CONTROLLER_COMPUTE_BUDGET = 100;
const PREDICTED_P2PK_SIGNATURE_SCRIPT_BYTES = 66n;
const TOCCATA_MASS_PER_TX_BYTE = 1n;
const TOCCATA_MASS_PER_SCRIPT_PUBLIC_KEY_BYTE = 10n;
const TOCCATA_MASS_PER_COMPUTE_BUDGET_UNIT = 100n;
const TOCCATA_TRANSIENT_MASS_PER_BYTE = 4n;
const TOCCATA_STORAGE_MASS_PARAMETER = 1_000_000_000_000n;
const TOCCATA_UTXO_FIXED_STORAGE_BYTES = 63n;
const TOCCATA_UTXO_STORAGE_UNIT_BYTES = 100n;

export const SNAPSHOT_START_MASS_LIMITS = Object.freeze({
  compute: 500_000n,
  storage: 500_000n,
  transient: 1_000_000n,
});

/**
 * Predict the signed TN10 mass triplet while the public funding signature is
 * still absent. Covenant inputs already contain their final static witnesses;
 * the only remaining size is one canonical Schnorr P2PK signature script.
 */
export function calculateSnapshotStartPredictedSignedMass(
  transaction,
  fundingInputIndex,
) {
  const json = safeTransactionJson(transaction, "snapshot start mass");
  if (
    Number(json.version) !== 1 ||
    !Array.isArray(json.inputs) ||
    !Array.isArray(json.outputs) ||
    !Number.isInteger(fundingInputIndex) ||
    fundingInputIndex < 0 ||
    fundingInputIndex >= json.inputs.length
  ) {
    throw new Error("snapshot start mass transaction shape is invalid");
  }

  let estimatedSerializedSize = 2n + 8n + 8n + 8n + 20n + 8n + 32n + 8n;
  let computeBudgetUnits = 0n;
  for (const [index, input] of json.inputs.entries()) {
    let signatureScriptBytes = hexByteLength(
      input?.signatureScript ?? "",
      `snapshot start input ${index} signature script`,
    );
    if (index === fundingInputIndex && signatureScriptBytes === 0n) {
      signatureScriptBytes = PREDICTED_P2PK_SIGNATURE_SCRIPT_BYTES;
    }
    const computeBudget = Number(input?.computeBudget);
    if (
      !Number.isInteger(computeBudget) ||
      computeBudget < 0 ||
      computeBudget > MAX_COMPUTE_BUDGET
    ) {
      throw new Error(
        `snapshot start input ${index} compute budget is invalid`,
      );
    }
    estimatedSerializedSize += 32n + 4n + 8n + signatureScriptBytes + 8n + 2n;
    computeBudgetUnits += BigInt(computeBudget);
  }

  let totalScriptPublicKeySize = 0n;
  for (const [index, output] of json.outputs.entries()) {
    const serializedScriptBytes = hexByteLength(
      output?.scriptPublicKey,
      `snapshot start output ${index} script public key`,
    );
    if (serializedScriptBytes < 2n) {
      throw new Error(
        `snapshot start output ${index} script public key is invalid`,
      );
    }
    const scriptBytes = serializedScriptBytes - 2n;
    estimatedSerializedSize +=
      8n + 2n + 8n + scriptBytes + (output?.covenant ? 34n : 0n);
    totalScriptPublicKeySize += serializedScriptBytes;
  }
  estimatedSerializedSize += hexByteLength(
    json.payload ?? "",
    "snapshot start payload",
  );

  const computeMass =
    estimatedSerializedSize * TOCCATA_MASS_PER_TX_BYTE +
    totalScriptPublicKeySize * TOCCATA_MASS_PER_SCRIPT_PUBLIC_KEY_BYTE +
    computeBudgetUnits * TOCCATA_MASS_PER_COMPUTE_BUDGET_UNIT;
  const transientMass =
    estimatedSerializedSize * TOCCATA_TRANSIENT_MASS_PER_BYTE;
  const storageMass = snapshotStorageMass(json);
  return { computeMass, storageMass, transientMass, estimatedSerializedSize };
}

export function assertSnapshotStartPredictedSignedMass(
  transaction,
  fundingInputIndex,
) {
  const mass = calculateSnapshotStartPredictedSignedMass(
    transaction,
    fundingInputIndex,
  );
  const exceeded = Object.entries({
    compute: mass.computeMass,
    storage: mass.storageMass,
    transient: mass.transientMass,
  }).filter(
    ([dimension, value]) => value > SNAPSHOT_START_MASS_LIMITS[dimension],
  );
  if (exceeded.length === 0) return mass;
  const error = new Error(
    `snapshot start predicted signed mass exceeds TN10 limits: ${exceeded
      .map(
        ([dimension, value]) =>
          `${dimension} ${value}/${SNAPSHOT_START_MASS_LIMITS[dimension]}`,
      )
      .join(", ")}`,
  );
  error.code = "SNAPSHOT_START_MASS_EXCEEDED";
  error.details = {
    mass,
    limits: SNAPSHOT_START_MASS_LIMITS,
  };
  throw error;
}

export function buildSnapshotKcc20DeploymentPayload({
  creator,
  ticker,
  name,
  displayScale,
  totalSupply,
  holderExtensionCommitment: expectedHolderExtensionCommitment,
  migrationId,
  manifestCommitment,
  reserves,
  treasury = creator,
  protocolFeeRecipient = creator,
  protocolFeeBps = 0,
}) {
  const normalizedCreator = hex32(creator, "snapshot token creator");
  const normalizedTreasury = hex32(treasury, "snapshot token treasury");
  const normalizedFeeRecipient = hex32(
    protocolFeeRecipient,
    "snapshot token protocol fee recipient",
  );
  const normalizedTicker = printableText(ticker, "snapshot token ticker");
  const normalizedName = printableText(name, "snapshot token name");
  const normalizedDisplayScale = positiveI64(
    displayScale,
    "snapshot token display scale",
  );
  const normalizedTotalSupply = positiveWideAmount(
    totalSupply,
    "snapshot token total supply",
  );
  const normalizedProtocolFeeBps = nonnegativeI64(
    protocolFeeBps,
    "snapshot token protocol fee bps",
  );
  if (normalizedProtocolFeeBps > 10_000n) {
    throw new Error("snapshot token protocol fee bps exceeds 10000");
  }
  const normalizedMigrationId = hex32(migrationId, "snapshot migration id");
  const normalizedManifestCommitment = hex32(
    manifestCommitment,
    "snapshot manifest commitment",
  );
  if (!Array.isArray(reserves) || reserves.length < 1 || reserves.length > 8) {
    throw new Error("snapshot token reserves must contain 1..8 shards");
  }
  const normalizedReserves = reserves.map((reserve, index) => ({
    shardIndex: index.toString(),
    amount: positiveI64(
      reserve?.amount,
      `snapshot reserve ${index} amount`,
    ).toString(),
    owner: hex32(reserve?.owner, `snapshot reserve ${index} owner`),
    ownerScheme: Number(reserve?.ownerScheme),
  }));
  if (
    normalizedReserves.some((reserve) => reserve.ownerScheme !== 4) ||
    normalizedReserves.reduce(
      (sum, reserve) => sum + BigInt(reserve.amount),
      0n,
    ) !== normalizedTotalSupply
  ) {
    throw new Error(
      "snapshot token reserves must be covenant-owned and conserve total supply",
    );
  }
  const extension = {
    kind: normalizedTotalSupply > MAX_I64 ? 2 : 1,
    creator: hexBytes(normalizedCreator, "snapshot token creator"),
    ticker: fixedText32(normalizedTicker, "snapshot token ticker"),
    name: fixedText32(normalizedName, "snapshot token name"),
    displayScale: normalizedDisplayScale,
    maxSupply: normalizedTotalSupply,
    mintLaneCount: 1n,
    mintPolicy: 0,
    mintPriceSompi: 0n,
    treasury: hexBytes(normalizedTreasury, "snapshot token treasury"),
    protocolFeeRecipient: hexBytes(
      normalizedFeeRecipient,
      "snapshot token protocol fee recipient",
    ),
    protocolFeeBps: normalizedProtocolFeeBps,
  };
  const computedCommitment = bytesHex(holderExtensionCommitment(extension));
  const expectedCommitment = hex32(
    expectedHolderExtensionCommitment,
    "snapshot holder extension commitment",
  );
  if (computedCommitment !== expectedCommitment) {
    throw new Error(
      "snapshot token metadata does not open the committed holder extension",
    );
  }

  const firstReserve = normalizedReserves[0];
  const args = [
    claimArg("creator", "byte[32]", normalizedCreator),
    supplyClaimArg("maxSupply", normalizedTotalSupply),
    claimArg("mintLaneCount", "u64", "1"),
    supplyClaimArg("premintSupply", normalizedTotalSupply),
    claimArg("premintRecipient", "byte[32]", firstReserve.owner),
    claimArg("premintOwnerScheme", "u64", "4"),
    claimArg("mintPolicy", "u64", "0"),
    claimArg("displayScale", "u64", normalizedDisplayScale.toString()),
    claimArg("mintPriceSompi", "u64", "0"),
    claimArg("treasury", "byte[32]", normalizedTreasury),
    claimArg("protocolFeeRecipient", "byte[32]", normalizedFeeRecipient),
    claimArg("protocolFeeBps", "u64", normalizedProtocolFeeBps.toString()),
    claimArg("ticker", "string", normalizedTicker),
    claimArg("name", "string", normalizedName),
    claimArg("holderExtensionCommitment", "byte[32]", expectedCommitment),
    claimArg("snapshotMigrationId", "byte[32]", normalizedMigrationId),
    claimArg(
      "snapshotManifestCommitment",
      "byte[32]",
      normalizedManifestCommitment,
    ),
    claimArg("snapshotReserves", "object", normalizedReserves),
  ];
  const payload = new TextEncoder().encode(
    JSON.stringify({ tn10: { v: 1, tmpl: "KCC20", args } }),
  );
  parseSnapshotKcc20DeploymentPayload(payload);
  return payload;
}

export function parseSnapshotKcc20DeploymentPayload(payload) {
  let decoded;
  try {
    decoded = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(payload ?? [])),
    );
  } catch {
    throw new Error("snapshot KCC20 deployment payload is not valid JSON");
  }
  const envelope = decoded?.tn10;
  if (
    envelope?.v !== 1 ||
    envelope?.tmpl !== "KCC20" ||
    !Array.isArray(envelope?.args)
  ) {
    throw new Error("snapshot KCC20 deployment payload envelope is invalid");
  }
  const argumentsByName = new Map();
  for (const argument of envelope.args) {
    const name = String(argument?.name ?? "");
    if (!name || argumentsByName.has(name)) {
      throw new Error("snapshot KCC20 deployment arguments are ambiguous");
    }
    argumentsByName.set(name, argument);
  }

  const creator = deploymentHexArgument(argumentsByName, "creator");
  const maxSupply = deploymentSupplyArgument(argumentsByName, "maxSupply");
  const premintSupply = deploymentSupplyArgument(
    argumentsByName,
    "premintSupply",
  );
  if (
    maxSupply.amount !== premintSupply.amount ||
    maxSupply.type !== premintSupply.type
  ) {
    throw new Error("snapshot fixed deployment must premint its full supply");
  }
  const mintLaneCount = deploymentI64Argument(argumentsByName, "mintLaneCount");
  const premintRecipient = deploymentHexArgument(
    argumentsByName,
    "premintRecipient",
  );
  const premintOwnerScheme = deploymentI64Argument(
    argumentsByName,
    "premintOwnerScheme",
  );
  const mintPolicy = deploymentI64Argument(argumentsByName, "mintPolicy");
  const displayScale = deploymentI64Argument(argumentsByName, "displayScale");
  const mintPriceSompi = deploymentI64Argument(
    argumentsByName,
    "mintPriceSompi",
  );
  const treasury = deploymentHexArgument(argumentsByName, "treasury");
  const protocolFeeRecipient = deploymentHexArgument(
    argumentsByName,
    "protocolFeeRecipient",
  );
  const protocolFeeBps = deploymentI64Argument(
    argumentsByName,
    "protocolFeeBps",
  );
  const ticker = deploymentTextArgument(argumentsByName, "ticker");
  const name = deploymentTextArgument(argumentsByName, "name");
  const expectedHolderCommitment = deploymentHexArgument(
    argumentsByName,
    "holderExtensionCommitment",
  );
  const migrationId = deploymentHexArgument(
    argumentsByName,
    "snapshotMigrationId",
  );
  const manifestCommitment = deploymentHexArgument(
    argumentsByName,
    "snapshotManifestCommitment",
  );
  if (
    mintLaneCount !== 1n ||
    premintOwnerScheme !== 4n ||
    mintPolicy !== 0n ||
    mintPriceSompi !== 0n ||
    protocolFeeBps > 10_000n
  ) {
    throw new Error("snapshot KCC20 fixed deployment policy is invalid");
  }

  const reservesArgument = argumentsByName.get("snapshotReserves");
  if (
    reservesArgument?.type !== "object" ||
    !Array.isArray(reservesArgument?.value) ||
    reservesArgument.value.length < 1 ||
    reservesArgument.value.length > 8
  ) {
    throw new Error("snapshot KCC20 deployment reserves are invalid");
  }
  const reserves = reservesArgument.value.map((reserve, index) => {
    if (String(reserve?.shardIndex) !== String(index)) {
      throw new Error("snapshot KCC20 reserve indexes must be contiguous");
    }
    const amount = positiveI64(
      reserve?.amount,
      `snapshot reserve ${index} amount`,
    );
    const owner = hex32(reserve?.owner, `snapshot reserve ${index} owner`);
    if (Number(reserve?.ownerScheme) !== 4) {
      throw new Error("snapshot KCC20 reserves must use covenant-id owners");
    }
    return { shardIndex: index, amount, owner, ownerScheme: 4 };
  });
  if (
    reserves.reduce((sum, reserve) => sum + reserve.amount, 0n) !==
      maxSupply.amount ||
    premintRecipient !== reserves[0].owner
  ) {
    throw new Error("snapshot KCC20 reserves do not conserve the fixed supply");
  }

  const actualHolderCommitment = bytesHex(
    holderExtensionCommitment({
      kind: maxSupply.type === WIDE_SUPPLY_ARGUMENT_TYPE ? 2 : 1,
      creator: hexBytes(creator, "snapshot token creator"),
      ticker: fixedText32(ticker, "snapshot token ticker"),
      name: fixedText32(name, "snapshot token name"),
      displayScale,
      maxSupply: maxSupply.amount,
      mintLaneCount,
      mintPolicy: Number(mintPolicy),
      mintPriceSompi,
      treasury: hexBytes(treasury, "snapshot token treasury"),
      protocolFeeRecipient: hexBytes(
        protocolFeeRecipient,
        "snapshot token protocol fee recipient",
      ),
      protocolFeeBps,
    }),
  );
  if (actualHolderCommitment !== expectedHolderCommitment) {
    throw new Error(
      "snapshot KCC20 deployment does not open its holder commitment",
    );
  }

  return {
    creator,
    maxSupply: maxSupply.amount,
    maxSupplyLimbs: maxSupply.limbs,
    premintSupply: premintSupply.amount,
    premintSupplyLimbs: premintSupply.limbs,
    premintRecipient,
    displayScale,
    ticker,
    name,
    holderExtensionCommitment: expectedHolderCommitment,
    migrationId,
    manifestCommitment,
    reserves,
  };
}

export function buildSnapshotControllerScriptForState(artifact, state) {
  return scriptForState(
    artifact,
    encodeSnapshotControllerState(state),
    "snapshot controller",
  );
}

export function buildSnapshotBootstrapScriptForState(artifact, state) {
  return scriptForState(
    artifact,
    encodeSnapshotBootstrapState(state),
    "snapshot bootstrap",
  );
}

export function deriveSnapshotTokenId(
  kw,
  { controllerGenesisOutpoint, reserves, kcc20Artifact, reserveCellKas },
) {
  const outputs = reserves.map(
    (state) =>
      new kw.TransactionOutput(
        positiveI64(reserveCellKas, "reserve cell KAS"),
        kw.payToScriptHashScript(
          buildKcc20ScriptForState(kcc20Artifact, parseKcc20State(state)),
        ),
      ),
  );
  return kw
    .covenantId(
      canonicalOutpoint(
        controllerGenesisOutpoint,
        "shard-zero controller outpoint",
      ),
      outputs.map((output, index) => ({ index, output })),
    )
    .toString();
}

export function buildControllerGenesisUnsignedTransaction(
  kw,
  {
    plan,
    controllerArtifact,
    fundingInput,
    changeAddress,
    feeSompi,
    payload = null,
    protocolIdentifier = "v1",
  },
) {
  requirePlan(plan, "snapshot-controller-genesis-plan");
  const script = buildSnapshotControllerScriptForState(
    controllerArtifact,
    parseSnapshotControllerState(plan.controllerState),
  );
  return genesisEnvelope(kw, {
    plan,
    fundingInput,
    changeAddress,
    feeSompi,
    protocolIdentifier,
    payload:
      payload ??
      deploymentPayload(
        "KCC20SnapshotController",
        "controllerState",
        plan.controllerState,
      ),
    script,
    cellKas: BigInt(plan.controllerCellKas),
    role: "snapshot-controller",
  });
}

export function buildBootstrapGenesisUnsignedTransaction(
  kw,
  {
    plan,
    bootstrapArtifact,
    fundingInput,
    changeAddress,
    feeSompi,
    payload = null,
    protocolIdentifier = "v1",
  },
) {
  requirePlan(plan, "snapshot-bootstrap-genesis-plan");
  const script = buildSnapshotBootstrapScriptForState(
    bootstrapArtifact,
    parseSnapshotBootstrapState(plan.bootstrapState),
  );
  return genesisEnvelope(kw, {
    plan,
    fundingInput,
    changeAddress,
    feeSompi,
    protocolIdentifier,
    payload:
      payload ??
      deploymentPayload(
        "KCC20SnapshotBootstrap",
        "bootstrapState",
        plan.bootstrapState,
      ),
    script,
    cellKas: BigInt(plan.bootstrapCellKas),
    role: "snapshot-bootstrap",
  });
}

export function buildSnapshotStartUnsignedTransaction(
  kw,
  {
    plan,
    bootstrapArtifact,
    controllerArtifact,
    kcc20Artifact,
    bootstrapInput,
    controllerInputs,
    fundingInput,
    changeAddress,
    feeSompi,
    payload = new Uint8Array() as Uint8Array<ArrayBufferLike>,
    protocolIdentifier = "v1",
  },
) {
  requirePlan(plan, "snapshot-start-plan");
  if (
    !Array.isArray(controllerInputs) ||
    controllerInputs.length !== plan.controllers.length
  ) {
    throw new Error("snapshot start requires every committed controller input");
  }
  const bootstrapState = parseSnapshotBootstrapState(plan.bootstrapState);
  assertCovenantInputMatches(kw, {
    input: bootstrapInput,
    expectedScript: buildSnapshotBootstrapScriptForState(
      bootstrapArtifact,
      bootstrapState,
    ),
    expectedAmount: plan.bootstrapCellKas,
    label: "bootstrap input",
  });
  const controllerStatesBefore = plan.controllers.map((controller, index) => {
    const state = parseSnapshotControllerState(controller.stateBefore);
    assertCovenantInputMatches(kw, {
      input: controllerInputs[index],
      expectedScript: buildSnapshotControllerScriptForState(
        controllerArtifact,
        state,
      ),
      expectedAmount: plan.controllerCellKas,
      label: `controller ${index} input`,
    });
    const actualId = String(
      controllerInputs[index]?.utxo?.covenantId ?? "",
    ).toLowerCase();
    if (actualId && actualId !== controller.controllerId) {
      throw new Error(
        `controller ${index} covenant id does not match the start plan`,
      );
    }
    return state;
  });
  const inputs = [
    covenantInput(bootstrapInput),
    ...controllerInputs.map((input) =>
      covenantInput(input, START_CONTROLLER_COMPUTE_BUDGET),
    ),
    publicInput(fundingInput),
  ];
  const outputs = plan.reserves.map(
    (reserve) =>
      new kw.TransactionOutput(
        BigInt(plan.reserveCellKas),
        kw.payToScriptHashScript(
          buildKcc20ScriptForState(kcc20Artifact, parseKcc20State(reserve)),
        ),
      ),
  );
  for (const [index, controller] of plan.controllers.entries()) {
    outputs.push(
      covenantOutput(
        kw,
        buildSnapshotControllerScriptForState(
          controllerArtifact,
          parseSnapshotControllerState(controller.stateAfter),
        ),
        BigInt(plan.controllerCellKas),
        controller.controllerId,
        index + 1,
      ),
    );
  }
  appendRequiredFundingChange(
    kw,
    inputs,
    outputs,
    feeSompi,
    fundingInput,
    changeAddress,
  );
  const transaction = transactionOf(kw, inputs, outputs, 0n, payload, protocolIdentifier);
  transaction.populateGenesisCovenants([
    new kw.GenesisCovenantGroup(
      1,
      plan.reserves.map((_, index) => index),
    ),
  ]);
  const tokenIds = JSON.parse(transaction.serializeToSafeJSON())
    .outputs.slice(0, plan.reserves.length)
    .map((output) => output.covenant?.covenantId);
  if (
    tokenIds.some((tokenId) => String(tokenId).toLowerCase() !== plan.tokenId)
  ) {
    throw new Error(
      "derived snapshot token id does not match immutable bootstrap commitment",
    );
  }
  const scripts = buildSnapshotStartSignatureScripts(kw, {
    plan,
    bootstrapArtifact,
    controllerArtifact,
    kcc20Artifact,
  });
  setP2shSignatureScript(
    kw,
    transaction,
    0,
    bootstrapInput.script,
    scripts.bootstrapSignatureScript,
  );
  for (const entry of scripts.controllerSignatureScripts) {
    setP2shSignatureScript(
      kw,
      transaction,
      entry.inputIndex,
      controllerInputs[entry.inputIndex - 1].script,
      entry.signatureScript,
    );
  }
  transaction.finalize();
  return unsignedEnvelope(kw, transaction, plan, [
    { inputIndex: inputs.length - 1, role: "funding-owner", ownerScheme: 0 },
  ]);
}

export function buildClaimUnsignedTransaction(
  kw,
  {
    plan,
    controllerArtifact,
    kcc20Artifact,
    controllerInput,
    reserveInput,
    authorityInput = null,
    fundingInput,
    changeAddress,
    feeSompi,
    ownerWitness,
    payload = "",
    protocolIdentifier = "v1",
  },
) {
  requirePlan(plan, "snapshot-claim-plan");
  const before = parseSnapshotControllerState(plan.controllerStateBefore);
  assertCovenantInputMatches(kw, {
    input: controllerInput,
    expectedScript: buildSnapshotControllerScriptForState(
      controllerArtifact,
      before,
    ),
    expectedAmount: before.controllerCellKas,
    label: "controller input",
  });
  assertCovenantInputMatches(kw, {
    input: reserveInput,
    expectedScript: buildKcc20ScriptForState(kcc20Artifact, {
      amount: before.remainingAmount,
      owner: hexBytes(plan.controllerId, "controller id"),
      ownerScheme: 4,
      borrowScheme: 0,
      borrowGuard: ZERO_32,
      extensionCommitment: before.holderExtensionCommitment,
    }),
    expectedAmount: before.reserveCellKas,
    label: "reserve input",
  });
  const p2shOwner =
    plan.authorizationRequired === "kcc2-p2sh-participating-input";
  if (p2shOwner !== Boolean(authorityInput)) {
    throw new Error("P2SH claims require exactly one explicit authority input");
  }
  if (authorityInput) {
    authorityInput = normalizeP2shAuthorityInput(kw, {
      authorityInput,
      expectedOwner: plan.tokenOutputs.at(-1).state.owner,
      label: "P2SH authority",
    });
  }
  assertClaimOutputPlan(plan, before);
  const inputs = [
    covenantInput(controllerInput),
    covenantInput(reserveInput),
    ...(authorityInput ? [publicInput(authorityInput)] : []),
    publicInput(fundingInput),
  ];
  const outputs = plan.tokenOutputs.map((output) =>
    covenantOutput(
      kw,
      buildKcc20ScriptForState(kcc20Artifact, parseKcc20State(output.state)),
      BigInt(output.cellKas),
      plan.tokenId,
      1,
    ),
  );
  if (plan.controllerStateAfter) {
    outputs.push(
      covenantOutput(
        kw,
        buildSnapshotControllerScriptForState(
          controllerArtifact,
          parseSnapshotControllerState(plan.controllerStateAfter),
        ),
        BigInt(plan.controllerSuccessor.cellKas),
        plan.controllerId,
        0,
      ),
    );
  }
  appendOptionalFundingChange(
    kw,
    inputs,
    outputs,
    feeSompi,
    fundingInput,
    changeAddress,
  );
  const transaction = transactionOf(
    kw,
    inputs,
    outputs,
    BigInt(plan.transaction.lockTime),
    payload,
    protocolIdentifier,
  );
  transaction.inputs[0].sequence = BigInt(
    plan.transaction.controllerInputSequence,
  );
  const recipient = parseKcc20State(plan.tokenOutputs.at(-1).state);
  const p2shWitnessIndex = 2;
  if (authorityInput && ownerWitness != null) {
    const supplied = Uint8Array.from(ownerWitness);
    if (supplied.length !== 1 || supplied[0] !== p2shWitnessIndex) {
      throw new Error(
        "P2SH authority witness must select the dedicated authority input at index 2",
      );
    }
  }
  const claim = {
    globalIndex: plan.globalIndex,
    shardLeafIndex: plan.shardLeafIndex,
    ownerScheme: recipient.ownerScheme,
    owner: recipient.owner,
    ownerWitness:
      ownerWitness ??
      (p2shOwner ? Uint8Array.of(p2shWitnessIndex) : new Uint8Array(65)),
    amount: BigInt(plan.claimAmount),
    siblings: plan.proofSiblings.map((sibling) =>
      hexBytes(sibling, "proof sibling"),
    ),
  };
  const reserveNext =
    plan.tokenOutputs[0]?.role === "reserve"
      ? parseKcc20State(plan.tokenOutputs[0].state)
      : emptyKcc20State();
  const template = templateParts(kcc20Artifact);
  const scripts = buildClaimSignatureScripts(kw, {
    controllerArtifact,
    kcc20Artifact,
    claim,
    reserveNext,
    recipient,
    kcc20TemplatePrefix: template.prefix,
    kcc20TemplateSuffix: template.suffix,
    nextTokenStates: plan.tokenOutputs.map((output) =>
      parseKcc20State(output.state),
    ),
  });
  setP2shSignatureScript(
    kw,
    transaction,
    0,
    controllerInput.script,
    scripts.controllerSignatureScript,
  );
  setP2shSignatureScript(
    kw,
    transaction,
    1,
    reserveInput.script,
    scripts.kcc20SignatureScript,
  );
  if (authorityInput)
    setP2shSignatureScript(
      kw,
      transaction,
      2,
      authorityInput.script,
      authorityInput.unlockPrefix,
    );
  transaction.finalize();
  const fundingIndex = inputs.length - 1;
  const signInputs = p2shOwner
    ? [
        {
          inputIndex: 2,
          role: "p2sh-owner-authority",
          ownerScheme: 3,
          explicitRevealRecipe: true,
        },
        { inputIndex: fundingIndex, role: "funding-owner", ownerScheme: 0 },
      ]
    : [
        {
          inputIndex: 0,
          role: "entitlement-owner",
          ownerScheme: 0,
          rewritesControllerWitness: true,
        },
        { inputIndex: fundingIndex, role: "funding-owner", ownerScheme: 0 },
      ];
  return unsignedEnvelope(kw, transaction, plan, signInputs);
}

export function buildRecipientTransferUnsignedTransaction(
  kw,
  {
    kcc20Artifact,
    migrationId,
    tokenId,
    tokenInput,
    fundingInput,
    authorityInput = null,
    recipient,
    tokenChange = null,
    tokenCellKas,
    changeAddress,
    feeSompi,
    payload = "",
    protocolIdentifier = "v1",
  },
) {
  const inputState = parseKcc20State(tokenInput.state);
  const states = [
    parseKcc20State(recipient),
    ...(tokenChange ? [parseKcc20State(tokenChange)] : []),
  ];
  const p2shOwner = inputState.ownerScheme === 3;
  if (
    ![0, 3].includes(inputState.ownerScheme) ||
    p2shOwner !== Boolean(authorityInput)
  ) {
    throw new Error("claimed token owner authorization is invalid");
  }
  if (
    states.reduce((sum, state) => sum + state.amount, 0n) !== inputState.amount
  ) {
    throw new Error(
      "recipient transfer token outputs do not conserve the claimed input",
    );
  }
  if (authorityInput) {
    authorityInput = normalizeP2shAuthorityInput(kw, {
      authorityInput,
      expectedOwner: bytesToHex(inputState.owner),
      label: "P2SH claimed-token authority",
    });
  }
  const inputs = [
    covenantInput(tokenInput),
    ...(authorityInput ? [publicInput(authorityInput)] : []),
    publicInput(fundingInput),
  ];
  const outputs = states.map((state) =>
    covenantOutput(
      kw,
      buildKcc20ScriptForState(kcc20Artifact, state),
      tokenCellKas,
      tokenId,
      0,
    ),
  );
  appendOptionalFundingChange(
    kw,
    inputs,
    outputs,
    feeSompi,
    fundingInput,
    changeAddress,
  );
  const transaction = transactionOf(kw, inputs, outputs, 0n, payload, protocolIdentifier);
  setP2shSignatureScript(
    kw,
    transaction,
    0,
    tokenInput.script,
    buildKcc20TransferSigScript(kw, kcc20Artifact, {
      nextStates: states,
      witness: p2shOwner
        ? ownerAuthorizationWitness(Uint8Array.of(1))
        : p2pkOwnerWitness(new Uint8Array(65)),
    }),
  );
  if (authorityInput)
    setP2shSignatureScript(
      kw,
      transaction,
      1,
      authorityInput.script,
      authorityInput.unlockPrefix,
    );
  transaction.finalize();
  const fundingIndex = inputs.length - 1;
  return unsignedEnvelope(
    kw,
    transaction,
    {
      schema: "kaspacom-snapshot-wallet-operation/v2",
      kind: "snapshot-recipient-transfer",
      migrationId,
      tokenId,
    },
    p2shOwner
      ? [
          {
            inputIndex: 1,
            role: "p2sh-claimed-token-authority",
            ownerScheme: 3,
            explicitRevealRecipe: true,
          },
          { inputIndex: fundingIndex, role: "funding-owner", ownerScheme: 0 },
        ]
      : [
          { inputIndex: 0, role: "claimed-token-owner", ownerScheme: 0 },
          { inputIndex: fundingIndex, role: "funding-owner", ownerScheme: 0 },
        ],
  );
}

function scriptForState(artifact, encoded, label) {
  const script = Uint8Array.from(artifact?.script ?? artifact?.bytecode ?? []);
  const start = artifact?.state_layout?.start;
  const length = artifact?.state_layout?.len;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(length) ||
    encoded.length !== length
  ) {
    throw new Error(
      `${label} artifact state layout does not match encoded state`,
    );
  }
  return concat(script.slice(0, start), encoded, script.slice(start + length));
}

function genesisEnvelope(
  kw,
  {
    plan,
    fundingInput,
    changeAddress,
    feeSompi,
    payload,
    protocolIdentifier,
    script,
    cellKas,
    role,
  },
) {
  const inputs = [publicInput(fundingInput)];
  const outputs = [
    new kw.TransactionOutput(cellKas, kw.payToScriptHashScript(script)),
  ];
  appendOptionalFundingChange(
    kw,
    inputs,
    outputs,
    feeSompi,
    fundingInput,
    changeAddress,
  );
  const transaction = transactionOf(kw, inputs, outputs, 0n, payload, protocolIdentifier, outputScriptProofs([{ outputIndex: 0, script }]));
  transaction.populateGenesisCovenants([new kw.GenesisCovenantGroup(0, [0])]);
  transaction.finalize();
  return unsignedEnvelope(kw, transaction, { ...plan, outputRole: role }, [
    { inputIndex: 0, role: "funding-owner", ownerScheme: 0 },
  ]);
}

function deploymentPayload(template, name, value) {
  return new TextEncoder().encode(
    JSON.stringify({
      tn10: { v: 1, tmpl: template, args: [{ name, type: "object", value }] },
    }),
  );
}

function claimArg(name, type, value) {
  return { name, type, value };
}

function supplyClaimArg(name, amount) {
  if (amount <= MAX_I64) {
    return claimArg(name, "u64", amount.toString());
  }
  const limbs = wideAmountLimbs(amount, name);
  return claimArg(name, WIDE_SUPPLY_ARGUMENT_TYPE, [
    limbs.high.toString(),
    limbs.low.toString(),
  ]);
}

function deploymentSupplyArgument(argumentsByName, name) {
  const argument = argumentsByName.get(name);
  if (argument?.type === "u64") {
    const amount = decimalInteger(argument.value, name);
    if (amount <= 0n || amount > MAX_I64) {
      throw new Error(`${name} scalar deployment argument exceeds signed-64`);
    }
    return { amount, limbs: null, type: "u64" };
  }
  if (
    argument?.type !== WIDE_SUPPLY_ARGUMENT_TYPE ||
    !Array.isArray(argument?.value) ||
    argument.value.length !== 2
  ) {
    throw new Error(`${name} deployment argument has an invalid encoding`);
  }
  const high = decimalInteger(argument.value[0], `${name} high limb`);
  const low = decimalInteger(argument.value[1], `${name} low limb`);
  if (high <= 0n || high > MAX_I64 || low > MAX_I64) {
    throw new Error(`${name} deployment limbs are outside signed-64`);
  }
  const amount = high * (1n << 63n) + low;
  if (amount <= MAX_I64 || amount > (1n << 126n) - 1n) {
    throw new Error(`${name} deployment limbs are not canonical`);
  }
  return {
    amount,
    limbs: { high, low },
    type: WIDE_SUPPLY_ARGUMENT_TYPE,
  };
}

function deploymentI64Argument(argumentsByName, name) {
  const argument = argumentsByName.get(name);
  if (argument?.type !== "u64") {
    throw new Error(`${name} deployment argument must be u64`);
  }
  const amount = decimalInteger(argument.value, name);
  if (amount > MAX_I64) {
    throw new Error(`${name} deployment argument exceeds signed-64`);
  }
  return amount;
}

function deploymentHexArgument(argumentsByName, name) {
  const argument = argumentsByName.get(name);
  if (argument?.type !== "byte[32]") {
    throw new Error(`${name} deployment argument must be byte[32]`);
  }
  return hex32(argument.value, name);
}

function deploymentTextArgument(argumentsByName, name) {
  const argument = argumentsByName.get(name);
  if (argument?.type !== "string") {
    throw new Error(`${name} deployment argument must be a string`);
  }
  return printableText(argument.value, name);
}

function decimalInteger(value, label) {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`${label} must be a canonical unsigned integer string`);
  }
  return BigInt(value);
}

function wideAmountLimbs(value, label) {
  const amount = positiveWideAmount(value, label);
  const base = 1n << 63n;
  return { high: amount / base, low: amount % base };
}

function printableText(value, label) {
  const normalized = String(value ?? "").trim();
  const bytes = new TextEncoder().encode(normalized);
  if (
    bytes.length < 1 ||
    bytes.length > 32 ||
    ![...bytes].every((byte) => byte >= 0x20 && byte <= 0x7e)
  ) {
    throw new Error(`${label} must be 1..32 printable ASCII bytes`);
  }
  return normalized;
}

function fixedText32(value, label) {
  const bytes = new TextEncoder().encode(printableText(value, label));
  const result = new Uint8Array(32);
  result.set(bytes);
  return result;
}

function bytesHex(value) {
  return [...value].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function transactionOf(kw, inputs, outputs, lockTime, payload, protocolIdentifier, outputScripts = []) {
  assertDistinctInputOutpoints(inputs);
  return new kw.Transaction({
    version: 1,
    lockTime,
    inputs,
    outputs,
    subnetworkId: NATIVE_SUBNETWORK_ID,
    gas: 0n,
    payload: withProtocolIdentifier(payload, protocolsForBuilder("kcc20-snapshot.transaction"), protocolIdentifier, outputScripts),
  });
}

function publicInput(input) {
  const previous = canonicalOutpoint(
    input?.previousOutpoint,
    "previous outpoint",
  );
  const utxo = canonicalOutpoint(input?.utxo?.outpoint, "UTXO outpoint");
  if (
    previous.transactionId !== utxo.transactionId ||
    previous.index !== utxo.index
  ) {
    throw new Error(
      "public input previous outpoint does not match the UTXO outpoint",
    );
  }
  return {
    previousOutpoint: input.previousOutpoint,
    utxo: input.utxo,
    sequence: 0n,
    sigOpCount: 0,
    computeBudget: normalizedComputeBudget(input.computeBudget, 30),
  };
}

function covenantInput(
  input,
  defaultComputeBudget = DEFAULT_COVENANT_COMPUTE_BUDGET,
) {
  if (!input?.script)
    throw new Error("covenant input is missing its public reveal script");
  return {
    ...publicInput(input),
    computeBudget: normalizedComputeBudget(
      input.computeBudget,
      defaultComputeBudget,
    ),
  };
}

function normalizedComputeBudget(value, fallback) {
  const budget = Number(value ?? fallback);
  if (
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > MAX_COMPUTE_BUDGET
  ) {
    throw new Error("input compute budget must be an unsigned 16-bit integer");
  }
  return budget;
}

function assertCovenantInputMatches(
  kw,
  { input, expectedScript, expectedAmount, label },
) {
  const actualScript = arbitraryBytes(input?.script, `${label} reveal script`);
  if (!equalBytes(actualScript, expectedScript))
    throw new Error(`${label} reveal script does not match the operation plan`);
  const expectedSpk = String(
    kw.payToScriptHashScript(expectedScript).script,
  ).toLowerCase();
  const actualSpk = String(
    input?.utxo?.scriptPublicKey?.script ?? input?.utxo?.scriptPublicKey ?? "",
  ).toLowerCase();
  if (actualSpk !== expectedSpk)
    throw new Error(
      `${label} script public key does not match the reveal script`,
    );
  if (inputAmount(input.utxo) !== BigInt(expectedAmount))
    throw new Error(`${label} cell KAS does not match the operation plan`);
}

function covenantOutput(kw, script, amount, covenantId, authorizingInput) {
  return new kw.TransactionOutput(
    positiveI64(amount, "covenant output KAS"),
    kw.payToScriptHashScript(script),
    new kw.CovenantBinding(authorizingInput, new kw.Hash(covenantId)),
  );
}

function appendRequiredFundingChange(
  kw,
  inputs,
  outputs,
  feeSompi,
  fundingInput,
  changeAddress,
) {
  const before = outputs.length;
  appendOptionalFundingChange(
    kw,
    inputs,
    outputs,
    feeSompi,
    fundingInput,
    changeAddress,
  );
  if (outputs.length !== before + 1) {
    throw new Error(
      "snapshot start requires one positive plain funding-change output",
    );
  }
}

function appendOptionalFundingChange(
  kw,
  inputs,
  outputs,
  feeSompi,
  fundingInput,
  changeAddress,
) {
  const totalInput = inputs.reduce(
    (sum, input) => sum + inputAmount(input.utxo),
    0n,
  );
  const totalOutput = outputs.reduce(
    (sum, output) => sum + BigInt(output.value ?? output.amount),
    0n,
  );
  const change = totalInput - totalOutput - positiveI64(feeSompi, "fee");
  if (change < 0n) throw new Error("public inputs do not fund outputs and fee");
  if (change === 0n) return;
  const scriptPublicKey = fundingInput.utxo?.scriptPublicKey;
  if (!scriptPublicKey)
    throw new Error("funding UTXO is missing its script public key");
  const networkId = fundingInput.networkId ?? "testnet-10";
  const fundingAddress = kw
    .addressFromScriptPublicKey(scriptPublicKey, networkId)
    .toString();
  if (changeAddress && changeAddress !== fundingAddress) {
    throw new Error("change address does not match the funding input script");
  }
  outputs.push(new kw.TransactionOutput(change, scriptPublicKey));
}

function assertDistinctInputOutpoints(inputs) {
  const seen = new Set();
  for (const input of inputs) {
    const outpoint = canonicalOutpoint(
      input.previousOutpoint,
      "transaction input previous outpoint",
    );
    const key = `${outpoint.transactionId}:${outpoint.index}`;
    if (seen.has(key))
      throw new Error(`duplicate transaction input outpoint ${key}`);
    seen.add(key);
  }
}

function canonicalOutpoint(outpoint, label) {
  const transactionId = String(outpoint?.transactionId ?? "").toLowerCase();
  const index = Number(outpoint?.index);
  if (
    !/^[0-9a-f]{64}$/.test(transactionId) ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index > 0xffffffff
  ) {
    throw new Error(`${label} is malformed`);
  }
  return { transactionId, index };
}

function setP2shSignatureScript(
  kw,
  transaction,
  inputIndex,
  revealScript,
  prefix,
) {
  transaction.inputs[inputIndex].signatureScript = kw.ScriptBuilder.fromScript(
    revealScript,
    { flags: { covenantsEnabled: true } },
  ).encodePayToScriptHashSignatureScript(prefix);
}

function unsignedEnvelope(kw, transaction, intent, signInputs) {
  return {
    schema: "kaspacom-funded-unsigned-transaction/v2",
    submitted: false,
    transaction,
    unsignedTransaction: JSON.parse(transaction.serializeToSafeJSON()),
    legacySdkCombinedMass: kw
      .calculateTransactionMass("testnet-10", transaction, 1)
      .toString(),
    legacySdkStandardMaximum: kw.maximumStandardTransactionMass().toString(),
    networkValidationRequired: true,
    readyForSigning: false,
    signInputs,
    intent: JSON.parse(JSON.stringify(intent)),
  };
}

function safeTransactionJson(transaction, label) {
  const serialized =
    typeof transaction?.serializeToSafeJSON === "function"
      ? transaction.serializeToSafeJSON()
      : transaction;
  if (typeof serialized === "string") return JSON.parse(serialized);
  if (serialized && typeof serialized === "object") return serialized;
  throw new Error(`${label} serialization is invalid`);
}

function hexByteLength(value, label) {
  if (
    typeof value !== "string" ||
    value.length % 2 !== 0 ||
    !/^[0-9a-f]*$/i.test(value)
  ) {
    throw new Error(`${label} must be even-length hexadecimal`);
  }
  return BigInt(value.length / 2);
}

function snapshotStorageMass(json) {
  if (!json.inputs.length) {
    throw new Error("snapshot start storage mass requires inputs");
  }
  const inputs = json.inputs.map((input, index) =>
    snapshotUtxoCell(
      input?.utxo,
      Boolean(input?.utxo?.covenantId),
      `snapshot start input ${index}`,
    ),
  );
  const outputs = json.outputs.map((output, index) =>
    snapshotUtxoCell(
      output,
      Boolean(output?.covenant),
      `snapshot start output ${index}`,
    ),
  );
  let outputPlurality = 0n;
  let harmonicOutputs = 0n;
  for (const output of outputs) {
    outputPlurality += output.plurality;
    harmonicOutputs +=
      (TOCCATA_STORAGE_MASS_PARAMETER * output.plurality * output.plurality) /
      output.amount;
  }
  const inputPlurality = inputs.reduce(
    (sum, input) => sum + input.plurality,
    0n,
  );
  const relaxed =
    outputPlurality === 1n ||
    (inputs.length <= 2 &&
      (inputPlurality === 1n ||
        (outputPlurality === 2n && inputPlurality === 2n)));
  if (relaxed) {
    const harmonicInputs = inputs.reduce(
      (sum, input) =>
        sum +
        (TOCCATA_STORAGE_MASS_PARAMETER * input.plurality * input.plurality) /
          input.amount,
      0n,
    );
    return harmonicOutputs > harmonicInputs
      ? harmonicOutputs - harmonicInputs
      : 0n;
  }
  const totalInputAmount = inputs.reduce(
    (sum, input) => sum + input.amount,
    0n,
  );
  const meanInputAmount = totalInputAmount / inputPlurality;
  if (meanInputAmount === 0n) {
    throw new Error("snapshot start storage mass is incomputable");
  }
  const arithmeticInputs =
    inputPlurality * (TOCCATA_STORAGE_MASS_PARAMETER / meanInputAmount);
  return harmonicOutputs > arithmeticInputs
    ? harmonicOutputs - arithmeticInputs
    : 0n;
}

function snapshotUtxoCell(entity, hasCovenantId, label) {
  let amount;
  try {
    amount = BigInt(entity?.amount ?? entity?.value);
  } catch {
    throw new Error(`${label} amount is invalid`);
  }
  if (amount <= 0n) throw new Error(`${label} amount must be positive`);
  const serializedScriptBytes = hexByteLength(
    entity?.scriptPublicKey,
    `${label} script public key`,
  );
  if (serializedScriptBytes < 2n) {
    throw new Error(`${label} script public key is invalid`);
  }
  const storageBytes =
    TOCCATA_UTXO_FIXED_STORAGE_BYTES +
    (serializedScriptBytes - 2n) +
    (hasCovenantId ? 32n : 0n);
  return {
    amount,
    plurality:
      (storageBytes + TOCCATA_UTXO_STORAGE_UNIT_BYTES - 1n) /
      TOCCATA_UTXO_STORAGE_UNIT_BYTES,
  };
}

function requirePlan(plan, kind) {
  if (
    plan?.schema !== "kaspacom-snapshot-wallet-operation/v2" ||
    plan?.kind !== kind ||
    plan?.planOnly !== true
  ) {
    throw new Error(`expected ${kind}`);
  }
}

function normalizeP2shAuthorityInput(
  kw,
  { authorityInput, expectedOwner, label },
) {
  if (
    !authorityInput?.script ||
    !Object.hasOwn(authorityInput, "unlockPrefix")
  ) {
    throw new Error(
      `${label} input requires an explicit reveal script and unlock prefix`,
    );
  }
  const reveal = arbitraryBytes(
    authorityInput.script,
    `${label} reveal script`,
  );
  const unlockPrefix = arbitraryBytes(
    authorityInput.unlockPrefix,
    `${label} unlock prefix`,
    true,
  );
  const actualSpk = String(
    authorityInput.utxo?.scriptPublicKey?.script ??
      authorityInput.utxo?.scriptPublicKey ??
      "",
  ).toLowerCase();
  if (
    actualSpk !== `aa20${String(expectedOwner).toLowerCase()}87` ||
    String(kw.payToScriptHashScript(reveal).script).toLowerCase() !== actualSpk
  ) {
    throw new Error(`${label} input does not match the token owner`);
  }
  return { ...authorityInput, script: reveal, unlockPrefix };
}

function assertClaimOutputPlan(plan, before) {
  const outputs = Array.isArray(plan.tokenOutputs) ? plan.tokenOutputs : [];
  const transition = transitionClaim({
    context: before.snapshotContext,
    shard: {
      shardIndex: before.shardIndex,
      globalIndexStart: before.globalIndexStart,
      holderCount: before.holderCount,
      depth: before.treeDepth,
      allocationTotal: before.remainingAmount,
      initialRoot: before.remainingRoot,
    },
    currentRoot: before.remainingRoot,
    currentReserveAmount: before.remainingAmount,
    claim: {
      globalIndex: plan.globalIndex,
      shardLeafIndex: plan.shardLeafIndex,
      ownerScheme: plan.claimOwnerScheme,
      owner: plan.claimOwner,
      amount: plan.claimAmount,
      siblings: plan.proofSiblings,
    },
  });
  const nextRoot = bytesToHex(transition.nextRoot);
  const previousRoot = bytesToHex(before.remainingRoot);
  const expectedAuthorization =
    transition.ownerScheme === 0
      ? "kcc2-p2pk-schnorr-signature"
      : "kcc2-p2sh-participating-input";
  if (
    plan.previousRoot !== previousRoot ||
    plan.nextRoot !== nextRoot ||
    BigInt(plan.claimAmount) !== transition.claimAmount ||
    Boolean(plan.terminal) !== transition.terminal ||
    plan.authorizationRequired !== expectedAuthorization
  ) {
    throw new Error(
      "claim transition summary does not match the bound entitlement proof",
    );
  }
  if (plan.terminal) {
    if (
      outputs.length !== 1 ||
      outputs[0]?.role !== "recipient" ||
      plan.controllerStateAfter ||
      plan.controllerSuccessor
    ) {
      throw new Error(
        "terminal claim plan must contain only the recipient output",
      );
    }
  } else if (
    outputs.length !== 2 ||
    outputs[0]?.role !== "reserve" ||
    outputs[1]?.role !== "recipient" ||
    !plan.controllerStateAfter ||
    !plan.controllerSuccessor
  ) {
    throw new Error(
      "nonterminal claim plan must contain reserve, recipient, and controller successor outputs",
    );
  }
  const recipient = parseKcc20State(outputs.at(-1).state);
  const expectedRecipientKas = transition.terminal
    ? before.reserveCellKas + before.controllerCellKas
    : before.recipientMinCellKas;
  if (
    BigInt(outputs.at(-1).cellKas) !== expectedRecipientKas ||
    recipient.amount !== transition.claimAmount ||
    recipient.ownerScheme !== transition.ownerScheme ||
    !equalBytes(recipient.owner, transition.owner) ||
    recipient.borrowScheme !== 0 ||
    !equalBytes(recipient.borrowGuard, ZERO_32) ||
    !equalBytes(recipient.extensionCommitment, before.holderExtensionCommitment)
  ) {
    throw new Error(
      "claim recipient output does not match the bound entitlement state",
    );
  }
  if (transition.terminal) return;

  const reserve = parseKcc20State(outputs[0].state);
  if (
    BigInt(outputs[0].cellKas) !== before.reserveCellKas ||
    reserve.amount !== transition.remainingAmount ||
    reserve.ownerScheme !== 4 ||
    !equalBytes(reserve.owner, hexBytes(plan.controllerId, "controller id")) ||
    reserve.borrowScheme !== 0 ||
    !equalBytes(reserve.borrowGuard, ZERO_32) ||
    !equalBytes(reserve.extensionCommitment, before.holderExtensionCommitment)
  ) {
    throw new Error(
      "claim reserve output does not match the controller-bound remainder",
    );
  }

  const after = parseSnapshotControllerState(plan.controllerStateAfter);
  const expectedAfter = {
    ...before,
    remainingRoot: transition.nextRoot,
    remainingAmount: transition.remainingAmount,
    claimsProcessed: before.claimsProcessed + 1n,
  };
  for (const [key, expected] of Object.entries(expectedAfter)) {
    const actual = after[key];
    const matches =
      expected instanceof Uint8Array
        ? equalBytes(actual, expected)
        : actual === expected;
    if (!matches) throw new Error(`claim controller successor changed ${key}`);
  }
  if (
    BigInt(plan.controllerSuccessor.cellKas) !== before.controllerCellKas ||
    plan.controllerSuccessor.remainingRoot !== nextRoot ||
    BigInt(plan.controllerSuccessor.remainingAmount) !==
      transition.remainingAmount ||
    BigInt(plan.controllerSuccessor.claimsProcessed) !==
      before.claimsProcessed + 1n
  ) {
    throw new Error(
      "claim controller successor summary does not match its state",
    );
  }
}

function parseKcc20State(state) {
  return {
    amount: BigInt(state.amount),
    owner: hexBytes(state.owner, "KCC20 owner"),
    ownerScheme: Number(state.ownerScheme),
    borrowScheme: Number(state.borrowScheme ?? 0),
    borrowGuard: hexBytes(
      state.borrowGuard ?? "00".repeat(32),
      "KCC20 borrow guard",
    ),
    extensionCommitment: hexBytes(
      state.extensionCommitment,
      "KCC20 extension commitment",
    ),
  };
}

function emptyKcc20State() {
  return {
    amount: 0n,
    owner: ZERO_32,
    ownerScheme: 0,
    borrowScheme: 0,
    borrowGuard: ZERO_32,
    extensionCommitment: ZERO_32,
  };
}

function inputAmount(utxo) {
  const value = utxo?.amount ?? utxo?.utxoEntry?.amount;
  if (value == null) throw new Error("UTXO is missing public amount");
  return BigInt(value);
}

function positiveI64(value, label) {
  const number = BigInt(value);
  if (number <= 0n || number > MAX_I64)
    throw new Error(`${label} must be a positive signed 64-bit integer`);
  return number;
}

function positiveWideAmount(value, label) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error(`${label} must not be an unsafe JavaScript number`);
  }
  const number = BigInt(value);
  const maximum = (1n << 126n) - 1n;
  if (number <= 0n || number > maximum) {
    throw new Error(`${label} must be a positive unsigned two-limb integer`);
  }
  return number;
}

function nonnegativeI64(value, label) {
  const number = BigInt(value);
  if (number < 0n || number > MAX_I64)
    throw new Error(`${label} must be a nonnegative signed 64-bit integer`);
  return number;
}

function hex32(value, label) {
  return bytesHex(hexBytes(value, label));
}

function hexBytes(value, label) {
  const normalized = String(value).replace(/^0x/, "");
  if (!/^(?:[0-9a-fA-F]{2}){32}$/.test(normalized)) {
    throw new Error(`${label} must be exactly 32 bytes of hexadecimal data`);
  }
  return decodeHex(normalized);
}

function arbitraryBytes(value, label, allowEmpty = false) {
  if (typeof value !== "string") {
    const bytes = Uint8Array.from(value ?? []);
    if (!allowEmpty && bytes.length === 0)
      throw new Error(`${label} must not be empty`);
    return bytes;
  }
  const normalized = value.replace(/^0x/, "");
  if (
    (!allowEmpty && normalized.length === 0) ||
    !/^(?:[0-9a-fA-F]{2})*$/.test(normalized)
  ) {
    throw new Error(`${label} must be complete hexadecimal bytes`);
  }
  return decodeHex(normalized);
}

function decodeHex(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(value) {
  return Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function equalBytes(a, b) {
  const left = Uint8Array.from(a ?? []);
  const right = Uint8Array.from(b ?? []);
  return (
    left.length === right.length &&
    left.every((byte, index) => byte === right[index])
  );
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
