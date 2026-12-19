import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { liveV1DataSource, V1DataSourceProvider } from '@/components/providers/v1-data-source';
import { emptyBracketWorkbook } from '@/lib/empty-bracket-workbook';
import { BracketStructureWorkbook } from './bracket-structure-workbook';

afterEach(cleanup);

it('파일 미리보기 후 생성하고, 실패 후 재시도에는 같은 요청 ID를 쓴다', async () => {
  const book = emptyBracketWorkbook('cup');
  book.getWorksheet('경기 생성')!.addRow(['F', 'final', '결승', '결승전']);
  const bytes = await book.xlsx.writeBuffer();
  const post = vi.fn().mockRejectedValueOnce(new Error('응답 지연')).mockResolvedValueOnce({ fixtures: 1 });
  const { container } = render(<QueryClientProvider client={new QueryClient()}>
    <V1DataSourceProvider source={{ ...liveV1DataSource, v1Post: post }}>
      <BracketStructureWorkbook id="cup" format="knockout" canWrite />
    </V1DataSourceProvider>
  </QueryClientProvider>);
  fireEvent.click(screen.getByText('빈 대진 엑셀로 만들기'));
  fireEvent.change(container.querySelector('input[type=file]')!, {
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
