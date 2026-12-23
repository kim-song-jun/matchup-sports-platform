import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ApplyBracketTemplateDto, toBracketTemplateInput } from './bracket-template.dto';

// main.ts 전역 파이프와 같은 옵션.
const pipe = new ValidationPipe({
  whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
});
const run = (body: Record<string, unknown>) => pipe.transform(body, { type: 'body', metatype: ApplyBracketTemplateDto });
const codeOf = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as { response?: { code?: string } }).response?.code; }
  return undefined;
};

describe('ApplyBracketTemplateDto', () => {
  it('accepts independent group rotations without a global rotation', async () => {
    const groups = [{ name: 'A', capacity: 3, advanceCount: 1, legs: 1 }, { name: 'B', capacity: 3, advanceCount: 1, legs: 2 }];
    expect(toBracketTemplateInput(await run({ schemaVersion: 2, kind: 'group_knockout', groups })))
      .toMatchObject({ groups, legs: 1 });
  });
  it.each([0, 3, 1.5])('rejects invalid per-group rotation %s', async (legs) => {
    await expect(run({ schemaVersion: 2, kind: 'group_knockout', legs: 1,
      groups: [{ name: 'A', capacity: 3, advanceCount: 1, legs }, { name: 'B', capacity: 3, advanceCount: 1, legs: 1 }] }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
  it('토너먼트 본문을 입력으로 바꾼다 — thirdPlace 생략은 false', async () => {
    expect(toBracketTemplateInput(await run({ kind: 'knockout', size: 8, thirdPlace: true }))).toEqual({ kind: 'knockout', size: 8, thirdPlace: true });
    expect(toBracketTemplateInput(await run({ kind: 'knockout', size: 16, thirdPlace: true }))).toEqual({ kind: 'knockout', size: 16, thirdPlace: true });
    expect(toBracketTemplateInput(await run({ kind: 'knockout', size: 4 }))).toEqual({ kind: 'knockout', size: 4, thirdPlace: false });
  });

  it.each([2, 3])('토너먼트 %i팀의 참가 수와 팀 배정 목록을 받는다', async (size) => {
    const registrationIds = Array.from({ length: size }, (_, i) => `reg-${i}`);
    expect(toBracketTemplateInput(await run({ schemaVersion: 2, kind: 'knockout', size, participantCount: size, registrationIds })))
      .toMatchObject({ kind: 'knockout', size, participantCount: size, registrationIds });
  });
  it.each([
    ['참가 수 1팀', { schemaVersion: 2, kind: 'knockout', size: 1, participantCount: 1 }],
    ['배정 목록 1팀', { schemaVersion: 2, kind: 'knockout', size: 2, participantCount: 2, registrationIds: ['reg-0'] }],
  ])('토너먼트 2팀 미만은 400 — %s', async (_label, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('리그·조별+결선 본문을 입력으로 바꾼다', async () => {
    expect(toBracketTemplateInput(await run({ kind: 'league', teamCount: 6, legs: 2 }))).toEqual({ kind: 'league', teamCount: 6, legs: 2 });
    expect(
      toBracketTemplateInput(await run({ kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, advancePerGroup: 2, legs: 1, thirdPlace: true })),
    ).toEqual({ kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, advancePerGroup: 2, legs: 1, thirdPlace: true });
    expect(toBracketTemplateInput(await run({ kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, advancePerGroup: 2, legs: 1, lowerBracket: true })))
      .toEqual({ kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, advancePerGroup: 2, legs: 1, thirdPlace: false, lowerBracket: true });
  });

  it('replaceExisting 은 입력(계획)이 아니라 DTO 에만 남는다', async () => {
    const dto = await run({ kind: 'league', teamCount: 4, legs: 1, replaceExisting: true });
    expect(dto.replaceExisting).toBe(true);
    expect(toBracketTemplateInput(dto)).not.toHaveProperty('replaceExisting');
  });

  it.each([
    ['알 수 없는 필드', { kind: 'knockout', size: 8, extra: 1 }],
    ['알 수 없는 kind', { kind: 'round_robin' }],
    ['숫자가 아닌 size', { kind: 'knockout', size: 'abc' }],
    ['kind 누락', { size: 8 }],
  ])('400 으로 거부한다 — %s', async (_label, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['토너먼트 size 누락', { kind: 'knockout' }],
    ['리그 teamCount 누락', { kind: 'league', legs: 1 }],
    ['리그 legs 누락', { kind: 'league', teamCount: 4 }],
    ['조별+결선 advancePerGroup 누락', { kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, legs: 1 }],
  ])('kind 별 필수 필드 누락은 422 BRACKET_TEMPLATE_UNSUPPORTED — %s', async (_label, body) => {
    const dto = await run(body);
    expect(codeOf(() => toBracketTemplateInput(dto))).toBe('BRACKET_TEMPLATE_UNSUPPORTED');
  });
});

it('preserves fifthPlace in group templates and rejects it for a standalone knockout', async () => {
  const groups = ['A', 'B'].map(name => ({ name, capacity: 3, advanceCount: 2 }));
  expect(toBracketTemplateInput(await run({ schemaVersion: 2, kind: 'group_knockout', groups, fifthPlace: true })))
    .toMatchObject({ fifthPlace: true, groups });
  expect(() => toBracketTemplateInput({ kind: 'knockout', size: 4, fifthPlace: true })).toThrow();
});
