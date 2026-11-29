import {
  exactShareRatio, holdingSeries, identifiesStock, previousQuarter, quarterChange, receivedInQuarter, uncertainZero,
  type Received, type Unconfirmed,
} from "./stock.ts";
import { stockOverview } from "./stock-overview.ts";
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

  return { series, changeAt };
}

export function directoryQuarters(selected: string): string[] {
  const periods = [selected];
  while (periods.length < 4) periods.unshift(previousQuarter(periods[0]));
  return periods;
}

export function summarizeStock(stock: StockIdentity, periods: string[], ownership: StockOwnership) {
  const { series, changeAt } = stockHoldingHistory(stock, periods, ownership);
  const history = [...series.values()];
  const trend = periods.map((period, index) => {
    const holdings = history.map(investor => investor[index]);
    const identified = stock.cusips.some(alias => identifiesStock([alias], alias.cusip, period));
    const known = holdings.some(holding => holding.state === "held" || (holding.state === "not-held" && !uncertainZero(holding)));
    return { period, count: identified && known ? holdings.filter(holding => holding.state === "held").length : null };
  });
  const index = periods.length - 1;
  const rows = ownership.investors.map(investor => ({
    investor, current: series.get(investor.id)![index], change: changeAt(investor.id, index),
  }));
  const holders = rows.filter(row => row.current.state === "held").sort((a, b) => b.current.valueUsd - a.current.valueUsd);
  const comparable = rows.filter(row => row.change.kind !== "not-comparable").length;
  const count = trend[index].count;
  const counts = stockOverview(rows);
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
