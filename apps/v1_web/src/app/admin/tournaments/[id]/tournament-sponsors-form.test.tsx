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

  // motion-audit 그룹6(F5 admin button press) — active:scale-[0.98] 가
  // transition-colors 안에만 있어 transform 이 transition-property 에서 빠져 있었다
  // (Tailwind의 transition-colors는 color/background-color/border-color 등만 대상으로
  // 하고 transform은 포함하지 않는다) → 눌렀다 뗄 때 스케일이 0ms 로 즉시 스냅했다.
  // transition-colors 와 transition-transform 을 나란히 두면 둘 다 transition-property 를
  // 덮어써 마지막 것만 남는다(Copilot) — 색과 transform 이 **한 유틸** 안에 함께 있어야 한다.
  it('제출 버튼의 transition-property 에 색과 transform 이 한 유틸 안에 함께 있어 press 가 스냅하지 않는다', () => {
    renderForm();

    const submitBtn = screen.getByRole('button', { name: '협찬 추가' });
    const transitionUtils = submitBtn.className.split(/\s+/).filter((c) => c.startsWith('transition-'));
    expect(transitionUtils).toHaveLength(1);
    expect(transitionUtils[0]).toMatch(/^transition-\[.*background-color.*transform.*\]$/);
    expect(submitBtn.className).toMatch(/active:scale-\[0\.98\]/);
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
