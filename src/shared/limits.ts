/** Server-side input bounds, mirrored by the forms (maxLength / client checks). */
export const MAX_QTY = 1_000_000;
export const MAX_TEXT = 500;

export const MAX_QTY_TEXT = '1,000,000';

/** Trimmed text longer than MAX_TEXT? */
export const tooLong = (s: string | undefined | null): boolean => (s ?? '').trim().length > MAX_TEXT;
