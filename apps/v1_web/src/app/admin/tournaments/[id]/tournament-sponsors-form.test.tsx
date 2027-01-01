import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { publicAssetPath } from '@/lib/assets';
import { resolveNextImageSrc } from '@/test/next-image';
import { emptySponsorForm } from './tournament-sponsors-admin-model';
import { TournamentSponsorForm } from './tournament-sponsors-form';

function renderForm(overrides: Partial<Parameters<typeof TournamentSponsorForm>[0]> = {}) {
  const props: Parameters<typeof TournamentSponsorForm>[0] = {
    form: emptySponsorForm,
    mode: 'create',
    pending: false,
    uploadingLogo: false,
    onSelectLogo: vi.fn(),
    onSubmit: vi.fn(),
    setField: vi.fn(),
    ...overrides,
  };
  return { ...render(<TournamentSponsorForm {...props} />), props };
}

describe('TournamentSponsorForm', () => {
  it('accepts an image file instead of exposing a logo URL input', () => {
    const { props } = renderForm();
    const file = new File(['logo'], 'partner-logo.png', { type: 'image/png' });

    expect(screen.queryByLabelText('로고 URL')).not.toBeInTheDocument();
    const input = screen.getByLabelText('협찬사 로고 파일 선택');
    expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');

    fireEvent.change(input, { target: { files: [file] } });
    expect(props.onSelectLogo).toHaveBeenCalledWith(file);
  });

  it('제목과 버튼이 하는 말은 되풀이하지 않고, 로고는 파일 조건만 한 줄로 말한다', () => {
    const { container } = renderForm();

    expect(screen.getByText('JPG·PNG·WebP, 10MB까지 · 정사각형·가로 로고')).toBeInTheDocument();
    expect(container.textContent).not.toContain('이벤트 결과를 관리해요');
  });

  it('previews and removes an uploaded logo URL through the form contract', () => {
    const setField = vi.fn();
    renderForm({
      form: { ...emptySponsorForm, logoUrl: '/uploads/2026/08/partner.webp' },
      setField,
    });

    expect(resolveNextImageSrc(screen.getByAltText('선택한 협찬사 로고 미리보기'))).toBe(
      publicAssetPath('/uploads/2026/08/partner.webp'),
    );
    // 공용 CoverImageUploader 재사용으로 제거 버튼 라벨이 공용 문구('이미지 제거')가 됐다 —
    // 계약(누르면 logoUrl 을 비운다)은 동일.
    fireEvent.click(screen.getByRole('button', { name: '이미지 제거' }));
    expect(setField).toHaveBeenCalledWith('logoUrl', '');
  });

  // 공용 AdminButton 으로 통일해 커스텀 active:scale 스냅 버그(motion-audit F5)를 없앤다.
  it('제출 버튼은 공용 AdminButton 을 쓰며 스냅을 유발하는 active:scale 을 중복하지 않는다', () => {
    renderForm();

    const submitBtn = screen.getByRole('button', { name: '협찬 추가' });
    expect(submitBtn.className).toContain('bg-[var(--blue500)]');
    expect(submitBtn.className).not.toMatch(/active:scale-/);
  });

  it('blocks saving and reports the real error while the logo upload is unresolved', () => {
    renderForm({
      form: { ...emptySponsorForm, name: '파트너사' },
      uploadingLogo: true,
      logoUploadError: '이미지 형식을 확인해 주세요.',
    });

    expect(screen.getByRole('button', { name: '협찬 추가' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('이미지 형식을 확인해 주세요.');
  });
});
