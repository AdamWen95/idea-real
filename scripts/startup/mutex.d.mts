export function acquireMutex(
  name: string,
  helper: string,
): Promise<() => Promise<void>>;
