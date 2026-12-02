import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { safeNext } from '@/lib/safe-next';
import { homeFor } from '@/lib/home';
import { BrandMark } from '@/components/brand-mark';
import { LoginForm } from '@/components/login-form';
import { GOOGLE_ERRORS } from '@/lib/google-oauth';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const googleError = typeof params.error === 'string' && Object.hasOwn(GOOGLE_ERRORS, params.error)
    ? GOOGLE_ERRORS[params.error as keyof typeof GOOGLE_ERRORS] : null;
  const user = await currentUser();
  if (user) redirect(next === '/' ? homeFor(user.role) : next);
  return (
    <main className="grid min-h-dvh place-items-center bg-sidebar px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark className="h-4 w-12 shrink-0 text-primary" />
          <span className="leading-tight">
            <span className="block font-semibold">Production Tracker</span>
            <span className="block text-xs text-muted-foreground">Implant line</span>
          </span>
        </div>
        <div className="rounded-xl border border-border bg-background p-6 shadow-xs">
          <h1 className="text-lg font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-muted-foreground">Your name is recorded on everything you change.</p>
          {googleError && <p role="alert" className="mt-4 rounded-md border border-destructive/40 px-3 py-2 text-[0.8125rem] text-destructive">{googleError}</p>}
          {/* Accounts are given out with the app (README); customers sign up at /signup (ADR-38). */}
          <LoginForm next={next} />
        </div>
      </div>
    </main>
  );
}
