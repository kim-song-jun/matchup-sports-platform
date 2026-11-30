import { assertFixtureScheduleHasNoConflict, fixtureWindow, windowsOverlap } from './tournament-schedule-conflict';

const at = (hhmm: string) => new Date(`2026-12-06T${hhmm}:00+09:00`);

describe('경기 시간대 겹침', () => {
  it('앞 경기가 끝나는 순간에 시작하는 경기는 겹치지 않고, 1분이라도 걸치면 겹친다', () => {
    const first = fixtureWindow(at('09:00'), at('09:12'));
    expect(windowsOverlap(first, fixtureWindow(at('09:12'), at('09:24')))).toBe(false);
    expect(windowsOverlap(first, fixtureWindow(at('09:11'), at('09:23')))).toBe(true);
    expect(windowsOverlap(fixtureWindow(at('09:11'), at('09:23')), first)).toBe(true);
  });

  it('종료 시각이 없는 경기는 기본 경기 길이만큼으로 본다', () => {
    const open = fixtureWindow(at('09:00'), null);
    expect(open.end.getTime()).toBeGreaterThan(at('09:00').getTime());
    expect(windowsOverlap(open, fixtureWindow(at('09:00'), at('09:01')))).toBe(true);
  });
});

describe('assertFixtureScheduleHasNoConflict', () => {
  const base = { tournamentId: 't1', teamMatchId: 'self', startAt: at('09:00'), endAt: at('09:12') };
  const txWith = (court: { id: string; name: string; scopeKey: string } | null, others: unknown[]) => ({
    $executeRaw: jest.fn().mockResolvedValue(1),
    v1TournamentField: { findFirst: jest.fn().mockResolvedValue(court) },
    v1TeamMatch: { findMany: jest.fn().mockResolvedValue(others) },
    v1TournamentRegistration: { findFirst: jest.fn().mockResolvedValue({ team: { name: '한강 로버스' } }) },
  });
  const other = (patch: object) => ({ title: '예선 A조 1', startAt: at('09:05'), endAt: at('09:17'), fieldId: null, tournamentDetails: { homeRegistrationId: 'r1', awayRegistrationId: 'r2' }, ...patch });

  it('비교할 구장도 팀도 없으면 DB를 보지 않고 통과한다', async () => {
    const tx = txWith(null, []);
    await assertFixtureScheduleHasNoConflict(tx as never, { ...base, fieldId: null, registrationIds: [] });
    expect(tx.v1TeamMatch.findMany).not.toHaveBeenCalled();
  });

  it('자동 등록된 경기장(place-…)은 같은 시간에 여러 경기가 있어도 통과한다', async () => {
    const tx = txWith({ id: 'f1', name: '한 시설', scopeKey: 'place-abc' }, [other({ fieldId: 'f1' })]);
    await assertFixtureScheduleHasNoConflict(tx as never, { ...base, fieldId: 'f1', registrationIds: [] });
    expect(tx.v1TeamMatch.findMany).not.toHaveBeenCalled();
  });

  it('운영자가 만든 구장에 겹치는 경기가 있으면 구장 이름과 시간대를 알려 주며 막는다', async () => {
    const tx = txWith({ id: 'f1', name: 'A구장', scopeKey: 'court-a' }, [other({ fieldId: 'f1', tournamentDetails: { homeRegistrationId: 'x', awayRegistrationId: 'y' } })]);
    await expect(assertFixtureScheduleHasNoConflict(tx as never, { ...base, fieldId: 'f1', registrationIds: [] })).rejects.toMatchObject({
      response: { code: 'FIXTURE_SCHEDULE_FIELD_CONFLICT', message: expect.stringContaining('A구장에는 같은 시간대(09:05~09:17)') },
    });
  });

  it('같은 팀이 겹치는 다른 경기에 있으면 팀 이름과 함께 막고, 시간이 겹치지 않는 경기는 통과한다', async () => {
    const tx = txWith(null, [other({})]);
    await expect(assertFixtureScheduleHasNoConflict(tx as never, { ...base, fieldId: null, registrationIds: ['r1'] })).rejects.toMatchObject({
      response: { code: 'FIXTURE_SCHEDULE_TEAM_CONFLICT', message: expect.stringContaining('한강 로버스은(는) 같은 시간대') },
    });
    const apart = txWith(null, [other({ startAt: at('09:12'), endAt: at('09:24') })]);
    await expect(assertFixtureScheduleHasNoConflict(apart as never, { ...base, fieldId: null, registrationIds: ['r1'] })).resolves.toBeUndefined();
  });
});
