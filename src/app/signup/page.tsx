import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MIN_PASSWORD } from '@/modules/identity';
import { currentUser } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { BrandMark } from '@/components/brand-mark';
import { SignUpForm } from '@/components/signup-form';
import { GoogleButton } from '@/components/google-button';
import { googleConfig } from '@/lib/google-oauth';

export const metadata: Metadata = { title: 'Create a customer account' };

/** Customer sign-up (ADR-38). Staff accounts are made by an admin on the Users page, never here. */
export default async function SignUpPage() {
  const user = await currentUser();
  if (user) redirect(homeFor(user.role));
  return (
    <main className="grid min-h-dvh place-items-center bg-sidebar px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark className="h-4 w-12 shrink-0 text-primary" />
          <span className="leading-tight">
            <span className="block font-semibold">Production Tracker</span>
            <span className="block text-xs text-muted-foreground">Customer portal</span>
          </span>
        </div>
        <div className="rounded-xl border border-border bg-background p-6 shadow-xs">
          <h1 className="text-lg font-semibold">Create a customer account</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            For hospitals and clinics: order implants and follow each order through production.
          </p>
          {googleConfig() && (
            <div className="mt-5 grid gap-3">
              <GoogleButton href="/auth/google" label="Sign up with Google" />
              <p className="text-center text-xs text-muted-foreground">or with a username and password</p>
            </div>
          )}
          <SignUpForm minPassword={MIN_PASSWORD} />
          <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-primary underline-offset-3 hover:underline">Sign in</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
