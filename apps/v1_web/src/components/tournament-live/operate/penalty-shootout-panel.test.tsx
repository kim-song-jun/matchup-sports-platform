import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PenaltyShootoutPanel } from './penalty-shootout-panel';
import type { GameSide } from '@/types/game-operations';
import type { PenaltyKick } from '@/lib/penalty-shootout';

/**
 * 승부차기 패널의 **키보드 단독 사용 계약**.
 *
 * 이 패널은 다른 모달과 달리 처음 열렸을 때 버튼이 거의 전부 잠겨 있다 — 선축(먼저 차는
 * 팀)을 고르기 전에는 성공·실패가 잠기고, 킥이 없으니 되돌리기도, 결판이 안 났으니 종료도
 * 잠긴다. 그래서 열린 직후 다이얼로그 안에서 **활성화된 요소는 닫기 버튼과 선축 라디오
 * 둘뿐**이고, 포커스 트랩이 라디오를 못 보면 남는 tab stop이 닫기 버튼 하나가 되어 Tab도
 * Shift+Tab도 그 버튼으로 되감긴다. 즉 키보드 사용자는 선축을 고를 수 없고 → 킥을 기록할
 * 수 없고 → 승부차기를 아예 진행할 수 없다(WCAG 2.1.2 keyboard trap).
 *
 * 마우스로는 멀쩡히 동작하므로 이 결함은 **오직 키보드 경로에서만** 드러난다.
 */

const HOME: GameSide = {
  id: 's-home',
  gameId: 'g-1',
  sideKey: 'HOME',
  teamId: null,
  displayNameSnapshot: '강남 풋살 클럽',
  createdAt: '',
  updatedAt: '',
};
const AWAY: GameSide = {
  id: 's-away',
  gameId: 'g-1',
  sideKey: 'AWAY',
  teamId: null,
  displayNameSnapshot: '성수 풋살 클럽',
  createdAt: '',
  updatedAt: '',
};

function renderPanel(
  overrides: {
    kicks?: readonly PenaltyKick[];
    firstKickSideId?: string | null;
    sides?: readonly GameSide[];
    onSelectFirstKicker?: (sideId: string) => void;
    onFinish?: (options: { readonly override: boolean }) => void;
    onRecordKick?: (sideId: string, result: 'SCORED' | 'MISSED') => void;
    onUndoLastKick?: () => void;
    onCancel?: () => void;
    policy?: { readonly earlyStop: boolean };
  } = {},
) {
  const onSelectFirstKicker = overrides.onSelectFirstKicker ?? vi.fn();
  const onFinish = overrides.onFinish ?? vi.fn();
  const onRecordKick = overrides.onRecordKick ?? vi.fn();
  const onUndoLastKick = overrides.onUndoLastKick ?? vi.fn();
  const onCancel = overrides.onCancel ?? vi.fn();
  const { unmount } = render(
    <PenaltyShootoutPanel
      sides={overrides.sides ?? [HOME, AWAY]}
      kicks={overrides.kicks ?? []}
      firstKickSideId={overrides.firstKickSideId ?? null}
      onSelectFirstKicker={onSelectFirstKicker}
      onRecordKick={onRecordKick}
      onUndoLastKick={onUndoLastKick}
      onFinish={onFinish}
      onCancel={onCancel}
      policy={overrides.policy ?? { earlyStop: true }}
      finishing={false}
    />,
  );
  return { onSelectFirstKicker, onFinish, onRecordKick, onUndoLastKick, onCancel, unmount };
}

