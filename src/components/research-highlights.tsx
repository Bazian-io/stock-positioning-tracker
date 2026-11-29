import type { ReactNode } from "react";
import { Link } from "@/components/link";
import { QuarterSelect } from "@/components/dashboard/quarter-navigation";
import { describeChange } from "@/lib/change-description";
import { formatNumber, formatPercent, quarterLabel } from "@/lib/portfolio";
import { researchHref, type ResearchHighlight } from "@/lib/research";
import { getHighlights } from "@/lib/research-highlights-data";
import { previousQuarter } from "@/lib/stock";
import dashboard from "./dashboard/dashboard.module.css";
import { HighlightGrid } from "./highlight-grid";
import { QuarterFade } from "./quarter-fade";
import styles from "./research.module.css";

function FeaturePanel({ children, selector }: { children: ReactNode; selector?: ReactNode }) {
  return (
    <section className={styles.feature} aria-labelledby="research-updates">
      <div className={styles.featureHeader}>
        <h2 id="research-updates">Largest change in portfolio weight</h2>
        {selector}
      </div>
      {children}
    </section>
  );
}

export function ResearchHighlightsLoading() {
  return <FeaturePanel><p role="status" className={dashboard.note}>Comparing active managers’ reported holdings…</p></FeaturePanel>;
}

function WeightChart({ before, after, priorLabel, label }: { before: number; after: number; priorLabel: string; label: string }) {
  // Use a shared, labelled scale rounded up to the next ten percentage points.
  const scale = Math.max(1, Math.ceil(Math.max(before, after) * 10)) / 10;
  return (
    <figure className={styles.chart}>
      <figcaption>Portfolio weight</figcaption>
      {[{ label: priorLabel, value: before }, { label, value: after }].map((point) => (
        <div key={point.label} className={styles.barRow}>
          <span>{point.label}</span>
          <span className={styles.track} aria-hidden="true">
            <span className={styles.bar} style={{ width: `${point.value / scale * 100}%` }} />
          </span>
          <strong>{formatPercent(point.value)}</strong>
        </div>
      ))}
      <div className={styles.scale}>Bar scale 0%–{formatPercent(scale)}</div>
    </figure>
  );
}

function Highlight({ highlight, period, priorLabel, featured = false }: {
  highlight: ResearchHighlight; period: string; priorLabel: string; featured?: boolean;
}) {
  const { investor, position } = highlight;
  const from = `${researchHref("/", { quarter: period })}#research-updates`;
  const investorHref = `${researchHref(`/investors/${investor.slug}`, { quarter: period, from })}#changes`;
  const stockHref = position.ticker ? researchHref(`/stocks/${encodeURIComponent(position.ticker)}`, { quarter: period, investor: investor.slug, from }) : investorHref;
  const { label, detail } = describeChange(position.change);
  const before = position.previousWeight!;
  const after = position.currentWeight!;
  return (
    <article className={featured ? styles.lead : styles.highlight} data-highlight-kind={position.change.kind}>
      <div className={styles.identity}>
        <Link className={styles.manager} href={investorHref}>{investor.name}</Link>
        <h3><Link href={stockHref}>{position.name}{position.ticker && <span className={styles.ticker}>{position.ticker}</span>}</Link></h3>
      </div>
      <p className={styles.change}>
        <strong>{label}</strong>{detail && <span>{detail}</span>}
      </p>
      {featured ? <>
        <WeightChart before={before} after={after} priorLabel={priorLabel} label={quarterLabel(period)} />
        <Link href={investorHref} className={styles.explore}>Explore manager&apos;s changes <span aria-hidden="true">→</span></Link>
      </> : (
        <div className={styles.rowEnd}>
          <span className={styles.weight}><span className={styles.weightLabel}>Portfolio weight </span>{formatPercent(before)} <span aria-hidden="true">→</span><span className={styles.srOnly}> to </span> {formatPercent(after)}</span>
          <Link className={styles.rowLink} href={investorHref} aria-label={`Explore ${investor.name}’s changes`}><span aria-hidden="true">→</span></Link>
        </div>
      )}
    </article>
  );
}

export async function ResearchHighlights({ quarter }: { quarter?: string }) {
  let overview: Awaited<ReturnType<typeof getHighlights>>;
  try {
    overview = await getHighlights(quarter);
  } catch {
    return (
      <FeaturePanel>
        <p className={dashboard.note} role="alert">Highlights couldn&apos;t be loaded. <a href={researchHref("/", { quarter })}>Try again</a>.</p>
      </FeaturePanel>
    );
  }
  const { period, periods, highlights, compared, failed, eligible, total } = overview;
  if (!period) return <FeaturePanel><p className={dashboard.note}>No reporting quarters have been imported yet.</p></FeaturePanel>;
  const priorLabel = quarterLabel(previousQuarter(period));
  const label = quarterLabel(period);
  const [featured, ...remaining] = highlights;
  const quarters = [
    ...(!periods.includes(period) ? [{ value: period, label: `${label} (no reports)` }] : []),
    ...periods.map((value, index) => ({ value, label: `${quarterLabel(value)}${index === 0 ? " (latest)" : ""}` })),
  ];
  return (
    <>
      <FeaturePanel selector={<QuarterSelect selected={period} quarters={quarters} />}>
        <QuarterFade period={period}>
          {featured ? <Highlight highlight={featured} period={period} priorLabel={priorLabel} featured /> : (
            <p className={dashboard.note}>{compared === 0 ? "No complete comparisons are available for these quarters." : "No qualifying share-position changes in the available comparisons."}</p>
          )}
        </QuarterFade>
      </FeaturePanel>
      <section className={styles.reports} aria-labelledby="other-changes">
        <h2 id="other-changes">{remaining.length ? "More reported changes" : "Comparison coverage"}</h2>
        <QuarterFade period={period}>
          <p className={styles.period}>Active managers <span aria-hidden="true">·</span> {priorLabel} → {label}</p>
          {remaining.length > 0 && <>
            <div className={styles.columnLabels} aria-hidden="true"><span>Manager / stock</span><span>Reported change</span><span>Portfolio weight</span></div>
            <HighlightGrid className={styles.highlights}>
              {remaining.map((highlight) => <Highlight key={highlight.investor.id} highlight={highlight} period={period} priorLabel={priorLabel} />)}
            </HighlightGrid>
          </>}
          <p className={styles.coverage}>
            {formatNumber(compared)} of {formatNumber(total)} active managers compared.
            {eligible < total && <> {formatNumber(total - eligible)} {total - eligible === 1 ? "manager lacks" : "managers lack"} a report for one or both quarters.</>}
            {failed > 0 && <> Comparisons for {formatNumber(failed)} {failed === 1 ? "manager" : "managers"} couldn&apos;t be loaded.</>}
            {" "}One change per manager, ranked by the shift in portfolio weight.
          </p>
        </QuarterFade>
        <details className={dashboard.disclosure}>
          <summary>How highlights are selected</summary>
          <p className={dashboard.cardSubtitle}>
            Up to six changes, using consecutive imported reports for active managers. Each manager&apos;s largest absolute
            shift in portfolio weight among new, increased, reduced or closed long share positions is considered.
            Weights use the full reported 13F value and reflect both holdings and prices. Corporate actions and uncertain
            comparisons are excluded. These are quarter-end disclosures, not proof of trades.
          </p>
        </details>
      </section>
    </>
  );
}
