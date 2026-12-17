export const TIMEOUT_MS = 15_000;

export async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

export function apiError(body: unknown, status: number): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const e = b.error as Record<string, unknown> | string | undefined;
  const msg =
    (typeof e === 'object' && e ? (e.message as string) : undefined) ??
    (b.error_description as string) ?? (b.detail as string) ?? (b.message as string) ??
    (typeof e === 'string' ? e : undefined) ?? (typeof body === 'string' ? body.slice(0, 200) : undefined);
  return `${status}${msg ? `: ${msg}` : ''}`;
}

/** fetch + JSON with a timeout; throws a readable error on non-2xx. */
export async function getJson<T = Record<string, unknown>>(f: typeof fetch, url: string, init: RequestInit = {}): Promise<T> {
  const res = await f(url, { ...init, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
  const body = await readBody(res);
  if (!res.ok) throw new Error(`Request failed (${apiError(body, res.status)})`);
  return body as T;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
