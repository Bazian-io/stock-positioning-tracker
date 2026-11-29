import "server-only";
import { cache } from "react";
import { companyName, investorName, stockName } from "./names";
import { load, loadAll, PAGE_SIZE } from "./portfolio-data";
import { identifiesStock, lastQuarterBefore, type Conversion, type CusipPeriod } from "./stock";
import { directoryQuarters, summarizeStock, type StockRowSummary } from "./stock-ownership";
import { readOnlySupabase } from "./supabase";
import type { ComparisonSecurity } from "./portfolio-changes";
import { cacheResearch } from "./research-cache";
export { loadAll } from "./portfolio-data";

// A stock (one share class of one issuer) from the securities and security_identifiers tables.
export type Stock = {
  securityId: string;
  ticker: string; // Current ticker.
  exchange: string; // MIC of the ticker's exchange, e.g. XNAS.
  name: string; // Short name for pages, e.g. "Bank of America".
  companyName: string | null; // Full name from Nasdaq's directory, e.g. "Bank of America Corporation".
  issuerName: string; // As identified from SEC's company list, e.g. "BANK OF AMERICA CORP".
  shareClass: string | null;
  securityType: string;
  cusips: CusipPeriod[];
};

type IdentifierRow = {
  security_id: string;
  identifier_type: "cusip" | "ticker";
  identifier_value: string;
  namespace: string;
  valid_from: string;
  valid_to: string | null;
};
type SecurityRow = { id: string; issuer_name: string; listing_name: string | null; share_class: string | null; security_type: string };
const SECURITY_COLUMNS = "id, issuer_name, listing_name, share_class, security_type";

const IDENTIFIER_COLUMNS = "security_id, identifier_type, identifier_value, namespace, valid_from, valid_to";
const today = () => new Date().toISOString().slice(0, 10);
const validOn = (row: { valid_from: string; valid_to: string | null }, date: string) =>
  row.valid_from <= date && (row.valid_to === null || date < row.valid_to);

// Bound both URL size and concurrency when matching a large portfolio's identifiers.
export async function loadInBatches<T>(values: string[], read: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(values)];
  const batches = Array.from({ length: Math.ceil(unique.length / 150) }, (_, index) => unique.slice(index * 150, (index + 1) * 150));
  const rows: T[] = [];
  for (let index = 0; index < batches.length; index += 4) {
    rows.push(...(await Promise.all(batches.slice(index, index + 4).map(read))).flat());
  }
  return rows;
}

export async function getComparisonSecurities(cusips: string[], extraIds: string[] = []): Promise<ComparisonSecurity[]> {
  const db = readOnlySupabase();
  const matches = await loadInBatches(cusips, (batch) => loadAll<{ security_id: string }>(
    (from, to) => db.from("security_identifiers").select("security_id").eq("identifier_type", "cusip")
      .in("identifier_value", batch).order("id").range(from, to), "comparison identifiers",
  ));
  type ComparisonSecurityRow = {
    id: string; issuer_name: string; listing_name: string | null;
    security_identifiers: Pick<IdentifierRow, "identifier_type" | "identifier_value" | "valid_from" | "valid_to">[];
  };
  // Return the name once per security, with its identifiers nested. The old join repeated
  // the security, its UUID and unused fields on every identifier row in a large portfolio.
  const securities = await loadInBatches([...matches.map((row) => row.security_id), ...extraIds], (batch) => loadAll<ComparisonSecurityRow>(
    (from, to) => db.from("securities")
      .select("id, issuer_name, listing_name, security_identifiers(identifier_type, identifier_value, valid_from, valid_to)")
      .in("id", batch).order("id").order("id", { referencedTable: "security_identifiers" })
      .range(from, to).overrideTypes<ComparisonSecurityRow[], { merge: false }>(), "comparison securities",
  ));
  return securities.map((security) => {
    const rows = security.security_identifiers;
    // A capped embedded list must not be mistaken for a complete identifier history.
    if (rows.length >= PAGE_SIZE) throw new Error("Comparison security identifier history exceeds the response limit");
    return {
      id: security.id,
      name: stockName({ listingName: security.listing_name, issuerName: security.issuer_name }),
      ticker: rows.find((row) => row.identifier_type === "ticker" && validOn(row, today()))?.identifier_value ?? null,
      cusips: rows.filter((row) => row.identifier_type === "cusip")
        .map((row) => ({ cusip: row.identifier_value, validFrom: row.valid_from, validTo: row.valid_to })),
    };
  });
}

