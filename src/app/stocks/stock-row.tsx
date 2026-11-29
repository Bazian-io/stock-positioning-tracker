import { Link } from "@/components/link";
import { formatUsdCompact, quarterLabel } from "@/lib/portfolio";
import { researchHref } from "@/lib/research";
import { EXCHANGE_NAMES } from "@/lib/stock";
import type { Stock } from "@/lib/stock-data";
import type { StockRowSummary } from "@/lib/stock-ownership";
import styles from "./stocks.module.css";

type Trend = StockRowSummary["trend"];

function HolderTrend({ trend }: { trend: Trend }) {
  const counts = trend.flatMap(point => point.count === null ? [] : [point.count]);
  if (!counts.length) return <span>—</span>;
  const low = Math.min(...counts);
  const high = Math.max(...counts);
  const points = trend.map(({ count }, index) => count === null ? null : {
    x: 4 + index * 23, y: high === low ? 12 : 21 - (count - low) / (high - low) * 18,
  });
  const description = trend.map(({ period, count }) => `${quarterLabel(period)}: ${count ?? "unavailable"}`).join(", ");
  return (
    <svg className={styles.spark} width="77" height="24" viewBox="0 0 77 24" role="img" aria-label={description}>
      <title>{description}</title>
      {points.map((point, index) => {
        if (!point) return null;
        const last = points[index - 1];
        return (
          <g key={trend[index].period}>
            {last && <line x1={last.x} y1={last.y} x2={point.x} y2={point.y} />}
            <circle cx={point.x} cy={point.y} r={index === points.length - 1 ? 3 : 2} />
          </g>
        );
      })}
    </svg>
  );
}

export function StockRow({ stock, summary, quarter, from }: {
  stock: Stock; summary?: StockRowSummary; quarter?: string; from: string;
}) {
  const id = `stock-${stock.ticker}`;
  const exchange = EXCHANGE_NAMES[stock.exchange] ?? stock.exchange;
  const cusips = stock.cusips.filter(period => period.validTo === null).map(period => period.cusip).join(", ");
  const activity = summary?.activity;
  return (
    <li id={id} className={styles.scrollRow} data-stock-row="">
      <div className={styles.stockRow}>
        <Link href={researchHref(`/stocks/${encodeURIComponent(stock.ticker)}`, { quarter, from: `${from}#${id}` })}
          className={styles.stockLink}>
          <span className={styles.ticker}>{stock.ticker}</span>
          <span className={styles.stockIdentity}>
            <span className={styles.company}>{stock.name}</span>
            <span className={styles.stockMeta}>{[stock.shareClass, exchange].filter(Boolean).join(" · ")}</span>
          </span>
          <span className={styles.metrics}>
            <span className={styles.metric}>Tracked holders<strong>{summary?.count ?? "—"}</strong></span>
            <span className={styles.metric}>Reported value<strong>{summary?.valueUsd != null ? formatUsdCompact(summary.valueUsd) : "—"}</strong></span>
            <span className={styles.trend}>Holders · 4 quarters{summary ? <HolderTrend trend={summary.trend} /> : <span>—</span>}</span>
          </span>
          <span className={styles.viewHolders}><span>View holders</span><span className={styles.arrow} aria-hidden="true">→</span></span>
        </Link>
        <details className={styles.identifiers}>
          <summary aria-label={`Details for ${stock.ticker}`} aria-describedby={`${id}-activity`}>
            <span className={styles.activity} id={`${id}-activity`}>
              <span className={styles.activityLabel}>Quarterly activity</span>
              {activity ? Object.entries(activity).map(([label, count]) => (
                <span key={label} data-active={count > 0}><b>{count}</b> {label}</span>
              )) : <span>Comparison unavailable</span>}
            </span>
            <span className={styles.detailsLabel}>Details</span>
          </summary>
          <div className={styles.identifierBody}>
            <div className={styles.detailGrid}>
              <div>
                <span>Tracked holders by quarter</span>
                {summary ? <ol className={styles.history}>{summary.trend.map(({ period, count }) => (
                  <li key={period}><span>{quarterLabel(period)}</span><strong>{count ?? "—"}</strong></li>
                ))}</ol> : <strong>Unavailable</strong>}
              </div>
              <div>
                <span>Largest reported holder</span>
                <strong>{summary?.largest ? `${summary.largest.name} · ${formatUsdCompact(summary.largest.valueUsd)}`
                  : summary?.count === 0 ? "No reported holders" : "Unavailable"}</strong>
              </div>
              <div><span>CUSIP</span><strong>{cusips || "—"}</strong></div>
            </div>
          </div>
        </details>
      </div>
    </li>
  );
}
