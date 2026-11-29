import { researchCacheConfiguration } from "../src/lib/research-cache-config.ts";

export function checkResearchCache(env: Record<string, string | undefined> = process.env) {
  const status = researchCacheConfiguration(env);
  if (status !== "ready") {
    throw new Error(`RESEARCH_CACHE_SECRET is ${status}. Set a server-only random secret of at least 32 trimmed characters before building for production.`);
  }
}

if (import.meta.main) {
  try {
    checkResearchCache();
    console.log("Research cache configuration is ready. This check makes no network requests.");
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
