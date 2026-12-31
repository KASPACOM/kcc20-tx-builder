import { PREVIOUS_ARTIFACT_SCRIPT_SHA256 } from "./artifact-revisions.js";
import { Kcc20BuilderError } from "./errors.js";
import type { ArtifactDescriptor, BuildContext } from "./models.js";
import { sha256 } from "@noble/hashes/sha256";

/** The only native KCC20 artifact used to build new transactions. */
export const KCC20_CURRENT_NATIVE_ARTIFACT_KEY =
  "KCC20.placeholder.json" as const;

export const KCC20_ARTIFACT_SCRIPT_SHA256 = Object.freeze({
  ...PREVIOUS_ARTIFACT_SCRIPT_SHA256,
  "KCC20SnapshotBootstrap.placeholder.json":
    "83dcc9c882a9cce2974c4702f4223bf3d40e081e38944af357d9388da09764b4",
  "KCC20SnapshotController.placeholder.json":
    "1be68cac2e042e3b80930f43703f0f6f86bbf1dbf4297cdf00d556097f662045",
  [KCC20_CURRENT_NATIVE_ARTIFACT_KEY]:
    "c85bd84d8f1305179a36c3347b10f01022d90aee3ce34488a1598a4f491aba55",
  "KCC20FeeTicket.placeholder.json":
    "5bad4b2606b18890a37b105aea304ecfe32915902f79cfbeee2b721e4d2de447",
  "KCC20Orderbook.placeholder.json":
    "ef9fe81ff7aa2dc2df118d8d7cc126aca6f2f9c181b9c2d15727a538b23c6f71",
  "KCC20Wrapper.placeholder.json":
    "11dd547a149dd84d85ff6c4e24a67c90a533eb7c9c29b2f5d6c105bf0007bca4",
  "KCC20Vesting.placeholder.json":
    "9c7e8b5af6e9bdf233afa6d0a6a03f8741b51d04491c27f41af64cbb0cf0c75e",
  "KCC20FeeEscrowV1.placeholder.json":
    "821a24ac34265f64dc5162d085a5f97ca92a7972a715bc17fa197d0999ebfd26",
  "KCC20FeeRecipientV1.placeholder.json":
    "13cad3943dc79e80bbd73b3b2fb139be55f8d0eabd16439b7b3aee4ed763b336",
  "KCC20OrderbookFeeRootV1.placeholder.json":
    "36b048449d6153688bf7790bc6553615b49c745b5abcdbe1e31562595b59b2a9",
  "KCC20OrderbookFeeHolderV1.placeholder.json":
    "8a590e1b32f3716bd4f2b31b4ca3446706f1726091724bc0354d99b4fc989067",
  "KCC20OrderbookFeeAskV1.placeholder.json":
    "ddceeb6f003f7b1ba74c6e7ec211dbd10ced2abe51f2cbf40e21ddcc0ce05d43",
  "KCC20OrderbookFeeBidV1.placeholder.json":
    "02b3d04e105820fbbeef247438fb0da95154468dca0f0b65da07412e099fcb91",
  "KCC20WrapperFeeV2.placeholder.json":
    "9e81a65e318d0ca1385c0cfe2890494c180a3599d094936e887a758b09e8c0cf",
  "KCC20WrapperFeeV1.placeholder.json":
    "1634a704ea6368d1b0936861ee6fcd710f93766690d6351454c230429b652119",
  "KCC20WrapperFeeArgentV1.placeholder.json":
    "e2c3e0e29c859b12a6b955ccc1b31849afededb0b7a188c7baeb9280f7884f21",
  "KCC20WrapperFeeArgentV2.placeholder.json":
    "9f8cfa1871bb1b50c203caa109ee42e4b79fb2d5ce611736d57add4a33dbfa56",
});

/** Raw file pins cover the ABI and dispatch tags as well as the script bytes. */
export const KCC20_FEE_V1_ARTIFACT_SHA256 = Object.freeze({
  "KCC20FeeEscrowV1.placeholder.json": "4d5498d875315b41728cf473e3ebb2ac0105abad3c8e9ef413109614401b8b25",
  "KCC20FeeRecipientV1.placeholder.json": "06944587b4055ee61050707c35e3774bee82f1c6e37914b0f14c6d7fdaf5ab71",
  "KCC20OrderbookFeeRootV1.placeholder.json": "75da8a5af3424c125691625baa7ee06d8f2d9fd036d0e975abaf3c679633bcb9",
  "KCC20OrderbookFeeHolderV1.placeholder.json": "8102aae56ba699436556e012ab9a437d1690115c21dd68bfee8a062430c2a2c4",
  "KCC20OrderbookFeeAskV1.placeholder.json": "79219d3f6931b59e58dc07a1f762e89f4852b3b436f9aee15a64e960e9687469",
  "KCC20OrderbookFeeBidV1.placeholder.json": "3614b3154e9e5cc1710f141fae6c6d2a10ee79788a7dab3efe8ed407b7e1ae3d",
  "KCC20WrapperFeeV2.placeholder.json": "bb016d272c869a7e45c40bbf55b754520e46896d9631ce548207b5f52cc22808",
  "KCC20WrapperFeeV1.placeholder.json": "e03af58948e7ca32852fdb7840cde1e5b0853bba8383c6b15e326fc45e153c77",
  "KCC20WrapperFeeArgentV1.placeholder.json": "53e9439c0266e2a60ff75e796866e824f3cb851462cb67519676d7ca431c2199",
  "KCC20WrapperFeeArgentV2.placeholder.json": "bafbf453f205e69b63254cb87d436e2542702990e6c540e88ae8e3d6d55b57e0",
});

