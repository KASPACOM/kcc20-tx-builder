import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  KCC20_ARTIFACT_SCRIPT_SHA256,
  KCC20_CURRENT_NATIVE_ARTIFACT_KEY,
  KCC20_SNAPSHOT_ARTIFACT_PINS,
  KCC20_FEE_V1_ARTIFACT_SHA256,
  KCC20_FEE_V1_POLICY_MANIFEST_SHA256,
  KCC20_SNAPSHOT_BUILDER_KEYS,
  KCC20_SNAPSHOT_TOKEN_TEMPLATE_PIN,
  Kcc20BuilderError,
  assertKcc20ArtifactScriptHash,
  isKcc20ArtifactKey,
  assertSnapshotFresh,
  assertUniqueSources,
  buildFeeTicketBurnOperation,
  buildFeeTicketCreateOperation,
  buildFeeTicketRootDeployOperation,
  buildFeeTicketRootUpdateOperation,
  buildFeeTicketTransferOperation,
  buildKcc20CancelOperation,
  buildKcc20DeployTokenOperation,
  buildKcc20DeployIntentOutputs,
  buildKcc20FillOperation,
  buildKcc20MintAvailabilityOperation,
  buildKcc20MintTokenOperation,
  buildKcc20NativeConsolidationOperation,
  buildKcc20OrderOperation,
  buildKcc20SweepOperation,
  buildKcc20TransferTokenOperation,
  buildKcc20UnwrapTokenOperationFromSnapshot,
  buildKcc20VerifyTokenOperation,
  buildKcc20WrappedConsolidationOperation,
  buildKcc20WrapperMarketDeployOperation,
  buildKcc20WrapTokenOperationFromSnapshot,
  buildSnapshotKcc20DeploymentPayload,
  buildKcc20PaidMintAmountQuote,
  bytesToHex,
  calculateSnapshotStartRequiredFunding,
  calculateKcc20OrderTotalSompi,
  calculateKcc20MaximumBuyerGrossSompi,
  calculateKcc20MaximumBuyTokenBaseUnits,
  createKcc20PsktBuilderEngine,
  BUNDLED_TOKEN_PROFILES,
  canonicalRegistryJson,
  hexToBytes,
  holderExtensionCommitment,
  parseSnapshotKcc20DeploymentPayload,
  normalizeKcc20IndexedUtxos,
  kcc20MinimumSafePaidMintAmount,
  kcc20PaidMintCapacityMeetsMinimumGross,
  kcc20SupportedDisplayScales,
  selectConsolidationBatch,
  selectOwnerNativeHolderUtxo,
  selectOwnerWrappedHolderUtxosForSweep,
  planKcc20LadderLimitOrders,
  snapshotTradingSetupIdentity,
  selectFeeTicketOutpoints,
  selectOwnerFeeTicketUtxos,
  resolveKcc20MintAvailabilitySources,
  splitKcc20MintSupply,
  templateParts,
} from "../dist/index.js";

const snapshotMarketId = "2".repeat(64);
const snapshotTradingIdentity = snapshotTradingSetupIdentity({
  tokenId: "1".repeat(64),
  wrapperId: snapshotMarketId,
  orderbookId: snapshotMarketId,
});
if (
  snapshotTradingIdentity.wrapperId !== snapshotMarketId ||
  snapshotTradingIdentity.orderbookId !== snapshotMarketId
) {
  throw new Error(
    "snapshot wrapper and orderbook family identity was rejected",
  );
}
try {
  snapshotTradingSetupIdentity({
    tokenId: "1".repeat(64),
    wrapperId: "1".repeat(64),
    orderbookId: snapshotMarketId,
  });
  throw new Error("snapshot wrapper accepted the canonical token identity");
} catch (error) {
  if (!String(error?.message).includes("canonical token id")) throw error;
}

if (
  calculateSnapshotStartRequiredFunding(
    { reserveCellKas: "50000000", bootstrapCellKas: "50000000" },
    2,
    "10000",
  ) !== 50_020_000n
) {
  throw new Error("snapshot start funding must use the complete start plan");
}
try {
  calculateSnapshotStartRequiredFunding(
    { bootstrapCellKas: "50000000" },
    2,
    "10000",
  );
  throw new Error("snapshot start funding accepted a missing reserve cell");
} catch (error) {
  if (!String(error?.message).includes("start reserve cell KAS")) throw error;
}

for (const key of [
  "kcc20-snapshot.deploy-bootstrap",
  "kcc20-snapshot.deploy-controller",
  "kcc20-snapshot.start",
  "kcc20-snapshot.claim",
]) {
  if (!KCC20_SNAPSHOT_BUILDER_KEYS.includes(key)) {
    throw new Error(`shared snapshot builder key is missing: ${key}`);
  }
}

if (KCC20_CURRENT_NATIVE_ARTIFACT_KEY !== "KCC20.placeholder.json") {
  throw new Error("the current KCC20 artifact key drifted");
}
const canonicalKcc20ScriptSha256 = BUNDLED_TOKEN_PROFILES.profiles.find(
  (p) => p.nativeExtensions,
).scriptSha256;
if (
  KCC20_ARTIFACT_SCRIPT_SHA256[KCC20_CURRENT_NATIVE_ARTIFACT_KEY] !==
  canonicalKcc20ScriptSha256
) {
  throw new Error("the canonical KCC20 contract artifact changed");
}

