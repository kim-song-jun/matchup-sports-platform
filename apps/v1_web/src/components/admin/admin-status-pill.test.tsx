import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminInquiryStatusPill, AdminStatusPill } from './admin-status-pill';

describe('AdminStatusPill', () => {
  it('shows a stopped ad campaign as 중단 rather than the raw status code', () => {
    render(<AdminStatusPill status="stopped" />);

    expect(screen.getByText('중단')).toBeInTheDocument();
    expect(screen.queryByText('stopped')).not.toBeInTheDocument();
  });
});

describe('AdminInquiryStatusPill', () => {
  it('답할 접수 문의는 주황, 끝난 종결 문의는 흐린 회색으로 보인다', () => {
    render(
      <>
        <AdminInquiryStatusPill status="received" label="접수" />
        <AdminInquiryStatusPill status="closed" label="종결" />
      </>,
    );

    expect(screen.getByText('접수')).toHaveClass('text-[var(--orange700)]');
    expect(screen.getByText('종결')).toHaveClass('text-[var(--text-muted)]');
  });

  it('모집 마감(closed) 알약의 주황은 그대로다', () => {
    render(<AdminStatusPill status="closed" />);

    expect(screen.getByText('마감')).toHaveClass('text-[var(--orange700)]');
  });

  it('대관 예약 전용 상태 키(requested, waiting, rejected, expired)를 한국어 라벨과 시맨틱 톤으로 표시한다', () => {
    render(
      <>
        <AdminStatusPill status="requested" />
        <AdminStatusPill status="waiting" />
        <AdminStatusPill status="rejected" />
        <AdminStatusPill status="expired" />
      </>,
    );

    expect(screen.getByText('구장 확인 중')).toHaveClass('text-[var(--orange700)]');
    expect(screen.getByText('기다림')).toHaveClass('text-[var(--text-muted)]');
    expect(screen.getByText('거절')).toHaveClass('text-[var(--red700)]');
    expect(screen.getByText('기한 지남')).toHaveClass('text-[var(--text-muted)]');
  });
});
