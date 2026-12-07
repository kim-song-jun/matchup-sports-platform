import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { latestLineupForDisplay, latestOperableLineup, LineupGrid, lineupPositionLabel, matchesPlayerQuery, rosterForSide } from './lineup-grid';
import type { GameLineup, GameLineupParticipant, GameSide } from '@/types/game-operations';

// ─────────────────────────────────────────────────────────────────────────────
// 1차 대회(2026-08-15~16) 회고 — 실시간 입력을 "후보 선수들에게 물어보고 얘기하면서"
// 진행했다. 스쿼드가 15~20명이면 등번호순 정렬만으로는 스크롤하며 눈으로 훑어야
// 하고, 경기 중 그 몇 초가 곧 오입력이다.
//
// 이 스위트가 지키는 계약:
//   ① 등번호와 이름 **양쪽**으로 찾힌다 (운영자가 아는 정보가 둘 중 하나다)
//   ② 교체 대상 선택처럼 이미 좁혀진 목록에는 검색창을 띄우지 않는다
//   ③ 검색이 목록을 비웠을 때 "명단이 없다"고 오인시키지 않는다
// ─────────────────────────────────────────────────────────────────────────────

function side(id: string, name: string, sideKey: 'HOME' | 'AWAY'): GameSide {
  return {
    id,
    gameId: 'g-1',
    sideKey,
    teamId: null,
    displayNameSnapshot: name,
    createdAt: '2026-08-23T00:00:00.000Z',
    updatedAt: '2026-08-23T00:00:00.000Z',
  };
}

function participant(
  id: string,
  displayNameSnapshot: string,
  jerseyNumber: number | null,
): GameLineupParticipant {
  return {
    id,
    gameId: 'g-1',
    sideId: 'side-home',
    lineupId: 'lineup-home',
    userId: null,
    displayNameSnapshot,
    jerseyNumber,
    position: null,
    positionX: null,
    positionY: null,
    started: true,
    arrivedAt: null,
    createdAt: '2026-08-23T00:00:00.000Z',
    updatedAt: '2026-08-23T00:00:00.000Z',
  };
}

function lineup(participants: GameLineupParticipant[]): GameLineup {
  return {
    id: 'lineup-home',
    gameId: 'g-1',
    sideId: 'side-home',
    revision: 2,
    state: 'SUBMITTED',
    version: 0,
    submittedAt: '2026-08-23T00:00:00.000Z',
    supersedesId: null,
    invalidatedAt: null,
    formation: null,
    createdAt: '2026-08-23T00:00:00.000Z',
    updatedAt: '2026-08-23T00:00:00.000Z',
    participants,
  };
}

const SIDES = [side('side-home', '홈팀', 'HOME')];
const SQUAD = [
  participant('p-1', '홍길동', 1),
  participant('p-2', '김철수', 10),
  participant('p-3', '홍판서', 11),
  participant('p-4', '이영희', null),
];

