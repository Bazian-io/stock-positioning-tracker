# Supabase egress investigation

Date: 25 November 2026. Repository reviewed at `cb1a2b4`, with historical comparison against `d7525f7` and `08ffcc5`.

## Main finding

The strongest explanation is **repeated downloads of mostly unchanged research data**, amplified by expensive public pages and potentially automated traffic. The architecture before 11 November could consume several megabytes of Supabase responses for one large-investor comparison, even though the reader saw only 25 result rows.

The timing matters: the screenshots show most transfer on **6–10 November**, while persistent research caching was committed on **11 November** and crawler controls plus disabled link prefetching on **12 November**. Those later improvements cannot be assumed to have protected the earlier traffic.

This is an **egress/cost investigation, not evidence of a security breach**. The reviewed web code keeps its publishable database key on the server and rejects a service-role key. I found no evidence in those code paths of credentials being sent to the browser. This was not a forensic credential audit, and historical request logs were unavailable.

## Evidence and limits

The supplied Supabase screenshots show:

| Observation | Meaning |
| --- | --- |
| 22.839 GB egress against a 5 GB allowance | Approximately 4.6 times the allowance; the restriction explicitly names egress. |
| Most usage on 6–10 November; peak near 6.7 GB on 9 November | Concentrated historical activity, not today's failed searches. |
| Billing cycle 3 November–3 December 2026 | The displayed transfer is for that period. |
| 12.276 GB log ingestion against 1 GB | Another high usage metric; it does not identify the requests responsible for egress. Do not add these two metrics together. |
| Project paused and organization restricted | Explains why the app currently cannot retrieve data. |
| Usage filter set to “All projects” | The total is organization-wide; attribution entirely to this project requires confirming there were no other contributors. |

Repository evidence includes current and historical source, migration definitions, existing offline performance measurements, and incident notes. **Commit dates do not establish deployment dates.** Production environment variables, applied migrations, firewall settings, request counts, and actual cache hit rates were not verified.

No production queries, collectors, backups, migrations, or load tests were run for this report. Existing benchmark numbers below were read from repository artifacts, not remeasured. No application code, public version notes, or database data were changed.

