import { Prisma, PrismaClient, V1AuthProvider } from '@prisma/client';
import { ALPHA_TEST_PHONE_BLOCKS, alphaTestPhone } from './alpha-test-phone';
import { refreshAlphaTeamMembershipCounts } from './seed-alpha-membership-counts';

/**
 * alpha QA 스쿼드 — 팀 10개 × 선수 10명(= 계정 100개).
 *
 * 왜 시드인가: alpha 는 휴대폰 본인인증이 켜져 있고(`V1_PHONE_VERIFICATION_DISABLED` 미설정)
 * SMS 발송은 설정돼 있지 않다(`/auth/phone/issue` → `SMS_NOT_CONFIGURED`). 그래서 API 회원가입
 * (`POST /auth/register`)은 `PHONE_NOT_VERIFIED` 로 막히고, 관리자용 계정 생성 엔드포인트도
 * 없다 — QA 계정을 늘릴 수 있는 경로는 배포 때 도는 이 시드뿐이다.
 *
 * 비밀번호는 **평문을 이 저장소에 넣지 않는다**(레포는 public). 이미 있는 alpha QA 계정의
 * `passwordHash` 를 그대로 복사해 쓰므로, 운영자가 이미 아는 그 비밀번호로 100개 계정 전부
 * 로그인된다. 기준 계정이 없으면 계정을 만들지 않고 건너뛴다 — 로그인 안 되는 계정 100개는
 * 테스트에 쓸모가 없고, 임의 비밀번호를 지어내면 아무도 그 값을 모른다.
 *
 * 전부 결정적 UUID 로 upsert 한다. 배포마다 다시 돌아도 같은 행을 갱신할 뿐 중복이 생기지 않고,
 * 사람이 화면에서 만든 팀·계정은 건드리지 않는다.
 */

/** 이 시드가 만드는 계정의 비밀번호 출처. 이 계정의 해시를 그대로 복사한다. */
const PASSWORD_SOURCE_EMAIL = process.env.ALPHA_QA_PASSWORD_SOURCE_EMAIL ?? 'alpha.e2e.captain.a@teameet.test';

export const ALPHA_QA_SQUAD_TEAM_COUNT = 10;
export const ALPHA_QA_SQUAD_MEMBERS_PER_TEAM = 10;
/** 축구 목업 대회(8·11인)용. 11명이 뛰고도 교체가 남도록 팀당 12명이다. */
export const ALPHA_QA_SOCCER_SQUAD_TEAM_COUNT = 8;
export const ALPHA_QA_SOCCER_SQUAD_MEMBERS_PER_TEAM = 12;

/** `ab200000-…-00000000000T` — 팀 슬롯 1..10. */
function teamId(teamNo: number): string {
  return `ab200000-0000-4000-8000-${String(teamNo).padStart(12, '0')}`;
}

/** `ac200000-…-00000000TTPP` — 팀 TT 의 PP 번 선수. */
function userId(teamNo: number, playerNo: number): string {
  return `ac200000-0000-4000-8000-${`${String(teamNo).padStart(2, '0')}${String(playerNo).padStart(2, '0')}`.padStart(12, '0')}`;
}

function email(teamNo: number, playerNo: number): string {
  return `alpha.qa.t${String(teamNo).padStart(2, '0')}.p${String(playerNo).padStart(2, '0')}@teameet.test`;
}

export function alphaQaSquadPhone(teamNo: number, playerNo: number): string {
  return alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.qaSquads, (teamNo - 1) * ALPHA_QA_SQUAD_MEMBERS_PER_TEAM + (playerNo - 1));
}

/** 축구 스쿼드는 풋살 뒤 슬롯(11번~)을 쓴다. 전화번호는 같은 블록의 남은 구간이다. */
function soccerTeamNo(squadNo: number): number {
  return ALPHA_QA_SQUAD_TEAM_COUNT + squadNo;
}

export function alphaQaSoccerSquadPhone(squadNo: number, playerNo: number): string {
  const futsalPhones = ALPHA_QA_SQUAD_TEAM_COUNT * ALPHA_QA_SQUAD_MEMBERS_PER_TEAM;
  return alphaTestPhone(
    ALPHA_TEST_PHONE_BLOCKS.qaSquads,
    futsalPhones + (squadNo - 1) * ALPHA_QA_SOCCER_SQUAD_MEMBERS_PER_TEAM + (playerNo - 1),
  );
}

function nickname(teamNo: number, playerNo: number): string {
  return `QA${String(teamNo).padStart(2, '0')}팀선수${String(playerNo).padStart(2, '0')}`;
}

export interface AlphaQaSquadSummary {
  readonly teams: number;
  readonly users: number;
  readonly skippedReason?: string;
}

