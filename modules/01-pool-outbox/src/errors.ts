/** Thrown by every unfinished learner step; tests and scripts show it as a friendly hint. */
export class TodoError extends Error {
  constructor(
    readonly step: string,
    what: string,
  ) {
    super(`${step} ещё не реализован (${what}). Открой TASKS.md → ${step}.`);
    this.name = 'TodoError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ProviderTimeoutError extends Error {
  constructor(
    readonly url: string,
    readonly timeoutMs: number,
  ) {
    super(`Provider did not answer within ${timeoutMs}ms: ${url}`);
    this.name = 'ProviderTimeoutError';
  }
}

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`Provider replied ${status}: ${body.slice(0, 200)}`);
    this.name = 'ProviderError';
  }
}

export class IdempotencyConflictError extends Error {
  constructor(readonly key: string) {
    super(`Idempotency-Key "${key}" was already used with a different request body`);
    this.name = 'IdempotencyConflictError';
  }
}
