'use client';

import { useId, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type SetupColumn = { header: string; align?: 'left' | 'right' };
export type SetupRow = {
  id: number;
  /** The first cell is the row header; the rest line up with `columns` after it. */
  cells: ReactNode[];
  /** Lower-case text the search box matches against. */
  search: string;
  archived: boolean;
  actions: ReactNode;
};

const th = 'px-3 py-2 font-normal';

/** A master-data list: search box, *Show archived* toggle and a table whose rows carry their own actions. */
export function SetupTable({
  label, columns, rows, action, empty = 'Nothing here yet.', minWidth = 'min-w-[44rem]', archivable = true,
  archivedLabel = 'Show archived',
}: {
  label: string; columns: SetupColumn[]; rows: SetupRow[]; action?: ReactNode; empty?: string; minWidth?: string; archivable?: boolean;
  archivedLabel?: string;
}) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const q = query.trim().toLowerCase();
  const visible = rows.filter((r) => (showArchived || !r.archived) && (!q || r.search.includes(q)));
  const archivedCount = rows.filter((r) => r.archived).length;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-full sm:w-64">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={`Search ${label}`} placeholder="Search" className="pl-8"
            value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
        </div>
        {archivable && <label htmlFor={`${uid}-archived`} className="flex cursor-pointer items-center gap-2 text-sm">
          <input id={`${uid}-archived`} type="checkbox" className="size-4 accent-primary" checked={showArchived}
            onChange={(e) => setShowArchived(e.currentTarget.checked)} />
          {archivedLabel}{archivedCount > 0 && <span className="text-muted-foreground tabular-nums">({archivedCount})</span>}
        </label>}
        {action && <div className="ml-auto">{action}</div>}
      </div>
      <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
        <table aria-label={label} className={cn('w-full text-sm tabular-nums', minWidth)}>
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.header} scope="col" className={cn(th, c.align === 'right' ? 'text-right' : 'text-left')}>{c.header}</th>
              ))}
              <th scope="col" className={cn(th, 'text-right')}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id} className={cn('border-b border-border last:border-0', r.archived && 'text-muted-foreground')}>
                {r.cells.map((cell, i) => (
                  i === 0
                    ? <th key={i} scope="row" className="px-3 py-2.5 text-left font-normal">{cell}</th>
                    : <td key={i} className={cn('px-3 py-2.5', columns[i]?.align === 'right' && 'text-right')}>{cell}</td>
                ))}
                <td className="px-3 py-1.5">
                  <div className="flex items-center justify-end gap-1">{r.actions}</div>
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="px-3 py-6 text-center text-muted-foreground">
                  {rows.length === 0 ? empty : 'No matches.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
