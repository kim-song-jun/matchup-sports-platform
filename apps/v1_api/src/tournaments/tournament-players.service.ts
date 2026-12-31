import { findTournamentManagementAction } from '../common/tournament-management-history';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  V1TeamMembershipRole,
  V1TournamentGenderCategory,
  V1TournamentPlayer,
  V1TournamentRegistration,
  V1TournamentStatus,
} from '@prisma/client';
import { isRosterMutableTournament, rosterBlockReason } from './roster-cleanup';
import { AdminContextService, type V1TournamentManager } from '../common/admin-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { isPhoneVerificationEnforced } from '../verification/phone-verification-access';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  AddPlayerDto,
  CarryOverPlayerEligibilityDto,
  SelfDeclarePlayerEligibilityDto,
  UpdatePlayerEligibilityDto,
  UpdatePlayerRosterSettingsDto,
  UpdateTeamPlayerEligibilityDto,
} from './dto/tournament-player.dto';
import {
  assertJerseyAvailable,
  readJerseyNumbers,
  writeJerseyNumber,
} from './tournament-player-jersey';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from './tournament-surface-lookup';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { endsWithFinalConsonant } from '../common/korean-josa';
import { participantDisplayName } from './participant-display-name';
import { randomUUID } from 'node:crypto';
import { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';

/**
 * 명단 표면은 **대회와 리그를 함께** 받는다.
 *
 * 2026-08-31 까지 이 서비스는 대회 종류만 받아 리그를 404 로 막았다. 표면 분리를 위한
 * 의도적 봉쇄였고(커밋 `817e17eea` 가 테스트로 박아 뒀다) 그때는 맞았다.
 *
 * **2026-09-02 정본 §3 이 "리그 명단은 대회와 같음" 으로 확정하면서 전제가 바뀌었다.**
 * 리그 전용 명단 화면·엔드포인트는 없고(명단 컨트롤러는 이 파일 하나가 받는다) 프론트도
 * 리그 참가 등록에 **같은 링크**를 그린다. 그래서 봉쇄가 남아 있는 동안 리그는
 * **어느 경로로도 명단을 만들 수 없었다** — 수동은 404, 자동 확정 잡
 * (`isLeagueRosterAutoConfirmEnabled`)은 기본이 꺼짐이다(2026-09-04 alpha 실측: 팀장
 * 명단 화면이 통째로 `TOURNAMENT_NOT_FOUND`).
 *
 * **여는 범위는 명단뿐이다.** `bracket`·`admin-registrations` 의 표면 봉쇄는 그대로 두므로
 * 이 상수를 그쪽으로 옮겨 쓰지 마라. 명단이 읽는 대회 필드(`minPlayers`·`maxPlayers`·
 * `rosterDeadlineAt`·`genderCategory`·`status`)는 리그 행에도 같은 뜻으로 들어 있다.
 * 옛 행(`kind: null`)은 `tournamentKindCondition` 이 대회 쪽에 붙여 그대로 통과한다.
 *
 * ⚠️ **별칭 상수로 묶지 마라.** `const X = ALL_COMPETITION_KINDS` 를 두고 호출부가 `X` 를
 * 넘기면 `v1-surface-check` 의 리그 허용 카운터가 **이 파일 전체를 1건으로 센다** — 그러면
 * 여기서 표면을 더 넓혀도 래칫이 못 잡는다. 그래서 호출부마다 `ALL_COMPETITION_KINDS` 를
 * **직접** 넘겨 카운터가 호출부 수와 1:1 이 되게 한다(Copilot 리뷰 지적).
 */

/** 팀 명단 관리 권한 — 명단 편집과 선수 개인정보(실명·생년월일·성별) 열람이 같은 선에서 갈린다. */
const ROSTER_MANAGEMENT_ROLES: readonly V1TeamMembershipRole[] = ['owner', 'manager'];

/** 팀별 명단 CSV 의 선수 열. 기존 열 위치를 유지하고 전화번호를 마지막에 붙인다. */
const PLAYER_CSV_HEADER = '이름,생년월일,성별,선출 여부,닉네임,등번호,전화번호,확인 방법,확인일';

/** 전체 명단 CSV(운영자가 엑셀로 여는 파일)의 팀 블록 머리글. */
const FULL_ROSTER_CSV_HEADER = '순번,등번호,이름,생년월일,성별,선출 여부,닉네임,비고,전화번호,확인 방법,확인일';

// 전체 명단 CSV 의 값 라벨 — 어드민 화면과 같은 말을 쓴다. 신청 상태는 신청 카드의 상태 배지
// (`components/admin/admin-status-pill.tsx`), 선출 여부·성별은 명단 검토 모달
// (`admin/tournaments/[id]/tournament-detail-shared.tsx`)의 라벨이다. 모르는 값은 원문 그대로.
const REGISTRATION_STATUS_LABEL: Record<string, string> = {
  submitted: '운영진 확인',
  awaiting_payment: '입금 대기',
  payment_checking: '명단 확인 중',
  paid: '결제 완료',
  confirmed: '참가 확정',
  waitlisted: '대기',
  cancel_requested: '취소 요청',
};
// needs_review 는 웹 `PLAYER_ELIGIBILITY_LABEL` 과 같은 '확인 중'이다(예전엔 CSV 만 '검토 필요'였다).
const ELIGIBILITY_LABEL: Record<string, string> = { non_pro: '아마추어', pro: '선출', needs_review: '확인 중' };
/** 판정 확인 방법 라벨 — 웹 `PLAYER_ELIGIBILITY_METHOD_LABEL` 과 같은 말이다. */
const ELIGIBILITY_METHOD_LABEL: Record<string, string> = {
  joinkfa: 'JoinKFA',
  certificate: '경력·실적 증명서',
  self_presented: '본인 화면 제시',
  self_declared: '본인 신고',
  other: '기타',
};
const KST_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });

/** 감사 로그에 남기는 판정 근거 모양 — 판정·이월 경로가 같은 키를 쓴다. */
function eligibilityAuditSnapshot(row: Pick<V1TournamentPlayer,
  'eligibilityStatus' | 'eligibilityNote' | 'eligibilityVerificationMethod' | 'eligibilityVerifiedAt' | 'eligibilityVerifiedByUserId'>) {
  return {
    eligibilityStatus: row.eligibilityStatus,
    eligibilityNote: row.eligibilityNote ?? null,
    eligibilityVerificationMethod: row.eligibilityVerificationMethod ?? null,
    eligibilityVerifiedAt: row.eligibilityVerifiedAt?.toISOString() ?? null,
    eligibilityVerifiedByUserId: row.eligibilityVerifiedByUserId ?? null,
  };
}
const GENDER_LABEL: Record<string, string> = { male: '남성', female: '여성' };

/** KST 기준 `YYYY-MM-DD HH:mm` — sv-SE 로캘이 ISO 모양 날짜를 준다. */
const KST_MINUTE = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * 명단 CSV 의 전화번호 칸 — 어드민 명단 화면(`formatPhoneNumber`)과 같은 하이픈 표기.
 * 저장값 `01012345678` 을 그대로 쓰면 엑셀이 숫자로 읽어 앞 0 을 지운다. 탈퇴 회원은 번호 자리에
 * `deleted-<id>` 가 남아 있으므로(어드민 계정 삭제) 빈칸. 번호가 없어도 빈칸.
 */
function rosterCsvPhone(user: { phone: string | null; deletedAt: Date | null }): string {
  const phone = user.deletedAt ? '' : (user.phone?.trim() ?? '');
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return phone;
}

