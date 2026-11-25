import Link from 'next/link';
import { cn } from '@/lib/utils';

export type KpiTone = 'neutral' | 'late' | 'risk';

/**
 * One headline number on the dashboard. The whole tile is the link; the value only takes a
 * status colour when it is non-zero and the label already says what the colour means.
 */
export function KpiTile({
  label, value, hint, href, tone = 'neutral',
}: { label: string; value: number; hint: string; href: string; tone?: KpiTone }) {
  const alert = value > 0 && tone !== 'neutral';
  return (
    <Link
      href={href}
      aria-label={`${label} ${value}`}
      className={cn(
        'group grid h-full gap-1 rounded-lg border border-border bg-card px-4 py-3.5 outline-none transition-colors',
        'hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/30',
        alert && tone === 'late' && 'border-l-2 border-l-late',
        alert && tone === 'risk' && 'border-l-2 border-l-risk',
      )}
    >
      <span className="text-[0.8125rem] font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          'text-2xl font-semibold leading-none tracking-[-0.01em] tabular-nums',
          alert && tone === 'late' && 'text-late',
          alert && tone === 'risk' && 'text-risk',
        )}
      >
        {value}
      </span>
      <span className="text-xs text-muted-foreground group-hover:text-foreground">{hint}</span>
    </Link>
  );
}
