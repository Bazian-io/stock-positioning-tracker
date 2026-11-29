# Supabase egress reduction plan

Date: 29 November 2026. Branch: `plan/reduce-supabase-egress`.
Repository baseline: `a170d85` (`updates`), following `cb1a2b4` (`V2.1`).
Status: proposed; implementation has not started.

## Goal and approach

Reduce the amount of data downloaded from Supabase while keeping the same financial results and
import checks. Start by making existing caching dependable, sharing repeated reads, and returning
only one page of search results. Then reduce collector verification downloads with fingerprints.

Keep Supabase, Next.js, and the existing financial calculation modules. A separate analytics
service, new cache provider, and stored copies of every possible comparison are unnecessary for
the first release. Make each phase a small, independently verifiable change.

The incident report records 22.839 GB against a 5 GB allowance, mostly before the caching changes.
That is historical evidence, not a measurement of current production usage. The exact traffic
source and contribution from collectors remain unknown. Confirm current deployment and usage
before assigning savings or declaring the problem solved.

## What the new repository scan confirmed

| Area | Current behavior | Planned action |
| --- | --- | --- |
| Research cache | `cacheResearch` bypasses caching when its secret is missing or shorter than 32 trimmed characters. All keys change daily; oversized results bypass storage. | Verify production readiness and expose bounded diagnostics. Retain existing safeguards. |
| Comparisons and directory | Complete results already use the research cache; compact database functions already exist in migrations. | Verify deployment and reuse them. |
| Investor dashboard | Quarter summaries, filing lists, holdings pages, and stock links are read again on visits. Holdings already paginate in the database. | Cache small stable reads first; keep holdings pagination. |
| Stock ownership | Each stock's cold load downloads the same investor list and all portfolio summaries. | Share one cached reference loader across stocks. |
| Stock search | Non-empty searches download all ticker/name matches, merge them, then select a page locally. Empty search already paginates in SQL. | Move matching, deduplication, ordering, count, and pagination into one bounded database function. |
| Import verification | `readStored` downloads every holding after imports and on completed-filing reruns. | Add independently computed database fingerprints after correctness tests. |
| Maintenance | Data checks, backups, and some stock-identification commands read broad datasets. | Account for these separately and reuse local fixtures for repeated development. |
| Traffic protection | Non-prefetching links, robots rules, canonical URLs, and a sitemap exist. | Retain them and verify hosting controls; robots rules do not enforce request limits. |

Sources: [cache wrapper](../src/lib/research-cache.ts), [dashboard loaders](../src/lib/portfolio-data.ts),
[stock loaders](../src/lib/stock-data.ts), [comparison loaders](../src/lib/portfolio-changes-data.ts),
[directory loader](../src/lib/investor-directory-data.ts), and
[collector verification](../collectors/sec13f/store.mts).

## Phase 1 — Verify caching and establish a small baseline

**Purpose:** find configuration problems before adding code, and make savings measurable.

1. Record the deployed revision, current Supabase availability, current billing allowance and
   remaining allowance, and whether usage includes other projects. Verify that both existing
   comparison/directory RPC migrations are applied. Older documentation calling them unapplied
   does not establish their current production state.
2. Check that production has a valid `RESEARCH_CACHE_SECRET` and working authenticated
   invalidation. Report only readiness, never secret values. Add a release check that flags missing
   cache configuration before public rollout; keep local uncached development supported.
3. Extend the existing offline cache harness with request counts and decoded response-byte totals
   by operation. In production, use small sampled summaries of database requests, approximate
   bytes, failures, and known bypass reasons. Count executions inside cached loaders as fills;
   do not label every other call a proven cache hit because background revalidation can occur.
4. Keep telemetry in existing application logs initially, with fixed operation names and bounded
   sampling. Never log payloads, credentials, or raw search strings. Server-process counters are
   diagnostic only; use provider usage totals for the aggregate budget. Save a small daily summary
   before hosting logs expire rather than building a new monitoring database.
5. Benchmark local production behavior first using synthetic data or an existing verified backup.
   Cover home, directory, a stock, a large-investor dashboard, a comparison, and a broad search.
   Record cold and repeated reads, bytes, latency, and financial output equality.
