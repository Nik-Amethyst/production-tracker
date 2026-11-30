'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { placeOrderAction } from '@/app/(portal)/portal/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const select = 'h-11 w-full rounded-md border border-input bg-card px-3 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive';

type Item = { key: number; productId: string; quantity: string };

/**
 * The customer's order form (ADR-41): one or more items (product and quantity), plus the
 * needed-by date and case reference they share. Errors name a field, `items.<i>.<field>` for an item.
 */
export function PortalOrderForm({ products, today, defaultDue, maxItems, initialItems }: {
  products: { id: number; name: string }[]; today: string; defaultDue: string; maxItems: number;
  /** "Order again" (ADR-42): the items to start from instead of one empty row. */
  initialItems?: { productId: string; quantity: string }[];
}) {
  const router = useRouter();
  const uid = useId();
  const start = initialItems ?? [{ productId: '', quantity: '1' }];
  const nextKey = useRef(start.length);
  const [items, setItems] = useState<Item[]>(() => start.map((x, key) => ({ key, ...x })));
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const id = (f: string) => `${uid}-${f.replace(/\./g, '-')}`;
  const invalid = (f: string) => (error?.field === f ? true : undefined);
  const describedBy = (f: string, hint?: boolean) => [hint && `${id(f)}-hint`, error?.field === f && `${id(f)}-err`].filter(Boolean).join(' ') || undefined;
  const fieldError = (f: string) => error?.field === f && <p id={`${id(f)}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>;
  const set = (key: number, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const known = new Set<string>(['dueDate', 'caseRef', ...items.flatMap((_, i) => [`items.${i}.productId`, `items.${i}.quantity`])]);

  return (
    <form
      noValidate
      className="grid gap-4 rounded-lg border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const d = new FormData(form);
        const input = {
          items: items.map((x) => ({ productId: Number(x.productId) || null, quantity: Number(x.quantity) })),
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
          const el = r.field ? document.getElementById(id(r.field)) : null;
          if (el) el.focus();
        });
      }}
    >
      <fieldset className="grid gap-3">
        <legend className="mb-1 font-medium">Items</legend>
        <ol aria-label="Items" className="grid gap-3">
          {items.map((x, i) => {
            const pf = `items.${i}.productId`;
            const qf = `items.${i}.quantity`;
            return (
              <li key={x.key} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_7rem_auto] sm:items-start">
                <div className="grid gap-1.5">
                  <Label htmlFor={id(pf)}>Item {i + 1} product</Label>
                  <select id={id(pf)} value={x.productId} onChange={(e) => set(x.key, { productId: e.target.value })} className={select}
                    aria-invalid={invalid(pf)} aria-describedby={describedBy(pf)}>
                    <option value="" disabled>Choose a product</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  {fieldError(pf)}
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={id(qf)}>Item {i + 1} quantity</Label>
                  <Input id={id(qf)} type="number" inputMode="numeric" min={1} max={100} value={x.quantity}
                    onChange={(e) => set(x.key, { quantity: e.target.value })}
                    className="h-11" aria-invalid={invalid(qf)} aria-describedby={describedBy(qf)} />
                  {fieldError(qf)}
                </div>
                {items.length > 1 && (
                  <Button type="button" variant="outline" className="min-h-11 sm:mt-6" aria-label={`Remove item ${i + 1}`}
                    onClick={() => { setError(null); setItems((xs) => xs.filter((y) => y.key !== x.key)); }}>
                    <Trash2 aria-hidden />Remove
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
        {items.length < maxItems && (
          <Button type="button" variant="outline" className="min-h-11 w-fit"
            onClick={() => setItems((xs) => [...xs, { key: nextKey.current++, productId: '', quantity: '1' }])}>
            <Plus aria-hidden />Add item
          </Button>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={id('dueDate')}>Needed by</Label>
          <Input id={id('dueDate')} name="dueDate" type="date" min={today} defaultValue={defaultDue}
            className="h-11" aria-invalid={invalid('dueDate')} aria-describedby={describedBy('dueDate')} />
          {fieldError('dueDate')}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={id('caseRef')}>Case reference <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input id={id('caseRef')} name="caseRef" maxLength={40} className="h-11"
            aria-invalid={invalid('caseRef')} aria-describedby={describedBy('caseRef', true)} />
          <p id={`${id('caseRef')}-hint`} className="text-xs text-muted-foreground">Your own reference for the patient case, e.g. CASE-2291.</p>
          {fieldError('caseRef')}
        </div>
      </div>
      {error && !known.has(error.field ?? '') && (
        <p role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>
      )}
      <Button type="submit" disabled={pending} className="min-h-11">
        {pending ? 'Placing order…' : items.length === 1 ? 'Place order' : `Place order (${items.length} items)`}
      </Button>
    </form>
  );
}
