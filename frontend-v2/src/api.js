/** Shared fetch wrapper for Gremlin FastAPI backend endpoints. */

export async function apiRequest(path, options = {}) {
  const res = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      data?.error?.message || data?.detail || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.requestId = res.headers.get("X-Request-ID") || data?.error?.request_id;
    throw err;
  }
  return {
    data,
    requestId: res.headers.get("X-Request-ID"),
    processTimeMs: res.headers.get("X-Process-Time-Ms"),
  };
}
