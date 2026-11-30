import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { Store } from "../store.js";
import { digest } from "../visuals/fingerprint.js";
import { AppError } from "../errors.js";
export const mediaKey = (snapshot: unknown) =>
  digest({ encoder: "h264-crf20-30fps-v1", snapshot });
export async function fileDigest(path: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}
type Segment = {
  path: string;
  sha256: string;
  bytes: number;
  frames: number;
  width: number;
  height: number;
  duration: number;
  createdAt: string;
};
const owned = (store: Store, path: string) =>
  resolve(path).startsWith(resolve(store.root) + sep);
export async function readSegment(
  store: Store,
  key: string,
  projectId: string,
): Promise<Segment | undefined> {
  const row = store.db
    .prepare("SELECT body FROM page_media_cache WHERE key=? AND projectId=?")
    .get(key, projectId);
  if (!row) return;
  try {
    const item: Segment = JSON.parse(String(row.body));
    if (
      !owned(store, item.path) ||
      (await stat(item.path)).size !== item.bytes ||
      (await fileDigest(item.path)) !== item.sha256
    )
      return;
    return item;
  } catch {
    return;
  }
}
export async function saveSegment(
  store: Store,
  key: string,
  projectId: string,
  path: string,
  info: Pick<Segment, "frames" | "width" | "height" | "duration">,
) {
  if (!/^[a-f0-9]{64}$/.test(key) || !owned(store, path))
    throw new AppError(400, "缓存文件边界无效。");
  const bytes = (await stat(path)).size;
  if (bytes > 1024 ** 3) throw new AppError(413, "单页编码缓存超过 1GB。");
  const item: Segment = {
    ...info,
    path: resolve(path),
    sha256: await fileDigest(path),
    bytes,
    createdAt: new Date().toISOString(),
  };
  store.db
    .prepare(
      "INSERT INTO page_media_cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
    )
    .run(key, projectId, JSON.stringify(item));
  return item;
}
