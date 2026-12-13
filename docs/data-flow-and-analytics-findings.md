# Financial calculations and AI-assisted search

The app has two paths to the same research dashboard. A direct visit loads validated holdings and computes the dashboard on the Next.js server. A natural-language question first resolves a stock, quarter and filter, then gives the visitor a link to that dashboard.

## Where financial calculations run

| Responsibility | Implementation |
| --- | --- |
| Select the applicable filings and amendments, normalize values to dollars, combine holdings into positions, and total each quarter | PostgreSQL research views and read-only functions. See the [database guide](../supabase/README.md) and [positions view](../supabase/migrations/20261029000000_portfolio_positions.sql). |
| Load data for a page | Server-side loaders use the publishable Supabase client. The shared helpers handle errors (`load`), page through long results (`loadAll`), and batch identifier lookups (`loadInBatches`). See [supabase.ts](../src/lib/supabase.ts). |
| Calculate portfolio weight | `portfolioShare` divides a holding’s value by the full reported portfolio value. Holdings, directories, stock dashboards and comparisons use this formula. For comparisons, `portfolioWeight` first checks reporting coverage and returns `null` for an unknown weight. See [portfolio.ts](../src/lib/portfolio.ts) and [portfolio-changes.ts](../src/lib/portfolio-changes.ts). |
| Interpret share changes | Shared rules check consecutive reports, identifier validity, confidential omissions, splits and conversions. Investor comparisons reuse the grouping and weight rules to calculate overlap and weight gaps. See [stock.ts](../src/lib/stock.ts), [portfolio-changes.ts](../src/lib/portfolio-changes.ts) and [investor-comparison.ts](../src/lib/investor-comparison.ts). |
| Prepare stock dashboards | `getStockDashboard` loads ownership inputs. `stockDashboard` builds holder rows, counts and chart history. The page formats these values and handles navigation. See [stock-data.ts](../src/lib/stock-data.ts), [stock-ownership.ts](../src/lib/stock-ownership.ts) and the [stock page](../src/app/stocks/%5Bticker%5D/page.tsx). |

**Example.** A visitor selects *Increased* on a stock page. The backend counts changes across all tracked investors before filtering the visible rows. If comparable reports show zero increases, it returns `0`. If no share changes can be compared, it returns `null` for the activity count and the page displays a dash. The chart and its table use the same quarterly history. [Stock filter definitions](../src/lib/stock-overview.ts)

**When calculations run.** The stock detail loader can reuse cached ownership inputs and builds the selected dashboard on request. Investor changes and two-investor comparisons can reuse completed, cached calculations. After an import or correction, the cache invalidation procedure makes fresh data available. [Comparison loaders](../src/lib/portfolio-changes-data.ts) · [Research cache guide](research-cache.md)

**Homepage highlights.** The server compares up to three eligible active managers at a time using the dashboard’s change rules. For each manager it scans the changes once and retains the eligible position with the largest absolute shift in portfolio weight. Only those winners proceed to the final top-six ranking. A successful comparison still counts towards coverage when it yields no highlight. [Highlights loader](../src/lib/research-highlights-data.ts) · [Ranking functions](../src/lib/research.ts)

## How an AI question reaches the dashboard

1. **Choose the search path.** Ordinary ticker and investor lookups use the existing search. With a server-side `OPENAI_API_KEY`, a recognized question or an explicit *Ask AI* submission invokes the question action. A stock page can supply its ticker and selected quarter. [Search form](../src/components/research-search.tsx) · [Question UI](../src/components/stock-question-search.tsx)
2. **Interpret the question.** The server sends the visitor’s text and classification instructions to OpenAI’s `gpt-6-luna`. The response schema has four fields: question kind, stock, quarter and filter. Filing rows, dashboard context and Supabase credentials stay in the app. The action handles motive and unsupported questions with fixed explanations. [Model request and schema](../src/lib/stock-question-model.ts) · [Server actions](../src/app/search/question-actions.ts)
3. **Resolve and clarify.** The app validates the fields, looks up the stock and checks available reporting quarters. Omitted values can inherit page context. Without a selected quarter, the resolver uses the latest reported quarter and labels it. Missing stocks, multiple matches, ambiguous changes and unavailable quarters prompt a follow-up. Follow-up choices go directly to the resolver. [Resolver](../src/lib/stock-question.ts)
4. **Open the result.** For “Who increased their Apple holdings in Q2 2026?”, resolving Apple to AAPL and confirming the quarter produces `/stocks/AAPL?quarter=2026-06-30&filter=increased#holders`. The visitor opens the link to see the figures calculated from Supabase. For “Who bought more Apple?”, the resolver first asks whether the visitor means an increase to an existing position or a newly opened position.

The model request uses a timeout and a per-minute call limit per warm server instance. If the key is absent, the app offers ordinary search. If a model request fails, the visitor can still search by ticker or name. [Local setup](../README.md#optional-ai-assisted-search)

## Verifying changes offline

Run `npm run test:web`. The [portfolio change tests](../src/lib/portfolio-changes.test.mts) cover financial rules. The [question tests](../src/lib/stock-question.test.mts) cover verified links and clarification. The [loader and cache tests](../src/lib/research-cache.test.mts) exercise dashboard counts, highlights, and the question action with an offline OpenAI response and database fixtures.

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
