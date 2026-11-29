"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

export function HighlightGrid({ children, className }: { children: ReactNode; className: string }) {
  const gridRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || !("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver((entries) => {
      let delay = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target as HTMLElement;
        card.style.setProperty("--reveal-delay", delay + "ms");
        card.dataset.shown = "";
        observer.unobserve(card);
        delay += 60;
      }
    });

    for (const card of grid.children) {
      if (!card.hasAttribute("data-shown")) observer.observe(card);
    }
    grid.dataset.observed = "";
    return () => {
      observer.disconnect();
      delete grid.dataset.observed;
    };
  }, [children]);

  return (
    <div ref={gridRef} className={className}
      onFocusCapture={(event) => event.target.closest("article, .section-card")?.setAttribute("data-shown", "")}>
      {children}
    </div>
  );
}
