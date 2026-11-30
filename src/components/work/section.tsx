import type { ReactNode } from 'react';

/** A card with a heading, for the simple app's screens. */
export function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="rounded-lg border border-border bg-card p-4">
      <header className="mb-3">
        <h2 id={`${id}-h`} className="text-base font-semibold">{title}</h2>
        {note && <p className="text-[0.8125rem] text-muted-foreground">{note}</p>}
      </header>
      {children}
    </section>
  );
}
