import { describe, it, expect } from 'vitest';
import { splitByUse } from '../lib/finances/credit-cards';

const line = (id: string, balance: number) => ({ id, balance });

describe('splitByUse', () => {
  it('keeps lines with a balance first and $0 lines in a second group', () => {
    const { inUse, notInUse } = splitByUse([line('venmo', 862), line('affirm', 0), line('citi', 7999), line('slate', 0)]);
    expect(inUse.map((a) => a.id)).toEqual(['venmo', 'citi']);
    expect(notInUse.map((a) => a.id)).toEqual(['affirm', 'slate']);
  });

  it('preserves the given order inside each group', () => {
    const { inUse, notInUse } = splitByUse([line('b', 0), line('c', 5), line('a', 0), line('d', 1)]);
    expect(inUse.map((a) => a.id)).toEqual(['c', 'd']);
    expect(notInUse.map((a) => a.id)).toEqual(['b', 'a']);
  });

  it('treats a negative balance (overpaid line) as not in use', () => {
    expect(splitByUse([line('x', -12)]).notInUse).toHaveLength(1);
  });

  it('returns an empty not-in-use group when every line carries a balance', () => {
    const { inUse, notInUse } = splitByUse([line('a', 1), line('b', 2)]);
    expect(inUse).toHaveLength(2);
    expect(notInUse).toEqual([]);
  });
});
