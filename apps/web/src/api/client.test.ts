import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, isRetryable, NetworkError } from './client.ts';

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

function problem(status: number, code: string, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      title: 'Error',
      status,
      code,
      detail: `${code} detail`,
      ...extra,
    }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

describe('apiRequest', () => {
  it('returns the parsed body of a successful response', async () => {
    stubFetch(json({ events: [] }));

    await expect(apiRequest('/events')).resolves.toEqual({ events: [] });
  });

  it('calls the versioned API path', async () => {
    const fetchMock = stubFetch(json({}));

    await apiRequest('/events');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/events');
  });

  it('sends the user id, the idempotency key and a JSON body', async () => {
    const fetchMock = stubFetch(json({ id: 'b1' }, { status: 201 }));

    await apiRequest('/bookings', {
      method: 'POST',
      userId: 'user-1',
      idempotencyKey: 'key-1',
      body: { eventId: 'e1' },
    });

    const init = fetchMock.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(init?.method).toBe('POST');
    expect(headers.get('X-User-Id')).toBe('user-1');
    expect(headers.get('Idempotency-Key')).toBe('key-1');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(init?.body).toBe('{"eventId":"e1"}');
  });

  it('turns a problem document into an ApiError with its status, code, detail and details', async () => {
    const shortages = [{ tierId: 't1', tierName: 'VIP', requested: 2, available: 1 }];
    stubFetch(problem(409, 'INSUFFICIENT_INVENTORY', { details: { shortages } }));

    const error = await apiRequest('/bookings', { method: 'POST' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'INSUFFICIENT_INVENTORY',
      message: 'INSUFFICIENT_INVENTORY detail',
      problem: { details: { shortages } },
    });
  });

  it('reports an error response that is not a problem document as UNKNOWN', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }));

    const error = await apiRequest('/events').catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status: 502, code: 'UNKNOWN' });
  });

  it('turns a request that never reaches the server into a NetworkError', async () => {
    stubFetch(new TypeError('Failed to fetch'));

    await expect(apiRequest('/events')).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('isRetryable', () => {
  const apiError = (status: number, code: string) =>
    new ApiError({ type: 'about:blank', title: 'Error', status, code, detail: code });

  it('retries a network failure and a busy server', () => {
    expect(isRetryable(new NetworkError())).toBe(true);
    expect(isRetryable(apiError(503, 'SERVICE_BUSY'))).toBe(true);
  });

  it('does not retry an answer the server has decided', () => {
    expect(isRetryable(apiError(409, 'INSUFFICIENT_INVENTORY'))).toBe(false);
    expect(isRetryable(apiError(503, 'PAYMENT_UNAVAILABLE'))).toBe(false);
    expect(isRetryable(apiError(400, 'VALIDATION_FAILED'))).toBe(false);
  });
});
