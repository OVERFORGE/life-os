import { getDeviceTimezone } from './timezone';
import { getSecureToken, performFullSignOut } from './secureSession';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly endpoint: string;
  public readonly details?: unknown;
  public readonly isNetworkError: boolean;
  public readonly isTimeout: boolean;

  constructor(params: {
    message: string;
    status?: number;
    code?: string;
    endpoint: string;
    details?: unknown;
    isNetworkError?: boolean;
    isTimeout?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status ?? 0;
    this.code = params.code ?? (params.isTimeout ? 'TIMEOUT' : params.isNetworkError ? 'NETWORK_ERROR' : 'HTTP_ERROR');
    this.endpoint = params.endpoint;
    this.details = params.details;
    this.isNetworkError = Boolean(params.isNetworkError);
    this.isTimeout = Boolean(params.isTimeout);
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: BodyInit | Record<string, unknown> | unknown[] | null;
  timeoutMs?: number;
  retries?: number;
  skipAuth?: boolean;
  skipUnauthorizedRedirect?: boolean;
}

export interface ApiClientDeps {
  getBaseUrl: () => string;
  getToken: () => Promise<string | null>;
  getTimezone: () => string;
  fetchFn: typeof fetch;
  onUnauthorized: () => Promise<void>;
  isDev: () => boolean;
}

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 409, 422]);
const RETRYABLE_METHODS = new Set(['GET', 'HEAD']);
const SENSITIVE_LOG_KEY_RE = /authorization|token|secret|password|cookie|key|email/i;

