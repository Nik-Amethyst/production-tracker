import { describe, expect, it } from 'vitest';
import { can, hashPassword, refusal, verifyPassword } from '@/modules/identity';

describe('passwords', () => {
  it('verifies the password it hashed and nothing else', () => {
    const h = hashPassword('demo');
    expect(h).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(verifyPassword('demo', h)).toBe(true);
    expect(verifyPassword('Demo', h)).toBe(false);
  });

  it('salts each hash', () => {
    expect(hashPassword('demo')).not.toBe(hashPassword('demo'));
  });

  it('rejects stored values it did not write', () => {
    expect(verifyPassword('demo', '')).toBe(false);
    expect(verifyPassword('demo', 'demo')).toBe(false);
    expect(verifyPassword('demo', 'scrypt$00$11')).toBe(false);
    expect(verifyPassword('demo', 'bcrypt$aa$' + 'b'.repeat(128))).toBe(false);
  });
});

describe('permissions', () => {
  it('lets admin do everything', () => {
    for (const p of ['users.manage', 'demo.reset', 'steps.run', 'lots.hold'] as const) expect(can('ADMIN', p)).toBe(true);
  });

  it('gives each other role only its own work', () => {
    expect(can('PLANNER', 'orders.manage')).toBe(true);
    expect(can('PLANNER', 'steps.run')).toBe(false);
    expect(can('OPERATOR', 'steps.run')).toBe(true);
    expect(can('OPERATOR', 'inspection.decide')).toBe(false);
    expect(can('QA', 'inspection.decide')).toBe(true);
    expect(can('QA', 'lots.hold')).toBe(true);
    expect(can('QA', 'users.manage')).toBe(false);
  });

  it('words a refusal with the role and the action', () => {
    expect(refusal('OPERATOR', 'orders.manage')).toBe('Your role (Operator) cannot create, cancel or ship orders.');
  });
});
