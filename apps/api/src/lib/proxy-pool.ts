// Lightweight rotating-proxy pool for outbound yt-dlp requests.
//
// Configure via env var PROXY_LIST — a comma-separated list of proxy URLs,
// e.g.:
//   PROXY_LIST=http://user:pass@p1.webshare.io:80,http://user:pass@p2.webshare.io:80
//
// If PROXY_LIST is unset, the pool is empty and yt-dlp runs with no proxy
// (direct connection) — existing behavior is preserved.

import { logger } from "./logger";

interface ProxyState {
  url: string;
  /** consecutive failures — used to temporarily deprioritize a bad proxy */
  failCount: number;
  /** epoch ms after which this proxy is eligible to be tried again */
  cooldownUntil: number;
}

const RAW_LIST = process.env.PROXY_LIST || "";
const proxies: ProxyState[] = RAW_LIST.split(",")
  .map(s => s.trim())
  .filter(Boolean)
  .map(url => ({ url, failCount: 0, cooldownUntil: 0 }));

let cursor = 0;

/** Is proxy rotation configured at all? */
export function hasProxies(): boolean {
  return proxies.length > 0;
}

/**
 * Pick the next proxy to try, round-robin, skipping ones currently in
 * cooldown (i.e. that have failed repeatedly and are being given a rest).
 * Returns null if no proxies are configured or all are in cooldown.
 */
export function pickProxy(): string | null {
  if (proxies.length === 0) return null;

  const now = Date.now();
  for (let i = 0; i < proxies.length; i++) {
    const candidate = proxies[(cursor + i) % proxies.length]!;
    if (candidate.cooldownUntil <= now) {
      cursor = (cursor + i + 1) % proxies.length;
      return candidate.url;
    }
  }

  // Everything is in cooldown — fall back to the least-recently-failing one
  // rather than giving up entirely.
  const leastBad = [...proxies].sort((a, b) => a.cooldownUntil - b.cooldownUntil)[0]!;
  return leastBad.url;
}

export function reportSuccess(url: string) {
  const p = proxies.find(p => p.url === url);
  if (p) {
    p.failCount = 0;
    p.cooldownUntil = 0;
  }
}

export function reportFailure(url: string) {
  const p = proxies.find(p => p.url === url);
  if (!p) return;
  p.failCount += 1;
  // Exponential-ish cooldown: 5s, 20s, 45s, 80s... capped at 5 minutes.
  const cooldownMs = Math.min(5000 * p.failCount * p.failCount, 5 * 60 * 1000);
  p.cooldownUntil = Date.now() + cooldownMs;
  logger.warn({ proxy: redact(url), failCount: p.failCount, cooldownMs }, "Proxy marked as failing");
}

/** Hide credentials when logging a proxy URL. */
function redact(url: string): string {
  try {
    const u = new URL(url);
    if (u.username || u.password) return `${u.protocol}//***:***@${u.host}`;
    return url;
  } catch {
    return "***";
  }
}

export { redact as redactProxyUrl };
