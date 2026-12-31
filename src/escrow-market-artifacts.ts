import { canonicalArtifactJson, copyArtifactData, PREVIOUS_ARTIFACT_CANONICAL_SHA256, isPreviousArtifact, previousArtifactPin } from "./artifact-revisions.js";
import { sha256 } from "@noble/hashes/sha256";
import { blake2b } from "@noble/hashes/blake2b";
import { normalizeSilverScriptArtifact, templateParts } from "./abi.js";
import { assertKcc20ArtifactScriptHash } from "./artifacts.js";
import { encodeKcc20EscrowPolicy, type Kcc20EscrowPolicy } from "./escrow-policy.js";

const PINS = {
  receipt: ["KCC20FeeEscrowV1.placeholder.json", "KCC20FeeEscrowV1", "456938df39867097bd81e72d2315a4f5cd54ad6be2a362eba0aed69bda023e5f"],
  root: ["KCC20OrderbookFeeRootV1.placeholder.json", "KCC20OrderbookFeeRootV1", "36772d70054bf912d47bd78ca44573ba14a3ebf4c4852314108ac048b64dafff"],
  holder: ["KCC20OrderbookFeeHolderV1.placeholder.json", "KCC20OrderbookFeeHolderV1", "5f0b3bb23f5accbbedc70cd8597e25eb3835ab7b17da6995baeabb9e457bf698"],
  ask: ["KCC20OrderbookFeeAskV1.placeholder.json", "KCC20OrderbookFeeAskV1", "d8e7ecb716c230e94b2155c4a8041276a39df52ab1b7552ba054a891a006e432"],
  bid: ["KCC20OrderbookFeeBidV1.placeholder.json", "KCC20OrderbookFeeBidV1", "a3006383d3fcaa486105eea0ffda640167d72e591d8e2f7671eb1a4d8bedd652"],
  ticket: ["KCC20FeeTicket.placeholder.json", "KCC20FeeTicket", "0d904bbafabc59df4780f688eee2905cf077f3d02b9048312950d8ff98831d91"],
  wrapper: ["KCC20WrapperFeeV1.placeholder.json", "KCC20WrapperFeeV1", "505207474a242d3709c3adeae406901dee0b43413b4151645799827ce3dfbb37"],
  argentWrapper: ["KCC20WrapperFeeArgentV2.placeholder.json", "KCC20WrapperFeeArgentV2", "59a588dac9f7ec6ec7fdc0a60760fa3ff6c087eb148216ab5a0e07b4717d88f4"],
} as const;

const WRAPPER_V2_PIN = ["KCC20WrapperFeeV2.placeholder.json", "KCC20WrapperFeeV2", "680871c15036eec2332ba01fdbf4fd754b747d5e0afa42ddde92444d0ca556d3"] as const;

function artifactPin(role: Kcc20FeeArtifactRole, artifact: unknown) {
  const pin = role === "wrapper" && (artifact as { contract_name?: string })?.contract_name === "KCC20WrapperFeeV2"
    ? WRAPPER_V2_PIN : PINS[role];
  const previous = previousArtifactPin(pin[0]);
  return isPreviousArtifact(pin[0], artifact)
    ? [previous.key, previous.contract, PREVIOUS_ARTIFACT_CANONICAL_SHA256[pin[0]]] as const : pin;
}

export type Kcc20FeeArtifactRole = keyof typeof PINS;
export type Kcc20FeeArtifactSet = { [K in Kcc20FeeArtifactRole]: unknown };
const POLICY_ROLES = ["receipt", "root", "holder", "ask", "bid", "ticket"] as const;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function fixedBytes(value: unknown, width: number, field: string): Uint8Array {
  if (typeof value !== "string" || !new RegExp(`^[0-9a-fA-F]{${width * 2}}$`).test(value)) {
    throw new Error(`${field} must be ${width}-byte hex`);
  }
  return Uint8Array.from(value.match(/../g)!, part => Number.parseInt(part, 16));
}

