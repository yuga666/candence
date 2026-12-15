import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** null when the env vars are missing: the app then runs in Local Demo mode. */
export const supabase: SupabaseClient | null = url && anonKey ? createClient(url, anonKey) : null;
