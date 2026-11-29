import "server-only";
import { cache } from "react";
import { investorName } from "./names";
import { POSITION_SORTS, secFilingUrl, type Position, type PositionSort } from "./portfolio";
import { readOnlySupabase } from "./supabase";
import { cacheResearch } from "./research-cache";

export type Segment = "asset_manager" | "active_manager" | "quantitative";

export type Investor = {
  id: string;
  name: string; // Short display name, or the name as filed when none is recorded.
  filedName: string; // As filed with the SEC.
  cik: string;
  slug: string; // Permanent URL name: /investors/[slug].
  segment: Segment | null;
};

type InvestorRow = { id: string; name: string; display_name: string | null; cik: string; slug: string; segment: Segment | null };
const INVESTOR_COLUMNS = "id, name, display_name, cik, slug, segment";
const toInvestor = (row: InvestorRow): Investor => ({
  id: row.id,
  name: investorName({ displayName: row.display_name, name: row.name }),
  filedName: row.name,
  cik: row.cik,
  slug: row.slug,
  segment: row.segment,
});

export type QuarterSummary = {
  reportPeriod: string;
  valueUsd: number;
  holdingRowCount: number;
  filingCount: number;
  amended: boolean; // The quarter has at least one 13F-HR/A amendment.
  confidentialOmissions: boolean;
};

export type QuarterFiling = {
  accessionNumber: string;
  formType: string;
  amendmentType: "none" | "restatement" | "new_holdings";
  amendmentNumber: number;
  filedAt: string;
  counted: boolean; // Part of the reported holdings; false when a later restatement replaced it.
  secUrl: string;
};

export const PAGE_SIZE = 1000; // Supabase's default maximum rows per response.

// supabase-js reports failures in the result instead of throwing.
export async function load<T>(request: PromiseLike<{ data: T | null; error: { message: string } | null }>, what: string) {
  const { data, error } = await request;
  if (error) throw new Error(`Could not load ${what}: ${error.message}`);
  return data as T;
}

// Every page of a query whose results can exceed one response.
export async function loadAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const data = await load<T[]>(page(from, from + PAGE_SIZE - 1), what);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

// Loaded once per request, for both the page and its metadata, and kept in the research cache
// between requests. An unknown slug is not cached, so an investor appears as soon as it is added.
export const getInvestorBySlug = cache(cacheResearch("investor", async (slug: string): Promise<Investor | null> => {
  const row = await load<InvestorRow | null>(
    readOnlySupabase().from("investors").select(INVESTOR_COLUMNS).eq("slug", slug).maybeSingle(),
    "investor",
  );
  return row ? toInvestor(row) : null;
}, { cacheable: (investor) => investor !== null }));

export type InvestorSummary = Investor & {
  quarterCount: number;
  firstQuarter: string | null; // Report periods; null when no quarter has been imported yet.
  latestQuarter: string | null;
  latestValueUsd: number | null;
  values: { reportPeriod: string; valueUsd: number }[]; // Every reported quarter's value, oldest first.
};

