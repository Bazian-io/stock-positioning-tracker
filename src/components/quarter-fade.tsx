"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useQuarterNavigation } from "./dashboard/quarter-navigation";
import styles from "./research.module.css";

// Keep the last quarter visible underneath the incoming one for the duration of its fade.
export function QuarterFade({ period, children }: { period: string; children: ReactNode }) {
  const { pending } = useQuarterNavigation();
  const [current, setCurrent] = useState({ period, children });
  const [outgoing, setOutgoing] = useState<typeof current | null>(null);
  if (period !== current.period) {
    setOutgoing(current);
    setCurrent({ period, children });
  }

  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(null), 180);
    return () => window.clearTimeout(timer);
  }, [outgoing]);

  return (
    <div className={styles.fadeFrame} aria-busy={pending}>
      {outgoing && <div key={outgoing.period} className={styles.outgoing} aria-hidden="true" inert>{outgoing.children}</div>}
      <div key={period} className={outgoing ? styles.incoming : undefined}>{children}</div>
    </div>
  );
}