@Injectable()
export class TournamentPlayersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  // ─── 팀 권한 게이트 (registration.teamId 기준 manager+) ──────────────────────

  /** 팀장 또는 운영진(manager+)만 명단을 관리할 수 있다. */
  private async assertTeamManager(teamId: string, userId: string) {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: {
        teamId,
        userId,
        status: 'active',
        role: { in: [...ROSTER_MANAGEMENT_ROLES] },
        team: { status: 'active', deletedAt: null },
      },
    });
    if (!membership) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀장 또는 매니저만 명단을 관리할 수 있어요.',
      });
    }
  }

  // ─── 등록 로드 (tournamentId + registrationId 일치 검증) ─────────────────────

  private async loadRegistration(
    tournamentId: string,
    registrationId: string,
  ): Promise<V1TournamentRegistration> {
    const registration = await this.prisma.v1TournamentRegistration.findFirst({
      where: { id: registrationId, tournamentId },
    });
    if (!registration) {
      throw new NotFoundException({
        code: 'REGISTRATION_NOT_FOUND',
        message: '신청 내역을 찾을 수 없어요.',
      });
    }
    return registration;
  }

  /** 활성 팀원이면 역할을 돌려준다. 역할에 따라 응답에 싣는 개인정보가 갈리기 때문이다. */
  private async requireTeamMemberRole(teamId: string, userId: string): Promise<V1TeamMembershipRole> {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: {
        teamId,
        userId,
        status: 'active',
        team: { status: 'active', deletedAt: null },
      },
      select: { role: true },
    });
    if (!membership) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀에 속한 멤버만 선수 명단을 볼 수 있어요.',
      });
    }
    return membership.role;
  }

  /**
   * 어드민이 이 선수의 선출 여부를 이미 확정했는가.
   *
   * 팀이 "선출 여부"를 스스로 신고하는 것은 정상 흐름이다(소비자 명단 화면의 라디오). 문제는
   * 어드민이 심사해 결론을 낸 **뒤에도** 팀이 그걸 되돌릴 수 있고, 그 과정에서 어드민이 남긴
   * 심사 메모(eligibilityNote)까지 지워진다는 것이다 — 흔적도 감사 로그도 남지 않는다.
   *
   * 확정 여부는 감사 로그로 판정한다. eligibilityNote 유무로는 판정할 수 없다 — 어드민이
   * 메모 없이 확정하면(dto.note 미지정) note 가 null 이라 심사 전과 구분되지 않는다.
   */
  private async hasAdminEligibilityRuling(
    tx: Prisma.TransactionClient,
    playerId: string,
  ): Promise<boolean> {
    const ruling = await findTournamentManagementAction(tx, {
        action: 'player.eligibility',
        targetType: 'tournament_player',
        targetId: playerId,
      });
    return ruling !== null;
  }

  /**
   * 여러 선수의 "운영진 판정 있음" 을 한 번에 본다(목록용 — 행마다 조회하면 N+1).
   * 판정 근거 컬럼(verifiedAt)이 생기기 전 판정은 감사 로그에만 있으므로 로그도 함께 본다.
   * 기준은 `hasAdminEligibilityRuling` 과 같다(어드민 로그 + 대회 운영자 감사).
   */
  private async adminRuledPlayerIds(
    db: PrismaService | Prisma.TransactionClient,
    players: readonly Pick<V1TournamentPlayer, 'id' | 'eligibilityVerifiedAt'>[],
  ): Promise<Set<string>> {
    const ruled = new Set(players.filter((p) => p.eligibilityVerifiedAt != null).map((p) => p.id));
    const unknown = players.filter((p) => !ruled.has(p.id)).map((p) => p.id);
    if (unknown.length === 0) return ruled;
    const [adminLogs, directorLogs] = await Promise.all([
      db.v1AdminActionLog.findMany({
        where: { action: 'player.eligibility', targetType: 'tournament_player', targetId: { in: unknown } },
        select: { targetId: true },
        distinct: ['targetId'],
      }),
      db.v1OperationAudit.findMany({
        where: { action: 'player.eligibility', resourceType: 'tournament_player', resourceId: { in: unknown }, actorType: 'USER' },
        select: { resourceId: true },
        distinct: ['resourceId'],
      }),
    ]);
    (adminLogs ?? []).forEach((log) => ruled.add(log.targetId));
    (directorLogs ?? []).forEach((log) => { if (log.resourceId) ruled.add(log.resourceId); });
    return ruled;
  }

  private assertRosterMutable(
    registration: V1TournamentRegistration,
    tournament: { rosterDeadlineAt: Date | null } & Parameters<typeof isRosterMutableTournament>[0],
    // 어드민 경로 전용. 잠금(rosterLockedAt)과 마감(rosterDeadlineAt)은 **운영진이 풀라고
    // 있는 장치**이므로 어드민은 넘길 수 있다(이미 roster-lock / roster-deadline-override
    // 엔드포인트가 같은 목적으로 존재한다). 반면 취소된 신청은 어드민도 건드릴 수 없다 —
    // 그건 권한 문제가 아니라 "존재하지 않는 참가"에 선수를 넣는 것이라 의미가 없다.
    options: { allowLockedAndExpired?: boolean } = {},
  ) {
    // 완료·취소된 대회의 명단은 누구도 못 바꾼다. 수상 내역·리뷰·기록이 이 명단을 참조하므로
    // 지난 대회의 선수를 넣고 빼면 과거 기록이 가리키는 대상이 달라진다 — 탈퇴 정리가 완료
    // 대회를 건너뛰는 것과 같은 불변식이다(roster-cleanup.ts 주석 참조).
    switch (rosterBlockReason(registration, tournament, options)) {
      case 'closed':
        throw new ConflictException({
          code: 'TOURNAMENT_ROSTER_NOT_MUTABLE',
          message:
            tournament.status === 'completed' || tournament.status === 'cancelled'
              ? '종료되었거나 취소된 대회는 선수 명단을 수정할 수 없어요.'
              : '대회가 아직 공개되지 않아 선수 명단을 수정할 수 없어요.',
        });
      case 'locked':
        throw new ConflictException({ code: 'ROSTER_LOCKED', message: '명단이 잠겼어요. 운영진에게 문의해 주세요.' });
      case 'cancelled':
        throw new ConflictException({
          code: 'REGISTRATION_ROSTER_NOT_MUTABLE',
          message: '취소 요청 또는 취소 완료된 신청은 선수 명단을 수정할 수 없어요.',
        });
      // 명단 제출 마감 하드 차단 — 어드민이 해당 팀에 개별 예외(rosterDeadlineOverrideAt)를 부여한 경우만 예외.
      case 'deadline':
        throw new ConflictException({
          code: 'ROSTER_DEADLINE_PASSED',
          message: '명단 제출 기간이 종료됐어요. 수정이 필요하면 운영진에게 문의해 주세요.',
        });
      case null:
        return;
    }
  }

  // ─── 명단 조회 ────────────────────────────────────────────────────────────────

  /**
   * 팀 명단 조회. 활성 팀원이면 누구나 부르지만 **실명·생년월일·성별은 팀장·매니저와 본인 행에만**
   * 실린다(팀원 목록이 본인 행만 예외로 여는 것과 같다). 그 밖의 행은 같은 키를 `null` 로 두고
   * 표시 이름(`nickname`)을 준다. 화면이 "숨김"과 "미입력"을 가르도록 행마다 `personalInfoVisible`
   * 을 내려준다. 어드민 심사 메모는 본인 행이어도 팀장·매니저에게만 실린다.
   */
  async listPlayers(user: V1AuthUser, tournamentId: string, registrationId: string) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    const viewerRole = await this.requireTeamMemberRole(registration.teamId, user.id);
    const isManagement = ROSTER_MANAGEMENT_ROLES.includes(viewerRole);

    // 리그도 최소 인원(`minPlayers`)으로 미달 여부를 판정한다.
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { minPlayers: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    const players = await this.prisma.v1TournamentPlayer.findMany({
      where: { registrationId, removedAt: null },
      include: { user: { select: { profile: { select: { nickname: true, displayName: true } } } } },
      orderBy: { addedAt: 'asc' },
    });

    // 등번호는 raw 로 한 번에 읽어 붙인다 — 행마다 조회하면 N+1 이고, 생성된 클라이언트에
    // 컬럼이 없어 애초에 위 findMany 의 select 로는 못 가져온다.
    const jerseyByPlayerId = await readJerseyNumbers(this.prisma, registrationId);
    const adminRuled = await this.adminRuledPlayerIds(this.prisma, players);

    return {
      players: players.map(({ user: playerUser, ...player }) =>
        this.serializeRosterPlayer(
          player,
          jerseyByPlayerId.get(player.id) ?? null,
          playerUser.profile?.nickname ?? null,
          {
            personalInfo: isManagement || player.userId === user.id,
            reviewNote: isManagement,
            isViewer: player.userId === user.id,
            adminReviewed: adminRuled.has(player.id),
          },
          participantDisplayName({ user: playerUser }),
        ),
      ),
      belowMinimum: players.length < tournament.minPlayers,
    };
  }

  // ─── 선수 추가 ────────────────────────────────────────────────────────────────

  async addPlayer(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    dto: AddPlayerDto,
  ) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    await this.assertTeamManager(registration.teamId, user.id);

    // 리그도 정원(`maxPlayers`)·마감(`rosterDeadlineAt`)·성별부·상태 가드를 그대로 받는다.
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: {
        maxPlayers: true,
        minPlayers: true,
        rosterDeadlineAt: true,
        genderCategory: true,
        status: true,
        kind: true,
      },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    this.assertRosterMutable(registration, tournament);

    const player = await this.insertPlayerIntoRoster(tournamentId, registrationId, dto);
    return this.serializePlayer(player, dto.jerseyNumber ?? null);
  }

  /**
   * 명단 추가의 실제 본체. 팀 매니저 경로와 어드민 경로가 공유한다.
   *
   * 어드민이라고 해서 정원·팀멤버십·프로필·중복 검사를 건너뛰지는 않는다 — 그건 권한이
   * 아니라 데이터 정합성이라서, 넘기면 대회 당일에 문제가 되는 명단이 만들어진다.
   * 어드민이 넘길 수 있는 것은 잠금과 마감뿐이다(assertRosterMutable 주석 참조).
   */
  private async insertPlayerIntoRoster(
    tournamentId: string,
    registrationId: string,
    dto: AddPlayerDto,
    options: {
      allowLockedAndExpired?: boolean;
      auditAs?: { admin: V1TournamentManager; action: string };
    } = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lockAndLoadMutableRegistration(tx, tournamentId, registrationId, options);
      const activeCount = await tx.v1TournamentPlayer.count({
        where: { registrationId, removedAt: null },
      });

      // 멤버십 행을 먼저 잠근다. 안 잠그면 "탈퇴 트랜잭션이 멤버십을 끄고 로스터를 정리 →
      // 그 사이 추가 트랜잭션이 아직 활성으로 읽은 멤버십을 근거로 선수를 넣고 커밋" 순서가
      // 가능해, 탈퇴한 사람이 명단에 되살아난다 — 2026-08-03 유령 명단 사고와 같은 상태다.
      // registration → membership 순서로만 잠가 두 경로의 lock 순서를 고정한다(교착 방지).
      await tx.$queryRaw`
        SELECT id FROM "v1_team_memberships"
        WHERE team_id = ${current.registration.teamId} AND user_id = ${dto.userId}
        FOR UPDATE
      `;
      const teamMembership = await tx.v1TeamMembership.findFirst({
        where: {
          teamId: current.registration.teamId,
          userId: dto.userId,
          status: 'active',
          team: { status: 'active', deletedAt: null },
        },
        include: {
          user: {
            select: {
              phone: true,
              phoneVerifiedAt: true,
              profile: { select: { realName: true, birthDate: true, gender: true } },
            },
          },
        },
      });
      const [existingActive, existingOnOtherTeam] = await Promise.all([
        tx.v1TournamentPlayer.findFirst({
          where: { registrationId, userId: dto.userId, removedAt: null },
        }),
        // 감사 finding #50: 대회(tournamentId) 축 중복 검사 — 같은 대회의 다른 팀 명단에
        // 이미 있는지 확인한다. 이게 없으면 한 사람이 두 팀 공식 명단에 동시 등재될 수 있다.
        tx.v1TournamentPlayer.findFirst({
          where: {
            userId: dto.userId,
            removedAt: null,
            registrationId: { not: registrationId },
            registration: { tournamentId },
          },
        }),
      ]);

      // 후보 목록과 **같은 함수**로 판정한다. 조건이 여기와 목록에 따로 적혀 있던 탓에
      // 정원·취소 신청·대회 상태·성별 구분이 한쪽에만 있는 채로 나간 적이 있다.
      const block = evaluateRosterCandidate({
        alreadyOnRoster: existingActive !== null,
        alreadyOnOtherTeamInTournament: existingOnOtherTeam !== null,
        // 잠금·마감과 달리 이 둘은 어드민도 못 넘긴다. lockAndLoadMutableRegistration 이
        // 이미 같은 판정으로 던지므로 여기까지 오면 항상 true 지만, 조건 목록을 한 곳에
        // 모아 두기 위해 함께 넘긴다.
        tournamentMutable: isRosterMutableTournament(current.tournament),
        registrationMutable:
          current.registration.status !== 'cancel_requested' &&
          current.registration.status !== 'cancelled',
        rosterCount: activeCount,
        maxPlayers: current.tournament.maxPlayers,
        member: teamMembership
          ? {
              realName: teamMembership.user.profile?.realName?.trim() ?? null,
              birthDate: teamMembership.user.profile?.birthDate?.trim() ?? null,
              phone: teamMembership.user.phone?.trim() ?? null,
              gender: normalizeGender(teamMembership.user.profile?.gender),
              phoneVerifiedAt: teamMembership.user.phoneVerifiedAt,
            }
          : null,
        genderCategory: current.tournament.genderCategory,
        phoneEnforced: isPhoneVerificationEnforced(),
      });
      if (block) {
        const payload = { code: block.code, message: block.message };
        throw block.conflict
          ? new ConflictException(payload)
          : new BadRequestException(payload);
      }

      // block 이 null 이면 위 판정이 멤버십과 프로필을 모두 통과시킨 것이다.
      const member = teamMembership!.user;
      const memberRealName = member.profile!.realName!.trim();
      const memberBirthDate = member.profile!.birthDate!.trim();
      const memberGender = normalizeGender(member.profile?.gender);

      // 제외했다 다시 넣으면 같은 row 가 되살아난다. 그 자리에서 자격을 needs_review 로
      // 되돌리고 메모를 지우면, 팀이 "제외 → 재추가" 두 번으로 어드민 심사를 무효화할 수
      // 있다 — updatePlayer 를 막아도 이 문이 열려 있으면 소용없다.
      const existingRow = await tx.v1TournamentPlayer.findUnique({
        where: { registrationId_userId: { registrationId, userId: dto.userId } },
        select: { id: true, eligibilityStatus: true, eligibilityNote: true },
      });
      const adminRuled = existingRow
        ? await this.hasAdminEligibilityRuling(tx, existingRow.id)
        : false;

      // 등번호는 **저장 전에** 중복을 본다 — 인덱스가 최종 방어지만, 인덱스가 던지는
      // 23505 를 사용자 문구로 되돌리는 것보다 여기서 읽히는 메시지를 주는 편이 낫다.
      // 되살아나는 행(제외 후 재추가)은 자기 자신을 중복으로 세면 안 되므로 제외한다.
      if (dto.jerseyNumber !== undefined) {
        await assertJerseyAvailable(tx, registrationId, dto.jerseyNumber, existingRow?.id);
      }

      const saved = await tx.v1TournamentPlayer.upsert({
        where: { registrationId_userId: { registrationId, userId: dto.userId } },
        create: {
          registrationId,
          userId: dto.userId,
          realName: memberRealName,
          birthDateSnapshot: memberBirthDate,
          genderSnapshot: memberGender,
          goalkeeper: dto.goalkeeper ?? false,
          eligibilityStatus: dto.eligibilityStatus ?? 'needs_review',
        },
        update: {
          realName: memberRealName,
          birthDateSnapshot: memberBirthDate,
          genderSnapshot: memberGender,
          goalkeeper: dto.goalkeeper ?? false,
          eligibilityStatus: adminRuled
            ? existingRow!.eligibilityStatus
            : (dto.eligibilityStatus ?? 'needs_review'),
          eligibilityNote: adminRuled ? existingRow!.eligibilityNote : null,
          removedAt: null,
          addedAt: new Date(),
        },
      });

      if (options.auditAs) {
        await this.adminContext.logAdminAction(
          options.auditAs.admin,
          {
            action: options.auditAs.action,
            targetType: 'tournament_player',
            targetId: saved.id,
            afterJson: {
              registrationId,
              userId: dto.userId,
              realName: memberRealName,
            },
          },
          tx,
        );
      }

      // 어드민이 잠긴 명단에 인원을 추가했다면(팀 경로는 애초에 잠긴 명단에 못 들어온다)
      // 성별 쿼터가 여전히 맞는지 다시 본다 — reconcileGenderQuotaAfterRosterChange 주석 참조.
      if (options.allowLockedAndExpired) {
        await this.reconcileGenderQuotaAfterRosterChange(tx, registrationId, current.tournament);
      }

      if (dto.jerseyNumber !== undefined) {
        await writeJerseyNumber(tx, saved.id, dto.jerseyNumber);
      }
      // 재추가는 이전 참가 기간의 경기별 제외를 이어받지 않는다. 여기서는 ID만 읽는다 —
      // 신청·멤버십을 쥔 채 경기를 잠그면 kickoff/명단 조정과 잠금 순서가 뒤집힌다.
      // 고정 ID를 넘겨야 늦게 처리된 이벤트가 재추가 뒤의 새 제외를 취소하지 않는다.
      const previousExclusions = existingRow === null ? [] : await tx.v1GameRosterAdjustment.findMany({
        where: {
          teamId: current.registration.teamId,
          userId: dto.userId,
          action: 'EXCLUDE',
          revokedAt: null,
          game: {
            state: 'SCHEDULED',
            currentOfficialRevisionId: null,
            teamMatch: {
              deletedAt: null,
              status: { not: 'cancelled' },
              OR: [{ leagueId: tournamentId }, { tournamentId, leagueId: null }],
            },
          },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      await enqueueRosterResync(tx, previousExclusions.length === 0
        ? competitionTeamTargets(tournamentId, [current.registration.teamId])
        : [{
            scope: 'competitionPlayerReadded',
            competitionId: tournamentId,
            teamId: current.registration.teamId,
            userId: dto.userId,
            adjustmentIds: previousExclusions.map((row) => row.id),
          }]);
      return saved;
    });
  }

  // ─── 선수 soft remove ─────────────────────────────────────────────────────────

  async removePlayer(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    playerId: string,
  ) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    await this.assertTeamManager(registration.teamId, user.id);

    // 삭제도 리그의 마감·상태 가드를 그대로 받는다.
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { rosterDeadlineAt: true, status: true, kind: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    this.assertRosterMutable(registration, {
      rosterDeadlineAt: tournament.rosterDeadlineAt,
      status: tournament.status,
      kind: tournament.kind,
    });

    const removed = await this.prisma.$transaction(async (tx) => {
      await this.lockAndLoadMutableRegistration(tx, tournamentId, registrationId);
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, registrationId, removedAt: null },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      const removedPlayer = await tx.v1TournamentPlayer.update({
        where: { id: playerId },
        data: { removedAt: new Date() },
      });
      await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, [registration.teamId]));
      return removedPlayer;
    });

    return this.serializePlayer(removed);
  }

  // ─── 등번호 수정 ────────────────────────────────────────────────────────────

  /**
   * 등번호만 고친다.
   *
   * 자격 판정(`updatePlayer`)과 **경로를 나눈 이유**: 그쪽 DTO 는 `eligibilityStatus` 가
   * 필수라 등번호만 바꾸려 해도 자격을 함께 보내야 하고, 그러면 팀장이 어드민 판정을
   * 덮어쓸 여지가 생긴다(그 경로에 `ELIGIBILITY_ADMIN_REVIEWED` 가드가 따로 있는 이유다).
   * 축이 다른 두 값을 한 요청에 묶지 않는다.
   *
   * 이 경로가 없던 동안 등번호를 잘못 넣으면 **선수를 지우고 다시 넣는 수밖에** 없었다
   * (2026-09-04 alpha 실측). 그 우회는 명단 잠금 전에만 되고, 되살린 행의 자격이
   * `needs_review` 로 리셋되는 부작용까지 있다.
   *
   * `null` 은 번호를 **지운다**(번호 없는 선수로).
   */
  async updatePlayerJersey(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    playerId: string,
    jerseyNumber: number | null,
  ) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    await this.assertTeamManager(registration.teamId, user.id);

    // 등번호도 명단이다 — 마감·잠금 가드를 그대로 받는다. 여기만 열어 두면 잠긴 명단의
    // 번호가 바뀌어 이미 인쇄된 명단과 어긋난다.
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { rosterDeadlineAt: true, status: true, kind: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    this.assertRosterMutable(registration, {
      rosterDeadlineAt: tournament.rosterDeadlineAt,
      status: tournament.status,
      kind: tournament.kind,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockAndLoadMutableRegistration(tx, tournamentId, registrationId);
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, registrationId, removedAt: null },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      // **자기 자신은 중복이 아니다** — 같은 번호로 다시 저장하는 것은 통과해야 한다.
      if (jerseyNumber !== null) {
        await assertJerseyAvailable(tx, registrationId, jerseyNumber, playerId);
      }
      await writeJerseyNumber(tx, playerId, jerseyNumber);
      // 등번호도 참가자 스냅샷의 일부라 시작 전 대진 경기 명단에 다시 찍는다(멤버십은
      // 안 바뀌었어도 번호만 바뀌면 새 참가자 행을 만들어야 한다 — 후속 이벤트).
      await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, [registration.teamId]));
      return player;
    });

    return this.serializePlayer(updated, jerseyNumber);
  }

  // ─── 팀 명단 선수 정보 수정 ─────────────────────────────────────────────────

  async updatePlayerRosterSettings(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    playerId: string,
    dto: UpdatePlayerRosterSettingsDto,
  ) {
    if (dto.jerseyNumber === undefined && dto.goalkeeper === undefined) {
      throw new BadRequestException({ code: 'ROSTER_SETTINGS_EMPTY', message: '변경할 번호 또는 GK를 선택해 주세요.' });
    }
    const registration = await this.loadRegistration(tournamentId, registrationId);
    await this.assertTeamManager(registration.teamId, user.id);
    // 경기 유무와 관계없이 참가 명단의 잠금·마감·상태를 같은 트랜잭션 안에서 재확인한다.
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockAndLoadMutableRegistration(tx, tournamentId, registrationId);
      const player = await tx.v1TournamentPlayer.findFirst({ where: { id: playerId, registrationId, removedAt: null } });
      if (!player) throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      if (dto.jerseyNumber !== undefined) {
        if (dto.jerseyNumber !== null) await assertJerseyAvailable(tx, registrationId, dto.jerseyNumber, playerId);
        await writeJerseyNumber(tx, playerId, dto.jerseyNumber);
      }
      const next = dto.goalkeeper === undefined ? player : await tx.v1TournamentPlayer.update({
        where: { id: playerId }, data: { goalkeeper: dto.goalkeeper },
      });
      if (dto.goalkeeper !== undefined && dto.goalkeeper !== player.goalkeeper) {
        await new OperationAuditWriterService().create(tx, {
          actor: { type: 'TEAM_MANAGER', id: user.id }, action: 'COMPETITION_ROSTER_GOALKEEPER_CHANGED',
          targetType: 'TOURNAMENT_PLAYER', targetId: playerId, requestId: randomUUID(), occurredAt: new Date(),
          tournamentId, before: { goalkeeper: player.goalkeeper }, after: { goalkeeper: dto.goalkeeper, scope: 'COMPETITION' },
        });
      }
      await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, [registration.teamId]));
      return next;
    });
    const jerseys = await readJerseyNumbers(this.prisma, registrationId);
    return { ...this.serializePlayer(updated, jerseys.get(playerId) ?? null), goalkeeper: updated.goalkeeper ?? false };
  }

  async updatePlayer(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    playerId: string,
    dto: UpdateTeamPlayerEligibilityDto,
  ) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    await this.assertTeamManager(registration.teamId, user.id);

    // 수정도 리그의 마감·상태 가드를 그대로 받는다.
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { rosterDeadlineAt: true, status: true, kind: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    this.assertRosterMutable(registration, {
      rosterDeadlineAt: tournament.rosterDeadlineAt,
      status: tournament.status,
      kind: tournament.kind,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockAndLoadMutableRegistration(tx, tournamentId, registrationId);
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, registrationId, removedAt: null },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      // 어드민이 이미 확정했으면 팀이 되돌릴 수 없다. 여기까지 오면 심사 결론이 조용히
      // 뒤집히고 심사 메모까지 지워지는데, 감사 로그에는 그 사실이 남지 않는다.
      if (await this.hasAdminEligibilityRuling(tx, playerId)) {
        throw new ConflictException({
          code: 'ELIGIBILITY_ADMIN_REVIEWED',
          message: '운영진이 확정한 선출 여부예요. 변경이 필요하면 운영진에게 문의해 주세요.',
        });
      }
      return tx.v1TournamentPlayer.update({
        where: { id: playerId },
        // 메모는 어드민만 쓴다 — 팀이 라디오를 바꿨다고 지울 이유가 없다.
        data: { eligibilityStatus: dto.eligibilityStatus },
      });
    });

    const jerseyByPlayerId = await readJerseyNumbers(this.prisma, registrationId);
    return this.serializePlayer(updated, jerseyByPlayerId.get(updated.id) ?? null);
  }

  // ─── 어드민: 명단 조회/CSV 다운로드 ───────────────────────────────────────────

  async updatePlayerSettingsForAdmin(
    user: V1AuthUser,
    registrationId: string,
    playerId: string,
    dto: { jerseyNumber: number | null; goalkeeper?: boolean },
  ) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const scope = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId }, select: { tournamentId: true },
    });
    if (!scope) throw new NotFoundException({ code: 'REGISTRATION_NOT_FOUND', message: '신청 내역을 찾을 수 없어요.' });
    return this.prisma.$transaction(async (tx) => {
      const { registration } = await this.lockAndLoadMutableRegistration(
        tx, scope.tournamentId, registrationId, { allowLockedAndExpired: true },
      );
      const player = await tx.v1TournamentPlayer.findFirst({ where: { id: playerId, registrationId, removedAt: null } });
      if (!player) throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      const beforeJerseys = await readJerseyNumbers(tx, registrationId);
      if (dto.jerseyNumber !== null) await assertJerseyAvailable(tx, registrationId, dto.jerseyNumber, playerId);
      const updated = await tx.v1TournamentPlayer.update({
        where: { id: playerId }, data: { jerseyNumber: dto.jerseyNumber, ...(dto.goalkeeper !== undefined ? { goalkeeper: dto.goalkeeper } : {}) },
      });
      await this.adminContext.logAdminAction(admin, {
        action: 'player.settings', targetType: 'tournament_player', targetId: playerId,
        beforeJson: { registrationId, jerseyNumber: beforeJerseys.get(playerId) ?? null, goalkeeper: player.goalkeeper },
        afterJson: { registrationId, jerseyNumber: dto.jerseyNumber, goalkeeper: updated.goalkeeper },
      }, tx);
      await enqueueRosterResync(tx, competitionTeamTargets(scope.tournamentId, [registration.teamId]));
      return this.serializePlayer(updated, dto.jerseyNumber);
    });
  }

  async listPlayersForAdmin(user: V1AuthUser, registrationId: string) {
    await this.adminContext.getTournamentAdmin(user.id, { registrationId });

    const registration = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      select: {
        id: true,
        teamId: true,
        rosterLockedAt: true,
        team: { select: { name: true, ownerUserId: true } },
        tournament: { select: { minPlayers: true } },
      },
    });
    if (!registration) {
      throw new NotFoundException({ code: 'REGISTRATION_NOT_FOUND', message: '신청 내역을 찾을 수 없어요.' });
    }

    const players = await this.prisma.v1TournamentPlayer.findMany({
      where: { registrationId, removedAt: null },
      include: {
        user: {
          select: {
            phone: true,
            deletedAt: true,
            profile: { select: { nickname: true, deletedAt: true } },
          },
        },
        eligibilityVerifiedBy: { select: { profile: { select: { nickname: true, displayName: true } } } },
      },
      orderBy: { addedAt: 'asc' },
    });

    const jerseyByPlayerId = await readJerseyNumbers(this.prisma, registrationId);
    const adminRuled = await this.adminRuledPlayerIds(this.prisma, players);
    const previousRulings = await this.findPreviousRulings(
      players.filter((p) => !adminRuled.has(p.id)),
    );

    const serializedPlayers = players
      .map(({ user: playerUser, eligibilityVerifiedBy, ...player }) => ({
        ...this.serializePlayer(player, jerseyByPlayerId.get(player.id) ?? null),
        nickname: playerUser.deletedAt || playerUser.profile?.deletedAt
          ? null
          : (playerUser.profile?.nickname ?? null),
        phone: playerUser.phone?.trim() || null,
        isTeamCaptain: player.userId === registration.team.ownerUserId,
        eligibilityAdminReviewed: adminRuled.has(player.id),
        // 확인자 표시 이름. 판정자 계정이 지워졌으면(SetNull) null 이다.
        eligibilityVerifiedByName: eligibilityVerifiedBy
          ? (eligibilityVerifiedBy.profile?.nickname ?? eligibilityVerifiedBy.profile?.displayName ?? null)
          : null,
        previousEligibilityRuling: previousRulings.get(player.userId) ?? null,
      }))
      .sort((left, right) => Number(right.isTeamCaptain) - Number(left.isTeamCaptain));

    return {
      registrationId: registration.id,
      teamId: registration.teamId,
      teamName: registration.team.name,
      rosterLockedAt: registration.rosterLockedAt?.toISOString() ?? null,
      players: serializedPlayers,
      belowMinimum: players.length < registration.tournament.minPlayers,
    };
  }

  /**
   * 같은 **사용자 계정**이 다른 대회·리그 명단에서 받은 가장 최근 운영진 판정(MD-QA #192 ②).
   *
   * 사람을 잇는 열쇠는 `userId` 하나다 — 명단 행은 항상 계정에 묶여 있고(non-null FK), 이름·생년월일로
   * 같은 사람을 추정하지 않는다. 판정 근거 컬럼(verifiedAt)이 있는 판정만 본다: 그 전 판정은 감사 로그에만
   * 있고 확인 방법이 없어서 "무엇으로 확인했는지" 를 이어 줄 수 없다. 자동으로 적용하지 않는다 —
   * 운영자가 "이전 판정 유지" 를 눌러야 이 대회 판정이 된다.
   */
  private async findPreviousRulings(players: readonly Pick<V1TournamentPlayer, 'id' | 'userId' | 'registrationId'>[]) {
    const result = new Map<string, {
      sourcePlayerId: string;
      eligibilityStatus: string;
      verificationMethod: string | null;
      verifiedAt: string;
      competitionId: string;
      competitionTitle: string;
    }>();
    if (players.length === 0) return result;
    const rows = (await this.prisma.v1TournamentPlayer.findMany({
      where: {
        userId: { in: [...new Set(players.map((p) => p.userId))] },
        registrationId: { notIn: [...new Set(players.map((p) => p.registrationId))] },
        eligibilityVerifiedAt: { not: null },
        eligibilityStatus: { in: ['non_pro', 'pro'] },
      },
      select: {
        id: true,
        userId: true,
        eligibilityStatus: true,
        eligibilityVerificationMethod: true,
        eligibilityVerifiedAt: true,
        registration: { select: { tournament: { select: { id: true, title: true } } } },
      },
      orderBy: [{ eligibilityVerifiedAt: 'desc' }, { id: 'desc' }],
    })) ?? [];
    for (const row of rows) {
      if (result.has(row.userId) || !row.eligibilityVerifiedAt) continue;
      result.set(row.userId, {
        sourcePlayerId: row.id,
        eligibilityStatus: row.eligibilityStatus,
        verificationMethod: row.eligibilityVerificationMethod ?? null,
        verifiedAt: row.eligibilityVerifiedAt.toISOString(),
        competitionId: row.registration.tournament.id,
        competitionTitle: row.registration.tournament.title,
      });
    }
    return result;
  }

  /**
   * PII 포함 — 어드민 게이트 필수.
   * 서비스는 {filename, csv} 반환. 컨트롤러는 plain 응답으로 전달(전역 인터셉터 래핑).
   */
  async exportCsv(user: V1AuthUser, registrationId: string) {
    // 어드민 게이트(getActiveAdmin: support도 조회 허용)
    const admin = await this.adminContext.getTournamentAdmin(user.id, { registrationId });

    const registration = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      include: { team: { select: { name: true } } },
    });
    if (!registration) {
      throw new NotFoundException({ code: 'REGISTRATION_NOT_FOUND', message: '신청 내역을 찾을 수 없어요.' });
    }

    const players = await this.prisma.v1TournamentPlayer.findMany({
      where: { registrationId, removedAt: null },
      include: { user: { select: { profile: { select: { nickname: true } }, phone: true, deletedAt: true } } },
      orderBy: { addedAt: 'asc' },
    });

    // CSV 생성 — PII 포함
    const rows = players.map((p) => this.playerCsvColumns(p).join(','));
    const csv = [PLAYER_CSV_HEADER, ...rows].join('\n');

    const teamName = registration.team.name;
    const filename = `players_${teamName.replace(/\s+/g, '_')}_${registrationId.slice(0, 8)}.csv`;

    await this.logRosterExport(admin, 'tournament_registration', registrationId, players.length);
    return { filename, csv };
  }

  /**
   * 대회(또는 리그) 전체 명단 CSV — 운영자가 엑셀로 열어 보는 파일이라 **팀별 블록**으로 나눈다.
   * PII 포함 — 어드민 게이트 필수.
   *
   * ```
   * 가을 풋살컵 전체 명단
   * 내려받은 시각,2026-09-30 23:40
   * 신청 팀,2팀 · 선수 12명
   *
   * [1] 번개팀 · 참가 확정 · 11명
   * 순번,등번호,이름,생년월일,성별,선출 여부,닉네임,비고,전화번호
   * 1,7,홍길동,1995-03-15,남성,아마추어,번개맨,팀장,010-1234-5678
   *
   * [2] 천둥팀 · 입금 대기 · 명단 미등록
   * ```
   *
   * 임시저장(draft)·취소(cancelled) 신청은 뺀다 — 대회에 나오지 않는 팀이 섞이면 "전체 명단"으로
   * 쓸 수 없다. 그 외 상태는 확정 전이어도 명단 검토 대상이라 넣고 블록 제목에 상태를 적는다.
   * 명단이 빈 팀도 블록을 남긴다 — 운영자가 "누가 아직 안 냈는지"를 이 파일에서 본다.
   */
  async exportTournamentCsv(user: V1AuthUser, tournamentId: string) {
    const admin = await this.adminContext.getTournamentAdmin(user.id, { tournamentId });

    // 신청 탭은 대회·리그가 함께 쓴다(리그는 tournamentId = leagueId).
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId },
      select: { title: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    // ponytail: 상한 없이 한 번에 읽는다 — 대회 수십 팀 × 팀당 수십 명(수천 행, 수백 KB)이 현실 규모다.
    // 신청 탭 상한(1,000건)까지 차도 수만 행·수 MB 라 한 응답으로 충분하다. 그 이상이 오면 cursor 배치로.
    const registrations = await this.prisma.v1TournamentRegistration.findMany({
      where: { tournamentId, status: { notIn: ['draft', 'cancelled'] } },
      select: {
        status: true,
        team: { select: { name: true, ownerUserId: true } },
        players: {
          where: { removedAt: null },
          include: { user: { select: { profile: { select: { nickname: true } }, phone: true, deletedAt: true } } },
          // 등번호 순(없으면 뒤) → 같은 번호·번호 없음은 팀이 넣은 순서.
          orderBy: [{ jerseyNumber: { sort: 'asc', nulls: 'last' } }, { addedAt: 'asc' }],
        },
      },
      // 신청 순. 같은 시각 신청은 id 로 고정해 내려받을 때마다 순서가 바뀌지 않게.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const stamp = KST_MINUTE.format(new Date());
    const playerCount = registrations.reduce((sum, reg) => sum + reg.players.length, 0);
    const lines = [
      this.escapeCsvField(`${tournament.title} 전체 명단`),
      `내려받은 시각,${stamp}`,
      `신청 팀,${registrations.length}팀 · 선수 ${playerCount}명`,
    ];
    registrations.forEach((reg, index) => {
      const status = REGISTRATION_STATUS_LABEL[reg.status] ?? reg.status;
      const size = reg.players.length > 0 ? `${reg.players.length}명` : '명단 미등록';
      // 팀명은 사용자 입력이다 — 제목 칸 전체를 이스케이프해 쉼표·따옴표가 칸을 가르지 않게.
      lines.push('', this.escapeCsvField(`[${index + 1}] ${reg.team.name} · ${status} · ${size}`));
      if (reg.players.length === 0) return;
      lines.push(FULL_ROSTER_CSV_HEADER);
      reg.players.forEach((p, order) => {
        lines.push(
          [
            String(order + 1),
            String(p.jerseyNumber ?? ''),
            this.escapeCsvField(p.realName),
            this.escapeCsvField(p.birthDateSnapshot ?? ''),
            GENDER_LABEL[p.genderSnapshot ?? ''] ?? this.escapeCsvField(p.genderSnapshot ?? ''),
            ELIGIBILITY_LABEL[p.eligibilityStatus] ?? p.eligibilityStatus,
            this.escapeCsvField(p.user.profile?.nickname ?? ''),
            p.userId === reg.team.ownerUserId ? '팀장' : '',
            this.escapeCsvField(rosterCsvPhone(p.user)),
            p.eligibilityVerificationMethod
              ? (ELIGIBILITY_METHOD_LABEL[p.eligibilityVerificationMethod] ?? p.eligibilityVerificationMethod)
              : '',
            p.eligibilityVerifiedAt ? KST_DATE.format(p.eligibilityVerifiedAt) : '',
          ].join(','),
        );
      });
    });

    // 파일 이름에 못 쓰는 문자는 빼고 공백은 밑줄로. 날짜는 내려받은 날(KST).
    const safeTitle = tournament.title.replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_');
    const filename = `${safeTitle}_전체명단_${stamp.slice(0, 10).replace(/-/g, '')}.csv`;

    await this.logRosterExport(admin, 'tournament', tournamentId, playerCount);
    return { filename, csv: lines.join('\n') };
  }

  /**
   * 명단 CSV(실명·생년월일·성별) 내려받기를 감사 로그에 남긴다 — 누가 언제 어느 명단을 받았는지.
   * 팀별·전체 **둘 다** 남긴다: 전체만 남기면 팀별을 팀 수만큼 눌러 같은 걸 기록 없이 받을 수 있다.
   * 개인정보 자체는 적지 않고 행 수만 적는다. 기록이 실패하면 내려받기도 실패한다(PII 는 기록 우선).
   */
  private logRosterExport(
    admin: V1TournamentManager,
    targetType: 'tournament' | 'tournament_registration',
    targetId: string,
    rowCount: number,
  ) {
    return this.adminContext.logAdminAction(admin, {
      action: 'player.export',
      targetType,
      targetId,
      afterJson: { rowCount },
    });
  }

  private playerCsvColumns(p: {
    realName: string;
    birthDateSnapshot: string | null;
    genderSnapshot: string | null;
    eligibilityStatus: string;
    eligibilityVerificationMethod?: string | null;
    eligibilityVerifiedAt?: Date | null;
    jerseyNumber: number | null;
    user: { profile: { nickname: string } | null; phone: string | null; deletedAt: Date | null };
  }): string[] {
    return [
      this.escapeCsvField(p.realName),
      this.escapeCsvField(p.birthDateSnapshot ?? ''),
      GENDER_LABEL[p.genderSnapshot ?? ''] ?? this.escapeCsvField(p.genderSnapshot ?? ''),
      ELIGIBILITY_LABEL[p.eligibilityStatus] ?? this.escapeCsvField(p.eligibilityStatus),
      this.escapeCsvField(p.user.profile?.nickname ?? ''),
      // 정본 §3 "명단은 등번호와 이름" — 기존 열 위치는 그대로 둔다.
      String(p.jerseyNumber ?? ''),
      this.escapeCsvField(rosterCsvPhone(p.user)),
      this.escapeCsvField(ELIGIBILITY_METHOD_LABEL[p.eligibilityVerificationMethod ?? ''] ?? p.eligibilityVerificationMethod ?? ''),
      p.eligibilityVerifiedAt ? KST_DATE.format(p.eligibilityVerifiedAt) : '',
    ];
  }

  // ─── 어드민: 선출여부 확정 ────────────────────────────────────────────────────

  /**
   * 어드민이 팀 대신 명단에 선수를 넣는다.
   *
   * 2026-08-03 이전에는 어드민 콘솔에 조회·내보내기·자격변경만 있고 **추가·제거가 아예
   * 없었다.** 운영자가 화면에서 아무리 눌러도 서버로 요청이 가지 않아, 로그에는 실패조차
   * 남지 않았다(실측: 24시간 동안 해당 등록 건 POST 0건, 4xx 0건). 팀장이 자리를 비웠거나
   * 마감이 지난 뒤 운영 판단으로 조정해야 하는 상황을 손댈 방법이 없었다.
   */
  async addPlayerForAdmin(user: V1AuthUser, registrationId: string, dto: AddPlayerDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });

    const registration = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      select: { tournamentId: true },
    });
    if (!registration) {
      throw new NotFoundException({
        code: 'REGISTRATION_NOT_FOUND',
        message: '신청 내역을 찾을 수 없어요.',
      });
    }

    const player = await this.insertPlayerIntoRoster(registration.tournamentId, registrationId, dto, {
      allowLockedAndExpired: true,
      // 운영자가 팀 대신 명단을 고친 기록은 반드시 남아야 한다. 정원·자격 분쟁이 생겼을 때
      // "누가 언제 넣었나"를 되짚을 수 있는 유일한 근거이고, 잠금·마감을 넘길 수 있는
      // 경로라서 더욱 그렇다. 명단 변경과 같은 트랜잭션에 기록해 둘이 어긋나지 않게 한다.
      auditAs: { admin, action: 'player.add' },
    });
    return this.serializePlayer(player, dto.jerseyNumber ?? null);
  }

  /**
   * 어드민 명단 추가 화면에서 고를 수 있는 팀원 목록.
   *
   * 이게 없던 동안 어드민은 **사용자 UUID 를 직접 입력**해야 했는데, 운영자가 그 값을 얻을
   * 경로가 화면에 없었다(2026-08-04 alpha UI 검수에서 확인). 기능은 동작했지만 실제로는
   * 쓸 수 없는 상태였다.
   *
   * 추가 자격을 여기서 미리 계산해 내려준다 — 왜 못 고르는지가 화면에 보여야, 운영자가
   * 눌러 보고 나서야 400 을 받는 일이 없다. 판정 기준은 addPlayer 의 검사와 같다.
   */
  async listEligiblePlayersForAdmin(user: V1AuthUser, registrationId: string) {
    // 이 목록은 오직 "선수 추가" 폼을 채우기 위해 존재한다. 그런데 명단에 없는 팀원의 실명까지
    // 담고 있으므로, 추가 권한이 없는 support 어드민이 읽을 이유가 없다 — 조회 게이트를 쓰기
    // 게이트와 같은 높이로 맞춘다(addPlayerForAdmin 과 동일한 getMutationAdmin).
    await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });

    const registration = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      select: {
        teamId: true,
        status: true,
        tournamentId: true,
        tournament: {
          select: { genderCategory: true, maxPlayers: true, deletedAt: true, status: true, kind: true },
        },
      },
    });
    // 삭제된 대회는 add 가 404 를 내므로 후보도 내려주지 않는다 — 안 막으면 지난 대회의
    // registration ID 만 알면 그 팀 명단 밖 사람의 실명까지 읽을 수 있는 경로가 남는다.
    if (!registration || registration.tournament.deletedAt) {
      throw new NotFoundException({
        code: 'REGISTRATION_NOT_FOUND',
        message: '신청 내역을 찾을 수 없어요.',
      });
    }

    const [memberships, activePlayers, playersOnOtherTeams] = await Promise.all([
      this.prisma.v1TeamMembership.findMany({
        where: {
          teamId: registration.teamId,
          status: 'active',
          team: { status: 'active', deletedAt: null },
        },
        select: {
          role: true,
          user: {
            select: {
              id: true,
              phone: true,
              phoneVerifiedAt: true,
              profile: { select: { nickname: true, realName: true, birthDate: true, gender: true } },
            },
          },
        },
      }),
      this.prisma.v1TournamentPlayer.findMany({
        where: { registrationId, removedAt: null },
        select: { userId: true },
      }),
      // 감사 finding #50: 같은 대회 다른 팀 명단에 이미 있는 팀원은 "선택 가능"으로 보이면 안 된다.
      this.prisma.v1TournamentPlayer.findMany({
        where: {
          removedAt: null,
          registrationId: { not: registrationId },
          registration: { tournamentId: registration.tournamentId },
        },
        select: { userId: true },
      }),
    ]);

    const onRoster = new Set(activePlayers.map((player) => player.userId));
    const onOtherTeam = new Set(playersOnOtherTeams.map((player) => player.userId));
    const phoneEnforced = isPhoneVerificationEnforced();

    // 명단 전체를 막는 사유. 개인 자격과 무관하게 추가 자체가 거부되므로 여기서 먼저 판정한다 —
    // 빼놓으면 모든 팀원이 "선택 가능" 으로 보이고 눌러야 409 를 받는다. 특히 정원이 찬 경우가
    // 그랬는데, 유령 명단 한 자리 때문에 팀이 선수를 못 넣던 2026-08-03 사고가 바로 이 모양이었다.
    // (잠금·마감은 어드민이 넘길 수 있으므로 여기서 막지 않는다 — assertRosterMutable 주석 참조.)
    const tournamentClosed = !isRosterMutableTournament(registration.tournament);
    const registrationCancelled =
      registration.status === 'cancel_requested' || registration.status === 'cancelled';
    const maxPlayers = registration.tournament.maxPlayers;

    return {
      members: memberships
        .map(({ role, user: member }) => {
          const realName = member.profile?.realName?.trim() || null;

          // addPlayer 와 **같은 함수**로 판정한다 — 조건이 갈라지면 고를 수는 있는데 서버가
          // 거절하는 폼이 되고, 그게 이 기능이 없애려던 상태다.
          const block = evaluateRosterCandidate({
            alreadyOnRoster: onRoster.has(member.id),
            alreadyOnOtherTeamInTournament: onOtherTeam.has(member.id),
            tournamentMutable: !tournamentClosed,
            registrationMutable: !registrationCancelled,
            rosterCount: activePlayers.length,
            maxPlayers,
            member: {
              realName,
              birthDate: member.profile?.birthDate?.trim() ?? null,
              phone: member.phone?.trim() ?? null,
              gender: normalizeGender(member.profile?.gender),
              phoneVerifiedAt: member.phoneVerifiedAt,
            },
            genderCategory: registration.tournament.genderCategory,
            phoneEnforced,
          });
          const ineligibleReason = block?.listReason ?? null;

          // 생년월일·성별은 판정에만 쓰고 응답에는 싣지 않는다 — 화면이 안 쓰는 PII 를
          // 명단 밖 팀원까지 포함해 내보낼 이유가 없다.
          return {
            userId: member.id,
            nickname: member.profile?.nickname ?? null,
            realName,
            role,
            alreadyOnRoster: onRoster.has(member.id),
            eligible: ineligibleReason === null,
            ineligibleReason,
          };
        })
        .sort((left, right) => {
          if (left.eligible !== right.eligible) return left.eligible ? -1 : 1;
          return (left.realName ?? left.nickname ?? '').localeCompare(right.realName ?? right.nickname ?? '');
        }),
    };
  }

  /** 어드민이 명단에서 선수를 뺀다. 팀 경로와 달리 잠금·마감을 넘길 수 있다. */
  async removePlayerForAdmin(user: V1AuthUser, playerId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { playerId });

    const removed = await this.prisma.$transaction(async (tx) => {
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, removedAt: null },
        select: {
          id: true,
          registrationId: true,
          userId: true,
          realName: true,
          registration: { select: { tournamentId: true, teamId: true } },
        },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      // 취소된 신청인지만 확인하고(잠금·마감은 통과) 정합성을 지킨다.
      const { tournament } = await this.lockAndLoadMutableRegistration(
        tx,
        player.registration.tournamentId,
        player.registrationId,
        { allowLockedAndExpired: true },
      );
      // lock **이후에** 활성 상태를 다시 본다. 위 findFirst 는 lock 전에 읽으므로, 두 요청이
      // 나란히 들어오면 둘 다 활성으로 읽고 둘 다 제거에 성공해 감사 로그가 두 번 남는다
      // (소비자 remove 는 lock 뒤에 조회해서 이 문제가 없다).
      const stillActive = await tx.v1TournamentPlayer.updateMany({
        where: { id: playerId, removedAt: null },
        data: { removedAt: new Date() },
      });
      if (stillActive.count === 0) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      const updated = await tx.v1TournamentPlayer.findUniqueOrThrow({ where: { id: playerId } });

      // 추가와 같은 이유로 제거도 기록한다 — 명단 변경과 같은 트랜잭션에 넣어야 "명단은
      // 바뀌었는데 로그가 없는" 상태가 생기지 않는다.
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'player.remove',
          targetType: 'tournament_player',
          targetId: playerId,
          beforeJson: {
            registrationId: player.registrationId,
            userId: player.userId,
            realName: player.realName,
          },
          afterJson: { removedAt: updated.removedAt },
        },
        tx,
      );

      // 제거로 성별 비율이 바뀌어 쿼터를 벗어날 수도 있다(예: 여성 최소 인원 미달) —
      // reconcileGenderQuotaAfterRosterChange 주석 참조.
      await this.reconcileGenderQuotaAfterRosterChange(tx, player.registrationId, tournament);
      await enqueueRosterResync(
        tx,
        competitionTeamTargets(player.registration.tournamentId, [player.registration.teamId]),
      );

      return updated;
    });

    return this.serializePlayer(removed);
  }

  /**
   * 운영진 판정 — 판정 + 확인 방법 + 메모를 한 번에 저장한다(MD-QA #192 ①).
   *
   * - 확인일·확인자는 서버가 채운다(요청으로 받지 않는다).
   * - 메모는 **보낸 경우에만** 바꾼다. 예전엔 `dto.note ?? null` 이라, 화면이 판정만 보내면 앞서 남긴
   *   근거 메모가 매번 지워졌다. 빈 문자열은 "메모 지우기" 다.
   * - `needs_review` 로 되돌리면 확인일·확인자를 비운다 — "확인 전" 이 근거를 들고 있으면 목록의 근거
   *   줄이 거짓말을 한다. 감사 로그는 남으므로 팀장 수정 잠금(ELIGIBILITY_ADMIN_REVIEWED)은 유지된다.
   */
  async updateEligibility(user: V1AuthUser, playerId: string, dto: UpdatePlayerEligibilityDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { playerId });
    const resetsToReview = dto.eligibilityStatus === 'needs_review';
    if (!resetsToReview && !dto.verificationMethod) {
      throw new BadRequestException({
        code: 'ELIGIBILITY_METHOD_REQUIRED',
        message: '무엇으로 확인했는지 골라 주세요.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, removedAt: null },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      const note = dto.note === undefined ? undefined : (dto.note.trim() || null);
      const p = await tx.v1TournamentPlayer.update({
        where: { id: playerId },
        data: {
          eligibilityStatus: dto.eligibilityStatus,
          ...(note !== undefined ? { eligibilityNote: note } : {}),
          ...(resetsToReview
            ? {
                eligibilityVerificationMethod: null,
                eligibilityVerifiedAt: null,
                eligibilityVerifiedByUserId: null,
              }
            : {
                eligibilityVerificationMethod: dto.verificationMethod,
                eligibilityVerifiedAt: new Date(),
                eligibilityVerifiedByUserId: admin.userId,
              }),
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'player.eligibility',
          targetType: 'tournament_player',
          targetId: playerId,
          beforeJson: eligibilityAuditSnapshot(player),
          afterJson: eligibilityAuditSnapshot(p),
        },
        tx,
      );
      return p;
    });

    const jerseyByPlayerId = await readJerseyNumbers(this.prisma, updated.registrationId);
    return this.serializePlayer(updated, jerseyByPlayerId.get(updated.id) ?? null);
  }

  /**
   * 이전 대회·리그 판정 유지(MD-QA #192 ②) — 운영자가 한 번 눌러 확정한다. 자동으로 적용하지 않는다.
   *
   * 원본은 **같은 사용자 계정**의 다른 명단 행이어야 하고, 확인 근거가 있는 운영진 판정이어야 한다.
   * 판정·확인 방법을 그대로 옮기고 메모에 출처를 적는다. 확인일·확인자는 지금 누른 사람이다 —
   * "이 대회에서 누가 이 판정을 받아들였는가" 가 기록돼야 하기 때문이다.
   */
  async carryOverEligibility(user: V1AuthUser, playerId: string, dto: CarryOverPlayerEligibilityDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { playerId });

    const updated = await this.prisma.$transaction(async (tx) => {
      const player = await tx.v1TournamentPlayer.findFirst({ where: { id: playerId, removedAt: null } });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      const source = await tx.v1TournamentPlayer.findUnique({
        where: { id: dto.sourcePlayerId },
        select: {
          id: true,
          userId: true,
          registrationId: true,
          eligibilityStatus: true,
          eligibilityVerificationMethod: true,
          eligibilityVerifiedAt: true,
          registration: { select: { tournament: { select: { title: true } } } },
        },
      });
      if (
        !source ||
        source.id === player.id ||
        source.userId !== player.userId ||
        source.registrationId === player.registrationId ||
        source.eligibilityVerifiedAt === null ||
        source.eligibilityStatus === 'needs_review'
      ) {
        throw new BadRequestException({
          code: 'ELIGIBILITY_PREVIOUS_RULING_NOT_FOUND',
          message: '이어 쓸 이전 판정을 찾을 수 없어요. 직접 판정해 주세요.',
        });
      }
      const p = await tx.v1TournamentPlayer.update({
        where: { id: playerId },
        data: {
          eligibilityStatus: source.eligibilityStatus,
          eligibilityVerificationMethod: source.eligibilityVerificationMethod,
          eligibilityNote: `이전 대회(${source.registration.tournament.title}) 판정 유지`.slice(0, 500),
          eligibilityVerifiedAt: new Date(),
          eligibilityVerifiedByUserId: admin.userId,
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'player.eligibility',
          targetType: 'tournament_player',
          targetId: playerId,
          beforeJson: eligibilityAuditSnapshot(player),
          afterJson: { ...eligibilityAuditSnapshot(p), carriedOverFromPlayerId: source.id },
        },
        tx,
      );
      return p;
    });

    const jerseyByPlayerId = await readJerseyNumbers(this.prisma, updated.registrationId);
    return this.serializePlayer(updated, jerseyByPlayerId.get(updated.id) ?? null);
  }

  /**
   * 선수 본인 선출 여부 신고(MD-QA #192 ③). **명단 행의 계정 주인만** 부를 수 있다 — 팀장·매니저도
   * 남의 신고를 대신 하지 못한다. 판정(eligibilityStatus)은 바꾸지 않고 참고 기록만 남는다.
   * 운영진이 이미 판정했으면 바꾸지 못한다(판정이 최종이다).
   */
  async selfDeclareEligibility(
    user: V1AuthUser,
    tournamentId: string,
    registrationId: string,
    playerId: string,
    dto: SelfDeclarePlayerEligibilityDto,
  ) {
    const registration = await this.loadRegistration(tournamentId, registrationId);
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { status: true, kind: true },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    return this.prisma.$transaction(async (tx) => {
      const player = await tx.v1TournamentPlayer.findFirst({
        where: { id: playerId, registrationId, removedAt: null },
      });
      if (!player) {
        throw new NotFoundException({ code: 'PLAYER_NOT_FOUND', message: '선수를 찾을 수 없어요.' });
      }
      if (player.userId !== user.id) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: '본인만 선출 여부를 신고할 수 있어요.',
        });
      }
      await this.requireTeamMemberRole(registration.teamId, user.id);
      if (
        registration.status === 'cancel_requested' ||
        registration.status === 'cancelled' ||
        !isRosterMutableTournament(tournament)
      ) {
        throw new ConflictException({
          code: 'SELF_DECLARATION_CLOSED',
          message: '지금은 선출 여부를 신고할 수 없어요.',
        });
      }
      if (await this.hasAdminEligibilityRuling(tx, playerId)) {
        throw new ConflictException({
          code: 'ELIGIBILITY_ADMIN_REVIEWED',
          message: '운영진이 확정한 선출 여부예요. 변경이 필요하면 운영진에게 문의해 주세요.',
        });
      }
      const saved = await tx.v1TournamentPlayer.update({
        where: { id: playerId },
        data: { selfDeclaredStatus: dto.selfDeclaredStatus, selfDeclaredAt: new Date() },
      });
      return {
        id: saved.id,
        selfDeclaredStatus: saved.selfDeclaredStatus ?? null,
        selfDeclaredAt: saved.selfDeclaredAt?.toISOString() ?? null,
      };
    });
  }

  // ─── 직렬화 ───────────────────────────────────────────────────────────────────

  /**
   * `jerseyNumber` 는 인자로 받는다 — 생성된 Prisma 클라이언트에 아직 그 컬럼이 없어
   * `row` 에서 읽을 수 없다(`tournament-player-jersey.ts` 주석 참조). 호출부가 raw 조회로
   * 얻은 값을 넘긴다. 안 넘기면 `null` 이다.
   */
  private serializePlayer(row: V1TournamentPlayer, jerseyNumber: number | null = null) {
    return {
      id: row.id,
      jerseyNumber,
      goalkeeper: row.goalkeeper ?? false,
      userId: row.userId,
      realName: row.realName,
      birthDateSnapshot: row.birthDateSnapshot ?? null,
      genderSnapshot: normalizeGender(row.genderSnapshot),
      eligibilityStatus: row.eligibilityStatus,
      eligibilityNote: row.eligibilityNote ?? null,
      eligibilityVerificationMethod: row.eligibilityVerificationMethod ?? null,
      eligibilityVerifiedAt: row.eligibilityVerifiedAt?.toISOString() ?? null,
      selfDeclaredStatus: row.selfDeclaredStatus ?? null,
      selfDeclaredAt: row.selfDeclaredAt?.toISOString() ?? null,
      addedAt: row.addedAt.toISOString(),
      removedAt: row.removedAt?.toISOString() ?? null,
    };
  }

  /**
   * 팀 명단 조회용 직렬화. 숨길 때는 값만 `null` 로 둔다(같은 화면이 여러 응답을 한 타입으로
   * 읽는다). `nickname` 은 공개 명단이 이미 쓰는 표시 이름이라 항상 싣는다.
   */
  private serializeRosterPlayer(
    row: V1TournamentPlayer,
    jerseyNumber: number | null,
    nickname: string | null,
    access: { personalInfo: boolean; reviewNote: boolean; isViewer: boolean; adminReviewed: boolean },
    displayName: string,
  ) {
    const player = this.serializePlayer(row, jerseyNumber);
    return {
      ...player,
      goalkeeper: row.goalkeeper ?? false,
      ...(access.personalInfo
        ? {}
        : { realName: null, birthDateSnapshot: null, genderSnapshot: null }),
      // 판정 근거(방법·확인일)는 심사 메모와 같은 선(팀장·매니저)까지만 싣는다.
      ...(access.reviewNote
        ? {}
        : { eligibilityNote: null, eligibilityVerificationMethod: null, eligibilityVerifiedAt: null }),
      // 본인 신고는 개인정보와 같은 선(팀장·매니저 + 본인 행)이다.
      ...(access.personalInfo ? {} : { selfDeclaredStatus: null, selfDeclaredAt: null }),
      // 판정 여부 자체는 상태 배지처럼 팀원 모두가 본다 — 잠금 표시와 본인 신고 가능 여부에 쓴다.
      eligibilityAdminReviewed: access.adminReviewed,
      isViewer: access.isViewer,
      nickname,
      displayName,
      personalInfoVisible: access.personalInfo,
    };
  }

  private async lockAndLoadMutableRegistration(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
    options: { allowLockedAndExpired?: boolean } = {},
  ) {
    await tx.$queryRaw`SELECT id FROM "v1_tournament_registrations" WHERE id = ${registrationId} FOR UPDATE`;
    const registration = await tx.v1TournamentRegistration.findFirst({
      where: { id: registrationId, tournamentId },
    });
    if (!registration) {
      throw new NotFoundException({
        code: 'REGISTRATION_NOT_FOUND',
        message: '신청 내역을 찾을 수 없어요.',
      });
    }
    // 트랜잭션 재검증(TOCTOU)도 같은 표면이어야 한다 — 여기만 좁으면 바깥은 열리고 안에서 404 가 난다.
    const tournament = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: {
        maxPlayers: true,
        minPlayers: true,
        rosterDeadlineAt: true,
        genderCategory: true,
        status: true,
        kind: true,
        // 잠긴 명단에 어드민이 추가·제거를 가한 뒤 성별 쿼터 재검증(reconcileGenderQuotaAfterRosterChange)에 쓴다.
        genderMinMale: true,
        genderMaxMale: true,
        genderMinFemale: true,
        genderMaxFemale: true,
      },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    this.assertRosterMutable(registration, tournament, options);
    return { registration, tournament };
  }

  /**
   * 잠긴 명단에 어드민이 변경을 가하면 잠금 시점의 성별 쿼터 보증이 깨질 수 있다 — 잠금은
   * '이 시점 기준으로 성별 인원 조건을 충족했다'는 확정 표시인데, 어드민 추가·제거 경로는
   * allowLockedAndExpired로 잠금·마감을 넘기면서도 쿼터를 재검증하지 않아, 위반 상태인데도
   * '확정(잠금)'으로 계속 표시됐다(감사 finding #53).
   *
   * admin-registrations.service.ts의 rosterLock() 판정(genderQuotaVerdict)과 같은 기준으로
   * 다시 계산하고, 위반이면 rosterLockedAt을 되돌려(자동 잠금 해제) 화면이 위반 상태를
   * '확정'이라고 잘못 말하지 않게 한다. 그 서비스는 이 배치의 ownedFiles 밖이라 판정 로직을
   * 그대로 중복한다 — genderMin/MaxMale/Female 컬럼 의미가 바뀌면 두 곳을 함께 고친다.
   */
  private async reconcileGenderQuotaAfterRosterChange(
    tx: Prisma.TransactionClient,
    registrationId: string,
    tournament: {
      genderCategory: V1TournamentGenderCategory | null;
      genderMinMale: number | null;
      genderMaxMale: number | null;
      genderMinFemale: number | null;
      genderMaxFemale: number | null;
    },
  ) {
    if (tournament.genderCategory !== 'mixed') return;

    const registration = await tx.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      select: { rosterLockedAt: true },
    });
    // 잠겨 있지 않으면 어드민이 지키려던 '확정 보증' 자체가 없으므로 재검증할 대상이 없다.
    if (!registration?.rosterLockedAt) return;

    const roster = await tx.v1TournamentPlayer.findMany({
      where: { registrationId, removedAt: null },
      select: { genderSnapshot: true },
    });
    const maleCount = roster.filter((p) => p.genderSnapshot === 'male').length;
    const femaleCount = roster.filter((p) => p.genderSnapshot === 'female').length;
    const maleOk =
      (tournament.genderMinMale === null || maleCount >= tournament.genderMinMale) &&
      (tournament.genderMaxMale === null || maleCount <= tournament.genderMaxMale);
    const femaleOk =
      (tournament.genderMinFemale === null || femaleCount >= tournament.genderMinFemale) &&
      (tournament.genderMaxFemale === null || femaleCount <= tournament.genderMaxFemale);
    if (!maleOk || !femaleOk) {
      await tx.v1TournamentRegistration.update({
        where: { id: registrationId },
        data: { rosterLockedAt: null },
      });
    }
  }

  private escapeCsvField(value: string): string {
    // ROSTER-002: CSV 수식 인젝션 차단 — =·+·-·@·탭·CR 로 시작하는 값에 작은따옴표 prefix 삽입(OWASP 목록)
    let sanitized = value;
    if (/^[=+\-@\t\r]/.test(sanitized)) {
      sanitized = `'${sanitized}`;
    }
    // RFC 4180: 콤마·쌍따옴표·줄바꿈(CR 포함) 포함 시 쌍따옴표로 감싸기 — CR 만 있어도 행이 갈라진다
    if (/[,"\r\n]/.test(sanitized)) {
      return `"${sanitized.replace(/"/g, '""')}"`;
    }
    return sanitized;
  }
}

