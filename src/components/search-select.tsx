'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Suggestion = { value: string; kind: string };

/**
 * A search box that suggests as you type (an ARIA combobox): order and customer order codes,
 * products, customers and cases. Picking a suggestion searches for it at once; free text still
 * works with Enter or the form's Apply.
 */
export function SearchSelect({ name, label, defaultValue, suggestions, placeholder, className }: {
  name: string; label: string; defaultValue: string; suggestions: readonly Suggestion[]; placeholder?: string; className?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return [];
    return suggestions.filter((s) => s.value.toLowerCase().includes(q)).slice(0, 8);
  }, [value, suggestions]);
  const shown = open && matches.length > 0;

  function pick(s: Suggestion) {
    setValue(s.value);
    setOpen(false);
    // Fill the box first, then send the form it belongs to.
    requestAnimationFrame(() => input.current?.form?.requestSubmit());
  }

  return (
    <div className={cn('relative grid gap-1 text-[0.8125rem] text-muted-foreground', className)}>
      <label htmlFor={id}>{label}</label>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input ref={input} id={id} name={name} type="text" role="combobox" autoComplete="off" spellCheck={false}
          aria-expanded={shown} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${id}-opt-${active}` : undefined}
          value={value} placeholder={placeholder}
          onChange={(e) => { setValue(e.currentTarget.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setOpen(true); setActive((a) => (a + 1) % matches.length); }
            else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setActive((a) => (a <= 0 ? matches.length - 1 : a - 1)); }
            else if (e.key === 'Enter' && shown && active >= 0) { e.preventDefault(); pick(matches[active]); }
            else if (e.key === 'Escape') { setOpen(false); }
          }}
          className="h-8 w-72 rounded-md border border-input bg-card pr-2 pl-7 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30" />
        {shown && (
          <ul id={`${id}-list`} role="listbox" aria-label={`${label} suggestions`}
            className="absolute top-full left-0 z-30 mt-1 grid max-h-72 w-full min-w-72 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-foreground shadow-md">
            {matches.map((s, i) => (
              <li key={`${s.kind}|${s.value}`} id={`${id}-opt-${i}`} role="option" aria-selected={i === active}
                // mousedown, not click: it runs before the input's blur closes the list.
                onMouseDown={(e) => { e.preventDefault(); pick(s); }}
                onMouseEnter={() => setActive(i)}
                className={cn('flex cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1.5', i === active && 'bg-muted')}>
                <span className="truncate">{s.value}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{s.kind}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