// Stocks need a current ticker; their CUSIPs match them to reported holdings.
function toStock(security: SecurityRow, identifiers: IdentifierRow[]): Stock | null {
  const ticker = identifiers.find((row) => row.identifier_type === "ticker" && validOn(row, today()));
  if (!ticker) return null;
  return {
    securityId: security.id,
    ticker: ticker.identifier_value,
    exchange: ticker.namespace,
    name: stockName({ listingName: security.listing_name, issuerName: security.issuer_name }),
    companyName: security.listing_name ? companyName(security.listing_name) : null,
    issuerName: security.issuer_name,
    shareClass: security.share_class,
    securityType: security.security_type,
    cusips: identifiers
      .filter((row) => row.identifier_type === "cusip")
      .map((row) => ({ cusip: row.identifier_value, validFrom: row.valid_from, validTo: row.valid_to })),
  };
}

type TickerRow = IdentifierRow & { securities: SecurityRow };
// Each ticker belongs to one security, so the embedded security is a row, not a list.
type TickerRows = { merge: false };

// Current tickers, one per stock, each with its security.
function currentTickers(count?: "exact") {
  const date = today();
  return readOnlySupabase().from("security_identifiers")
    .select(`${IDENTIFIER_COLUMNS}, securities!inner(${SECURITY_COLUMNS})`, { count })
    .eq("identifier_type", "ticker")
    .lte("valid_from", date)
    .or(`valid_to.is.null,valid_to.gt.${date}`);
}

export const MAX_STOCK_PAGE_SIZE = 100;
type StockSearchRow = [string, string, string, string, string | null, string | null, string];

export type StockPage = { stocks: Stock[]; total: number };

// One page of stocks by ticker, and how many there are. A search finds tickers and company names that
// contain the text, and exact CUSIPs, across all stocks. Matching, counting and paging run in SQL.
export async function getStockPage(search: string, offset: number, limit: number): Promise<StockPage> {
  if (!Number.isInteger(offset) || offset < 0 || offset > 2_147_483_647
    || !Number.isInteger(limit) || limit < 1 || limit > MAX_STOCK_PAGE_SIZE) {
    throw new Error("Stock pagination requires a nonnegative integer offset and page size between 1 and 100");
  }
  const db = readOnlySupabase();
  // Wildcard characters would change what a search matches.
  const text = search.replace(/[%_*\\]/g, "").trim();
  let rows: TickerRow[];
  let total: number;
  if (text === "") {
    const page = await currentTickers("exact")
      .order("identifier_value").order("namespace").order("security_id")
      .range(offset, offset + limit - 1)
      .overrideTypes<TickerRow[], TickerRows>();
    // PGRST103: the offset is past the last stock, e.g. a page number beyond the last page.
    if (page.error?.code === "PGRST103") return { stocks: [], total: 0 };
    if (page.error) throw new Error(`Could not load stocks: ${page.error.message}`);
    rows = page.data;
    total = page.count ?? 0;
  } else {
    const date = today();
    const result = await load<{ total: string; rows: StockSearchRow[] }>(db.rpc("search_stocks", {
      p_search: text, p_offset: offset, p_limit: limit, p_on_date: date,
    }), "stock search");
    if (!result || !/^\d+$/.test(result.total) || !Number.isSafeInteger(Number(result.total))
      || !Array.isArray(result.rows) || result.rows.length !== Math.min(limit, Math.max(0, Number(result.total) - offset))
      || result.rows.some(row => !Array.isArray(row) || row.length !== 7
        || [0, 1, 2, 3, 6].some(index => typeof row[index] !== "string")
        || [4, 5].some(index => row[index] !== null && typeof row[index] !== "string"))
      || new Set(result.rows.map(row => row[0])).size !== result.rows.length) {
      throw new Error("Invalid or incomplete stock search result");
    }
    total = Number(result.total);
    rows = result.rows.map(([id, ticker, namespace, issuer_name, listing_name, share_class, security_type]) => ({
      security_id: id, identifier_type: "ticker", identifier_value: ticker, namespace, valid_from: date, valid_to: null,
      securities: { id, issuer_name, listing_name, share_class, security_type },
    }));
  }
  if (rows.length === 0) return { stocks: [], total };
  const cusips = await loadInBatches(rows.map(row => row.security_id), batch => loadAll<IdentifierRow>(
    (from, to) => db.from("security_identifiers").select(IDENTIFIER_COLUMNS)
      .eq("identifier_type", "cusip").in("security_id", batch).order("id").range(from, to),
    "CUSIPs",
  ));
  const stocks = rows.map((row) => toStock(row.securities, [row, ...cusips.filter((cusip) => cusip.security_id === row.security_id)]));
  return { stocks: stocks.filter((stock): stock is Stock => stock !== null), total };
}

