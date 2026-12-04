import { describe, it, expect } from 'vitest';
import {
  applyManualEdit,
  creditSummary,
  creditUtilization,
  hasCreditLimit,
  parseDraft,
  previewEdit,
  type AccountDraft,
  type CreditAccount,
} from '../lib/finances/credit-cards';

function account(overrides: Partial<CreditAccount> = {}): CreditAccount {
  return {
    id: 'acct-1',
    name: 'CapitalOne QS',
    balance: 3491,
    apr: 18.49,
    monthlyPayment: 250,
    creditLimit: 10000,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

function draft(overrides: Partial<AccountDraft> = {}): AccountDraft {
  return {
    name: 'CapitalOne QS',
    balance: '3491',
    apr: '18.49',
    monthlyPayment: '250',
    dueDay: '',
    paymentMethod: '',
    creditLimit: '10000',
    ...overrides,
  };
}

describe('hasCreditLimit / creditUtilization', () => {
  it('treats a missing, zero or negative limit as not set', () => {
    expect(hasCreditLimit(account({ creditLimit: undefined }))).toBe(false);
    expect(hasCreditLimit(account({ creditLimit: 0 }))).toBe(false);
    expect(hasCreditLimit(account({ creditLimit: -5 }))).toBe(false);
    expect(hasCreditLimit(account({ creditLimit: 500 }))).toBe(true);
    expect(creditUtilization(account({ creditLimit: undefined }))).toBeNull();
  });

  it('is balance over limit, and may exceed 1 when over limit', () => {
    expect(creditUtilization(account({ balance: 2500, creditLimit: 10000 }))).toBeCloseTo(0.25);
    expect(creditUtilization(account({ balance: 11000, creditLimit: 10000 }))).toBeCloseTo(1.1);
  });
});

describe('creditSummary', () => {
  it('sums limits and balances across the lines that have a limit only', () => {
    const s = creditSummary([
      account({ balance: 3000, creditLimit: 10000 }),
      account({ id: 'b', balance: 1000, creditLimit: 5000 }),
      account({ id: 'c', balance: 2314, creditLimit: undefined }), // BNPL, no revolving limit
    ]);
    expect(s.totalLimit).toBe(15000);
    expect(s.used).toBe(4000);
    expect(s.available).toBe(11000);
    expect(s.utilization).toBeCloseTo(4000 / 15000);
    expect(s.limitedCount).toBe(2);
    expect(s.unlimitedCount).toBe(1);
  });

  it('reports nothing available (not a negative) when balances exceed limits', () => {
    const s = creditSummary([account({ balance: 12000, creditLimit: 10000 })]);
    expect(s.available).toBe(0);
    expect(s.utilization).toBeCloseTo(1.2);
  });

  it('is all zeros with no limits set', () => {
    const s = creditSummary([account({ creditLimit: undefined })]);
    expect(s).toEqual({ totalLimit: 0, used: 0, available: 0, utilization: 0, limitedCount: 0, unlimitedCount: 1 });
  });
});

describe('parseDraft credit limit', () => {
  it('parses a positive limit and clears on blank, zero or garbage', () => {
    expect(parseDraft(draft({ creditLimit: '12500.50' })).creditLimit).toBe(12500.5);
    expect(parseDraft(draft({ creditLimit: '' })).creditLimit).toBeNull();
    expect(parseDraft(draft({ creditLimit: '  ' })).creditLimit).toBeNull();
    expect(parseDraft(draft({ creditLimit: '0' })).creditLimit).toBeNull();
    expect(parseDraft(draft({ creditLimit: 'abc' })).creditLimit).toBeNull();
  });
});

describe('applyManualEdit credit limit', () => {
  const now = '2026-12-04T00:00:00.000Z';

  it('sets, keeps and clears following the dueDay semantics', () => {
    const base = account({ creditLimit: 10000 });
    const edit = { name: base.name, balance: base.balance, apr: base.apr, monthlyPayment: base.monthlyPayment };
    expect(applyManualEdit(base, { ...edit, creditLimit: 15000 }, now).creditLimit).toBe(15000);
    expect(applyManualEdit(base, edit, now).creditLimit).toBe(10000);
    expect('creditLimit' in applyManualEdit(base, { ...edit, creditLimit: null }, now)).toBe(false);
  });

  it('previews the typed limit so the Total Credit Available card updates live', () => {
    const preview = previewEdit(account({ balance: 3491, creditLimit: 10000 }), draft({ creditLimit: '20000' }));
    expect(preview.creditLimit).toBe(20000);
    expect(creditUtilization(preview)).toBeCloseTo(3491 / 20000);
  });
});
