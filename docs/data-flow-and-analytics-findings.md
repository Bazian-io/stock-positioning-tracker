# Data flow and analytical-layer findings

Date: 26 November 2026.

This note describes the current implementation and a proposed improvement to import verification. The fingerprint verification described below is **not implemented**. No database data or application behavior was changed for this review.

## How data is collected

The collector uses the SEC's official submissions JSON endpoint to discover an investor's filings and amendments. It then downloads each full submission `.txt` file from the EDGAR archive and parses the structured XML documents inside it.

It extracts actual holdings data, including company names, CUSIPs, quantities, reported values and other source fields. It does not scrape holdings from rendered webpage tables.

The collector validates the filing, imports it into hosted Supabase, then reads the stored filing and every holding row back to compare them with the SEC source. Completed filings are also reverified when the collector processes them again.

Sources: [SEC downloader](../collectors/sec13f/sec.mts), [filing parser](../collectors/sec13f/parse.mts), [collector](../collectors/sec13f/collect.mts), [storage and verification](../collectors/sec13f/store.mts).

## Verification and financial analysis are different

| Kind of calculation | Purpose |
| --- | --- |
| Import validation | Check that the filing is internally consistent and the stored records match the SEC source, including row counts, values and preserved source fields. |
| Financial analysis | Turn validated holdings into portfolio weights, quarterly changes, ownership histories and investor comparisons. |

The database already checks filing row counts, contiguous source-row numbering and total values within the supported rounding tolerance before accepting a completed filing. The collector's read-back checks go further: they compare individual fields and verify that stored columns plus `raw_row` reconstruct the source row. Separate checks verify that the research views select the expected filings and produce the expected portfolio summary.

Matching totals alone would not replace the individual-field checks: two incorrect holdings could still have the same combined value.

## Proposed fingerprint verification

A fingerprint is a short code calculated from data, such as a SHA-256 hash. It is a verification aid, not a replacement for the holdings themselves.

The proposed flow is:

1. The collector calculates a fingerprint from the expected holdings on the local computer.
2. Supabase independently calculates the corresponding fingerprint from the actual stored rows.
3. Supabase returns the fingerprint, row count and total value instead of every holding row.
4. The collector compares the results. If they disagree, it retrieves bounded batches for diagnosis.

For a filing with tens of thousands of rows, normal verification could return a small summary instead of downloading every record. Supabase would still read and process the rows internally; the benefit is lower transfer, not elimination of database work.

This requires a tested, consistent representation of all fields currently verified: exact numeric values, nulls, field and row ordering, arrays and preserved raw source fields. The existing source-reconstruction guarantees must remain covered. Supabase must compute the fingerprint from stored data; merely returning a fingerprint supplied by the collector would not verify the import. The existing downloaded-document checksum identifies the SEC source document and does not independently prove that the stored rows match it.

Existing database validation and the small portfolio-summary checks should remain. A cryptographic fingerprint provides strong evidence of equality, rather than a mathematical guarantee that different inputs can never share a hash.

Implementing this would require collector changes, offline correctness tests and a new database function/migration. Applying that migration requires separate approval under the project rules. It would address collector verification egress; website reads are a separate concern.

## Financial calculations already implemented

| Calculation | Current behavior |
| --- | --- |
| Portfolio weight | Holding value divided by the full reported portfolio value. A $5 million holding in a $100 million portfolio has a 5% weight. |
| Quarterly changes | Compare reported positions across consecutive quarters and classify openings, increases, reductions, closures and unchanged positions where the evidence permits. |
| Corporate actions | Use recorded conversion ratios and shared split-detection rules to distinguish corporate actions from ordinary share changes. |
| Investor comparison | Identify shared holdings, holdings reported by only one investor, portfolio weights and differences in those weights. |
| Coverage and uncertainty | Distinguish missing reports, uncertain identifiers and confidential omissions from confirmed absence of a holding. |
| Research highlights | Reuse portfolio-change calculations to select notable changes from eligible active managers. |

These calculations describe reported positioning, not investment returns or proof of individual trades.

## Is there a central analytical layer?

There is shared analytical code, but no separate central analytics service or general pipeline that prepares all research results after an import. Responsibilities are split between database SQL and server-side TypeScript.

### Supabase SQL

The research views select the applicable originals and amendments, normalize reported values into dollars, combine source holdings into positions, and provide quarterly portfolio summaries. These are ordinary views, not separately stored copies of the holdings.

The comparison and directory RPC functions provide compact inputs and summaries. They do not replace the TypeScript financial rules or store precomputed research results.

Sources: [database documentation](../supabase/README.md), [portfolio positions view](../supabase/migrations/20261029000000_portfolio_positions.sql), [comparison RPC](../supabase/migrations/20261110000000_comparison_positions.sql), [directory RPC](../supabase/migrations/20261111000000_directory_portfolio_summaries.sql). Repository definitions alone do not establish which migrations are deployed.

### Shared TypeScript modules

- [stock.ts](../src/lib/stock.ts): identity validity, holding histories, quarterly changes, splits and conversions.
- [portfolio-changes.ts](../src/lib/portfolio-changes.ts): grouping positions, portfolio weights and quarter-to-quarter comparisons, reusing the stock rules.
- [investor-comparison.ts](../src/lib/investor-comparison.ts): same-quarter comparisons, reusing shared grouping, holding-state and weight calculations.
- [stock-overview.ts](../src/lib/stock-overview.ts): counts and filters for stock ownership summaries.
- [research-highlights-data.ts](../src/lib/research-highlights-data.ts): loads eligible managers and reuses portfolio-change calculations for homepage highlights.

Data loaders such as [portfolio-changes-data.ts](../src/lib/portfolio-changes-data.ts) and [stock-data.ts](../src/lib/stock-data.ts) fetch database inputs and invoke or supply these shared calculations. [research-cache.ts](../src/lib/research-cache.ts) wraps selected loaders and calculations so eligible results can be reused.

## Current request flow and architectural gap

On a cache miss, the broad flow is:

```mermaid
flowchart LR
    A[Validated filings in Supabase] --> B[SQL views and RPCs]
    B --> C[Next.js loads inputs]
    C --> D[Shared analytical functions]
    D --> E[Cache eligible results]
    E --> F[Render page]
```

An eligible cache hit can reuse the cached result without repeating that loader's database reads. Some operations remain uncached, and some page-level calculations still run after loading cached inputs.

During local development, the Next.js server runs on the developer's computer and uses the configured hosted Supabase API. In production it runs on Vercel. Both can generate Supabase egress when they retrieve data. The application uses the publishable key on the server; local collector scripts use the secret key for imports.

The main architectural gap is that much of the research is prepared when a page requests it and the cache misses, even when the underlying filings have not changed. The existing shared financial rules can be retained while improving reuse, bounding queries, and considering preparation of stable results after validated imports.

Keeping validated source history and repeatedly transferring that history are separate decisions. Deleting the source data is not required to improve this flow.
