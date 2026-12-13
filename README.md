# Stock Positioning Tracker

A research platform for U.S.-listed stocks that tracks institutional ownership from SEC Form 13F
filings, with short-interest tracking planned. It analyzes portfolio holdings, ownership changes and
historical positions to show how institutions and the wider market are positioned.

**Live site:** https://stock-positioning-tracker.vercel.app

## Objectives

- Five years of quarterly 13F holdings for about 20 institutional investors.
- Short-interest history for a watchlist of about 40–50 stocks.
- Historical comparisons, charts and research dashboards per investor and per stock.
- Automated, scheduled data collection.

## Architecture

```mermaid
flowchart LR
    SEC[SEC EDGAR] -->|13F filings| C[Local collectors]
    C -->|Validated imports| DB[(Supabase PostgreSQL)]
    DB -->|Read-only SQL views and functions| A[Next.js financial calculations]
    A -->|Rows, counts and chart values| D[Research dashboards]
    Q[Ask AI in Next.js] -->|Question text| M[OpenAI]
    M -->|Stock, quarter and filter| R[Next.js search resolver]
    DB -->|Verified stocks and reporting periods| R
    R -->|Dashboard link| D
```

| Part | Technology | Location |
| --- | --- | --- |
| Web app | Next.js 16, React 19, TypeScript; data is loaded on the server | [src/](src/) |
| Database | Supabase (PostgreSQL): tables, research views, row-level security, validation triggers | [supabase/](supabase/) |
| Collectors | Node.js scripts run locally with npm | [collectors/](collectors/) |
| Hosting | Vercel, deployed from this GitHub repository | — |

The database is the single source of truth. Collectors are the only writers and use a server-side
secret key. The web app uses the read-only publishable key, and only on the server, so no database
key reaches the browser. Public readers see only fully validated filings.

Supabase applies amendments and combines filing rows into positions. The Next.js server uses
those positions to calculate ownership changes, portfolio weights and comparisons. Optional AI
search helps visitors find a dashboard. The dashboard uses the same calculations whether a
visitor arrived through an AI question, an ordinary search or a direct link.

See the [calculation and search architecture](docs/data-flow-and-analytics-findings.md) for the request flows, source files and offline tests.

## What works today

**Database** ([details](supabase/README.md))

- Nine tables: investors, their CIKs, securities, security identifiers, conversion ratios from
  corporate actions, filings, holdings, short interest and collection runs. Plus research views that turn raw filings into quarterly
  portfolios and positions.
- The database itself verifies each filing's row count and value total (within rounding) against
  the SEC summary before accepting it. Completed filings cannot be changed.
- Amendments are applied automatically: a restatement replaces a report, and a new-holdings
  amendment adds to it. Replaced filings stay stored as history.

**SEC 13F collector** ([details](collectors/README.md))

- Imports the latest quarter, chosen quarters or a quarter range for any investor.
- Finds and imports amendments, including ones filed months later.
- Is safe to re-run: filings are matched by accession number and never imported twice.
- Reads every stored row back and compares it field by field with the SEC filing.
- Supports investors that filed under several CIKs, e.g. after a corporate reorganization.

