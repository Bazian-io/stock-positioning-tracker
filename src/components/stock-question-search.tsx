"use client";

import { useState, useTransition, type FormEvent } from "react";
import { askStockQuestion, clarifyStockQuestion } from "@/app/search/question-actions";
import { looksLikeQuestion, type QuestionReply } from "@/lib/stock-question";
import { quarterLabel } from "@/lib/portfolio";
import { Link } from "./link";
import dashboard from "./dashboard/dashboard.module.css";
import styles from "./research.module.css";

export function StockQuestionSearch({ query, quarter, ticker }: { query: string; quarter?: string; ticker?: string }) {
  const [reply, setReply] = useState<QuestionReply | null>(null);
  const [pending, start] = useTransition();
  function request(action: () => Promise<QuestionReply>) {
    start(async () => {
      try { setReply(await action()); }
      catch { setReply({ kind: "message", text: "The request failed. Please try again." }); }
    });
  }
  function search(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const question = String(data.get("q") ?? "").trim();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (!looksLikeQuestion(question) && button?.getAttribute("value") !== "ask") return;
    event.preventDefault();
    if (question && !pending) request(() => askStockQuestion(question, ticker, quarter));
  }
  function answer(value: string) {
    if (reply?.kind === "clarify" && !pending) {
      request(() => clarifyStockQuestion({ ...reply.plan, [reply.field]: value.trim() }));
    }
  }
  return <div className={styles.searchForm}>
    <form action="/search" role="search" className={styles.searchForm} onSubmit={search}>
      <label htmlFor="research-search" className={styles.searchLabel}>Find a stock or investor</label>
      {quarter && <input type="hidden" name="quarter" value={quarter} />}
      {ticker && <input type="hidden" name="stock" value={ticker} />}
      <div className={styles.searchRow}>
        <input id="research-search" type="search" name="q" defaultValue={query} required maxLength={300} disabled={pending}
          placeholder="Ticker, investor, or a question about holdings" className={dashboard.searchInput} onChange={() => setReply(null)} />
        <button type="submit" disabled={pending} className={dashboard.button}>Search</button>
        <button type="submit" value="ask" disabled={pending} className={dashboard.button}>Ask AI</button>
      </div>
      <p className={dashboard.note}>Questions are sent to OpenAI. Try “Who increased their Apple holdings?”</p>
      {(ticker || quarter) && <p className={dashboard.note}>Search context · {[ticker, quarter && quarterLabel(quarter)].filter(Boolean).join(" · ")}</p>}
    </form>
    <div aria-live="polite" aria-busy={pending}>
      {pending ? <p>Looking up your question…</p> : reply && <>
        {reply.kind === "result" ? <Link className={dashboard.pageLink} href={reply.href}>View {reply.text}</Link> : <p>{reply.text}</p>}
        {reply.kind === "clarify" && <>
          {reply.choices.length > 0 && <div className={styles.questionChoices}>{reply.choices.map(choice =>
            <button type="button" className={dashboard.pageLink} key={choice.value} onClick={() => answer(choice.value)}>{choice.label}</button>)}</div>}
          {reply.field === "stock" && <form className={styles.searchRow} onSubmit={event => {
            event.preventDefault();
            answer(String(new FormData(event.currentTarget).get("stock") ?? ""));
          }}>
            <input name="stock" className={dashboard.searchInput} aria-label="Company name or ticker" placeholder="Company name or ticker" maxLength={100} required />
            <button className={dashboard.button}>Continue</button>
          </form>}
        </>}
      </>}
    </div>
  </div>;
}
