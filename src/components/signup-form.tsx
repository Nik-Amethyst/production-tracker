'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { signUpAction } from '@/app/signup/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Field = { name: string; label: string; type?: string; autoComplete: string; hint?: string; optional?: boolean };

const FIELDS: Field[] = [
  { name: 'organisation', label: 'Hospital or clinic', autoComplete: 'organization' },
  { name: 'name', label: 'Your name', autoComplete: 'name' },
  { name: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', optional: true },
  { name: 'username', label: 'Username', autoComplete: 'username', hint: '3–32 characters: a–z, 0–9, dot, dash or underscore' },
  { name: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' },
];

/** Customer sign-up (ADR-38): one form, errors shown on the field they are about. */
export function SignUpForm({ minPassword }: { minPassword: number }) {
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
        const data = Object.fromEntries(FIELDS.map((f) => [f.name, String(new FormData(form).get(f.name) ?? '')]));
        setError(null);
        startTransition(async () => {
          const r = await signUpAction(data);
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
        const hint = f.name === 'password' ? `At least ${minPassword} characters` : f.hint;
        return (
          <div key={f.name} className="grid gap-1.5">
            <Label htmlFor={id}>{f.label}{f.optional && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
            <Input id={id} name={f.name} type={f.type ?? 'text'} autoComplete={f.autoComplete}
              autoCapitalize={f.name === 'username' || f.name === 'email' ? 'none' : undefined}
              spellCheck={f.name === 'username' || f.name === 'email' ? false : undefined}
              required={!f.optional} aria-invalid={bad || undefined}
              aria-describedby={[hint && `${id}-hint`, bad && `${id}-err`].filter(Boolean).join(' ') || undefined} />
            {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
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
