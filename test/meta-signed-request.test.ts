import { describe, expect, it } from 'vitest';
import { buildMetaSignedRequest, parseMetaSignedRequest } from '@/lib/content/meta-signed-request';

describe('parseMetaSignedRequest', () => {
  const secret = 'test-secret';
  it('round-trips a valid request', () => {
    const sr = buildMetaSignedRequest({ user_id: '30072726085685118', issued_at: 1 }, secret);
    expect(parseMetaSignedRequest(sr, secret)?.user_id).toBe('30072726085685118');
  });
  it('rejects a wrong secret, a tampered payload and junk', () => {
    const sr = buildMetaSignedRequest({ user_id: 'u' }, secret);
    expect(parseMetaSignedRequest(sr, 'other')).toBeNull();
    const [sig, body] = sr.split('.');
    const tampered = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: 'v' })).toString('base64url');
    expect(parseMetaSignedRequest(`${sig}.${tampered}`, secret)).toBeNull();
    expect(parseMetaSignedRequest(body, secret)).toBeNull();
    expect(parseMetaSignedRequest('', secret)).toBeNull();
    expect(parseMetaSignedRequest(sr, '')).toBeNull();
  });
});
