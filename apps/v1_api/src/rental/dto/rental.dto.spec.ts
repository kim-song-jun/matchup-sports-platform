import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { UserCreateBookingDto } from './rental.dto';

describe('UserCreateBookingDto', () => {
  const base = { courtId: randomUUID(), startsAt: '2027-01-05T18:00:00+09:00' };
  const invalid = async (body: object) => (await validate(plainToInstance(UserCreateBookingDto, body))).map((e) => e.property);

  it('구장에 이름·전화번호를 전달하는 데 동의하지 않으면 신청을 받지 않는다', async () => {
    expect(await invalid(base)).toContain('shareContactConsent');
    expect(await invalid({ ...base, shareContactConsent: false })).toContain('shareContactConsent');
    expect(await invalid({ ...base, shareContactConsent: 'true' })).toContain('shareContactConsent');
    expect(await invalid({ ...base, shareContactConsent: true })).toEqual([]);
  });
});
