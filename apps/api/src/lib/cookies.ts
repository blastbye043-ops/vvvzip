// Cookie support for yt-dlp, needed to work around YouTube's
// "Sign in to confirm you're not a bot" bot-check on datacenter IPs
// (Render, Railway, Fly, etc. are all commonly flagged).
//
// Configure via ONE of:
//   YTDLP_COOKIES_FILE  — absolute path to a Netscape-format cookies.txt
//                          already present on disk (e.g. mounted as a
//                          Render "Secret File").
//   YTDLP_COOKIES_B64   — the same cookies.txt, base64-encoded, passed as a
//                          regular env var. Decoded to disk once at startup.
//
// How to get cookies.txt:
//   1. Log into youtube.com in a normal browser, in a private/incognito
//      window (so the session isn't tied to your everyday cookies rotating).
//   2. Install a "Get cookies.txt LOCALLY" extension (Chrome/Firefox) and
//      export cookies for youtube.com in Netscape format.
//   3. Either set YTDLP_COOKIES_FILE (if your host supports mounting a
//      secret file) or `base64 -i cookies.txt` and set YTDLP_COOKIES_B64.
//
// If neither is set, yt-dlp runs without cookies — fine for local dev,
// but on a datacenter host you will likely hit the bot-check error.

import fs from "fs";
import os from "os";
import path from "path";
import { logger } from "./logger";

let resolvedCookiesPath: string | null = null;
let attempted = false;

/**
 * Sanity-check a Netscape-format cookies.txt: does it actually contain the
 * auth cookies YouTube needs (SAPISID / __Secure-3PAPISID / LOGIN_INFO)?
 * A "successful" export from a logged-out browser, or one exported in the
 * wrong format, silently produces a file yt-dlp will accept but that does
 * nothing — this catches that case early instead of failing mysteriously.
 */
function validateCookiesContent(content: string): { lineCount: number; hasAuthCookies: boolean } {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  const authCookieNames = ["SAPISID", "__Secure-3PAPISID", "LOGIN_INFO", "SID", "__Secure-3PSID"];
  const hasAuthCookies = lines.some((line) => {
    const fields = line.split("\t");
    const name = fields[5]; // Netscape format: domain, flag, path, secure, expiry, name, value
    return name && authCookieNames.includes(name);
  });

  return { lineCount: lines.length, hasAuthCookies };
}

function resolve(): string | null {
  if (attempted) return resolvedCookiesPath;
  attempted = true;

  const filePath = process.env.YTDLP_COOKIES_FILE;
  if (filePath) {
    if (fs.existsSync(filePath)) {
      const { lineCount, hasAuthCookies } = validateCookiesContent(fs.readFileSync(filePath, "utf8"));
      if (!hasAuthCookies) {
        logger.warn(
          { path: filePath, lineCount },
          "YTDLP_COOKIES_FILE was loaded but no YouTube auth cookies (SAPISID/LOGIN_INFO/SID) were found in it — " +
          "the export was likely done while logged out, or isn't Netscape format. yt-dlp will run as if no cookies were set.",
        );
      } else {
        logger.info({ path: filePath, lineCount }, "Using yt-dlp cookies from YTDLP_COOKIES_FILE");
      }
      resolvedCookiesPath = filePath;
      return resolvedCookiesPath;
    }
    logger.warn({ path: filePath }, "YTDLP_COOKIES_FILE was set but the file does not exist");
  }

  const b64 = process.env.YTDLP_COOKIES_B64;
  if (b64) {
    try {
      const decoded = Buffer.from(b64, "base64").toString("utf8");
      const { lineCount, hasAuthCookies } = validateCookiesContent(decoded);
      const outPath = path.join(os.tmpdir(), "ytdown-cookies.txt");
      fs.writeFileSync(outPath, decoded, { mode: 0o600 });
      resolvedCookiesPath = outPath;
      if (!hasAuthCookies) {
        logger.warn(
          { lineCount },
          "YTDLP_COOKIES_B64 was decoded but no YouTube auth cookies (SAPISID/LOGIN_INFO/SID) were found in it — " +
          "the export was likely done while logged out, or isn't Netscape format. yt-dlp will run as if no cookies were set.",
        );
      } else {
        logger.info({ lineCount }, "Decoded yt-dlp cookies from YTDLP_COOKIES_B64");
      }
      return resolvedCookiesPath;
    } catch (err) {
      logger.error({ err }, "Failed to decode YTDLP_COOKIES_B64");
    }
  }

  return null;
}

/** Returns ["--cookies", "<path>"] if cookies are configured, else []. */
export function getCookieArgs(): string[] {
  const cookiesPath = resolve();
  return cookiesPath ? ["--cookies", cookiesPath] : [];
}
