import { z } from "zod";
export const CueId = z.string().regex(/^cue-[a-f0-9-]{24,36}$/);
export const NarrationCue = z
  .object({ id: CueId, text: z.string().trim().min(1).max(1000) })
  .strict();
export const CueEdit = NarrationCue.partial({ id: true });
export type NarrationCueValue = z.infer<typeof NarrationCue>;
export type NarrationTrack = {
  projectId: string;
  sceneId: string;
  version: number;
  mode: "legacy" | "semantic";
  narration: string;
  cues: NarrationCueValue[];
  requiresUpgrade?: boolean;
};
export function semanticSentences(text: string): string[] {
  const chars = Array.from(text.replace(/\r\n?/g, "\n"));
  const parts: string[] = [];
  let current = "",
    ending = false;
  const flush = () => {
    const value = current.trim();
    if (value) parts.push(value);
    current = "";
    ending = false;
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "\n") {
      flush();
      continue;
    }
    if (ending && !/[”’」』"'。！？!?；;]/u.test(ch)) flush();
    current += ch;
    if (
      /[。！？!?；;]/u.test(ch) ||
      (ch === "." && (!chars[i + 1] || /\s/u.test(chars[i + 1])))
    )
      ending = true;
  }
  flush();
  return parts;
}
export function reconcileCueIds(
  old: NarrationCueValue[],
  texts: string[],
): NarrationCueValue[] {
  if (old.length > 160 || texts.length > 160)
    throw Error("旁白语句数量超过限制。");
  const n = old.length,
    m = texts.length,
    dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] =
        old[i].text === texts[j]
          ? 1 + dp[i + 1][j + 1]
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const matches: [number, number][] = [[-1, -1]];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (old[i].text === texts[j]) {
      matches.push([i++, j++]);
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  matches.push([n, m]);
  const ids = new Map<number, string>();
  for (let k = 1; k < matches.length; k++) {
    const [a, b] = matches[k],
      [pa, pb] = matches[k - 1];
    if (a < n) ids.set(b, old[a].id);
    if (a - pa === 2 && b - pb === 2) ids.set(pb + 1, old[pa + 1].id);
  }
  return texts.map((text, index) =>
    NarrationCue.parse({
      id: ids.get(index) ?? "cue-" + crypto.randomUUID(),
      text,
    }),
  );
}
