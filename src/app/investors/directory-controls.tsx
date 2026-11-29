"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styles from "./directory.module.css";

type GroupLink = { id: string; title: string; count: number };

export function DirectoryGroups({ groups, children }: { groups: GroupLink[]; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<string>();

  useLayoutEffect(() => {
    const container = rootRef.current;
    const bar = navRef.current;
    if (!container || !bar) return;
    container.dataset.ready = "";
    const header = document.querySelector<HTMLElement>(".site-header");
    const sections = [...container.querySelectorAll<HTMLElement>("[data-investor-group]")];
    let frame = 0;
    const readPosition = () => {
      frame = 0;
      const threshold = bar.getBoundingClientRect().bottom + 24;
      const section = sections.findLast((item) => item.getBoundingClientRect().top <= threshold);
      setCurrent((section ?? sections[0])?.id);
    };
    function schedule() {
      if (!frame) frame = requestAnimationFrame(readPosition);
    }
    const measure = () => {
      const headerHeight = header && getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
      container.style.setProperty("--site-header-height", headerHeight + "px");
      container.style.setProperty("--group-nav-height", bar.offsetHeight + "px");
      schedule();
    };
    // Client-side return links can target a row before the browser opens its disclosure.
    const revealLinkedRow = () => {
      const row = document.getElementById(window.location.hash.slice(1));
      const details = row?.closest<HTMLDetailsElement>("details");
      if (!row || !details || details.open || !container.contains(details)) return;
      details.open = true;
      row.scrollIntoView({ block: "start" });
    };
    measure();
    revealLinkedRow();
    window.addEventListener("hashchange", revealLinkedRow);
    const resize = new ResizeObserver(measure);
    if (header) resize.observe(header);
    resize.observe(bar);
    resize.observe(container);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener("hashchange", revealLinkedRow);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, [groups]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.intersectionRect.width || !entry.intersectionRect.height) continue;
        entry.target.setAttribute("data-drawn", "");
        observer.unobserve(entry.target);
      }
    });
    root.dataset.observeTrends = "";
    for (const chart of root.querySelectorAll("svg[data-investor-trend]:not([data-drawn])")) observer.observe(chart);
    return () => {
      observer.disconnect();
      delete root.dataset.observeTrends;
    };
  }, [children]);

  return (
    <div className={styles.groups} ref={rootRef}>
      <nav ref={navRef} className={styles.groupNav} aria-label="Investor groups">
        {groups.map(({ id, title, count }) => (
          <a key={id} href={`#${id}`} aria-current={id === current ? "location" : undefined}>
            <span>{title}</span> <span className={styles.count}>{count}</span>
          </a>
        ))}
      </nav>
      {children}
    </div>
  );
}

type RowProps = { id: string; name: string; identity: ReactNode; value: string; positions: string; holding: ReactNode; trend: ReactNode };

export function DirectoryRow({ id, name, identity, value, positions, holding, trend }: RowProps) {
  const [open, setOpen] = useState(false);
  return (
    <tr id={id} className={styles.row} data-open={open || undefined}>
      <th scope="row" className={styles.identity}>{identity}</th>
      <td className={styles.value}>
        {value}
        <button type="button" className={styles.toggle} aria-expanded={open}
          aria-controls={`${id}-positions ${id}-holding ${id}-trend`}
          aria-label={`Details for ${name}`} onClick={() => setOpen(!open)}>
          Details <span aria-hidden="true" />
        </button>
      </td>
      <td id={`${id}-positions`} className={styles.metric}><span className={styles.mobileLabel}>Positions</span>{positions}</td>
      <td id={`${id}-holding`} className={styles.metric}><span className={styles.mobileLabel}>Largest holding</span>{holding}</td>
      <td id={`${id}-trend`} className={styles.metric}><span className={styles.mobileLabel}>Reported value trend</span>{trend}</td>
    </tr>
  );
}