// The stock with this current ticker. Loaded once per request, for both the page and its metadata,
// and kept in the research cache between requests. An unknown ticker is not cached, so a stock
// appears as soon as it is added.
export const getStock = cache(cacheResearch("stock", async (ticker: string): Promise<Stock | null> => {
  const db = readOnlySupabase();
  const matches = await load<IdentifierRow[]>(
    db.from("security_identifiers").select(IDENTIFIER_COLUMNS).eq("identifier_type", "ticker").eq("identifier_value", ticker),
    "ticker",
  );
  const match = matches.find((row) => validOn(row, today()));
  if (!match) return null;
  const [security, identifiers] = await Promise.all([
    load<SecurityRow>(db.from("securities").select(SECURITY_COLUMNS).eq("id", match.security_id).single(), "security"),
    load<IdentifierRow[]>(db.from("security_identifiers").select(IDENTIFIER_COLUMNS).eq("security_id", match.security_id), "security identifiers"),
  ]);
  return toStock(security, identifiers);
}, { cacheable: (stock) => stock !== null }));

// Every current ticker, for the sitemap. Only the ticker column is read.
export const getStockTickers = cacheResearch("stock-tickers", async (): Promise<string[]> => {
  const date = today();
  const rows = await loadAll<{ identifier_value: string }>(
    (from, to) => readOnlySupabase().from("security_identifiers").select("identifier_value")
      .eq("identifier_type", "ticker").lte("valid_from", date).or(`valid_to.is.null,valid_to.gt.${date}`)
      .order("identifier_value").order("id").range(from, to),
    "stock tickers",
  );
  return [...new Set(rows.map((row) => row.identifier_value))];
});

export type StockLink = { ticker: string; name: string };

// Current tickers and names for the reported CUSIPs that identify a stock at this quarter end, for
// linking holdings to stock pages. CUSIPs without a stock are left out.
export async function getStockLinks(cusips: string[], reportPeriod: string): Promise<Record<string, StockLink>> {
  const unique = [...new Set(cusips)];
  if (unique.length === 0) return {};
  const db = readOnlySupabase();
  const matches = (await load<IdentifierRow[]>(
    db.from("security_identifiers").select(IDENTIFIER_COLUMNS).eq("identifier_type", "cusip").in("identifier_value", unique),
    "CUSIP identifiers",
  )).filter((row) => validOn(row, reportPeriod));
  if (matches.length === 0) return {};
  const securityIds = [...new Set(matches.map((row) => row.security_id))];
  const [tickers, securities] = await Promise.all([
    load<IdentifierRow[]>(
      db.from("security_identifiers").select(IDENTIFIER_COLUMNS).eq("identifier_type", "ticker").in("security_id", securityIds),
      "ticker identifiers",
    ),
    load<SecurityRow[]>(db.from("securities").select(SECURITY_COLUMNS).in("id", securityIds), "securities"),
  ]);
  const tickerBySecurity = new Map(tickers.filter((row) => validOn(row, today())).map((row) => [row.security_id, row.identifier_value]));
  return Object.fromEntries(matches.flatMap((row) => {
    const ticker = tickerBySecurity.get(row.security_id);
    const security = securities.find((candidate) => candidate.id === row.security_id);
    if (!ticker || !security) return [];
    return [[row.identifier_value, { ticker, name: stockName({ listingName: security.listing_name, issuerName: security.issuer_name }) }]];
  }));
}

export type StockPosition = {
  investorId: string;
  reportPeriod: string;
  cusip: string;
  positionType: string; // "long", "put" or "call".
  quantityType: string; // "SH" or "PRN".
  shares: number;
  valueUsd: number;
};

