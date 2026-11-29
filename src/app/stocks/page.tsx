import type { Metadata } from "next";
import Form from "next/form";
import { notFound } from "next/navigation";
import { Link } from "@/components/link";
import dashboard from "@/components/dashboard/dashboard.module.css";
import { formatNumber, quarterLabel } from "@/lib/portfolio";
import { getStockDirectoryOwnership, getStockPage, type Stock } from "@/lib/stock-data";
import { reportingQuarter, researchHref, resultPage, searchQuery } from "@/lib/research";
import type { StockRowSummary } from "@/lib/stock-ownership";
import { StockRow } from "./stock-row";
import { StockResults } from "./stock-results";
import styles from "./stocks.module.css";

export const metadata: Metadata = {
  title: "Stocks",
  description: "Search stocks and see which tracked institutional investors report holding them.",
  alternates: { canonical: "/stocks" },
};

const STOCKS_PER_PAGE = 25;
const STOCK_PREVIEW_COUNT = 10;

function StockPagination({ pageNumber, pageCount, pageHref, label }: {
  pageNumber: number;
  pageCount: number;
  pageHref: (page: number) => string;
  label: string;
}) {
  return (
    <nav className={styles.pagination} aria-label={label}>
      {pageNumber > 1 && (
        <Link href={`${pageHref(pageNumber - 1)}#stock-list`} rel="prev" className={dashboard.pageLink}>
          <span aria-hidden="true">←</span> Previous
        </Link>
      )}
      <span>Page {formatNumber(pageNumber)} of {formatNumber(pageCount)}</span>
      {pageNumber < pageCount && (
        <Link href={`${pageHref(pageNumber + 1)}#stock-list`} rel="next" className={dashboard.pageLink}>
          Next <span aria-hidden="true">→</span>
        </Link>
      )}
    </nav>
  );
}

function StockList({ stocks, summaries, quarter, from }: {
  stocks: Stock[]; summaries: Record<string, StockRowSummary>; quarter?: string; from: string;
}) {
  return (
    <ul className={styles.stockList} role="list">
      {stocks.map(stock => <StockRow key={stock.securityId} stock={stock} summary={summaries[stock.securityId]} quarter={quarter} from={from} />)}
    </ul>
  );
}

export default async function StocksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { q, page, quarter: requestedQuarter } = await searchParams;
  const query = searchQuery(q);
  const quarter = reportingQuarter(requestedQuarter);
  const pageNumber = resultPage(page);
  const offset = (pageNumber - 1) * STOCKS_PER_PAGE;
  const { stocks, total } = await getStockPage(query, offset, STOCKS_PER_PAGE);
  if (stocks.length === 0 && pageNumber > 1) notFound();

  const ownership = stocks.length ? await getStockDirectoryOwnership(stocks, quarter).catch(() => {
    console.error("Could not load stock directory ownership summaries");
    return null;
  }) : null;
  const selected = ownership?.selected ?? quarter;
  const summaries = ownership?.summaries ?? {};

  const pageHref = (number: number) => researchHref("/stocks", {
    quarter, q: query, page: number > 1 ? String(number) : undefined,
  });
  const pageCount = Math.ceil(total / STOCKS_PER_PAGE);
  const preview = stocks.slice(0, STOCK_PREVIEW_COUNT);
  const additional = stocks.slice(STOCK_PREVIEW_COUNT);
  const clearHref = `${researchHref("/stocks", { quarter })}#stock-list`;
  const matchHeading = `${formatNumber(total)} ${total === 1 ? "match" : "matches"} for “${query}”`;

  return (
    <main>
      <header className={styles.hero}>
        <div className={styles.heroInner}>
          <div>
            <h1>Stocks</h1>
            <p className={styles.intro}>See which tracked investors report holding a stock.</p>
          </div>
          <Form action="/stocks#stock-list" prefetch={false} role="search" aria-label="Search the stock directory" className={styles.form}>
            {quarter && <input type="hidden" name="quarter" value={quarter} />}
            <label htmlFor="stock-search">Find a stock</label>
            <div className={styles.searchControls}>
              <input
                key={query}
                id="stock-search"
                name="q"
                type="search"
                maxLength={100}
                defaultValue={query}
                placeholder="Ticker, company name or CUSIP"
                className={styles.searchInput}
              />
              <button type="submit" className={styles.searchButton}>Search</button>
            </div>
          </Form>
        </div>
      </header>

      <section id="stock-list" tabIndex={-1} className={styles.results} aria-labelledby="stocks-heading">
        <div className={styles.resultsHeader}>
          <div>
            <h2 id="stocks-heading">{query ? matchHeading : "Stock directory"}</h2>
            {selected && <p className={styles.quarter}>Reporting quarter <strong>{quarterLabel(selected)}</strong></p>}
            {stocks.length > 0 && !ownership && <p className={styles.range}>Ownership figures are temporarily unavailable.</p>}
            {total > 0 && (!query || pageCount > 1 || additional.length > 0) && (
              <p className={styles.range}>
                {(pageCount > 1 || additional.length > 0) && (
                  <>
                    {formatNumber(offset + 1)}–
                    <span className={styles.previewEnd}>{formatNumber(offset + preview.length)}</span>
                    {additional.length > 0 && <span className={styles.expandedEnd}>{formatNumber(offset + stocks.length)}</span>}
                    {" of "}
                  </>
                )}
                {formatNumber(total)} {total === 1 ? "stock" : "stocks"}
              </p>
            )}
          </div>
          {query && <Link href={clearHref} className={styles.clear}>Clear search</Link>}
          {pageCount > 1 && (
            <StockPagination pageNumber={pageNumber} pageCount={pageCount} pageHref={pageHref} label="Stock pages above results" />
          )}
        </div>

        <StockResults key={JSON.stringify([query, pageNumber])}>
          {stocks.length === 0 ? (
            <p className={dashboard.emptyState}>
              {query ? "Try a different ticker, company name or CUSIP." : "No stocks are available yet."}
            </p>
          ) : (
            <>
              <StockList stocks={preview} summaries={summaries} quarter={selected} from={pageHref(pageNumber)} />
              {additional.length > 0 && (
                <details className={styles.showMore}>
                  <summary>
                    <span className={styles.whenClosed}>Show more stocks <span className={styles.moreCount}>({formatNumber(additional.length)})</span></span>
                    <span className={styles.whenOpen}>Show fewer stocks</span>
                  </summary>
                  <StockList stocks={additional} summaries={summaries} quarter={selected} from={pageHref(pageNumber)} />
                </details>
              )}
            </>
          )}
        </StockResults>

        {pageCount > 1 && (
          <div className={styles.bottomPager}>
            <StockPagination pageNumber={pageNumber} pageCount={pageCount} pageHref={pageHref} label="Stock pages below results" />
          </div>
        )}
        <details className={`${dashboard.disclosure} ${styles.about}`}>
          <summary>About the stock directory</summary>
          <p className={dashboard.cardSubtitle}>
            Stocks appear here once their CUSIP and ticker have been verified, so holdings can be matched to them.
            Each share class has its own page. Holder counts and values cover confirmed long shares in available filings.
            Coverage can vary by quarter. Activity compares consecutive filings and excludes corporate actions.
            A dash marks unavailable data.
          </p>
        </details>
      </section>
    </main>
  );
}
