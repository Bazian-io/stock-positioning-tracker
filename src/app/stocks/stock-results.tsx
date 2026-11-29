"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./stocks.module.css";

export function StockResults({ children }: { children: ReactNode }) {
  const resultsRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const results = resultsRef.current;
    if (!results) return;
    let markedRow: HTMLElement | null = null;
    const revealReturnRow = () => {
      markedRow?.removeAttribute("data-returned");
      markedRow = null;
      const row = document.getElementById(window.location.hash.slice(1));
      if (!row?.hasAttribute("data-stock-row") || !results.contains(row)) return;

      row.setAttribute("data-returned", "");
      markedRow = row;
      const disclosure = row.closest("details");
      if (disclosure && !disclosure.open) {
        disclosure.open = true;
        row.scrollIntoView({ block: "start" });
      }
    };
    revealReturnRow();
    window.addEventListener("hashchange", revealReturnRow);
    return () => {
      window.removeEventListener("hashchange", revealReturnRow);
      markedRow?.removeAttribute("data-returned");
    };
  }, []);

  return <div className={styles.resultsBody} ref={resultsRef}>{children}</div>;
}
