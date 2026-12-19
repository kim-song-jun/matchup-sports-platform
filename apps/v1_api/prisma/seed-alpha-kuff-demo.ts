import { Prisma, PrismaClient, V1AuthProvider } from '@prisma/client';
import { ALPHA_TEST_PHONE_BLOCKS, alphaTestPhone } from './alpha-test-phone';
import { refreshAlphaTeamMembershipCounts } from './seed-alpha-membership-counts';

/**
 * 시연용 「KUFF 대학왕중왕전」 팀 풀 — 가상 대학팀 16개 × 선수 8명 + 시연용 대회 관리자 1명.
 *
 * 왜 따로 만드나: 목업 대회(`admin/mock-seed`)는 이미 있는 테스트 팀(QA 스쿼드 등)을 고른다.
 * 외부에 화면을 보여 줄 때 「QA 스쿼드 03팀」 같은 이름이 나오면 안 되므로, 그럴듯한 이름의 팀·선수를
 * 먼저 만들어 두고 목업 생성 때 `teamIds` 로 지정한다. 대학 이름은 실제 대학과 겹치지 않는 가상 이름이다.
 *
 * `seed-alpha-qa-squads.ts` 와 같은 규칙: alpha 전용(`V1_ALPHA_QA_SEED`), 결정적 UUID upsert(재실행 안전),
 * 비밀번호 평문 없음(기존 QA 계정의 해시 복사).
 */
const PASSWORD_SOURCE_EMAIL = process.env.ALPHA_QA_PASSWORD_SOURCE_EMAIL ?? 'alpha.e2e.captain.a@teameet.test';

export const ALPHA_KUFF_TEAM_COUNT = 16;
export const ALPHA_KUFF_PLAYERS_PER_TEAM = 8;
export const ALPHA_KUFF_DIRECTOR_EMAIL = 'kuff.demo.director@teameet.test';

/** 실제 대학과 겹치지 않는 순우리말 이름. */
export const ALPHA_KUFF_TEAM_NAMES = [
  '가온대학교 FC', '나래대학교 FC', '다솜대학교 FC', '라온대학교 FC',
  '마루대학교 FC', '바름대학교 FC', '새솔대학교 FC', '아라대학교 FC',
  '온누리대학교 FC', '자람대학교 FC', '차오름대학교 FC', '하늘빛대학교 FC',
  '동해누리대학교 FC', '서해바름대학교 FC', '남도아리대학교 FC', '북두대학교 FC',
] as const;

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오'] as const;
const GIVEN = [
  '서준', '도윤', '하준', '시우', '지호', '주원', '예준', '민재', '건우', '현우',
  '유찬', '태윤', '지안', '승현', '준서', '재원', '은호', '해성', '라온', '이안',
] as const;

/** 팀 안에서 이름이 겹치지 않게(성·이름 조합이 선수마다 다르다) 결정적으로 고른다. */
export function kuffPlayerName(teamNo: number, playerNo: number): string {
  return `${SURNAMES[(teamNo * 5 + playerNo * 3) % SURNAMES.length]}${GIVEN[(teamNo * 7 + playerNo * 11) % GIVEN.length]}`;
}

export function kuffTeamId(teamNo: number): string {
  return `ad200000-0000-4000-8000-${String(teamNo).padStart(12, '0')}`;
}
export function kuffUserId(teamNo: number, playerNo: number): string {
  return `ae200000-0000-4000-8000-${`${String(teamNo).padStart(2, '0')}${String(playerNo).padStart(2, '0')}`.padStart(12, '0')}`;
}
const DIRECTOR_USER_ID = 'ae200000-0000-4000-8000-000000009999';

function email(teamNo: number, playerNo: number): string {
  return `kuff.t${String(teamNo).padStart(2, '0')}.p${String(playerNo).padStart(2, '0')}@teameet.test`;
}
export function kuffPhone(teamNo: number, playerNo: number): string {
  return alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.kuffDemo, (teamNo - 1) * ALPHA_KUFF_PLAYERS_PER_TEAM + (playerNo - 1));
}
/** 선수 번호 다음 자리 — 팀·선수 수가 늘어도 선수 번호와 겹치지 않는다. */
export const ALPHA_KUFF_DIRECTOR_PHONE = alphaTestPhone(
  ALPHA_TEST_PHONE_BLOCKS.kuffDemo,
  ALPHA_KUFF_TEAM_COUNT * ALPHA_KUFF_PLAYERS_PER_TEAM,
);