const receiptHash = (digit) => digit.repeat(64);
const fixedText32 = (value) => {
  const output = new Uint8Array(32);
  output.set(new TextEncoder().encode(value));
  return output;
};
const snapshotCreator = receiptHash("1");
const snapshotExtension = {
  kind: 1,
  creator: hexToBytes(snapshotCreator),
  ticker: fixedText32("MIGRA"),
  name: fixedText32("MIGRA"),
  displayScale: 100_000_000n,
  maxSupply: 1_000n,
  mintLaneCount: 1n,
  mintPolicy: 0,
  mintPriceSompi: 0n,
  treasury: hexToBytes(snapshotCreator),
  protocolFeeRecipient: hexToBytes(snapshotCreator),
  protocolFeeBps: 0n,
};
const snapshotPayload = JSON.parse(
  new TextDecoder().decode(
    buildSnapshotKcc20DeploymentPayload({
      creator: snapshotCreator,
      ticker: "MIGRA",
      name: "MIGRA",
      displayScale: "100000000",
      totalSupply: "1000",
      holderExtensionCommitment: bytesToHex(
        holderExtensionCommitment(snapshotExtension),
      ),
      migrationId: receiptHash("2"),
      manifestCommitment: receiptHash("3"),
      reserves: [
        { amount: "400", owner: receiptHash("4"), ownerScheme: 4 },
        { amount: "600", owner: receiptHash("5"), ownerScheme: 4 },
      ],
    }),
  ),
);
if (
  snapshotPayload.tn10?.tmpl !== "KCC20" ||
  snapshotPayload.tn10.args.find(
    (argument) => argument.name === "snapshotReserves",
  )?.value?.length !== 2
) {
  throw new Error("snapshot start did not produce its KCC20 metadata opening");
}
const nachoAllocations = [
  "6155259898638223950",
  "5951866420246839519",
  "5757775773333178726",
  "5919898242175782749",
  "4915199665605975056",
];
const nachoTotalSupply = "28700000000000000000";
const nachoExtension = {
  ...snapshotExtension,
  kind: 2,
  ticker: fixedText32("NACHO"),
  name: fixedText32("NACHO"),
  maxSupply: BigInt(nachoTotalSupply),
};
const nachoPayload = JSON.parse(
  new TextDecoder().decode(
    buildSnapshotKcc20DeploymentPayload({
      creator: snapshotCreator,
      ticker: "NACHO",
      name: "NACHO",
      displayScale: "100000000",
      totalSupply: nachoTotalSupply,
      holderExtensionCommitment: bytesToHex(
        holderExtensionCommitment(nachoExtension),
      ),
      migrationId: receiptHash("2"),
      manifestCommitment: receiptHash("3"),
      reserves: nachoAllocations.map((amount, index) => ({
        amount,
        owner: String(index + 4).repeat(64),
        ownerScheme: 4,
      })),
    }),
  ),
);
const nachoArgs = Object.fromEntries(
  nachoPayload.tn10.args.map((argument) => [argument.name, argument]),
);
const parsedNachoPayload = parseSnapshotKcc20DeploymentPayload(
  new TextEncoder().encode(JSON.stringify(nachoPayload)),
);
if (
  nachoArgs.maxSupply.type !== "u64[2]" ||
  JSON.stringify(nachoArgs.maxSupply.value) !==
    JSON.stringify(["3", "1029883889435672576"]) ||
  nachoArgs.premintSupply.type !== "u64[2]" ||
  parsedNachoPayload.maxSupply.toString() !== nachoTotalSupply ||
  JSON.stringify(
    nachoArgs.snapshotReserves.value.map((reserve) => reserve.amount),
  ) !==
    JSON.stringify(nachoAllocations)
) {
  throw new Error("wide Nacho snapshot supply was not preserved exactly");
}
try {
  buildSnapshotKcc20DeploymentPayload({
    creator: snapshotCreator,
    ticker: "MIGRA",
    name: "MIGRA",
    displayScale: "100000000",
    totalSupply: "1000",
    holderExtensionCommitment: receiptHash("f"),
    migrationId: receiptHash("2"),
    manifestCommitment: receiptHash("3"),
    reserves: [{ amount: "1000", owner: receiptHash("4"), ownerScheme: 4 }],
  });
  throw new Error("snapshot start accepted uncommitted token metadata");
} catch (error) {
  if (!String(error?.message).includes("committed holder extension")) {
    throw error;
  }
}
const fixedDeployIntents = buildKcc20DeployIntentOutputs({
  mintPolicy: 0,
  covenantId: receiptHash("a"),
  creator: receiptHash("b"),
  premintRecipient: receiptHash("c"),
  premintOwnerScheme: 0,
  maxSupply: "100",
  premintSupply: "100",
  borrowGuard: receiptHash("0"),
  fixedOutput: {
    index: 0,
    revealScriptHex: "01",
    extensionCommitment: receiptHash("d"),
  },
});
if (
  JSON.stringify(fixedDeployIntents) !==
  JSON.stringify([
    {
      role: "fixed-supply-token",
      index: 0,
      covenantId: receiptHash("a"),
      revealScriptHex: "01",
      owner: receiptHash("c"),
      ownerScheme: 0,
      borrowScheme: 0,
      borrowGuard: receiptHash("0"),
      extensionCommitment: receiptHash("d"),
      tokenAmount: "100",
    },
  ])
) {
  throw new Error("fixed deploy receipt does not describe its holder output");
}

const controlledDeployIntents = buildKcc20DeployIntentOutputs({
  mintPolicy: 1,
  covenantId: receiptHash("a"),
  creator: receiptHash("b"),
  premintRecipient: receiptHash("c"),
  premintOwnerScheme: 0,
  maxSupply: "10",
  premintSupply: "1",
  borrowGuard: receiptHash("0"),
  minterOutputs: ["3", "3", "3"].map((remainingSupply, index) => ({
    index,
    revealScriptHex: `0${index + 1}`,
    extensionCommitment: String(index + 1).repeat(64),
    remainingSupply,
  })),
  premintOutput: {
    index: 3,
    revealScriptHex: "04",
    extensionCommitment: receiptHash("d"),
  },
});
if (
  controlledDeployIntents.length !== 4 ||
  controlledDeployIntents
    .slice(0, 3)
    .some(
      (intent, index) =>
        intent.role !== "mint-authority" ||
        intent.shard !== index ||
        intent.mintLaneIndex !== index ||
        intent.index !== index ||
        intent.owner !== receiptHash("b") ||
        intent.tokenAmount !== "0" ||
        intent.remainingSupply !== "3",
    ) ||
  controlledDeployIntents[3]?.role !== "premint-holder" ||
  controlledDeployIntents[3]?.index !== 3 ||
  controlledDeployIntents[3]?.owner !== receiptHash("c") ||
  controlledDeployIntents[3]?.tokenAmount !== "1"
) {
  throw new Error(
    "controlled deploy receipt does not describe its mint lanes and premint holder",
  );
}

const publicDeployIntents = buildKcc20DeployIntentOutputs({
  mintPolicy: 2,
  covenantId: receiptHash("a"),
  creator: receiptHash("b"),
  premintRecipient: receiptHash("c"),
  premintOwnerScheme: 0,
  maxSupply: "10",
  premintSupply: "0",
  borrowGuard: receiptHash("0"),
  minterOutputs: ["5", "5"].map((remainingSupply, index) => ({
    index,
    revealScriptHex: `0${index + 1}`,
    extensionCommitment: String(index + 1).repeat(64),
    remainingSupply,
  })),
});
if (
  publicDeployIntents.length !== 2 ||
  publicDeployIntents.some(
    (intent, index) =>
      intent.role !== "mint-authority" ||
      intent.shard !== index ||
      intent.remainingSupply !== "5",
  )
) {
  throw new Error(
    "public multi-lane deploy receipt contains a phantom holder output",
  );
}

