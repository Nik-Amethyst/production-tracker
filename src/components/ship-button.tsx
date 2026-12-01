'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Truck } from 'lucide-react';
import { toast } from 'sonner';
import { shipCustomerOrderAction } from '@/app/actions';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCan } from '@/components/permissions';

/** Ship a customer order whose items are all finished (ADR-50); the courier reference is optional. */
function ShipButtonInner({ code, items }: { code: string; items: number }) {
  const router = useRouter();
  const refId = useId();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState('');
  const [pending, startTransition] = useTransition();

  function ship() {
    startTransition(async () => {
      const res = await shipCustomerOrderAction(code, reference);
      if (res.ok) {
        toast.success(res.message);
        setOpen(false);
        setReference('');
      } else {
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setReference(''); }}>
      <AlertDialogTrigger render={<Button />} aria-label={`Ship ${code}`}>
        <Truck aria-hidden />Ship
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Ship ${code}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {`${items === 1 ? 'Its item leaves' : `All ${items} items leave`} Finished Good Stock. The customer sees it as shipped. This can't be undone.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={refId}>
            Shipping reference <span className="font-normal text-muted-foreground">optional</span>
          </Label>
          <Input id={refId} maxLength={80} autoComplete="off" value={reference} placeholder="e.g. courier and tracking number"
            onChange={(e) => setReference(e.currentTarget.value)} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Not yet</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); ship(); }} disabled={pending}>
            {pending ? 'Shipping…' : 'Ship'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ShipButton(props: React.ComponentProps<typeof ShipButtonInner>) {
  return useCan('orders.manage') ? <ShipButtonInner {...props} /> : null;
}
