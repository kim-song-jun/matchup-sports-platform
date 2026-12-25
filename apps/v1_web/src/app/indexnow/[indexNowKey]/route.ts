import { configuredIndexNowKey } from '@/lib/indexnow-key';

export const dynamic = 'force-dynamic';

// `/<키>.txt` 가 `next.config.ts` 의 rewrite 로 여기 온다. 키 값은 요청 때 환경에서 읽는다.
export async function GET(_request: Request, { params }: { params: Promise<{ indexNowKey: string }> }) {
  const { indexNowKey } = await params;
  const configured = configuredIndexNowKey();
  if (configured === null || indexNowKey !== configured) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
  }
  return new Response(configured, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
      'X-Robots-Tag': 'noindex',
    },
  });
}