const builtEngine = await readFile(
  new URL("../dist/engine.js", import.meta.url),
  "utf8",
);
if (/\bprocess\.env\b/.test(builtEngine)) {
  throw new Error("runtime bundle references real process.env");
}

for (const key of Object.keys(KCC20_ARTIFACT_SCRIPT_SHA256)) {
  if (!isKcc20ArtifactKey(key)) {
    throw new Error(`published KCC20 artifact key was not recognized: ${key}`);
  }
  const artifact = JSON.parse(
    await readFile(new URL(`../artifacts/${key}`, import.meta.url), "utf8"),
  );
  assertKcc20ArtifactScriptHash(key, artifact);
  if (key === KCC20_CURRENT_NATIVE_ARTIFACT_KEY) {
    if (
      artifact.generation?.silverscript_tag !== "v1.0.0" ||
      artifact.generation?.silverscript_tree !==
        "2a30f522768d9b4cae6fe30014326c689a25bd41" ||
      artifact.program_information?.abi?.mint_public?.dispatch_tag !==
        "e7e18505" ||
      artifact.program_information?.max_token_inputs !== 8 ||
      artifact.program_information?.max_token_outputs !== 8
    ) {
      throw new Error("the canonical KCC20 artifact metadata changed");
    }
  }
}

for (const [key, expected] of Object.entries(KCC20_FEE_V1_ARTIFACT_SHA256)) {
  const raw = await readFile(new URL(`../artifacts/${key}`, import.meta.url));
  if (createHash("sha256").update(raw).digest("hex") !== expected) {
    throw new Error(`fee artifact bytes changed: ${key}`);
  }
  const artifact = JSON.parse(raw.toString("utf8"));
  if (artifact.contract_name !== key.replace(".placeholder.json", "")) {
    throw new Error(`fee artifact contract name changed: ${key}`);
  }
}
const feeManifestRaw = await readFile(new URL("../artifacts/KCC20FeePolicyV1.manifest.json", import.meta.url));
if (createHash("sha256").update(feeManifestRaw).digest("hex") !== KCC20_FEE_V1_POLICY_MANIFEST_SHA256) {
  throw new Error("fee policy manifest bytes changed");
}
const feeManifest = JSON.parse(feeManifestRaw.toString("utf8"));
if (createHash("sha256").update(Buffer.from(feeManifest.policyHex, "hex")).digest("hex") !== feeManifest.policySha256) {
  throw new Error("fee policy manifest does not match its encoded policy");
}
for (const [role, key] of Object.entries({
  receipt: "KCC20FeeEscrowV1.placeholder.json",
  root: "KCC20OrderbookFeeRootV1.placeholder.json",
  holder: "KCC20OrderbookFeeHolderV1.placeholder.json",
  ask: "KCC20OrderbookFeeAskV1.placeholder.json",
  bid: "KCC20OrderbookFeeBidV1.placeholder.json",
  ticket: "KCC20FeeTicket.placeholder.json",
})) {
  const artifact = JSON.parse(await readFile(new URL(`../artifacts/${key}`, import.meta.url), "utf8"));
  const contract = artifact.contracts[artifact.contract_name];
  const span = contract.compiled.state_span;
  const tuple = feeManifest.templates[role];
  if (Buffer.from(contract.compiled.template_hash).toString("hex") !== tuple.templateHash
      || span.offset !== tuple.prefixLength
      || artifact.script.length - span.offset - span.len !== tuple.suffixLength) {
    throw new Error(`fee policy template tuple changed: ${role}`);
  }
}

for (const [kind, pin] of Object.entries(KCC20_SNAPSHOT_ARTIFACT_PINS)) {
  const raw = await readFile(
    new URL(`../artifacts/${pin.key}`, import.meta.url),
  );
  const actualArtifactSha256 = createHash("sha256").update(raw).digest("hex");
  if (actualArtifactSha256 !== pin.artifactSha256) {
    throw new Error(`${kind} snapshot raw artifact pin changed`);
  }
  const artifact = JSON.parse(raw.toString("utf8"));
  if (
    artifact.contract_name !== pin.contractName ||
    artifact.script?.length !== pin.scriptLength ||
    artifact.state_layout?.start !== pin.stateStart ||
    artifact.state_layout?.len !== pin.stateLength
  ) {
    throw new Error(`${kind} snapshot artifact metadata changed`);
  }
}

const canonicalKcc20Artifact = JSON.parse(
  await readFile(
    new URL("../artifacts/KCC20.placeholder.json", import.meta.url),
    "utf8",
  ),
);
const canonicalKcc20Template = templateParts(canonicalKcc20Artifact);
if (
  bytesToHex(canonicalKcc20Template.hash) !==
    KCC20_SNAPSHOT_TOKEN_TEMPLATE_PIN.hash ||
  canonicalKcc20Template.prefixLength !==
    KCC20_SNAPSHOT_TOKEN_TEMPLATE_PIN.prefixLength ||
  canonicalKcc20Template.suffixLength !==
    KCC20_SNAPSHOT_TOKEN_TEMPLATE_PIN.suffixLength
) {
  throw new Error("snapshot KCC20 template pin changed");
}

if (isKcc20ArtifactKey("unknown.placeholder.json")) {
  throw new Error("unknown KCC20 artifact key was accepted");
}

const tamperedArtifact = JSON.parse(
  await readFile(
    new URL("../artifacts/KCC20.placeholder.json", import.meta.url),
    "utf8",
  ),
);
tamperedArtifact.script = [...tamperedArtifact.script];
tamperedArtifact.script[0] = tamperedArtifact.script[0] ^ 0xff;
let tamperedArtifactRejected = false;
try {
  assertKcc20ArtifactScriptHash("KCC20.placeholder.json", tamperedArtifact);
} catch (error) {
  tamperedArtifactRejected =
    error instanceof Kcc20BuilderError && error.code === "ARTIFACT_MISMATCH";
}
if (!tamperedArtifactRejected) {
  throw new Error("tampered KCC20 artifact script hash was accepted");
}

const supportedDisplayScales = kcc20SupportedDisplayScales();
if (
  supportedDisplayScales.length !== 9 ||
  supportedDisplayScales[0] !== 1n ||
  supportedDisplayScales[8] !== 100_000_000n
) {
  throw new Error("supported KCC20 display scales are invalid");
}

if (bytesToHex(hexToBytes("0x00ff")) !== "00ff") {
  throw new Error("hex roundtrip failed");
}