6. Once production is available, use at most one cold/repeated pair per route above, with an agreed
   small byte ceiling based on local measurements. Stop on failures or excess transfer. Do not
   globally invalidate or crawl thousands of pages just to manufacture cold measurements.
7. Verify existing Vercel protection and the controls available on the actual plan. Apply supported
   traffic controls ahead of database reads for costly routes and repeated invalid ticker/slug
   probes. Keep legitimate search and normal navigation usable. An in-process counter is not a
   global rate limiter. Review direct database API traffic separately if provider totals exceed
   traffic attributable to the app and maintenance.

**Files:** `src/lib/research-cache.ts`, `src/lib/supabase.ts`,
`src/lib/research-cache.test.mts`, `docs/research-cache.md`; a small release-check script if needed.

**Done when:** deployed configuration is recorded, eligible repeated comparison/ownership/highlight
loads make zero database reads in the controlled test, bypasses are distinguishable, and there is
a baseline table. Production checks may remain explicitly pending while service is unavailable;
local work on subsequent phases can continue.

## Phase 2 — Reuse small, repeated website reads

**Purpose:** reduce ordinary browsing and cold stock-page costs with existing infrastructure.

1. Wrap `getQuarterSummaries` and the underlying `getQuarterFilings` read in `cacheResearch`.
   Use stable financial identifiers: investor ID and report period where applicable. Keep CIK
   fallback link formatting correct without including whole navigation objects in cache keys.
2. Extract the investor list and portfolio-summary reads from `getStockOwnership` into one shared
   cached loader. Include `has_confidential_omissions`; `getInvestorSummaries` currently lacks this
   field and cannot simply replace the ownership reference data. Preserve all reported quarters.
3. Cache stock-link reads for bounded holdings-page CUSIP sets. Deduplicate and sort CUSIPs before
   keying, include report period, and retain daily current-ticker validity. Avoid caching arbitrary
   user-supplied identifier combinations; existing callers should supply bounded page inputs.
4. Keep the same research invalidation tag, failure handling, size guards, and daily policy in this
   phase. Completed imports and corrections must expire both shared inputs and their derived
   outputs. A failed later query must never create a successful partial cache entry.
5. Leave database-paginated holdings reads in place initially. Only if measurements justify it,
   cache the default first holdings page for known investor/quarter pairs. Arbitrary search and
   page combinations should not create an unlimited persistent cache.

**Files:** `src/lib/portfolio-data.ts`, `src/lib/stock-data.ts`,
`src/lib/research-cache.test.mts`. Use a small shared module only if needed to avoid import cycles.

**Done when:** changing only return context or a changes filter reuses dashboard summaries, filing
lists, and matching stock links. Loading a second previously unseen stock reuses ownership reference
data. Tests prove correction invalidation and preserve confidential omissions, missing quarters,
reported zeros, amendments, conversions, and full-portfolio weights. Remaining holdings reads are
measured separately; this phase does not promise a zero-read dashboard.

## Phase 3 — Return only one page of stock search results

**Purpose:** make broad searches and page changes transfer a bounded amount of data.

1. Add a new read-only search RPC migration. Prefer this to downloading and caching the whole
   stock directory: it bounds cold transfer too and scales with the number of displayed rows.
2. Match current ticker, issuer name, listing name, and exact CUSIP within SQL. Preserve wildcard
   stripping, case behavior, ticker punctuation normalization, and valid-from/valid-to rules.
   Historical CUSIPs must still find a security with a current ticker.
3. Deduplicate by security before counting and paging. Preserve exact-ticker-first ranking and
   deterministic ticker/exchange/security ordering. Test SQL collation against the current
   JavaScript ordering; resolve differences explicitly before switching callers.
4. Return a result envelope with the exact total and at most the requested page of compact rows,
   including when the requested offset has no results. Validate offset and cap page size in SQL
   as well as the app. Load CUSIP histories only for the selected securities, with complete,
   bounded-batch reads rather than silently accepting a truncated identifier list.
5. Use `SECURITY INVOKER`, an explicit search path, parameterized inputs, and the existing read
   permissions. Replace only the non-empty search path in `getStockPage`; reuse it for `/stocks`
   and `/search`. Keep the already paginated empty-search path.
