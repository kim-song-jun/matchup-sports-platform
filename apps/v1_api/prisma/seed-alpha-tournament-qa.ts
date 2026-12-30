import {
  Prisma,
  PrismaClient,
  V1CompetitionKind,
  V1GameState,
  V1TeamMatchStatus,
  V1TournamentRegistrationStatus,
  V1TournamentStatus,
} from '@prisma/client';
// 같은 `prisma/` 폴더 안의 모듈이라 프로덕션 이미지에도 함께 복사된다 — 아래 경고가 금지하는
// 건 이 이미지에 없는 `../src/...` import 다.
import { ALPHA_TEST_PHONE_BLOCKS, alphaTestPhone } from './alpha-test-phone';
import { seedAlphaRound12Manual } from './seed-alpha-round12-manual';
import { seedAlphaQaSoccerSquads, seedAlphaQaSquads } from './seed-alpha-qa-squads';
import { seedAlphaKuffDemo } from './seed-alpha-kuff-demo';
import { refreshAlphaTeamMembershipCounts } from './seed-alpha-membership-counts';
import { deterministicCanonicalMatchId, ensureCanonicalOfficialResult, ensureCanonicalTournamentMatch, findTournamentOnSurfaceOrThrow } from './canonical-tournament-seed';
import { seedCompetitionMatchLabel } from './seed-tournament-round-label';

// canonical 풋살 competition config 의 id.
//
// **여기서 `../src/...` 를 import 하면 안 된다.** 이 파일은 alpha 배포 중 API 프로덕션
// 이미지 안에서 `ts-node prisma/seed-alpha-tournament-qa.ts` 로 실행되는데, 그 이미지에는
// `src/` 가 들어있지 않다(`dist/`·`prisma/`·`node_modules` 만 COPY 된다). 실제로 그렇게
// import 했다가 2026-08-09 배포가 `MODULE_NOT_FOUND` 로 죽었다. CI 는 `src/` 가 있는
// 레포에서 돌기 때문에 이 결함을 잡지 못한다.
//
// 값이 `competition-config-backfill.ts` 의 `FUTSAL_COMPETITION_CONFIG_ID` 와 어긋나지
// 않는지는 `src/tournaments/seed-alpha-tournament-qa.spec.ts` 가 단언한다(그 스펙은
// 이미지 밖에서 돌기 때문에 양쪽을 다 import 할 수 있다).
export const ALPHA_SEED_FUTSAL_COMPETITION_CONFIG_ID = '22222222-2222-4222-8222-222222222222';

const ALPHA_QA_ORIGIN = 'https://alpha.teameet.co.kr';
const ALPHA_QA_DATABASE_HOST = 'v1_postgres';
const ALPHA_QA_DATABASE_NAME = 'teameet_alpha';
const COVER_IMAGE_URL = '/mock/generated/futsal-rooftop.webp';
const TEAM_IMAGE_URL = '/mock/generated/team-huddle.webp';
const HIGHLIGHT_VIDEO_URL = '/mock/generated/tournament-highlight.webm';

// 팀 생성 폼이 제공하는 10개 번들 프리셋과 같은 public URL 계약이다. 시드 재실행 때
// 로고가 바뀌면 스크린샷과 운영 검증이 흔들리므로, 팀 슬롯을 한 번 섞은 순서에 고정해
// 재현 가능한 무작위 선택으로 만든다.
const TEAM_LOGO_PRESET_ORDER = [7, 2, 10, 4, 9, 1, 6, 3, 8, 5] as const;

export function alphaTeamLogoPreset(slot: number): string {
  const preset = TEAM_LOGO_PRESET_ORDER[(Math.max(1, slot) - 1) % TEAM_LOGO_PRESET_ORDER.length];
  return `/images/team-logos/team-logo-${String(preset).padStart(2, '0')}.jpg`;
}

type TournamentMarketingCopy = {
  readonly promoHomeSubtitle: string;
  readonly announcementTitle: string;
  readonly announcementBody: string;
  readonly rulesText: string;
  readonly refundPolicyText: string;
  readonly bankName: string;
  readonly bankAccount: string;
  readonly bankHolder: string;
  readonly campaignIntroTitle: string;
  readonly campaignIntroBody: string;
  readonly campaignHighlightsSectionTitle: string;
  readonly campaignHighlightBody: string;
  readonly campaignFaqSectionTitle: string;
  readonly campaignFaq: readonly { readonly question: string; readonly answer: string }[];
  readonly sponsor: {
    readonly name: string;
    readonly description: string;
    readonly benefitText: string;
    readonly eventTitle: string;
    readonly eventDescription: string;
    readonly eventResultText: string;
  };
};

type TournamentScenario = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly status: V1TournamentStatus;
  readonly startsInDays: number;
  readonly entryFee: number;
  readonly promoPriority: number;
  readonly hasCampaign: boolean;
  // Present only for the one non-QA "featured" scenario: swaps every ALPHA-QA-labeled
  // string (subtitle/rules/FAQ/sponsor/etc.) for real-looking copy, and signals
  // createScenario/main to seed it against the separate FEATURED_* roster instead of
  // the shared alpha-QA teams, so it's safe to screenshot for marketing use.
  readonly marketing?: TournamentMarketingCopy;
};

export const ALPHA_TOURNAMENT_SCENARIOS: readonly TournamentScenario[] = [
  {
    id: 'aa100000-0000-4000-8000-000000000001',
    slug: 'alpha-qa-futsal-draft',
    title: '(테스트) 기획 중인 루키 풋살컵',
    status: V1TournamentStatus.draft,
    startsInDays: 35,
    entryFee: 0,
    promoPriority: 0,
    hasCampaign: false,
  },
  {
    id: 'aa100000-0000-4000-8000-000000000002',
    slug: 'alpha-qa-futsal-recruiting',
    title: '(테스트) 참가 모집 중 풋살 오픈',
    status: V1TournamentStatus.open,
    startsInDays: 21,
    entryFee: 120_000,
    promoPriority: 60,
    hasCampaign: true,
  },
  {
    id: 'aa100000-0000-4000-8000-000000000003',
    slug: 'alpha-qa-futsal-roster-lock',
    title: '(테스트) 모집 마감 · 명단 확정 컵',
    status: V1TournamentStatus.closed,
    startsInDays: 7,
    entryFee: 100_000,
    promoPriority: 40,
    hasCampaign: true,
  },
  {
    id: 'aa100000-0000-4000-8000-000000000004',
    slug: 'alpha-qa-futsal-live',
    title: '(테스트) 현재 경기 중 챔피언십',
    status: V1TournamentStatus.in_progress,
    startsInDays: 0,
    entryFee: 150_000,
    promoPriority: 80,
    hasCampaign: true,
  },
  {
    id: 'aa100000-0000-4000-8000-000000000005',
    slug: 'alpha-qa-futsal-completed',
    title: '(테스트) 결과 · 영상 · 개인 시상 컵',
    status: V1TournamentStatus.completed,
    startsInDays: -14,
    entryFee: 150_000,
    promoPriority: 20,
    hasCampaign: true,
  },
  {
    id: 'aa100000-0000-4000-8000-000000000006',
    slug: 'alpha-qa-futsal-cancelled',
    title: '(테스트) 취소된 우천 풋살컵',
    status: V1TournamentStatus.cancelled,
    startsInDays: 10,
    entryFee: 80_000,
    promoPriority: 0,
    hasCampaign: false,
  },
  {
    id: 'ab100000-0000-4000-8000-000000000001',
    slug: 'teameet-summer-futsal-championship',
    title: '팀밋 여름 풋살 챔피언십',
    status: V1TournamentStatus.completed,
    startsInDays: -10,
    entryFee: 150_000,
    promoPriority: 100,
    hasCampaign: true,
    marketing: {
      promoHomeSubtitle: '우승팀과 결승 하이라이트 영상을 확인해보세요',
      announcementTitle: '대회 결과 안내',
      announcementBody: '뜨거웠던 여름, 팀밋 여름 풋살 챔피언십이 성황리에 마무리됐어요. 최종 순위와 하이라이트 영상을 확인해보세요.',
      rulesText: '대회 규정은 대회 상세 페이지에서 안내드려요. 참가 전 꼭 확인해 주세요.',
      refundPolicyText: '대회가 취소되면 참가비는 영업일 기준 3일 이내 신청 시 결제수단으로 환불돼요.',
      bankName: '국민은행',
      bankAccount: '123456-78-901234',
      bankHolder: '팀밋(주)',
      campaignIntroTitle: '팀밋 여름 풋살 챔피언십, 성황리에 마무리됐어요',
      campaignIntroBody: '팀밋이 직접 운영한 시즌 대표 대회예요. 신청부터 대진, 결과, 하이라이트 영상, 참가팀 후기까지 한 곳에서 확인할 수 있어요.',
      campaignHighlightsSectionTitle: '이 대회에서 확인할 수 있어요',
      campaignHighlightBody: '지난 대회의 최종 결과와 참가팀 순위를 그대로 확인할 수 있어요.',
      campaignFaqSectionTitle: '자주 묻는 질문',
      campaignFaq: [
        { question: '다음 시즌 대회는 언제 열리나요?', answer: '대회 목록과 공지사항에서 다음 시즌 일정을 가장 먼저 확인할 수 있어요.' },
        { question: '경기 영상은 어디서 볼 수 있나요?', answer: '대회 결과 페이지의 경기 영상 탭에서 하이라이트 영상을 바로 재생할 수 있어요.' },
        { question: '참가팀 후기는 어떻게 남기나요?', answer: '대회에 참가한 팀 대표는 로그인 후 후기·매너 평가 메뉴에서 리뷰를 남길 수 있어요.' },
      ],
      sponsor: {
        name: '팀밋 파트너스',
        description: '팀밋과 함께하는 공식 파트너입니다.',
        benefitText: '참가팀 전원 사은품 증정',
        eventTitle: '결승 스코어 예측 이벤트',
        eventDescription: 'SNS 댓글로 결승 스코어를 맞히면 추첨을 통해 상품을 드려요.',
        eventResultText: '서울 나이트 FC 우승! 이벤트 당첨자는 개별 안내드렸어요.',
      },
    },
  },
] as const;

