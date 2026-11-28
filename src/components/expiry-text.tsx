import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/shared/format';

/** A lot's or device's expiry date, with an "Expired" badge once it has passed (ADR-35). */
export function ExpiryText({ expiresOn, expired }: { expiresOn: string | null; expired: boolean }) {
  if (!expiresOn) return <span className="text-muted-foreground">–</span>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
      <time dateTime={expiresOn} className={expired ? 'text-late' : undefined}>{formatDate(expiresOn)}</time>
      {expired && <Badge variant="outline" className="border-late/40 text-late">Expired</Badge>}
    </span>
  );
}
