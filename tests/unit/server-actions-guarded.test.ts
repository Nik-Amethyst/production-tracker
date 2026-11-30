import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Broken access control guard (OWASP A01, ADR-30): every exported function in a 'use server' file is
 * a POST endpoint anyone can call, whatever the page shows. Each must check the session or the role
 * before doing anything. A new action without a check fails here.
 */
// Sign-up is public like sign-in; it can only create a customer account (ADR-38). Finishing a
// Google sign-up (ADR-44) too, and it needs the cookie Google's callback set.
const PUBLIC = new Set(['signInAction', 'signOutAction', 'signUpAction', 'googleSignUpAction']);
const CHECKS = /\b(authorize|authCtx|as|currentUser)\(/;

function serverFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return serverFiles(p);
    return /\.tsx?$/.test(e.name) && /^\s*['"]use server['"]/.test(fs.readFileSync(p, 'utf8')) ? [p] : [];
  });
}

/** Each exported function's source, up to the next top-level export. */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const starts = [...src.matchAll(/^export async function (\w+)\(/gm)];
  return starts.map((m) => {
    const end = src.slice(m.index! + 1).search(/^export /m);
    return { name: m[1], body: end < 0 ? src.slice(m.index!) : src.slice(m.index!, m.index! + 1 + end) };
  });
}

const files = serverFiles(path.join(process.cwd(), 'src'));

describe('server actions', () => {
  it('finds the server action files', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  for (const file of files) {
    const rel = path.relative(process.cwd(), file);
    const src = fs.readFileSync(file, 'utf8');
    it(`${rel} exports only async functions`, () => {
      expect(src).not.toMatch(/^export (const|let|function |class )/m);
    });
    for (const fn of exportedFunctions(src)) {
      if (PUBLIC.has(fn.name)) continue;
      it(`${rel} › ${fn.name} checks the session or role`, () => {
        expect(fn.body, `${fn.name} must call authorize(), authCtx(), as() or currentUser()`).toMatch(CHECKS);
      });
    }
  }
});
