'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Shown inside the app shell when a page fails to render (OWASP A10, ADR-31). It never shows the
 * error itself (production strips it anyway), only the digest that matches the server log line.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div role="alert" className="max-w-[60ch] py-10">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Something went wrong</h1>
      <p className="mt-2 text-muted-foreground">
        This page could not be shown. Nothing was changed. Try again; if it keeps happening, give the
        reference below to whoever runs the app.
      </p>
      {error.digest && <p className="mt-3 font-mono text-[0.8125rem] text-muted-foreground">Reference {error.digest}</p>}
      <Button className="mt-5" onClick={reset}>Try again</Button>
    </div>
  );
}
