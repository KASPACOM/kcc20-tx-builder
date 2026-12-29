/** Optional decoder hints. They never authenticate a protocol or an output. */
export type ProtocolIdentifierMode = "v1" | "off";
export const MAX_PROTOCOL_HINT_PAYLOAD_BYTES = 65_536;
export const PROTOCOL_FAMILIES = [
  "kcc20", "kcc20wrapper", "kcc20orderbook", "fee-ticket", "kcc20fee",
  "kcom-claim", "kcom-vesting", "kcc20-snapshot",
] as const;
export type ProtocolFamily = typeof PROTOCOL_FAMILIES[number];
export interface ProtocolOutputScript {
  outputs: number[];
  scriptBase64: string;
}
export const MAX_PROTOCOL_OUTPUT_SCRIPT_GROUPS = 128;

/** Group exact redeem scripts without trusting template names or output IDs. */
export function outputScriptProofs(entries: readonly { outputIndex: number; script: Uint8Array }[]): ProtocolOutputScript[] {
  const grouped = new Map<string, number[]>();
  const seen = new Set<number>();
  for (const { outputIndex, script } of entries) {
    if (!Number.isSafeInteger(outputIndex) || outputIndex < 0 || outputIndex > 0xffffffff || seen.has(outputIndex))
      throw new Error("invalid or duplicate output-script proof index");
    if (!(script instanceof Uint8Array) || !script.length)
      throw new Error("output-script proof requires a nonempty redeem script");
    seen.add(outputIndex);
    let binary = "";
    for (const byte of script) binary += String.fromCharCode(byte);
    const encoded = btoa(binary);
    const outputs = grouped.get(encoded) ?? [];
    outputs.push(outputIndex);
    grouped.set(encoded, outputs);
  }
  if (grouped.size > MAX_PROTOCOL_OUTPUT_SCRIPT_GROUPS)
    throw new Error("too many output-script proof groups");
  return [...grouped].map(([scriptBase64, outputs]) => ({ outputs: outputs.sort((a, b) => a - b), scriptBase64 }))
    .sort((a, b) => a.outputs[0] - b.outputs[0]);
}

function normalizedProofs(proofs: unknown): ProtocolOutputScript[] {
  if (!Array.isArray(proofs) || proofs.length > MAX_PROTOCOL_OUTPUT_SCRIPT_GROUPS)
    throw new Error("invalid output-script proof groups");
  const entries: {outputIndex: number; script: Uint8Array}[] = [];
  for (const group of proofs) {
    if (!group || !Array.isArray(group.outputs) || !group.outputs.length
        || typeof group.scriptBase64 !== "string" || !group.scriptBase64.length
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(group.scriptBase64))
      throw new Error("invalid output-script proof");
    const binary = atob(group.scriptBase64);
    if (!binary.length || btoa(binary) !== group.scriptBase64)
      throw new Error("noncanonical output-script base64");
    const script = Uint8Array.from(binary, byte => byte.charCodeAt(0));
    for (const outputIndex of group.outputs) entries.push({outputIndex, script});
  }
  return outputScriptProofs(entries);
}
type Payload = string | Uint8Array;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const idPattern = /^[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*$/;

/** Includes companion decoder families; actual scripts still decide validity. */
export function protocolsForBuilder(builderKey: string): string[] {
  const family = builderKey.split(".")[0] as ProtocolFamily;
  if (!PROTOCOL_FAMILIES.includes(family)) return [];
  const families: ProtocolFamily[] = [family];
  if (family !== "kcc20") families.push("kcc20");
  if (family === "kcc20orderbook") families.push("kcc20wrapper", "fee-ticket", "kcc20fee");
  if (family === "kcc20fee") families.push("fee-ticket");
  if (family === "kcom-claim") families.push("kcom-vesting");
  return [...new Set(families.map(value => `kaspacom:${value}`))].sort();
}

function bytesOf(payload: Payload): Uint8Array | undefined {
  if (payload instanceof Uint8Array) return payload;
  if (payload.length > MAX_PROTOCOL_HINT_PAYLOAD_BYTES * 2 || !/^(?:[\da-f]{2})*$/i.test(payload)) return;
  return Uint8Array.from(payload.match(/../g) ?? [], byte => parseInt(byte, 16));
}

function validIdentifier(value: unknown): value is { v: 1; protocols: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { v, protocols } = value as { v?: unknown; protocols?: unknown };
  return v === 1 && Array.isArray(protocols) && protocols.length > 0 && protocols.length <= 16
    && protocols.every(id => typeof id === "string" && id.length <= 64 && idPattern.test(id))
    && new Set(protocols).size === protocols.length;
}

// Find root member spans after JSON syntax validation. Replacing only the marker
// value preserves all other bytes, including integers outside JS's safe range.
function markerSpans(text: string, member = "kaspacom"): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let i = text.indexOf("{") + 1;
  const whitespace = () => { while (/\s/.test(text[i] ?? "") && i < text.length) i++; };
  const stringEnd = () => {
    i++;
    while (i < text.length) {
      if (text[i] === "\\") i += 2;
      else if (text[i++] === '"') return;
    }
  };
  while (i < text.length) {
    whitespace();
    if (text[i] === "}") break;
    const keyStart = i;
    stringEnd();
    const key = JSON.parse(text.slice(keyStart, i));
    whitespace(); i++; whitespace(); // colon
    const start = i;
    let depth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"') { stringEnd(); continue; }
      if (depth === 0 && (ch === "," || ch === "}")) break;
      if (ch === "[" || ch === "{") depth++;
      if (ch === "]" || ch === "}") depth--;
      i++;
    }
    if (key === member) spans.push({ start, end: i });
    if (text[i] === "}") break;
    i++;
  }
  return spans;
}

