import { Check, X } from 'lucide-react';
import type { ReceiptStatus } from '@/modules/purchasing';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const LABEL: Record<ReceiptStatus, string> = { DRAFT: 'Draft', POSTED: 'Posted', CANCELLED: 'Cancelled' };

/** Receipt status as text first; colour and icon only reinforce it. */
export function ReceiptStatusBadge({ status, className }: { status: ReceiptStatus; className?: string }) {
  return (
    <Badge
      variant="outline"
      data-testid="receipt-status"
      className={cn(
        status === 'POSTED' && 'border-done/40 text-done',
        status === 'CANCELLED' && 'text-muted-foreground',
        className,
      )}
    >
      {status === 'POSTED' && <Check aria-hidden />}
      {status === 'CANCELLED' && <X aria-hidden />}
      {LABEL[status]}
    </Badge>
  );
}