6. Keep arbitrary queries uncached initially. Bounded responses and traffic controls address their
   cost without introducing a persistent cache entry for every search string.

**Files:** new migration under `supabase/migrations/`, `src/lib/stock-data.ts`,
`supabase/tests/schema.test.mjs`, and relevant web tests.

**Done when:** a common-letter query returns at most 20 search rows for a 20-row page plus its
count and selected securities' identifiers, even when thousands match. Later pages do not download
previous matches. Tests cover one-character tickers, overlapping matches, exact CUSIPs, punctuation,
empty results, invalid bounds, adjacent pages, and caller permissions. Compare financial display
data and record bytes before/after; a database scan may remain even when transfer falls.

## Phase 4 — Release and verify the website savings

**Purpose:** confirm the straightforward fixes work before introducing more complex changes.

1. Run the offline web/database checks appropriate to the changes, then typecheck and lint. Build
   without making production data a build dependency. Record before/after results from the same
   fixtures and request sequence.
2. Prepare a concrete release summary and any additive migrations. Check deployed migration state;
   take the required backup and obtain fresh permission for each Supabase write operation. Apply
   required migrations before releasing code that calls them. Retain old functions for rollback.
3. Release behind the existing hosting protection, verify cache readiness, and repeat the small
   baseline sample. Check one corrected fixture through authenticated invalidation locally;
   do not alter production financial data just to test caching.
4. Review provider transfer daily for seven days, including at least one UTC date boundary. Track
   web traffic, maintenance runs, cache/CPU usage, failures, and other project usage separately
   where evidence allows. Low traffic alone does not demonstrate improved efficiency; compare
   bytes per representative operation as well.
5. Set the operating budget from the confirmed allowance and days remaining, reserving space for
   backups and imports. As a provisional example only, a 5 GB / 30-day allowance could reserve
   2 GB for maintenance and headroom and aim for about 100 MB/day of website transfer. Alert both
   on daily spikes and on projected end-of-cycle excess; adjust this example to actual usage.

**Done when:** phase 2/3 acceptance checks pass in the deployed app, repeated eligible loaders reuse
data, search transfer is bounded, and observed/projected usage fits the chosen budget with
maintenance headroom. No guaranteed percentage reduction is claimed before measurement.

**Rollback:** redeploy the prior application revision if results differ or requests fail. Leave
additive migrations in place. Keep traffic protection while diagnosing; do not disable caching as
a general egress workaround. Use authenticated invalidation when reverting derived result formats.

## Phase 5 — Reduce collector verification downloads

**Purpose:** retain strong import verification while returning a small summary instead of every row.
This addresses maintenance transfer separately from the website. Move it earlier only if phase 1
shows collector verification dominates the budget; do not delay the simpler website fixes for it.

1. Specify a versioned canonical representation for every field checked by `compareStored`.
   Preserve exact decimal values without JavaScript floating-point conversion, nulls versus empty
   strings, array order, deterministic object-key order, Unicode, source-row ordering, and raw
   source fields. Use unambiguous encoding, not concatenation with an unsafe separator.
2. Add a new database function that independently hashes the actual stored holdings for one
   completed filing. Return format version, row count, exact value total, and SHA-256 digest.
   Do not store or echo a collector-supplied digest as evidence of database correctness. Keep
   computation scoped to one filing and restrict execution to the collector role, with explicit
   privileges and search path. Verify hashing support in both the test engine and hosted database.
3. Compute the expected digest locally from parsed holdings using the same format. Cover both
   typed columns and `raw_row`. Retain the local `sourceRow` reconstruction check against the SEC
   source so equality of canonical stored fields preserves the reconstruction guarantee.
4. Keep the small filing-metadata read, existing database completion validation, amendment logic,
   and portfolio-view checks. Replace only the bulk holdings read on successful verification,
   including completed-filing reruns. The downloaded SEC document checksum serves a different
   purpose and stays unchanged.
5. On mismatch, fail verification. Read diagnostic rows in ordered batches with a total row/byte
   cap and report when diagnosis is incomplete; a full investigation can be requested separately.
   Missing RPCs, timeouts, malformed summaries, and unsupported versions must never count as a
   match. Retain an explicit full-read verification mode for audits and rollout fallback, with its
   transfer cost visible rather than silently falling back for every filing.