export function normalizeGender(value: string | null | undefined): 'male' | 'female' | null {
  return value === 'male' || value === 'female' ? value : null;
}

/** 명단 후보의 프로필 사실. 멤버십이 없으면 null 을 넘긴다. */
export type RosterCandidateMember = {
  realName: string | null;
  birthDate: string | null;
  phone: string | null;
  gender: 'male' | 'female' | null;
  phoneVerifiedAt: Date | null;
};

export type RosterCandidateBlock = {
  /** 서버 에러 코드. add 경로가 그대로 던진다. */
  code: string;
  /** 소비자용 에러 메시지. */
  message: string;
  /** 후보 드롭다운에 붙는 짧은 사유. */
  listReason: string;
  /** 409 인지 400 인지. */
  conflict: boolean;
};

/**
 * 이 사람을 지금 이 명단에 넣을 수 있는가. **추가 경로와 후보 목록이 이 함수 하나만 본다.**
 *
 * 원래는 같은 조건이 두 곳에 따로 적혀 있었고, 그래서 정원·취소 신청·대회 상태·성별 구분이
 * 한쪽에만 있는 채로 나갔다 — 화면은 "선택 가능"이라 하고 서버는 거절하는, 이 기능이 없애려던
 * 바로 그 상태다. 조건을 추가할 곳을 하나로 만들어 다시 갈라지지 않게 한다.
 *
 * 순서는 "그 사람에게 가장 구체적인 사유"부터다. 이미 명단에 있는 사람에게 정원이 찼다고
 * 말해 봐야 조치할 수 없다.
 */
