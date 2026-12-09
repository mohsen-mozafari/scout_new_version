export class HttpError extends Error {
  constructor(
    public status: number,
    public reason = '',
  ) {
    super(`HTTP ${status}`);
  }
}
export class TimeoutError extends Error {}
export async function request<T>(
  url: string,
  read: (response: Response) => Promise<T>,
  init: RequestInit = {},
  timeout = 14000,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const upstream = init.signal;
  if (upstream?.aborted) abort();
  upstream?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeout);
  try {
    return await read(await fetch(url, { ...init, signal: controller.signal }));
  } catch (error) {
    if (timedOut) throw new TimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', abort);
  }
}
const MAX_FEED_BYTES = 5_000_000;

async function readLimitedText(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length')) > MAX_FEED_BYTES) {
    throw new Error('Feed is too large');
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (text.length > MAX_FEED_BYTES) throw new Error('Feed is too large');
    return text;
  }
  const decoder = new TextDecoder();
  let total = 0;
  let result = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FEED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Feed is too large');
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export async function feedText(url: string, signal?: AbortSignal) {
  const headers: Record<string, string> = {
    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  };
  if (typeof document === 'undefined') {
    headers['User-Agent'] = 'MOHSEN-SCOUT/1.0 (Android RSS Reader)';
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(
        url,
        async (res) => {
          if (!res.ok) throw new HttpError(res.status);
          return readLimitedText(res);
        },
        { signal, headers },
      );
    } catch (error) {
      const retry =
        error instanceof TimeoutError ||
        error instanceof TypeError ||
        (error instanceof HttpError && error.status >= 500);
      if (signal?.aborted || !retry || attempt > 0) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
}
export function feedProblem(error: unknown) {
  if (error instanceof TimeoutError) return 'Timed out';
  if (error instanceof HttpError)
    return (
      (
        { 403: 'Access refused', 404: 'Feed not found', 429: 'Rate limited' } as Record<
          number,
          string
        >
      )[error.status] ?? `HTTP ${error.status}`
    );
  return error instanceof TypeError ? 'Could not reach publisher' : 'Invalid or unsupported feed';
}
