import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { applyConditionalEtag, computeWeakEtag } from './conditional-etag';

function mockResponse(initialHeaders: Record<string, string | string[]> = {}) {
  const headers = new Map<string, string | string[]>(
    Object.entries(initialHeaders).map(([key, value]) => [key.toLowerCase(), value]),
  );
  let statusCode = 200;
  return {
    get statusCode() {
      return statusCode;
    },
    setHeader: jest.fn((name: string, value: string | string[]) => {
      headers.set(name.toLowerCase(), value);
    }),
    getHeader: jest.fn((name: string) => headers.get(name.toLowerCase())),
    status: jest.fn((code: number) => {
      statusCode = code;
    }),
    headers,
  };
}

describe('conditional-etag', () => {
  describe('computeWeakEtag', () => {
    it('returns W/"<24-char sha256>" deterministic over JSON representation', () => {
      const payload = { id: 't1', items: [{ score: 2 }], updatedAt: new Date('2026-12-01T00:00:00.000Z') };
      const etag = computeWeakEtag(payload);
      const expected = createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 24);

      expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
      expect(etag).toBe(`W/"${expected}"`);
      expect(computeWeakEtag(payload)).toBe(etag);
    });

    it('produces distinct ETags when payload changes or is undefined vs null', () => {
      expect(computeWeakEtag({ count: 1 })).not.toBe(computeWeakEtag({ count: 2 }));
      expect(computeWeakEtag(undefined)).not.toBe(computeWeakEtag(null));
    });
  });

  describe('applyConditionalEtag', () => {
    it('sets ETag, Cache-Control, and Vary headers and returns false when If-None-Match is absent', () => {
      const req = { headers: {} } as Request;
      const res = mockResponse();

      const matched = applyConditionalEtag(req, res as unknown as Response, 'W/"abc123"');

      expect(matched).toBe(false);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith('ETag', 'W/"abc123"');
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-cache');
      expect(res.setHeader).toHaveBeenCalledWith('Vary', 'Cookie, Authorization');
    });

    it('preserves existing Vary tokens (e.g. Origin from CORS) while appending Cookie and Authorization', () => {
      const req = { headers: {} } as Request;
      const res = mockResponse({ Vary: 'Origin, Cookie' });

      applyConditionalEtag(req, res as unknown as Response, 'W/"abc123"', 'private, max-age=0');

      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, max-age=0');
      expect(res.setHeader).toHaveBeenCalledWith('Vary', 'Origin, Cookie, Authorization');
    });

    it('returns true and sets status 304 on exact weak ETag match', () => {
      const req = { headers: { 'if-none-match': 'W/"abc123"' } } as unknown as Request;
      const res = mockResponse();

      const matched = applyConditionalEtag(req, res as unknown as Response, 'W/"abc123"');

      expect(matched).toBe(true);
      expect(res.status).toHaveBeenCalledWith(304);
    });

    it('performs RFC 9110 weak comparison across strong/weak tags and comma-separated lists', () => {
      const reqStrong = { headers: { 'if-none-match': '"abc123"' } } as unknown as Request;
      const resStrong = mockResponse();
      expect(applyConditionalEtag(reqStrong, resStrong as unknown as Response, 'W/"abc123"')).toBe(true);
      expect(resStrong.status).toHaveBeenCalledWith(304);

      const reqList = { headers: { 'if-none-match': '"other", W/"def,ghi", W/"abc123"' } } as unknown as Request;
      const resList = mockResponse();
      expect(applyConditionalEtag(reqList, resList as unknown as Response, 'W/"abc123"')).toBe(true);
      expect(resList.status).toHaveBeenCalledWith(304);

      const reqQuotedComma = { headers: { 'if-none-match': 'W/"a,b", "c"' } } as unknown as Request;
      const resQuotedComma = mockResponse();
      expect(applyConditionalEtag(reqQuotedComma, resQuotedComma as unknown as Response, 'W/"a,b"')).toBe(true);
      expect(resQuotedComma.status).toHaveBeenCalledWith(304);
    });

    it('matches wildcard * and ignores case-incorrect lowercase w/ prefix per RFC 9110', () => {
      const reqWildcard = { headers: { 'if-none-match': '*' } } as unknown as Request;
      const resWildcard = mockResponse();
      expect(applyConditionalEtag(reqWildcard, resWildcard as unknown as Response, 'W/"abc123"')).toBe(true);
      expect(resWildcard.status).toHaveBeenCalledWith(304);

      const reqLower = { headers: { 'if-none-match': 'w/"abc123"' } } as unknown as Request;
      const resLower = mockResponse();
      expect(applyConditionalEtag(reqLower, resLower as unknown as Response, 'W/"abc123"')).toBe(false);
      expect(resLower.status).not.toHaveBeenCalled();
    });

    it('returns false without setting 304 when If-None-Match does not match', () => {
      const req = { headers: { 'if-none-match': 'W/"different"' } } as unknown as Request;
      const res = mockResponse();

      const matched = applyConditionalEtag(req, res as unknown as Response, 'W/"abc123"');

      expect(matched).toBe(false);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith('ETag', 'W/"abc123"');
    });
  });
});
