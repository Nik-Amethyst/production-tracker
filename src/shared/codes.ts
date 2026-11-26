import { z } from 'zod';

/** Non-UOM codes: trimmed, upper-cased, 2–20 of A–Z 0–9 and "-". Fixed after creation. */
export const codeSchema = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]{2,20}$/, 'Code must be 2–20 characters: A–Z, 0–9 and -'));

/** UOM codes: 1–10 of letters, digits, ³ ² / and "."; case is kept. */
export const uomCodeSchema = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().regex(/^[A-Za-z0-9³²/.]{1,10}$/, 'Unit code must be 1–10 characters: letters, digits, ³, ² / and .'));

/** Names: 1–80 characters after trimming. */
export const nameSchema = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().min(1, 'Name is required').max(80, 'Name must be 80 characters or fewer'));
