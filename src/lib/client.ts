"use client";
import useSWR, { mutate as globalMutate } from "swr";

export async function api<T = Record<string, unknown>>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"),
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  if (res.status === 401 && !path.startsWith("auth/")) {
    if (typeof window !== "undefined" && window.location.pathname !== "/login") window.location.href = "/login";
    throw new Error("Sign in to continue.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useApi<T = any>(path: string | null, refreshMs = 0) {
  return useSWR<T>(path, (p: string) => api<T>(p), { refreshInterval: refreshMs, revalidateOnFocus: true, keepPreviousData: true });
}

export const refresh = (path: string) => globalMutate(path);
export const refreshAll = () => globalMutate(() => true);

export const money = (cents: number) => {
  const d = cents / 100;
  return d > 0 && d < 0.01 ? "under $0.01" : `$${d.toFixed(2)}`;
};
export const asset = (id: string) => `/api/assets/${id}`;

export const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`;
};
