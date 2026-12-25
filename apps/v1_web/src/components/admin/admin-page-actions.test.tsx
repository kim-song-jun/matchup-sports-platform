import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import {
  ADMIN_DANGER_GROUP,
  AdminActionsHost,
  AdminPageActions,
  arrangeAdminActionItems,
  useAdminPageActionItems,
} from './admin-page-actions';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/tournaments/t-1/bracket' }));

let media: ReturnType<typeof installMatchMedia>;

beforeEach(() => {
  media = installMatchMedia(390);
});

afterEach(() => {
  media.restore();
  __resetOverlayHistoryForTests();
});

/** 시트 안 항목 줄을 화면 순서대로 — 스위치(role=switch)도 버튼 요소라 같이 잡는다. */
const sheetRows = (sheet: HTMLElement) =>
  Array.from(sheet.querySelectorAll('button')).filter((button) => button.getAttribute('aria-label') !== '닫기');

const item = (key: string, extra: Partial<ActionSheetAction> = {}): ActionSheetAction =>
  ({ key, label: key, onSelect: vi.fn(), ...extra }) as ActionSheetAction;

describe('arrangeAdminActionItems', () => {
  it('같은 묶음을 처음 나온 자리로 모으고 위험 묶음은 맨 아래, 그 안에서도 빨간 항목이 마지막이다', () => {
    const arranged = arrangeAdminActionItems([
      item('a1', { groupLabel: '가' }),
      item('cancel', { groupLabel: ADMIN_DANGER_GROUP, destructive: true }),
      item('b1', { groupLabel: '나' }),
      item('a2', { groupLabel: '가' }),
      item('revert', { groupLabel: ADMIN_DANGER_GROUP }),
      item('reset', { groupLabel: ADMIN_DANGER_GROUP, destructive: true }),
    ]);
    expect(arranged.map((entry) => entry.key)).toEqual(['a1', 'a2', 'b1', 'revert', 'cancel', 'reset']);
  });
});

describe('AdminPageActions — 폰(768 미만)', () => {
  const items = [
    item('fill', { label: '빈 자리 무작위 채우기', groupLabel: '팀 채우기' }),
    item('visibility', { label: '참가자에게 공개', groupLabel: '공개·화면', checked: true, description: '공개 중' }),
    item('cancel', { label: '대회 취소하기', groupLabel: ADMIN_DANGER_GROUP, destructive: true }),
    item('locked', { label: '시간 일괄 배정', groupLabel: '팀 채우기', disabled: true, disabledReason: '경기가 없어요.' }),
  ];

  it('주 버튼과 「설정」 하나만 보이고 펼친 버튼·⋯ 은 없다', () => {
    render(
      <AdminPageActions
        items={items}
        primary={<button type="button">현장 운영</button>}
        expanded={<button type="button">펼친 버튼</button>}
      />,
    );
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['현장 운영', '설정']);
    expect(screen.getByRole('button', { name: '설정' })).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('button', { name: '설정·더보기' })).not.toBeInTheDocument();
  });

  it('주 버튼이 없으면 「설정」만 남고, 항목이 없으면 그것도 없다', () => {
    const { unmount } = render(<AdminPageActions items={items} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    unmount();
    render(<AdminPageActions items={[]} primary={<button type="button">주</button>} />);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['주']);
  });

  it('「설정」을 누르면 묶음 제목과 항목이 시트에 열리고 위험 항목이 맨 아래에 있다', () => {
    render(<AdminPageActions items={items} />);
    const trigger = screen.getByRole('button', { name: '설정' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const sheet = screen.getByRole('dialog', { name: '설정·더보기' });
    expect(sheetRows(sheet).map((row) => row.textContent)).toEqual([
      expect.stringContaining('빈 자리 무작위 채우기'),
      expect.stringContaining('시간 일괄 배정'),
      expect.stringContaining('참가자에게 공개'),
      expect.stringContaining('대회 취소하기'),
    ]);
    expect(within(sheet).getByText('팀 채우기')).toBeInTheDocument();
    expect(within(sheet).getByText('되돌리기 어려운 동작')).toBeInTheDocument();
  });

  it('스위치 항목은 switch 역할과 켜짐 상태를 말하고 눌러야 onSelect 가 불린다', () => {
    const visibility = items[1] as Extract<ActionSheetAction, { onSelect: () => void }>;
    render(<AdminPageActions items={items} />);
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const sw = within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('switch', { name: /참가자에게 공개/ });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveTextContent('공개 중');
    expect(visibility.onSelect).not.toHaveBeenCalled();
    fireEvent.click(sw);
    expect(visibility.onSelect).toHaveBeenCalledTimes(1);
  });

  it('누를 수 없는 항목은 이유를 보이고 눌러도 아무 일이 없다', () => {
    const locked = items[3] as Extract<ActionSheetAction, { onSelect: () => void }>;
    render(<AdminPageActions items={items} />);
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const row = within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: /시간 일괄 배정/ });
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent('경기가 없어요.');
    fireEvent.click(row);
    expect(locked.onSelect).not.toHaveBeenCalled();
  });
});

