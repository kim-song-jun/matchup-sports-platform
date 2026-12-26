import { ConflictException } from '@nestjs/common';

const MAX_NICKNAME_LENGTH = 20;
const MAX_ATTEMPTS = 12;

const ADJECTIVES = [
  '씩씩한', '재빠른', '느긋한', '용감한', '활발한', '다정한', '듬직한', '명랑한', '든든한', '상냥한',
  '엉뚱한', '부지런한', '당당한', '눈부신', '날쌘', '푸근한', '야무진', '포근한', '의젓한', '반짝이는',
  '힘센', '똑똑한', '유쾌한', '꾸준한', '빠른', '튼튼한', '해맑은', '날렵한', '차분한', '신나는',
] as const;

const SPORTS_NOUNS = [
  '스트라이커', '미드필더', '수비수', '골키퍼', '윙어', '공격수', '플레이메이커', '캡틴', '주장', '에이스',
  '키커', '슈터', '드리블러', '패서', '스위퍼', '피보', '알라', '픽소', '골잡이', '승부사',
  '러너', '스프린터', '올라운더', '루키', '베테랑', '챔피언', '챌린저', '팀메이트', '스타터', '조커',
] as const;

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))];
}

function randomNumber(attempt: number, random: () => number): string {
  // 1~2 digits first, widening as collisions pile up: 씩씩한스트라이커4 → …4821.
  const digits = Math.min(1 + Math.floor(attempt / 3), 4);
  return String(1 + Math.floor(random() * (10 ** digits - 1)));
}

/**
 * Builds a random Korean nickname (adjective + sports noun + number) for a social signup.
 * It is deliberately independent of the Kakao/Apple display name. Every returned value was
 * checked with `isTaken`; exhausting the bounded retries throws instead of returning an
 * unchecked name.
 */
export async function generateSocialNickname(
  isTaken: (nickname: string) => Promise<boolean>,
  random: () => number = Math.random,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const candidate = `${pick(ADJECTIVES, random)}${pick(SPORTS_NOUNS, random)}${randomNumber(attempt, random)}`;
    if (Array.from(candidate).length <= MAX_NICKNAME_LENGTH && !(await isTaken(candidate))) {
      return candidate;
    }
  }
  throw new ConflictException({
    code: 'NICKNAME_GENERATION_FAILED',
    message: '닉네임을 자동으로 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  });
}