// Every investor in the database, by name, with the quarters it has reported (quarterly_portfolios).
export const getInvestorSummaries = cacheResearch("investor-summaries", async (): Promise<InvestorSummary[]> => {
  const db = readOnlySupabase();
  const investors = (await load<InvestorRow[]>(db.from("investors").select(INVESTOR_COLUMNS), "investors"))
    .map(toInvestor).sort((a, b) => a.name.localeCompare(b.name));
  const quarters: { investor_id: string; report_period: string; value_usd: string }[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await load<typeof quarters>(
      db.from("quarterly_portfolios")
        .select("investor_id, report_period, value_usd::text")
        .order("investor_id")
        .order("report_period")
        .range(from, from + PAGE_SIZE - 1),
      "quarterly portfolios",
    );
    quarters.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return investors.map((investor) => {
    const reported = quarters.filter((quarter) => quarter.investor_id === investor.id); // Oldest first.
    const latest = reported.at(-1);
    return {
      ...investor,
      quarterCount: reported.length,
      firstQuarter: reported[0]?.report_period ?? null,
      latestQuarter: latest?.report_period ?? null,
      latestValueUsd: latest ? Number(latest.value_usd) : null,
      values: reported.map((quarter) => ({ reportPeriod: quarter.report_period, valueUsd: Number(quarter.value_usd) })),
    };
  });
});

// One row per quarter from the quarterly_portfolios research view, oldest first. Each value
// already applies amendments: the latest original or restatement plus later new holdings.
export const getQuarterSummaries = cacheResearch("quarter-summaries", async (investorId: string): Promise<QuarterSummary[]> => {
  const db = readOnlySupabase();
  const [rows, amendments] = await Promise.all([
    loadAll<{
      report_period: string;
      value_usd: string;
      holding_row_count: number;
      source_filing_count: number;
      has_confidential_omissions: boolean;
    }>((from, to) =>
      db.from("quarterly_portfolios")
        .select("report_period, value_usd::text, holding_row_count, source_filing_count, has_confidential_omissions")
        .eq("investor_id", investorId)
        .order("report_period").range(from, to),
      "quarterly portfolios",
    ),
    loadAll<{ report_period: string }>((from, to) =>
      db.from("filings").select("report_period").eq("investor_id", investorId).eq("form_type", "13F-HR/A").order("id").range(from, to),
      "amendments",
    ),
  ]);
  const amendedPeriods = new Set(amendments.map((row) => row.report_period));
  return rows.map((row) => ({
    reportPeriod: row.report_period,
    valueUsd: Number(row.value_usd),
    holdingRowCount: Number(row.holding_row_count),
    filingCount: Number(row.source_filing_count),
    amended: amendedPeriods.has(row.report_period),
    confidentialOmissions: row.has_confidential_omissions,
  }));
});

export type PositionPage = {
  positions: Position[]; // The requested page, in the selected order.
  total: number; // Positions in the quarter.
  matching: number; // Positions matching the search, before pagination.
  largest: Position | null;
};

type PositionRow = {
  reported_cusip: string | null;
  reported_issuer: string;
  reported_class: string | null;
  quantity: string;
  quantity_type: string;
  position_type: string;
  value_usd: string;
  holding_row_count: number;
};

// Part of a quarter's positions from the portfolio_positions research view. The
// database combines the filing rows, so only the positions shown are downloaded, even for filers
// with tens of thousands of rows. quarterValueUsd is the quarter's total reported value.
export async function getPositions(
  investorId: string,
  reportPeriod: string,
  quarterValueUsd: number,
  offset: number,
  limit: number,
  options: { search?: string; sort?: PositionSort; cusips?: string[] } = {},
): Promise<PositionPage> {
  const db = readOnlySupabase();
  const sort = POSITION_SORTS.find((candidate) => candidate.value === options.sort) ?? POSITION_SORTS[0];
  const search = options.search?.replace(/[%_*\\]/g, "").trim() ?? "";
  const query = (from: number, to: number, unfiltered = false) => {
    let request = db.from("portfolio_positions")
      .select(
        "reported_cusip, reported_issuer, reported_class, quantity::text, quantity_type, position_type, value_usd::text, holding_row_count",
        { count: "exact" },
      )
      .eq("investor_id", investorId)
      .eq("report_period", reportPeriod);
    if (search && !unfiltered) {
      // Quote the pattern so punctuation cannot become PostgREST filter syntax.
      const pattern = JSON.stringify(`*${search}*`);
      const filters = [`reported_issuer.ilike.${pattern}`, `reported_cusip.ilike.${pattern}`];
      if (options.cusips?.length) filters.push(`reported_cusip.in.(${options.cusips.map((cusip) => JSON.stringify(cusip)).join(",")})`);
      request = request.or(filters.join(","));
    }
    const order = unfiltered ? POSITION_SORTS[0] : sort;
    request = request.order(order.column, { ascending: order.ascending });
    // A complete, stable tie order keeps adjacent pages from overlapping.
    if (order.column !== "value_usd") request = request.order("value_usd", { ascending: false });
    if (order.column !== "reported_issuer") request = request.order("reported_issuer");
    return request
      .order("reported_cusip")
      .order("reported_class")
      .order("position_type")
      .order("quantity_type")
      .range(from, to);
  };
  // The summary and share bars always use the full portfolio, even for an empty search.
  const [page, top] = await Promise.all([
    query(offset, offset + limit - 1),
    offset > 0 || search || sort !== POSITION_SORTS[0] ? query(0, 0, true) : null,
  ]);
  if (top?.error) throw new Error(`Could not load portfolio summary: ${top.error.message}`);
  // PGRST103: the offset is past the last position, e.g. a page number beyond the last page.
  if (page.error?.code === "PGRST103") return { positions: [], total: top?.count ?? 0, matching: 0, largest: null };
  if (page.error) throw new Error(`Could not load positions: ${page.error.message}`);
  const toPosition = (row: PositionRow): Position => ({
    cusip: row.reported_cusip,
    issuer: row.reported_issuer,
    titleOfClass: row.reported_class,
    shares: Number(row.quantity),
    quantityType: row.quantity_type,
    positionType: row.position_type,
    valueUsd: Number(row.value_usd),
    rowCount: Number(row.holding_row_count),
    portfolioShare: quarterValueUsd > 0 ? Number(row.value_usd) / quarterValueUsd : 0,
  });
  const positions = ((page.data ?? []) as PositionRow[]).map(toPosition);
  const largest = top ? ((top.data ?? []) as PositionRow[]).map(toPosition)[0] : positions[0];
  return { positions, total: top?.count ?? page.count ?? positions.length, matching: page.count ?? positions.length, largest: largest ?? null };
}

// The SEC filings stored for one quarter, marking which ones the reported holdings use.
const getQuarterFilingRows = cacheResearch("quarter-filings", async (investorId: string, reportPeriod: string) => {
  const db = readOnlySupabase();
  const [filings, counted] = await Promise.all([
    loadAll<{
      id: string;
      accession_number: string;
      form_type: string;
      amendment_type: QuarterFiling["amendmentType"];
      amendment_number: number;
      filed_at: string;
      source_url: string;
    }>((from, to) =>
      db.from("filings")
        .select("id, accession_number, form_type, amendment_type, amendment_number, filed_at, source_url")
        .eq("investor_id", investorId)
        .eq("report_period", reportPeriod)
        .order("filed_at").order("id").range(from, to),
      "filings",
    ),
    loadAll<{ filing_id: string }>((from, to) =>
      db.from("portfolio_filings").select("filing_id").eq("investor_id", investorId).eq("report_period", reportPeriod).order("filing_id").range(from, to),
      "portfolio filings",
    ),
  ]);
  return { filings, counted };
});

export async function getQuarterFilings(investor: Investor, reportPeriod: string): Promise<QuarterFiling[]> {
  const { filings, counted } = await getQuarterFilingRows(investor.id, reportPeriod);
  const countedIds = new Set(counted.map((row) => row.filing_id));
  return filings.map((filing) => ({
    accessionNumber: filing.accession_number,
    formType: filing.form_type,
    amendmentType: filing.amendment_type,
    amendmentNumber: filing.amendment_number,
    filedAt: filing.filed_at,
    counted: countedIds.has(filing.id),
    // Listed on EDGAR under the CIK that filed it, which can be one of the investor's earlier CIKs.
    secUrl: secFilingUrl(/\/edgar\/data\/(\d+)\//.exec(filing.source_url)?.[1] ?? investor.cik, filing.accession_number),
  }));
}
