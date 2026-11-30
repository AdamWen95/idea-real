export class AppError extends Error {
  providerRequestId?: string;
  constructor(
    public statusCode: number,
    message: string,
    public code = "REQUEST_FAILED",
  ) {
    super(message);
  }
}
export class UncertainError extends AppError {
  constructor(
    message = "连接中断，服务端可能已执行。请核对服务记录后再重试。",
  ) {
    super(502, message, "PROVIDER_UNCERTAIN");
  }
}
export function assertActive(signal: AbortSignal) {
  if (signal.aborted) throw new AppError(409, "任务已取消", "CANCELLED");
}
