import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { StartTeamDuesDto } from './start-team-dues.dto';

const valid = {
  monthlyAmount: 20000,
  dueDay: 31,
  bankName: '카카오뱅크',
  accountNumber: '3333-01-2345678',
  accountHolder: '김총무',
  openingBalance: 0,
};

async function errorsFor(input: Record<string, unknown>) {
  const errors = await validate(plainToInstance(StartTeamDuesDto, input));
  return errors.map((error) => error.property);
}

describe('StartTeamDuesDto', () => {
  it('네 칸이 맞으면 통과 — 총무 생략·null, 말일(31), 잔액 0원', async () => {
    expect(await errorsFor(valid)).toEqual([]);
    expect(await errorsFor({ ...valid, treasurerUserId: null })).toEqual([]);
    expect(await errorsFor({ ...valid, treasurerUserId: '7d2f3e1a-0000-4000-8000-000000000001' })).toEqual([]);
  });

  it.each([
    ['월 회비 0원', { monthlyAmount: 0 }, 'monthlyAmount'],
    ['월 회비 소수', { monthlyAmount: 1000.5 }, 'monthlyAmount'],
    ['납부일 0', { dueDay: 0 }, 'dueDay'],
    ['납부일 32', { dueDay: 32 }, 'dueDay'],
    ['계좌번호에 글자', { accountNumber: '3333-01-abc' }, 'accountNumber'],
    ['계좌번호가 너무 짧음', { accountNumber: '123' }, 'accountNumber'],
    ['계좌번호가 - 로 끝남', { accountNumber: '3333-01-' }, 'accountNumber'],
    ['잔액 음수', { openingBalance: -1 }, 'openingBalance'],
    ['총무가 uuid 아님', { treasurerUserId: 'abc' }, 'treasurerUserId'],
  ])('%s → 거절', async (_label, patch, field) => {
    expect(await errorsFor({ ...valid, ...patch })).toContain(field);
  });
});
