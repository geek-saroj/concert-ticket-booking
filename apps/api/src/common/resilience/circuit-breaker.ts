export class CircuitOpenError extends Error {
  constructor() {
    super('Circuit breaker is open');
    this.name = 'CircuitOpenError';
  }
}

export interface CircuitBreakerOptions {
  /** Consecutive failures that open the circuit. */
  failureThreshold: number;
  /** How long the circuit stays open before one trial call is allowed. */
  resetAfterMs: number;
  now?: () => number;
}

/**
 * Stops calling a dependency that keeps failing, so requests fail fast instead of
 * each paying its timeout. After a cool-down, one trial call decides whether to
 * close the circuit again.
 */
export class CircuitBreaker {
  private readonly now: () => number;
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(private readonly options: CircuitBreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.admit()) {
      throw new CircuitOpenError();
    }
    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  private admit(): boolean {
    if (this.openedAt === null) {
      return true;
    }
    const coolingDown = this.now() - this.openedAt < this.options.resetAfterMs;
    if (coolingDown || this.trialInFlight) {
      return false;
    }
    this.trialInFlight = true;
    return true;
  }

  private onSuccess(): void {
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.trialInFlight = false;
  }

  private onFailure(): void {
    this.consecutiveFailures += 1;
    if (this.trialInFlight || this.consecutiveFailures >= this.options.failureThreshold) {
      this.openedAt = this.now();
    }
    this.trialInFlight = false;
  }
}