describe('AdminPageActions — 펼친 폭(768 이상)', () => {
  beforeEach(() => media.setWidth(1440));

  it('펼친 버튼 + ⋯ 이고 주 버튼·「설정」 글자 버튼은 없다', () => {
    render(
      <AdminPageActions
        items={[item('staff', { label: '스태프 배정' })]}
        primary={<button type="button">현장 운영</button>}
        expanded={<button type="button">전체 화면 보기</button>}
      />,
    );
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
      '전체 화면 보기',
      '설정·더보기',
    ]);
    expect(screen.queryByRole('button', { name: '현장 운영' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
  });

  it('⋯ 팝오버와 폰 시트가 같은 배열에서 같은 항목·같은 순서로 나온다', () => {
    const items = [
      item('x', { label: '엑셀 올리기', groupLabel: '엑셀' }),
      item('cancel', { label: '대회 취소하기', groupLabel: ADMIN_DANGER_GROUP, destructive: true }),
      item('tools', { label: '시간 일괄 배정', groupLabel: '시간·구장' }),
    ];
    const { unmount } = render(<AdminPageActions items={items} />);
    fireEvent.click(screen.getByRole('button', { name: '설정·더보기' }));
    const desktop = within(screen.getByRole('menu', { name: '설정·더보기' })).getAllByRole('menuitem').map((row) => row.textContent);
    unmount();

    media.setWidth(390);
    render(<AdminPageActions items={items} />);
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const phone = sheetRows(screen.getByRole('dialog', { name: '설정·더보기' })).map((row) => row.textContent);

    expect(desktop).toHaveLength(3);
    expect(desktop[desktop.length - 1]).toContain('대회 취소하기');
    expect(phone).toEqual(desktop);
  });
});

describe('useAdminPageActionItems — 화면 안 도구가 같은 패널에 합쳐진다', () => {
  function Contributor({ onPick, label = '대진표 엑셀' }: { onPick: (key: string) => void; label?: string }) {
    useAdminPageActionItems('excel', [{ key: 'excel', label, groupLabel: '엑셀', onSelect: () => onPick(label) }]);
    return null;
  }

  const base = [item('staff', { label: '스태프 배정', groupLabel: '운영' })];

  it('호스트 안의 기여 항목이 헤더 항목 앞에 붙고 기여가 사라지면 같이 사라진다', () => {
    function Screen({ withContributor }: { withContributor: boolean }) {
      return (
        <AdminActionsHost>
          <AdminPageActions items={base} />
          {withContributor ? <Contributor onPick={vi.fn()} /> : null}
        </AdminActionsHost>
      );
    }
    const { rerender } = render(<Screen withContributor />);
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    let names = sheetRows(screen.getByRole('dialog', { name: '설정·더보기' }));
    expect(names.map((row) => row.textContent)).toEqual([expect.stringContaining('대진표 엑셀'), expect.stringContaining('스태프 배정')]);
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));

    rerender(<Screen withContributor={false} />);
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    names = sheetRows(screen.getByRole('dialog', { name: '설정·더보기' }));
    expect(names.map((row) => row.textContent)).toEqual([expect.stringContaining('스태프 배정')]);
  });

  it('보이는 값이 바뀌면 패널이 갱신되고, 같은 항목의 최신 onSelect 가 불린다', () => {
    const calls: string[] = [];
    function Screen() {
      const [version, setVersion] = useState(1);
      return (
        <AdminActionsHost>
          <AdminPageActions items={[]} />
          <Contributor label="대진표 엑셀" onPick={(label) => calls.push(`${label}#${version}`)} />
          <button type="button" onClick={() => setVersion((value) => value + 1)}>다시 그리기</button>
        </AdminActionsHost>
      );
    }
    render(<Screen />);
    fireEvent.click(screen.getByRole('button', { name: '다시 그리기' }));
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: /대진표 엑셀/ }));
    expect(calls).toEqual(['대진표 엑셀#2']);
  });

  it('헤더가 없는 화면(호스트 밖)에서는 올릴 곳이 없어 조용히 지나간다', () => {
    expect(() => render(<Contributor onPick={vi.fn()} />)).not.toThrow();
  });
});
