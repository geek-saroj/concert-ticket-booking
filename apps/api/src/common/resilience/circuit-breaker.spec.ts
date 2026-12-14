import { describe, expect, it } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from './circuit-breaker.js';

const FAILURE_THRESHOLD = 5;
const RESET_AFTER_MS = 10_000;

function setup() {
  const clock = { now: 0 };
  const breaker = new CircuitBreaker({
    failureThreshold: FAILURE_THRESHOLD,
    resetAfterMs: RESET_AFTER_MS,
    now: () => clock.now,
  });
  let calls = 0;
  const failing = () => {
    calls += 1;
    return Promise.reject(new Error('dependency down'));
  };
  const succeeding = () => {
    calls += 1;
    return Promise.resolve('ok');
  };
  const failTimes = async (times: number) => {
    for (let attempt = 0; attempt < times; attempt += 1) {
      await breaker.execute(failing).catch(() => undefined);
    }
  };
  return { breaker, clock, failing, succeeding, failTimes, callCount: () => calls };
}

describe('CircuitBreaker', () => {
  it('returns the result of the operation while closed', async () => {
    const { breaker, succeeding } = setup();

    await expect(breaker.execute(succeeding)).resolves.toBe('ok');
  });

  it('passes the original error through while closed', async () => {
    const { breaker, failing } = setup();

    await expect(breaker.execute(failing)).rejects.toThrow('dependency down');
  });

  it('opens after 5 consecutive failures and then rejects without calling the dependency', async () => {
    const { breaker, failTimes, succeeding, callCount } = setup();
    await failTimes(FAILURE_THRESHOLD);

    await expect(breaker.execute(succeeding)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(callCount()).toBe(FAILURE_THRESHOLD);
  });

  it('stays closed when a success interrupts the run of failures', async () => {
    const { breaker, failTimes, succeeding } = setup();
    await failTimes(FAILURE_THRESHOLD - 1);
    await breaker.execute(succeeding);
    await failTimes(FAILURE_THRESHOLD - 1);

    await expect(breaker.execute(succeeding)).resolves.toBe('ok');
  });

  it('stays open until the reset interval has passed', async () => {
    const { breaker, clock, failTimes, succeeding } = setup();
    await failTimes(FAILURE_THRESHOLD);

    clock.now = RESET_AFTER_MS - 1;

    await expect(breaker.execute(succeeding)).rejects.toBeInstanceOf(CircuitOpenError);
  });

  it('lets one trial call through after the reset interval and closes when it succeeds', async () => {
    const { breaker, clock, failTimes, succeeding } = setup();
    await failTimes(FAILURE_THRESHOLD);

    clock.now = RESET_AFTER_MS;

    await expect(breaker.execute(succeeding)).resolves.toBe('ok');
    await expect(breaker.execute(succeeding)).resolves.toBe('ok');
  });

  it('opens for another full interval when the trial call fails', async () => {
    const { breaker, clock, failTimes, failing, succeeding } = setup();
    await failTimes(FAILURE_THRESHOLD);
    clock.now = RESET_AFTER_MS;
    await breaker.execute(failing).catch(() => undefined);

    clock.now = 2 * RESET_AFTER_MS - 1;
    await expect(breaker.execute(succeeding)).rejects.toBeInstanceOf(CircuitOpenError);

    clock.now = 2 * RESET_AFTER_MS;
    await expect(breaker.execute(succeeding)).resolves.toBe('ok');
  });

  it('admits only one trial call at a time', async () => {
    const { breaker, clock, failTimes, succeeding } = setup();
    await failTimes(FAILURE_THRESHOLD);
    clock.now = RESET_AFTER_MS;
    let finishTrial: (value: string) => void = () => undefined;
    const slowTrial = breaker.execute(
      () => new Promise<string>((resolve) => (finishTrial = resolve)),
    );

    await expect(breaker.execute(succeeding)).rejects.toBeInstanceOf(CircuitOpenError);

    finishTrial('recovered');
    await expect(slowTrial).resolves.toBe('recovered');
  });
});