export const KCC20_FEE_V1_POLICY_MANIFEST_SHA256 =
  "8aaa5157017f8bbd304ec05d9f5b88ceb44553a03e551be8a5c7257026013595";

/**
 * Canonical raw artifact pins and structural metadata for signerless snapshot
 * migrations. Consumers must use these values instead of maintaining their
 * own copies; the raw SHA-256 pins cover the exact packaged JSON bytes.
 */
export const KCC20_SNAPSHOT_ARTIFACT_PINS = Object.freeze({
  bootstrap: Object.freeze({
    key: "KCC20SnapshotBootstrap.placeholder.json",
    contractName: "KCC20SnapshotBootstrap",
    artifactSha256:
      "d00bfc93c2a9e5dfcfa153ed1690b4fe3edabf2304ccb62227447a3319da0a80",
    scriptLength: 35913,
    stateStart: 1,
    stateLength: 414,
  }),
  controller: Object.freeze({
    key: "KCC20SnapshotController.placeholder.json",
    contractName: "KCC20SnapshotController",
    artifactSha256:
      "641500520a0aaf654505d47c35c5ef1953950ba4f56fb9664fb284affe37bcaa",
    scriptLength: 15028,
    stateStart: 1,
    stateLength: 432,
  }),
});

/** Canonical KCC20 template committed by both snapshot contracts. */
export const KCC20_SNAPSHOT_TOKEN_TEMPLATE_PIN = Object.freeze({
  hash: "777755831d6cc9d318e0c4ddfb739c49f9130cbe7543cb10171a229cd8876958",
  prefixLength: 1,
  suffixLength: 25375,
});

export type Kcc20ArtifactKey = keyof typeof KCC20_ARTIFACT_SCRIPT_SHA256;

export function isKcc20ArtifactKey(value: string): value is Kcc20ArtifactKey {
  return Object.prototype.hasOwnProperty.call(
    KCC20_ARTIFACT_SCRIPT_SHA256,
    value,
  );
}

export function assertKcc20ArtifactScriptHash(
  key: Kcc20ArtifactKey,
  artifact: unknown,
): void {
  const script = (artifact as { script?: unknown } | null)?.script;
  const bytes =
    script instanceof Uint8Array
      ? script
      : Array.isArray(script) &&
          script.every(
            (byte) => Number.isInteger(byte) && byte >= 0 && byte <= 0xff,
          )
        ? Uint8Array.from(script)
        : null;
  if (!bytes) {
    throw new Kcc20BuilderError(
      "ARTIFACT_MISMATCH",
      `contract artifact script is invalid for ${key}`,
      { artifactKey: key },
    );
  }
  const actualHash = [...sha256(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const expectedHash = KCC20_ARTIFACT_SCRIPT_SHA256[key];
  if (actualHash !== expectedHash) {
    throw new Kcc20BuilderError(
      "ARTIFACT_MISMATCH",
      `contract artifact hash mismatch for ${key}`,
      { artifactKey: key, expectedHash, actualHash },
    );
  }
}

export function requireArtifact(
  context: BuildContext,
  key: string,
): ArtifactDescriptor {
  const artifact = context.artifacts[key];
  if (!artifact) {
    throw new Kcc20BuilderError(
      "ARTIFACT_MISMATCH",
      `required contract artifact is missing: ${key}`,
      { artifactKey: key },
    );
  }
  return artifact;
}

export function assertArtifactHash(
  artifact: ArtifactDescriptor,
  expectedHash: string,
): void {
  if (artifact.hash.toLowerCase() !== expectedHash.toLowerCase()) {
    throw new Kcc20BuilderError(
      "ARTIFACT_MISMATCH",
      `contract artifact hash mismatch for ${artifact.key}`,
      { artifactKey: artifact.key, expectedHash, actualHash: artifact.hash },
    );
  }
}