describe('matchesPlayerQuery', () => {
  it('excludes invalidated submitted participants from both display and operable selection', () => {
    const old = { ...lineup(SQUAD), invalidatedAt: '2026-09-08T00:00:00Z' };
    const draft: GameLineup = { ...lineup([]), id: 'new-draft', revision: 3, state: 'DRAFT' };
    expect(latestOperableLineup([old, draft], 'side-home')).toBeNull();
    expect(latestLineupForDisplay([old, draft], 'side-home')?.participants).toEqual([]);
    expect(latestLineupForDisplay([old], 'side-home')).toBeNull();
  });
  it('빈 검색어는 전원을 통과시킨다', () => {
    expect(matchesPlayerQuery(SQUAD[0], '')).toBe(true);
    expect(matchesPlayerQuery(SQUAD[0], '   ')).toBe(true);
  });

  it('이름은 부분 일치라 성만 쳐도 찾힌다', () => {
    expect(matchesPlayerQuery(SQUAD[0], '홍')).toBe(true);
    expect(matchesPlayerQuery(SQUAD[2], '홍')).toBe(true);
    expect(matchesPlayerQuery(SQUAD[1], '홍')).toBe(false);
  });

  // 접두 일치인 이유: 두 자리 번호를 한 자만 기억하는 경우가 실제로 있다.
  it('등번호는 접두 일치라 "1"로 1·10·11이 함께 뜬다', () => {
    expect(matchesPlayerQuery(SQUAD[0], '1')).toBe(true);
    expect(matchesPlayerQuery(SQUAD[1], '1')).toBe(true);
    expect(matchesPlayerQuery(SQUAD[2], '1')).toBe(true);
  });

  it('등번호는 부분 일치가 아니다 — "0"이 10을 끌어오면 후보가 오히려 늘어난다', () => {
    expect(matchesPlayerQuery(SQUAD[1], '0')).toBe(false);
  });

  it('등번호가 없는 선수는 숫자 검색에 걸리지 않지만 이름으로는 찾힌다', () => {
    expect(matchesPlayerQuery(SQUAD[3], '1')).toBe(false);
    expect(matchesPlayerQuery(SQUAD[3], '이영')).toBe(true);
  });

  it('앞뒤 공백과 대소문자를 무시한다', () => {
    expect(matchesPlayerQuery(participant('p-x', 'Kim Alpha', 7), '  kim ')).toBe(true);
  });
});

describe('LineupGrid — 선수 검색', () => {
  it('검색어를 입력하면 맞는 선수만 남는다', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={vi.fn()} />);

    expect(screen.getAllByRole('button', { name: /선수로 기록/ })).toHaveLength(4);

    fireEvent.change(screen.getByLabelText('등번호 또는 이름으로 선수 찾기'), {
      target: { value: '홍' },
    });

    const remaining = screen.getAllByRole('button', { name: /선수로 기록/ });
    expect(remaining).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /김철수/ })).not.toBeInTheDocument();
  });

  it('좁혀진 뒤에도 선택은 그대로 동작한다 (검색이 기록 경로를 끊으면 안 된다)', () => {
    const onSelectPlayer = vi.fn();
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={onSelectPlayer} />);

    fireEvent.change(screen.getByLabelText('등번호 또는 이름으로 선수 찾기'), {
      target: { value: '10' },
    });
    fireEvent.click(screen.getByRole('button', { name: /김철수/ }));

    expect(onSelectPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ sideId: 'side-home', participant: expect.objectContaining({ id: 'p-2' }) }),
    );
  });

  // ③ 검색 결과 0건과 "명단 미제출"은 완전히 다른 상황이다.
  it('검색 결과가 없으면 명단이 없다고 하지 않고 검색어를 되짚어 준다', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('등번호 또는 이름으로 선수 찾기'), {
      target: { value: '없는이름' },
    });

    expect(screen.getByText("'없는이름'과 맞는 선수가 없어요.")).toBeInTheDocument();
    expect(screen.queryByText('이 팀의 명단을 찾을 수 없어요.')).not.toBeInTheDocument();
  });

  // ② 교체 1·2단계는 이미 온피치/벤치로 좁혀진 목록이라 검색창이 방해만 된다.
  it('filterParticipantIds 가 걸린 호출에는 검색창을 띄우지 않는다', () => {
    render(
      <LineupGrid
        sides={SIDES}
        lineups={[lineup(SQUAD)]}
        onSelectPlayer={vi.fn()}
        filterParticipantIds={new Set(['p-1'])}
      />,
    );

    expect(screen.queryByLabelText('등번호 또는 이름으로 선수 찾기')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /선수로 기록/ })).toHaveLength(1);
  });

  it('명단 자체가 없으면 안내 문구를 보여준다', () => {
    render(<LineupGrid sides={SIDES} lineups={[]} onSelectPlayer={vi.fn()} />);

    // [P1-c 후속] 문구가 바뀌었다. 표시는 이제 폴백을 쓰므로 여기까지 오는 것은
    // **초안조차 없다**는 뜻이다 -- '제출된 명단이 없다'는 더 이상 정확한 설명이 아니다.
    // [P1-d/웨이브8] 경기별 라인업 화면이 사라져 갈 곳이 없다. 링크를 만들려고 내려오던
    // tournamentId/fixtureId 는 세 층 모두에서 제거했고, 빈 상태 문구만 남는다.
    expect(screen.getByText('이 팀의 명단을 찾을 수 없어요.')).toBeInTheDocument();
  });

  it('비활성 상태에서는 검색창도 잠근다', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={vi.fn()} disabled />);

    expect(screen.getByLabelText('등번호 또는 이름으로 선수 찾기')).toBeDisabled();
  });
});

