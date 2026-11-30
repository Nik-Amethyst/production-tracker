import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/shared/db/client';
import { pendingGoogleSignUp } from '@/modules/identity';
import { currentUser } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { GOOGLE_SIGN_UP_COOKIE } from '@/lib/google-oauth';
import { BrandMark } from '@/components/brand-mark';
import { GoogleSignUpForm } from '@/components/google-signup-form';

export const metadata: Metadata = { title: 'Finish creating your account' };

/** After Google, for someone new (ADR-44): which hospital they order for. */
export default async function GoogleSignUpPage() {
  const user = await currentUser();
  if (user) redirect(homeFor(user.role));
  const who = pendingGoogleSignUp(getDb(), (await cookies()).get(GOOGLE_SIGN_UP_COOKIE)?.value, new Date());
  if (!who) redirect('/login?error=google-expired');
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
          <h1 className="text-lg font-semibold">Finish creating your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Signed in with Google as <span className="font-medium text-foreground" data-testid="google-email">{who.email}</span>.
            Tell us which hospital or clinic you order for.
          </p>
          <GoogleSignUpForm name={who.name} />
          <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
            Not you?{' '}
            <Link href="/login" className="font-medium text-primary underline-offset-3 hover:underline">Back to sign in</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
