'use client';
import { useEffect, useMemo, useState } from 'react';
import { fmt } from '@/lib/format';

/** The console's page sizes. Same three as the branch program, so a page reads the same in both. */
export const PAGE_SIZES = [25, 50, 100] as const;

export type Pager = {
  slice: any[];
  page: number;
  pages: number;
  size: number;
  total: number;
  setPage: (page: number) => void;
  setSize: (size: number) => void;
};

/**
 * Client-side paging for the tables that read their rows in one go. The row cap stays where the query puts it; this
 * only decides what of it is on screen, so a screen with 300 rows is the same height as one with three.
 */
export function usePager(rows: any[], initialSize: number = PAGE_SIZES[0]): Pager {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(initialSize);
  // A new result set (a filter, a refresh) starts at the first page: staying on page 4 of a list that shrank to one
  // page shows an empty table that looks like a broken screen.
  useEffect(() => { setPage(1); }, [rows.length, size]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages);
  const slice = useMemo(() => rows.slice((current - 1) * size, current * size), [rows, current, size]);
  return { slice, page: current, pages, size, total: rows.length, setPage, setSize };
}

/** Page numbers with the ends always there and a gap where the middle is left out. */
function pageWindow(page: number, pages: number): (number | '…')[] {
  const span = 2;
  const wanted = new Set<number>([1, pages]);
  for (let n = page - span; n <= page + span; n += 1) if (n >= 1 && n <= pages) wanted.add(n);
  const list = [...wanted].sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  list.forEach((n, i) => {
    if (i && n - list[i - 1] > 1) out.push('…');
    out.push(n);
  });
  return out;
}

export function TablePager({ pager, label = 'نتيجة' }: { pager: Pager; label?: string }) {
  const { total, page, pages, size, setPage, setSize } = pager;
  return (
    <div className="tpager">
      <span className="tpager-info">{fmt(total)} {label} · صفحة {page} من {pages}</span>
      <div className="tpager-pages">
        <button type="button" className="tpager-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
        {pageWindow(page, pages).map((n, i) => (n === '…'
          ? <span key={`gap-${i}`} className="tpager-gap">…</span>
          : <button key={n} type="button" className={`tpager-btn${n === page ? ' current' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>))}
        <button type="button" className="tpager-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>التالي</button>
      </div>
      <label className="tpager-size">صفوف في الصفحة
        <select value={size} onChange={(event) => setSize(Number(event.target.value))}>
          {PAGE_SIZES.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
    </div>
  );
}
