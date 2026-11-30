import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SceneSpec } from "../shared/schema.js";
import { timeline } from "../shared/domain.js";
import { runProcess } from "./processes.js";
import { ffmpegPath } from "./media.js";
const quote = (path: string) =>
  `file '${path.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
export async function movieAudio(
  root: string,
  folder: string,
  scenes: SceneSpec[],
  signal: AbortSignal,
) {
  const files: string[] = [];
  for (const [i, e] of timeline(scenes).entries()) {
    const list = join(folder, `audio-${i}.txt`),
      out = join(folder, `scene-${i}.wav`);
    await writeFile(
      list,
      e.scene
        .audio!.clips.map((c) => quote(join(root, "assets", c.assetId)))
        .join("\n"),
    );
    await runProcess(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list,
        "-af",
        "apad",
        "-t",
        String(e.duration),
        "-ar",
        "48000",
        "-ac",
        "1",
        out,
      ],
      { signal },
    );
    files.push(out);
  }
  const all = join(folder, "audio-all.txt"),
    output = join(folder, "narration.wav");
  await writeFile(all, files.map(quote).join("\n"));
  await runProcess(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      all,
      "-c:a",
      "pcm_s16le",
      output,
    ],
    { signal },
  );
  return output;
}
