'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { googleSignUpAction } from '@/app/signup/google/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Field = { name: 'organisation' | 'name' | 'phone'; label: string; type?: string; autoComplete: string; optional?: boolean };
const FIELDS: Field[] = [
  { name: 'organisation', label: 'Hospital or clinic', autoComplete: 'organization' },
  { name: 'name', label: 'Your name', autoComplete: 'name' },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', optional: true },
];

/** The rest of a Google sign-up (ADR-44): Google gave the email; the person names their hospital. */
export function GoogleSignUpForm({ name }: { name: string }) {
  const router = useRouter();
  const uid = useId();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      noValidate
      className="mt-5 grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const data = Object.fromEntries(FIELDS.map((f) => [f.name, String(fd.get(f.name) ?? '')]));
        setError(null);
        startTransition(async () => {
          const r = await googleSignUpAction(data);
          if (r.ok) {
            router.replace(r.home);
            router.refresh();
            return;
          }
          setError({ message: r.error, field: r.field });
          const el = r.field ? form.elements.namedItem(r.field) : null;
          if (el instanceof HTMLInputElement) el.focus();
        });
      }}
    >
      {FIELDS.map((f) => {
        const id = `${uid}-${f.name}`;
        const bad = error?.field === f.name;
        return (
          <div key={f.name} className="grid gap-1.5">
            <Label htmlFor={id}>{f.label}{f.optional && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
            <Input id={id} name={f.name} type={f.type ?? 'text'} autoComplete={f.autoComplete} required={!f.optional}
              defaultValue={f.name === 'name' ? name : undefined}
              aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-err` : undefined} />
            {bad && <p id={`${id}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>}
          </div>
        );
      })}
      {error && !FIELDS.some((f) => f.name === error.field) && (
        <p role="alert" className="text-[0.8125rem] text-destructive">{error.message}</p>
      )}
      <Button type="submit" disabled={pending}>{pending ? 'Creating account…' : 'Create account'}</Button>
    </form>
  );
}