if (
  splitKcc20MintSupply(10n, 3n).join(",") !== "4,3,3" ||
  splitKcc20MintSupply(10n, 10n).some((value) => value !== 1n)
) {
  throw new Error("mint lane supply partition drifted");
}
try {
  splitKcc20MintSupply(2n, 3n);
  throw new Error("mint lane supply underflow was accepted");
} catch (error) {
  if (!String(error).includes("cover every mint lane")) throw error;
}

const exactOrder = calculateKcc20OrderTotalSompi(
  "7956.04412131",
  "169000000",
  8,
);
if (
  exactOrder?.roundedTokenAmountBaseUnits !== "795604412100" ||
  exactOrder.totalSompi !== "1344571456449" ||
  !exactOrder.roundedDown
) {
  throw new Error("exact order amount calculation drifted");
}

const paidMintQuote = buildKcc20PaidMintAmountQuote({
  tokenAmount: 217_391_305n,
  unitPriceSompi: 23_000_000n,
  priceScale: 100_000_000n,
  minimumGrossSompi: 55_000_000n,
});
if (
  paidMintQuote?.adjustedTokenAmount !== 217_391_400n ||
  paidMintQuote.grossSompi !== 50_000_022n ||
  !paidMintQuote.belowMinimumGross
) {
  throw new Error("paid-mint exact-sompi quote drifted");
}
if (
  kcc20MinimumSafePaidMintAmount({
    unitPriceSompi: 23_000_000n,
    priceScale: 100_000_000n,
    minimumGrossSompi: 55_000_000n,
  }) !== 239_130_500n
) {
  throw new Error("paid-mint minimum safe amount drifted");
}
if (
  !kcc20PaidMintCapacityMeetsMinimumGross({
    remainingTokenAmount: 200n,
    unitPriceSompi: 25_000_000n,
    priceScale: 100n,
  }) ||
  kcc20PaidMintCapacityMeetsMinimumGross({
    remainingTokenAmount: 199n,
    unitPriceSompi: 25_000_000n,
    priceScale: 100n,
  })
) {
  throw new Error("paid-mint capacity display-scale calculation drifted");
}
if (
  calculateKcc20MaximumBuyerGrossSompi({
    availableSompi: 100_000_000n,
    protocolFeeBps: 200,
  }) !== 50_000_000n ||
  calculateKcc20MaximumBuyTokenBaseUnits({
    availableSompi: 120_000_000n,
    networkReserveSompi: 20_000_000n,
    unitPriceSompi: 100_000_000n,
    priceScale: 100_000_000n,
    protocolFeeBps: 200,
  }) !== 50_000_000n
) {
  throw new Error("buyer budget sizing calculation drifted");
}

const ownerId = "9".repeat(64);
const canonicalTokenId = "8".repeat(64);
const indexedWithoutOutpoint = [
  {
    txidHex: "1".repeat(64),
    vout: 2,
    address: "kaspatest:holder-one",
    amountSompi: "100000000",
    state: {
      amount: "5",
      ownerIdentifier: ownerId,
      ownerScheme: 0,
      identifierType: 0,
      mode: 0,
      canonicalTokenId,
    },
  },
  {
    txidHex: "2".repeat(64),
    vout: 3,
    address: "kaspatest:holder-two",
    amountSompi: "100000000",
    state: {
      amount: "9",
      ownerIdentifier: ownerId,
      ownerScheme: 0,
      identifierType: 0,
      mode: 0,
      canonicalTokenId,
    },
  },
];
if (
  selectOwnerNativeHolderUtxo(
    indexedWithoutOutpoint,
    ownerId,
    "4",
    `${"1".repeat(64)}:2`,
  ) !== indexedWithoutOutpoint[0]
) {
  throw new Error("source resolution failed without a precomputed outpoint");
}
const sweepSources = selectOwnerWrappedHolderUtxosForSweep(
  indexedWithoutOutpoint,
  ownerId,
  ["8", "4"],
  canonicalTokenId,
);
if (
  sweepSources[0] !== indexedWithoutOutpoint[1] ||
  sweepSources[1] !== indexedWithoutOutpoint[0]
) {
  throw new Error("wrapped sweep source assignment drifted");
}
const explicitConsolidation = selectConsolidationBatch(
  indexedWithoutOutpoint,
  [`${"2".repeat(64)}:3`, `${"1".repeat(64)}:2`],
  8,
  "largest",
  2,
);
if (
  explicitConsolidation[0] !== indexedWithoutOutpoint[1] ||
  explicitConsolidation[1] !== indexedWithoutOutpoint[0]
) {
  throw new Error("explicit consolidation source order was not preserved");
}
const ladder = planKcc20LadderLimitOrders({
  tokenAmount: "1",
  baseUnitPriceSompi: "100000000",
  decimals: 8,
  count: 3,
  direction: "decrement",
  percent: 3,
  protocolFeeBps: 0,
});
if (ladder?.unitPriceSompi.join(",") !== "100000000,97000000,94090000") {
  throw new Error("ladder order planning drifted");
}
const selectedTickets = selectFeeTicketOutpoints(
  [
    { outpoint: `${"4".repeat(64)}:0`, amountSompi: "20" },
    { outpoint: `${"3".repeat(64)}:1`, amountSompi: "10" },
  ],
  1,
);
if (selectedTickets[0] !== `${"3".repeat(64)}:1`) {
  throw new Error("FeeTicket collateral selection drifted");
}
const ownerTicketUtxos = selectOwnerFeeTicketUtxos(
  [
    {
      txidHex: "8".repeat(64),
      vout: 0,
      address: "kaspatest:qfeeticket",
      amountSompi: "1000",
      state: { mode: 2, ticketOwner: "a".repeat(64) },
    },
    {
      txidHex: "7".repeat(64),
      vout: 0,
      address: "kaspatest:qfeeticket",
      amountSompi: "1000",
      state: { stateMode: "2", holderOwner: ownerId.toUpperCase() },
    },
    {
      txidHex: "6".repeat(64),
      vout: 0,
      address: "kaspatest:qfeeticket",
      amountSompi: "1000",
      state: { mode: 2, stateOwner: ownerId.toUpperCase() },
    },
  ],
  ownerId,
);
if (
  ownerTicketUtxos.map((utxo) => utxo.txidHex).join(",") !==
  `${"6".repeat(64)},${"7".repeat(64)}`
) {
  throw new Error("FeeTicket owner alias selection drifted");
}
const mintAvailabilitySources = resolveKcc20MintAvailabilitySources({
  publicMintControlSupported: true,
  activeUtxos: [
    {
      ...indexedWithoutOutpoint[0],
      state: {
        ...indexedWithoutOutpoint[0].state,
        isMintAuthority: true,
        mintPolicy: 2,
        publicMintActive: false,
      },
    },
  ],
  owner: ownerId,
  active: true,
});
if (mintAvailabilitySources.activeMinterUtxos.length !== 1) {
  throw new Error("mint availability source resolution drifted");
}

