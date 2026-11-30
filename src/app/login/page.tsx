import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { DEMO_CUSTOMER, DEMO_PASSWORD, DEMO_USERS, ROLE_LABEL } from '@/modules/identity';
import { currentUser } from '@/lib/session';
import { safeNext } from '@/lib/safe-next';
import { homeFor } from '@/lib/home';
import { BrandMark } from '@/components/brand-mark';
import { LoginForm } from '@/components/login-form';
import { GoogleButton } from '@/components/google-button';
import { GOOGLE_ERRORS, googleConfig } from '@/lib/google-oauth';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const googleError = typeof params.error === 'string' && Object.hasOwn(GOOGLE_ERRORS, params.error)
    ? GOOGLE_ERRORS[params.error as keyof typeof GOOGLE_ERRORS] : null;
  const google = googleConfig() !== null;
  const user = await currentUser();
  if (user) redirect(next === '/' ? homeFor(user.role) : next);
  const demo = [...DEMO_USERS, DEMO_CUSTOMER].map((u) => ({ username: u.username, name: u.name, role: ROLE_LABEL[u.role] }));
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
          <LoginForm next={next} demo={demo} demoPassword={DEMO_PASSWORD} />
          <div className="mt-5 grid gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
            {google && (
              <>
                <p>Hospital or clinic? Sign in with your Google account.</p>
                <GoogleButton href={`/auth/google${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`} />
              </>
            )}
            <p>
              {google ? 'Or ' : 'Hospital or clinic? '}
              <Link href="/signup" className="font-medium text-primary underline-offset-3 hover:underline">
                {google ? 'create a customer account with a password' : 'Create a customer account'}
              </Link>
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
