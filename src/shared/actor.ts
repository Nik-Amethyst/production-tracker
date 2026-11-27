/** Actor name as stored on events and movements: trimmed, max 40 chars, empty -> null. Defensive: the name now comes from the signed-in user (ADR-30). */
export function normaliseActor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().slice(0, 40).trim();
  return s === '' ? null : s;
}