const FEATURED_QA_DEFAULT_MARKETING: TournamentMarketingCopy = {
  promoHomeSubtitle: '내부 테스트용 데이터예요',
  announcementTitle: '(테스트) 대회 운영 안내',
  announcementBody: '',
  rulesText: '내부 테스트 전용 데이터입니다. 실제 경기나 결제 효력이 없습니다.',
  refundPolicyText: '내부 테스트 전용 환불 안내입니다. 실제 환불은 발생하지 않습니다.',
  bankName: '테스트은행',
  bankAccount: '000-0000-0000',
  bankHolder: '테스트 계정 · 실제 송금 금지',
  campaignIntroTitle: '대회 상태별 실제 사용자 플로우를 확인해 보세요',
  campaignIntroBody: '이 이벤트는 내부 테스트 전용 목데이터입니다. 신청, 명단, 대진, 결과, 영상, 후기와 개인 시상 화면을 실제 배포 환경에서 점검할 수 있습니다.',
  campaignHighlightsSectionTitle: '이 대회에서 확인할 수 있는 기능',
  campaignHighlightBody: '',
  campaignFaqSectionTitle: '테스트 안내',
  campaignFaq: [],
  sponsor: {
    name: '팀밋 테스트 파트너',
    description: '테스트 전용 가상 스폰서',
    benefitText: '참가팀 전원 테스트 기념품',
    eventTitle: '결승 스코어 맞히기',
    eventDescription: '테스트 화면 검증용 이벤트',
    eventResultText: '우승팀 발표 완료',
  },
};

export type PersonaSeed = { readonly id: string; readonly email: string; readonly phone: string; readonly nickname: string; readonly realName: string; readonly gender: string };
export type TeamSeed = { readonly id: string; readonly name: string };

export async function ensureAlphaQaRecordConsent(
  tx: Pick<Prisma.TransactionClient, 'v1UserRecordConsent'>,
  userId: string,
) {
  return tx.v1UserRecordConsent.upsert({
    where: { userId },
    // QA 페르소나가 화면에서 철회한 선택은 다음 배포가 다시 켜지 않게 보존한다.
    update: {},
    create: {
      userId,
      state: 'GRANTED',
      policyHash: 'alpha-qa-fixture-v1',
    },
  });
}

export const PERSONAS: readonly PersonaSeed[] = [
  { id: 'aa200000-0000-4000-8000-000000000001', email: 'alpha.qa.red@teameet.test', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.tournamentQa, 0), nickname: '알파레드', realName: '김알파', gender: 'male' },
  { id: 'aa200000-0000-4000-8000-000000000002', email: 'alpha.qa.blue@teameet.test', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.tournamentQa, 1), nickname: '알파블루', realName: '이테스트', gender: 'female' },
  { id: 'aa200000-0000-4000-8000-000000000003', email: 'alpha.qa.green@teameet.test', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.tournamentQa, 2), nickname: '알파그린', realName: '박경기', gender: 'male' },
  { id: 'aa200000-0000-4000-8000-000000000004', email: 'alpha.qa.gold@teameet.test', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.tournamentQa, 3), nickname: '알파골드', realName: '최완료', gender: 'female' },
] as const;

export const TEAMS: readonly TeamSeed[] = [
  { id: 'aa300000-0000-4000-8000-000000000001', name: '알파 레드 FC' },
  { id: 'aa300000-0000-4000-8000-000000000002', name: '알파 블루 FC' },
  { id: 'aa300000-0000-4000-8000-000000000003', name: '알파 그린 FC' },
  { id: 'aa300000-0000-4000-8000-000000000004', name: '알파 골드 FC' },
] as const;

// Roster for the one non-QA "featured" scenario (marketing screenshots) — kept
// separate from PERSONAS/TEAMS above so the alpha-QA teams never carry a
// realistic-looking name, and vice versa.
export const FEATURED_PERSONAS: readonly PersonaSeed[] = [
  { id: 'ab200000-0000-4000-8000-000000000001', email: 'summer.cup.champion@teameet.alpha', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.showcaseSquad, 0), nickname: '김민준', realName: '김민준', gender: 'male' },
  { id: 'ab200000-0000-4000-8000-000000000002', email: 'summer.cup.runner@teameet.alpha', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.showcaseSquad, 1), nickname: '이서연', realName: '이서연', gender: 'female' },
  { id: 'ab200000-0000-4000-8000-000000000003', email: 'summer.cup.scorer@teameet.alpha', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.showcaseSquad, 2), nickname: '박도윤', realName: '박도윤', gender: 'male' },
  { id: 'ab200000-0000-4000-8000-000000000004', email: 'summer.cup.keeper@teameet.alpha', phone: alphaTestPhone(ALPHA_TEST_PHONE_BLOCKS.showcaseSquad, 3), nickname: '최유나', realName: '최유나', gender: 'female' },
] as const;

export const FEATURED_TEAMS: readonly TeamSeed[] = [
  { id: 'ab300000-0000-4000-8000-000000000001', name: '서울 나이트 FC' },
  { id: 'ab300000-0000-4000-8000-000000000002', name: '강남 프라임 FC' },
  { id: 'ab300000-0000-4000-8000-000000000003', name: '용산 시티' },
  { id: 'ab300000-0000-4000-8000-000000000004', name: '잠실 오리온' },
] as const;

