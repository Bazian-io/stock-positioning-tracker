// Shared by the server cache and the offline release check. Never return a secret in diagnostics.
export function researchCacheConfiguration(env: Record<string, string | undefined> = process.env) {
  const secret = env.RESEARCH_CACHE_SECRET?.trim();
  return !secret ? "missing" : secret.length < 32 ? "invalid" : "ready";
}
