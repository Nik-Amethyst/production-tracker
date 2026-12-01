'use client';

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { createOrderAction } from '@/app/actions';
import { stepsText, type Shortage } from '@/modules/production';
import { formatQty } from '@/shared/format';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { useCan } from '@/components/permissions';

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
/** An active customer, for the picker (ADR-36). */
export type CustomerOption = { id: number; name: string };

function NewOrderDialogInner({ className, products, customers }: { className?: string; products: ProductOption[]; customers: CustomerOption[] }) {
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
          <DialogDescription>
            Each product becomes an order that copies its route. With more than one product they are
            items of one customer order (CO-…). Components not in stock are made by sub-orders.
          </DialogDescription>
        </DialogHeader>
        <NewOrderForm key={formKey} products={products} customers={customers} onCreated={() => { setOpen(false); setFormKey((k) => k + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

function NewOrderForm({ products, customers, onCreated }: { products: ProductOption[]; customers: CustomerOption[]; onCreated: () => void }) {
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [errors, setErrors] = useState<Errors>(null);
  const [pending, startTransition] = useTransition();
  const [defaultDue] = useState(() => localDatePlus(10));
  /** ADR-47: more products in the same order, after the first (`productId` / `quantity` fields). */
  const [more, setMore] = useState<{ key: number; productId: string; quantity: string }[]>([]);
  const nextKey = useRef(0);
  /** Set when the order would be short of material: the prompt asks whether to create it anyway. */
  const [short, setShort] = useState<{ input: Record<string, unknown>; shortages: Shortage[] } | null>(null);

  const fieldError = (name: string) => (errors?.field === name ? errors.message : undefined);
  const invalid = (name: string) =>
    errors?.field === name ? { 'aria-invalid': true, 'aria-describedby': `${id(name)}-error` } : {};

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const input: Record<string, unknown> = {
      productId: String(data.get('productId') ?? ''),
      customerId: String(data.get('customerId') ?? ''),
      caseRef: String(data.get('caseRef') ?? ''),
      quantity: String(data.get('quantity') ?? ''),
      priority: String(data.get('priority') ?? ''),
      dueDate: String(data.get('dueDate') ?? ''),
    };
    if (more.length > 0) {
      input.items = [
        { productId: input.productId, quantity: input.quantity },
        ...more.map((m) => ({ productId: m.productId, quantity: m.quantity })),
      ];
    }
    send(input, form);
  }

  function send(input: Record<string, unknown>, form: HTMLFormElement | null) {
    setErrors(null);
    startTransition(async () => {
      const res = await createOrderAction(input);
      if (res.ok) {
        setShort(null);
        toast.success(res.message);
        onCreated();
        return;
      }
      if (res.shortages?.length) {
        setShort({ input, shortages: res.shortages });
        return;
      }
      setShort(null);
      setErrors({ field: res.field, message: res.error });
      if (res.field) (form?.elements.namedItem(res.field) as HTMLElement | null)?.focus?.();
    });
  }

  const known = ['productId', 'customerId', 'caseRef', 'quantity', 'priority', 'dueDate',
    'items.0.productId', 'items.0.quantity', ...more.flatMap((_, i) => [`items.${i + 1}.productId`, `items.${i + 1}.quantity`])];
  // Item 1 is the first row's own fields.
  const err1 = (f: 'productId' | 'quantity') => fieldError(f) ?? fieldError(`items.0.${f}`);
  const formError = errors && (!errors.field || !known.includes(errors.field)) ? errors.message : null;

  return (
    <>
    {short && (
      <ShortageStep shortages={short.shortages} pending={pending} onBack={() => setShort(null)}
        onConfirm={() => send({ ...short.input, acceptShortage: true }, null)} />
    )}
    <form
      noValidate
      hidden={short !== null}
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <div className="grid grid-cols-[1fr_5rem_auto] items-end gap-2">
        <Field id={id('productId')} label="Product" error={err1('productId')}>
        {/* Orderable products only: active, with an SOP, every station on the route active. */}
        <select id={id('productId')} name="productId" defaultValue=""
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
          {...invalid('productId')}>
          <option value="" disabled>Select a product…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
        <Field id={id('quantity')} label="Quantity" error={err1('quantity')}>
          <Input id={id('quantity')} name="quantity" type="number" inputMode="numeric" min={1} max={100}
            step={1} defaultValue={1} {...invalid('quantity')} />
        </Field>
        <span className="size-7" aria-hidden />
      </div>

      {more.map((m, i) => {
        const n = i + 2;
        const f = (k: string) => `items.${i + 1}.${k}`;
        return (
          <div key={m.key} className="grid grid-cols-[1fr_5rem_auto] items-end gap-2">
            <Field id={id(f('productId'))} label={`Product ${n}`} error={fieldError(f('productId'))}>
              <select id={id(f('productId'))} value={m.productId}
                onChange={(e) => { const v = e.currentTarget.value; setMore((all) => all.map((x) => (x.key === m.key ? { ...x, productId: v } : x))); }}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                <option value="" disabled>Select a product…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field id={id(f('quantity'))} label={`Quantity ${n}`} error={fieldError(f('quantity'))}>
              <Input id={id(f('quantity'))} type="number" inputMode="numeric" min={1} max={100} step={1} value={m.quantity}
                onChange={(e) => { const v = e.currentTarget.value; setMore((all) => all.map((x) => (x.key === m.key ? { ...x, quantity: v } : x))); }} />
            </Field>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${n}`}
              onClick={() => setMore((all) => all.filter((x) => x.key !== m.key))}><Trash2 aria-hidden /></Button>
          </div>
        );
      })}
      <div>
        <Button type="button" variant="outline" size="sm"
          onClick={() => setMore((all) => [...all, { key: ++nextKey.current, productId: '', quantity: '1' }])}>
          <Plus aria-hidden />Add another product
        </Button>
      </div>

      <Field id={id('customerId')} label="Customer" error={fieldError('customerId')}>
        <select id={id('customerId')} name="customerId" defaultValue=""
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
          {...invalid('customerId')}>
          <option value="" disabled>Select a customer…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>

      <Field id={id('caseRef')} label="Case reference" hint="optional" error={fieldError('caseRef')}>
        <Input id={id('caseRef')} name="caseRef" maxLength={40} autoComplete="off"
          placeholder="e.g. CASE-2291" {...invalid('caseRef')} />
      </Field>

      <Field id={id('dueDate')} label="Due date" error={fieldError('dueDate')}>
        <Input id={id('dueDate')} name="dueDate" type="date" defaultValue={defaultDue} {...invalid('dueDate')} />
      </Field>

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
    </>
  );
}

/**
 * Shown in place of the form when the order would be short of material: the user can go back
 * (the form keeps what they typed) or create it anyway (ADR-25).
 */
function ShortageStep({
  shortages, pending, onBack, onConfirm,
}: { shortages: Shortage[]; pending: boolean; onBack: () => void; onConfirm: () => void }) {
  const uid = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <section aria-labelledby={`${uid}-h`} aria-describedby={`${uid}-d`} className="grid gap-4">
      <div className="grid gap-1.5">
        <h3 id={`${uid}-h`} ref={heading} tabIndex={-1} className="font-semibold text-risk outline-none">
          Not enough material
        </h3>
        <p id={`${uid}-d`} className="text-muted-foreground">
          This order needs more than is available now. You can still create it: it will show as Material
          out of stock until a receipt covers it, and the steps listed can&apos;t start until then; the
          steps before them can.
        </p>
      </div>
      <ul aria-label="Short materials" className="grid gap-1 rounded-md bg-muted px-3 py-2 tabular-nums">
        {shortages.map((x) => (
          <li key={x.resourceId}>
            <span className="font-medium">{x.name}</span>: needs {formatQty(x.need, x.unit)},{' '}
            {formatQty(x.available, x.unit)} available
            {x.steps.length > 0 && <span className="text-muted-foreground"> · used at {stepsText(x.steps)}</span>}
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack} disabled={pending}>Go back</Button>
        <Button type="button" onClick={onConfirm} disabled={pending}>{pending ? 'Creating…' : 'Create anyway'}</Button>
      </DialogFooter>
    </section>
  );
}

export function NewOrderDialog(props: React.ComponentProps<typeof NewOrderDialogInner>) {
  return useCan('orders.manage') ? <NewOrderDialogInner {...props} /> : null;
}