// export: seed-alpha-league-qa.ts 가 같은 4중 가드(NODE_ENV·확인 플래그·alpha DB
// 호스트/이름)를 그대로 재사용한다 — 리그 QA 시드도 alpha 전용이라 게이트가 갈라지면
// 위험하므로 단일 소스를 공유한다.
export function assertAlphaSeedAllowed(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'production') {
    throw new Error('Alpha tournament QA seed requires the production-mode alpha image.');
  }
  if (env.V1_ALPHA_QA_SEED !== 'true' || env.V1_ALPHA_QA_ORIGIN !== ALPHA_QA_ORIGIN) {
    throw new Error('Alpha tournament QA seed requires the explicit alpha confirmation flags.');
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required.');

  const databaseUrl = new URL(env.DATABASE_URL);
  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, ''));
  if (databaseUrl.hostname !== ALPHA_QA_DATABASE_HOST || databaseName !== ALPHA_QA_DATABASE_NAME) {
    throw new Error(
      `Refusing alpha QA seed for ${databaseUrl.hostname}/${databaseName || '(missing)'}.`,
    );
  }
}

function scenarioDate(now: Date, days: number, hour: number) {
  const value = new Date(now);
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value;
}

export type ScenarioSchedule = {
  readonly scheduledAt: Date;
  readonly scheduledEndAt: Date;
  readonly registrationDeadlineAt: Date;
};

// 재실행 때 대회 행은 이 세 값을 update 에서 제외해 보존한다. 문구(캠페인·홍보 날짜)는 DB 에 실제로
// 남는 값에서 만들어야 하므로, 기존 행이 있으면 그 값을, 신규 생성이면 새로 계산한 값을 쓴다.
export function resolveScenarioSchedule(
  computed: ScenarioSchedule,
  existing: ScenarioSchedule | null,
): ScenarioSchedule {
  return existing ?? computed;
}

export function buildAlphaTournamentCampaignContent(
  scenario: TournamentScenario,
  scheduledAt: Date,
  registrationDeadlineAt: Date,
): Prisma.InputJsonObject {
  const marketing = scenario.marketing;
  if (marketing) {
    return {
      version: 1,
      hero: {
        title: scenario.title,
        summary: `${scheduledAt.toISOString().slice(0, 10)} · 서울 송파 풋살파크 · 4개 팀`,
        imageUrl: `${ALPHA_QA_ORIGIN}${COVER_IMAGE_URL}`,
      },
      intro: {
        title: marketing.campaignIntroTitle,
        body: marketing.campaignIntroBody,
      },
      highlightsSectionTitle: marketing.campaignHighlightsSectionTitle,
      highlights: [
        { title: '최종 결과', body: marketing.campaignHighlightBody },
        { title: '대진과 결과', body: '확정 참가팀, 조별 순위와 경기별 진행 상태를 함께 확인할 수 있습니다.' },
        { title: '완료 후 기록', body: '완료 대회에는 하이라이트 영상, 후기와 개인 어워드가 연결됩니다.' },
      ],
      faqSectionTitle: marketing.campaignFaqSectionTitle,
      faq: marketing.campaignFaq.map((item) => ({ question: item.question, answer: item.answer })),
    };
  }

  return {
    version: 1,
    hero: {
      title: scenario.title,
      summary: `${scheduledAt.toISOString().slice(0, 10)} · 서울 송파 풋살파크 · 4개 팀`,
      imageUrl: `${ALPHA_QA_ORIGIN}${COVER_IMAGE_URL}`,
    },
    intro: {
      title: FEATURED_QA_DEFAULT_MARKETING.campaignIntroTitle,
      body: FEATURED_QA_DEFAULT_MARKETING.campaignIntroBody,
    },
    highlightsSectionTitle: FEATURED_QA_DEFAULT_MARKETING.campaignHighlightsSectionTitle,
    highlights: [
      { title: '실제 상태 데이터', body: `현재 상태는 ${scenario.status}이며 재배포 시점에 맞춰 일정이 갱신됩니다.` },
      { title: '대진과 결과', body: '확정 참가팀, 조별 순위와 경기별 진행 상태를 함께 확인할 수 있습니다.' },
      { title: '완료 후 기록', body: '완료 대회에는 하이라이트 영상, 후기와 개인 어워드가 연결됩니다.' },
    ],
    faqSectionTitle: FEATURED_QA_DEFAULT_MARKETING.campaignFaqSectionTitle,
    faq: [
      { question: '실제 결제나 송금이 발생하나요?', answer: '아니요. alpha 전용 테스트 데이터이며 실제 결제와 송금은 발생하지 않습니다.' },
      {
        question: '신청 마감은 언제인가요?',
        answer: `${new Intl.DateTimeFormat('ko-KR', {
          timeZone: 'Asia/Seoul',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          weekday: 'short',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        }).formatToParts(registrationDeadlineAt).map((part) => {
          // ICU의 요일 구분 기호와 무관하게 상세 화면과 같은 괄호 표기를 유지한다.
          if (part.type === 'weekday') return `(${part.value})`;
          if (part.type === 'dayPeriod' && part.value === 'AM') return '오전';
          if (part.type === 'dayPeriod' && part.value === 'PM') return '오후';
          if (part.type === 'literal') return part.value.replace(/[()]/g, '');
          return part.value;
        }).join('')} (한국 시간)`,
      },
      { question: '이 데이터는 프로덕션으로 이동하나요?', answer: '아니요. alpha 데이터베이스에서만 유지되고 프로덕션으로 역동기화되지 않습니다.' },
    ],
  };
}