describe('LineupGrid — 포지션 표시 (MD-QA #167)', () => {
  const positions = [
    { code: 'GOLEIRO', label: '골레이로', short: 'GK', goalkeeper: true },
    { code: 'FIXO', label: '픽소', short: 'FX' },
  ];

  it('저장 코드를 서버 포지션 사전의 약칭으로 표시한다', () => {
    const goalkeeper = { ...SQUAD[0], position: 'GOLEIRO' };
    render(
      <LineupGrid
        sides={SIDES}
        lineups={[lineup([goalkeeper])]}
        onSelectPlayer={vi.fn()}
        lineupPositions={positions}
      />,
    );

    const button = screen.getByRole('button', { name: '홍길동 선수로 기록' });
    expect(button).toHaveTextContent('GK');
    expect(button).not.toHaveTextContent('GOLEIRO');
  });

  it('사전에 없는 과거 코드는 숨기지 않고 원문을 보여준다', () => {
    expect(lineupPositionLabel('LEGACY_POSITION', positions)).toBe('LEGACY_POSITION');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [P1-c 후속] **두 규칙은 일부러 다르다. 이 스위트가 그것을 고정한다.**
//
// P1-c 가 "양 팀이 제출해야 시작할 수 있다"는 게이트를 걷어내면서, 라이브 경기에
// 제출본이 항상 있다는 전제가 깨졌다. 그런데 화면은 여전히 제출본만 보고 있어서
// **미제출 상태로 시작한 경기의 콘솔이 통째로 비었다** — 득점을 아무에게도 못 붙이고
// 검인할 대상도 안 떴다(P1-b 가 지킨 `arrivedAt` 을 만들 수가 없다).
//
// 고치면서 규칙을 **하나로 합치지 않았다**. 소비처마다 옳은 답이 다르기 때문이다:
//   · 표시·검인 → 폴백(`latestLineupForDisplay`). 안 그러면 화면이 빈다.
//   · "아직 제출 안 했어요" 경고 → 제출본 전용(`latestOperableLineup`).
//     폴백으로 바꾸면 초안이 늘 잡혀 **경고가 영영 안 뜬다.**
//
// 둘을 통일하려는 시도가 이 사고를 재현하므로, 차이 자체를 테스트로 못박는다.
// ─────────────────────────────────────────────────────────────────────────────
describe('[P1-c 후속] 표시용 폴백과 제출본 전용 판정은 의도적으로 다르다', () => {
  const draftOnly: GameLineup[] = [{ ...lineup([]), id: 'l-draft', state: 'DRAFT', revision: 1 }];
  const submittedThenDraft: GameLineup[] = [
    { ...lineup([]), id: 'l-submitted', state: 'SUBMITTED', revision: 1 },
    { ...lineup([]), id: 'l-reopened', state: 'DRAFT', revision: 2 },
  ];

  it('표시·검인: 제출본이 없으면 최신 DRAFT 를 쓴다 (안 그러면 콘솔이 빈다)', () => {
    expect(latestLineupForDisplay(draftOnly, 'side-home')?.id).toBe('l-draft');
  });

  it('미제출 경고: 제출본이 없으면 null 이다 (폴백을 쓰면 경고가 영영 안 뜬다)', () => {
    expect(latestOperableLineup(draftOnly, 'side-home')).toBeNull();
  });

  it('제출본이 있으면 둘 다 같은 것을 고른다 — 위에 얹힌 DRAFT 가 제출을 밀어내지 못한다', () => {
    expect(latestLineupForDisplay(submittedThenDraft, 'side-home')?.id).toBe('l-submitted');
    expect(latestOperableLineup(submittedThenDraft, 'side-home')?.id).toBe('l-submitted');
  });
});

// F71 — 도착 확인(검인)을 한 경기에서 아직 확인되지 않은 선수는 흐리게 + "도착 전" 칩으로 가르되,
// 득점·카드 기록 대상으로는 여전히 고를 수 있다(검인을 놓친 선수의 기록을 막지 않는다).
describe('LineupGrid — 도착 전 선수 (F71)', () => {
  const arrived = (p: GameLineupParticipant): GameLineupParticipant => ({ ...p, arrivedAt: '2026-08-23T09:50:00.000Z' });

  it('검인한 경기에서 도착 전 선수는 흐리게 + "도착 전" 칩이고 선택할 수 있다 — 도착한 선수엔 칩이 없다', () => {
    const onSelectPlayer = vi.fn();
    render(
      <LineupGrid
        sides={SIDES}
        lineups={[lineup([arrived(SQUAD[0]), SQUAD[1]])]}
        onSelectPlayer={onSelectPlayer}
      />,
    );

    const pending = screen.getByRole('button', { name: '김철수 선수로 기록, 도착 전' });
    expect(pending).toHaveTextContent('도착 전');
    expect(screen.getByText('김철수')).toHaveClass('text-[var(--text-muted)]');
    expect(pending).toBeEnabled();
    fireEvent.click(pending);
    expect(onSelectPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ participant: expect.objectContaining({ id: 'p-2' }) }),
    );

    const done = screen.getByRole('button', { name: '홍길동 선수로 기록' });
    expect(done).not.toHaveTextContent('도착 전');
    expect(screen.getByText('홍길동')).toHaveClass('text-[var(--text-strong)]');
  });

  it('아무도 검인하지 않은 경기에서는 칩을 달지 않는다 — 전원이 "도착 전"이면 정보가 아니라 잡음이다', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={vi.fn()} />);

    expect(screen.queryByText('도착 전')).toBeNull();
    expect(screen.getByRole('button', { name: '김철수 선수로 기록' })).toBeEnabled();
  });

  it('다른 팀만 검인했어도 경기 전체로 판단한다 — 보이는 팀만 보고 칩을 빼지 않는다', () => {
    const away = side('side-away', '원정팀', 'AWAY');
    const awayLineup = { ...lineup([arrived({ ...participant('a-1', '박원정', 7), sideId: 'side-away' })]), id: 'lineup-away', sideId: 'side-away' };
    render(
      <LineupGrid
        sides={[SIDES[0], away]}
        lineups={[lineup([SQUAD[1]]), awayLineup]}
        onSelectPlayer={vi.fn()}
        restrictSideId="side-home"
      />,
    );

    expect(screen.getByRole('button', { name: '김철수 선수로 기록, 도착 전' })).toBeEnabled();
  });
});