6. Compare old and new verification offline on large filings and deliberate corruption: changed
   CUSIPs, quantities, voting fields, raw fields, reordered arrays, missing/extra rows, and two
   wrong holdings whose combined total is unchanged. Check empty filings and large exact numbers.
   Use a local copy to inject corruptions; never mutate completed production filings for tests.
7. Benchmark database time and peak memory as well as response bytes. Aim for at least 99% less
   normal verification response data on the large-filing fixture; this is a test target, not a
   claim about the total monthly bill. If one full digest exceeds practical execution limits,
   evaluate fixed-size block digests before adding stored hash tables or changing validation.

**Files:** `collectors/sec13f/store.mts`, `collectors/sec13f/source-row.mts`, a small fingerprint
module if needed, a new migration, collector/database tests, and `collectors/README.md`.

**Done when:** independent local/SQL digests agree on valid fixtures, corruption cases fail, existing
verification guarantees remain covered, and the transfer target passes within practical runtime.
Apply the migration only with separate permission; each subsequent real collector run also needs
its own permission. Run one collector at a time. Retain full-read mode if parity is not established.

## Phase 6 — Conditional improvements only if measured usage still exceeds budget

**Purpose:** avoid unnecessary architecture work while addressing remaining measured costs.

- If daily cold fills dominate, separate date-independent financial inputs from current-ticker
  selection. Start with reference summaries, using a seven-day fallback revalidation interval and
  explicit import/correction invalidation. Keep daily behavior for outputs embedding current
  tickers, including comparisons and directory links, until their identity dependency is separated.
  Simply removing the UTC date from every key would serve stale identities. Test midnight rollover,
  corrections, nested caches, and expiry; revalidation can serve stale data while refreshing, so
  the interval is not a strict maximum staleness guarantee.
- If simultaneous cold fills dominate, measure actual duplicate work and strengthen edge traffic
  controls first. Add shared coordination only if platform behavior and measured cost justify it.
- If broad maintenance checks dominate, add an explicit offline-snapshot workflow for repeated
  development analysis. Keep fresh post-import checks and required backups; fingerprints do not
  replace a restorable backup.
- If large cold comparisons still dominate after reuse improvements, consider publishing compact
  derived results after validated import batches using existing TypeScript financial rules. Start
  with the measured expensive operation, not every stock/quarter/investor pair. Specify atomic
  publication, amendment/correction rebuilds, permissions, and rollback before implementing it.

**Done when:** the measured remaining contributor is reduced enough to meet the operating budget.
Skip this phase if earlier work achieves that result.

## Execution rules and references

Implement and validate one phase at a time. Update this plan with measured results as work proceeds.
The first useful release is phases 1–4; phase 5 handles the distinct collector cost, and phase 6 is
conditional. This document authorizes no implementation, deployment, or production writes by itself.

Preserve validated source data, complete comparison inputs, exact counts, and full portfolio
denominators. Add migrations rather than editing applied ones. Follow [AGENTS.md](../AGENTS.md):
fresh permission for each Supabase write; no commit/push without an explicit request; public version
notes remain unchanged without specific permission. Keep credentials out of logs and this document.

Validation commands for implementation: `npm run test:web`, `npm run test:db`,
`npm run test:collectors` when collectors change, `npm run typecheck`, and `npm run lint`.
Use the installed Next.js caching and `revalidateTag` guides before changing those APIs; this plan
retains the existing authenticated `revalidateTag(tag, { expire: 0 })` invalidation path.

Background: [egress investigation](../egress-investigation.md),
[data flow and fingerprint proposal](data-flow-and-analytics-findings.md),
[existing cache design and measurements](research-cache.md),
[directory measurements](investor-directory-performance.md),
[collector documentation](../collectors/README.md), and [database documentation](../supabase/README.md).

Planning-session scope: the branch was created before rescanning and writing this file. No live
queries, imports, migrations, or application changes were made. The investigation notes and
`package-lock.json` already included in baseline commit `a170d85` were left unchanged.
