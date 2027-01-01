import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://rhtdnscduxkvgqmshkje.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    flowType: 'pkce',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    storageKey: 'zunivo.auth.session',
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

export interface EdgeCallResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

export async function callEdgeFunction<T = Record<string, unknown>>(
  name: string,
  payload: Record<string, unknown>,
  requireAuth = true,
): Promise<EdgeCallResult<T>> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (requireAuth && !token) {
    return { ok: false, status: 401, data: null, error: 'Authentication session required.' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_PUBLISHABLE_KEY,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => null)) as T | null;
    if (!res.ok) {
      const errObj = json as Record<string, unknown> | null;
      return {
        ok: false,
        status: res.status,
        data: json,
        error: String(errObj?.message || errObj?.error || `HTTP ${res.status}`),
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