export async function ensureTeamRoster(
  tx: Prisma.TransactionClient,
  sportId: string,
  regionId: string,
  personas: readonly PersonaSeed[],
  teamSeeds: readonly TeamSeed[],
  userBio: string,
  teamDescription: string,
) {
  const teams = [];
  const requiredTerms = await tx.v1TermsDocument.findMany({
    where: { isRequired: true, status: 'published' },
    select: { id: true },
  });
  const managedSignupDocuments = await tx.v1ManagedTermsDocument.findMany({
    where: {
      status: 'published',
      OR: [{ effectiveAt: null }, { effectiveAt: { lte: new Date() } }],
      policy: {
        isActive: true,
        placements: { some: { context: 'signup', requirement: 'required', isActive: true } },
      },
    },
    select: { id: true },
  });
  for (let index = 0; index < personas.length; index += 1) {
    const persona = personas[index];
    const teamSeed = teamSeeds[index];
    const user = await tx.v1User.upsert({
      where: { email: persona.email },
      update: {
        // 휴대폰 본인인증은 쓰기 전역 게이트(V1AuthGuard)의 조건이다 — QA 페르소나를 미인증으로
        // 두면 알파에서 로그인만 되고 신청·등록 같은 검증 동작을 아무것도 못 한다.
        phone: persona.phone,
        phoneVerifiedAt: new Date(),
        accountStatus: 'active',
        onboardingStatus: 'completed',
        deletedAt: null,
      },
      create: {
        id: persona.id,
        email: persona.email,
        phone: persona.phone,
        phoneVerifiedAt: new Date(),
        accountStatus: 'active',
        onboardingStatus: 'completed',
        emailVerifiedAt: new Date(),
      },
    });
    for (const termsDocument of requiredTerms) {
      await tx.v1UserTermsConsent.upsert({
        where: { userId_termsDocumentId: { userId: user.id, termsDocumentId: termsDocument.id } },
        update: { acceptedAt: new Date(), revokedAt: null },
        create: { userId: user.id, termsDocumentId: termsDocument.id, acceptedAt: new Date() },
      });
    }
    await tx.v1ManagedTermsConsentEvent.createMany({
      data: managedSignupDocuments.map((document) => ({
        documentId: document.id,
        userId: user.id,
        context: 'signup' as const,
        decision: 'accepted' as const,
        decidedAt: new Date(),
        source: 'web' as const,
        versionVerified: true,
        dedupeKey: `alpha-showcase:signup:${user.id}:${document.id}:accepted`,
      })),
      skipDuplicates: true,
    });
    await tx.v1UserProfile.upsert({
      where: { userId: user.id },
      update: {
        nickname: persona.nickname,
        displayName: persona.realName,
        realName: persona.realName,
        gender: persona.gender,
        birthDate: '1995-05-15',
        profileImageUrl: TEAM_IMAGE_URL,
        bio: userBio,
        deletedAt: null,
      },
      create: {
        userId: user.id,
        nickname: persona.nickname,
        displayName: persona.realName,
        realName: persona.realName,
        gender: persona.gender,
        birthDate: '1995-05-15',
        profileImageUrl: TEAM_IMAGE_URL,
        bio: userBio,
      },
    });
    // 완료 대회의 개인 수상/경기 기록을 공개 프로필에서 실제 API로 검증할 수 있는
    // alpha 전용 가상 사용자다. 최초 행만 GRANTED로 만들고 이후 철회는 덮지 않는다.
    await ensureAlphaQaRecordConsent(tx, user.id);
    const team = await tx.v1Team.upsert({
      where: { id: teamSeed.id },
      update: {
        ownerUserId: user.id,
        sportId,
        regionId,
        name: teamSeed.name,
        status: 'active',
        memberCount: 1,
        deletedAt: null,
      },
      create: {
        id: teamSeed.id,
        ownerUserId: user.id,
        sportId,
        regionId,
        name: teamSeed.name,
        status: 'active',
        memberCount: 1,
      },
    });
    await tx.v1TeamProfile.upsert({
      where: { teamId: team.id },
      update: {
        logoUrl: alphaTeamLogoPreset(index + 1),
        coverImageUrl: COVER_IMAGE_URL,
        description: teamDescription,
        deletedAt: null,
      },
      create: {
        teamId: team.id,
        logoUrl: alphaTeamLogoPreset(index + 1),
        coverImageUrl: COVER_IMAGE_URL,
        description: teamDescription,
      },
    });
    await tx.v1TeamMembership.upsert({
      where: { teamId_userId: { teamId: team.id, userId: user.id } },
      update: { role: 'owner', status: 'active', joinedAt: new Date(), leftAt: null },
      create: {
        teamId: team.id,
        userId: user.id,
        role: 'owner',
        status: 'active',
        joinedAt: new Date(),
      },
    });
    const refreshedTeam = await refreshAlphaTeamMembershipCounts(tx, team.id);
    teams.push({ team: refreshedTeam, user, persona });
  }
  return teams;
}

async function createRegistrations(
  tx: Prisma.TransactionClient,
  tournamentId: string,
  teams: Awaited<ReturnType<typeof ensureTeamRoster>>,
  status: V1TournamentRegistrationStatus,
  entryFee: number,
) {
  const registrations = [];
  for (const item of teams) {
    const registration = await tx.v1TournamentRegistration.upsert({
      where: { tournamentId_teamId: { tournamentId, teamId: item.team.id } },
      update: {},
      create: {
        tournamentId,
        teamId: item.team.id,
        appliedByUserId: item.user.id,
        status,
        depositorName: item.persona.realName,
        agreedRules: true,
        agreedPrivacy: true,
        agreedRefund: true,
        agreedMediaConsent: true,
        confirmedAt: status === V1TournamentRegistrationStatus.confirmed ? new Date() : null,
        rosterLockedAt: status === V1TournamentRegistrationStatus.confirmed ? new Date() : null,
      },
    });
    await tx.v1TournamentPlayer.upsert({
      where: { registrationId_userId: { registrationId: registration.id, userId: item.user.id } },
      update: {
        realName: item.persona.realName,
        genderSnapshot: item.persona.gender,
      },
      create: {
        registrationId: registration.id,
        userId: item.user.id,
        realName: item.persona.realName,
        birthDateSnapshot: '1995-05-15',
        genderSnapshot: item.persona.gender,
        eligibilityStatus: 'non_pro',
      },
    });
    if (status === V1TournamentRegistrationStatus.confirmed && entryFee > 0) {
      await tx.v1TournamentPayment.upsert({
        where: { registrationId: registration.id },
        update: {},
        create: {
          registrationId: registration.id,
          method: 'bank_transfer',
          provider: 'alpha_qa',
          amount: entryFee,
          status: 'paid',
          paidAt: new Date(),
        },
      });
    }
    registrations.push(registration);
  }
  return registrations;
}

