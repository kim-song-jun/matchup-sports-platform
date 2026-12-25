import { serializeAdminBracketGame, serializeAdminBracketSlot } from './admin-bracket-view';

describe('serializeAdminBracketSlot', () => {
  const row = (overrides: Record<string, unknown>) => ({
    id: 'slot-1', tournamentId: 't-1', kind: 'ENTRY', groupId: 'g-a', position: 2, sourceGroupId: null, registrationId: null,
    createdAt: new Date(), updatedAt: new Date(),
    group: { name: 'A조', phase: 'group', bracketTrack: 'overall' }, sourceGroup: null, registration: null, ...overrides,
  }) as never;

  it('배정된 자리는 팀 이름과 등록 id 를, 빈 자리는 둘 다 null 을 낸다', () => {
    expect(serializeAdminBracketSlot(row({ registrationId: 'reg-1', registration: { team: { name: '서울 FC' } } }))).toEqual({
      id: 'slot-1', kind: 'ENTRY', bracketTrack: 'overall', groupId: 'g-a', sourceGroupId: null, position: 2, byeSortOrder: null, label: 'A조 2번', automaticLabel: 'A조 2번', displayLabel: null, registrationId: 'reg-1', teamName: '서울 FC',
    });
    expect(serializeAdminBracketSlot(row({}))).toMatchObject({ registrationId: null, teamName: null });
  });

  it('순위 자리는 원천 조 이름으로 라벨을 만든다', () => {
    expect(
      serializeAdminBracketSlot(row({ kind: 'GROUP_RANK', groupId: 'g-f', sourceGroupId: 'g-a', position: 1, group: { name: '4강', phase: 'semi' }, sourceGroup: { name: 'A조' } })),
    ).toMatchObject({ kind: 'GROUP_RANK', sourceGroupId: 'g-a', label: 'A조 1위' });
  });

  it('결선 자리는 소속 결선 범위를 보낸다', () => {
    expect(serializeAdminBracketSlot(row({ group: { name: '하위 4강', phase: 'semi', bracketTrack: 'lower' } })))
      .toMatchObject({ bracketTrack: 'lower' });
  });
});

describe('serializeAdminBracketGame', () => {
  const NONE_LIVE = new Set<string>();
  const game = (overrides: Record<string, unknown> = {}) => ({
    id: 'game-1', state: 'SCHEDULED', version: 3, _count: { events: 0 }, currentOfficialRevision: null, resultRevisions: [], ...overrides,
  }) as never;
  const revision = (overrides: Record<string, unknown> = {}) => ({
    id: 'rev-1', state: 'OFFICIAL', score: { home: 2, away: 1 }, reason: null, supersedesId: null, ...overrides,
  });

  it('리비전이 없으면 latestRevision 이 null 이고 이벤트가 없으면 hasLiveRecords 는 false', () => {
    expect(serializeAdminBracketGame(game(), NONE_LIVE)).toEqual({ id: 'game-1', state: 'SCHEDULED', version: 3, hasLiveRecords: false, hasOnlyCancelledRecords: false, hasOfficialResult: false, latestRevision: null });
  });

  it('살아 있는 기록이 있으면 hasLiveRecords, 되돌린 기록만 남았으면 hasOnlyCancelledRecords', () => {
    const recorded = game({ _count: { events: 2 } });
    expect(serializeAdminBracketGame(recorded, new Set(['game-1']))).toMatchObject({ hasLiveRecords: true, hasOnlyCancelledRecords: false });
    expect(serializeAdminBracketGame(recorded, NONE_LIVE)).toMatchObject({ hasLiveRecords: false, hasOnlyCancelledRecords: true });
  });

  it.each([
    ['OFFICIAL', true],
    ['VOID', false],
    [null, false],
  ] as const)('hasOfficialResult: 공식 포인터가 %s 면 %s (최신 리비전이 정정 SUBMITTED 여도 포인터 기준)', (pointer, expected) => {
    const result = serializeAdminBracketGame(game({
      currentOfficialRevision: pointer === null ? null : { state: pointer },
      resultRevisions: [revision({ state: 'SUBMITTED' })],
    }), NONE_LIVE);
    expect(result.hasOfficialResult).toBe(expected);
    expect(result.latestRevision?.state).toBe('SUBMITTED');
  });

  it('입력 방식: quick 마커 / 대체한 리비전 / 콘솔 첫 초안', () => {
    const entry = (rev: Record<string, unknown>) => serializeAdminBracketGame(game({ resultRevisions: [revision(rev)] }), NONE_LIVE).latestRevision?.entryMethod;
    expect(entry({ reason: '[quick-result]' })).toBe('quick');
    expect(entry({ reason: '운영자 결과 정정', supersedesId: 'rev-0' })).toBe('correction');
    expect(entry({})).toBe('console');
  });

  it('승부차기 점수를 penalties 로 내고, 읽을 수 없는 score 는 null 로 둔다', () => {
    const score = (value: unknown) => serializeAdminBracketGame(game({ resultRevisions: [revision({ state: 'DRAFT', score: value })] }), NONE_LIVE).latestRevision?.score;
    expect(score({ home: 1, away: 1, penalties: { home: 4, away: 3 } })).toEqual({ home: 1, away: 1, penalties: { home: 4, away: 3 } });
    expect(score({ home: 2, away: 0 })).toEqual({ home: 2, away: 0 });
    expect(score({ garbage: true })).toBeNull();
  });

  it('최신 리비전(첫 원소)의 상태를 그대로 싣는다 — 무효된 결과는 VOID 로 보인다', () => {
    expect(serializeAdminBracketGame(game({ state: 'ENDED', resultRevisions: [revision({ state: 'VOID' })] }), NONE_LIVE).latestRevision).toMatchObject({ id: 'rev-1', state: 'VOID' });
  });
});
