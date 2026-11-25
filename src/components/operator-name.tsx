'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Who is at the screen. There is no login: the operator types a name once, it lives in this
 * browser's localStorage, and every server action receives it (normalised server-side).
 */
const KEY = 'operatorName';
const CHANGE = 'operatorname-change';

function read(): string {
  try {
    return window.localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

function write(name: string): void {
  try {
    if (name) window.localStorage.setItem(KEY, name);
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage blocked (private mode): the name just won't persist.
  }
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange); // other tabs
  window.addEventListener(CHANGE, onChange); // this tab
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

/** The operator name stored in this browser ('' when not set). */
export function useOperatorName(): string {
  return useSyncExternalStore(subscribe, read, () => '');
}

/** Chip in the nav rail; click to edit inline. Enter or blur saves, Escape cancels. */
export function OperatorChip({ className }: { className?: string }) {
  const name = useOperatorName();
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

  if (editing) {
    const save = (value: string) => {
      setEditing(false);
      if (cancelled.current) return;
      write(value.trim().slice(0, 40));
    };
    return (
      <div className={cn('flex flex-col gap-1', className)}>
        <label htmlFor="operator-name" className="text-xs text-muted-foreground">
          Operator name
        </label>
        <input
          id="operator-name"
          autoFocus
          defaultValue={name}
          maxLength={40}
          placeholder="e.g. Ann"
          className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          onFocus={(e) => {
            cancelled.current = false;
            e.currentTarget.select();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              cancelled.current = true;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => save(e.currentTarget.value)}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Your name is recorded on every action you take. Click to change."
      className={cn(
        'group flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30',
        className,
      )}
    >
      <UserRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="text-xs text-muted-foreground">Operator</span>
        <span className={cn('truncate', name ? 'font-medium' : 'text-muted-foreground')}>
          {name || 'Set your name'}
        </span>
      </span>
    </button>
  );
}