describe('LineupGrid — 퇴장 선수 (MD-QA #97)', () => {
  it('레드카드를 받은 선수에게만 "퇴장" 칩을 달고, 그래도 선택할 수 있다', () => {
    const onSelectPlayer = vi.fn();
    render(
      <LineupGrid
        sides={SIDES}
        lineups={[lineup(SQUAD)]}
        onSelectPlayer={onSelectPlayer}
        sentOffParticipantIds={new Set(['p-2'])}
      />,
    );

    const sentOff = screen.getByRole('button', { name: '김철수 선수로 기록, 퇴장' });
    expect(sentOff).toHaveTextContent('퇴장');
    expect(sentOff).toBeEnabled();
    fireEvent.click(sentOff);
    expect(onSelectPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ participant: expect.objectContaining({ id: 'p-2' }) }),
    );

    expect(screen.getByRole('button', { name: '홍길동 선수로 기록' })).not.toHaveTextContent('퇴장');
  });

  it('퇴장 선수가 도착 전이기도 하면 두 칩을 모두 단다', () => {
    const arrived = { ...SQUAD[0], arrivedAt: '2026-08-23T09:50:00.000Z' };
    render(
      <LineupGrid
        sides={SIDES}
        lineups={[lineup([arrived, SQUAD[1]])]}
        onSelectPlayer={vi.fn()}
        sentOffParticipantIds={new Set(['p-2'])}
      />,
    );

    const both = screen.getByRole('button', { name: '김철수 선수로 기록, 퇴장, 도착 전' });
    expect(both).toHaveTextContent('퇴장');
    expect(both).toHaveTextContent('도착 전');
  });

  it('퇴장 정보가 없으면 칩을 달지 않는다', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup(SQUAD)]} onSelectPlayer={vi.fn()} />);
    expect(screen.queryByText('퇴장')).toBeNull();
  });
});