describe('PenaltyShootoutPanel — 키보드 접근성', () => {
  it('패널을 열고 Tab만으로 선축 라디오에 도달해 선택할 수 있다', async () => {
    const user = userEvent.setup();
    const { onSelectFirstKicker } = renderPanel();

    const panel = screen.getByRole('dialog', { name: '승부차기' });
    // 포커스는 다이얼로그 안(닫기 버튼)으로 간다. 공용 훅은 이 이동을 60ms 미룬다 —
    // 마운트 트랜지션 뒤로 보내, 그 사이 사용자가 패널 안 다른 필드를 먼저 클릭해
    // 타이핑을 시작했으면 되채가지 않기 위해서다. 그래서 기다렸다 확인한다.
    await waitFor(() => expect(panel).toContainElement(document.activeElement as HTMLElement));

    // 트랩이 라디오를 못 보면 여기서 포커스가 닫기 버튼에 갇혀 라디오에 영원히 못 간다.
    await user.tab();

    const homeRadio = within(panel).getByLabelText('강남 풋살 클럽');
    expect(homeRadio).toHaveFocus();

    // 도달만이 아니라 실제로 고를 수 있어야 한다 — 라디오는 Space로 선택한다.
    await user.keyboard(' ');
    expect(onSelectFirstKicker).toHaveBeenCalledWith('s-home');
  });

  it('Shift+Tab으로도 다이얼로그 안을 순환한다 — 포커스가 밖으로 새지 않는다', async () => {
    const user = userEvent.setup();
    renderPanel();

    const panel = screen.getByRole('dialog', { name: '승부차기' });
    await user.tab({ shift: true });

    expect(panel).toContainElement(document.activeElement as HTMLElement);
  });

  /**
   * 선축을 고른 뒤에는 성공/실패가 열려 tab stop이 늘어난다. 라디오 그룹의 tab stop은
   * **체크된 것 하나뿐**이라, 트랩이 라디오 두 개를 모두 세면 `last`가 영원히 포커스를
   * 받지 못하는 요소가 되어 되감기가 발동하지 않는다(= Tab이 다이얼로그 밖으로 샌다).
   */
  it('선축을 고른 뒤 Tab을 계속 눌러도 포커스가 다이얼로그를 벗어나지 않는다', async () => {
    const user = userEvent.setup();
    renderPanel({ firstKickSideId: 's-home' });

    const panel = screen.getByRole('dialog', { name: '승부차기' });
    for (let i = 0; i < 8; i += 1) {
      await user.tab();
      expect(panel).toContainElement(document.activeElement as HTMLElement);
    }
  });
});

describe('PenaltyShootoutPanel — 종료가 잠긴 사유 안내', () => {
  it('사이드가 2개가 아니면 선축을 골라도 "상대 팀이 정해지지 않았다"고 알려준다', () => {
    // 선축을 이미 골랐는데도 "먼저 차는 팀을 골라주세요."가 계속 뜨면, 운영자는 시키는
    // 대로 했는데 문구가 안 바뀌어 무엇을 해야 할지 알 수 없는 막다른 길에 빠진다.
    renderPanel({ sides: [HOME], firstKickSideId: 's-home' });

    expect(screen.getByText('상대 팀이 정해지지 않아 승부차기를 기록할 수 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '승부차기 종료' })).toBeDisabled();
  });

  it('선축을 고르기 전에는 성공/실패가 잠기고 선축을 고르라고 안내한다', () => {
    renderPanel();

    expect(screen.getByRole('button', { name: /성공/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /실패/ })).toBeDisabled();
    expect(screen.getByText('먼저 차는 팀을 골라주세요.')).toBeInTheDocument();
  });
});

/**
 * 승부차기가 **규칙보다 먼저 끝나는** 현장 상황을 운영자가 기록할 수 있는가.
 *
 * 한 팀이 기권하거나 선수가 없어 더 못 차면 두 팀의 킥 수가 어긋난 채로 경기가 끝난다.
 * 자동 판정(`penaltyShootoutOutcome`)만 믿으면 그 상태에서는 "승부차기 종료"가 영원히
 * 잠겨 있어, 운영자가 경기를 닫으려면 **차지도 않은 킥을 지어내야** 한다 — 잘못된 기록을
 * 막으려고 만든 가드가 오히려 기록을 조작하게 만드는 셈이다. 그래서 우회 종료를 둔다.
 *
 * 다만 우회를 **아무 데나 열면 안 된다**: 점수가 같으면 서버가 되돌리므로(422), 그 버튼은
 * 눌러도 실패만 하는 거짓 출구가 된다. 아래 세 테스트가 그 경계를 고정한다.
 */
describe('PenaltyShootoutPanel — 규칙보다 먼저 끝난 승부차기 닫기', () => {
  const kick = (sideId: string, result: 'SCORED' | 'MISSED'): PenaltyKick => ({ sideId, result });

  it('킥 수가 달라 자동 판정이 멈추면 "그래도 종료"가 나타나고, 누르면 override로 올라간다', async () => {
    const user = userEvent.setup();
    // 홈 2킥 2점 / 원정 1킥 0점 — 원정이 남은 킥을 다 넣으면 역전 가능해 규칙상 미결이다.
    const { onFinish } = renderPanel({
      firstKickSideId: HOME.id,
      kicks: [kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'), kick(HOME.id, 'SCORED')],
    });
    const panel = screen.getByRole('dialog', { name: '승부차기' });

    // 자동 종료는 잠겨 있어야 한다 — 우회가 자동 종료를 대체하는 게 아니라 곁에 붙는 것이다.
    expect(within(panel).getByRole('button', { name: '승부차기 종료' })).toBeDisabled();

    const override = within(panel).getByRole('button', { name: '그래도 종료' });
    await user.click(override);
    expect(onFinish).toHaveBeenCalledWith({ override: true });
  });

  it('점수가 같으면 "그래도 종료"를 주지 않는다 — 눌러도 서버가 되돌린다', () => {
    renderPanel({
      firstKickSideId: HOME.id,
      kicks: [kick(HOME.id, 'SCORED'), kick(AWAY.id, 'SCORED')],
    });
    const panel = screen.getByRole('dialog', { name: '승부차기' });

    expect(within(panel).getByRole('button', { name: '승부차기 종료' })).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: '그래도 종료' })).toBeNull();
  });

  it('규칙상 결판난 상태에서는 "그래도 종료"가 없고 자동 종료가 override 없이 올라간다', async () => {
    const user = userEvent.setup();
    // 각 3킥, 홈 3점 : 원정 0점 — 잔여 2킥으로 역전 불가라 자동으로 결판이다.
    const { onFinish } = renderPanel({
      firstKickSideId: HOME.id,
      kicks: [
        kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
        kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
        kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
      ],
    });
    const panel = screen.getByRole('dialog', { name: '승부차기' });

    expect(within(panel).queryByRole('button', { name: '그래도 종료' })).toBeNull();
    await user.click(within(panel).getByRole('button', { name: '승부차기 종료' }));
    expect(onFinish).toHaveBeenCalledWith({ override: false });
  });
});

