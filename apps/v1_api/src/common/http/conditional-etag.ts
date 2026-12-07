import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

const REQUIRED_VARY_HEADERS = ['Cookie', 'Authorization'] as const;

export function computeWeakEtag(payload: unknown): string {
  const serialized = JSON.stringify(payload) ?? 'undefined';
  const digest = createHash('sha256').update(serialized, 'utf8').digest('hex').slice(0, 24);
  return `W/"${digest}"`;
}

function parseIfNoneMatchTags(raw: string): string[] {
  const tags: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '"') {
      inQuotes = !inQuotes;
      current += char;
    } else if (char === ',' && !inQuotes) {
      const trimmed = current.trim();
      if (trimmed.length > 0) tags.push(trimmed);
      current = '';
    } else {
      current += char;
    }
  }

  const tail = current.trim();
  if (tail.length > 0) tags.push(tail);
  return tags;
}

/**
 * RFC 9110 §8.8.3 / §13.1.2 weak entity-tag comparison:
 * strips optional case-sensitive `W/` prefix and compares quoted opaque-tags byte-for-byte.
 */
function opaqueTagOf(entityTag: string): string | null {
  const trimmed = entityTag.trim();
  const candidate = trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed;
  if (candidate.length >= 2 && candidate.startsWith('"') && candidate.endsWith('"')) {
    return candidate;
  }
  return null;
}

function mergeVaryHeaders(
  res: Pick<Response, 'setHeader'> & Partial<Pick<Response, 'getHeader'>>,
): string {
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Vary') : undefined;
  const raw = Array.isArray(existing) ? existing.join(',') : typeof existing === 'string' ? existing : '';
  const tokens = raw
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  for (const required of REQUIRED_VARY_HEADERS) {
    if (!tokens.some((token) => token.toLowerCase() === required.toLowerCase())) {
      tokens.push(required);
    }
  }
  return tokens.join(', ');
}

export function applyConditionalEtag(
  req: Pick<Request, 'headers'>,
  res: Pick<Response, 'setHeader' | 'status'> & Partial<Pick<Response, 'getHeader'>>,
  etag: string,
  cacheControl = 'private, no-cache',
): boolean {
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Vary', mergeVaryHeaders(res));

  const headerValue = req.headers?.['if-none-match'];
  const rawIfNoneMatch = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  if (!rawIfNoneMatch) {
    return false;
  }

  const expectedOpaque = opaqueTagOf(etag);
  const candidates = parseIfNoneMatchTags(rawIfNoneMatch);

  const matched = candidates.some((candidate) => {
    if (candidate === '*') return true;
    const candidateOpaque = opaqueTagOf(candidate);
    if (expectedOpaque !== null && candidateOpaque !== null) {
      return candidateOpaque === expectedOpaque;
    }
    return candidate === etag.trim();
  });

  if (!matched) {
    return false;
  }

  res.status(304);
  return true;
}