const decimalDeploy = buildKcc20DeployTokenOperation(
  { walletAddress: "kaspatest:qwallet", kcc20Owner: ownerId },
  {
    ticker: "abc",
    tokenName: "  Alpha   Coin  ",
    maxSupply: "1000000",
    premintSupply: "0",
    decimals: 2,
    mintPolicy: "public",
    mintLaneCount: 10,
    mintPricePerTokenSompi: "100000000",
  },
);
if (
  decimalDeploy.payload.params.decimals !== 2 ||
  decimalDeploy.payload.params.ticker !== "ABC" ||
  decimalDeploy.payload.params.tokenName !== "Alpha Coin" ||
  decimalDeploy.payload.params.deployTemplate.args.find(
    (argument) => argument.name === "displayScale",
  )?.value !== "100"
) {
  throw new Error("deploy decimals were not preserved in the covenant plan");
}
let unsafePaidDeployRejected = false;
try {
  buildKcc20DeployTokenOperation(
    { walletAddress: "kaspatest:qwallet", kcc20Owner: ownerId },
    {
      maxSupply: "1",
      premintSupply: "0",
      decimals: 8,
      mintPolicy: "public",
      mintLaneCount: 1,
      mintPricePerTokenSompi: "1",
    },
  );
} catch (error) {
  unsafePaidDeployRejected =
    error instanceof Error && error.message.includes("minimum protocol fee");
}
if (!unsafePaidDeployRejected) {
  throw new Error("unsafe paid-mint deploy supply was accepted");
}

assertUniqueSources({
  walletUtxos: [
    {
      txidHex: "a".repeat(64),
      vout: 0,
      address: "kaspatest:source",
      amountSompi: "1",
    },
  ],
});
let duplicateSourceRejected = false;
try {
  assertUniqueSources({
    walletUtxos: [
      {
        txidHex: "a".repeat(64),
        vout: 0,
        address: "kaspatest:source",
        amountSompi: "1",
      },
    ],
    covenantUtxos: [
      {
        txidHex: "a".repeat(64),
        vout: 0,
        address: "kaspatest:source",
        amountSompi: "1",
        state: {},
      },
    ],
  });
} catch (error) {
  duplicateSourceRejected =
    error instanceof Kcc20BuilderError && error.code === "INVALID_INPUT";
}
if (!duplicateSourceRejected) {
  throw new Error("duplicate source outpoint was accepted");
}

