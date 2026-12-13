import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLikeQuestion, resolveStockQuestion, validPlan, type StockQuestion } from "./stock-question.ts";

const apple = { ticker: "AAPL", name: "Apple Inc." };
const lookup = {
  stocks: async (name: string) => {
    const stocks = /^(apple|aapl)$/i.test(name) ? [apple] : name === "Alphabet" ? [
      { ticker: "GOOG", name: "Alphabet Class C" }, { ticker: "GOOGL", name: "Alphabet Class A" },
    ] : [];
    return { stocks, total: stocks.length };
  },
  quarters: async () => ["2026-06-30", "2026-03-31"],
};
const plan: StockQuestion = { stock: "Apple", quarter: "", filter: "holding" };

test("ordinary names and tickers stay on regular search, questions use the interpreter", () => {
  for (const text of ["Apple", "AAPL", "Berkshire Hathaway", "037833100"]) assert.equal(looksLikeQuestion(text), false);
  for (const text of ["Which managers held Apple", "Who bought more?", "Apple holders"]) assert.equal(looksLikeQuestion(text), true);
});

test("resolves a verified dashboard with a visible latest or explicit quarter", async () => {
  const latest = await resolveStockQuestion(plan, lookup);
  assert.deepEqual(latest, { kind: "result", text: "AAPL · Q2 2026 (latest reported) · Holding",
    href: "/stocks/AAPL?quarter=2026-06-30&filter=holding#holders" });
  const explicit = await resolveStockQuestion({ ...plan, quarter: "2026-03-31", filter: "increased" }, lookup);
  assert.equal(explicit.kind === "result" && explicit.href, "/stocks/AAPL?quarter=2026-03-31&filter=increased#holders");
});

test("asks for a missing stock, then distinguishes an increase from a new position", async () => {
  const missing = await resolveStockQuestion({ ...plan, stock: "", filter: "buy" }, lookup);
  assert.ok(missing.kind === "clarify" && missing.field === "stock");
  const change = await resolveStockQuestion({ ...missing.plan, stock: "Apple" }, lookup);
  assert.ok(change.kind === "clarify" && change.field === "filter");
  assert.deepEqual(change.choices.map(choice => choice.value), ["increased", "opened"]);
  const resolved = await resolveStockQuestion({ ...change.plan, filter: "opened" }, lookup);
  assert.equal(resolved.kind === "result" && resolved.href, "/stocks/AAPL?quarter=2026-06-30&filter=opened#holders");
});

test("unknown companies, multiple share classes and unavailable quarters ask for clarification", async () => {
  for (const name of ["Unknown", "Alphabet"]) {
    const result = await resolveStockQuestion({ ...plan, stock: name }, lookup);
    assert.ok(result.kind === "clarify" && result.field === "stock");
    assert.equal(result.choices.length, name === "Alphabet" ? 2 : 0);
  }
  for (const quarter of ["ask", "2020-06-30"]) {
    const result = await resolveStockQuestion({ ...plan, quarter }, lookup);
    assert.ok(result.kind === "clarify" && result.field === "quarter");
    assert.deepEqual(result.choices.map(choice => choice.value), await lookup.quarters());
  }
  for (const value of [null, {}, { ...plan, filter: "guess" }, { ...plan, quarter: "yesterday" }]) assert.equal(validPlan(value), false);
});
