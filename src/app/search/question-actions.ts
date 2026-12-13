"use server";

import { classifyStockQuestion } from "../../lib/stock-question-model";
import { resolveStockQuestion, validPlan, type QuestionReply } from "../../lib/stock-question";
import { reportingQuarter } from "../../lib/research";
import { getStock, getStockPage, getStockReportingQuarters } from "../../lib/stock-data";

const lookup = {
  async stocks(name: string) {
    if (/^[A-Z0-9.-]{1,16}$/.test(name)) {
      const match = await getStock(name);
      if (match) return { stocks: [match], total: 1 };
    }
    return getStockPage(name, 0, 8);
  },
  quarters: getStockReportingQuarters,
};
const unavailable: QuestionReply = { kind: "message", text: "Question search is unavailable. You can still search by ticker or name." };
// Limit outbound requests per warm server instance. The provider account sets the overall quota.
let minute = -1;
let calls = 0;

export async function askStockQuestion(question: string, ticker?: string, quarter?: string): Promise<QuestionReply> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || typeof question !== "string" || !question.trim() || question.length > 300) return unavailable;
  const now = Math.floor(Date.now() / 60000);
  if (minute !== now) { minute = now; calls = 0; }
  if (calls >= 15) return { kind: "message", text: "Question search is busy. Try again in a minute or search by ticker." };
  calls++;
  try {
    const { kind, plan } = await classifyStockQuestion(question.trim(), key);
    if (kind === "motive") return { kind: "message", text: "These filings show what a manager reported holding. They don’t explain the manager’s reasons." };
    if (kind === "unsupported") return { kind: "message", text: "Try asking which tracked investors held, increased, reduced, opened, or closed a position in one stock during a quarter." };
    // A company name supplied by the model must come from the visitor's question.
    const mentioned = plan.stock.trim();
    const stock = mentioned ? (question.toLowerCase().includes(mentioned.toLowerCase()) ? mentioned : "")
      : typeof ticker === "string" && /^[A-Z0-9.-]{1,16}$/.test(ticker) ? ticker : "";
    return await resolveStockQuestion({ ...plan, stock, quarter: plan.quarter || reportingQuarter(quarter) || "" }, lookup);
  } catch { return unavailable; }
}

export async function clarifyStockQuestion(plan: unknown): Promise<QuestionReply> {
  if (!process.env.OPENAI_API_KEY?.trim() || !validPlan(plan)) return unavailable;
  try { return await resolveStockQuestion(plan, lookup); }
  catch { return unavailable; }
}
