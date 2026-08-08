import { Router, type IRouter } from "express";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import fs from "fs";
import { randomUUID } from "crypto";
import { insertHistoryItem } from "../lib/history-store";
import {
  GetVideoInfoBody,
  StartDownloadBody,
  GetDownloadStatusParams,
} from "@workspace/api-zod";
import { logger } from "../lib/logger";
import { infoLimiter, downloadLimiter } from "../middlewares/rate-limit";
import { startCleanupScheduler } from "../lib/cleanup";
import { hasProxies, pickProxy, reportSuccess, reportFailure, redactProxyUrl } from "../lib/proxy-pool";
import { getCookieArgs } from "../lib/cookies";

const router: IRouter = Router();

// Binary paths — configurable via env vars; fall back to names on PATH
const YT_DLP_PATH = process.env.YT_DLP_PATH || "yt-dlp";
const FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";

// Which YouTube "player client" yt-dlp impersonates. The default web client
// is the one most aggressively hit by "Sign in to confirm you're not a bot"
// on datacenter IPs. The tv/tv_simply clients use a device-code auth flow
// that doesn't require a PO token and frequently succeeds even without
// cookies; mweb is kept as a second fallback. Override via env var if
// yt-dlp's guidance changes.
const YT_PLAYER_CLIENTS = process.env.YT_PLAYER_CLIENTS || "tv,mweb,web";
const playerClientArgs = ["--extractor-args", `youtube:player_client=${YT_PLAYER_CLIENTS}`];

// Downloads directory — configurable, defaults to OS temp dir
const downloadsDir =
  process.env.DOWNLOADS_DIR ||
  path.join(os.tmpdir(), "ytdown-downloads");

if (!fs.existsSync(downloadsDir)) {
  fs.mkdirSync(downloadsDir, { recursive: true });
}

type JobStatus = "pending" | "processing" | "done" | "failed";

interface Job {
  jobId: string;
  status: JobStatus;
  url: string;
  formatId: string;
  audioOnly: boolean;
  progress: number | null;
  downloadUrl: string | null;
  filename: string | null;
  error: string | null;
  createdAt: string;
  title: string | null;
  thumbnail: string | null;
  ext: string | null;
}

const jobs = new Map<string, Job>();

startCleanupScheduler(downloadsDir, jobs);

function runYtDlpOnce(args: string[], proxyUrl: string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const fullArgs = proxyUrl ? ["--proxy", proxyUrl, ...args] : args;
    const proc = spawn(YT_DLP_PATH, fullArgs, { timeout: 60000 });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || `yt-dlp exited with code ${code}`));
    });
    proc.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        reject(
          new Error(
            `yt-dlp binary not found at "${YT_DLP_PATH}". ` +
            `Install yt-dlp and ensure it is on PATH, or set the YT_DLP_PATH environment variable.`,
          ),
        );
      } else {
        reject(err);
      }
    });
  });
}

const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [500, 1500]; // wait before attempt 2 and 3

/**
 * Runs yt-dlp, rotating through the configured proxy pool on failure and
 * retrying with backoff. If no proxies are configured, this behaves exactly
 * like a direct call with retries.
 *
 * Some errors are not worth retrying (e.g. the binary itself is missing) —
 * those fail fast on the first attempt.
 */
async function runYtDlp(args: string[]): Promise<string> {
  let lastError: Error = new Error("yt-dlp failed for an unknown reason");

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const proxyUrl = hasProxies() ? pickProxy() : null;

    try {
      const result = await runYtDlpOnce(args, proxyUrl);
      if (proxyUrl) reportSuccess(proxyUrl);
      return result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      // Don't retry on non-transient errors — a missing binary or an
      // unsupported/invalid URL won't be fixed by switching proxies.
      if (lastError.message.includes("binary not found")) {
        throw lastError;
      }

      if (proxyUrl) reportFailure(proxyUrl);

      logger.warn(
        { attempt, maxAttempts: MAX_ATTEMPTS, proxy: proxyUrl ? redactProxyUrl(proxyUrl) : "direct", error: lastError.message.split("\n")[0] },
        "yt-dlp attempt failed",
      );

      if (attempt < MAX_ATTEMPTS) {
        await new Promise(r => setTimeout(r, BACKOFF_MS[attempt - 1] ?? 1500));
      }
    }
  }

  throw lastError;
}