describe('LineupGrid — 운영진 실명', () => {
  const withRealName = { ...participant('p-1', '홍길동', 1), identity: { realName: '김실명', phone: null } };

  it.each([
    ['운영진(실명 있음)', withRealName, '김실명 (홍길동)'],
    ['권한 없음(identity 키 없음)', participant('p-1', '홍길동', 1), '홍길동'],
  ])('%s — 선수 버튼 글자와 접근성 이름이 같은 규칙을 따른다', (_, row, name) => {
    render(<LineupGrid sides={SIDES} lineups={[lineup([row])]} onSelectPlayer={vi.fn()} />);

    const button = screen.getByRole('button', { name: `${name} 선수로 기록` });
    expect(button).toHaveTextContent(name);
  });

  it('운영진은 실명으로도 찾는다 — 권한이 없으면 실명이 걸리지 않는다', () => {
    expect(matchesPlayerQuery(withRealName, '김실')).toBe(true);
    expect(matchesPlayerQuery(withRealName, '홍길')).toBe(true);
    expect(matchesPlayerQuery(participant('p-1', '홍길동', 1), '김실')).toBe(false);
  });

  it('이름이 길어도 자르지 않고 줄을 바꾼다 (truncate 금지)', () => {
    render(<LineupGrid sides={SIDES} lineups={[lineup([withRealName])]} onSelectPlayer={vi.fn()} />);

    const label = screen.getByText('김실명 (홍길동)');
    expect(label).not.toHaveClass('truncate');
    expect(label).toHaveClass('break-words');
  });
});

describe('rosterForSide — 기록에 고를 수 있는 선수의 단일 출처', () => {
  const submitted = lineup([participant('p-submitted', '제출선수', 7)]);
  const draft: GameLineup = { ...lineup([participant('p-draft', '초안선수', 9)]), id: 'l-draft', state: 'DRAFT', revision: 3 };

  it('제출본이 있으면 그 위에 얹힌 초안보다 제출본을 쓴다', () => {
    expect(rosterForSide([draft, submitted], 'side-home').map((row) => row.id)).toEqual(['p-submitted']);
  });

  it('초안만 있으면 초안을 쓴다', () => {
    expect(rosterForSide([draft], 'side-home').map((row) => row.id)).toEqual(['p-draft']);
  });

  it('무효가 된(invalidatedAt) 명단은 쓰지 않는다', () => {
    const invalidated = { ...submitted, invalidatedAt: '2026-09-08T00:00:00Z' };
    expect(rosterForSide([invalidated], 'side-home')).toEqual([]);
    expect(rosterForSide([invalidated, draft], 'side-home').map((row) => row.id)).toEqual(['p-draft']);
  });

  it('그 팀의 명단이 없으면 빈 배열이다', () => {
    expect(rosterForSide([submitted], 'side-away')).toEqual([]);
    expect(rosterForSide([], 'side-home')).toEqual([]);
  });
});

