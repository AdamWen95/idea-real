export type CaptionPage = {
  text: string;
  startSample: number;
  endSample: number;
  precision: "measured-cue" | "estimated-within-cue";
};
export function captionPages(
  text: string,
  startSample: number,
  endSample: number,
): CaptionPage[] {
  // TTS may need the spoken reading; captions use the resolution notation.
  // Keep this display-only so cached speech and measured cue times stay intact.
  const displayText = text.replace(
    /(?<![0-9零〇一二三四五六七八九十百千万亿])一千零八十\s*[pP](?![A-Za-z0-9_])/gu,
    "1080p",
  );
  const chars = Array.from(displayText.trim().replace(/\s+/g, " "));
  if (!chars.length) return [];
  const result: CaptionPage[] = [];
  const pageSize = 56,
    lineSize = 28;
  for (let offset = 0; offset < chars.length; offset += pageSize) {
    const chunk = chars.slice(offset, offset + pageSize);
    const lines = [
      chunk.slice(0, lineSize).join(""),
      chunk.slice(lineSize).join(""),
    ].filter(Boolean);
    result.push({
      text: lines.join("\n"),
      startSample:
        startSample +
        Math.round(((endSample - startSample) * offset) / chars.length),
      endSample:
        startSample +
        Math.round(
          ((endSample - startSample) *
            Math.min(chars.length, offset + pageSize)) /
            chars.length,
        ),
      precision:
        chars.length > pageSize ? "estimated-within-cue" : "measured-cue",
    });
  }
  return result;
}