export function redactSensitiveData(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}...` : value;
  if (Array.isArray(value)) return value.slice(0, 10).map(redactSensitiveData);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_LOG_KEY_RE.test(k) ? '[REDACTED]' : redactSensitiveData(v);
    }
    return out;
  }
  return value;
}

function isFormDataBody(body: unknown): body is FormData {
  return typeof FormData !== 'undefined' && body instanceof FormData;
}

function composeAbortSignal(
  externalSignal: AbortSignal | null | undefined,
  timeoutMs: number
): { signal: AbortSignal | undefined; cleanup: () => void; didTimeout: () => boolean } {
  if (typeof AbortController === 'undefined') {
    return { signal: externalSignal ?? undefined, cleanup: () => {}, didTimeout: () => false };
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

let defaultUnauthorizedHandler: (() => Promise<void>) | null = null;

export function registerUnauthorizedHandler(handler: (() => Promise<void>) | null): void {
  defaultUnauthorizedHandler = handler;
}

export function createApiClient(deps: ApiClientDeps) {
  let unauthorizedInFlight: Promise<void> | null = null;

  async function triggerSingleFlightUnauthorized(): Promise<void> {
    if (!unauthorizedInFlight) {
      unauthorizedInFlight = Promise.resolve()
        .then(() => deps.onUnauthorized())
        .catch(() => {})
        .finally(() => {
          unauthorizedInFlight = null;
        });
    }
    return unauthorizedInFlight;
  }

  function logDevFailure(endpoint: string, method: string, status: number, detail: unknown): void {
    if (!deps.isDev()) return;
    console.warn(`[apiClient] ${method} ${endpoint} failed (${status})`, redactSensitiveData(detail));
  }

  async function executeAttempt(endpoint: string, options: ApiRequestOptions, attempt: number): Promise<Response> {
    const method = (options.method || 'GET').toUpperCase();
    const isMultipart = isFormDataBody(options.body);
    const timeoutMs = options.timeoutMs ?? (isMultipart ? 45_000 : 20_000);

    const headers = new Headers(options.headers || {});
    let hadBearer = false;

    if (!options.skipAuth) {
      const token = await deps.getToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
        hadBearer = true;
      }
    }

    if (!headers.has('x-timezone')) {
      headers.set('x-timezone', deps.getTimezone());
    }

    let requestBody: BodyInit | undefined;
    if (options.body !== undefined && options.body !== null) {
      if (isMultipart) {
        // Native FormData requires browser/RN to synthesize the multipart boundary header.
        headers.delete('Content-Type');
        requestBody = options.body as BodyInit;
      } else if (typeof options.body === 'string' || (typeof Blob !== 'undefined' && options.body instanceof Blob)) {
        if (headers.get('Content-Type') === 'multipart/form-data') {
          headers.delete('Content-Type');
        } else if (!headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/json');
        }
        requestBody = options.body as BodyInit;
      } else {
        if (!headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/json');
        }
        requestBody = JSON.stringify(options.body);
      }
    } else if (headers.get('Content-Type') === 'multipart/form-data') {
      headers.delete('Content-Type');
    } else if (!headers.has('Content-Type') && method !== 'GET' && method !== 'HEAD') {
      headers.set('Content-Type', 'application/json');
    }

    const { signal, cleanup, didTimeout } = composeAbortSignal(options.signal, timeoutMs);
    const targetUrl = endpoint.startsWith('http://') || endpoint.startsWith('https://')
      ? endpoint
      : `${deps.getBaseUrl()}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

    let response: Response;
    try {
      response = await deps.fetchFn(targetUrl, {
        ...options,
        method,
        headers,
        body: requestBody,
        signal,
      });
    } catch (err) {
      cleanup();
      const timedOut = didTimeout();
      const abortedExternally = Boolean(options.signal?.aborted);
      if (abortedExternally) {
        throw new ApiError({
          message: 'Request aborted',
          endpoint,
          code: 'ABORTED',
          isNetworkError: false,
          isTimeout: false,
        });
      }

      const maxRetries = options.retries ?? (RETRYABLE_METHODS.has(method) ? 2 : 0);
      if (RETRYABLE_METHODS.has(method) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
        return executeAttempt(endpoint, options, attempt + 1);
      }

      const apiErr = new ApiError({
        message: timedOut ? `Request to ${endpoint} timed out` : err instanceof Error ? err.message : 'Network request failed',
        endpoint,
        isNetworkError: !timedOut,
        isTimeout: timedOut,
      });
      logDevFailure(endpoint, method, 0, { code: apiErr.code, message: apiErr.message });
      throw apiErr;
    }

    cleanup();

    if (response.status === 401 && hadBearer && !options.skipUnauthorizedRedirect) {
      await triggerSingleFlightUnauthorized();
    }

    const maxRetries = options.retries ?? (RETRYABLE_METHODS.has(method) ? 2 : 0);
    if (
      !response.ok &&
      !NON_RETRYABLE_STATUSES.has(response.status) &&
      response.status >= 500 &&
      RETRYABLE_METHODS.has(method) &&
      attempt < maxRetries
    ) {
      await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
      return executeAttempt(endpoint, options, attempt + 1);
    }

    return response;
  }

  async function raw(endpoint: string, options: ApiRequestOptions = {}): Promise<Response> {
    return executeAttempt(endpoint, options, 0);
  }

  async function request<T = unknown>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
    const response = await executeAttempt(endpoint, options, 0);
    const contentType = response.headers.get('content-type') || '';

    let parsed: unknown = null;
    if (response.status !== 204) {
      try {
        if (contentType.includes('application/json')) {
          parsed = await response.json();
        } else {
          const text = await response.text();
          if (text) {
            try {
              parsed = JSON.parse(text);
            } catch {
              parsed = text;
            }
          }
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      const errMsg =
        (typeof obj?.error === 'string' && obj.error) ||
        (typeof obj?.message === 'string' && obj.message) ||
        `HTTP ${response.status} (${endpoint})`;
      const code = typeof obj?.code === 'string' ? obj.code : undefined;

      logDevFailure(endpoint, (options.method || 'GET').toUpperCase(), response.status, obj ?? errMsg);
      throw new ApiError({
        message: errMsg,
        status: response.status,
        code,
        endpoint,
        details: obj,
      });
    }

    return parsed as T;
  }

  return {
    raw,
    request,
    get: <T = unknown>(endpoint: string, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      request<T>(endpoint, { ...options, method: 'GET' }),
    post: <T = unknown>(
      endpoint: string,
      body?: ApiRequestOptions['body'],
      options: Omit<ApiRequestOptions, 'method' | 'body'> = {}
    ) => request<T>(endpoint, { ...options, method: 'POST', body }),
    put: <T = unknown>(
      endpoint: string,
      body?: ApiRequestOptions['body'],
      options: Omit<ApiRequestOptions, 'method' | 'body'> = {}
    ) => request<T>(endpoint, { ...options, method: 'PUT', body }),
    patch: <T = unknown>(
      endpoint: string,
      body?: ApiRequestOptions['body'],
      options: Omit<ApiRequestOptions, 'method' | 'body'> = {}
    ) => request<T>(endpoint, { ...options, method: 'PATCH', body }),
    delete: <T = unknown>(endpoint: string, options: Omit<ApiRequestOptions, 'method'> = {}) =>
      request<T>(endpoint, { ...options, method: 'DELETE' }),
  };
}

function getRuntimeBaseUrl(): string {
  // Lazy require breaks any circular load with api.ts
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('./api') as { API_URL: string }).API_URL;
}

export const apiClient = createApiClient({
  getBaseUrl: getRuntimeBaseUrl,
  getToken: getSecureToken,
  getTimezone: getDeviceTimezone,
  fetchFn: (...args) => fetch(...args),
  onUnauthorized: async () => {
    if (defaultUnauthorizedHandler) {
      await defaultUnauthorizedHandler();
      return;
    }
    await performFullSignOut({ skipServerRevoke: true });
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { router } = require('expo-router');
      router.replace('/login');
    } catch {
      // Router unavailable in headless or test environments
    }
  },
  isDev: () => typeof __DEV__ !== 'undefined' && Boolean(__DEV__),
});
