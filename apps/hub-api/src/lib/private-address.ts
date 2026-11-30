/**
 * Addresses no web read may reach: private, loopback, link-local and the like (plots/ssrf.ts `isBlockedAddress`),
 * including IPv6 forms that carry an IPv4 address. Shared by the guarded fetch (assistant/tools/save-file.ts) and
 * the browser's public-only tabs (browser/broker.ts `publicOnly`).
 */
import { isBlockedAddress } from "../plots/ssrf.js";

export function privateAddress(address: string): boolean {
  if (isBlockedAddress(address)) return true;
  const lower = address.toLowerCase();
  if (!lower.includes(":")) return false;
  const mapped = /^(?:::ffff:|::ffff:0:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (mapped) {
    const value = (parseInt(mapped[1]!, 16) << 16) | parseInt(mapped[2]!, 16);
    return isBlockedAddress([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join("."));
  }
  return lower.startsWith("::ffff:") || lower.startsWith("64:ff9b:") || lower.startsWith("2002:") || lower.startsWith("fec") || lower.startsWith("ff") || lower.startsWith("::");
}