/**
 * D10 자동 확정 크론(`league-roster-autoconfirm.service.ts`)이 **같은 판정**을 쓰도록
 * export 한다 — 크론이 자체 판정을 만들면 화면이 "등록 불가" 라고 말한 멤버를 크론이
 * 명단에 올릴 수 있다(실명 없는 선수·여성부의 남성 등).
 */
export function evaluateRosterCandidate(input: {
  alreadyOnRoster: boolean;
  /**
   * 같은 대회의 **다른** 팀(registration) 명단에 이미 활성 등록돼 있는가.
   * 감사 finding #50: 중복 판정이 registrationId 단위뿐이라, 한 사용자가 대회 T의 두 팀
   * 명단에 동시에 올라갈 수 있었다(두 팀 모두 그 사람이 active 멤버이면 가능한 정상 상태).
   */
  alreadyOnOtherTeamInTournament: boolean;
  tournamentMutable: boolean;
  registrationMutable: boolean;
  rosterCount: number;
  /** null = 정원 제한 없음(리그 기본값). */
  maxPlayers: number | null;
  member: RosterCandidateMember | null;
  genderCategory: V1TournamentGenderCategory | null;
  phoneEnforced: boolean;
}): RosterCandidateBlock | null {
  if (input.alreadyOnRoster) {
    return {
      code: 'PLAYER_ALREADY_REGISTERED',
      message: '이미 명단에 등록된 선수예요.',
      listReason: '이미 명단에 있어요',
      conflict: true,
    };
  }
  if (input.alreadyOnOtherTeamInTournament) {
    return {
      code: 'PLAYER_ALREADY_ON_ANOTHER_TEAM',
      message: '이 대회의 다른 팀 명단에 이미 등록된 선수예요.',
      listReason: '다른 팀에 이미 등록됐어요',
      conflict: true,
    };
  }
  if (!input.tournamentMutable) {
    return {
      code: 'TOURNAMENT_ROSTER_NOT_MUTABLE',
      message: '종료되었거나 취소된 대회는 선수 명단을 수정할 수 없어요.',
      listReason: '종료되었거나 취소된 대회예요',
      conflict: true,
    };
  }
  if (!input.registrationMutable) {
    return {
      code: 'REGISTRATION_ROSTER_NOT_MUTABLE',
      message: '취소 요청 또는 취소 완료된 신청은 선수 명단을 수정할 수 없어요.',
      listReason: '취소된 신청이라 명단을 수정할 수 없어요',
      conflict: true,
    };
  }
  if (input.maxPlayers !== null && input.rosterCount >= input.maxPlayers) {
    return {
      code: 'ROSTER_FULL',
      message: `최대 인원(${input.maxPlayers}명)을 초과할 수 없어요.`,
      listReason: `정원이 찼어요 (${input.rosterCount}/${input.maxPlayers}명)`,
      conflict: true,
    };
  }
  if (!input.member) {
    return {
      code: 'USER_NOT_TEAM_MEMBER',
      message: '해당 팀의 활성 멤버가 아니에요.',
      listReason: '팀의 활성 멤버가 아니에요',
      conflict: false,
    };
  }

  const { realName, birthDate, phone, gender, phoneVerifiedAt } = input.member;
  const requiresGender = input.genderCategory === 'mixed';
  // 무엇이 빠졌는지와 누가 어디서 채우는지를 함께 말한다 — "모두 등록된 팀원만" 만으로는 운영자가
  // 어떤 칸이 비었는지, 그 칸은 팀원 본인만 채울 수 있다는 것을 알 수 없어 막힌 채로 남았다.
  const missing = [
    !realName ? '실명' : null,
    !birthDate ? '생년월일' : null,
    !phone ? '휴대폰 번호' : null,
    requiresGender && !gender ? '성별' : null,
  ].filter((label): label is string => label !== null);
  if (missing.length > 0) {
    const fields = missing.join('·');
    return {
      code: 'PLAYER_REQUIRED_PROFILE_MISSING',
      message: `이 팀원의 프로필에 ${fields}${endsWithFinalConsonant(fields) ? '이' : '가'} 없어 선수로 등록할 수 없어요. 팀원이 마이 > 설정 > 프로필 수정에서 입력하면 등록할 수 있어요.`,
      listReason: `${fields} 미입력`,
      conflict: false,
    };
  }
  // 남성부·여성부는 성별이 맞아야 한다. 예전엔 mixed 일 때 "성별이 있는지" 만 보고
  // male/female 대회에서는 아무 검사도 하지 않아, 여성부 대회에 남성을 넣을 수 있었다.
  const requiredGender = genderRequiredByCategory(input.genderCategory);
  if (requiredGender && gender !== requiredGender) {
    return {
      code: 'PLAYER_GENDER_MISMATCH',
      message:
        requiredGender === 'male'
          ? '남성부 대회에는 남성 팀원만 등록할 수 있어요.'
          : '여성부 대회에는 여성 팀원만 등록할 수 있어요.',
      listReason: requiredGender === 'male' ? '남성부 대회예요' : '여성부 대회예요',
      conflict: false,
    };
  }
  // 번호가 "적혀 있는지"만 보면 대회 명단이 약속하는 본인확인이 성립하지 않는다 —
  // 실제로 그 번호의 소유자임을 확인한(phoneVerifiedAt) 팀원만 출전 명단에 올린다.
  if (input.phoneEnforced && !phoneVerifiedAt) {
    return {
      code: 'PLAYER_PHONE_NOT_VERIFIED',
      message: '휴대폰 본인인증을 마친 팀원만 선수로 등록할 수 있어요. 팀원이 마이 > 설정 > 프로필 수정에서 휴대폰 인증을 마치면 등록할 수 있어요.',
      listReason: '휴대폰 본인인증이 필요해요',
      conflict: false,
    };
  }
  return null;
}

/**
 * 대회 성별 구분이 요구하는 선수 성별. `mixed`(혼성)와 미지정은 특정 성별을 요구하지 않는다 —
 * 혼성은 "성별이 등록돼 있을 것"만 따로 검사한다.
 */
export function genderRequiredByCategory(
  category: V1TournamentGenderCategory | null,
): 'male' | 'female' | null {
  return category === 'male' || category === 'female' ? category : null;
}