export async function createCompetitionData(
  tx: Prisma.TransactionClient,
  scenario: TournamentScenario,
  registrations: Awaited<ReturnType<typeof createRegistrations>>,
  scheduledAt: Date,
  competitionConfigVersionId: string,
  sportId?: string,
) {
  const resolvedSportId = sportId ?? (await findTournamentOnSurfaceOrThrow(tx, [V1CompetitionKind.regular_tournament], scenario.id)).sportId;
  if (!resolvedSportId) throw new Error(`Tournament ${scenario.id} has no sport for canonical seed matches.`);
  const group = await tx.v1TournamentGroup.upsert({
    where: { tournamentId_name: { tournamentId: scenario.id, name: 'A조' } },
    create: { tournamentId: scenario.id, name: 'A조', phase: 'group', sortOrder: 0, advanceCount: 2 },
    update: { phase: 'group', sortOrder: 0, advanceCount: 2 },
  });
  for (let index = 0; index < registrations.length; index += 1) {
    await tx.v1TournamentGroupTeam.upsert({
      where: { groupId_registrationId: { groupId: group.id, registrationId: registrations[index].id } },
      update: { sortOrder: index },
      create: { groupId: group.id, registrationId: registrations[index].id, sortOrder: index },
    });
  }
  const rosterFor = async (registrationId: string) => tx.v1TournamentPlayer.findMany({
    where: { registrationId, removedAt: null },
    orderBy: { addedAt: 'asc' },
    select: { userId: true, realName: true, jerseyNumber: true },
  });
  const players = new Map<string, Awaited<ReturnType<typeof rosterFor>>>();
  for (const registration of registrations) players.set(registration.id, await rosterFor(registration.id));
  const teamIds = [...new Set(registrations.map((registration) => registration.teamId))];
  const teams = await tx.v1Team.findMany({
    where: { id: { in: teamIds } },
    select: { id: true, name: true },
  });
  const teamNames = new Map(teams.map((team) => [team.id, team.name]));
  if (teamNames.size !== teamIds.length || teamIds.some((teamId) => !teamNames.has(teamId))) {
    throw new Error(`Tournament ${scenario.id} has a registration with a missing team.`);
  }
  const statusFor = (status: V1TournamentStatus): V1TeamMatchStatus => {
    if (status === V1TournamentStatus.cancelled) return V1TeamMatchStatus.cancelled;
    if (status === V1TournamentStatus.completed) return V1TeamMatchStatus.completed;
    return V1TeamMatchStatus.matched;
  };
  const rows: Array<{ id: string; round: string }> = [];
  const ensure = async (round: string, fixtureNumber: number, homeIndex: number, awayIndex: number, homeScore: number, awayScore: number) => {
    const home = registrations[homeIndex];
    const away = registrations[awayIndex];
    const homeRoster = players.get(home.id) ?? [];
    const awayRoster = players.get(away.id) ?? [];
    const match = await ensureCanonicalTournamentMatch(tx, {
      tournamentId: scenario.id,
      sportId: resolvedSportId,
      competitionConfigVersionId,
      title: `${scenario.title} · ${seedCompetitionMatchLabel({ groupName: round === 'group' ? group.name : null, round })} ${fixtureNumber}`,
      startAt: new Date(scheduledAt.getTime() + rows.length * 90 * 60 * 1000),
      placeName: `서울 송파 풋살파크 ${round === 'group' ? `${fixtureNumber}구장` : '결선구장'}`,
      status: statusFor(scenario.status),
      homeTeamId: home.teamId,
      awayTeamId: away.teamId,
      homeTeamName: teamNames.get(home.teamId)!,
      awayTeamName: teamNames.get(away.teamId)!,
      hostTeamId: home.teamId,
      groupId: round === 'group' ? group.id : null,
      round,
      fixtureNumber,
      homeRegistrationId: home.id,
      awayRegistrationId: away.id,
      matchId: deterministicCanonicalMatchId(`${scenario.id}:${round}:${fixtureNumber}:1`),
      // 등번호 미배정 로스터(jerseyNumber: null)를 그대로 참가자 행에 옮긴다. 예전엔
      // `?? 0`으로 채워 넣었는데, 0은 이 앱에서 실제로 쓰이는 등번호라(선수 카드가
      // null과 동일하게 취급하지 않는다) 그 값이 "등번호 없음"이 아니라 "0번"으로 보였다.
      homePlayers: homeRoster.map((player) => ({ userId: player.userId, displayName: player.realName, jerseyNumber: player.jerseyNumber })),
      awayPlayers: awayRoster.map((player) => ({ userId: player.userId, displayName: player.realName, jerseyNumber: player.jerseyNumber })),
    });
    if (scenario.status === V1TournamentStatus.in_progress && round === 'group' && fixtureNumber === 2 && match.isPristineGame) {
      await tx.v1Game.update({ where: { id: match.gameId }, data: { state: V1GameState.LIVE } });
    }
    if (scenario.status === V1TournamentStatus.completed) {
      await ensureCanonicalOfficialResult(tx, {
        gameId: match.gameId,
        tournamentId: scenario.id,
        homeTeamId: home.teamId,
        awayTeamId: away.teamId,
        homeScore,
        awayScore,
        playedAt: new Date(scheduledAt.getTime() + rows.length * 90 * 60 * 1000),
        recordedAt: new Date(scheduledAt.getTime() + rows.length * 90 * 60 * 1000 + 90 * 60 * 1000),
        sourceHash: `alpha-qa-${scenario.id}-${round}-${fixtureNumber}`,
      });
    }
    rows.push({ id: match.id, round });
  };
  const pairings = [[0, 1], [2, 3], [0, 2]] as const;
  for (let index = 0; index < pairings.length; index += 1) {
    const [homeIndex, awayIndex] = pairings[index];
    await ensure('group', index + 1, homeIndex, awayIndex, index === 0 ? 3 : 2, index === 0 ? 1 : 2);
  }
  if (scenario.status === V1TournamentStatus.completed) {
    const knockoutPlans = [
      { round: 'semi', fixtureNumber: 1, homeIndex: 0, awayIndex: 3, homeScore: 3, awayScore: 0 },
      { round: 'semi', fixtureNumber: 2, homeIndex: 1, awayIndex: 2, homeScore: 2, awayScore: 1 },
      { round: 'final', fixtureNumber: 1, homeIndex: 0, awayIndex: 1, homeScore: 4, awayScore: 2 },
      { round: 'third_place', fixtureNumber: 1, homeIndex: 2, awayIndex: 3, homeScore: 2, awayScore: 1 },
    ] as const;
    for (const plan of knockoutPlans) await ensure(plan.round, plan.fixtureNumber, plan.homeIndex, plan.awayIndex, plan.homeScore, plan.awayScore);
  }
  return rows;
}

type OfficialTopScorer = {
  readonly userId: string;
  readonly recipientName: string;
  readonly teamName: string | null;
  readonly teamId: string | null;
  readonly goals: number;
};

/**
 * 득점왕 집계 — 공개 `GET /tournaments/:id/player-records`
 * (`PublicTournamentRecordsService.getPlayerRecords`,
 * apps/v1_api/src/games/public-records/public-tournament-records.service.ts)
 * 와 같은 소스(공식 리비전의 V1GameResultParticipant)·동의 게이팅
 * (`isParticipantPubliclyEligible`)·1차 정렬(goals desc)을 그대로 복제한다(동점 처리는
 * 시드가 재현성을 위해 원본과 다르게 결정적으로 만든다 — 아래 최종 정렬 지점 주석 참고).
 * **여기서 `../src/...`를 import할 수 없어서**(위 파일 상단 경고 참고 —
 * alpha 배포 이미지엔 `src/`가 없다) 그 서비스 메서드를 직접 재사용하지 못하고
 * 최소 쿼리로 복제했다 — 저 서비스의 필터·정렬이 바뀌면 이 함수도 함께 갱신해야 한다.
 */
export async function computeOfficialTopScorer(
  tx: Prisma.TransactionClient,
  tournamentId: string,
): Promise<OfficialTopScorer | null> {
  const games = await tx.v1Game.findMany({
    where: {
      currentOfficialRevisionId: { not: null },
      sourceType: 'TEAM_MATCH',
      teamMatch: {
        tournamentId,
        leagueId: null,
        deletedAt: null,
        tournamentDetails: { is: { tournamentId } },
      },
    },
    select: { currentOfficialRevisionId: true, visibilityPolicy: { select: { mode: true } } },
  });
  // effectivePublicVisibilityMode 와 같은 fail-closed 규칙: 허용 목록(OFFICIAL_ONLY/LIVE)
  // 으로 판정한다. 제외 목록(!== HIDDEN && !== STATUS_ONLY)이었다면 앞으로 enum 값이
  // 늘거나 예상 밖 값이 들어와도 자동으로 공개(fail-open) 처리돼 버린다(Copilot 리뷰).
  // LIVE 는 PUBLIC_LIVE 플래그로 'live'/'official_only' 어느 쪽이 되어도 포함 대상이므로
  // 그 플래그 조회는 여기서 필요 없다.
  const revisionIds = games
    .filter((game) => game.visibilityPolicy?.mode === 'OFFICIAL_ONLY' || game.visibilityPolicy?.mode === 'LIVE')
    .map((game) => game.currentOfficialRevisionId)
    .filter((id): id is string => id !== null);
  if (revisionIds.length === 0) return null;

  const participantRows = await tx.v1GameResultParticipant.findMany({
    where: { resultRevisionId: { in: revisionIds } },
    select: {
      participantId: true,
      sideId: true,
      goals: true,
      resultRevision: { select: { officialAt: true } },
    },
  });
  // officialAt 오름차순(+ participantId tie-break)으로 정렬해 마지막 소속 팀
  // 판정이 결정적이 되게 한다(getPlayerRecordsForAdmin의 "마지막 스냅샷이 이긴다"
  // 패턴과 동일한 이유 — findMany 순서는 무보장이라 그대로 두면 흔들린다).
  const scoringRows = participantRows
    .filter((row) => row.goals > 0 && row.resultRevision.officialAt !== null)
    .sort(
      (a, b) =>
        a.resultRevision.officialAt!.getTime() - b.resultRevision.officialAt!.getTime() ||
        a.participantId.localeCompare(b.participantId),
    );
  if (scoringRows.length === 0) return null;

  const links = await tx.v1ParticipantIdentityLinkCurrent.findMany({
    where: { participantId: { in: scoringRows.map((row) => row.participantId) } },
    select: { participantId: true, linkId: true, userId: true },
  });
  const linkByParticipantId = new Map(links.map((link) => [link.participantId, link] as const));
  const userIds = [...new Set(links.map((link) => link.userId))];
  const userConsents = userIds.length === 0
    ? []
    : await tx.v1UserRecordConsent.findMany({ where: { userId: { in: userIds } }, select: { userId: true, state: true } });
  const consentByUserId = new Map(userConsents.map((consent) => [consent.userId, consent.state] as const));
  const linkIds = links.map((link) => link.linkId);
  const snapshots = linkIds.length === 0
    ? []
    : await tx.v1ParticipantConsentSnapshot.findMany({
        where: { linkId: { in: linkIds } },
        orderBy: { consentVersion: 'desc' },
        select: { linkId: true, state: true },
      });
  const latestSnapshotByLinkId = new Map<string, string>();
  for (const snapshot of snapshots) {
    if (!latestSnapshotByLinkId.has(snapshot.linkId)) latestSnapshotByLinkId.set(snapshot.linkId, snapshot.state);
  }

  const totalsByUserId = new Map<string, number>();
  const lastSideIdByUserId = new Map<string, string>();
  for (const row of scoringRows) {
    const link = linkByParticipantId.get(row.participantId);
    if (link === undefined) continue;
    if (consentByUserId.get(link.userId) !== 'GRANTED') continue;
    if (latestSnapshotByLinkId.get(link.linkId) === 'REVOKED') continue;
    totalsByUserId.set(link.userId, (totalsByUserId.get(link.userId) ?? 0) + row.goals);
    lastSideIdByUserId.set(link.userId, row.sideId);
  }
  if (totalsByUserId.size === 0) return null;

  // player-records 와 동일한 1차 정렬: goals desc. **동점 처리는 원본과 다르다** — 저쪽은
  // findMany 반환 순서(무보장)에 그대로 기댄다. 여기 이 순서는 위 scoringRows 정렬
  // (officialAt asc + participantId)이 만든 totalsByUserId 삽입 순서이므로, 시드는
  // 재현 가능한 결정적 동점 처리를 갖는다(Copilot 리뷰 — 원본 주석이 이 사실을 가렸었다).
  const [top] = [...totalsByUserId.entries()]
    .map(([userId, goals]) => ({ userId, goals }))
    .sort((a, b) => b.goals - a.goals);

  const [user, side] = await Promise.all([
    tx.v1User.findUnique({
      where: { id: top.userId },
      select: { profile: { select: { nickname: true, displayName: true, deletedAt: true } } },
    }),
    tx.v1GameSide.findUnique({ where: { id: lastSideIdByUserId.get(top.userId)! }, select: { teamId: true } }),
  ]);
  const team = side?.teamId ? await tx.v1Team.findUnique({ where: { id: side.teamId }, select: { id: true, name: true } }) : null;
  // getPlayerRecords 의 nicknameByUserId 규칙과 동일: 탈퇴 계정만 displayName 폴백.
  const recipientName =
    user?.profile === null || user?.profile === undefined
      ? '(알 수 없음)'
      : user.profile.deletedAt !== null
        ? user.profile.displayName ?? user.profile.nickname
        : user.profile.nickname;

  return { userId: top.userId, recipientName, teamName: team?.name ?? null, teamId: team?.id ?? null, goals: top.goals };
}

