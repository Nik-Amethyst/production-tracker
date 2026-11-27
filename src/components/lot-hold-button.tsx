'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { holdLotAction, releaseLotAction } from '@/app/(app)/lots/actions';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/components/permissions';

type Props = { resourceId: number; resourceName: string; lot: string; onHold: boolean };

/** Put a lot on hold with a reason, or release it (ADR-27). */
function LotHoldButtonInner({ resourceId, resourceName, lot, onHold }: Props) {
  const router = useRouter();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function confirm() {
    startTransition(async () => {
      const res = onHold
        ? await releaseLotAction(resourceId, lot)
        : await holdLotAction(resourceId, lot, reason);
      if (res.ok) {
        toast.success(res.message);
        setOpen(false);
        setReason('');
        setError(null);
        return;
      }
      if (res.field === 'reason') { setError(res.error); return; }
      toast.error(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) { setReason(''); setError(null); } }}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}
        aria-label={`${onHold ? 'Release hold on' : 'Put on hold'} ${resourceName} lot ${lot}`}>
        {onHold ? 'Release hold' : 'Put on hold'}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{onHold ? `Release lot ${lot}?` : `Put lot ${lot} on hold?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {onHold
              ? `What is left of ${resourceName} lot ${lot} becomes available again, and steps can use it.`
              : `What is left of ${resourceName} lot ${lot} stops being available. Steps take material from other lots, and a step the other lots cannot cover won't start.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!onHold && (
          <div className="grid gap-1.5">
            <Label htmlFor={reasonId}>Reason</Label>
            <Textarea id={reasonId} maxLength={200} value={reason} placeholder="e.g. Supplier recall notice"
              aria-invalid={error ? true : undefined} aria-describedby={error ? `${reasonId}-error` : undefined}
              onChange={(e) => setReason(e.currentTarget.value)} />
            {error && <p id={`${reasonId}-error`} className="text-[0.8125rem] text-destructive">{error}</p>}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={onHold ? 'default' : 'destructive'} onClick={confirm} disabled={pending}>
            {pending ? 'Saving…' : onHold ? 'Release hold' : 'Put on hold'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function LotHoldButton(props: React.ComponentProps<typeof LotHoldButtonInner>) {
  return useCan('lots.hold') ? <LotHoldButtonInner {...props} /> : null;
}
