/** Optional free-text actor: trimmed, max 40 chars, empty -> null. */
export function normaliseActor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().slice(0, 40).trim();
  return s === '' ? null : s;
}
