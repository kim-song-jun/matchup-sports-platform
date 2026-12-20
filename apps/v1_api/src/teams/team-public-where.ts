import { Prisma } from '@prisma/client';

/** 팀 상세가 열리는 팀 — 활성이고 지워지지 않았거나, `includeDissolved` 면 해체(보관)된 팀까지. 공유 카드도 같은 조건을 쓴다. */
export function publicTeamWhere(options: { includeDissolved?: boolean } = {}): Prisma.V1TeamWhereInput {
  return options.includeDissolved
    ? { OR: [{ status: 'active', deletedAt: null }, { status: 'archived' }] }
    : { status: 'active', deletedAt: null };
}