/**
 * 팀 하나(선수 10명 + 팀 + 프로필 + 멤버십)를 한 트랜잭션 안에서 시드한다. 쿼리 수가 팀 크기로
 * 고정이라 alpha 호스트 속도와 무관하게 시간 한도 안에 끝난다.
 */
interface SquadSpec {
  readonly teamNo: number;
  readonly name: string;
  readonly members: number;
  readonly phone: (playerNo: number) => string;
}

async function seedSquadTeam(
  tx: Prisma.TransactionClient,
  { teamNo, name, members, phone }: SquadSpec,
  sportId: string,
  regionId: string,
  passwordHash: string,
  now: Date,
): Promise<void> {
  const memberIds: string[] = [];

  for (let playerNo = 1; playerNo <= members; playerNo += 1) {
    const id = userId(teamNo, playerNo);
    const userEmail = email(teamNo, playerNo);
    const user = await tx.v1User.upsert({
      where: { id },
      update: {
        email: userEmail,
        phone: phone(playerNo),
        // 휴대폰 인증은 쓰기 전역 게이트(V1AuthGuard)의 조건이다 — 미인증이면 로그인만 되고
        // 대회 신청·라인업 제출 같은 검증 동작을 아무것도 못 한다.
        phoneVerifiedAt: now,
        emailVerifiedAt: now,
        accountStatus: 'active',
        onboardingStatus: 'completed',
        deletedAt: null,
      },
      create: {
        id,
        email: userEmail,
        phone: phone(playerNo),
        phoneVerifiedAt: now,
        emailVerifiedAt: now,
        accountStatus: 'active',
        onboardingStatus: 'completed',
      },
    });
    await tx.v1UserProfile.upsert({
      where: { userId: user.id },
      update: {
        nickname: nickname(teamNo, playerNo),
        displayName: nickname(teamNo, playerNo),
        realName: `큐에이${String(playerNo).padStart(2, '0')}`,
        gender: playerNo % 2 === 0 ? 'female' : 'male',
        birthDate: '1995-05-15',
        bio: 'ALPHA QA 스쿼드 — 라인업·실시간 운영 검증용 가상 선수입니다.',
        deletedAt: null,
      },
      create: {
        userId: user.id,
        nickname: nickname(teamNo, playerNo),
        displayName: nickname(teamNo, playerNo),
        realName: `큐에이${String(playerNo).padStart(2, '0')}`,
        gender: playerNo % 2 === 0 ? 'female' : 'male',
        birthDate: '1995-05-15',
        bio: 'ALPHA QA 스쿼드 — 라인업·실시간 운영 검증용 가상 선수입니다.',
      },
    });
    await tx.v1AuthIdentity.upsert({
      where: {
        provider_providerUserKey: { provider: V1AuthProvider.email, providerUserKey: userEmail },
      },
      update: { userId: user.id, email: userEmail, passwordHash, status: 'active' },
      create: {
        userId: user.id,
        provider: V1AuthProvider.email,
        providerUserKey: userEmail,
        email: userEmail,
        passwordHash,
        status: 'active',
      },
    });
    memberIds.push(user.id);
  }

  const [ownerId] = memberIds;
  const id = teamId(teamNo);
  const team = await tx.v1Team.upsert({
    where: { id },
    update: {
      ownerUserId: ownerId,
      sportId,
      regionId,
      name,
      status: 'active',
      // 스키마상 가입 정책은 approval_required | closed 둘뿐이다(공개 가입 값은 없다).
      // 어차피 이 시드가 멤버를 직접 넣으므로 신청 왕복은 필요 없다.
      joinPolicy: 'approval_required',
      membersVisible: true,
      memberCount: memberIds.length,
      deletedAt: null,
    },
    create: {
      id,
      ownerUserId: ownerId,
      sportId,
      regionId,
      name,
      status: 'active',
      joinPolicy: 'approval_required',
      membersVisible: true,
      memberCount: memberIds.length,
    },
  });
  await tx.v1TeamProfile.upsert({
    where: { teamId: team.id },
    update: {
      description: 'ALPHA QA 스쿼드 — 대회 라인업·실시간 운영 검증용 가상 팀입니다.',
      deletedAt: null,
    },
    create: {
      teamId: team.id,
      description: 'ALPHA QA 스쿼드 — 대회 라인업·실시간 운영 검증용 가상 팀입니다.',
    },
  });

  for (const [index, memberId] of memberIds.entries()) {
    // 1번은 팀장(owner), 2번은 매니저(manager 권한 경로 검증용), 나머지는 일반 팀원.
    const role = index === 0 ? 'owner' : index === 1 ? 'manager' : 'member';
    await tx.v1TeamMembership.upsert({
      where: { teamId_userId: { teamId: team.id, userId: memberId } },
      update: { role, status: 'active', joinedAt: now, leftAt: null },
      create: { teamId: team.id, userId: memberId, role, status: 'active', joinedAt: now },
    });
  }
  await refreshAlphaTeamMembershipCounts(tx, team.id);
}

