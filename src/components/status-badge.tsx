import { Check, X } from 'lucide-react';
import type { OrderStatus } from '@/modules/production';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const LABEL: Record<OrderStatus, string> = { ACTIVE: 'Active', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

/** Order status as text first; colour and icon only reinforce it. */
export function StatusBadge({ status, className }: { status: OrderStatus; className?: string }) {
  return (
    <Badge
      variant="outline"
      data-testid="order-status"
      className={cn(
        status === 'COMPLETED' && 'border-done/40 text-done',
        status === 'CANCELLED' && 'text-muted-foreground',
        className,
      )}
    >
      {status === 'COMPLETED' && <Check aria-hidden />}
      {status === 'CANCELLED' && <X aria-hidden />}
      {LABEL[status]}
    </Badge>
  );
}
