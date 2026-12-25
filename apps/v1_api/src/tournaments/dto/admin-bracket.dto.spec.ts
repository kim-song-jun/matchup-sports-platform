import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateFixtureDto, FixtureGoalDto, CreateGroupDto, CreateGroupTeamDto, UpdateBracketSourcesDto, UpdateFixtureDto, TOURNAMENT_GROUP_PHASES } from './admin-bracket.dto';

describe('UpdateFixtureDto 번호 계약', () => {
  it('실제 whitelist 설정에서 새 번호를 받는다', async () => {
    expect(await validate(plainToInstance(UpdateFixtureDto, { fixtureNumber: 7 }), { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
  });
  it.each([null, 0, -1, 1.5, 2147483648, true, '7'])('잘못된 번호 %s를 거절한다', async (fixtureNumber) => {
    const errors = await validate(plainToInstance(UpdateFixtureDto, { fixtureNumber }), { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.some((error) => error.property === 'fixtureNumber')).toBe(true);
  });
  it('생략은 허용한다', async () => {
    expect(await validate(plainToInstance(UpdateFixtureDto, {}))).toHaveLength(0);
  });
});

describe('CreateFixtureDto 요청 고유 키', () => {
  const options = { whitelist: true, forbidNonWhitelisted: true };
  it('UUID 키는 받고, 생략도 허용한다', async () => {
    const withKey = { round: 'group_a', clientCommandId: '0b0c6d0e-1111-4a11-8a11-111111111111' };
    expect(await validate(plainToInstance(CreateFixtureDto, withKey), options)).toHaveLength(0);
    expect(await validate(plainToInstance(CreateFixtureDto, { round: 'group_a' }), options)).toHaveLength(0);
  });
  it.each(['not-a-uuid', '', 123])('UUID 가 아닌 키 %s 는 거절한다', async (clientCommandId) => {
    const errors = await validate(plainToInstance(CreateFixtureDto, { round: 'group_a', clientCommandId }), options);
    expect(errors.some((error) => error.property === 'clientCommandId')).toBe(true);
  });
});

describe('FixtureGoalDto', () => {
  it('trims playerName before validation', async () => {
    const dto = plainToInstance(FixtureGoalDto, {
      team: 'home',
      playerName: '  홍길동  ',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto.playerName).toBe('홍길동');
  });

  it('rejects a whitespace-only playerName', async () => {
    const dto = plainToInstance(FixtureGoalDto, {
      team: 'away',
      playerName: '   ',
    });

    const errors = await validate(dto);

    expect(dto.playerName).toBe('');
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          property: 'playerName',
          constraints: expect.objectContaining({ isNotEmpty: expect.any(String) }),
        }),
      ]),
    );
  });
});

describe('12강·16강·8강 입력 계약', () => {
  it.each(['round128', 'round64', 'round32', 'round12', 'round16', 'quarter'])('%s를 정식 단계로 받는다', async (phase) => {
    expect(await validate(plainToInstance(CreateGroupDto, { name: '결선', phase }))).toHaveLength(0);
  });
  it('모르는 단계는 거절한다', async () => {
    const errors = await validate(plainToInstance(CreateGroupDto, { name: '결선', phase: 'round256' }));
    expect(errors.some((error) => error.property === 'phase')).toBe(true);
  });
  it('단계 목록은 DB enum 순서와 같다', () => {
    expect(TOURNAMENT_GROUP_PHASES).toEqual(['group', 'round128', 'round64', 'round32', 'round16', 'round12', 'quarter', 'semi', 'final', 'third_place', 'fifth_place']);
  });
  it('UpdateBracketSourcesDto 는 WINNER/LOSER 결과를 선택적으로 받는다', async () => {
    const valid = plainToInstance(UpdateBracketSourcesDto, {
      homeSourceFixtureId: '00000000-0000-4000-8000-000000000001',
      homeSourceOutcome: 'LOSER',
      awaySourceFixtureId: null,
      awaySourceOutcome: 'WINNER',
    });
    expect(await validate(valid)).toHaveLength(0);
    const invalid = plainToInstance(UpdateBracketSourcesDto, { homeSourceOutcome: 'DRAW' });
    expect((await validate(invalid)).some((e) => e.property === 'homeSourceOutcome')).toBe(true);
  });
  it('부전승은 boolean만 받는다', async () => {
    const errors = await validate(plainToInstance(CreateGroupTeamDto, { groupId: '00000000-0000-4000-8000-000000000001', registrationId: '00000000-0000-4000-8000-000000000002', isBye: 'true' }));
    expect(errors.some((error) => error.property === 'isBye')).toBe(true);
  });
});

describe('UpdateFixtureDto 표시 문구', () => {
  it.each(['준결승 A 승자', '', '  ', null])('문구 및 자동 복원 %s를 허용한다', async value => {
    const dto = plainToInstance(UpdateFixtureDto, { homeDisplayLabel: value, scheduledAt: null });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
    expect(dto.homeDisplayLabel).toBe(typeof value === 'string' ? value.trim() || null : null);
  });
  it.each([123, true, {}, '가'.repeat(121)])('잘못된 문구를 거절한다', async value => {
    const errors = await validate(plainToInstance(UpdateFixtureDto, { awayDisplayLabel: value }));
    expect(errors.some(error => error.property === 'awayDisplayLabel')).toBe(true);
  });
});


describe('UpdateFixtureDto 경기 제목', () => {
  it.each(['개막전', ' A조 2차전 ', '', '  ', null])('제목 및 복원 %s', async value => {
    const dto = plainToInstance(UpdateFixtureDto, { displayTitle: value });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
    expect(dto.displayTitle).toBe(typeof value === 'string' ? value.trim() || null : null);
  });
  it.each([123, true, {}, '가'.repeat(121)])('잘못된 제목 거절', async value => {
    expect((await validate(plainToInstance(UpdateFixtureDto, { displayTitle: value }))).some(error => error.property === 'displayTitle')).toBe(true);
  });
});