Supabase counts outgoing traffic from multiple services, including database responses. A query made by Vercel still sends data out of Supabase. Supabase's “cached egress” describes its CDN cache, so **zero cached egress does not prove the Next.js application cache was disabled**. See [Supabase's egress documentation](https://supabase.com/docs/guides/platform/manage-your-usage/egress).

## Historical sequence

| Commit | Date | Relevant behavior |
| --- | --- | --- |
| `d7525f7` | 31 October | Research features present; major loaders have no persistent application cache. Stock identity uses React `cache()` for reuse within a render request. Comparisons read complete inputs repeatedly. |
| `08ffcc5` | 11 November | Adds `cacheResearch`, cached computed comparisons/highlights/ownership, compact comparison RPC, and batched directory summaries. |
| `cb1a2b4` | 12 November | Adds `robots.txt`, sitemap, canonical links, shared `prefetch={false}` links, and persistent caching for individual stock/investor lookups. |

The November 6–10 spike fits the earlier design if that revision was deployed. The graph's later decline is not proof that the fixes worked: restrictions, a pause, or reduced activity could also explain it.

## Findings, in priority order

### 1. Large comparisons were recalculated and downloaded on every request

**Confidence: confirmed in historical code; strongest architectural contributor. Partly addressed now.**

At `d7525f7`, `getPortfolioChanges` loads every long-share position for one investor across two quarters. `getInvestorComparison` loads both investors' positions for the selected quarter. Both then resolve identifiers and security metadata, classify the full result in TypeScript, and only afterwards apply display filters and pagination.

Sources: historical `src/lib/portfolio-changes-data.ts` and `src/lib/stock-data.ts`; current [comparison loaders](../src/lib/portfolio-changes-data.ts), [changes component](../src/components/dashboard/portfolio-changes.tsx), [comparison component](../src/components/dashboard/investor-comparison.tsx), and [25-row pagination helper](../src/lib/pagination.ts).

The dashboard includes the changes component in its normal render. A reader does not have to explicitly start a comparison. Its `Suspense` boundary lets other content appear sooner; it does not make the calculation wait for a click.

Before persistent caching, navigating to another change filter or result page could repeat the complete download. Historical identifier queries also repeated security metadata alongside each identifier. The current nested metadata response and tuple-based RPC reduce those bytes.

**Design mistake:** treating pagination of the final display as a bound on database transfer. A 25-row table can depend on thousands of downloaded rows.

**Recommendation:** retain the current complete-result cache and compact RPC. Validate that both are deployed and active. If measured cold transfers remain too high, consider computing and storing compact derived comparison results after imports, with an explicit correction/invalidation process. Do not simply limit raw inputs to 25 rows: that would corrupt exits, overlap, counts, and weights.

### 2. Public traffic could repeatedly trigger expensive research work

**Confidence: confirmed exposure in source; bots as the cause of the spike remain unproven. Partly addressed now.**

The pages expose combinations of quarter, investor, holdings page, change page, filter, sort, search, and return context. Before 12 November, there was no repository `robots.txt` or shared link wrapper disabling prefetch. Each distinct request could execute the expensive loaders again.

[The cache notes](research-cache.md#crawlers-and-link-prefetching) record approximately **37,000 Supabase requests in an hour on 12 November**, and a reduction in browser-triggered database requests after changes. This is a historical statement in project documentation, not raw logs independently verified in this audit, and it is later than the main spike.

The notes attribute additional requests to prefetching. Treat that explanation cautiously: Next.js prefetch behavior depends on route type, boundaries, configuration, and version. Default links do not prove that every dynamic destination downloaded its full data. The installed Next.js guide and [official Link documentation](https://nextjs.org/docs/app/api-reference/components/link#prefetch) describe that distinction. The documented browser measurements are stronger project-specific evidence than a blanket claim about defaults.

Current safeguards are [the shared Link](../src/components/link.tsx), [robots rules](../src/app/robots.ts), canonical metadata, and [the sitemap](../src/app/sitemap.ts). These are useful. However, robots rules and canonical addresses are crawler instructions, not access controls. The sitemap intentionally exposes thousands of clean stock URLs, whose first uncached visits still cost database reads.

**Recommendation:** retain those safeguards and verify the actual Vercel firewall configuration. The repository says bot protection was configured, but cannot establish its current state. Add measured request limits for expensive routes where supported; keep the controls ahead of database work. Do not rely on an in-memory counter in one server process as a global limit.

### 3. Caching can silently be disabled by configuration

**Confidence: confirmed current code path; production occurrence unknown. High priority.**

In [research-cache.ts](../src/lib/research-cache.ts), `researchCacheSecret()` requires a trimmed secret of at least 32 characters. `cacheResearch()` immediately calls the uncached loader if that requirement is not met.

The policy has a legitimate purpose: caching should not be enabled without secure invalidation. Its operational weakness is that missing or invalid configuration restores expensive uncached behavior without a clear diagnostic. Having the variable in local configuration does not establish its presence or validity in the deployed production environment.

**Recommendation:** verify cache readiness in the exact production deployment, without printing the secret. Add a deployment check or sanitized readiness signal that reports enabled/disabled status. Keep invalidation protected; do not solve this by removing its authentication. Check cache eligibility too: oversized results are deliberately returned uncached, and failed/partial results are not retained as successful entries.

### 4. Search downloads every match before selecting one page

**Confidence: confirmed current behavior. Still open.**

[getStockPage](../src/lib/stock-data.ts) uses three paginated `loadAll` searches for ticker, issuer name, and listing name, plus an exact CUSIP lookup. It merges and sorts all matches in the application, then slices the requested page. Overlapping name searches can download the same securities more than once.

Consequently, searching for a common letter can load many matches to show only 20 rows. Moving to the next page repeats those reads. Non-empty stock search is uncached. Investor search uses the shared investor summaries, which include every reported quarter before name matching; that part is reused only when its cache is active.

Sources: [stock loader](../src/lib/stock-data.ts), [search page](../src/app/search/page.tsx), and [investor summaries](../src/lib/portfolio-data.ts).

**Recommendation:** perform the union, deduplication, ordering, count, and page selection in one bounded database search function, preserving existing matching rules. Alternatively, measure a compact cached search directory before introducing a new RPC. Avoid an unlimited persistent cache entry for every arbitrary search string. One-character tickers are legitimate, so rejecting every short query would be an inappropriate shortcut.

### 5. Several dashboard reads still run on every visit

**Confidence: confirmed current behavior and documented prior measurements. Still open.**

The current [investor page](../src/app/investors/[slug]/page.tsx) still calls uncached `getQuarterSummaries`, `getPositions`, `getQuarterFilings`, and `getStockLinks`. Changing only return context or a changes filter can repeat that work. [Existing measurements](research-cache.md#crawlers-and-link-prefetching) report eight database requests for a repeated dashboard view after the November improvements.

The holdings loader itself uses database pagination correctly; it does **not** download an entire portfolio merely to display the holdings table. Its exact counts and extra top-position query may cost database CPU, but a costly SQL scan is not automatically a large egress response.

**Recommendation:** cache stable quarter summaries, filing lists, and identifier mappings first, keyed by financial inputs rather than full navigation URLs. Measure whether common holdings pages also justify a bounded cache. Preserve exact financial counts and denominators; do not trade correctness for a smaller query count.

### 6. Stock pages repeat common reference downloads on each cold fill

**Confidence: confirmed current behavior. Still open on misses.**

[getStockOwnership](../src/lib/stock-data.ts) downloads the investor list and all quarterly portfolio summaries for each stock's cache fill. These reference rows are largely the same across stocks but sit inside separate stock-specific cached results. It also reads the selected stock's holdings across its available history to support the chart.

This is **not** a full download of every holding in the database: the position query is constrained by the stock's CUSIPs. The waste is repeated common reference data and repeatedly loading full stock history when the cache misses.

**Recommendation:** extract a shared, cached ownership-reference loader, including the confidential-omission fields this calculation needs. Reuse it across stocks. Consider a separate history loader only if measurements show a worthwhile saving; the current chart genuinely needs historical data.

### 7. Every cache key changes daily, including stable historical results

**Confidence: confirmed current design tradeoff. Medium priority.**

[cacheResearch](../src/lib/research-cache.ts) includes the UTC date in every key as well as a 24-hour revalidation interval. This prevents stale current-ticker selection, but also forces new keys for historical comparisons and summaries. A broad daily crawl can repeatedly incur cold reads even when filings have not changed. The rollover is demand-driven; it does not itself run background downloads.

Cache entries also share one invalidation tag. A legitimate invalidation makes many datasets cold. Per-call batching limits parallelism inside one request; it does not limit all requests across Vercel instances. The application has no explicit distributed mechanism to combine concurrent cold fills. Actual duplicate work depends on platform behavior and requires measurement.

**Recommendation:** separate date-sensitive identity selection from stable historical financial inputs where practical. Evaluate longer reuse for unchanged data with secure import/correction invalidation and a fallback expiry. Preserve validity-window and correction semantics. Invalidate once per completed import batch, not per row. Do not eagerly warm every stock and comparison: warming itself consumes egress.

### 8. Local maintenance can consume egress without appearing in Vercel logs

**Confidence: confirmed script behavior; run frequency during the spike unknown. Alternative contributor.**

| Command/path | What it reads |
| --- | --- |
| [check:data](../collectors/checks/check-data.mts) | All reported investor-quarter positions and reference data. The limit of 20 applies to printed findings, not downloaded records. |
| [13F storage verification](../collectors/sec13f/store.mts) | Every stored row for each processed filing, including an already-completed filing on a rerun. |
| [backup:db](../supabase/backup.mts) | Every row of all research tables as JSON through the Supabase CLI. Restore verification runs locally; it does not download the entire database a second time. |
| [add:security](../collectors/securities/add-security.mts) | Depending on mode, an investor's historical positions or broad identifier/reference data. |

Read-only does not mean zero transfer. Downloading SEC filings from SEC is not Supabase egress, but reading stored rows back from Supabase is outgoing traffic. Database disk size is not a reliable estimate of serialized JSON transfer size.

No repository cron or scheduled collector was found. There is no evidence here establishing how often these commands ran on November 6–10, so they cannot be assigned a percentage of the bill.

**Recommendation:** retain full import validation and verified backups. Record bytes and run frequency; use existing verified local snapshots for development and repeat analysis. Batch related changes and required checks sensibly. Do not delete history, skip verification, or repeatedly download production data merely to measure its size.

### 9. Missing transfer accounting makes incidents hard to attribute

**Confidence: confirmed in reviewed data access paths. Still open.**

The shared Supabase client and loaders do not record response-byte totals, cache hit/miss/bypass reasons, or operation-level transfer budgets. Several components catch errors and show a friendly message without retaining a sanitized cause. This is why the original search failure looked generic.

The 12.276 GB log-ingestion metric cannot be explained from application `console.log` calls: the web paths reviewed contain little explicit logging. High service request volume is a plausible contributor, but the screenshot does not prove it or identify the log source.

**Recommendation:** retain small daily aggregates by operation, independent of short-lived hosting logs: request count, approximate response bytes, cache outcomes, failures, and deployment revision. Avoid full response bodies, credentials, and raw user search strings. Measure bytes with care: decoded JSON length is a useful comparison metric, not necessarily identical to provider-billed transfer. Keep the telemetry bounded so monitoring does not become another expensive stream.

## Could these patterns account for 22.839 GB?

Yes, they are sufficient in scale. Existing [comparison benchmarks](comparison-performance.json) and [cache measurements](research-cache.md#initial-measurements-before-selection) used an isolated local October backup. These are **uncompressed JSON response sizes, not measured Supabase billing**. The following is illustrative arithmetic, not reconstructed traffic:

| Earlier operation | Response JSON per execution | Executions totaling about 22.839 GB |
| --- | ---: | ---: |
| State Street quarter-to-quarter changes | 4.933 MB | 4,630 |
| D. E. Shaw / Two Sigma comparison | 4.584 MB | 4,982 |
| Homepage highlights | 0.804 MB | 28,404 |
| AAPL ownership | 0.099 MB | 230,875 |

Decimal MB/GB are used. Each row is a separate hypothetical scenario, not numbers to add together. A comparison execution is not necessarily a unique human visit. Page requests can include additional loaders, while transport encoding and provider accounting can differ from these JSON sizes.

About five thousand large comparisons over five days is roughly one every 1.4 minutes. This makes the reported volume plausible without a huge audience. It does not identify whether humans, crawlers, browser navigation, or development activity caused it.

The current comparison benchmark reduces the State Street cold response from 4.933 MB to 2.620 MB; a warm eligible cache hit reads zero Supabase bytes for that loader. That distinction matters: **fewer queries and smaller cold payloads help, but reuse delivers the largest ongoing reduction**. Gzipping a result after it arrives at Vercel makes it fit the application cache; it does not undo the Supabase download that already happened.

## What is already sound

- The web app uses a server-only publishable client, with no collector secret-key path. See [supabase.ts](../src/lib/supabase.ts).
- Database grants and row-level policies protect writes and hide incomplete filings. Public read permission is intentional; it is not a request-rate or bandwidth limit. See [initial schema](../supabase/migrations/20261028000000_initial_research_schema.sql).
- Stock ownership queries filter by CUSIP; ordinary holdings tables paginate in the database.
- The current code already has substantial caching, compact RPCs, shared non-prefetching links, and crawler guidance. Extend them rather than adding a competing system.
- No automatic client polling or production whole-database export endpoint was found in the reviewed app routes. Maintenance scripts are separate from web rendering.
- A database index or faster query can reduce CPU and latency without reducing returned bytes. More indexes alone would not fix this incident.

## Recommended order of work

1. **Verify the deployed state.** Confirm the production commit, valid cache configuration, required RPC migrations, and actual firewall controls. Documentation labels the comparison/directory migrations as unapplied at the time it was written; that is a verification item, not proof they remain unapplied today. Applying migrations requires separate approval.
2. **Establish a bounded baseline after service resumes.** Measure one cold and one warm representative homepage, stock page, large-investor dashboard, comparison, and search. Do not crawl the entire site. Test the production build against synthetic/local data first; avoid drawing prefetch conclusions from the development server.
3. **Close remaining read gaps.** Share stock reference data, cache stable dashboard metadata, and make stock search return a bounded page. Extend existing loaders and preserve the financial rules.
4. **Control public request amplification.** Keep the link/robots fixes and enforce supported limits for costly routes before they reach the database. Track automated and human requests separately where possible; no historical bot attribution is assumed.
5. **Add daily accounting and an operating budget.** The displayed 5 GB allowance averages about 167 MB/day over 30 days, shared with other eligible organization usage. Leave headroom for maintenance and cold fills rather than spending the entire allowance on page views. Alert on both rapid daily growth and cumulative usage.
6. **Revisit larger architectural changes only with measurements.** If reuse and bounded queries are insufficient, evaluate compact published research snapshots or precomputed comparisons refreshed after validated imports. This adds correction/publication complexity and is not the first required step.

Suggested verification targets: eligible warm comparison/highlight/ownership loaders should make zero database requests; dashboard navigation should reuse stable summaries; search pagination should not reload every matching security; cold-fill and cache-bypass behavior should be visible in small aggregate metrics. Use the existing offline tests to protect amendment, split, confidential-omission, and missing-quarter behavior when implementing changes.

## Assessment

**Most likely architectural explanation:** the pre-November-11 application served request-driven financial analysis without persistent reuse, so repeated page requests repeatedly transferred large inputs. Broad navigation and possible automated traffic multiplied that cost.

**Main remaining risks:** cache configuration can silently restore uncached behavior; search retrieves all matches; dashboard metadata is repeatedly read; stock pages duplicate common references; and daily cache turnover plus limited telemetry makes broad traffic expensive and hard to diagnose.

**Still unknown:** the exact request source, production deployment/configuration history, how much came from maintenance, and whether other organization projects contributed. The repository supports these mechanisms and their scale, but it cannot reconstruct the missing traffic history or prove data theft.
