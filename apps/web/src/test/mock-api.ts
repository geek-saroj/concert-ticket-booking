import { vi } from 'vitest';

interface MockResponse {
  status?: number;
  body?: unknown;
}

export interface RecordedCall {
  route: string;
  headers: Headers;
  body: unknown;
}

type Handler = MockResponse | ((call: RecordedCall) => MockResponse | Error);

/**
 * Replaces `fetch` with canned API answers, keyed by "METHOD /path". Error
 * statuses are sent as problem documents, like the real API. A handler may
 * return an Error to simulate a request that never reaches the server.
 */
export function mockApi(routes: Record<string, Handler>): { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];

  const fetchMock = vi.fn<typeof fetch>((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const route = `${init?.method ?? 'GET'} ${url}`;
    const call: RecordedCall = {
      route,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);

    const handler = routes[route];
    if (!handler) {
      return Promise.reject(new Error(`No mock for ${route}`));
    }
    const result = typeof handler === 'function' ? handler(call) : handler;
    if (result instanceof Error) {
      return Promise.reject(result);
    }
    const status = result.status ?? 200;
    return Promise.resolve(
      new Response(JSON.stringify(result.body ?? {}), {
        status,
        headers: {
          'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json',
        },
      }),
    );
  });

  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

export function problem(status: number, code: string, extra: Record<string, unknown> = {}) {
  return {
    status,
    body: { type: 'about:blank', title: 'Error', status, code, detail: `${code} detail`, ...extra },
  };
}