describe('PenaltyShootoutPanel — 정규 시간 스코어 (2026-08-18 실화면 반영)', () => {
  /**
   * 이 패널은 화면 중앙 모달이라 뒤의 스코어보드를 통째로 가린다. 정규 시간이 몇 대 몇으로
   * 끝나 승부차기까지 왔는지는 승부차기 내내 필요한 정보인데, 가려지면 확인할 방법이 없다.
   */
  it('정규 시간 스코어를 패널 안에 보여준다', () => {
    render(
      <PenaltyShootoutPanel
        sides={[HOME, AWAY]}
        kicks={[]}
        firstKickSideId={null}
        onSelectFirstKicker={vi.fn()}
        onRecordKick={vi.fn()}
        onUndoLastKick={vi.fn()}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
        regulationScoreBySideId={new Map([[HOME.id, 2], [AWAY.id, 2]])}
        policy={{ earlyStop: true }}
        finishing={false}
      />,
    );
    expect(screen.getByText('정규 시간')).toBeInTheDocument();
    expect(screen.getByText('2 : 2')).toBeInTheDocument();
  });

  it('스코어를 안 넘기면 그 줄을 그리지 않는다 — 빈 자리를 만들지 않는다', () => {
    render(
      <PenaltyShootoutPanel
        sides={[HOME, AWAY]}
        kicks={[]}
        firstKickSideId={null}
        onSelectFirstKicker={vi.fn()}
        onRecordKick={vi.fn()}
        onUndoLastKick={vi.fn()}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
        policy={{ earlyStop: true }}
        finishing={false}
      />,
    );
    expect(screen.queryByText('정규 시간')).toBeNull();
  });
});

/**
 * 결판이 난 뒤에는 킥 입력이 막혀야 한다. 막히지 않으면 응답 킥이 한 번 더 기록되어
 * 결판이 풀리고(킥 수 불일치) 자동 종료가 잠겨, "그래도 종료"로만 닫을 수 있게 된다.
 */
