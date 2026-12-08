// fetch wrapper for the Supabase client.
//
// Requests reuse keep-alive connections (a new TCP+TLS handshake per request
// cost 150-600 ms on mobile). The original reason for forcing a fresh
// connection every time was half-open sockets after a network switch (wifi to
// 4G): the pooled socket hangs while a new connection works. So the fresh
// connection path is kept, but only after something actually went wrong:
//  - a GET/HEAD that gets no response within `stallMs` is aborted and retried once
//    on a fresh connection;
//  - any network failure (or stall) makes every request in the next
//    `freshWindowMs` use a fresh connection, so POST/PATCH sent right after a
//    network switch do not land on a dead pooled socket.

export type ResilientFetchOptions = {
  stallMs?: number;
  freshWindowMs?: number;
  now?: () => number;
  onSuccess?: () => void;
  /** Always send Connection: close (the pre-OTA behavior). */
  alwaysFresh?: boolean;
};

type FetchLike = (input: any, init?: any) => Promise<any>;

function withFreshConnection(init: any): any {
  const headers = new Headers(init?.headers);
  headers.set('Cache-Control', 'no-cache');
  headers.set('Connection', 'close');
  return { ...init, headers };
}

function requestMethod(input: any, init: any): string {
  const method = init?.method ?? (typeof input === 'object' && input && 'method' in input ? input.method : undefined);
  return String(method ?? 'GET').toUpperCase();
}

export function createResilientFetch(baseFetch: FetchLike, options: ResilientFetchOptions = {}): FetchLike {
  const stallMs = options.stallMs ?? 12_000;
  const freshWindowMs = options.freshWindowMs ?? 60_000;
  const now = options.now ?? Date.now;
  let freshUntil = 0;

  const markUnhealthy = () => { freshUntil = now() + freshWindowMs; };

  // One attempt. For safe methods, gives up after `stallMs` without a response.
  async function attempt(input: any, init: any, guarded: boolean): Promise<any> {
    if (!guarded) return baseFetch(input, init);
    const controller = new AbortController();
    const callerSignal: AbortSignal | undefined = init?.signal ?? undefined;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    let stalled = false;
    const timer = setTimeout(() => { stalled = true; controller.abort(); }, stallMs);
    try {
      return await baseFetch(input, { ...init, signal: controller.signal });
    } catch (error) {
      if (stalled) {
        const stallError: any = new Error('Request stalled');
        stallError.stalled = true;
        throw stallError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  return async function resilientFetch(input: any, init?: any): Promise<any> {
    const safe = ['GET', 'HEAD'].includes(requestMethod(input, init));
    const useFresh = options.alwaysFresh === true || now() < freshUntil;
    const first = useFresh ? withFreshConnection(init) : init;
    try {
      const response = await attempt(input, first, safe);
      options.onSuccess?.();
      return response;
    } catch (error: any) {
      // A request the caller cancelled is not a network problem.
      if (init?.signal?.aborted) throw error;
      markUnhealthy();
      if (!safe || useFresh) throw error;
      const retried = await attempt(input, withFreshConnection(init), true);
      options.onSuccess?.();
      return retried;
    }
  };
}
