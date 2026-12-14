import type { Problem } from './types.ts';

const API_BASE_PATH = '/api/v1';
const REQUEST_TIMEOUT_MS = 10_000;
const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** The API answered with an error. `code` is stable and safe to branch on. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail);
    this.name = 'ApiError';
    this.status = problem.status;
    this.code = problem.code;
    this.problem = problem;
  }
}

/** The request never produced an answer: offline, timed out or aborted. */
export class NetworkError extends Error {
  constructor(options?: ErrorOptions) {
    super('The server could not be reached. Check your connection and try again.', options);
    this.name = 'NetworkError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** Mock identity, sent as X-User-Id. */
  userId?: string;
  /** Sent as Idempotency-Key, so a retried booking request is not applied twice. */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options);
  if (!response.ok) {
    throw new ApiError(await readProblem(response));
  }
  return (await response.json()) as T;
}

/** True for failures where sending the same request again may succeed. */
export function isRetryable(error: unknown): boolean {
  return (
    error instanceof NetworkError || (error instanceof ApiError && error.code === 'SERVICE_BUSY')
  );
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.userId) {
    headers.set('X-User-Id', options.userId);
  }
  if (options.idempotencyKey) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${API_BASE_PATH}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([deadline, options.signal]) : deadline,
    });
  } catch (error) {
    throw new NetworkError({ cause: error });
  }
}

async function readProblem(response: Response): Promise<Problem> {
  if (response.headers.get('Content-Type')?.startsWith(PROBLEM_CONTENT_TYPE)) {
    return (await response.json()) as Problem;
  }
  // A proxy or gateway answered instead of the API.
  return {
    type: 'about:blank',
    title: response.statusText,
    status: response.status,
    code: 'UNKNOWN',
    detail: 'The server returned an unexpected response. Please try again.',
  };
}
