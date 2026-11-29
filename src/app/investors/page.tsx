import type { Metadata } from "next";
import { Link } from "@/components/link";
import { connection } from "next/server";
import styles from "@/components/dashboard/dashboard.module.css";
import { ValueSparkline } from "@/components/dashboard/sparkline";
import { formatNumber, formatPercent, formatUsdCompact, quarterLabel } from "@/lib/portfolio";
import type { InvestorSummary, Segment } from "@/lib/portfolio-data";
import { getInvestorDirectory, type InvestorDirectoryRow } from "@/lib/investor-directory-data";
import { reportingQuarter, researchHref, type ResearchParams } from "@/lib/research";

import { DirectoryGroups, DirectoryRow } from "./directory-controls";
import directory from "./directory.module.css";

export const metadata: Metadata = {
  title: "Investors",
  description: "Institutional investors tracked from their SEC Form 13F filings.",
  alternates: { canonical: "/investors" },
};

// The groups of the table, in order. Investors without a segment are listed last.
const SEGMENTS: { segment: Segment | null; id: string; title: string; detail: string }[] = [
  { segment: "asset_manager", id: "asset-managers", title: "Asset managers", detail: "Index and asset managers that hold thousands of stocks" },
  { segment: "active_manager", id: "active-managers", title: "Active managers", detail: "Concentrated fundamental and activist funds" },
  { segment: "quantitative", id: "quantitative-funds", title: "Quantitative funds", detail: "Systematic funds that trade many stocks" },
  { segment: null, id: "other-investors", title: "Other investors", detail: "Not yet grouped" },
];

// "Q2 2026 · 20 quarters since Q3 2021"
function history(investor: InvestorSummary, period: string | null): string {
  if (!period) return "No quarters imported yet";
  if (!investor.values.some((quarter) => quarter.reportPeriod === period)) return `${quarterLabel(period)} · No report imported`;
  if (investor.quarterCount === 1) return `${quarterLabel(period)} · 1 quarter`;
  return `${quarterLabel(period)} · ${investor.quarterCount} quarters since ${quarterLabel(investor.firstQuarter!)}`;
}

function LargestHolding({ row, from }: { row: InvestorDirectoryRow; from: string }) {
  const largest = row.positions?.largest;
  if (!largest) return "—";
  const { largestStock, investor, period } = row;
  return (
    <>
      {largestStock ? (
        <Link href={researchHref(`/stocks/${encodeURIComponent(largestStock.ticker)}`, { quarter: period ?? undefined, investor: investor.slug, from })}>
          {largestStock.name}
        </Link>
      ) : largest.issuer}
      <span className={directory.concentration}>
        <span className={directory.track} aria-hidden="true">
          <span style={{ width: `${largest.portfolioShare * 100}%` }} />
        </span>
        <span>{formatPercent(largest.portfolioShare)} of reported value</span>
      </span>
    </>
  );
}

const PREVIEW_ROWS = 5;

function InvestorTable({ title, rows, quarter, listHref }: {
  title: string; rows: InvestorDirectoryRow[]; quarter?: string; listHref: string;
}) {
  return (
    <table className={directory.table} role="table">
      <caption className={styles.visuallyHidden}>{title}, {quarter ? quarterLabel(quarter) : "latest reported quarters"}</caption>
      <thead><tr>
        <th scope="col">Investor</th><th scope="col">Reported value</th><th scope="col">Positions</th>
        <th scope="col">Largest holding</th><th scope="col">Trend</th>
      </tr></thead>
      <tbody>
        {rows.map((row) => {
          const { investor, positions, period, valueUsd } = row;
          const rowId = `investor-${investor.slug}`;
          const from = `${listHref}#${rowId}`;
          return (
            <DirectoryRow key={rowId} id={rowId} name={investor.name}
              identity={<>
                <Link href={researchHref(`/investors/${investor.slug}`, { quarter, from })}>{investor.name}</Link>
                <span className={directory.history}>{history(investor, period)}</span>
              </>}
              value={valueUsd === null ? "—" : formatUsdCompact(valueUsd)}
              positions={positions ? formatNumber(positions.total) : "—"}
              holding={<LargestHolding row={row} from={from} />}
              trend={<ValueSparkline values={investor.values} />}
            />
          );
        })}
      </tbody>
    </table>
  );
}

