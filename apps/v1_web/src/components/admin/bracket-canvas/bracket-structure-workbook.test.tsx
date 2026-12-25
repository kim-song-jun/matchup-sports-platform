import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { liveV1DataSource, V1DataSourceProvider } from '@/components/providers/v1-data-source';
import { emptyBracketWorkbook } from '@/lib/empty-bracket-workbook';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import { BracketStructureWorkbook } from './bracket-structure-workbook';

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => { media = installMatchMedia(390); });
afterEach(() => { cleanup(); media.restore(); __resetOverlayHistoryForTests(); });

it('파일 미리보기 후 생성하고, 실패 후 재시도에는 같은 요청 ID를 쓴다', async () => {
  const book = emptyBracketWorkbook('cup');
  book.getWorksheet('경기 생성')!.addRow(['F', 'final', '결승', '결승전']);
  const bytes = await book.xlsx.writeBuffer();
  const post = vi.fn().mockRejectedValueOnce(new Error('응답 지연')).mockResolvedValueOnce({ fixtures: 1 });
  render(<QueryClientProvider client={new QueryClient()}>
    <V1DataSourceProvider source={{ ...liveV1DataSource, v1Post: post }}>
      <AdminActionsHost>
        <AdminPageActions items={[]} />
        <BracketStructureWorkbook id="cup" format="knockout" canWrite />
      </AdminActionsHost>
    </V1DataSourceProvider>
  </QueryClientProvider>);
  // 엑셀 도구는 화면 머리 「설정」 패널의 항목이고, 고르면 넓은 작업은 옆 시트로 열린다.
  expect(screen.queryByRole('dialog', { name: '빈 대진 엑셀로 만들기' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '설정' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: /빈 대진 엑셀로 만들기/ }));
  const sheet = screen.getByRole('dialog', { name: '빈 대진 엑셀로 만들기' });
  fireEvent.change(sheet.querySelector('input[type=file]')!, {
    target: { files: [{ size: bytes.byteLength, arrayBuffer: async () => bytes }] },
  });
  const apply = await screen.findByRole('button', { name: '대진 생성' });
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await screen.findByText('응답 지연');
  fireEvent.click(apply);
  await screen.findByText('대진에 반영했어요.');
  expect(post.mock.calls).toHaveLength(2);
  expect(post.mock.calls[0]).toEqual(['/admin/tournaments/cup/bracket/workbook', {
    requestId: expect.any(String), fixtures: [{ key: 'F', phase: 'final', group: '결승', round: '결승전' }],
  }]);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});

it('768 이상에서는 「빈 대진 엑셀로 만들기」 상자가 화면에 접이식으로 있고 「설정·더보기」 에는 없다', () => {
  media.setWidth(1440);
  const { container } = render(<QueryClientProvider client={new QueryClient()}>
    <V1DataSourceProvider source={liveV1DataSource}>
      <AdminActionsHost>
        <AdminPageActions items={[{ key: 'other', label: '다른 항목', groupLabel: '운영', onSelect: () => {} }]} />
        <BracketStructureWorkbook id="cup" format="knockout" canWrite />
      </AdminActionsHost>
    </V1DataSourceProvider>
  </QueryClientProvider>);

  expect(Array.from(container.querySelectorAll('details > summary')).map((summary) => summary.textContent)).toEqual(['빈 대진 엑셀로 만들기']);
  expect(within(container).getByRole('button', { name: '양식 다운로드', hidden: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '설정·더보기' }));
  expect(within(screen.getByRole('menu', { name: '설정·더보기' })).queryByRole('menuitem', { name: /엑셀/ })).not.toBeInTheDocument();
});
