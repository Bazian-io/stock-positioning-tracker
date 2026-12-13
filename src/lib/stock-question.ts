import { reportingQuarter, researchHref } from "./research.ts";
import { quarterLabel } from "./portfolio.ts";
import { STOCK_FILTERS, type StockFilter } from "./stock-overview.ts";

export type QuestionFilter = StockFilter | "buy" | "sell";
export type StockQuestion = { stock: string; quarter: string; filter: QuestionFilter };
export type QuestionReply =
  | { kind: "message"; text: string }
  | { kind: "clarify"; text: string; field: keyof StockQuestion; plan: StockQuestion; choices: { label: string; value: string }[] }
  | { kind: "result"; text: string; href: string };

export const questionFilters = [...STOCK_FILTERS.map(item => item.value), "buy", "sell"];
export function validPlan(value: unknown): value is StockQuestion {
  if (!value || typeof value !== "object") return false;
  const plan = value as Partial<StockQuestion>;
  return typeof plan.stock === "string" && plan.stock.length <= 100 && !/[\x00-\x1f]/.test(plan.stock)
    && typeof plan.filter === "string" && questionFilters.includes(plan.filter)
    && typeof plan.quarter === "string" && (["", "latest", "ask"].includes(plan.quarter) || !!reportingQuarter(plan.quarter));
}

export function looksLikeQuestion(text: string): boolean {
  return text.includes("?") || /^(who|what|when|where|why|which|how|did|does|do|has|have|show|list|compare|tell|find me)\b/i.test(text)
    || /\b(holders?|held|increased|reduced|opened|closed|bought|sold)\b/i.test(text) && text.includes(" ");
}

type StockMatch = { ticker: string; name: string };
type Lookup = {
  stocks: (name: string) => Promise<{ stocks: StockMatch[]; total: number }>;
  quarters: () => Promise<string[]>;
};

// Only verified database values can become a dashboard link.
export async function resolveStockQuestion(plan: StockQuestion, lookup: Lookup): Promise<QuestionReply> {
  const clarify = (field: keyof StockQuestion, text: string, choices: { label: string; value: string }[] = []): QuestionReply =>
    ({ kind: "clarify", field, text, choices, plan });
  if (!/[\p{L}\p{N}]/u.test(plan.stock)) return clarify("stock", "Which stock are you interested in?");
  const { stocks, total } = await lookup.stocks(plan.stock);
  const exact = stocks.find(stock => stock.ticker.toUpperCase() === plan.stock.toUpperCase());
  const stock = exact ?? (total === 1 ? stocks[0] : undefined);
  if (!stock) {
    return clarify("stock", total ? "Which listed stock did you mean? You can also enter its ticker." : "I couldn’t find that stock. What ticker or company name should I use?",
      stocks.map(stock => ({ label: stock.name + " (" + stock.ticker + ")", value: stock.ticker })));
  }
  plan = { ...plan, stock: stock.ticker };
  if (plan.filter === "buy" || plan.filter === "sell") {
    const buy = plan.filter === "buy";
    return clarify("filter", "Which reported change do you want to see?", buy ? [
      { label: "Increased an existing position", value: "increased" }, { label: "Opened a new position", value: "opened" },
    ] : [
      { label: "Reduced an existing position", value: "decreased" }, { label: "Closed a position", value: "closed" },
    ]);
  }
  const quarters = await lookup.quarters();
  if (!quarters.length) return { kind: "message", text: "There are no reported quarters to search yet." };
  const latest = !plan.quarter || plan.quarter === "latest";
  const quarter = latest ? quarters[0] : plan.quarter;
  if (!quarters.includes(quarter)) {
    return clarify("quarter", quarter === "ask" ? "Which reporting quarter did you mean?" : "That quarter is unavailable. Which reported quarter should I use?",
      quarters.map(value => ({ label: quarterLabel(value), value })));
  }
  const label = STOCK_FILTERS.find(item => item.value === plan.filter)!.label;
  return { kind: "result", text: [stock.ticker, quarterLabel(quarter) + (latest ? " (latest reported)" : ""), label].join(" · "),
    href: researchHref("/stocks/" + encodeURIComponent(stock.ticker), { quarter, filter: plan.filter }) + "#holders" };
}
