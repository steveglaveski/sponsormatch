export class RateLimiter {
  private nextAt = 0;

  constructor(
    private readonly intervalMs: number,
    private readonly sleep: (ms: number) => Promise<void> = delay,
    private readonly now: () => number = Date.now,
  ) {}

  async wait(): Promise<void> {
    const current = this.now();
    const start = Math.max(current, this.nextAt);
    this.nextAt = start + this.intervalMs;
    const waitMs = start - current;
    if (waitMs > 0) await this.sleep(waitMs);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
