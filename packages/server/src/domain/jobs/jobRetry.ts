const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

/** Thrown by a handler when running the job again cannot help. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

/** Thrown by a handler that got somewhere and has more to do than one attempt has time for. */
export class ContinueJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContinueJobError';
  }
}

/** Thrown when a handler observes a cancellation before committing its work. */
export class CancelledJobError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledJobError';
  }
}

/** The wait after the given (1-based) attempt failed. */
export const retryDelayMs = (attempt: number) =>
  RETRY_DELAYS_MS[Math.min(Math.max(attempt, 1), RETRY_DELAYS_MS.length) - 1]!;