describe('LineupGrid — columns 배치(두 팀 한 화면)', () => {
  const BOTH = [side('side-home', '잠실 레전드', 'HOME'), side('side-away', '마포 FS', 'AWAY')];
  const awayLineup = (participants: GameLineupParticipant[]): GameLineup => ({
    ...lineup(participants.map((row) => ({ ...row, sideId: 'side-away', lineupId: 'lineup-away' }))),
    id: 'lineup-away',
    sideId: 'side-away',
  });
  const squad = (prefix: string, size: number) =>
    Array.from({ length: size }, (_, index) => participant(`${prefix}-${index + 1}`, `${prefix}선수${index + 1}`, index + 1));

  it('columns 는 탭 없이 두 팀 제목과 선수를 한 화면에 그린다', () => {
    const onSelectPlayer = vi.fn();
    render(
      <LineupGrid
        layout="columns"
        sides={BOTH}
        lineups={[lineup(squad('홈', 3)), awayLineup(squad('원정', 2))]}
        onSelectPlayer={onSelectPlayer}
      />,
    );

    expect(screen.queryByRole('tablist')).toBeNull();
    const home = screen.getByRole('region', { name: '홈 · 잠실 레전드' });
    const away = screen.getByRole('region', { name: '원정 · 마포 FS' });
    expect(home).not.toHaveClass('hidden');
    expect(away).not.toHaveClass('hidden');
    expect(home.parentElement).toHaveClass('grid-cols-2');
    expect(within(home).getAllByRole('button')).toHaveLength(3);
    expect(within(away).getAllByRole('button')).toHaveLength(2);
    for (const row of within(home).getAllByRole('button')) expect(row).toHaveClass('min-h-12');

    fireEvent.click(within(away).getByRole('button', { name: '원정선수2 선수로 기록' }));
    expect(onSelectPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ sideId: 'side-away', participant: expect.objectContaining({ id: '원정-2' }) }),
    );
  });

  it('기본 배치(tabs)는 그대로 탭과 검색칸을 둔다', () => {
    render(<LineupGrid sides={BOTH} lineups={[lineup(squad('홈', 3)), awayLineup(squad('원정', 2))]} onSelectPlayer={vi.fn()} />);
    expect(screen.getByRole('tablist', { name: '팀 선택' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('검색칸은 한 팀이 9명일 때만', () => {
    const { unmount } = render(
      <LineupGrid layout="columns" sides={BOTH} lineups={[lineup(squad('홈', 8)), awayLineup(squad('원정', 8))]} onSelectPlayer={vi.fn()} />,
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    unmount();

    render(
      <LineupGrid layout="columns" sides={BOTH} lineups={[lineup(squad('홈', 8)), awayLineup(squad('원정', 9))]} onSelectPlayer={vi.fn()} />,
    );
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('renderSideFooter 가 팀마다 호출된다', () => {
    render(
      <LineupGrid
        layout="columns"
        sides={BOTH}
        lineups={[lineup(squad('홈', 1))]}
        onSelectPlayer={vi.fn()}
        renderSideFooter={(footerSide) => <button type="button">{footerSide.displayNameSnapshot} 바닥</button>}
      />,
    );
    expect(within(screen.getByRole('region', { name: '홈 · 잠실 레전드' })).getByRole('button', { name: '잠실 레전드 바닥' })).toBeInTheDocument();
    // 명단이 없는 팀에도 바닥 버튼은 그린다 — 그 팀을 기록할 유일한 길이다.
    expect(within(screen.getByRole('region', { name: '원정 · 마포 FS' })).getByRole('button', { name: '마포 FS 바닥' })).toBeInTheDocument();
  });

  it('columns 배치의 홈/원정 섹션 헤더는 상단 팀 컬러 테두리와 점 인디케이터를 가진다', () => {
    render(
      <LineupGrid
        layout="columns"
        sides={BOTH}
        lineups={[lineup(squad('홈', 1)), awayLineup(squad('원정', 1))]}
        onSelectPlayer={vi.fn()}
      />,
    );

    const homeSection = screen.getByRole('region', { name: '홈 · 잠실 레전드' });
    const awaySection = screen.getByRole('region', { name: '원정 · 마포 FS' });
    expect(homeSection).toHaveClass('border-t-2', 'border-t-[var(--blue500)]');
    expect(awaySection).toHaveClass('border-t-2', 'border-t-[var(--orange500)]');
    expect(within(homeSection).getByRole('heading').querySelector('.bg-\\[var\\(--blue500\\)\\]')).not.toBeNull();
    expect(within(awaySection).getByRole('heading').querySelector('.bg-\\[var\\(--orange500\\)\\]')).not.toBeNull();
  });
});
