import { Router, type IRouter } from "express";
import { GetHistoryQueryParams, DeleteHistoryItemParams } from "@workspace/api-zod";
import { listHistoryItems, deleteHistoryItem, getHistoryStats } from "../lib/history-store";

const router: IRouter = Router();

router.get("/history", (req, res) => {
  try {
    const parsed = GetHistoryQueryParams.safeParse(req.query);
    const limit = parsed.success ? (parsed.data.limit ?? 20) : 20;
    const offset = parsed.success ? (parsed.data.offset ?? 0) : 0;

    const { items, total } = listHistoryItems(limit, offset);

    res.json({
      items: items.map(item => ({
        id: item.id,
        url: item.url,
        title: item.title,
        thumbnail: item.thumbnail,
        format: item.format,
        filesize: item.filesize,
        status: item.status,
        createdAt: item.createdAt,
      })),
      total,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch history");
    res.status(500).json({ error: "Failed to retrieve download history" });
  }
});

router.delete("/history/:id", (req, res) => {
  try {
    const parsed = DeleteHistoryItemParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid ID" });
      return;
    }

    const deleted = deleteHistoryItem(parsed.data.id);
    if (!deleted) {
      res.status(404).json({ error: "History item not found" });
      return;
    }

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete history item");
    res.status(500).json({ error: "Failed to delete history item" });
  }
});

router.get("/history/stats", (req, res) => {
  try {
    const { totalDownloads, successfulDownloads, totalSizeBytes, popularFormats } = getHistoryStats();
    res.json({ totalDownloads, successfulDownloads, totalSizeBytes, popularFormats });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch history stats");
    res.status(500).json({ error: "Failed to retrieve download stats" });
  }
});

export default router;
