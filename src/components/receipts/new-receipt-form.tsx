'use client';

import { useId, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { createReceiptAction } from '@/app/(app)/receipts/actions';
import { useOperatorName } from '@/components/operator-name';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Errors = { field?: string; message: string } | null;

function localToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p id={`${id}-error`} className="text-[0.8125rem] text-destructive">{error}</p>}
    </div>
  );
}

export function NewReceiptForm({
  materials, preselected,
}: { materials: { id: number; label: string }[]; preselected?: number }) {
  const router = useRouter();
  const operator = useOperatorName();
  const uid = useId();
  const id = (n: string) => `${uid}-${n}`;
  const [errors, setErrors] = useState<Errors>(null);
  const [pending, startTransition] = useTransition();
  const [today] = useState(localToday);

  const fieldError = (n: string) => (errors?.field === n ? errors.message : undefined);
  const invalid = (n: string) => (errors?.field === n ? { 'aria-invalid': true, 'aria-describedby': `${id(n)}-error` } : {});
  const known = ['supplier', 'receivedDate', 'resourceId'];
  const formError = errors && (!errors.field || !known.includes(errors.field)) ? errors.message : null;

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const input = {
      supplier: String(data.get('supplier') ?? ''),
      receivedDate: String(data.get('receivedDate') ?? ''),
      resourceId: String(data.get('resourceId') ?? ''),
    };
    startTransition(async () => {
      const res = await createReceiptAction(input, operator);
      if (res.ok && res.code) {
        toast.success(res.message);
        router.push(`/receipts/${res.code}`);
        return;
      }
      setErrors({ field: res.ok ? undefined : res.field, message: res.ok ? 'Something went wrong' : res.error });
      if (!res.ok && res.field) (form.elements.namedItem(res.field) as HTMLElement | null)?.focus?.();
    });
  }

  return (
    <form
      noValidate
      className="grid max-w-md gap-4"
      onSubmit={(e) => { e.preventDefault(); submit(e.currentTarget); }}
    >
      <Field id={id('supplier')} label="Supplier" error={fieldError('supplier')}>
        <Input id={id('supplier')} name="supplier" maxLength={80} autoComplete="off" {...invalid('supplier')} />
      </Field>
      <Field id={id('receivedDate')} label="Date received" error={fieldError('receivedDate')}>
        <Input id={id('receivedDate')} name="receivedDate" type="date" defaultValue={today} {...invalid('receivedDate')} />
      </Field>
      <Field id={id('resourceId')} label="Material" error={fieldError('resourceId')}>
        <select id={id('resourceId')} name="resourceId" defaultValue={preselected ?? ''}
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
          {...invalid('resourceId')}>
          <option value="" disabled>Select a material…</option>
          {materials.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </Field>
      {formError && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">{formError}</p>}
      <div>
        <Button type="submit" disabled={pending}>{pending ? 'Creating…' : 'Create draft'}</Button>
      </div>
    </form>
  );
}
