import type { ProductionAttempt } from "./production.js";

// Failed and unknown requests keep their reservation, even after acknowledgement.
export function productionUsage(attempts: ProductionAttempt[]) {
  const speech = attempts.filter((a) => a.kind === "speech");
  return {
    calls: attempts.length,
    tokens: attempts.reduce(
      (n, a) => n + (a.outputTokens ?? a.reservedTokens),
      0,
    ),
    speechCalls: speech.length,
    characters: speech.reduce(
      (n, a) =>
        n +
        (a.status === "completed"
          ? (a.characters ?? a.reservedCharacters ?? 0)
          : (a.reservedCharacters ?? 0)),
      0,
    ),
    speechCost: speech.reduce(
      (n, a) =>
        n +
        (a.status === "completed"
          ? (a.cost ?? a.reservedCost ?? 0)
          : (a.reservedCost ?? 0)),
      0,
    ),
    unknownSpeechCost: speech.some(
      (a) =>
        (a.status === "completed"
          ? (a.cost ?? a.reservedCost)
          : a.reservedCost) == null,
    ),
  };
}
