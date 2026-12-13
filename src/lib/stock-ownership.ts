import {
  exactShareRatio, holdingSeries, identifiesStock, previousQuarter, quarterChange, receivedInQuarter, uncertainZero,
  type Received, type Unconfirmed,
} from "./stock.ts";
import { portfolioShare } from "./portfolio.ts";
import { matchesStockFilter, stockOverview, type OverviewRow, type StockFilter } from "./stock-overview.ts";
import type { Stock, StockOwnership, StockPosition } from "./stock-data";

type StockIdentity = Pick<Stock, "cusips">;

export function stockHoldingHistory(stock: StockIdentity, quarters: string[], ownership: StockOwnership) {
  const { investors, reports, positions, unconfirmed, conversions, convertedFrom } = ownership;
  // Each investor's holding in every quarter: shares held long, separate from options.
  const series = new Map(investors.map((investor) => {
    const longShares = (position: StockPosition) =>
      position.investorId === investor.id && position.positionType === "long" && position.quantityType === "SH";
    const shares = new Map<string, { shares: number; valueUsd: number }>();
    for (const position of positions.filter(longShares)) {
      const total = shares.get(position.reportPeriod) ?? { shares: 0, valueUsd: 0 };
      shares.set(position.reportPeriod, { shares: total.shares + position.shares, valueUsd: total.valueUsd + position.valueUsd });
    }
    const unclear = new Map<string, Unconfirmed>();
    for (const position of unconfirmed.filter(longShares)) {
      const total = unclear.get(position.reportPeriod)?.shares ?? 0;
      unclear.set(position.reportPeriod, { cusip: position.cusip, shares: total + position.shares });
    }
    // Shares received in corporate actions, from the investor's holdings of the converted securities.
    const received = new Map<string, Received>();
    for (const quarter of quarters) {
      const heldBefore = new Map<string, number>();
      for (const position of convertedFrom.filter(longShares).filter((row) => row.reportPeriod === previousQuarter(quarter))) {
        heldBefore.set(position.cusip, (heldBefore.get(position.cusip) ?? 0) + position.shares);
      }
      // The stock's own CUSIPs in the quarter before: converting those is a split.
      const ownCusips = stock.cusips.filter((period) => identifiesStock(stock.cusips, period.cusip, previousQuarter(quarter))).map((period) => period.cusip);
      const receivedThen = receivedInQuarter(conversions, heldBefore, quarter, ownCusips);
      if (receivedThen) received.set(quarter, receivedThen);
    }
    const reported = new Map(reports.filter((report) => report.investorId === investor.id).map((report) => [report.reportPeriod, report]));
    return [investor.id, holdingSeries(quarters, reported, shares, unclear, received)];
  }));

  // An investor's change in the quarter at this position, with other investors' exact share ratios for
  // the same quarter, which confirm a reverse split.
  const changeAt = (investorId: string, position: number) => {
    const holdings = series.get(investorId) ?? [];
    const confirmingRatios = investors.filter((other) => other.id !== investorId).flatMap((other) => {
      const theirs = series.get(other.id) ?? [];
      const ratio = position > 0 ? exactShareRatio(theirs[position - 1], theirs[position]) : null;
      return ratio === null ? [] : [ratio];
    });
    return quarterChange(holdings[position], holdings[position - 1], confirmingRatios);
  };

  function quarterRows(index: number) {
    return investors.map((investor) => {
      const holdings = series.get(investor.id)!;
      return { investor, current: holdings[index], previous: holdings[index - 1], change: changeAt(investor.id, index) };
    });
  }

  return { series, changeAt, quarterRows };
}

export function directoryQuarters(selected: string): string[] {
  const periods = [selected];
  while (periods.length < 4) periods.unshift(previousQuarter(periods[0]));
  return periods;
}

function ownershipCounts<T extends OverviewRow>(rows: T[]) {
  const holders = rows.filter(row => row.current.state === "held").sort((a, b) => b.current.valueUsd - a.current.valueUsd);
  const comparable = rows.filter(row => row.change.kind !== "not-comparable").length;
  return { holders, comparable, counts: stockOverview(rows) };
}