export type StockOwnership = {
  investors: { id: string; name: string; slug: string }[];
  // Every quarter each investor reported (quarterly_portfolios), with its total reported value.
  reports: { investorId: string; reportPeriod: string; valueUsd: number; confidentialOmissions: boolean }[];
  positions: StockPosition[];
  // Positions under one of the stock's CUSIPs in a quarter that CUSIP is not recorded for, e.g. before
  // the earliest filing it was first seen in when it was added. They are not counted as the stock.
  unconfirmed: StockPosition[];
  // Corporate actions in which holders of other securities received the stock, and positions in those
  // securities in the quarter before each, to tell shares received from shares bought.
  conversions: Conversion[];
  convertedFrom: StockPosition[];
};

type PositionRow = {
  investor_id: string; report_period: string; reported_cusip: string; position_type: string; quantity_type: string; quantity: string; value_usd: string;
};
const POSITION_COLUMNS = "investor_id, report_period, reported_cusip, position_type, quantity_type, quantity::text, value_usd::text";
const toPosition = (row: PositionRow): StockPosition => ({
  investorId: row.investor_id,
  reportPeriod: row.report_period,
  cusip: row.reported_cusip,
  positionType: row.position_type,
  quantityType: row.quantity_type,
  shares: Number(row.quantity),
  valueUsd: Number(row.value_usd),
});

