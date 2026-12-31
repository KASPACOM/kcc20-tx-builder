import { sha256 } from '@noble/hashes/sha256';
import { PREVIOUS_PROTOCOL } from './previous-artifacts.generated.js';

export { PREVIOUS_PROTOCOL };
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
/** An exact ABI-and-script match, never a caller-controlled version hint. */
export function isPreviousArtifact(key: string, raw: unknown): boolean {
  const pin = previousArtifactPin(key);
  return !!pin && Array.from(sha256(new TextEncoder().encode(JSON.stringify(raw))),
    byte => byte.toString(16).padStart(2, '0')).join('') === pin.canonicalSha256;
}