function objectPayload(payload: Payload) {
  const bytes = bytesOf(payload);
  if (!bytes || bytes.length > MAX_PROTOCOL_HINT_PAYLOAD_BYTES) return;
  try {
    const text = decoder.decode(bytes);
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const spans = markerSpans(text);
    if (spans.length === 1) {
      const markerText = text.slice(spans[0].start, spans[0].end);
      if (validIdentifier((value as Record<string, unknown>).kaspacom)
          && (markerSpans(markerText, "v").length !== 1 || markerSpans(markerText, "protocols").length !== 1)) return;
    }
    return { text, value: value as Record<string, unknown>, spans };
  } catch { return; }
}

/** Accepts WASM payload hex or raw bytes. Invalid hints mean normal recognition. */
export function readProtocolIdentifier(payload: Payload): string[] | undefined {
  const parsed = objectPayload(payload);
  if (!parsed || parsed.spans.length !== 1 || !validIdentifier(parsed.value.kaspacom)) return;
  return [...parsed.value.kaspacom.protocols];
}

/** Add metadata before construction/signing. Opaque/conflicting payloads survive. */
export function withProtocolIdentifier(
  payload: Payload,
  protocols: readonly string[],
  mode: ProtocolIdentifierMode = "v1",
  outputScripts: readonly ProtocolOutputScript[] = [],
): Payload {
  if (mode === "off") return payload;
  if (mode !== "v1") throw new Error("unsupported protocolIdentifier mode");
  const proofs = normalizedProofs(outputScripts);
  const unchanged = () => {
    if (proofs.length) throw new Error("cannot attach required deployment output-script proofs");
    return payload;
  };
  const bytes = bytesOf(payload);
  if (!bytes) return unchanged();
  const parsed = bytes.length ? objectPayload(payload) : { text: "{}", value: {}, spans: [] };
  if (!parsed || parsed.spans.length > 1) return unchanged();
  const existing = (parsed.value as Record<string, unknown>).kaspacom;
  if (parsed.spans.length && !validIdentifier(existing)) return unchanged();
  const requested = [...new Set(protocols)];
  if (requested.length && !validIdentifier({ v: 1, protocols: requested })) {
    throw new Error("invalid protocol identifier list");
  }
  const ids = [...new Set([...requested, ...(validIdentifier(existing) ? existing.protocols : [])])].sort();
  // Hints are optional. A valid existing marker must not block construction
  // just because its union with the builder's valid hints exceeds the cap.
  if (ids.length > 16) return unchanged();
  const identifier = { v: 1 as const, protocols: ids, ...(proofs.length ? {outputScripts: proofs} : {}) };
  if (!validIdentifier(identifier)) throw new Error("invalid protocol identifier list");
  const marker = JSON.stringify(identifier);
  let text: string;
  if (parsed.spans.length) {
    const { start, end } = parsed.spans[0];
    // Replace only the protocol array, retaining unknown marker metadata bytes.
    const markerText = parsed.text.slice(start, end);
    const list = markerSpans(markerText, "protocols")[0];
    let combined = markerText.slice(0, list.start) + JSON.stringify(ids) + markerText.slice(list.end);
    if (proofs.length) {
      const proofSpans = markerSpans(combined, "outputScripts");
      if (proofSpans.length > 1) throw new Error("duplicate output-script proof field");
      if (proofSpans.length) {
        const old = normalizedProofs((existing as Record<string, unknown>).outputScripts);
        if (JSON.stringify(old) !== JSON.stringify(proofs))
          throw new Error("conflicting output-script proofs");
        const span = proofSpans[0];
        combined = combined.slice(0, span.start) + JSON.stringify(proofs) + combined.slice(span.end);
      } else {
        const at = combined.indexOf("{") + 1;
        combined = combined.slice(0, at) + `"outputScripts":${JSON.stringify(proofs)},` + combined.slice(at);
      }
    }
    text = parsed.text.slice(0, start) + combined + parsed.text.slice(end);
  } else {
    const at = parsed.text.indexOf("{") + 1;
    const comma = Object.keys(parsed.value).length ? "," : "";
    text = parsed.text.slice(0, at) + `"kaspacom":${marker}${comma}` + parsed.text.slice(at);
  }
  const result = encoder.encode(text);
  if (result.length > MAX_PROTOCOL_HINT_PAYLOAD_BYTES) return unchanged();
  return typeof payload === "string"
    ? Array.from(result, byte => byte.toString(16).padStart(2, "0")).join("")
    : result;
}

/** Platform construction must not silently return an unmarked transaction. */
export function withRequiredProtocolIdentifier(
  payload: Payload,
  protocols: readonly string[],
  mode: ProtocolIdentifierMode = "v1",
  outputScripts: readonly ProtocolOutputScript[] = [],
): Payload {
  const result = withProtocolIdentifier(payload, protocols, mode, outputScripts);
  if (mode !== "off") {
    const actual = readProtocolIdentifier(result);
    if (!actual || !protocols.length || protocols.some(id => !actual.includes(id)))
      throw new Error("protocol identifier is required for this transaction");
  }
  return result;
}
