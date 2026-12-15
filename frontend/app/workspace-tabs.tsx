"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { CalendarDays, ChartNoAxesColumn, History } from "lucide-react";

const views = [
  { id: "fixtures", label: "Fixtures", Icon: CalendarDays },
  { id: "analysis", label: "Analysis", Icon: ChartNoAxesColumn },
  { id: "history", label: "Run history", Icon: History },
] as const;

export type WorkspaceView = (typeof views)[number]["id"];

export function WorkspaceTabs({ view, onChange }: {
  view: WorkspaceView;
  onChange: (view: WorkspaceView) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const tabs = bar.current;
    const lens = pill.current;
    if (!tabs || !lens) return;

    let dimensions = "";
    const align = (animate: boolean) => {
      const active = tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (!active) return;
      const { offsetLeft, offsetWidth, offsetHeight } = active;
      if (!offsetWidth || !offsetHeight) return;

      const size = `${offsetWidth}x${offsetHeight}`;
      dimensions = size;

      if (!animate) lens.style.transition = "none";
      lens.style.transform = `translateX(${offsetLeft}px)`;
      lens.style.width = `${offsetWidth}px`;
      if (!animate) {
        void lens.offsetWidth;
        lens.style.removeProperty("transition");
      }
      tabs.dataset.aligned = "true";
    };

    align(tabs.dataset.aligned === "true");
    const observer = new ResizeObserver(() => {
      const active = tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (active && dimensions !== `${active.offsetWidth}x${active.offsetHeight}`) align(false);
    });
    tabs.querySelectorAll("button").forEach((button) => observer.observe(button));
    return () => observer.disconnect();
  }, [view]);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % views.length; break;
      case "ArrowLeft": next = (index + views.length - 1) % views.length; break;
      case "Home": next = 0; break;
      case "End": next = views.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const target = views[next];
    bar.current?.querySelector<HTMLButtonElement>(`#workspace-tab-${target.id}`)?.focus();
    onChange(target.id);
  }

  return (
    <div className="t-tabs" ref={bar} role="tablist" aria-label="Workspace">
      <span className="t-tabs-pill" ref={pill} aria-hidden="true" />
      {views.map(({ id, label, Icon }, index) => (
        <button key={id} id={`workspace-tab-${id}`} className="t-tab" type="button" role="tab"
          aria-selected={view === id} aria-controls={`workspace-${id}`} tabIndex={view === id ? 0 : -1}
          onClick={() => onChange(id)} onKeyDown={(event) => moveFocus(event, index)}>
          <Icon size={17} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
}