export default async function InvestorsPage({ searchParams }: { searchParams: Promise<ResearchParams> }) {
  // Request-specific navigation surrounds shared directory data, invalidated after imports.
  await connection();
  const quarter = reportingQuarter((await searchParams).quarter);
  const rows = await getInvestorDirectory(quarter ?? null);
  const listHref = researchHref("/investors", { quarter });

  const groups = SEGMENTS.map((group) => ({
    ...group,
    members: rows.filter((row) => row.investor.segment === group.segment)
      .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)),
  })).filter((group) => group.members.length > 0);

  return (
    <main className={directory.page}>
      <header className={directory.hero}>
        <div className={directory.heroInner}>
          <div>
            <p className={directory.source}>SEC Form 13F filings</p>
            <h1>Investors</h1>
            <p className={directory.context}>
              {quarter ? <>Reports for {quarterLabel(quarter)} <span aria-hidden="true">·</span> <Link href="/investors">Use latest quarters</Link></>
                : "Latest reported quarter for each investor"}
            </p>
            {quarter && <p className={directory.reportNote}>Missing reports are marked as unavailable.</p>}
          </div>
          <Link href={researchHref("/compare", { quarter, from: listHref })} className={directory.compare}>
            Compare investors <span aria-hidden="true">→</span>
          </Link>
        </div>
      </header>

      <section className={directory.content} aria-labelledby="tracked-investors">
        <div className={directory.sectionHeader}>
          <h2 id="tracked-investors">Tracked investors</h2>
          <span>{formatNumber(rows.length)} {rows.length === 1 ? "investor" : "investors"}</span>
        </div>
        {rows.length === 0 ? (
          <p className={styles.cardSubtitle}>No investors have been imported yet.</p>
        ) : (
          <DirectoryGroups groups={groups.map(({ id, title, members }) => ({ id, title, count: members.length }))}>
            {groups.map(({ id, title, detail, members }) => (
              <section key={id} id={id} data-investor-group="" tabIndex={-1} aria-labelledby={`${id}-title`} className={directory.group}>
                <h3 id={`${id}-title`}>{title}</h3>
                <p className={directory.groupDetail}>{detail}</p>
                <InvestorTable title={title} rows={members.slice(0, PREVIEW_ROWS)} quarter={quarter} listHref={listHref} />
                {members.length > PREVIEW_ROWS && (
                  <details className={directory.more}>
                    <summary>
                      <span className={directory.moreAction}>
                        <span className={directory.whenClosed}>Show more</span>
                        <span className={directory.whenOpen}>Show fewer</span>
                        <span className={directory.chevron} aria-hidden="true" />
                      </span>
                      <span className={directory.shownCount}>
                        <span className={directory.whenClosed}>{PREVIEW_ROWS}</span>
                        <span className={directory.whenOpen}>{formatNumber(members.length)}</span>
                        {" of "}{formatNumber(members.length)} investors
                      </span>
                    </summary>
                    <InvestorTable title={`${title}, additional investors`} rows={members.slice(PREVIEW_ROWS)} quarter={quarter} listHref={listHref} />
                  </details>
                )}
              </section>
            ))}
          </DirectoryGroups>
        )}
        <details className={styles.disclosure}>
          <summary>About reported values &amp; trends</summary>
          <p className={styles.cardSubtitle}>
            Reported value is the market value of the 13F securities in {quarter ? "the selected quarter" : "each investor’s latest reported quarter"},
            not an investment return. The trend shows reported value by quarter, each on its own scale.
          </p>
        </details>
      </section>
    </main>
  );
}