export async function createScenario(
  tx: Prisma.TransactionClient,
  scenario: TournamentScenario,
  sportId: string,
  teams: Awaited<ReturnType<typeof ensureTeamRoster>>,
  adminUserId: string | null,
  now: Date,
  competitionConfigVersionId: string,
) {
  const marketing = scenario.marketing ?? FEATURED_QA_DEFAULT_MARKETING;
  const computedScheduledAt = scenario.status === V1TournamentStatus.in_progress
    ? new Date(now.getTime() - 60 * 60 * 1000)
    : scenarioDate(now, scenario.startsInDays, 1);
  const computedScheduledEndAt = new Date(computedScheduledAt.getTime() + 8 * 60 * 60 * 1000);
  const computedRegistrationDeadlineAt =
    scenario.status === V1TournamentStatus.closed ||
    scenario.status === V1TournamentStatus.in_progress ||
    scenario.status === V1TournamentStatus.completed
    ? new Date(now.getTime() - 24 * 60 * 60 * 1000)
    : scenarioDate(now, scenario.startsInDays - 7, 14);
  const [existingTournament] = await tx.v1Tournament.findMany({
    where: { id: scenario.id },
    select: { scheduledAt: true, scheduledEndAt: true, registrationDeadlineAt: true },
    take: 1,
  });
  const { scheduledAt, scheduledEndAt, registrationDeadlineAt } = resolveScenarioSchedule(
    {
      scheduledAt: computedScheduledAt,
      scheduledEndAt: computedScheduledEndAt,
      registrationDeadlineAt: computedRegistrationDeadlineAt,
    },
    existingTournament?.scheduledAt && existingTournament.scheduledEndAt && existingTournament.registrationDeadlineAt
      ? {
          scheduledAt: existingTournament.scheduledAt,
          scheduledEndAt: existingTournament.scheduledEndAt,
          registrationDeadlineAt: existingTournament.registrationDeadlineAt,
        }
      : null,
  );
  // 이 시나리오가 소유한 leaf 행(순위·시상·후기·스폰서·공지·캠페인)을
  // 먼저 정리한다. 대회·그룹·픽스처·V1Game 은 절대 지우지 않고 upsert/보존하므로 append-only
  // (operation_audit)·V1Game Restrict FK 가 걸릴 일이 없다 — leaf 는 그 append-only 참조 대상이
  // 아니라서 안전하게 삭제-재생성한다. 이게 delete→upsert 전환의 핵심: 데드락이 구조적으로 사라진다.
  await clearScenarioLeaves(tx, scenario.id);

  // 대회는 고정 id 로 upsert — 절대 삭제하지 않는다(operation_audit 가 Restrict 로 못박는 스켈레톤).
  // create/update 공통 필드는 하나의 객체로 둔다(id 는 create 에만).
  const tournamentData = {
    sportId,
    title: scenario.title,
    status: scenario.status,
    format: 'group_knockout',
    competitionConfigVersionId,
    registrationDeadlineAt,
    rosterDeadlineAt: scenarioDate(now, scenario.startsInDays - 3, 14),
    bracketPublishedAt:
      scenario.status === V1TournamentStatus.closed ||
      scenario.status === V1TournamentStatus.in_progress ||
      scenario.status === V1TournamentStatus.completed
        ? registrationDeadlineAt
        : null,
    scheduledAt,
    scheduledEndAt,
    venue: '서울 송파 풋살파크',
    latitude: 37.5145,
    longitude: 127.1066,
    coverImageUrl: COVER_IMAGE_URL,
    teamCount: 4,
    minPlayers: 1,
    maxPlayers: 12,
    genderCategory: 'mixed',
    genderMinMale: 1,
    genderMaxMale: 8,
    genderMinFemale: 1,
    genderMaxFemale: 8,
    entryFee: scenario.entryFee,
    prizePool: 500_000,
    prizeSummary: '우승 30만원 · 준우승 15만원 · MVP 5만원',
    prizeBreakdown: '1위 300000\n2위 150000\nMVP 50000',
    promoHomeEnabled: scenario.hasCampaign,
    promoHomeTitle: scenario.title,
    promoHomeSubtitle: marketing.promoHomeSubtitle,
    promoHomeImageUrl: COVER_IMAGE_URL,
    // 상태값('open' 등)을 배지에 넣으면 카드에 영문 그대로 노출된다 — null 이면 카드가 '추천 대회'로 그린다.
    promoHomeBadgeText: null,
    promoHomeDateText: scheduledAt.toISOString().slice(0, 10),
    promoHomeTeamsText: '4개 팀',
    promoHomeLocationText: '서울 송파',
    promoHomePrizeText: '총상금 50만원',
    promoHomePriority: scenario.promoPriority,
    promoListEnabled: scenario.hasCampaign,
    promoListTitle: scenario.title,
    promoListSubtitle: '신청부터 결과·영상·시상까지 확인하세요',
    promoListImageUrl: COVER_IMAGE_URL,
    promoListBadgeText: null,
    promoListDateText: scheduledAt.toISOString().slice(0, 10),
    promoListTeamsText: '4개 팀',
    promoListLocationText: '서울 송파',
    promoListPrizeText: '총상금 50만원',
    promoListPriority: scenario.promoPriority,
    bankName: marketing.bankName,
    bankAccount: marketing.bankAccount,
    bankHolder: marketing.bankHolder,
    rulesText: marketing.rulesText,
    refundPolicyText: marketing.refundPolicyText,
    createdByAdminUserId: adminUserId,
  } satisfies Omit<Prisma.V1TournamentUncheckedCreateInput, 'id'>;
  const {
    scheduledAt: _seedScheduledAt,
    scheduledEndAt: _seedScheduledEndAt,
    registrationDeadlineAt: _seedRegistrationDeadlineAt,
    rosterDeadlineAt: _seedRosterDeadlineAt,
    bracketPublishedAt: _seedBracketPublishedAt,
    ...stableTournamentUpdate
  } = tournamentData;
  await tx.v1Tournament.upsert({
    where: { id: scenario.id },
    create: { id: scenario.id, ...tournamentData },
    update: stableTournamentUpdate,
  });
  if (scenario.hasCampaign) {
    await tx.v1TournamentCampaign.create({
      data: {
        tournamentId: scenario.id,
        slug: scenario.slug,
        status: 'published',
        content: buildAlphaTournamentCampaignContent(scenario, scheduledAt, registrationDeadlineAt),
        publishedAt: now,
      },
    });
  }
  await tx.v1TournamentAnnouncement.create({
    data: {
      tournamentId: scenario.id,
      title: marketing.announcementTitle,
      body: scenario.marketing ? marketing.announcementBody : `현재 ${scenario.status} 상태를 검증하는 가상 대회입니다.`,
      category: scenario.status === V1TournamentStatus.completed ? 'results' : 'general',
      audience: 'public',
      publishedAt: now,
    },
  });

  if (scenario.status === V1TournamentStatus.open) {
    await createRegistrations(
      tx,
      scenario.id,
      teams.slice(0, 2),
      V1TournamentRegistrationStatus.submitted,
      scenario.entryFee,
    );
    return;
  }
  if (
    scenario.status !== V1TournamentStatus.closed &&
    scenario.status !== V1TournamentStatus.in_progress &&
    scenario.status !== V1TournamentStatus.completed
  ) {
    return;
  }

  const registrations = await createRegistrations(
    tx,
    scenario.id,
    teams,
    V1TournamentRegistrationStatus.confirmed,
    scenario.entryFee,
  );
  const fixtures = await createCompetitionData(
    tx,
    scenario,
    registrations,
    scheduledAt,
    competitionConfigVersionId,
    sportId,
  );
  if (scenario.status !== V1TournamentStatus.completed) return;
  const finalFixture = fixtures.find((fixture) => fixture.round === 'final');
  if (!finalFixture) throw new Error('Completed alpha tournament requires a final fixture.');

  await tx.v1TeamMatchVideo.createMany({
    data: [
      { id: deterministicCanonicalMatchId(`${finalFixture.id}:seed-video:highlight`), teamMatchId: finalFixture.id, title: '결승 하이라이트', url: HIGHLIGHT_VIDEO_URL, sortOrder: 0 },
      { id: deterministicCanonicalMatchId(`${finalFixture.id}:seed-video:celebration`), teamMatchId: finalFixture.id, title: '우승 세리머니', url: HIGHLIGHT_VIDEO_URL, sortOrder: 1 },
    ],
    skipDuplicates: true,
  });
  // 득점왕은 고정 페르소나가 아니라 이 대회의 실제 공식 결과 집계 1위를 쓴다
  // (computeOfficialTopScorer 위 doc comment 참고) — 그래야 alpha 재배포로 시드가
  // 다시 돌아도 실제 경기 기록과 어긋난 값으로 되돌아가지 않는다. 득점 기록이
  // 0건이면(예: 이 시드가 만든 결과만 있고 아직 아무도 골을 넣지 않은 경우) 득점왕
  // 항목 자체를 만들지 않는다. MVP·베스트 골키퍼는 이번 범위 밖 — 그대로 둔다.
  const topScorer = await computeOfficialTopScorer(tx, scenario.id);
  await tx.v1TournamentAward.createMany({
    data: [
      { tournamentId: scenario.id, awardType: 'mvp', awardLabel: 'MVP', iconKey: 'crown', recipientName: teams[0].persona.realName, teamName: teams[0].team.name, teamId: teams[0].team.id, note: '결승 2골 1도움', sortOrder: 0 },
      ...(topScorer === null
        ? []
        : [{
            tournamentId: scenario.id,
            awardType: 'top_scorer',
            awardLabel: '득점왕',
            iconKey: 'goal',
            recipientName: topScorer.recipientName,
            recipientUserId: topScorer.userId,
            teamName: topScorer.teamName,
            teamId: topScorer.teamId,
            note: `대회 ${topScorer.goals}골`,
            sortOrder: 1,
          }]),
      { tournamentId: scenario.id, awardType: 'best_keeper', awardLabel: '베스트 골키퍼', iconKey: 'glove', recipientName: teams[1].persona.realName, teamName: teams[1].team.name, teamId: teams[1].team.id, note: '선방률 82%', sortOrder: 2 },
    ],
  });
  await tx.v1TournamentReview.createMany({
    data: [
      { tournamentId: scenario.id, authorUserId: teams[0].user.id, teamId: teams[0].team.id, teamName: teams[0].team.name, rating: 5, comment: '경기 진행과 결과 안내가 명확했어요.', photoUrls: [COVER_IMAGE_URL] },
      { tournamentId: scenario.id, authorUserId: teams[1].user.id, teamId: teams[1].team.id, teamName: teams[1].team.name, rating: 4, comment: '영상과 개인 시상까지 남아 다음 대회 준비에 도움이 됐어요.', photoUrls: [TEAM_IMAGE_URL] },
    ],
  });
  await tx.v1TournamentSponsor.create({
    data: {
      tournamentId: scenario.id,
      name: marketing.sponsor.name,
      description: marketing.sponsor.description,
      logoUrl: TEAM_IMAGE_URL,
      benefitText: marketing.sponsor.benefitText,
      eventTitle: marketing.sponsor.eventTitle,
      eventDescription: marketing.sponsor.eventDescription,
      eventResultText: marketing.sponsor.eventResultText,
      sortOrder: 0,
    },
  });
}

