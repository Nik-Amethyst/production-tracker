'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';

const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  linked: { ok: true, text: 'Google connected: you can now sign in with Google.' },
  'google-taken': { ok: false, text: 'That Google account is already linked to another account.' },
  'google-cancelled': { ok: false, text: 'Google sign-in was cancelled.' },
  'google-failed': { ok: false, text: 'Google did not confirm the sign-in. Try again.' },
  'google-unverified': { ok: false, text: 'Google has not verified that email address.' },
  'google-off': { ok: false, text: 'Sign in with Google is not set up on this server.' },
};

/** Says how linking Google went (ADR-44), once, then takes `?google=` off the address. */
export function GoogleLinkNotice() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const code = params.get('google');
  useEffect(() => {
    const m = code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : undefined;
    if (!m) return;
    if (m.ok) toast.success(m.text); else toast.error(m.text);
    router.replace(path);
  }, [code, path, router]);
  return null;
}
