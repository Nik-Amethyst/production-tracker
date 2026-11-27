'use client';

/**
 * Last resort when the root layout itself fails (OWASP A10, ADR-31): it replaces the whole document,
 * so it brings its own html and body and no app styles. Generic message and digest only.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: '2.5rem auto', maxWidth: '60ch', padding: '0 1rem' }}>
        <h1>Something went wrong</h1>
        <p>The app could not be shown. Nothing was changed. Try again in a moment.</p>
        {error.digest && <p style={{ fontFamily: 'monospace', color: '#555' }}>Reference {error.digest}</p>}
        <button type="button" onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