async function seedSquads(
  prisma: PrismaClient,
  specs: readonly SquadSpec[],
  sportId: string,
  regionId: string,
  transactionOptions: { readonly timeout: number },
): Promise<AlphaQaSquadSummary> {
  // alpha 전용 안전장치. 호출부(`seed-alpha-tournament-qa.ts`)가 이미 NODE_ENV·확인 플래그·
  // alpha DB 호스트/이름까지 4중으로 검사하고, 프로덕션 배포 스크립트에는 이 시드를 실행하는
  // 줄 자체가 없다(alpha 전용 `deploy/deploy-alpha.sh` 에만 있다). 그래도 여기서 한 번 더
  // 막는 이유는, 이 모듈만 따로 import 해서 다른 자리에서 부르는 실수를 막기 위해서다 —
  // 가짜 계정 100개는 프로덕션에 절대 들어가면 안 된다.
  if (process.env.V1_ALPHA_QA_SEED !== 'true') {
    return { teams: 0, users: 0, skippedReason: 'V1_ALPHA_QA_SEED!=true — alpha 전용 시드라 건너뜀' };
  }
  const source = await prisma.v1AuthIdentity.findFirst({
    where: { provider: V1AuthProvider.email, providerUserKey: PASSWORD_SOURCE_EMAIL, status: 'active' },
    select: { passwordHash: true },
  });
  if (!source?.passwordHash) {
    // 조용히 넘어가지 않는다 — 왜 안 만들어졌는지가 배포 로그에 남아야 한다.
    return {
      teams: 0,
      users: 0,
      skippedReason: `password source account (${PASSWORD_SOURCE_EMAIL}) not found — QA squads skipped`,
    };
  }
  const passwordHash = source.passwordHash;
  const now = new Date();

  for (const spec of specs) {
    await prisma.$transaction(
      (tx) => seedSquadTeam(tx, spec, sportId, regionId, passwordHash, now),
      transactionOptions,
    );
  }

  return { teams: specs.length, users: specs.reduce((sum, spec) => sum + spec.members, 0) };
}

/**
 * 계정을 한 트랜잭션에 몰아넣으면 쿼리가 계정 수만큼 늘어 5초 기본 한도에 걸린다. 팀마다
 * 트랜잭션을 나눠 한 트랜잭션의 크기를 고정한다. 모든 행이 결정적 id 의 upsert 라서 중간에
 * 실패해도 다시 돌리면 같은 상태로 수렴한다.
 *
 * @param prisma             트랜잭션을 직접 열기 위해 클라이언트를 받는다(`tx` 가 아니다).
 * @param sportId            팀 종목(풋살) — 호출부가 이미 조회해 둔 것을 그대로 쓴다.
 * @param regionId           팀 지역 — 위와 동일.
 * @param transactionOptions 팀 단위 트랜잭션에 적용할 옵션(시간 한도).
 */
export async function seedAlphaQaSquads(
  prisma: PrismaClient,
  sportId: string,
  regionId: string,
  transactionOptions: { readonly timeout: number },
): Promise<AlphaQaSquadSummary> {
  const specs = Array.from({ length: ALPHA_QA_SQUAD_TEAM_COUNT }, (_, index): SquadSpec => {
    const teamNo = index + 1;
    return {
      teamNo,
      name: `(테스트) QA 스쿼드 ${String(teamNo).padStart(2, '0')}팀`,
      members: ALPHA_QA_SQUAD_MEMBERS_PER_TEAM,
      phone: (playerNo) => alphaQaSquadPhone(teamNo, playerNo),
    };
  });
  return seedSquads(prisma, specs, sportId, regionId, transactionOptions);
}

/** 축구 QA 스쿼드. `sportId` 는 축구다. */
export async function seedAlphaQaSoccerSquads(
  prisma: PrismaClient,
  sportId: string,
  regionId: string,
  transactionOptions: { readonly timeout: number },
): Promise<AlphaQaSquadSummary> {
  const specs = Array.from({ length: ALPHA_QA_SOCCER_SQUAD_TEAM_COUNT }, (_, index): SquadSpec => {
    const squadNo = index + 1;
    return {
      teamNo: soccerTeamNo(squadNo),
      name: `(테스트) QA 축구 ${String(squadNo).padStart(2, '0')}팀`,
      members: ALPHA_QA_SOCCER_SQUAD_MEMBERS_PER_TEAM,
      phone: (playerNo) => alphaQaSoccerSquadPhone(squadNo, playerNo),
    };
  });
  return seedSquads(prisma, specs, sportId, regionId, transactionOptions);
}
