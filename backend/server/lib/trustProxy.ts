/**
 * Task 08 (M-B6): safe parsing of the TRUST_PROXY environment setting.
 *
 * Express `trust proxy` controls which `X-Forwarded-For` values are
 * believed when computing `req.ip` — and the rate limiters key off
 * `req.ip`, so a wrong setting here makes IP limits useless (or lets a
 * client spoof its own IP). The default is `false`: local development
 * with no proxy in front, where `req.ip` is the real socket address.
 *
 * Valid values (case-insensitive, surrounding whitespace ignored):
 * - unset / "" / "false" / "0" / "off" → false (default, safe)
 * - "true" / "1" / "on" → true — trusts EVERY proxy in the chain. Only
 *   use this when the app sits behind a proxy you fully control and no
 *   client can reach the app directly.
 * - "loopback" / "linklocal" / "uniquelocal" → that Express preset string
 *   (trust only proxies in that address range — the right choice for a
 *   local Cloudflare Tunnel / reverse proxy on the same machine).
 * - a number, e.g. "1" → 1 (trust that many hops from the front).
 *   "0" is the same as false.
 * - a comma-separated list of IPs / CIDR ranges, e.g.
 *   "127.0.0.1, 10.0.0.0/8" → ["127.0.0.1", "10.0.0.0/8"] (trust only
 *   those proxies).
 *
 * Anything else throws — the server refuses to boot on an ambiguous
 * proxy configuration instead of silently trusting the wrong IPs.
 */

export type TrustProxySetting = boolean | string | string[] | number;

const PRESETS = ["loopback", "linklocal", "uniquelocal"] as const;

// Loose IP / CIDR shape check — Express/proxy-addr does the strict
// validation at runtime; this only rejects obvious garbage at boot.
const IP_OR_CIDR_RE =
  /^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$|^\[[0-9a-fA-F:]+\](?:\/\d{1,3})?$|^[0-9a-fA-F:]+(?:\/\d{1,3})?$/;

export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
  if (raw === undefined) return false;
  const value = raw.trim().toLowerCase();
  if (value === "") return false;
  if (value === "false" || value === "0" || value === "off") return false;
  if (value === "true" || value === "on") return true;
  if ((PRESETS as readonly string[]).includes(value)) return value;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    if (hops > 255) {
      throw new Error(
        `[env] Invalid TRUST_PROXY: "${raw}". Hop count must be 0–255.`
      );
    }
    // "1" is a hop count (trust one proxy), not "trust everything".
    return hops === 0 ? false : hops;
  }
  if (value.includes(",")) {
    const parts = value
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (parts.length === 0) {
      throw new Error(`[env] Invalid TRUST_PROXY: "${raw}". Empty list.`);
    }
    for (const part of parts) {
      if (!IP_OR_CIDR_RE.test(part)) {
        throw new Error(
          `[env] Invalid TRUST_PROXY: "${raw}". "${part}" is not an IP address or CIDR range.`
        );
      }
    }
    return parts;
  }
  if (IP_OR_CIDR_RE.test(value)) return value;
  throw new Error(
    `[env] Invalid TRUST_PROXY: "${raw}". ` +
      `Must be false, true, loopback, linklocal, uniquelocal, a hop count, or a comma-separated list of IPs/CIDR ranges.`
  );
}
