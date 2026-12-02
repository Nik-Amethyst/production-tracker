'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { signInAction } from '@/app/login/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const uid = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const userRef = useRef<HTMLInputElement>(null);

  function go(username: string, password: string) {
    setError(null);
    startTransition(async () => {
      const r = await signInAction(username, password);
      if (r.ok) {
        // No ?next= (next is "/"): open the app for this role (the simple app for operators and QA).
        router.replace(next === '/' && r.home ? r.home : next);
        router.refresh();
        return;
      }
      setError(r.error);
      userRef.current?.focus();
    });
  }

  return (
    <>
      <form
        noValidate
        className="mt-5 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          go(String(d.get('username') ?? ''), String(d.get('password') ?? ''));
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${uid}-u`}>Username</Label>
          <Input ref={userRef} id={`${uid}-u`} name="username" autoComplete="username" autoCapitalize="none"
            spellCheck={false} required aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${uid}-err` : undefined} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${uid}-p`}>Password</Label>
          <Input id={`${uid}-p`} name="password" type="password" autoComplete="current-password" required
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${uid}-err` : undefined} />
        </div>
        {error && <p id={`${uid}-err`} role="alert" className="text-[0.8125rem] text-destructive">{error}</p>}
        <Button type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</Button>
      </form>
    </>
  );
}
