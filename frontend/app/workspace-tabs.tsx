"use client";

import Link from "next/link";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CalendarDays, ChartColumn, History, Trophy, ChevronDown } from "lucide-react";

const sections = [
  { id: "fixtures", label: "Fixtures", Icon: CalendarDays },
  { id: "analysis", label: "Analysis", Icon: ChartColumn },
  { id: "history", label: "History", Icon: History },
  { id: "results", label: "Results", Icon: Trophy },
] as const;

export function WorkspaceTabs() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(error => {
        console.warn("Touchline offline support unavailable", error);
      });
    }
  }, []);

  const params = useSearchParams();
  const path = usePathname();
  const saved = params.get("source") === "saved" || path.startsWith("/analysis/saved-");
  const active =
    path === "/predictions"
      ? "results"
      : path.startsWith("/analysis/")
        ? "analysis"
        : (params.get("tab") ?? "fixtures");

  function destination(id: string) {
    if (id === "results") return saved ? "/predictions?source=saved" : "/predictions";
    const query = new URLSearchParams();
    if (saved) query.set("source", "saved");
    if (id !== "fixtures") query.set("tab", id);
    return query.size ? "/?" + query : "/";
  }

  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <Link prefetch={false} className="wordmark" href={destination("fixtures")} aria-label="Touchline home">
          <svg className="brand-mark" viewBox="0 0 58 40" aria-hidden="true" fill="var(--accent)">
            <path d="M37 5L3 0L19 12L0 10L19 25L8 26L34 37Z"/>
            <circle cx="37" cy="20" r="18" stroke="#111316" strokeWidth="3"/>
            <path fill="#111316" d="M29 17L39 12L46 20L40 29L30 26ZM20 19L26 19L28 8L23 9ZM37 2L40 8L49 10L49 5ZM55 18L50 21L48 30L54 28ZM25 33L31 29L39 34L38 39Z"/>
          </svg>
          Touchline
        </Link>
        <nav aria-label="Workspace">
          {sections.map(({ id, label, Icon }) => (
            <Link prefetch={false} key={id} href={destination(id)} aria-current={active === id ? "page" : undefined}>
              <Icon size={20} strokeWidth={2} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="source" data-saved={saved}>
          <label>
            <select
              aria-label="Fixture source"
              value={saved ? "saved" : "live"}
              onChange={(e) => {
                const url = new URL(window.location.href);
                if (path.startsWith("/analysis/")) {
                  url.pathname = "/";
                  url.search = "?tab=analysis";
                }
                if (e.target.value === "saved") url.searchParams.set("source", "saved");
                else url.searchParams.delete("source");
                window.location.assign(url);
              }}
            >
              <option value="saved">Saved fixtures</option>
              <option value="live">Live workspace</option>
            </select>
            <ChevronDown size={15} />
          </label>
        </div>
      </div>
    </header>
  );
}
