import Link from 'next/link';
import { Ban } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const link = 'rounded-sm font-mono text-[0.8125rem] underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30';

/** Href of a lot's trace page. */
export function lotHref(lot: string): string {
  return `/lots?lot=${encodeURIComponent(lot)}`;
}

/**
 * A lot name linking to its trace (ADR-26). '' is stock received without a lot and null is
 * consumption booked before lots were tracked: neither can be traced, so neither is a link.
 */
export function LotLink({ lot, held = false }: { lot: string | null; held?: boolean }) {
  if (lot === null) return <span className="text-muted-foreground">Not recorded</span>;
  if (lot === '') return <span className="text-muted-foreground">No lot</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Link href={lotHref(lot)} className={link}>{lot}</Link>
      {held && <OnHoldBadge />}
    </span>
  );
}

/** Marks a lot on hold (ADR-27). */
export function OnHoldBadge() {
  return (
    <Badge variant="outline" className="border-late/40 text-late">
      <Ban aria-hidden />On hold
    </Badge>
  );
}
