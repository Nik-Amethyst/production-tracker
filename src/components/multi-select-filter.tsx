'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

type Option = { value: string; label: string };

/**
 * A filter of several values for a GET form: a button that opens a list of checkboxes, with
 * "All" first. Nothing ticked means all. Each ticked value is sent as its own `name=value`.
 * Clicking away after a change applies it (the open list can cover the form's Apply button);
 * Escape closes it without applying.
 */
export function MultiSelectFilter({ name, label, options, defaultValue, className }: {
  name: string; label: string; options: readonly Option[]; defaultValue: readonly string[]; className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>(() => {
    const p = options.filter((o) => defaultValue.includes(o.value)).map((o) => o.value);
    return p.length === options.length ? [] : p;
  });
  const root = useRef<HTMLDivElement>(null);
  const all = picked.length === 0;
  const changed = useRef(false);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false);
      } else if (!root.current?.contains(e.target as Node)) {
        setOpen(false);
        if (changed.current) {
          changed.current = false;
          // After this render the hidden inputs hold the new choice.
          requestAnimationFrame(() => root.current?.closest('form')?.requestSubmit());
        }
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  // From "All", ticking one narrows to it; ticking every one is "All" again.
  const toggle = (v: string) => { changed.current = true; setPicked((p) => {
    const next = p.includes(v) ? p.filter((x) => x !== v) : options.map((o) => o.value).filter((x) => x === v || p.includes(x));
    return next.length === options.length ? [] : next;
  }); };
  const summary = all ? 'All'
    : picked.length <= 2 ? options.filter((o) => picked.includes(o.value)).map((o) => o.label).join(', ')
    : `${picked.length} selected`;

  return (
    <div ref={root} className={cn('relative grid gap-1 text-[0.8125rem] text-muted-foreground', className)}>
      <span id={`${id}-label`}>{label}</span>
      <button type="button" aria-haspopup="true" aria-expanded={open} aria-controls={`${id}-list`}
        aria-labelledby={`${id}-label ${id}-value`} onClick={() => setOpen((o) => !o)}
        className="flex h-8 min-w-36 cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-card px-2 text-left text-sm text-foreground outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30">
        <span id={`${id}-value`} className="max-w-48 truncate">{summary}</span>
        <ChevronDown aria-hidden className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {/* Not "all": send each choice. All (or none) sends nothing, which the page reads as no filter. */}
      {!all && picked.map((v) => <input key={v} type="hidden" name={name} value={v} />)}
      {open && (
        <fieldset id={`${id}-list`} aria-label={label}
          className="absolute top-full left-0 z-30 mt-1 grid max-h-72 min-w-56 gap-0.5 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-foreground shadow-md">
          <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 font-medium hover:bg-muted">
            <input type="checkbox" className="size-4 accent-primary" checked={all} onChange={() => { changed.current = true; setPicked([]); }} />
            All
          </label>
          <hr className="my-0.5 border-border" />
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-muted">
              <input type="checkbox" className="size-4 accent-primary" checked={!all && picked.includes(o.value)} onChange={() => toggle(o.value)} />
              {o.label}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
