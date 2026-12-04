/** An API error with the server's message and, for validation errors, the list of problems. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  const body = (await res.json().catch(() => null)) as { message?: unknown; problems?: unknown } | null;
  if (!res.ok) {
    const message =
      typeof body?.message === 'string'
        ? body.message
        : Array.isArray(body?.message)
          ? body.message.join('; ')
          : res.statusText || `HTTP ${res.status}`;
    throw new ApiError(res.status, message, Array.isArray(body?.problems) ? (body.problems as string[]) : []);
  }
  return body as T;
}
