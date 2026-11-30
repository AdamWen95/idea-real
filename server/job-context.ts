import type { Store } from "./store.js";
import type { Job } from "../shared/schema.js";
export type JobContext = {
  store: Store;
  job: Job;
  signal: AbortSignal;
  progress: (value: number, message: string) => void;
};