router.post("/video/info", infoLimiter, async (req, res) => {
  const parsed = GetVideoInfoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid URL" });
    return;
  }

  const { url } = parsed.data;

  if (!url.includes("youtube.com") && !url.includes("youtu.be")) {
    res.status(400).json({ error: "Only YouTube URLs are supported" });
    return;
  }

  try {
    const jsonStr = await runYtDlp([
      "--dump-json",
      "--no-playlist",
      "--no-warnings",
      "--ffmpeg-location", FFMPEG_PATH,
      ...playerClientArgs,
      ...getCookieArgs(),
      url,
    ]);

    const info = JSON.parse(jsonStr);

    const videoFormats: Array<{
      formatId: string;
      ext: string;
      quality: string;
      resolution: string | null;
      filesize: number | null;
      vcodec: string | null;
      acodec: string | null;
      fps: number | null;
      tbr: number | null;
    }> = [];

    const seen = new Set<string>();

    if (info.formats) {
      for (const f of info.formats) {
        if (!f.format_id) continue;
        const ext = f.ext || "mp4";
        const resolution = f.resolution || (f.height ? `${f.height}p` : null);
        const quality = resolution || f.format_note || f.format || "unknown";
        const key = `${quality}-${ext}`;
        if (seen.has(key)) continue;
        seen.add(key);

        videoFormats.push({
          formatId: f.format_id,
          ext,
          quality,
          resolution,
          filesize: f.filesize || f.filesize_approx || null,
          vcodec: f.vcodec || null,
          acodec: f.acodec || null,
          fps: f.fps || null,
          tbr: f.tbr || null,
        });
      }
    }

    videoFormats.sort((a, b) => {
      const getHeight = (q: string) => parseInt(q.replace("p", "")) || 0;
      return getHeight(b.resolution || b.quality) - getHeight(a.resolution || a.quality);
    });

    const hasVideo = (f: (typeof videoFormats)[number]) => !!f.vcodec && f.vcodec !== "none";
    const hasAudio = (f: (typeof videoFormats)[number]) => !!f.acodec && f.acodec !== "none";

    const videoWithAudio = videoFormats.filter(f => hasVideo(f) && hasAudio(f));
    const videoOnly = videoFormats.filter(f => hasVideo(f) && !hasAudio(f));
    const audioOnly = videoFormats.filter(f => !hasVideo(f) && hasAudio(f));

    let bestFormats = [
      ...videoWithAudio.slice(0, 8),
      ...videoOnly.slice(0, 8),
      ...audioOnly.slice(0, 8),
    ];

    // Modern YouTube extractions are almost always split into video-only +
    // audio-only streams (no combined progressive format), and some formats
    // report neither vcodec nor acodec reliably. Rather than showing the
    // user "no downloadable formats" whenever the above buckets come up
    // empty, fall back to exposing every format yt-dlp returned.
    if (bestFormats.length === 0) {
      bestFormats = videoFormats.slice(0, 20);
    }

    res.json({
      id: info.id,
      title: info.title || "Unknown Title",
      url: info.webpage_url || url,
      formats: bestFormats,
      duration: info.duration || null,
      thumbnail: info.thumbnail || "",
      uploader: info.uploader || info.channel || "Unknown",
      viewCount: info.view_count || null,
      uploadDate: info.upload_date || null,
      description: info.description ? info.description.slice(0, 500) : null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get video info");
    const reason = err instanceof Error ? err.message : String(err);
    // Keep this short and on one line — yt-dlp/ffmpeg errors can be long
    // and multi-line (tracebacks, usage help, etc).
    const shortReason = reason.split("\n")[0]?.slice(0, 300) || "Unknown error";
    res.status(422).json({ error: `Failed to fetch video info: ${shortReason}` });
  }
});

router.post("/video/download", downloadLimiter, async (req, res) => {
  const parsed = StartDownloadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  const { url, formatId, audioOnly } = parsed.data;
  const jobId = randomUUID();
  const job: Job = {
    jobId,
    status: "pending",
    url,
    formatId,
    audioOnly: audioOnly || false,
    progress: 0,
    downloadUrl: null,
    filename: null,
    error: null,
    createdAt: new Date().toISOString(),
    title: null,
    thumbnail: null,
    ext: null,
  };
  jobs.set(jobId, job);

  res.json({
    jobId,
    status: job.status,
    url,
    formatId,
    progress: job.progress,
    downloadUrl: null,
    filename: null,
    error: null,
    createdAt: job.createdAt,
  });

  processDownload(jobId).catch((err) => {
    logger.error({ err, jobId }, "Download job failed unexpectedly");
  });
});

async function processDownload(jobId: string) {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = "processing";
  job.progress = 5;

  const outputTemplate = path.join(downloadsDir, `${jobId}.%(ext)s`);
  const args = [
    "--no-playlist",
    "--no-warnings",
    "--ffmpeg-location", FFMPEG_PATH,
    ...playerClientArgs,
    ...getCookieArgs(),
    "-f", job.formatId,
    "--output", outputTemplate,
    "--print-json",
  ];

  if (job.audioOnly) {
    args.push("--extract-audio", "--audio-format", "mp3");
  }

  args.push(job.url);

  try {
    const output = await runYtDlp(args);

    let info: { title?: string; thumbnail?: string; ext?: string; filesize?: number; filesize_approx?: number } = {};
    try {
      info = JSON.parse(output);
    } catch {
      info = {};
    }

    const files = fs.readdirSync(downloadsDir).filter(f => f.startsWith(jobId));
    if (files.length === 0) {
      throw new Error("Downloaded file not found");
    }

    const filename = files[0];
    const ext = path.extname(filename).slice(1);
    const filesize = fs.statSync(path.join(downloadsDir, filename)).size;

    job.status = "done";
    job.progress = 100;
    job.filename = filename;
    job.downloadUrl = `/api/video/file/${filename}`;
    job.title = info.title || "Video";
    job.thumbnail = info.thumbnail || null;
    job.ext = ext;

    insertHistoryItem({
      url: job.url,
      title: job.title,
      thumbnail: job.thumbnail,
      format: job.formatId,
      ext,
      filesize,
      status: "done",
    });
  } catch (err) {
    job.status = "failed";
    job.error = err instanceof Error ? err.message : "Download failed";
    logger.error({ err, jobId }, "Download processing failed");

    try {
      insertHistoryItem({
        url: job.url,
        title: job.title || "Unknown",
        thumbnail: null,
        format: job.formatId,
        ext: "unknown",
        filesize: null,
        status: "failed",
      });
    } catch {
      // best-effort only
    }
  }
}

router.get("/video/download/:jobId", (req, res) => {
  const parsed = GetDownloadStatusParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid job ID" });
    return;
  }

  const job = jobs.get(parsed.data.jobId);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }

  res.json({
    jobId: job.jobId,
    status: job.status,
    url: job.url,
    formatId: job.formatId,
    progress: job.progress,
    downloadUrl: job.downloadUrl,
    filename: job.filename,
    error: job.error,
    createdAt: job.createdAt,
  });
});

router.get("/video/file/:filename", (req, res) => {
  const filename = req.params.filename;
  if (!filename || filename.includes("..") || filename.includes("/")) {
    res.status(400).json({ error: "Invalid filename" });
    return;
  }

  const filePath = path.join(downloadsDir, filename);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: "File not found or has expired" });
    return;
  }

  res.download(filePath, filename, (err) => {
    if (err) req.log.error({ err }, "Error sending file");
  });
});

export default router;
