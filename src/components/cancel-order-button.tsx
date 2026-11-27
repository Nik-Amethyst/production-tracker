'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { cancelOrderAction } from '@/app/actions';
import type { OrderCard } from '@/modules/production';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useOperatorName } from './operator-name';

/** Cancel an active order after a confirmation; the reason is optional and goes on the timeline. */
export function CancelOrderButton({
  order, className,
}: { order: Pick<OrderCard, 'id' | 'code' | 'version' | 'stage'>; className?: string }) {
  const operator = useOperatorName();
  const router = useRouter();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  // The version (and stage) the operator confirmed against, fixed when the dialog opens so a background
  // refresh cannot turn a stale confirmation into a cancel of whatever the order is now.
  const [seen, setSeen] = useState({ version: order.version, stage: order.stage });
  const [pending, startTransition] = useTransition();

  function cancel() {
    startTransition(async () => {
      const res = await cancelOrderAction(order.id, seen.version, reason, operator);
      if (res.ok) {
        toast.success(res.message);
        setOpen(false);
        setReason('');
        return;
      }
      toast.error(res.error);
      if (res.stale) {
        setOpen(false);
        setReason('');
      }
      router.refresh();
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setSeen({ version: order.version, stage: order.stage });
        setOpen(next);
        if (!next) setReason('');
      }}
    >
      <AlertDialogTrigger render={<Button variant="outline" className={className} />} aria-label={`Cancel order ${order.code}`}>
        Cancel order
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Cancel ${order.code}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            The order leaves the line and cannot be restarted.
            {seen.stage === 'IN_PROGRESS' && ' Materials reserved for the current step are released back to stock.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={reasonId}>
            Reason <span className="font-normal text-muted-foreground">optional</span>
          </Label>
          <Textarea id={reasonId} maxLength={500} value={reason} placeholder="e.g. Surgery postponed"
            onChange={(e) => setReason(e.currentTarget.value)} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep order</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={cancel} disabled={pending}>
            {pending ? 'Cancelling…' : 'Cancel order'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
