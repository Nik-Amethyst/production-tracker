import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { DEMO_CUSTOMER, DEMO_PASSWORD, DEMO_USERS, ROLE_LABEL } from '@/modules/identity';
import { currentUser } from '@/lib/session';
import { safeNext } from '@/lib/safe-next';
import { homeFor } from '@/lib/home';
import { BrandMark } from '@/components/brand-mark';
import { LoginForm } from '@/components/login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeNext((await searchParams).next);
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
          <LoginForm next={next} demo={demo} demoPassword={DEMO_PASSWORD} />
          <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
            Hospital or clinic?{' '}
            <Link href="/signup" className="font-medium text-primary underline-offset-3 hover:underline">Create a customer account</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