assertSnapshotFresh({
  snapshotId: "fresh",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

let staleRejected = false;
try {
  assertSnapshotFresh({
    snapshotId: "stale",
    expiresAt: new Date(Date.now() - 1).toISOString(),
  });
} catch (error) {
  staleRejected =
    error instanceof Kcc20BuilderError && error.code === "STALE_SOURCE";
}

if (!staleRejected) {
  throw new Error("stale source snapshot was accepted");
}

let backendOnlyRejected = false;
try {
  await createKcc20PsktBuilderEngine({ wasm: {}, artifacts: {} }).build({
    schema: "kcc20-in-process-pskt-builder-input/v1",
    request: { builderKey: "kcc20orderbook.matcher-settle-crossed" },
  });
} catch (error) {
  backendOnlyRejected =
    error instanceof Error && error.message.includes("backend-only");
}

if (!backendOnlyRejected) {
  throw new Error("shared builder accepted a backend-only matcher operation");
}

let parsedOnlySnapshotArtifactRejected = false;
try {
  const fixtureRegistry = structuredClone(BUNDLED_TOKEN_PROFILES);
  await createKcc20PsktBuilderEngine({
    tokenProfileRegistry: {
      manifest: fixtureRegistry,
      sha256: createHash("sha256")
        .update(canonicalRegistryJson(fixtureRegistry))
        .digest("hex"),
    },
    wasm: {},
    artifacts: {
      "KCC20.placeholder.json": { contract_name: "KCC20" },
      "KCC20SnapshotBootstrap.placeholder.json": {
        contract_name: "KCC20SnapshotBootstrap",
      },
    },
  }).build({
    schema: "kcc20-in-process-pskt-builder-input/v1",
    request: {
      builderKey: "kcc20-snapshot.deploy-bootstrap",
      network: "testnet-10",
      owner: {
        walletAddress: `kaspatest:${"q".repeat(61)}`,
      },
      params: {
        artifactPins: {
          kcc20ArtifactSha256: BUNDLED_TOKEN_PROFILES.profiles.find(p => p.nativeExtensions).artifactSha256,
          bootstrapArtifactSha256: KCC20_SNAPSHOT_ARTIFACT_PINS.bootstrap.artifactSha256,
          controllerArtifactSha256: KCC20_SNAPSHOT_ARTIFACT_PINS.controller.artifactSha256,
        },
      },
    },
  });
} catch (error) {
  parsedOnlySnapshotArtifactRejected =
    error instanceof Error &&
    error.message.includes("must include the exact raw bytes");
}

if (!parsedOnlySnapshotArtifactRejected) {
  throw new Error("snapshot builder accepted an unpinned parsed artifact");
}

const feeTicketRootDeploy = buildFeeTicketRootDeployOperation(
  {
    walletAddress: "kaspatest:qwallet",
    kcc20Owner: "1".repeat(64),
  },
  {
    utilityTokenId: "2".repeat(64),
    utilityTokenAmount: "100000000",
    discountBps: 500,
    supportedMarketIds: ["3".repeat(64)],
  },
  { network: "testnet-10", requestId: "smoke-fee-ticket-root-deploy" },
);

if (
  feeTicketRootDeploy.payload.signing?.builderKey !== "fee-ticket.deploy-root"
) {
  throw new Error("FeeTicket root deploy operation used the wrong builder");
}
if (
  feeTicketRootDeploy.payload.params.rootOwner !== "1".repeat(64) ||
  feeTicketRootDeploy.payload.params.utilityTokenId !== "2".repeat(64) ||
  feeTicketRootDeploy.payload.params.utilityTokenAmount !== "100000000"
) {
  throw new Error("FeeTicket root deploy operation params were not preserved");
}

const verify = buildKcc20VerifyTokenOperation(
  {
    walletAddress: "kaspatest:qwallet",
    kcc20Owner: "1".repeat(64),
  },
  {
    covenantId: "2".repeat(64),
    activeTokenUtxo: {
      txidHex: "3".repeat(64),
      vout: 0,
      address: "kaspatest:qtoken",
      amountSompi: "100000000",
    },
    deployReceipt: {
      stateAmount: "0",
      owner: "1".repeat(64),
      ownerScheme: 0,
      extensionCommitment: "4".repeat(64),
      isMintAuthority: true,
      decimals: "8",
      mintPolicy: 2,
      extension: {
        mintPriceSompi: "100000000",
        protocolFeeBps: 200,
        remainingSupply: "1000000000",
      },
    },
  },
  { network: "testnet-10", requestId: "smoke-verify" },
);

if (
  verify.payload.signing?.builderKey !== "kcc20.reveal-token" ||
  verify.payload.params.revealMode !== "mint" ||
  verify.payload.params.tokenAmount !== "100000000"
) {
  throw new Error("verify operation did not calculate the reveal mint locally");
}

const mintAvailability = buildKcc20MintAvailabilityOperation(
  {
    walletAddress: "kaspatest:qwallet",
    kcc20Owner: "1".repeat(64),
  },
  {
    covenantId: "2".repeat(64),
    active: true,
    activeMinterUtxo: {
      txidHex: "3".repeat(64),
      vout: 1,
    },
    activeMinterUtxos: [
      {
        txidHex: "3".repeat(64),
        vout: 1,
      },
      {
        txidHex: "4".repeat(64),
        vout: 2,
      },
    ],
  },
  { network: "testnet-10", requestId: "smoke-mint-availability" },
);

if (
  mintAvailability.payload.signing?.builderKey !==
    "kcc20.set-public-mint-active" ||
  mintAvailability.payload.params.active !== true ||
  mintAvailability.payload.sourceRequirements[0]?.outpoints?.length !== 2
) {
  throw new Error(
    "mint availability operation did not preserve its local source plan",
  );
}

const canonicalId = "5".repeat(64);
const marketId = "6".repeat(64);
const owner = "1".repeat(64);
const wallet = { walletAddress: "kaspatest:qwallet", kcc20Owner: owner };
const operationOptions = { network: "testnet-10" };
const tokenSnapshot = normalizeKcc20IndexedUtxos([
  {
    txidHex: "7".repeat(64),
    vout: 0,
    address: "kaspatest:qminter",
    amountSompi: "30000000",
    covenantId: canonicalId,
    state: {
      isMintAuthority: true,
      remainingSupply: "1000000000",
      ownerScheme: 0,
      ownerIdentifier: owner,
    },
  },
  {
    txidHex: "8".repeat(64),
    vout: 1,
    address: "kaspatest:qholder",
    amountSompi: "30000000",
    covenantId: canonicalId,
    state: {
      amount: "300000000",
      ownerScheme: 0,
      ownerIdentifier: owner,
    },
  },
  {
    txidHex: "b".repeat(64),
    vout: 2,
    address: "kaspatest:qreserve",
    amountSompi: "30000000",
    covenantId: canonicalId,
    state: {
      amount: "300000000",
      ownerScheme: 4,
      ownerIdentifier: marketId,
    },
  },
]);

const mint = buildKcc20MintTokenOperation(
  { walletAddress: "kaspatest:qwallet", kcc20Owner: owner },
  {
    token: {
      covenantId: canonicalId,
      decimals: 8,
      mintPolicy: {
        mintable: true,
        policy: "controlled",
        remainingSupply: "1000000000",
      },
    },
    tokenAmount: "1.5",
    activeUtxos: tokenSnapshot,
  },
  { network: "testnet-10", requestId: "smoke-mint" },
);
if (
  mint.payload.signing?.builderKey !== "kcc20.mint" ||
  mint.payload.params.tokenAmount !== "150000000" ||
  mint.payload.params.activeMinterUtxo?.outpoint !== `${"7".repeat(64)}:0`
) {
  throw new Error("mint operation did not resolve and scale its local source");
}

const transfer = buildKcc20TransferTokenOperation(
  { walletAddress: "kaspatest:qwallet", kcc20Owner: owner },
  {
    token: { covenantId: canonicalId, decimals: 8 },
    tokenAmount: "2",
    recipientOwner: "9".repeat(64),
    activeUtxos: tokenSnapshot,
  },
  { network: "testnet-10", requestId: "smoke-transfer" },
);
if (
  transfer.payload.signing?.builderKey !== "kcc20.transfer" ||
  transfer.payload.params.tokenAmount !== "200000000" ||
  transfer.payload.params.activeHolderUtxo?.outpoint !== `${"8".repeat(64)}:1`
) {
  throw new Error("transfer operation did not resolve its local holder source");
}

const nativeConsolidationSnapshot = normalizeKcc20IndexedUtxos([
  ...tokenSnapshot,
  {
    txidHex: "9".repeat(64),
    vout: 3,
    address: "kaspatest:qholdertwo",
    amountSompi: "30000000",
    covenantId: canonicalId,
    state: {
      amount: "200000000",
      ownerScheme: 0,
      ownerIdentifier: owner,
    },
  },
]);
const nativeConsolidation = buildKcc20NativeConsolidationOperation(
  wallet,
  {
    token: { covenantId: canonicalId, decimals: 8 },
    tokenProfileId: "kaspacom-kcc20-last-call-v1",
    activeUtxos: nativeConsolidationSnapshot,
    sourceOutpoints: [`${"8".repeat(64)}:1`, `${"9".repeat(64)}:3`],
  },
  operationOptions,
);
if (
  nativeConsolidation.payload.signing?.builderKey !==
    "kcc20.consolidate-holders" ||
  nativeConsolidation.payload.params.activeHolderUtxos?.length !== 2 ||
  nativeConsolidation.payload.params.tokenAmount !== "500000000"
) {
  throw new Error("native consolidation operation did not resolve its batch");
}

const wrapperSnapshot = normalizeKcc20IndexedUtxos([
  {
    txidHex: "a".repeat(64),
    vout: 2,
    address: "kaspatest:qwrapper",
    amountSompi: "30000000",
    covenantId: marketId,
    state: { enabled: true },
  },
]);
const wrap = buildKcc20WrapTokenOperationFromSnapshot(
  { walletAddress: "kaspatest:qwallet", kcc20Owner: owner },
  {
    canonicalCovenantId: canonicalId,
    tokenDecimals: 8,
    wrappedMarketId: marketId,
    tokenAmount: "1",
    wrapper: {
      wrapperId: marketId,
      marketId,
      canonicalTokenId: canonicalId,
      contractCanonicalTokenId: canonicalId,
      activeCovenantId: marketId,
      wrapperAddress: "kaspatest:qwrapper",
      enabled: true,
    },
    canonicalTokenUtxos: tokenSnapshot,
    wrapperUtxos: wrapperSnapshot,
  },
  { network: "testnet-10", requestId: "smoke-wrap" },
);
if (
  wrap.payload.signing?.builderKey !== "kcc20wrapper.wrap" ||
  wrap.payload.params.tokenAmount !== "100000000" ||
  wrap.payload.params.activeWrapperUtxo?.outpoint !== `${"a".repeat(64)}:2`
) {
  throw new Error("wrap operation did not resolve its local sources");
}

const askOneOutpoint = `${"c".repeat(64)}:0`;
const askTwoOutpoint = `${"d".repeat(64)}:1`;
const wrappedSnapshot = normalizeKcc20IndexedUtxos([
  {
    txidHex: "e".repeat(64),
    vout: 0,
    address: "kaspatest:qmarket",
    amountSompi: "30000000",
    state: { mode: 1, canonicalTokenId: canonicalId, amount: "0" },
  },
  {
    txidHex: "f".repeat(64),
    vout: 1,
    address: "kaspatest:qwrappedholder",
    amountSompi: "30000000",
    state: {
      mode: 0,
      canonicalTokenId: canonicalId,
      amount: "400000000",
      identifierType: 0,
      ownerIdentifier: owner,
    },
  },
  ...[
    ["c", 0, "qaskone"],
    ["d", 1, "qasktwo"],
  ].map(([hex, vout, address]) => ({
    txidHex: String(hex).repeat(64),
    vout,
    address: `kaspatest:${address}`,
    amountSompi: "30000000",
    state: {
      mode: 2,
      canonicalTokenId: canonicalId,
      amount: "100000000",
      unitPriceSompi: "100000000",
      priceScale: "100000000",
      identifierType: 0,
      ownerIdentifier: owner,
    },
  })),
]);
const tradingContext = {
  canonicalCovenantId: canonicalId,
  tokenDecimals: 8,
  wrapper: {
    wrapperId: marketId,
    marketId,
    canonicalTokenId: canonicalId,
    contractCanonicalTokenId: canonicalId,
    activeCovenantId: marketId,
    enabled: true,
  },
  wrappedTokenUtxos: wrappedSnapshot,
};
const wrapperDeploy = buildKcc20WrapperMarketDeployOperation(
  wallet,
  {
    canonicalCovenantId: canonicalId,
    tokenUtxo: tokenSnapshot[1],
    tokenDecimals: 8,
    wrappedRootAmount: "0",
  },
  operationOptions,
);
if (
  wrapperDeploy.payload.signing?.builderKey !== "kcc20wrapper.deploy-market" ||
  wrapperDeploy.payload.params.priceScale !== "100000000" ||
  wrapperDeploy.payload.params.tokenUtxo?.outpoint !== `${"8".repeat(64)}:1`
) {
  throw new Error(
    "wrapper market deploy operation did not preserve evidence or scale",
  );
}

const order = buildKcc20OrderOperation(
  wallet,
  tradingContext,
  {
    wrappedMarketId: marketId,
    side: "sell",
    tokenAmount: "1",
    unitPriceSompi: "100000000",
  },
  operationOptions,
);
if (
  order.payload.signing?.builderKey !== "kcc20orderbook.create-ask" ||
  order.payload.params.activeWrappedHolderUtxo?.outpoint !==
    `${"f".repeat(64)}:1`
) {
  throw new Error("create-order operation did not resolve local sources");
}

const fill = buildKcc20FillOperation(
  wallet,
  tradingContext,
  {
    wrappedMarketId: marketId,
    side: "buy",
    targetOrderId: askOneOutpoint,
    tokenAmount: "1",
    unitPriceSompi: "100000000",
  },
  operationOptions,
);
if (
  fill.payload.signing?.builderKey !== "kcc20orderbook.fill-ask" ||
  fill.payload.params.activeTargetOrderUtxo?.outpoint !== askOneOutpoint
) {
  throw new Error("fill operation did not resolve the selected local order");
}

const sweep = buildKcc20SweepOperation(
  wallet,
  tradingContext,
  {
    wrappedMarketId: marketId,
    side: "buy",
    tokenAmount: "2",
    mode: "market",
    expectedFills: [
      {
        orderId: askOneOutpoint,
        tokenAmount: "100000000",
        unitPriceSompi: "100000000",
      },
      {
        orderId: askTwoOutpoint,
        tokenAmount: "100000000",
        unitPriceSompi: "100000000",
      },
    ],
    grossSompi: "200000000",
    protocolFeeSompi: "400000",
    buyerPaysSompi: "200400000",
    sellerReceivesSompi: "199600000",
  },
  operationOptions,
);
if (
  sweep.payload.signing?.builderKey !== "kcc20orderbook.sweep-asks" ||
  sweep.payload.params.activeTargetOrderUtxos?.length !== 2
) {
  throw new Error("sweep operation did not resolve all local order sources");
}

const cancel = buildKcc20CancelOperation(
  wallet,
  tradingContext,
  {
    wrappedMarketId: marketId,
    side: "ask",
    targetOrderId: askOneOutpoint,
  },
  operationOptions,
);
if (
  cancel.payload.signing?.builderKey !== "kcc20orderbook.cancel-ask" ||
  cancel.payload.params.activeTargetOrderUtxo?.outpoint !== askOneOutpoint
) {
  throw new Error("cancel operation did not resolve its owned order");
}

const bidOneOutpoint = `${"2".repeat(64)}:0`;
const bidTwoOutpoint = `${"3".repeat(64)}:1`;
const bidSnapshot = normalizeKcc20IndexedUtxos([
  ...wrappedSnapshot,
  ...[
    ["2", 0, "qbidone"],
    ["3", 1, "qbidtwo"],
  ].map(([hex, vout, address]) => ({
    txidHex: String(hex).repeat(64),
    vout,
    address: `kaspatest:${address}`,
    amountSompi: "30000000",
    state: {
      mode: 3,
      canonicalTokenId: canonicalId,
      amount: "100000000",
      unitPriceSompi: "100000000",
      priceScale: "100000000",
      identifierType: 0,
      ownerIdentifier: owner,
    },
  })),
]);
const bidContext = { ...tradingContext, wrappedTokenUtxos: bidSnapshot };
const buyOrder = buildKcc20OrderOperation(
  wallet,
  bidContext,
  {
    wrappedMarketId: marketId,
    side: "buy",
    tokenAmount: "1",
    unitPriceSompi: "100000000",
  },
  operationOptions,
);
const fillBid = buildKcc20FillOperation(
  wallet,
  bidContext,
  {
    wrappedMarketId: marketId,
    side: "sell",
    targetOrderId: bidOneOutpoint,
    tokenAmount: "1",
    unitPriceSompi: "100000000",
  },
  operationOptions,
);
const sweepBids = buildKcc20SweepOperation(
  wallet,
  bidContext,
  {
    wrappedMarketId: marketId,
    side: "sell",
    tokenAmount: "2",
    mode: "market",
    expectedFills: [
      {
        orderId: bidOneOutpoint,
        tokenAmount: "100000000",
        unitPriceSompi: "100000000",
      },
      {
        orderId: bidTwoOutpoint,
        tokenAmount: "100000000",
        unitPriceSompi: "100000000",
      },
    ],
    grossSompi: "200000000",
    protocolFeeSompi: "400000",
    buyerPaysSompi: "200400000",
    sellerReceivesSompi: "199600000",
  },
  operationOptions,
);
const cancelBid = buildKcc20CancelOperation(
  wallet,
  bidContext,
  {
    wrappedMarketId: marketId,
    side: "bid",
    targetOrderId: bidOneOutpoint,
  },
  operationOptions,
);
if (
  buyOrder.payload.signing?.builderKey !== "kcc20orderbook.create-bid" ||
  fillBid.payload.signing?.builderKey !== "kcc20orderbook.fill-bid" ||
  sweepBids.payload.signing?.builderKey !== "kcc20orderbook.sweep-bids" ||
  cancelBid.payload.signing?.builderKey !== "kcc20orderbook.cancel-bid"
) {
  throw new Error("one or more bid-side operations used the wrong builder");
}

const wrappedConsolidationSnapshot = normalizeKcc20IndexedUtxos([
  ...wrappedSnapshot,
  {
    txidHex: "a".repeat(64),
    vout: 4,
    address: "kaspatest:qwrappedholdertwo",
    amountSompi: "30000000",
    covenantId: marketId,
    state: {
      mode: 0,
      canonicalTokenId: canonicalId,
      amount: "200000000",
      identifierType: 0,
      ownerIdentifier: owner,
    },
  },
]);
const wrappedConsolidation = buildKcc20WrappedConsolidationOperation(
  wallet,
  { ...tradingContext, wrappedTokenUtxos: wrappedConsolidationSnapshot },
  [`${"f".repeat(64)}:1`, `${"a".repeat(64)}:4`],
  operationOptions,
);
if (
  wrappedConsolidation.payload.signing?.builderKey !==
    "kcc20orderbook.consolidate-holders" ||
  wrappedConsolidation.payload.params.activeWrappedHolderUtxos?.length !== 2 ||
  wrappedConsolidation.payload.params.tokenAmount !== "600000000"
) {
  throw new Error("wrapped consolidation operation did not resolve its batch");
}

const unwrap = buildKcc20UnwrapTokenOperationFromSnapshot(
  wallet,
  {
    canonicalCovenantId: canonicalId,
    tokenDecimals: 8,
    wrappedMarketId: marketId,
    tokenAmount: "1",
    wrapper: tradingContext.wrapper,
    canonicalTokenUtxos: tokenSnapshot,
    wrappedTokenUtxos: wrappedSnapshot,
    wrapperUtxos: wrapperSnapshot,
  },
  operationOptions,
);
if (
  unwrap.payload.signing?.builderKey !== "kcc20wrapper.unwrap" ||
  unwrap.payload.params.activeReserveUtxo?.outpoint !== `${"b".repeat(64)}:2`
) {
  throw new Error(
    "unwrap operation did not resolve holder and reserve sources",
  );
}

const feeRoot = {
  configured: true,
  enabled: true,
  rootId: "1".repeat(64),
  rootOwner: owner,
  utilityTokenId: "2".repeat(64),
  utilityTokenAmount: "100000000",
  discountBps: 500,
  supportedMarketIds: [marketId],
  batchCreateSupported: true,
  maxTicketBatchQuantity: 2,
};
const feeRootSnapshot = normalizeKcc20IndexedUtxos([
  {
    txidHex: "3".repeat(64),
    vout: 0,
    address: "kaspatest:qfeeroot",
    amountSompi: "30000000",
    state: { mode: 1, ownerIdentifier: owner },
  },
  {
    txidHex: "4".repeat(64),
    vout: 1,
    address: "kaspatest:qfeeticket",
    amountSompi: "30000000",
    state: { mode: 2, ownerIdentifier: owner },
  },
]);
const utilitySnapshot = normalizeKcc20IndexedUtxos([
  {
    txidHex: "5".repeat(64),
    vout: 0,
    address: "kaspatest:qutility",
    amountSompi: "30000000",
    state: {
      amount: "300000000",
      ownerScheme: 0,
      ownerIdentifier: owner,
    },
  },
]);
const feeTicketCreate = buildFeeTicketCreateOperation(
  wallet,
  {
    root: feeRoot,
    quantity: 2,
    rootUtxos: feeRootSnapshot,
    utilityTokenUtxos: utilitySnapshot,
  },
  operationOptions,
);
const ticketOutpoint = `${"4".repeat(64)}:1`;
const feeTicketBurn = buildFeeTicketBurnOperation(
  wallet,
  {
    root: feeRoot,
    ticketOutpoints: [ticketOutpoint],
    rootUtxos: feeRootSnapshot,
  },
  operationOptions,
);
const feeTicketTransfer = buildFeeTicketTransferOperation(
  wallet,
  {
    root: feeRoot,
    recipientOwner: "9".repeat(64),
    ticketOutpoints: [ticketOutpoint],
    rootUtxos: feeRootSnapshot,
  },
  operationOptions,
);
const feeTicketUpdate = buildFeeTicketRootUpdateOperation(
  wallet,
  { root: feeRoot, discountBps: 600, rootUtxos: feeRootSnapshot },
  operationOptions,
);
if (
  feeTicketCreate.payload.signing?.builderKey !==
    "fee-ticket.create-from-utility-burn" ||
  feeTicketBurn.payload.signing?.builderKey !== "fee-ticket.burn" ||
  feeTicketTransfer.payload.signing?.builderKey !== "fee-ticket.transfer" ||
  feeTicketUpdate.payload.signing?.builderKey !==
    "fee-ticket.update-denomination"
) {
  throw new Error("one or more FeeTicket operations used the wrong builder");
}

console.log("shared package smoke test passed");
