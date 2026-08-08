// In-memory download-history store.
// Replaces the previous Postgres-backed `downloadsTable` so the api-server
// can run with zero external database dependency. History resets whenever
// the server process restarts — that's an acceptable tradeoff for not
// needing to provision/manage a database.

export interface HistoryItem {
  id: number;
  url: string;
  title: string;
  thumbnail: string | null;
  format: string;
  ext: string;
  filesize: number | null;
  status: string;
  createdAt: string;
}

export interface InsertHistoryItem {
  url: string;
  title: string;
  thumbnail: string | null;
  format: string;
  ext: string;
  filesize: number | null;
  status: string;
}

const MAX_ITEMS = 500;

let nextId = 1;
const items: HistoryItem[] = [];

export function insertHistoryItem(entry: InsertHistoryItem): HistoryItem {
  const item: HistoryItem = {
    id: nextId++,
    createdAt: new Date().toISOString(),
    ...entry,
  };
  items.unshift(item);
  if (items.length > MAX_ITEMS) {
    items.length = MAX_ITEMS;
  }
  return item;
}

export function listHistoryItems(limit: number, offset: number): { items: HistoryItem[]; total: number } {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
  };
}

export function deleteHistoryItem(id: number): boolean {
  const idx = items.findIndex(i => i.id === id);
  if (idx === -1) return false;
  items.splice(idx, 1);
  return true;
}

export function getHistoryStats() {
  const totalDownloads = items.length;
  const successfulDownloads = items.filter(i => i.status === "done").length;
  const totalSizeBytes = items.reduce((sum, i) => sum + (i.filesize ?? 0), 0);

  const formatCounts = new Map<string, number>();
  for (const i of items) {
    formatCounts.set(i.ext, (formatCounts.get(i.ext) ?? 0) + 1);
  }
  const popularFormats = [...formatCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([format, count]) => ({ format, count }));

  return { totalDownloads, successfulDownloads, totalSizeBytes, popularFormats };
}