export function summarizeStock(stock: StockIdentity, periods: string[], ownership: StockOwnership) {
  const { series, quarterRows } = stockHoldingHistory(stock, periods, ownership);
  const history = [...series.values()];
  const trend = periods.map((period, index) => {
    const holdings = history.map(investor => investor[index]);
    const identified = stock.cusips.some(alias => identifiesStock([alias], alias.cusip, period));
    const known = holdings.some(holding => holding.state === "held" || (holding.state === "not-held" && !uncertainZero(holding)));
    return { period, count: identified && known ? holdings.filter(holding => holding.state === "held").length : null };
  });
  const index = periods.length - 1;
  const { holders, comparable, counts } = ownershipCounts(quarterRows(index));
  const count = trend[index].count;
  const largest = holders[0];
  return {
    count, trend,
    valueUsd: count === null ? null : holders.reduce((total, row) => total + row.current.valueUsd, 0),
    largest: largest ? { name: largest.investor.name, valueUsd: largest.current.valueUsd } : null,
    activity: comparable && count !== null && trend[index - 1].count !== null ? {
      opened: counts.opened, added: counts.increased, trimmed: counts.decreased, exited: counts.closed,
    } : null,
  };
}

export type StockRowSummary = ReturnType<typeof summarizeStock>;

export type StockDashboardSelection = {
  filter: StockFilter;
  quarter?: string | string[];
  investor?: string | string[];
};

export function stockDashboard(stock: StockIdentity, ownership: StockOwnership, selection: StockDashboardSelection) {
  const { filter, quarter: requestedQuarter, investor: requestedInvestor } = selection;
  const { investors, reports, positions } = ownership;
  const quarters = [...new Set(reports.map((report) => report.reportPeriod))].sort();
  const latest = quarters.at(-1);
  const selected = requestedQuarter === undefined ? latest : quarters.find((quarter) => quarter === requestedQuarter);
  if (!latest || !selected) return null;

  const { series, changeAt, quarterRows } = stockHoldingHistory(stock, quarters, ownership);
  const rows = quarterRows(quarters.indexOf(selected)).map((row) => {
    const portfolio = reports.find((report) => report.investorId === row.investor.id && report.reportPeriod === selected);
    return {
      ...row,
      portfolioShare: portfolioShare(row.current.valueUsd, portfolio?.valueUsd ?? 0),
      options: positions.filter((position) => position.investorId === row.investor.id && position.reportPeriod === selected && position.positionType !== "long"),
    };
  });
  const { holders, comparable, counts } = ownershipCounts(rows);
  // Current-quarter facts remain countable even when no share changes can be compared.
  const dashboardCounts = comparable > 0 ? counts : {
    ...counts, increased: null, decreased: null, opened: null, closed: null, unchanged: null, "corporate-action": null,
  };
  const visible = rows.filter((row) => matchesStockFilter(row, filter));
  const visibleHolders = holders.filter((row) => matchesStockFilter(row, filter));
  // Investors that held none in either quarter are listed by name in one line; those that closed a
  // position, or whose zero is uncertain, keep a row.
  const notHeldEither = filter === "all" ? visible.filter((row) => row.change.kind === "not-held" && !uncertainZero(row.current) && row.options.length === 0) : [];
  const notHeld = visible.filter((row) => row.current.state === "not-held" && !uncertainZero(row.current) && !notHeldEither.includes(row));
  const unclear = visible.filter((row) => row.current.state === "unclear" || uncertainZero(row.current));
  const noReport = visible.filter((row) => row.current.state === "no-report");
  const previousReports = reports.filter((report) => report.reportPeriod === previousQuarter(selected)).length;

  // The investor shown in the chart: chosen in the URL, otherwise the holder with the most reported quarters
  // (the larger holder on a tie), so the chart shows the longest history.
  const charted = investors.filter((investor) => series.get(investor.id)?.some((holding) => holding.state === "held"));
  const reportedQuarters = (investorId: string) => series.get(investorId)?.filter((holding) => holding.state !== "no-report").length ?? 0;
  const candidates = holders.length > 0 ? holders.map((row) => row.investor) : charted;
  const longestHistory = [...candidates].sort((a, b) => reportedQuarters(b.id) - reportedQuarters(a.id))[0];
  const chartInvestor = charted.find((investor) => investor.slug === requestedInvestor) ?? longestHistory;
  const chartSeries = chartInvestor ? series.get(chartInvestor.id)!.map((holding, i) => ({
    holding, change: changeAt(chartInvestor.id, i),
  })) : [];
  return {
    quarters, latest, selected, counts: dashboardCounts, comparable, previousReports, currentReports: rows.length - counts["no-report"],
    visibleCount: visible.length, visibleHolders, notHeldEither, notHeld, unclear, noReport, charted, chartInvestor, chartSeries,
  };
}
