'use client';

import { useId, useState, useTransition, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { createOrderAction } from '@/app/actions';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { useOperatorName } from './operator-name';

/** Local calendar date `days` from today as YYYY-MM-DD (what <input type="date"> expects). */
function localDatePlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

type Errors = { field?: string; message: string } | null;

function Field({
  id, label, hint, error, children,
}: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label}
        {hint && <span className="font-normal text-muted-foreground">{hint}</span>}
      </Label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** An orderable product, for the picker. */
export type ProductOption = { id: number; code: string; name: string };

export function NewOrderDialog({ className, products }: { className?: string; products: ProductOption[] }) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFormKey((k) => k + 1); // closing always discards the draft
      }}
    >
      <DialogTrigger render={<Button className={cn('w-full', className)} />}>
        <Plus aria-hidden />
        New order
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New order</DialogTitle>
          <DialogDescription>It copies the product&apos;s route and waits at its first operation.</DialogDescription>
        </DialogHeader>
        <NewOrderForm key={formKey} products={products} onCreated={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

function NewOrderForm({ products, onCreated }: { products: ProductOption[]; onCreated: () => void }) {
  const operator = useOperatorName();
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [errors, setErrors] = useState<Errors>(null);
  const [pending, startTransition] = useTransition();
  const [defaultDue] = useState(() => localDatePlus(10));

  const fieldError = (name: string) => (errors?.field === name ? errors.message : undefined);
  const invalid = (name: string) =>
    errors?.field === name ? { 'aria-invalid': true, 'aria-describedby': `${id(name)}-error` } : {};

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const input = {
      productId: String(data.get('productId') ?? ''),
      caseRef: String(data.get('caseRef') ?? ''),
      quantity: String(data.get('quantity') ?? ''),
      priority: String(data.get('priority') ?? ''),
      dueDate: String(data.get('dueDate') ?? ''),
    };
    startTransition(async () => {
      const res = await createOrderAction(input, operator);
      if (res.ok) {
        toast.success(res.message);
        onCreated();
        return;
      }
      setErrors({ field: res.field, message: res.error });
      if (res.field) (form.elements.namedItem(res.field) as HTMLElement | null)?.focus?.();
    });
  }

  const known = ['productId', 'caseRef', 'quantity', 'priority', 'dueDate'];
  const formError = errors && (!errors.field || !known.includes(errors.field)) ? errors.message : null;

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <Field id={id('productId')} label="Product" error={fieldError('productId')}>
        {/* Orderable products only: active, with an SOP, every station on the route active. */}
        <select id={id('productId')} name="productId" defaultValue=""
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
          {...invalid('productId')}>
          <option value="" disabled>Select a product…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>

      <Field id={id('caseRef')} label="Case reference" hint="optional" error={fieldError('caseRef')}>
        <Input id={id('caseRef')} name="caseRef" maxLength={40} autoComplete="off"
          placeholder="e.g. CASE-2291" {...invalid('caseRef')} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field id={id('quantity')} label="Quantity" error={fieldError('quantity')}>
          <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={100}
            step={1} defaultValue={1} {...invalid('quantity')} />
        </Field>
        <Field id={id('dueDate')} label="Due date" error={fieldError('dueDate')}>
          <Input id={id('dueDate')} name="dueDate" type="date" defaultValue={defaultDue} {...invalid('dueDate')} />
        </Field>
      </div>

      <fieldset className="grid gap-1.5" {...(errors?.field === 'priority' ? { 'aria-describedby': `${id('priority')}-error` } : {})}>
        <legend className="mb-1.5 text-sm font-medium">Priority</legend>
        <div className="grid grid-cols-2 gap-2">
          {([['NORMAL', 'Normal'], ['URGENT', 'Urgent']] as const).map(([value, label]) => (
            <label
              key={value}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-input px-2.5 py-1.5 has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/30"
            >
              <input type="radio" name="priority" value={value} defaultChecked={value === 'NORMAL'}
                className="accent-primary outline-none" />
              {label}
            </label>
          ))}
        </div>
        {fieldError('priority') && (
          <p id={`${id('priority')}-error`} className="text-[0.8125rem] text-destructive">{fieldError('priority')}</p>
        )}
      </fieldset>

      {formError && (
        <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">
          {formError}
        </p>
      )}

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending}>
          {pending ? 'Creating…' : 'Create order'}
        </Button>
      </DialogFooter>
    </form>
  );
}