**Stock identification** (`npm run add:security`, [details](collectors/README.md#stocks))

- Adds a stock (one share class) with its CUSIP and ticker after OpenFIGI, SEC's company ticker
  file, Nasdaq's directory of US-listed securities (which gives the listing exchange) and our filings
  agree, one at a time or all the stocks an investor reported (optionally only
  its largest positions). Holdings are matched to stocks by CUSIP when a page is read.

**Web app**

- One fixed light theme, with no theme selector or automatic dark mode.
- Research homepage: unified stock/investor search and quarter-labelled highlights from active
  managers with consecutive reports. Highlights reuse the dashboard comparison rules, exclude
  corporate actions and uncertain comparisons, and rank one change per manager by its absolute
  portfolio-weight shift. Coverage and selection are explained on the page; highlights load separately.
- Two research sections, Investors and Stocks, plus unified search in the main navigation.
  Selected quarters travel between research pages. Return links preserve search queries, list pages,
  holdings filters and the previous stock overview. Missing investor reports have an explicit
  unavailable state with access to the investor's other quarters.
- Investors page: every investor in the database, grouped into asset managers, active managers and
  quantitative funds, with its latest reported value, number of positions, largest holding and a
  trend line of reported value by quarter.
- Readable names: pages show short names ("State Street", "Bank of America") instead of the names as
  filed ("STATE STREET CORP", "BANK OF AMER CORP"), which stay in the database unchanged. Stock names
  come from Nasdaq's directory of US-listed securities; investor names and groups are set in the
  database.
- Investor dashboards: one shared page, `/investors/[slug]`, for every investor in the database
  (e.g. `/investors/berkshire-hathaway`, `/investors/blackrock`). Each investor's URL name is stored
  in the database when it is added, so it stays the same if the investor's name changes. Portfolio value by quarter (chart
  and table), quarter selection, largest holdings, and the SEC filings behind each quarter with
  links to EDGAR. Holdings can be searched across the whole quarter by filed company name, exact ticker
  or CUSIP, and sorted by reported value or filed name. Filtering keeps the full portfolio totals and
  percentages. Positions are combined in the database, so large filers load quickly.
- Investor changes: consecutive quarters compared for long share positions, with counts and filters
  for new, increased, reduced, closed and unchanged positions, corporate actions and uncertain
  comparisons. Rows show reported shares and weights in each quarter's full portfolio. Missing
  reports, uncertain identifiers and confidential omissions cannot establish an opening or exit;
  existing stock-split and conversion rules are reused. Options and principal amounts stay in the
  holdings table. The comparison loads separately so the rest of the dashboard stays available.
- Stocks page: the stocks that can be matched to holdings, with search by ticker, company name or
  CUSIP.
- Stock pages, `/stocks/[ticker]` (e.g. `/stocks/AAPL`): which tracked investors report holding the
  stock in a quarter, their shares, values and change from the previous quarter (increased,
  decreased, unchanged, new or closed), and a chart of one investor's reported shares by quarter.
  A reported zero is shown differently from a quarter with no report, and from an unclear quarter
  (shares under the stock's CUSIP outside its recorded dates). A change by an exact whole-number
  ratio is labelled as a likely stock split rather than as buying or selling, a split recorded from
  the company's announcement is labelled as a stock split, and shares received in a recorded
  corporate action (a merger or reclassification) are labelled as received. Holdings in
  dashboards link to stock pages, and stock pages link back to the dashboards.
- Stock overviews summarize holders and reported increases, reductions, new positions and exits.
  Summary cards filter the investor table, with additional groups for corporate actions, unchanged
  positions, reported zeros, uncertain holdings and missing reports. Counts cover all tracked investors
  regardless of the filter; the selected quarter, filter and chart investor stay together when navigating.
  Confidential omissions cannot establish a new position or exit, and an uncertain zero is marked in
  the table and chart instead of being presented as a confirmed absence. Activity counts show a dash
  when no reliable comparisons are available.
- Investor comparison, `/compare`: choose two investors and a reporting quarter to compare shared
  holdings, positions reported only by one investor, shares, values and full-portfolio weights.
  The default quarter is the latest reported by both. Filters, security search, weight-gap sorting
  and pagination keep the pair and quarter together; stock and investor links return to the same
  comparison. Only long share positions are compared. Missing reports, confidential zeros and
  uncertain identities cannot establish unique holdings, and weights describe positioning rather
  than investment performance. All data access remains read-only.
- Crawlers and background requests: `robots.txt` lets crawlers read each page at its clean address
  and excludes links with a `?` (filters, sorting, pagination and return links), search and
  comparison. `sitemap.xml` lists every stock and investor page, and pages name their clean address
  as canonical. Links load a page only when clicked, not in the background. The public address used
  for these is set in [src/lib/site.ts](src/lib/site.ts). See
  [crawlers and link prefetching](docs/research-cache.md#crawlers-and-link-prefetching).

**Data checks and backups**

- `npm run check:data` lists what needs review after an import: missing quarters, mistyped CUSIPs,
  values that disagree between investors or jump between quarters, and stocks whose ticker or
  CUSIP has changed ([details](collectors/README.md#checking-the-data)).
- `npm run backup:db` saves every row and proves the backup restores exactly
  ([details](supabase/README.md#backups)).

## Current data

As of 29 October 2026, every investor has 20 quarters, Q3 2021 – Q2 2026, except as noted.
Positions combine an investor's rows for the same security.

| Investor | CIKs | Quarters | Filings | Q2 2026 |
| --- | --- | --- | --- | --- |
| Appaloosa | 1656456 | 20 | 20 | 27 positions, $7.73B |
| Baker Bros. Advisors | 1263508 | 20 | 20 | 84 positions, $19.96B |
| Baupost Group | 1061768 | 20 | 20 | 23 positions, $5.42B |
| Berkshire Hathaway | 1067983 | 20 | 24 | 29 positions, $299.25B |
| BlackRock | 2012383 (since Q3 2024), 1364742 (until Q2 2024) | Q2 2026 only | 1 | 5,696 positions, $6.73T |
| Bridgewater Associates | 1350694 | 20 | 20 | 997 positions, $24.38B |
| Coatue Management | 1135730 | 20 | 21 | 66 positions, $48.63B |
| D. E. Shaw | 1009207 | 20 | 22 | 4,833 positions, $210.20B |
| Elliott Investment Management | 1791786 | 20 | 23 | 29 positions, $22.67B |
| Greenlight Capital | 1079114, 1489933 (DME Capital Management) | 20 | 20 | 46 positions, $3.91B |
| Lone Pine Capital | 1061165 | 20 | 20 | 34 positions, $16.36B |
| Pershing Square | 1336528, 2026053 (Pershing Square Inc., from Q2 2026) | 20 | 22 | 14 positions, $19.47B |
| Renaissance Technologies | 1037389 | 20 | 20 | 3,140 positions, $72.62B |
| State Street | 93751 | 19 (no Q1 2023) | 20 | 4,261 positions, $3.38T |
| TCI Fund Management | 1647251 | 20 | 20 | 11 positions, $52.77B |
| Third Point | 1040273 | 20 | 20 | 43 positions, $4.68B |
| Tiger Global Management | 1167483 | 20 | 20 | 46 positions, $23.98B |
| Two Sigma Investments | 1179392 | 20 | 20 | 5,017 positions, $138.12B |
| ValueAct Holdings | 1418814 | 19 (no Q3 2024) | 19 | 18 positions, $5.63B |
| Viking Global Investors | 1103804 | 20 | 22 | 90 positions, $35.08B |

Two quarters are left out on purpose: State Street's Q1 2023 summary page drops a digit from its
total, so the filing cannot be checked, and ValueAct's Q3 2024 amendment is labelled as new holdings
but repeats the whole report, so importing it would double count.

Database totals: 20 investors, 394 filings, 430,587 holding rows, 145 MB. 4,621 stocks are
identified: BlackRock's 500 largest positions and every listed stock the other investors reported,
except ETFs, funds, warrants, units and CUSIPs that need a person (see
[collectors/README.md](collectors/README.md#stocks)), with 46 official conversion ratios from
corporate actions, 38 of them stock splits. No short-interest data yet.

## Unfinished features

- **Short-interest collector.** The database tables and views exist; nothing fills them yet.
- **BlackRock history.** BlackRock has one quarter; its earlier quarters are not imported (see
  Storage below).
- **More stocks.** Delisted stocks and stocks whose CUSIP changed (such as Exxon Mobil's) have no
  stock page yet; see `npm run add:security`. Some smaller stocks' earlier CUSIPs are not linked yet,
  so their pages start later; `npm run check:data` lists them. Stock prices and short interest are
  not shown yet.
- **Automation.** Collection runs manually, one investor at a time. There is no investor list
  and no scheduled job (GitHub Actions is planned).

## Known limitations

- **Storage.** The database uses 145 MB of the free plan's 500 MB. BlackRock reports about 50,000
  rows per quarter, so five years would be about one million rows. Measure Supabase storage before
  importing more large filers.
- **Unsupported filings.** 13F-NT notices, amendments for a quarter with no original report, and
  pre-2013 text-format filings.
- **13F data itself.** 13F is a quarter-end snapshot filed up to 45 days later. It covers only
  long positions in SEC-listed securities, so it excludes short positions and cash. A change in
  shares is a reported change, not proof of a trade.
- **Not point-in-time.** The research views show the latest validated history, so they are not
  suitable for backtesting as of a past date.
- **Stock splits and reorganizations.** Share counts are shown as reported, not adjusted for
  splits. A split recorded from the company's announcement is labelled "Stock split", with any
  trading that quarter shown separately, including splits that changed the CUSIP (such as Lam
  Research's in 2024). An unrecorded split is labelled as likely
  only when the investor did not also trade that quarter, and for 2- and
  3-for-1 only when the price moved little, since round-number trades can look the same. A reverse
  split is labelled only when another tracked investor's holding changed by the same ratio. An earlier
  CUSIP is linked to a stock only when it was converted one-for-one or in a split. Shares received at
  another ratio (such as in Sirius XM's September 2024 merger, or AstraZeneca's 2026 exchange of two
  ADSs per ordinary share) are labelled as received only when that conversion's ratio is recorded,
  and are estimated from the holdings reported for the quarter before; holdings of the old security
  before then are not shown on the stock's page.
- **Availability.** Supabase's free plan pauses a project after a period without activity, which
  takes the live site offline until it is restored from the Supabase dashboard.

## Public version notes

The bottom of every page shows the current public version and a side-by-side comparison with the
previous version, written in plain language. The approved version and notes live in
[src/components/version-summary.tsx](src/components/version-summary.tsx).

**Only update this section when the user gives specific permission to update it.** This includes
the version number, comparison wording and listed improvements. Routine feature work, fixes,
documentation maintenance, commits, pushes or deployments are not permission to update it.
The section stays unchanged between approved updates; it is never generated or advanced from
package versions, Git history, dates or build information. See [AGENTS.md](AGENTS.md#public-version-section).

## Run locally

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env.local` and set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.
   The web app needs only the publishable key, which can read research data but not write it.
   Collectors also need `SEC_USER_AGENT` and `SUPABASE_SECRET_KEY` (see
   [collectors/README.md](collectors/README.md)).
3. Start the app with `npm run dev` and open http://localhost:3000.

On Vercel, the database variables are `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; the Supabase
secret key never belongs in the web app. Server-side research caching also requires a separate
`RESEARCH_CACHE_SECRET` and an explicit `npm run cache:invalidate` after imports or corrections.
`npm run build` checks this configuration before compiling; `npm run dev` can still run uncached.
See [cache setup, search migration and measurements](docs/research-cache.md).

Checks (offline; they never touch Supabase or SEC): `npm run test:db`, `npm run test:collectors`,
`npm run test:web`, `npm run typecheck` and `npm run lint`. Read-only checks of the live data:
`npm run check:data`; backups: `npm run backup:db`.

## Optional AI-assisted search

Create a project key on the [OpenAI API keys page](https://platform.openai.com/api-keys).
Set `OPENAI_API_KEY` in `.env.local` for local development and restart the app with `npm run dev`.
For a deployment, set the same server-side variable in its environment. Questions use OpenAI API billing.
Plain ticker and investor searches use the existing database search. Natural-language questions and submissions via
**Ask AI** send the visitor’s text to OpenAI’s `gpt-6-luna` through one HTTPS request. The app checks
its structured search fields against the stock directory and available quarters. Follow-up choices use the database
directly. The result link shows the stock, quarter and filter. **Ask about** on a stock page carries its context.
Without a key the ordinary search form remains available.

## Further documentation

- [collectors/README.md](collectors/README.md): collector commands, amendments, multiple CIKs.
- [supabase/README.md](supabase/README.md): schema, research views, access rules, applying migrations.
- [docs/research-cache.md](docs/research-cache.md): cache scope, measured sizes, secure invalidation and remaining performance work.
- [AGENTS.md](AGENTS.md): rules for AI coding agents working on this repository.