/** Render a pinned versioned role with exact SilverScript runtime-state encoding. */
export function buildKcc20FeeMarketRoleScript(input: {
  artifact: unknown;
  role: "root" | "holder" | "ask" | "bid" | "wrapper" | "argentWrapper";
  state: Record<string, unknown>;
}) {
  input = { ...input, artifact: copyArtifactData(input.artifact) };
  const [key, name, metadataHash] = artifactPin(input.role, input.artifact);
  const raw = input.artifact as {
    contracts?: Record<string, { runtime_state?: { fields?: Array<{ name: string; type: { kind: string; len?: number } }> } }>;
  };
  if (!raw || typeof raw !== "object" ||
      hex(sha256(new TextEncoder().encode(key.startsWith("Previous.") ? canonicalArtifactJson(raw) : JSON.stringify(raw)))) !== metadataHash) {
    throw new Error(`${input.role} fee-market artifact metadata mismatch`);
  }
  const artifact = normalizeSilverScriptArtifact(raw);
  if (artifact.contract_name !== name) throw new Error(`${input.role} contract mismatch`);
  assertKcc20ArtifactScriptHash(key, artifact);
  const fields = Object.values(raw.contracts ?? {})[0]?.runtime_state?.fields;
  if (!fields || Object.keys(input.state).length !== fields.length ||
      fields.some(field => !Object.hasOwn(input.state, field.name))) {
    throw new Error(`${input.role} runtime state fields mismatch`);
  }
  const encoded: number[] = [];
  for (const field of fields) {
    const value = input.state[field.name];
    const { kind, len } = field.type;
    let bytes: Uint8Array;
    if (kind === "fixed_bytes" && Number.isInteger(len) && len! > 0) {
      bytes = fixedBytes(value, len!, field.name);
    } else if (kind === "bool" && typeof value === "boolean") {
      bytes = Uint8Array.of(value ? 1 : 0);
    } else if (kind === "byte" && Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 255) {
      bytes = Uint8Array.of(Number(value));
    } else if (kind === "int" && typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) &&
        BigInt(value) <= (1n << 63n) - 1n) {
      bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true);
    } else {
      throw new Error(`invalid ${input.role} state field ${field.name}`);
    }
    if (bytes.length <= 75) encoded.push(bytes.length, ...bytes);
    else if (bytes.length <= 65535) encoded.push(77, bytes.length & 255, bytes.length >> 8, ...bytes);
    else throw new Error(`${field.name} exceeds script push size`);
  }
  const layout = artifact.state_layout;
  if (!layout || encoded.length !== layout.len) throw new Error(`${input.role} state width mismatch`);
  const parts = templateParts(artifact);
  const redeemScript = Uint8Array.from([...parts.prefix, ...encoded, ...parts.suffix]);
  const scriptHash = hex(blake2b(redeemScript, { dkLen: 32 }));
  return {
    redeemScript,
    scriptHash,
    scriptPublicKey: { version: 0 as const, scriptHex: `aa20${scriptHash}87` },
    template: { hash: hex(parts.hash), prefixLength: parts.prefixLength, suffixLength: parts.suffixLength },
  };
}

/** Check the compiled programs and immutable policy before any fee-market PSKT is built. */
export function verifyKcc20FeeMarketArtifacts(input: {
  policy: Kcc20EscrowPolicy;
  artifacts: Kcc20FeeArtifactSet;
  wrapperProfile: "native" | "argent";
}) {
  if (encodeKcc20EscrowPolicy(input.policy).length !== 361) {
    throw new Error("invalid fee-market policy width");
  }
  const verified = {} as Record<Kcc20FeeArtifactRole, ReturnType<typeof templateParts>>;
  for (const role of [...POLICY_ROLES, input.wrapperProfile === "native" ? "wrapper" : "argentWrapper"] as Kcc20FeeArtifactRole[]) {
    const artifact = copyArtifactData(input.artifacts[role]);
    const [key, name, metadataHash] = artifactPin(role, artifact);
    if (!artifact || typeof artifact !== "object") throw new Error(`missing ${role} fee-market artifact`);
    const actualMetadataHash = hex(sha256(new TextEncoder().encode(key.startsWith("Previous.") ? canonicalArtifactJson(artifact) : JSON.stringify(artifact))));
    if (actualMetadataHash !== metadataHash) throw new Error(`${role} fee-market artifact metadata mismatch`);
    const normalized = normalizeSilverScriptArtifact(artifact);
    if (normalized.contract_name !== name) throw new Error(`${role} fee-market artifact contract mismatch`);
    assertKcc20ArtifactScriptHash(key, normalized);
    verified[role] = templateParts(normalized);
  }
  for (const role of POLICY_ROLES) {
    const actual = verified[role];
    const expected = input.policy[`${role}Template`];
    if (hex(actual.hash) !== expected.hash.toLowerCase() ||
        actual.prefixLength !== expected.prefixLength ||
        actual.suffixLength !== expected.suffixLength) {
      throw new Error(`${role} fee-market policy template mismatch`);
    }
  }
  return {
    wrapper: input.wrapperProfile === "native" ? verified.wrapper : verified.argentWrapper,
    receipt: verified.receipt,
    root: verified.root,
    holder: verified.holder,
    ask: verified.ask,
    bid: verified.bid,
    ticket: verified.ticket,
  };
}