// Reporting coverage is common to every stock. Keep confidential omissions and all quarters.
const getOwnershipReferences = cacheResearch("ownership-references", async () => {
  const db = readOnlySupabase();
  const [investors, reports] = await Promise.all([
    loadAll<{ id: string; name: string; display_name: string | null; slug: string }>(
      (from, to) => db.from("investors").select("id, name, display_name, slug").order("id").range(from, to), "investors"),
    loadAll<{ investor_id: string; report_period: string; value_usd: string; has_confidential_omissions: boolean }>(
      (from, to) => db.from("quarterly_portfolios")
        .select("investor_id, report_period, value_usd::text, has_confidential_omissions")
        .order("investor_id").order("report_period").range(from, to),
      "quarterly portfolios",
    ),
  ]);
  return {
    investors: investors
      .map((row) => ({ id: row.id, name: investorName({ displayName: row.display_name, name: row.name }), slug: row.slug }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    reports: reports.map((row) => ({
      investorId: row.investor_id,
      reportPeriod: row.report_period,
      valueUsd: Number(row.value_usd),
      confidentialOmissions: row.has_confidential_omissions,
    })),
  };
});

// Every tracked investor's reported positions in the stock, in every quarter. The database selects
// the stock's rows by CUSIP (portfolio_positions), so whole portfolios are never downloaded.
const getStockOwnershipPositions = cacheResearch("stock-ownership-positions", async (stock: Stock): Promise<Omit<StockOwnership, "investors" | "reports">> => {
  const db = readOnlySupabase();
  const cusips = [...new Set(stock.cusips.map((period) => period.cusip))];
  const [positions, conversions] = await Promise.all([
    cusips.length === 0 ? [] : loadAll<PositionRow>(
      (from, to) => db.from("portfolio_positions")
        .select(POSITION_COLUMNS)
        .in("reported_cusip", cusips)
        .order("investor_id").order("report_period").order("reported_cusip").order("position_type").order("quantity_type")
        .range(from, to),
      "positions",
    ),
    load<{ from_cusip: string; shares_per_share: string; effective_date: string; description: string }[]>(
      db.from("security_conversions").select("from_cusip, shares_per_share::text, effective_date, description")
        .eq("security_id", stock.securityId).order("effective_date").order("from_cusip"),
      "conversions",
    ),
  ]);
  // The converted securities' positions in the quarter before each conversion.
  const convertedFrom = conversions.length === 0 ? [] : await loadAll<PositionRow>(
    (from, to) => db.from("portfolio_positions")
      .select(POSITION_COLUMNS)
      .in("reported_cusip", [...new Set(conversions.map((row) => row.from_cusip))])
      .in("report_period", [...new Set(conversions.map((row) => lastQuarterBefore(row.effective_date)))])
      .order("investor_id").order("report_period").order("reported_cusip").order("position_type").order("quantity_type")
      .range(from, to),
    "converted positions",
  );
  const all = positions.map(toPosition);
  const confirmed = (position: StockPosition) => identifiesStock(stock.cusips, position.cusip, position.reportPeriod);
  return {
    positions: all.filter(confirmed),
    unconfirmed: all.filter((position) => !confirmed(position)),
    conversions: conversions.map((row) => ({
      fromCusip: row.from_cusip,
      sharesPerShare: Number(row.shares_per_share),
      effectiveDate: row.effective_date,
      description: row.description,
    })),
    convertedFrom: convertedFrom.map(toPosition),
  };
});

export async function getStockOwnership(stock: Stock): Promise<StockOwnership> {
  // Sibling caches: Next bypasses nested unstable_cache reads during an outer cache fill.
  const [references, positions] = await Promise.all([getOwnershipReferences(), getStockOwnershipPositions(stock)]);
  return { ...references, ...positions };
}

type DirectoryStock = Pick<Stock, "securityId" | "cusips">;
type OwnershipReferences = Pick<StockOwnership, "investors" | "reports">;

// Fetch only long shares for the securities on this page and the four quarters on display.
async function directoryPositions(cusips: string[], periods: string[]): Promise<StockPosition[]> {
  const db = readOnlySupabase();
  const rows = await loadInBatches(cusips, batch => loadAll<PositionRow>(
    (from, to) => db.from("portfolio_positions").select(POSITION_COLUMNS)
      .in("reported_cusip", batch).in("report_period", periods).eq("position_type", "long").eq("quantity_type", "SH")
      .order("investor_id").order("report_period").order("reported_cusip").range(from, to),
    "stock directory positions",
  ));
  return rows.map(toPosition);
}

type DirectoryConversion = {
  security_id: string; from_cusip: string; effective_date: string; shares_per_share: string; description: string;
};

const getDirectorySummaries = cacheResearch("stock-directory-ownership", async (
  stocks: DirectoryStock[], periods: string[], references: OwnershipReferences,
): Promise<Record<string, StockRowSummary>> => {
  const db = readOnlySupabase();
  const previous = periods[periods.length - 2];
  const selected = periods[periods.length - 1];
  const ownCusips = new Set(stocks.flatMap(stock => stock.cusips.map(alias => alias.cusip)));
  const [positions, conversions] = await Promise.all([
    directoryPositions([...ownCusips], periods),
    loadInBatches(stocks.map(stock => stock.securityId), batch => loadAll<DirectoryConversion>(
      (from, to) => db.from("security_conversions").select("security_id, from_cusip, effective_date, shares_per_share::text, description")
        .in("security_id", batch).gt("effective_date", previous).lte("effective_date", selected)
        .order("security_id").order("effective_date").order("from_cusip").range(from, to),
      "stock directory conversions",
    )),
  ]);
  // Most splits use a CUSIP already on the page. Only a conversion from another security
  // needs an additional read, and only its preceding quarter is relevant to this activity.
  const extra = await directoryPositions(conversions.map(row => row.from_cusip).filter(cusip => !ownCusips.has(cusip)), [previous]);
  const priorPositions = [...positions.filter(row => row.reportPeriod === previous), ...extra];
  return Object.fromEntries(stocks.map(stock => {
    const aliases = new Set(stock.cusips.map(alias => alias.cusip));
    const matching = positions.filter(row => aliases.has(row.cusip));
    const actions = conversions.filter(row => row.security_id === stock.securityId);
    const fromCusips = new Set(actions.map(row => row.from_cusip));
    const confirmed = (row: StockPosition) => identifiesStock(stock.cusips, row.cusip, row.reportPeriod);
    return [stock.securityId, summarizeStock(stock, periods, {
      ...references, positions: matching.filter(confirmed), unconfirmed: matching.filter(row => !confirmed(row)),
      conversions: actions.map(row => ({
        fromCusip: row.from_cusip, sharesPerShare: Number(row.shares_per_share),
        effectiveDate: row.effective_date, description: row.description,
      })),
      convertedFrom: priorPositions.filter(row => fromCusips.has(row.cusip)),
    })];
  }));
});

export async function getStockDirectoryOwnership(stocks: Stock[], requested?: string) {
  const { investors, reports } = await getOwnershipReferences();
  const selected = requested ?? reports.reduce<string | undefined>((latest, row) =>
    !latest || row.reportPeriod > latest ? row.reportPeriod : latest, undefined);
  let summaries: Record<string, StockRowSummary> = {};
  if (selected && stocks.length) {
    const periods = directoryQuarters(selected);
    const recent = reports.filter(row => periods.includes(row.reportPeriod));
    if (recent.length) {
      const identities = stocks.map(({ securityId, cusips }) => ({ securityId, cusips }));
      summaries = await getDirectorySummaries(identities, periods, { investors, reports: recent });
    }
  }
  return { selected, summaries };
}