async function upsertUser(
  tx: Prisma.TransactionClient,
  input: { id: string; email: string; phone: string; nickname: string; realName: string; gender: 'male' | 'female'; bio: string },
  passwordHash: string,
  now: Date,
): Promise<string> {
  const verified = { phoneVerifiedAt: now, emailVerifiedAt: now, accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
  const user = await tx.v1User.upsert({
    where: { id: input.id },
    update: { email: input.email, phone: input.phone, ...verified, deletedAt: null },
    create: { id: input.id, email: input.email, phone: input.phone, ...verified },
  });
  const profile = { nickname: input.nickname, displayName: input.nickname, realName: input.realName, gender: input.gender, birthDate: '2002-03-15', bio: input.bio };
  await tx.v1UserProfile.upsert({ where: { userId: user.id }, update: { ...profile, deletedAt: null }, create: { userId: user.id, ...profile } });
  await tx.v1AuthIdentity.upsert({
    where: { provider_providerUserKey: { provider: V1AuthProvider.email, providerUserKey: input.email } },
    update: { userId: user.id, email: input.email, passwordHash, status: 'active' },
    create: { userId: user.id, provider: V1AuthProvider.email, providerUserKey: input.email, email: input.email, passwordHash, status: 'active' },
  });
  return user.id;
}

async function seedTeam(tx: Prisma.TransactionClient, teamNo: number, sportId: string, regionId: string, passwordHash: string, now: Date) {
  const memberIds: string[] = [];
  for (let playerNo = 1; playerNo <= ALPHA_KUFF_PLAYERS_PER_TEAM; playerNo += 1) {
    const name = kuffPlayerName(teamNo, playerNo);
    memberIds.push(
      await upsertUser(tx, {
        id: kuffUserId(teamNo, playerNo), email: email(teamNo, playerNo), phone: kuffPhone(teamNo, playerNo),
        nickname: name, realName: name, gender: 'male', bio: 'KUFF 대학왕중왕전 시연용 가상 선수입니다.',
      }, passwordHash, now),
    );
  }
  const teamName = ALPHA_KUFF_TEAM_NAMES[teamNo - 1];
  const base = { ownerUserId: memberIds[0], sportId, regionId, name: teamName, status: 'active' as const, joinPolicy: 'approval_required' as const, membersVisible: true, memberCount: memberIds.length };
  const team = await tx.v1Team.upsert({ where: { id: kuffTeamId(teamNo) }, update: { ...base, deletedAt: null }, create: { id: kuffTeamId(teamNo), ...base } });
  const description = 'KUFF 대학왕중왕전 시연용 가상 대학팀입니다.';
  await tx.v1TeamProfile.upsert({ where: { teamId: team.id }, update: { description, deletedAt: null }, create: { teamId: team.id, description } });
  for (const [index, memberId] of memberIds.entries()) {
    const role = index === 0 ? 'owner' : index === 1 ? 'manager' : 'member';
    await tx.v1TeamMembership.upsert({
      where: { teamId_userId: { teamId: team.id, userId: memberId } },
      update: { role, status: 'active', joinedAt: now, leftAt: null },
      create: { teamId: team.id, userId: memberId, role, status: 'active', joinedAt: now },
    });
  }
  await refreshAlphaTeamMembershipCounts(tx, team.id);
}

export interface AlphaKuffDemoSummary {
  readonly teams: number;
  readonly users: number;
  readonly skippedReason?: string;
}

export async function seedAlphaKuffDemo(
  prisma: PrismaClient,
  sportId: string,
  regionId: string,
  transactionOptions: { readonly timeout: number },
): Promise<AlphaKuffDemoSummary> {
  if (process.env.V1_ALPHA_QA_SEED !== 'true') {
    return { teams: 0, users: 0, skippedReason: 'V1_ALPHA_QA_SEED!=true — alpha 전용 시드라 건너뜀' };
  }
  const source = await prisma.v1AuthIdentity.findFirst({
    where: { provider: V1AuthProvider.email, providerUserKey: PASSWORD_SOURCE_EMAIL, status: 'active' },
    select: { passwordHash: true },
  });
  if (!source?.passwordHash) {
    return { teams: 0, users: 0, skippedReason: `password source account (${PASSWORD_SOURCE_EMAIL}) not found — KUFF demo skipped` };
  }
  const now = new Date();
  for (let teamNo = 1; teamNo <= ALPHA_KUFF_TEAM_COUNT; teamNo += 1) {
    await prisma.$transaction((tx) => seedTeam(tx, teamNo, sportId, regionId, source.passwordHash!, now), transactionOptions);
  }
  // 시연용 대회 관리자 계정 — 어느 대회의 디렉터인지는 대회를 만든 뒤 관리자가 배정한다.
  await prisma.$transaction(
    (tx) => upsertUser(tx, {
      id: DIRECTOR_USER_ID, email: ALPHA_KUFF_DIRECTOR_EMAIL, phone: ALPHA_KUFF_DIRECTOR_PHONE,
      nickname: 'KUFF 운영본부', realName: '시연운영', gender: 'male', bio: 'KUFF 대학왕중왕전 시연용 대회 관리자 계정입니다.',
    }, source.passwordHash!, now),
    transactionOptions,
  );
  return { teams: ALPHA_KUFF_TEAM_COUNT, users: ALPHA_KUFF_TEAM_COUNT * ALPHA_KUFF_PLAYERS_PER_TEAM + 1 };
}
