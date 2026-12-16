import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { TransformInterceptor } from './transform.interceptor';

function contextWithStatus(statusCode: number | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({
      getResponse: () => (statusCode === undefined ? undefined : { statusCode }),
    }),
  } as unknown as ExecutionContext;
}

describe('TransformInterceptor', () => {
  const interceptor = new TransformInterceptor();

  it('wraps non-304 payloads in the standard success envelope', async () => {
    const next: CallHandler = { handle: () => of({ ok: true }) };
    const result = await lastValueFrom(interceptor.intercept(contextWithStatus(200), next));

    expect(result).toEqual({
      status: 'success',
      data: { ok: true },
      timestamp: expect.any(String),
    });
  });

  it('returns undefined without envelope when statusCode is 304', async () => {
    const next: CallHandler = { handle: () => of(undefined) };
    const result = await lastValueFrom(interceptor.intercept(contextWithStatus(304), next));

    expect(result).toBeUndefined();
  });

  it('wraps normally when HTTP response is absent', async () => {
    const next: CallHandler = { handle: () => of('value') };
    const result = await lastValueFrom(interceptor.intercept(contextWithStatus(undefined), next));

    expect(result).toEqual({
      status: 'success',
      data: 'value',
      timestamp: expect.any(String),
    });
  });
});
