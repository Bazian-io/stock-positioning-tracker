import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | undefined;

function jwtRole(key: string): string | undefined {
  try {
    return JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8")).role;
  } catch {
    return undefined;
  }
}

// The web app reads Supabase with the publishable key only. Its database role can read reference
// data, completed filings and the research views, and cannot write. Queries run on the server, so
// the key is never sent to the browser.
export function readOnlySupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (see .env.example)");
  if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") {
    throw new Error("SUPABASE_PUBLISHABLE_KEY holds a secret key; the web app must use the publishable key");
  }
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export const PAGE_SIZE = 1000; // Supabase's default maximum rows per response.

// supabase-js reports failures in the result instead of throwing.
export async function load<T>(request: PromiseLike<{ data: T | null; error: { message: string } | null }>, what: string) {
  const { data, error } = await request;
  if (error) throw new Error(`Could not load ${what}: ${error.message}`);
  return data as T;
}

// Every page of a query whose results can exceed one response.
export async function loadAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const data = await load<T[]>(page(from, from + PAGE_SIZE - 1), what);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

// Bound both URL size and concurrency when matching a large portfolio's identifiers.
export async function loadInBatches<T>(values: string[], read: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(values)];
  const batches = Array.from({ length: Math.ceil(unique.length / 150) }, (_, index) => unique.slice(index * 150, (index + 1) * 150));
  const rows: T[] = [];
  for (let index = 0; index < batches.length; index += 4) {
    rows.push(...(await Promise.all(batches.slice(index, index + 4).map(read))).flat());
  }
  return rows;
}
