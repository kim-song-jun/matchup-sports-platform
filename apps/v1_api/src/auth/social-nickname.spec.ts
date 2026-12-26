import { ConflictException } from '@nestjs/common';
import { generateSocialNickname } from './social-nickname';

const never = async () => false;
const SHAPE = /^[가-힣]+\d{1,4}$/;

describe('generateSocialNickname', () => {
  it('makes an adjective+sports+number nickname within 20 characters', async () => {
    for (let i = 0; i < 200; i += 1) {
      const nickname = await generateSocialNickname(never);
      expect(nickname).toMatch(SHAPE);
      expect(Array.from(nickname).length).toBeLessThanOrEqual(20);
    }
  });

  it('is deterministic for a fixed random source', async () => {
    await expect(generateSocialNickname(never, () => 0)).resolves.toBe('씩씩한스트라이커1');
  });

  it('uses sports nouns instead of legacy animal words', async () => {
    const legacyAnimals = [
      '오리너구리', '고라니', '수달', '다람쥐', '고양이', '강아지', '펭귄', '여우', '토끼', '판다',
      '두루미', '해달', '사슴', '부엉이', '미어캣', '알파카', '캥거루', '돌고래', '코알라', '너구리',
      '참새', '고슴도치', '청설모', '거북이', '하마', '기린', '앵무새', '오소리', '족제비', '카피바라',
    ];
    for (let slot = 0; slot < 30; slot += 1) {
      const value = (slot + 0.01) / 30;
      const nickname = await generateSocialNickname(never, () => value);
      expect(nickname).toMatch(SHAPE);
      expect(nickname).not.toContain('느림보');
      for (const animal of legacyAnimals) {
        expect(nickname).not.toContain(animal);
      }
    }
  });

  it('retries with a new candidate when the first one is taken', async () => {
    const seen: string[] = [];
    let n = 0;
    const random = () => ((n += 1) % 7) / 7;
    const nickname = await generateSocialNickname(async (candidate) => {
      seen.push(candidate);
      return seen.length < 3;
    }, random);
    expect(seen).toHaveLength(3);
    expect(nickname).toBe(seen[2]);
  });

  it('widens the number as collisions pile up', async () => {
    const seen: string[] = [];
    await generateSocialNickname(async (candidate) => {
      seen.push(candidate);
      return seen.length < 10;
    }, () => 0.99);
    expect(seen[0]).toMatch(/[가-힣]\d$/);
    expect(seen[9]).toMatch(/\d{4}$/);
  });

  it('throws instead of returning an unchecked nickname when every attempt is taken', async () => {
    const isTaken = jest.fn(async () => true);
    await expect(generateSocialNickname(isTaken)).rejects.toBeInstanceOf(ConflictException);
    expect(isTaken).toHaveBeenCalledTimes(12);
  });
});