describe('PenaltyShootoutPanel — 결판 뒤 킥 입력', () => {
  const kick = (sideId: string, result: 'SCORED' | 'MISSED'): PenaltyKick => ({ sideId, result });
  // 각 3킥, 홈 3점 : 원정 0점 — earlyStop 이든 아니든 결판이다.
  const decidedKicks = [
    kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
    kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
    kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
  ];

  it('결판이 나면 성공/실패가 잠기고, 되돌리기와 종료는 열려 있다', async () => {
    const user = userEvent.setup();
    const { onRecordKick, onUndoLastKick } = renderPanel({ firstKickSideId: HOME.id, kicks: decidedKicks });
    const panel = screen.getByRole('dialog', { name: '승부차기' });

    expect(within(panel).getByRole('button', { name: /성공/ })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: /실패/ })).toBeDisabled();
    await user.click(within(panel).getByRole('button', { name: /성공/ }));
    expect(onRecordKick).not.toHaveBeenCalled();

    expect(within(panel).getByRole('button', { name: '승부차기 종료' })).toBeEnabled();
    await user.click(within(panel).getByRole('button', { name: '방금 킥 되돌리기' }));
    expect(onUndoLastKick).toHaveBeenCalledTimes(1);
    expect(within(panel).getByText(/결판이 났어요/)).toBeInTheDocument();
  });

  it('끝까지 차는 정책에서도 같은 킥 수로 점수가 갈리면 잠기고, 아직 미결인 국면은 열려 있다', () => {
    // 3킥씩 홈 3 : 원정 2 — 끝까지 차는 정책은 같은 횟수에 점수가 갈리면 결판이다.
    const lead = [
      kick(HOME.id, 'SCORED'), kick(AWAY.id, 'SCORED'),
      kick(HOME.id, 'SCORED'), kick(AWAY.id, 'SCORED'),
      kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED'),
    ];
    const { unmount } = renderPanel({ policy: { earlyStop: false }, firstKickSideId: HOME.id, kicks: lead });
    expect(screen.getByRole('button', { name: /성공/ })).toBeDisabled();
    unmount();

    // 같은 점수 차라도 홈이 한 번 더 찬 국면(응답 킥 남음)은 미결이라 원정이 차야 한다.
    renderPanel({ policy: { earlyStop: false }, firstKickSideId: HOME.id, kicks: lead.slice(0, 5) });
    expect(screen.getByRole('button', { name: /성공/ })).toBeEnabled();
    expect(screen.queryByText(/결판이 났어요/)).toBeNull();
  });
});

describe('PenaltyShootoutPanel — 데이터 유실 가드 및 대비 토큰', () => {
  const kick = (sideId: string, result: 'SCORED' | 'MISSED'): PenaltyKick => ({ sideId, result });

  it('성공/실패 버튼은 라이트·다크 공용 고대비 토큰(--static-green/--static-red)을 쓴다', () => {
    renderPanel({ firstKickSideId: HOME.id });
    expect(screen.getByRole('button', { name: /성공/ })).toHaveClass('bg-[var(--static-green)]', 'text-[var(--static-white)]');
    expect(screen.getByRole('button', { name: /실패/ })).toHaveClass('bg-[var(--static-red)]', 'text-[var(--static-white)]');
  });

  it('킥이 하나도 없고 선축도 없으면 배경 클릭으로 바로 닫힌다', async () => {
    const user = userEvent.setup();
    const { onCancel } = renderPanel();
    const scrim = screen.getByRole('dialog', { name: '승부차기' }).parentElement as HTMLElement;

    await user.click(scrim);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('선축 선택 후 또는 킥 기록 후에는 배경 클릭으로 닫히지 않는다', async () => {
    const user = userEvent.setup();
    const { onCancel, unmount } = renderPanel({ firstKickSideId: HOME.id });
    await user.click(screen.getByRole('dialog', { name: '승부차기' }).parentElement as HTMLElement);
    expect(onCancel).not.toHaveBeenCalled();
    unmount();

    const { onCancel: onCancelWithKicks } = renderPanel({
      firstKickSideId: HOME.id,
      kicks: [kick(HOME.id, 'SCORED')],
    });
    await user.click(screen.getByRole('dialog', { name: '승부차기' }).parentElement as HTMLElement);
    expect(onCancelWithKicks).not.toHaveBeenCalled();
  });

  it('킥이 기록된 상태에서 X 버튼 또는 ESC를 누르면 확인 모달을 거친다', async () => {
    const user = userEvent.setup();
    const { onCancel } = renderPanel({
      firstKickSideId: HOME.id,
      kicks: [kick(HOME.id, 'SCORED'), kick(AWAY.id, 'MISSED')],
    });

    await user.click(screen.getByRole('button', { name: '승부차기 입력 닫기' }));
    const confirmDialog = await screen.findByRole('dialog', { name: '승부차기 입력을 닫을까요?' });
    expect(within(confirmDialog).getByText(/지금까지 기록한 2개의 킥이 모두 사라져요/)).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(within(confirmDialog).getByRole('button', { name: '계속 입력' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '승부차기 입력을 닫을까요?' })).toBeNull());
    expect(onCancel).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    const escConfirmDialog = await screen.findByRole('dialog', { name: '승부차기 입력을 닫을까요?' });
    await user.click(within(escConfirmDialog).getByRole('button', { name: '입력 닫기' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });
});