// alpha 배포마다 재실행되는 QA 시드는 예전엔 고정 시나리오 대회를 통째로 삭제-재생성했다. 그런데
// append-only `v1_operation_audits`(게임 커맨드마다 쌓이는 삭제 불가 로그)와 `V1Game`(Restrict FK)이
// 그 대회/픽스처를 못박으면 v1Tournament.deleteMany 가 P2003 으로 실패해 배포가 중단됐다(#297 은
// 대회별 SAVEPOINT 로 그 대회만 건너뛰는 우회였고 — 그 대회는 매 배포 stale 로 남았다).
//
// Part 2(delete→upsert 근본 해소): **대회·그룹·픽스처·V1Game 은 절대 삭제하지 않고 upsert/보존**한다.
// 그러면 append-only·Restrict 참조 대상이 사라지지 않으므로 데드락이 구조적으로 없어진다. 아래 함수는
// 그 대신 **시나리오가 소유한 leaf 행만** tournament scope 로 지운다 — leaf 는 어떤 append-only 트리거·
// Restrict FK 의 대상도 아니라서(schema 실측) 항상 안전하게 삭제-재생성된다. 게임은 시드가 만들지만,
// 이미 운영 중인 게임은 건드리지 않는다. 그래서 teardownGamesForTournaments·
// nonDraftRevision·orphanTeamRecordFact·SAVEPOINT 우회가 통째로 불필요해졌다.
async function clearScenarioLeaves(
  tx: Prisma.TransactionClient,
  tournamentId: string,
): Promise<void> {
  const groups = await tx.v1TournamentGroup.findMany({
    where: { tournamentId },
    select: { id: true },
  });
  const groupIds = groups.map((group) => group.id);
  if (groupIds.length > 0) {
    await tx.v1TournamentStanding.deleteMany({ where: { groupId: { in: groupIds } } });
    await tx.v1TournamentGroupTeam.deleteMany({ where: { groupId: { in: groupIds } } });
  }

  await tx.v1TournamentAward.deleteMany({ where: { tournamentId } });
  await tx.v1TournamentReview.deleteMany({ where: { tournamentId } });
  await tx.v1TournamentSponsor.deleteMany({ where: { tournamentId } });
  await tx.v1TournamentAnnouncement.deleteMany({ where: { tournamentId } });
  await tx.v1TournamentCampaign.deleteMany({ where: { tournamentId } });
}

