import { Check, CircleAlert, Clock, PenLine, Truck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { HEALTH_LABEL, type Health } from '@/lib/order-health';
import { cn } from '@/lib/utils';

/** The customer's status for an order (ADR-42): words first, colour and icon only reinforce them. */
export function HealthBadge({ health, className }: { health: Health; className?: string }) {
  return (
    <Badge
      variant="outline"
      data-testid="order-health"
      className={cn(
        health === 'APPROVAL' && 'border-primary bg-primary text-primary-foreground',
        health === 'LATE' && 'border-late/50 text-late',
        health === 'AT_RISK' && 'border-risk/50 text-risk',
        (health === 'FINISHED' || health === 'SHIPPED') && 'border-done/40 text-done',
        health === 'CANCELLED' && 'text-muted-foreground',
        className,
      )}
    >
      {health === 'APPROVAL' && <PenLine aria-hidden />}
      {health === 'LATE' && <CircleAlert aria-hidden />}
      {health === 'AT_RISK' && <Clock aria-hidden />}
      {health === 'FINISHED' && <Check aria-hidden />}
      {health === 'SHIPPED' && <Truck aria-hidden />}
      {health === 'CANCELLED' && <X aria-hidden />}
      {HEALTH_LABEL[health]}
    </Badge>
  );
}
