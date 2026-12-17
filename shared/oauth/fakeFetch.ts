// Test helper: a fetch that answers from a route table and records calls.
export interface Call { method: string; url: string; headers: Record<string, string>; body: string | null; redirect?: RequestRedirect }
type Reply = { status?: number; json?: unknown; headers?: Record<string, string>; text?: string };
type Route = [method: string, urlPrefix: string, reply: Reply | ((c: Call) => Reply)];

export function fakeFetch(routes: Route[]) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const call: Call = { method, url, headers, body: typeof init.body === 'string' ? init.body : init.body ? '[binary]' : null, redirect: init.redirect };
    calls.push(call);
    const route = routes.find(([m, p]) => m === method && url.startsWith(p));
    if (!route) return new Response(JSON.stringify({ error: `no route for ${method} ${url}` }), { status: 404 });
    const r = typeof route[2] === 'function' ? route[2](call) : route[2];
    return new Response(r.text ?? (r.json === undefined ? '' : JSON.stringify(r.json)), { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { impl, calls };
}
