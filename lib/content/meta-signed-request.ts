/**
 * Meta "signed_request" verification, as used by the Threads / Facebook
 * uninstall and data-deletion callbacks. Format: `<base64url(sig)>.<base64url(json)>`
 * where sig = HMAC-SHA256(payload, appSecret). Pure: no I/O.
 */

import { createHmac, timingSafeEqual } from 'crypto';

export interface MetaSignedRequestPayload {
  algorithm?: string;
  issued_at?: number;
  user_id?: string | number;
  [key: string]: unknown;
}

function b64urlDecode(s: string): Buffer {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

/** Returns the payload when the signature matches, otherwise null. */
export function parseMetaSignedRequest(signedRequest: string | null | undefined, appSecret: string): MetaSignedRequestPayload | null {
  if (!signedRequest || !appSecret) return null;
  const dot = signedRequest.indexOf('.');
  if (dot <= 0) return null;
  const sigPart = signedRequest.slice(0, dot);
  const payloadPart = signedRequest.slice(dot + 1);
  let sig: Buffer;
  let payload: MetaSignedRequestPayload;
  try {
    sig = b64urlDecode(sigPart);
    payload = JSON.parse(b64urlDecode(payloadPart).toString('utf8')) as MetaSignedRequestPayload;
  } catch {
    return null;
  }
  if ((payload.algorithm ?? 'HMAC-SHA256').toUpperCase() !== 'HMAC-SHA256') return null;
  const expected = createHmac('sha256', appSecret).update(payloadPart).digest();
  if (expected.length !== sig.length || !timingSafeEqual(expected, sig)) return null;
  return payload;
}

/** Build one (for tests and local checks). */
export function buildMetaSignedRequest(payload: Record<string, unknown>, appSecret: string): string {
  const body = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', ...payload })).toString('base64url');
  const sig = createHmac('sha256', appSecret).update(body).digest('base64url');
  return `${sig}.${body}`;
}
