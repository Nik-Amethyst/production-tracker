import { describe, expect, it } from 'vitest';
import { homeFor, WORK_HOME } from '@/lib/home';

describe('homeFor', () => {
  it('sends people who run steps to the simple app and managers to the full app', () => {
    expect(homeFor('OPERATOR')).toBe(WORK_HOME);
    expect(homeFor('QA')).toBe('/work');
    expect(homeFor('PLANNER')).toBe('/');
    expect(homeFor('ADMIN')).toBe('/');
    expect(homeFor('CUSTOMER')).toBe('/portal');
  });
});
