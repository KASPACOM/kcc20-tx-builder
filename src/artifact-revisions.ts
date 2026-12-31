import { sha256 } from '@noble/hashes/sha256';
import { PREVIOUS_PROTOCOL, PREVIOUS_ARTIFACT_CANONICAL_SHA256 } from './previous-artifacts.generated.js';

export { PREVIOUS_PROTOCOL, PREVIOUS_ARTIFACT_CANONICAL_SHA256 };
export const KCOM_CANONICAL_TOKEN_ARTIFACT_KEY = 'Previous.KCC20.placeholder.json' as const;
export const KCOM_TOKEN_TEMPLATE_PIN = Object.freeze({
  hash: PREVIOUS_PROTOCOL.nativeProfile.templateHash, prefixLength: 1, suffixLength: 25264,
});
type PreviousArtifactKey = (typeof PREVIOUS_PROTOCOL.artifacts)[keyof typeof PREVIOUS_PROTOCOL.artifacts]["key"];
export const PREVIOUS_ARTIFACT_SCRIPT_SHA256 = Object.freeze(Object.fromEntries(
  Object.values(PREVIOUS_PROTOCOL.artifacts).map(pin => [pin.key, pin.scriptSha256]),
) as Record<PreviousArtifactKey, string>);
export function requirePreviousProtocolNetwork(network: string): void {
  if (network !== PREVIOUS_PROTOCOL.network) throw new Error('Previous protocol artifacts are DEV TN10 only');
}
export function previousArtifactPin(key: string) {
  return PREVIOUS_PROTOCOL.artifacts[key as keyof typeof PREVIOUS_PROTOCOL.artifacts];
}
/** Copy JSON data without invoking toJSON or property accessors. */
export function copyArtifactData(value: unknown): any {
  const active = new Set<object>();
  function copy(input: unknown): any {
    if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input !== 'object' || active.has(input)) throw new Error('Artifact must contain only JSON data');
    const array = Array.isArray(input);
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== (array ? Array.prototype : Object.prototype) && prototype !== null) {
      throw new Error('Artifact must contain only JSON data');
    }
    active.add(input);
    const result: any = array ? [] : {};
    const keys = Reflect.ownKeys(input).filter(key => !(array && key === 'length'));
    if (array && keys.length !== (input as unknown[]).length) throw new Error('Artifact arrays must be dense JSON data');
    for (const key of keys) {
      const descriptor = typeof key === 'string' ? Object.getOwnPropertyDescriptor(input, key) : undefined;
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)
        || (array && !/^(0|[1-9][0-9]*)$/.test(String(key)))) throw new Error('Artifact must contain only JSON data');
      const value = copy(descriptor.value);
      if (key === '__proto__') Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      else result[key as string] = value;
    }
    active.delete(input);
    return result;
  }
  return copy(value);
}

/** Stable representation of the complete data-only artifact, including its ABI. */
export function canonicalArtifactJson(value: unknown): string {
  const data = copyArtifactData(value);
  function encode(input: any): string {
    if (input === null || typeof input !== 'object') return JSON.stringify(input);
    if (Array.isArray(input)) return '[' + input.map(encode).join(',') + ']';
    return '{' + Object.keys(input).sort().map(key => JSON.stringify(key) + ':' + encode(input[key])).join(',') + '}';
  }
  return encode(data);
}

/** An exact ABI-and-script match, never a caller-controlled version hint. */
export function isPreviousArtifact(key: string, raw: unknown): boolean {
  const expected = PREVIOUS_ARTIFACT_CANONICAL_SHA256[key as keyof typeof PREVIOUS_ARTIFACT_CANONICAL_SHA256];
  if (!expected) return false;
  try {
    return Array.from(sha256(new TextEncoder().encode(canonicalArtifactJson(raw))),
      byte => byte.toString(16).padStart(2, '0')).join('') === expected;
  } catch { return false; }
}