// 시드는 단계마다 별도 트랜잭션으로 나눠 돌린다(명단 → 시나리오 하나씩 → QA 스쿼드 팀 하나씩 →
// 수동 연습 대회). 한 트랜잭션에 모으면 alpha 호스트가 느린 날 Prisma 기본 한도 5초에 걸려
// 배포가 되돌려졌다. 단계 크기를 고정해 한도가 호스트 속도에 좌우되지 않게 하고, 15초는 그
// 위의 여유분이다.
const ALPHA_SEED_TRANSACTION_OPTIONS = { timeout: 15_000 } as const;

async function main() {
  assertAlphaSeedAllowed(process.env);
  const prisma = new PrismaClient();
  try {
    const [sport, region, admin] = await Promise.all([
      prisma.v1Sport.findFirst({ where: { code: 'futsal', isActive: true }, select: { id: true } }),
      prisma.v1Region.findFirst({ where: { code: 'seoul-songpa', isActive: true }, select: { id: true } }),
      prisma.v1AdminUser.findFirst({ where: { status: 'active' }, orderBy: { createdAt: 'asc' }, select: { id: true } }),
    ]);
    if (!sport) throw new Error('Active futsal sport is required for alpha tournament QA data.');
    if (!region) throw new Error('Active seoul-songpa region is required for alpha tournament QA data.');

    // 시드가 만드는 대회·픽스처에 canonical 풋살 config 를 직접 박는다.
    //
    // canonical game creation requires an explicit competition config. Previously a later
    // backfill filled this value and could quarantine the schedule on seed drift; creating
    // it here makes the seed's dependency explicit and fail closed.
    // 값을 아는 쪽(시드)이 만들 때 바로 넣으면 그 의존 자체가 사라진다.
    const competitionConfig = await prisma.v1CompetitionConfigVersion.findUnique({
      where: { id: ALPHA_SEED_FUTSAL_COMPETITION_CONFIG_ID },
      select: { id: true, status: true },
    });
    if (!competitionConfig) {
      throw new Error(
        `Canonical futsal competition config (${ALPHA_SEED_FUTSAL_COMPETITION_CONFIG_ID}) is required for alpha ` +
          'tournament QA data. Run src/tournaments/competition-config/competition-config-backfill.cli.ts first.',
      );
    }
    if (competitionConfig.status !== 'ACTIVE') {
      throw new Error(
        `Canonical futsal competition config (${ALPHA_SEED_FUTSAL_COMPETITION_CONFIG_ID}) is ${competitionConfig.status}, ` +
          'not ACTIVE — alpha QA tournaments would pin a retired config.',
      );
    }
    const competitionConfigVersionId = competitionConfig.id;

    // 시나리오가 쓰는 팀·선수 명단. 한 번에 커밋해 아래 단계가 같은 행을 읽는다.
    const { qaTeams, featuredTeams } = await prisma.$transaction(async (tx) => ({
      qaTeams: await ensureTeamRoster(
        tx,
        sport.id,
        region.id,
        PERSONAS,
        TEAMS,
        'ALPHA 대회 전체 플로우 검증용 가상 사용자입니다.',
        'ALPHA 대회 상태·대진·결과 검증용 가상 팀입니다.',
      ),
      featuredTeams: await ensureTeamRoster(
        tx,
        sport.id,
        region.id,
        FEATURED_PERSONAS,
        FEATURED_TEAMS,
        '서울 지역 풋살 리그와 대회에 정기적으로 참가하는 선수입니다. Alpha 쇼케이스 계정입니다.',
        '서울 지역 정식 매치와 대회에 참가하는 풋살 팀입니다. Alpha 쇼케이스 데이터입니다.',
      ),
    }), ALPHA_SEED_TRANSACTION_OPTIONS);
    const now = new Date();
    // createScenario 가 대회·그룹·픽스처를 upsert 하고 leaf 만 삭제-재생성하므로 시나리오를
    // 따로 커밋해도 재실행이 같은 상태로 수렴한다(append-only 데드락도 없다).
    for (const scenario of ALPHA_TOURNAMENT_SCENARIOS) {
      const teams = scenario.marketing ? featuredTeams : qaTeams;
      await prisma.$transaction((tx) => createScenario(
        tx,
        scenario,
        sport.id,
        teams,
        admin?.id ?? null,
        now,
        competitionConfigVersionId,
      ), ALPHA_SEED_TRANSACTION_OPTIONS);
    }
    // QA 스쿼드(팀 10 × 선수 10) — 대회 시나리오와 독립적인 "테스트용 팀·계정 풀"이다.
    // alpha 는 SMS 미설정 + 휴대폰 인증 강제라 API 로는 계정을 늘릴 수 없어(register →
    // PHONE_NOT_VERIFIED, phone/issue → SMS_NOT_CONFIGURED) 이 시드가 유일한 경로다.
    const squads = await seedAlphaQaSquads(prisma, sport.id, region.id, ALPHA_SEED_TRANSACTION_OPTIONS);
    const soccer = await prisma.v1Sport.findFirst({ where: { code: 'soccer', isActive: true }, select: { id: true } });
    const soccerSquads = soccer
      ? await seedAlphaQaSoccerSquads(prisma, soccer.id, region.id, ALPHA_SEED_TRANSACTION_OPTIONS)
      : { teams: 0, users: 0, skippedReason: 'active soccer sport not found' };
    // 시연용 KUFF 가상 대학팀 16개 + 시연 관리자 계정 — 목업 대회를 `teamIds` 로 만들 때 쓴다.
    const kuffDemo = await seedAlphaKuffDemo(prisma, sport.id, region.id, ALPHA_SEED_TRANSACTION_OPTIONS);
    const summary = {
      tournaments: ALPHA_TOURNAMENT_SCENARIOS.length,
      campaigns: ALPHA_TOURNAMENT_SCENARIOS.filter((scenario) => scenario.hasCampaign).length,
      statuses: ALPHA_TOURNAMENT_SCENARIOS.map((scenario) => scenario.status),
      completedIncludes: ['results', 'videos', 'reviews', 'awards'],
      qaSquads: squads,
      soccerSquads,
      kuffDemo,
    };
    if (!admin) throw new Error('An active admin is required for the manual round12 QA tournament.');
    const manualRound12 = await prisma.$transaction((tx) => seedAlphaRound12Manual(tx, {
      sportId: sport.id, regionId: region.id, adminId: admin.id, competitionConfigVersionId, now: new Date(),
    }), ALPHA_SEED_TRANSACTION_OPTIONS);
    process.stdout.write(`${JSON.stringify({ status: 'ok', ...summary, manualRound12 })}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
