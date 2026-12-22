"use client";

import { useCallback, useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";

interface ColInfo { label: string; essential: boolean }

/** Read the single-row header of the table inside `root`; null when it has no plain header (merged / multi-row headers are left alone). */
function readColumns(root: HTMLElement): { table: HTMLTableElement; cols: ColInfo[] } | null {
  const table = root.querySelector("table");
  const rows = table?.tHead?.rows;
  if (!table || !rows || rows.length !== 1) return null;
  const ths = Array.from(rows[0].cells);
  if (ths.length < 2 || ths.some((th) => th.colSpan > 1)) return null;
  const last = ths.length - 1;
  const cols = ths.map((th, i) => {
    const text = (th.textContent ?? "").replace(/\s+/g, " ").trim();
    const control = !!th.querySelector("input, button");
    const actions = i === last && (!text || /^actions?$/i.test(text));
    return { label: actions ? "Actions" : control && !text ? "Select" : text || `Column ${i + 1}`, essential: control || actions };
  });
  return { table, cols };
}

/** Hide / show column `i` in every row that has one cell per column (colspan rows such as empty states are skipped). */
function applyHidden(table: HTMLTableElement, count: number, hidden: Set<number>) {
  for (const tr of Array.from(table.rows)) {
    if (tr.cells.length !== count) continue;
    for (let i = 0; i < count; i++) {
      if (hidden.has(i)) tr.cells[i].setAttribute("data-col-hidden", "");
      else tr.cells[i].removeAttribute("data-col-hidden");
    }
  }
}

/**
 * Scroll container for every data table. Wide tables scroll sideways inside it (styled scrollbar) and get left / right arrow
 * buttons that appear only when there is more to see in that direction. Tall tables scroll inside it too, so the header row
 * stays sticky. Replaces the plain <div className="table-wrap"> everywhere; extra props (aria-busy, data-*) are passed through.
 */
export default function TableWrap({ className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const [cols, setCols] = useState<ColInfo[]>([]);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [menu, setMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const storeKey = useRef("");

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right })); // no re-render when nothing changed
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const raf = requestAnimationFrame(update);
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild); // the table itself grows when rows / columns change
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [update]);

  // Column customizer: the visible set is kept for the browser session, per page + table + column layout.
  const sync = useCallback(() => {
    const root = ref.current;
    const info = root && readColumns(root);
    if (!root || !info) { setCols((c) => (c.length ? [] : c)); return; }
    const key = `tw-cols:${window.location.pathname}:${info.table.dataset.section ?? ""}:${info.cols.map((c) => c.label).join("|")}`;
    setCols((c) => (c.map((x) => x.label).join("|") === info.cols.map((x) => x.label).join("|") ? c : info.cols));
    if (storeKey.current !== key) {
      storeKey.current = key;
      let saved: number[] = [];
      try { saved = JSON.parse(window.sessionStorage.getItem(key) ?? "[]"); } catch { /* unreadable: show everything */ }
      setHidden(new Set(saved.filter((i) => Number.isInteger(i) && i >= 0 && i < info.cols.length && !info.cols[i].essential)));
    }
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [sync]);

  useEffect(() => {
    const root = ref.current;
    const info = root && readColumns(root);
    if (info) applyHidden(info.table, info.cols.length, hidden);
  }, [hidden, cols, children]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !wrapRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [menu]);

  const changeHidden = (next: Set<number>) => {
    setHidden(next);
    try {
      if (next.size) window.sessionStorage.setItem(storeKey.current, JSON.stringify([...next]));
      else window.sessionStorage.removeItem(storeKey.current);
    } catch { /* storage unavailable: the choice lasts until the page is left */ }
  };
  const toggleCol = (i: number) => { const n = new Set(hidden); if (!n.delete(i)) n.add(i); changeHidden(n); };
  const canCustomize = cols.some((c) => !c.essential);

  const scroll = (dir: -1 | 1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.7), behavior: "smooth" });
  };

  return (
    <>
      {canCustomize && (
        <div className="tw-cols" ref={wrapRef}>
          <button type="button" className={`btn btn-outline btn-sm tw-cols-btn${hidden.size ? " active" : ""}`} aria-haspopup="true" aria-expanded={menu} aria-controls={menuId} title="Customize Columns" onClick={() => setMenu((m) => !m)}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16M9 3v4M15 10v4M8 17v4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            <span>Customize Columns{hidden.size ? ` (${cols.length - hidden.size}/${cols.length})` : ""}</span>
          </button>
          {menu && (
            <div className="tw-cols-menu" id={menuId} role="group" aria-label="Customize Columns">
              <div className="tw-cols-head">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeHidden(new Set())}>Show All</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeHidden(new Set())}>Reset to Default</button>
              </div>
              <ul>
                {cols.map((c, i) => (
                  <li key={i}>
                    <label>
                      <input type="checkbox" checked={!hidden.has(i)} disabled={c.essential} onChange={() => toggleCol(i)} />
                      <span>{c.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    <div className={`tw${edge.left ? " can-left" : ""}${edge.right ? " can-right" : ""}`}>
      <button type="button" className="tw-arrow tw-left" aria-label="Scroll table left" tabIndex={edge.left ? 0 : -1} aria-hidden={!edge.left} onClick={() => scroll(-1)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div ref={ref} className={`table-wrap${className ? ` ${className}` : ""}`} {...rest}>
        {children}
      </div>
      <button type="button" className="tw-arrow tw-right" aria-label="Scroll table right" tabIndex={edge.right ? 0 : -1} aria-hidden={!edge.right} onClick={() => scroll(1)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
    </>
  );
}
