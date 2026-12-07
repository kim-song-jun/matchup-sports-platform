import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CoverImageUploader } from './cover-image-uploader';

function previewSrc(value: string | null) {
  const { container } = render(<CoverImageUploader value={value} onSelectFile={() => {}} onClear={() => {}} />);
  return container.querySelector('img')?.getAttribute('src') ?? '';
}

describe('CoverImageUploader 미리보기', () => {
  it('업로드된 커버는 원본이 아니라 최적화기를 거쳐 받는다', () => {
    const src = new URL(previewSrc('/uploads/2026/11/cover.jpg'), 'http://localhost');
    expect(src.pathname).toBe('/_next/image');
    expect(src.searchParams.get('url')).toBe('/uploads/2026/11/cover.jpg');
  });

  it('올리기 전 blob 미리보기는 최적화기로 보내지 않는다', () => {
    expect(previewSrc('blob:https://teameet.co.kr/3f2a')).toBe('blob:https://teameet.co.kr/3f2a');
  });

  it('미리보기 박스를 누르면 파일 선택이 열리고 비활성 상태에서는 열리지 않는다', () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const { rerender } = render(<CoverImageUploader value={null} onSelectFile={() => {}} onClear={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: '커버 이미지 미리보기 눌러서 선택' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    rerender(<CoverImageUploader value={null} onSelectFile={() => {}} onClear={() => {}} disabled />);
    expect(screen.queryByRole('button', { name: /미리보기 눌러서/ })).toBeNull();
    clickSpy.mockRestore();
  });
});
