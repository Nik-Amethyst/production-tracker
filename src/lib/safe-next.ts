/**
 * Where to go after sign-in: only a path on this site (OWASP A01, open redirect). Parsed the way a
 * browser would, so tricks like "/\t/evil.example" (tabs and newlines are dropped, leaving
 * "//evil.example") or "/\\evil.example" resolve off-site and are refused.
 */
export function safeNext(raw: string | string[] | undefined): string {
  const next = typeof raw === 'string' ? raw : '';
  if (!next.startsWith('/')) return '/';
  try {
    const base = 'http://this-site.invalid';
    const url = new URL(next, base);
    if (url.origin !== base) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}
