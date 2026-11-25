'use client';

import { useId, useState, useTransition } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { restockAction } from '@/app/actions';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { useOperatorName } from './operator-name';

type Resource = { id: number; name: string; unit: string };

export function RestockDialog({ resource, variant = 'outline' }: { resource: Resource; variant?: 'outline' | 'default' }) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFormKey((k) => k + 1); // closing discards the draft
      }}
    >
      <DialogTrigger
        render={<Button type="button" variant={variant} size="sm" aria-label={`Restock ${resource.name}`} />}
      >
        <Plus aria-hidden />
        Restock
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Restock {resource.name}</DialogTitle>
          <DialogDescription>Add received stock. It is recorded in the ledger under your name.</DialogDescription>
        </DialogHeader>
        <RestockForm key={formKey} resource={resource} onDone={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

function RestockForm({ resource, onDone }: { resource: Resource; onDone: () => void }) {
  const operator = useOperatorName();
  const uid = useId();
  const qtyId = `${uid}-qty`;
  const noteId = `${uid}-note`;
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const qtyError = error?.field === 'quantity' ? error.message : undefined;
  const formError = error && error.field !== 'quantity' ? error.message : null;

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const raw = String(data.get('quantity') ?? '').trim();
    const quantity = raw === '' ? NaN : Number(raw);
    const note = String(data.get('note') ?? '');
    if (!Number.isFinite(quantity) || roundQty(quantity) <= 0) {
      setError({ field: 'quantity', message: 'Quantity must be greater than 0' });
      (form.elements.namedItem('quantity') as HTMLElement | null)?.focus();
      return;
    }
    startTransition(async () => {
      const res = await restockAction(resource.id, quantity, note, operator);
      if (res.ok) {
        toast.success(`Restocked ${resource.name} +${formatQty(quantity, resource.unit)}`);
        onDone();
        return;
      }
      setError({ field: res.field, message: res.error });
      if (res.field === 'quantity') (form.elements.namedItem('quantity') as HTMLElement | null)?.focus();
    });
  }

  return (
    <form noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(e.currentTarget); }}>
      <div className="grid gap-1.5">
        <Label htmlFor={qtyId}>Quantity <span className="font-normal text-muted-foreground">({resource.unit})</span></Label>
        <Input id={qtyId} name="quantity" type="number" inputMode="decimal" step="any" min={0} autoComplete="off"
          {...(qtyError ? { 'aria-invalid': true, 'aria-describedby': `${qtyId}-error` } : {})} />
        {qtyError && <p id={`${qtyId}-error`} className="text-[0.8125rem] text-destructive">{qtyError}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={noteId}>Note <span className="font-normal text-muted-foreground">optional</span></Label>
        <Textarea id={noteId} name="note" maxLength={500} placeholder="e.g. Delivery from supplier" />
      </div>
      {formError && (
        <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{formError}</p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending}>{pending ? 'Restocking…' : 'Restock'}</Button>
      </DialogFooter>
    </form>
  );
}
