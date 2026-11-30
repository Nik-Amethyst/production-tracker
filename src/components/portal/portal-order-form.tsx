'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { placeOrderAction } from '@/app/(portal)/portal/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const select = 'h-11 w-full rounded-md border border-input bg-card px-3 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive';

/** The customer's order form: product, quantity, due date and their own case reference. */
export function PortalOrderForm({ products, today, defaultDue }: { products: { id: number; name: string }[]; today: string; defaultDue: string }) {
  const router = useRouter();
  const uid = useId();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const id = (f: string) => `${uid}-${f}`;
  const invalid = (f: string) => (error?.field === f ? true : undefined);
  const describedBy = (f: string, hint?: boolean) => [hint && `${id(f)}-hint`, error?.field === f && `${id(f)}-err`].filter(Boolean).join(' ') || undefined;
  const fieldError = (f: string) => error?.field === f && <p id={`${id(f)}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>;

  return (
    <form
      noValidate
      className="grid gap-4 rounded-lg border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const d = new FormData(form);
        const input = {
          productId: Number(d.get('productId')) || null, quantity: Number(d.get('quantity')),
          dueDate: String(d.get('dueDate') ?? ''), caseRef: String(d.get('caseRef') ?? ''),
        };
        setError(null);
        startTransition(async () => {
          const r = await placeOrderAction(input);
          if (r.ok) {
            toast.success(`${r.code} placed`);
            router.push(`/portal/orders/${encodeURIComponent(r.code)}`);
            return;
          }
          setError({ message: r.error, field: r.field });
          const el = r.field ? form.elements.namedItem(r.field) : null;
          if (el instanceof HTMLElement) el.focus();
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={id('productId')}>Product</Label>
        <select id={id('productId')} name="productId" defaultValue="" className={select}
          aria-invalid={invalid('productId')} aria-describedby={describedBy('productId')}>
          <option value="" disabled>Choose a product</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {fieldError('productId')}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={id('quantity')}>Quantity</Label>
          <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={100} defaultValue={1}
            className="h-11" aria-invalid={invalid('quantity')} aria-describedby={describedBy('quantity')} />
          {fieldError('quantity')}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={id('dueDate')}>Needed by</Label>
          <Input id={id('dueDate')} name="dueDate" type="date" min={today} defaultValue={defaultDue}
            className="h-11" aria-invalid={invalid('dueDate')} aria-describedby={describedBy('dueDate')} />
          {fieldError('dueDate')}
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={id('caseRef')}>Case reference <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Input id={id('caseRef')} name="caseRef" maxLength={40} className="h-11"
          aria-invalid={invalid('caseRef')} aria-describedby={describedBy('caseRef', true)} />
        <p id={`${id('caseRef')}-hint`} className="text-xs text-muted-foreground">Your own reference for the patient case, e.g. CASE-2291.</p>
        {fieldError('caseRef')}
      </div>
      {error && !['productId', 'quantity', 'dueDate', 'caseRef'].includes(error.field ?? '') && (
        <p role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>
      )}
      <Button type="submit" disabled={pending} className="min-h-11">{pending ? 'Placing order…' : 'Place order'}</Button>
    </form>
  );
}
