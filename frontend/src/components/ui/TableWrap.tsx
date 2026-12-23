"use client";

import { useCallback, useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import type React from "react";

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

// ---- sorting: every plain table (one header row, no server-side sort buttons) sorts its own rows on screen
type Kind = "date" | "num" | "text";
type Key = { kind: Kind; v: number | string } | null;
const DATE = /^(\d{2})[-/](\d{2})[-/](\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
/** The value a cell sorts by: a date (DD-MM-YYYY [time], as shown), a number (amounts, counts) or its text. Empty cells sort last. */
function keyOf(cell: HTMLTableCellElement | undefined): Key {
  const t = (cell?.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!t || /^[—–-]+$/.test(t)) return null;
  let m = DATE.exec(t);
  if (m) {
    let h = Number(m[4] ?? 0);
    if (m[6]) h = (h % 12) + (/p/i.test(m[6]) ? 12 : 0);
    return { kind: "date", v: Date.UTC(+m[3], +m[2] - 1, +m[1], h, Number(m[5] ?? 0)) };
  }
  if ((m = ISO.exec(t))) return { kind: "date", v: Date.UTC(+m[1], +m[2] - 1, +m[3]) };
  const n = t.replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  if (/^-?\d+(\.\d+)?$/.test(n)) return { kind: "num", v: Number(n) };
  return { kind: "text", v: t };
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compare = (a: Key, b: Key) => {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  if (a.kind !== "text" && a.kind === b.kind) return (a.v as number) - (b.v as number);
  return collator.compare(String(a.v), String(b.v));
};
/** Text first sorts A to Z; dates newest first; numbers highest first. */
const firstDir = (k: Kind): 1 | -1 => (k === "text" ? 1 : -1);

/** The outer table's sortable header cells (index = column), or null when the table is not sortable here. */
function sortableHeads(table: HTMLTableElement): (HTMLTableCellElement | null)[] | null {
  const rows = table.tHead?.rows;
  if (!rows || rows.length !== 1 || table.hasAttribute("data-no-sort")) return null;
  const ths = Array.from(rows[0].cells);
  if (ths.some((th) => th.colSpan > 1) || table.tHead!.querySelector(".ds-sort")) return null; // merged headers, or sorted by the server
  // only headers with visible text (an "Expand" / "Actions" label for screen readers alone is not a column to sort)
  const visible = (th: HTMLElement) => Array.from(th.childNodes).map((n) => (n instanceof HTMLElement && n.classList.contains("sr-only") ? "" : n.textContent ?? "")).join("").trim();
  return ths.map((th) => (visible(th) && !th.querySelector("input, button, select") ? th : null));
}

/** A data row and the detail rows under it (expanded rows, colspan notes) move together. */
function rowGroups(body: HTMLTableSectionElement, count: number): HTMLTableRowElement[][] {
  const groups: HTMLTableRowElement[][] = [];
  for (const tr of Array.from(body.rows)) {
    if (tr.cells.length === count || !groups.length) groups.push([tr]);
    else groups[groups.length - 1].push(tr);
  }
  return groups;
}

function applySort(table: HTMLTableElement, col: number, dir: 1 | -1) {
  for (const body of Array.from(table.tBodies)) {
    const count = table.tHead!.rows[0].cells.length;
    const groups = rowGroups(body, count).filter((g) => g[0].cells.length === count);
    if (groups.length < 2) continue;
    const keyed = groups.map((g, i) => ({ g, i, k: keyOf(g[0].cells[col]) }));
    const cmp = (a: typeof keyed[number], b: typeof keyed[number]) => {
      if (!a.k || !b.k) return compare(a.k, b.k); // empty last in both directions
      return compare(a.k, b.k) * dir || a.i - b.i;
    };
    // nothing to move: no mutation, so the observer does not loop
    if (keyed.every((x, i) => i === 0 || cmp(keyed[i - 1], x) <= 0)) continue;
    const sorted = [...keyed].sort(cmp);
    for (const { g } of sorted) for (const tr of g) body.appendChild(tr);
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
  const sortRef = useRef<{ key: string; col: number; dir: 1 | -1 } | null>(null);

  /** Marks the sortable headers (icon via CSS) and keeps the chosen order when rows change (new page, filter, reload). */
  const decorate = useCallback(() => {
    const table = ref.current?.querySelector("table");
    const heads = table && sortableHeads(table);
    if (!table || !heads) return;
    const layout = heads.map((h) => h?.textContent?.trim() ?? "").join("|");
    if (sortRef.current && sortRef.current.key !== layout) sortRef.current = null; // another column layout: start unsorted
    const cur = sortRef.current;
    heads.forEach((th, i) => {
      if (!th) return;
      const dir = cur?.col === i ? (cur.dir === 1 ? "ascending" : "descending") : "none";
      if (th.getAttribute("aria-sort") !== dir) th.setAttribute("aria-sort", dir);
      if (!th.hasAttribute("data-sortable")) { th.setAttribute("data-sortable", ""); th.tabIndex = 0; th.title = "Sort"; }
    });
    if (cur) applySort(table, cur.col, cur.dir);
  }, []);

  const sortClick = (e: React.MouseEvent | React.KeyboardEvent) => {
    if ("key" in e && e.key !== "Enter" && e.key !== " ") return;
    const th = (e.target as HTMLElement).closest("th[data-sortable]") as HTMLTableCellElement | null;
    const table = ref.current?.querySelector("table");
    if (!th || !table || th.closest("table") !== table) return;
    e.preventDefault();
    const heads = sortableHeads(table);
    if (!heads) return;
    const col = heads.indexOf(th);
    const layout = heads.map((h) => h?.textContent?.trim() ?? "").join("|");
    const cur = sortRef.current;
    const first = firstDir(Array.from(table.tBodies).flatMap((b) => Array.from(b.rows)).map((tr) => keyOf(tr.cells[col])).find(Boolean)?.kind ?? "text");
    sortRef.current = { key: layout, col, dir: cur?.col === col && cur.key === layout ? (cur.dir === 1 ? -1 : 1) : first };
    decorate();
  };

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
    const run = () => { sync(); decorate(); };
    run();
    const mo = new MutationObserver(run);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [sync, decorate]);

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
      <div ref={ref} className={`table-wrap${className ? ` ${className}` : ""}`} {...rest} onClick={(e) => { sortClick(e); rest.onClick?.(e); }} onKeyDown={(e) => { sortClick(e); rest.onKeyDown?.(e); }}>
        {children}
      </div>
      <button type="button" className="tw-arrow tw-right" aria-label="Scroll table right" tabIndex={edge.right ? 0 : -1} aria-hidden={!edge.right} onClick={() => scroll(1)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
    </>
  );
}
