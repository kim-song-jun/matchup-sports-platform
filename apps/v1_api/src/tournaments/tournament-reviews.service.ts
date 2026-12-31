import { assertNamedAwardScopes, assertLegacyAwardScopes } from './multi-finals/multi-finals-scope';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, V1TournamentBracketTrack } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { MAX_PAGE_NUMBER } from '../common/pagination/page-args';
import { NotificationsService } from '../notifications/notifications.service';
import { V1AuthUser } from '../auth/v1-auth-user';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Matches, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import {
  ALL_COMPETITION_KINDS,
  findPublicTournamentOnSurface,
  findTournamentOnSurface,
  tournamentKindCondition,
  TOURNAMENT_KINDS,
} from './tournament-surface-lookup';
import { lockCompetitionForSlotReleaseInTx } from './slots/competition-bracket-lock';

export class ListTournamentReviewsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export type AdminReviewVisibility = 'all' | 'visible' | 'hidden';

export class ListAdminTournamentReviewsQueryDto extends ListTournamentReviewsQueryDto {
  @IsOptional()
  @IsIn(['all', 'visible', 'hidden'])
  visibility?: AdminReviewVisibility;
}

export class SubmitTournamentReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;

  /** 이미 /uploads 로 업로드된 이미지 URL. 최대 3장. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  photoUrls?: string[];

  /**
   * 여러 팀의 팀장·운영진을 겸하는 사용자가, 그 여러 팀이 모두 같은 대회에 참가 확정된
   * 경우에만 필요. 자격 팀이 1개면 생략 가능(자동 선택). 자격 팀이 여러 개인데 생략하면
   * 400 TEAM_SELECTION_REQUIRED.
   */
  @IsOptional()
  @IsUUID()
  teamId?: string;
}

/** 개인 어워드 항목 하나 — awardType: 'mvp' | 'top_scorer' | 'best_defense' | 'best_keeper' | 'best_rookie' | 'fair_play' | string */
export class TournamentAwardItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/\S/)
  bracketTrack?: string;

  @IsString()
  awardType!: string;

  @IsString()
  awardLabel!: string;

  @IsOptional()
  @IsIn(['trophy', 'crown', 'goal', 'shield', 'glove', 'handshake', 'sparkles', 'medal', 'star'])
  iconKey?: string;

  @IsString()
  recipientName!: string;

  @IsUUID()
  recipientUserId!: string;

  @IsOptional()
  @IsString()
  teamName?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class SetTournamentAwardsDto {
  /** 어워드 배열. 같은 bracketTrack 안에서 awardType은 한 번만 보낼 수 있다. */
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TournamentAwardItemDto)
  awards!: TournamentAwardItemDto[];
}

export class HideTournamentReviewDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

type ReviewRowWithAuthor = Prisma.V1TournamentReviewGetPayload<{
  include: { author: { select: { id: true; profile: { select: { nickname: true; profileImageUrl: true } } } } };
}>;

@Injectable()
export class TournamentReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly notifications: NotificationsService,
  ) {}

  private buildReviewWhere(
    tournamentId: string,
    search?: string,
    visibility: AdminReviewVisibility = 'visible',
  ): Prisma.V1TournamentReviewWhereInput {
    const hiddenFilter =
      visibility === 'visible'
        ? { hiddenAt: null }
        : visibility === 'hidden'
          ? { hiddenAt: { not: null } }
          : {};
    return {
      tournamentId,
      ...hiddenFilter,
      ...(search
        ? {
            OR: [
              { teamName: { contains: search, mode: 'insensitive' } },
              { comment: { contains: search, mode: 'insensitive' } },
              { author: { profile: { nickname: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
  }

  // ───────────────────── 팀 권한 게이트 (팀장·운영진 manager+) ─────────────────────
  // 대회 후기는 "대회 신청 버튼을 누른 본인"이 아니라 "참가 확정 팀의 팀장·운영진"이면
  // 누구나 쓸 수 있다. registration.teamId ↔ 그 팀의 active owner/manager 멤버십으로 판정한다.

  private eligibleTeamWhere(userId: string): Prisma.V1TeamWhereInput {
    return {
      // 팀 자체가 살아 있어야 한다. 대회 도메인의 다른 팀 권한 게이트
      // (tournament-registrations.service.ts:57, tournament-players.service.ts:39 등)가
      // 모두 같은 조건을 쓴다 — 이게 빠지면 해체·비활성된 팀의 운영진이 계속 후기를
      // 쓰거나 isParticipant=true 로 잡힌다.
      status: 'active',
      deletedAt: null,
      memberships: {
        some: { userId, status: 'active', role: { in: ['owner', 'manager'] } },
      },
    };
  }

  /**
   * 리뷰 `photoUrls` 는 "내가 방금 올린 이미지"만 등록할 수 있다 — 업로드 원장
   * (`V1UploadAsset`)에서 소유자·종류를 대조한다. `tournament-fixture-videos.service.ts`의
   * `assertOwnUploadedVideo`(영상)와 동일한 위협 모델: 임의의 외부 URL이나 남이 올린
   * 업로드 URL을 로그인하지 않은 방문자까지 보는 공개 후기 화면에 그대로 박아 넣는
   * 경로를 막는다(감사 evidence). 업로드 실패로 존재하지 않는 URL도 이 경로로 함께 걸린다.
   */
  private async assertOwnUploadedPhotos(userId: string, urls: string[]) {
    if (urls.length === 0) return;
    const uniqueUrls = [...new Set(urls)];
    const assets = await this.prisma.v1UploadAsset.findMany({
      where: { url: { in: uniqueUrls } },
      select: { url: true, ownerUserId: true, kind: true },
    });
    const ownedImageUrls = new Set(
      assets
        .filter((asset) => asset.kind === 'image' && asset.ownerUserId === userId)
        .map((asset) => asset.url),
    );
    const invalidUrl = uniqueUrls.find((url) => !ownedImageUrls.has(url));
    if (invalidUrl !== undefined) {
      throw new BadRequestException({
        code: 'REVIEW_PHOTO_UPLOAD_NOT_FOUND',
        message: '업로드한 사진 파일을 찾을 수 없어요. 사진을 다시 업로드해 주세요.',
      });
    }
  }

  /** 이 대회에 confirmed 등록이 있고, 내가 owner/manager인 팀 목록 (팀 여러 개면 다건). */
  private async findEligibleTeams(tournamentId: string, userId: string) {
    const registrations = await this.prisma.v1TournamentRegistration.findMany({
      where: { tournamentId, status: 'confirmed', team: this.eligibleTeamWhere(userId) },
      select: { teamId: true, team: { select: { name: true } } },
    });
    return registrations.map((r) => ({ teamId: r.teamId, teamName: r.team.name }));
  }

  private mapReviewRow(r: ReviewRowWithAuthor) {
    return {
      id: r.id,
      authorId: r.authorUserId,
      authorNickname: r.author.profile?.nickname ?? '익명',
      authorProfileImageUrl: r.author.profile?.profileImageUrl ?? null,
      teamName: r.teamName ?? null,
      rating: r.rating,
      comment: r.comment ?? null,
      photoUrls: r.photoUrls,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private async queryReviews(
    tournamentId: string,
    query: ListTournamentReviewsQueryDto,
    visibility: AdminReviewVisibility,
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const search = query.search?.trim();
    const where = this.buildReviewWhere(tournamentId, search, visibility);

    const [rows, total] = await Promise.all([
      this.prisma.v1TournamentReview.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          author: { select: { id: true, profile: { select: { nickname: true, profileImageUrl: true } } } },
        },
      }),
      this.prisma.v1TournamentReview.count({ where }),
    ]);

    return { rows, total, page, pageSize };
  }

  /** 대회·리그 리뷰 목록 (공개, 최신순, 페이지네이션 + 검색). 숨김 처리된 리뷰는 제외. */
  async listReviews(tournamentId: string, query: ListTournamentReviewsQueryDto = {}) {
    // 공개 후기 목록 — 비공개(또는 없는) 대회는 상세와 같이 404 다. 후기만 따로 새지 않게 한다.
    const tournament = await findPublicTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { id: true },
    });
    if (tournament === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    const { rows, total, page, pageSize } = await this.queryReviews(tournamentId, query, 'visible');
    return {
      items: rows.map((r) => this.mapReviewRow(r)),
      total,
      page,
      pageSize,
    };
  }

  /** 리뷰 작성 (참가 확정 팀의 팀장·운영진 manager+ 누구나 가능, 대회·리그 completed 상태) */
  async submitReview(
    tournamentId: string,
    user: V1AuthUser,
    dto: SubmitTournamentReviewDto,
  ) {
    // 1. 대회 존재 확인
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    if (tournament.status !== 'completed') {
      throw new BadRequestException({ code: 'TOURNAMENT_NOT_COMPLETED', message: '대회가 종료된 후 리뷰를 작성할 수 있어요.' });
    }

    // 2. 참가팀 확인 — 내가 owner/manager인 팀 중 이 대회에 confirmed 등록이 있는 팀
    const eligibleTeams = await this.findEligibleTeams(tournamentId, user.id);
    if (eligibleTeams.length === 0) {
      throw new ForbiddenException({
        code: 'NOT_PARTICIPANT',
        message: '대회에 참가한 팀의 팀장·매니저만 리뷰를 작성할 수 있어요.',
      });
    }

    // 여러 팀의 팀장·운영진을 겸하고 그 팀들이 모두 이 대회에 참가 확정된 경우에만 선택이
    // 필요하다 — 흔한 단일 팀 케이스는 자동 선택으로 기존 UX를 그대로 유지한다.
    let targetTeam: { teamId: string; teamName: string };
    if (eligibleTeams.length === 1) {
      targetTeam = eligibleTeams[0];
    } else if (!dto.teamId) {
      // AllExceptionsFilter(common/filters/http-exception.filter.ts)는 예외 응답 바디에서
      // code/message/details 만 클라이언트로 전달하고 그 외 top-level 필드는 버린다 —
      // teams 를 details 밖에 두면 프론트는 이 케이스를 영원히 복구할 수 없다(팀 목록 자체를
      // 못 받으므로). 다른 도메인의 구조화 에러 페이로드(예: PROFILE_COMPLETION_REQUIRED)와
      // 동일하게 details 안에 담는다.
      throw new BadRequestException({
        code: 'TEAM_SELECTION_REQUIRED',
        message: '여러 팀을 운영하고 계셔서 리뷰를 남길 팀을 먼저 선택해야 해요.',
        details: { teams: eligibleTeams },
      });
    } else {
      const match = eligibleTeams.find((t) => t.teamId === dto.teamId);
      if (!match) {
        throw new ForbiddenException({
          code: 'NOT_PARTICIPANT',
          message: '대회에 참가한 팀의 팀장·매니저만 리뷰를 작성할 수 있어요.',
        });
      }
      targetTeam = match;
    }

    // 3. 중복 리뷰 확인 — 대회당 사람 1건(authorUserId 유일 제약과 동일 정책).
    //    "팀당 1건"은 2026-08-17에 뺐다: 팀장이 먼저 쓰면 운영진이 못 쓰게 되는데, 경기 후기는
    //    이미 사람 기준이라 같은 성격의 평가가 두 도메인에서 다르게 동작했다.
    const existing = await this.prisma.v1TournamentReview.findFirst({
      where: { tournamentId, authorUserId: user.id },
    });
    if (existing) {
      throw new BadRequestException({ code: 'ALREADY_REVIEWED', message: '이미 리뷰를 작성했어요.' });
    }

    // 3.5. photoUrls 소유권 검증 — 형제 소비처(tournament-fixture-videos.service.ts의
    //      assertOwnUploadedVideo, league-fixture-videos.service.ts도 동일)와 같은 위협을
    //      막는다. DTO는 문자열 배열이라는 것만 검증하므로, 여기서 걸지 않으면 로그인하지
    //      않은 방문자도 보는 공개 후기 화면에 임의의 외부 URL이나 남의 업로드 URL을
    //      그대로 박아 넣을 수 있다(감사 evidence).
    await this.assertOwnUploadedPhotos(user.id, dto.photoUrls ?? []);

    // 4. 저장
    const review = await this.prisma.v1TournamentReview.create({
      data: {
        tournamentId,
        authorUserId: user.id,
        teamId: targetTeam.teamId,
        teamName: targetTeam.teamName,
        rating: dto.rating,
        comment: dto.comment ?? null,
        photoUrls: dto.photoUrls ?? [],
      },
      include: {
        author: { select: { id: true, profile: { select: { nickname: true, profileImageUrl: true } } } },
      },
    });

    return this.mapReviewRow(review);
  }

  /**
   * 내가 팀장·운영진인 팀이 참가 확정한 공개 대회·리그 중 종료됐지만 아직 리뷰가 없는 목록
   * (최근 종료순). "리뷰가 없다"는 authorUserId(나) 기준 — 대회당 인당 1건 정책(2026-08-17)
   * 아래에서는 같은 팀 다른 운영진이 먼저 썼더라도 나는 여전히 별도로 쓸 수 있으므로 이
   * 대회는 내 pending 목록에 남아 있어야 한다(팀 기준으로 걸러내면 안 된다).
   */
  async listMyPendingReviews(userId: string) {
    const registrations = await this.prisma.v1TournamentRegistration.findMany({
      where: {
        status: 'confirmed',
        team: this.eligibleTeamWhere(userId),
        // 카드가 공개 상세로 연결되므로 공개된 항목만 안내한다. 직접 제출 권한은 별도다.
        // 공개 상세·후기 제출과 같은 두 종류를 받되, 완료·삭제 조건은 직접 유지한다.
        // 새 종류가 추가되어도 이 목록에 자동으로 들어오지 않도록 화이트리스트를 쓴다.
        tournament: { ...tournamentKindCondition(ALL_COMPETITION_KINDS), isPublic: true, status: 'completed', deletedAt: null },
      },
      select: {
        teamId: true,
        tournament: { select: { id: true, title: true, scheduledEndAt: true, updatedAt: true } },
      },
    });
    if (registrations.length === 0) return [];

    const uniqueTournaments = new Map<
      string,
      { id: string; title: string; scheduledEndAt: Date | null; updatedAt: Date }
    >();
    for (const r of registrations) {
      if (!uniqueTournaments.has(r.tournament.id)) uniqueTournaments.set(r.tournament.id, r.tournament);
    }

    // "이미 썼다" 판정도 사람 기준 — 팀 기준이면 팀장이 쓴 순간 나머지 운영진의 pending
    // 목록에서 그 대회가 사라지는데, 이제는 각자 쓸 수 있으므로 남아 있어야 한다.
    const reviewed = await this.prisma.v1TournamentReview.findMany({
      where: {
        tournamentId: { in: [...uniqueTournaments.keys()] },
        authorUserId: userId,
      },
      select: { tournamentId: true },
    });
    const reviewedSet = new Set(reviewed.map((r) => r.tournamentId));

    // scheduledEndAt(예정 종료일) 우선 — updatedAt은 완료 후 커버이미지 등 무관한 수정에도 갱신되어 정렬 기준으로 부정확
    const completedAt = (t: { scheduledEndAt: Date | null; updatedAt: Date }) => t.scheduledEndAt ?? t.updatedAt;

    return [...uniqueTournaments.values()]
      .filter((t) => !reviewedSet.has(t.id))
      .sort((a, b) => completedAt(b).getTime() - completedAt(a).getTime())
      .map((t) => ({
        tournamentId: t.id,
        tournamentTitle: t.title,
        completedAt: completedAt(t).toISOString(),
      }));
  }

  /**
   * 내 리뷰 조회. "내"의 기준은 authorUserId — 내가 직접 작성한 리뷰만이다.
   * 중복검사(submitReview)·pending 목록(listMyPendingReviews)이 2026-08-17에 사람 기준으로
   * 바뀌면서(대회당 인당 1건, 팀당 1건 아님) 팀장과 운영진은 각자 독립적으로 후기를 쓸 수
   * 있게 됐다 — 그러므로 여기서도 팀 기준 OR fallback을 쓰면 안 된다. 팀 기준으로 남겨두면
   * 팀장이 먼저 쓴 순간 같은 팀 나머지 운영진은 자기가 쓴 적 없는 리뷰를 "이미 작성함"으로
   * 판정받아 영영 쓸 수 없게 된다(서버 submitReview는 이들을 막지 않으므로 순전히 이 조회의
   * 오판정 문제였다).
   */
  async getMyReview(tournamentId: string, userId: string) {
    const review = await this.prisma.v1TournamentReview.findFirst({
      where: { tournamentId, authorUserId: userId },
    });
    if (!review) return null;
    return {
      id: review.id,
      rating: review.rating,
      comment: review.comment ?? null,
      createdAt: review.createdAt.toISOString(),
    };
  }

  /** 참가 확정 팀의 팀장·운영진인지 확인 */
  async isParticipant(tournamentId: string, userId: string): Promise<boolean> {
    const reg = await this.prisma.v1TournamentRegistration.findFirst({
      where: { tournamentId, status: 'confirmed', team: this.eligibleTeamWhere(userId) },
      select: { id: true },
    });
    return !!reg;
  }

  // ───────────────────── 리뷰 숨김 모더레이션 (어드민 전용) ─────────────────────

  /** 어드민 리뷰 목록 — 숨김 포함 전체 조회. active admin이면 조회 가능 (읽기 전용). */
  async listReviewsAdmin(user: V1AuthUser, tournamentId: string, query: ListAdminTournamentReviewsQueryDto = {}) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const { rows, total, page, pageSize } = await this.queryReviews(
      tournamentId,
      query,
      query.visibility ?? 'all',
    );
    return {
      items: rows.map((r) => ({
        ...this.mapReviewRow(r),
        hiddenAt: r.hiddenAt?.toISOString() ?? null,
        hiddenReason: r.hiddenReason ?? null,
      })),
      total,
      page,
      pageSize,
    };
  }

  /** 리뷰 숨김 (멱등 — 이미 숨김이면 alreadyHidden: true) */
  async hideReview(user: V1AuthUser, tournamentId: string, reviewId: string, dto: HideTournamentReviewDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });

    const review = await this.prisma.v1TournamentReview.findFirst({
      where: { id: reviewId, tournamentId },
    });
    if (!review) {
      throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: '리뷰를 찾을 수 없어요.' });
    }
    if (review.hiddenAt) {
      return { alreadyHidden: true };
    }

    const reason = dto.reason?.trim() || null;
    const hiddenAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.v1TournamentReview.update({
        where: { id: reviewId },
        data: { hiddenAt, hiddenReason: reason },
      });

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.review_hide',
          targetType: 'tournament_review',
          targetId: reviewId,
          reason,
          beforeJson: { hiddenAt: null, hiddenReason: null },
          afterJson: { hiddenAt: hiddenAt.toISOString(), hiddenReason: reason },
        },
        tx,
      );
    });

    return { alreadyHidden: false };
  }

  /** 리뷰 숨김 해제 (멱등 — 이미 노출 중이면 alreadyVisible: true) */
  async unhideReview(user: V1AuthUser, tournamentId: string, reviewId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });

    const review = await this.prisma.v1TournamentReview.findFirst({
      where: { id: reviewId, tournamentId },
    });
    if (!review) {
      throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: '리뷰를 찾을 수 없어요.' });
    }
    const previouslyHiddenAt = review.hiddenAt;
    if (!previouslyHiddenAt) {
      return { alreadyVisible: true };
    }
    const previouslyHiddenReason = review.hiddenReason ?? null;

    await this.prisma.$transaction(async (tx) => {
      await tx.v1TournamentReview.update({
        where: { id: reviewId },
        data: { hiddenAt: null, hiddenReason: null },
      });

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.review_unhide',
          targetType: 'tournament_review',
          targetId: reviewId,
          beforeJson: { hiddenAt: previouslyHiddenAt.toISOString(), hiddenReason: previouslyHiddenReason },
          afterJson: { hiddenAt: null, hiddenReason: null },
        },
        tx,
      );
    });

    return { alreadyVisible: false };
  }

  // ───────────────────── 어워드 (어드민 전용) ─────────────────────

  /** 어워드 목록 조회 — 실제 DB 조회. 어드민 게이트를 거친 호출부에서만 사용. */
  private async listAwardsInternal(tournamentId: string) {
    const awards = await this.prisma.v1TournamentAward.findMany({
      where: { tournamentId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return awards.map((a) => ({
      id: a.id,
      bracketTrack: a.bracketTrack,
      awardType: a.awardType,
      awardLabel: a.awardLabel,
      iconKey: a.iconKey ?? null,
      recipientName: a.recipientName,
      recipientUserId: a.recipientUserId,
      teamName: a.teamName ?? null,
      note: a.note ?? null,
    }));
  }

  /**
   * 어워드 목록 (어드민 전용 조회).
   * active admin이면 support 포함 조회 가능 (읽기 전용이므로 getMutationAdmin 불필요).
   */
  async listAwards(user: V1AuthUser, tournamentId: string) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    return this.listAwardsInternal(tournamentId);
  }

  /** 어워드 설정 (어드민 전용, 전체 replace — support 등급은 mutation 불가) */
  async setAwards(user: V1AuthUser, tournamentId: string, dto: SetTournamentAwardsDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });

    const tournament = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    const requestedTracks = new Set(dto.awards.map((award) => award.bracketTrack ?? V1TournamentBracketTrack.overall));
    assertLegacyAwardScopes(tournament.format, [...requestedTracks]);
    if (
      tournament.kind !== 'regular_tournament' &&
      [...requestedTracks].some((track) => track !== V1TournamentBracketTrack.overall)
    ) {
      throw new BadRequestException({
        code: 'AWARD_TRACK_UNSUPPORTED',
        message: '상위·하위 시상 범위는 정규대회에서만 설정할 수 있어요.',
      });
    }

    // 검증과 저장이 같은 값을 쓰도록 선(先)정규화 — 공백 섞인 입력이 그대로 저장되는 것을 방지.
    const submittedAwards = dto.awards.map((a) => ({
      ...a,
      bracketTrack: a.bracketTrack ?? V1TournamentBracketTrack.overall,
      awardType: a.awardType.trim(),
      recipientName: a.recipientName.trim(),
      teamName: a.teamName?.trim() || null,
    }));
    // 직접 추가한 상은 화면이 줄마다 다른 awardType(custom_<uuid>)을 보내서 이름으로도 견줘야 걸린다.
    // 수상자까지 같을 때만 중복이다 — 추천 버튼의 공동 득점왕·도움왕은 이름이 같고 사람이 다르다.
    const awardKeys = submittedAwards.flatMap((award) => [
      JSON.stringify([award.bracketTrack, 'type', award.awardType]),
      JSON.stringify([award.bracketTrack, 'label', award.awardLabel.trim(), award.recipientUserId]),
    ]);
    if (awardKeys.some((key, index) => awardKeys.indexOf(key) !== index)) {
      throw new BadRequestException({
        code: 'DUPLICATE_AWARD_TYPE',
        message: '같은 종류의 어워드가 중복되어 있어요. 중복 항목을 제거한 뒤 다시 저장해 주세요.',
      });
    }

    // 로스터 전용 강제 — 이름만 비교하면 동명이인을 잘못 연결할 수 있으므로 계정 ID,
    // 이름 스냅샷, 팀을 같은 confirmed 등록 행에서 교차 검증한다.
    let awards: Array<TournamentAwardItemDto & { teamName: string; teamId: string; bracketTrack: string }> = [];
    if (submittedAwards.length > 0) {
      const registrations = await this.prisma.v1TournamentRegistration.findMany({
        where: { tournamentId, status: 'confirmed' },
        select: {
          teamId: true,
          team: { select: { name: true } },
          players: { where: { removedAt: null }, select: { userId: true, realName: true } },
        },
      });
      const roster = registrations.flatMap((registration) => {
        const teamName = registration.team.name.trim();
        return registration.players.map((player) => ({
          userId: player.userId,
          realName: player.realName.trim(),
          teamName,
          teamId: registration.teamId,
        }));
      });

      awards = submittedAwards.map((award) => {
        // 신원의 1차 키는 계정(userId)이다 — teamName은 DB에 저장된 스냅샷이라
        // 팀이 그 사이 개명하면 낡은 채로 남는다(`UpdateTeamDto.name`은 필수 필드라
        // 언제든 바뀔 수 있다). userId만으로 이미 후보가 하나로 좁혀지면 그게
        // 정답이다 — 스냅샷과 문자열이 다르다는 이유로 거부하면, 손대지도 않은
        // 다른 행까지 같은 저장(전체 replace)에 묶여 전부 400으로 되돌아간다
        // (감사 evidence: 팀 개명 후 오타 하나 고치는 저장까지 막힘).
        //
        // teamName은 오직 **같은 사람이 이 대회에 두 confirmed 팀에 걸쳐 등록된
        // 드문 동명이인/중복 등록**을 가르는 2차 판정으로만 쓴다 — userId만으로
        // 후보가 둘 이상일 때만 좁힌다.
        const byUserId = roster.filter((player) => player.userId === award.recipientUserId);
        const recipient =
          byUserId.length === 1
            ? byUserId[0]
            : byUserId.length > 1
              ? (byUserId.filter(
                  (player) => award.teamName === null || player.teamName === award.teamName,
                )[0] ?? null)
              : null;
        // 소속 팀이 둘 이상으로 여전히 갈리면(동명 팀 등) 안전하게 재확인을 요구한다.
        const ambiguous =
          byUserId.length > 1 &&
          byUserId.filter((player) => award.teamName === null || player.teamName === award.teamName).length > 1;
        // 이름은 신원 키가 아니다 — 추천 칩은 계정 표시 이름을 보내고 명단은 실명이라 다를 수 있어
        // userId로 확정하고 저장 이름은 명단 실명으로 덮어쓴다.
        if (recipient === null || ambiguous) {
          throw new BadRequestException({
            code: 'AWARD_RECIPIENT_NOT_IN_ROSTER',
            message: `'${award.recipientName}' 수상자를 해당 대회 확정 명단에서 확인할 수 없어요. 명단에서 다시 선택해 주세요.`,
          });
        }
        return {
          ...award,
          recipientName: recipient.realName,
          recipientUserId: recipient.userId,
          // 저장 시 항상 라이브 팀명으로 다시 정규화한다 — 팀이 나중에 다시 개명해도
          // 다음 저장(전체 replace 특성상 매번 전 행을 다시 씀)에서 스냅샷이 스스로
          // 최신화된다.
          teamName: recipient.teamName,
          // 팀 id 도 같은 명단 행에서 함께 남긴다 — 개명해도 같은 팀으로 이어 붙이는 열쇠다.
          teamId: recipient.teamId,
        };
      });
    }

    /**
     * 이번 저장으로 **새로 수상한 사람**만 담는다. 알림 발송 대상이다.
     *
     * `setAwards` 는 전체 교체(deleteMany + 재생성)라, 저장할 때마다 전원에게 보내면
     * 어드민이 오타 하나 고칠 때도 같은 사람에게 축하 알림이 다시 간다. 감사 로그용으로
     * 이미 뜨는 `before` 스냅샷을 그대로 재사용해 (수상항목, 수상자) 쌍이 새로 생긴
     * 경우만 고른다 — 같은 사람이 다른 상을 새로 받은 것도 새 수상으로 친다.
     */
    const newlyAwarded: Array<{
      userId: string;
      awardLabel: string;
      bracketTrack: string;
    }> = [];

    // 스냅샷 → 전체 교체 → 감사 기록을 한 트랜잭션에서 원자적으로 수행
    // (감사 로그 실패 시 데이터 변경도 함께 롤백, before/after drift 방지 — 타 admin mutation과 동일 패턴)
    await this.prisma.$transaction(async (tx) => {
      await lockCompetitionForSlotReleaseInTx(tx, tournament);
      if (tournament.format === 'league_knockouts') await assertNamedAwardScopes(tx, tournamentId, [...requestedTracks]);
      const before = await tx.v1TournamentAward.findMany({
        where: { tournamentId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });

      // 키는 JSON 배열로 만든다 — awardType 이 자유 문자열이라 구분자를 문자로 고르면
      // 그 문자가 값에 섞였을 때 서로 다른 쌍이 같은 키로 뭉개진다.
      const pairKey = (bracketTrack: string, awardType: string, userId: string) =>
        JSON.stringify([bracketTrack, awardType, userId]);
      const previousPairs = new Set(
        before
          .filter((a) => a.recipientUserId !== null)
          .map((a) => pairKey(a.bracketTrack, a.awardType, a.recipientUserId as string)),
      );
      for (const a of awards) {
        if (a.recipientUserId === null || a.recipientUserId === undefined) continue;
        if (previousPairs.has(pairKey(a.bracketTrack, a.awardType, a.recipientUserId))) continue;
        newlyAwarded.push({
          userId: a.recipientUserId,
          awardLabel: a.awardLabel,
          bracketTrack: a.bracketTrack,
        });
      }

      await tx.v1TournamentAward.deleteMany({ where: { tournamentId } });
      for (const [idx, a] of awards.entries()) {
        await tx.v1TournamentAward.create({
          data: {
            tournamentId,
            bracketTrack: a.bracketTrack,
            awardType: a.awardType,
            awardLabel: a.awardLabel,
            iconKey: a.iconKey ?? null,
            recipientName: a.recipientName,
            recipientUserId: a.recipientUserId,
            teamName: a.teamName,
            teamId: a.teamId,
            note: a.note ?? null,
            sortOrder: a.sortOrder ?? idx,
          },
        });
      }

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.awards_replace',
          targetType: 'tournament',
          targetId: tournamentId,
          beforeJson: {
            awards: before.map((a) => ({
              bracketTrack: a.bracketTrack,
              awardLabel: a.awardLabel,
              iconKey: a.iconKey ?? null,
              recipientName: a.recipientName,
              recipientUserId: a.recipientUserId,
              teamName: a.teamName ?? null,
            })),
          },
          afterJson: {
            awards: awards.map((a) => ({
              bracketTrack: a.bracketTrack,
              awardLabel: a.awardLabel,
              iconKey: a.iconKey ?? null,
              recipientName: a.recipientName,
              recipientUserId: a.recipientUserId,
              teamName: a.teamName,
            })),
          },
        },
        tx,
      );
    });

    /**
     * 알림은 **트랜잭션 밖**에서 보낸다. 발송은 fire-and-forget 이고 외부(web-push)로
     * 나가므로, 트랜잭션 안에 두면 알림 실패가 수상 저장을 롤백시킬 수 있다 —
     * 이 저장소의 다른 알림 호출부(tournaments-admin.service.ts)도 같은 위치다.
     *
     * 사람마다 받은 상이 다르므로 emitNotificationToMany 로 뭉뚱그리지 않고 개별
     * 발송한다 — 본문에 상 이름을 담아야 "무엇을 받았는지"가 알림만 보고 전해진다.
     *
     * 정상 운영 흐름은 "시상식 당일 저장 → 나중에 status 를 completed 로 전환"이라
     * (1차 대회 회고), 발송 자체를 status===completed 로 막으면 정작 필요한 순간에
     * 알림이 영영 안 간다. 대신 **본문을 현재 상태에 맞게 정직하게** 쓴다 — 아직 대회가
     * completed 가 아니면 `/tournaments/:id/awards` 링크를 눌러도
     * `NotCompletedNotice`("대회가 진행 중이에요. 종료 후 시상 결과가 공개돼요.")만
     * 보이므로, 알림 문구도 "지금 보면 있다"고 약속하지 않고 같은 사실을 미리 알린다
     * (감사 evidence: 알림과 착지 화면이 서로 다른 말을 하는 막다른 길).
     */
    for (const recipient of newlyAwarded) {
      const awardedBody = `${tournament.title} — ${recipient.bracketTrack === V1TournamentBracketTrack.upper ? '상위' : recipient.bracketTrack === V1TournamentBracketTrack.lower ? '하위' : recipient.bracketTrack === 'overall' ? '전체' : recipient.bracketTrack} '${recipient.awardLabel}' 수상자로 선정됐어요.`;
      const body =
        tournament.status === 'completed'
          ? awardedBody
          : `${awardedBody} 공식 발표는 대회 종료 후 이 화면에서 확인할 수 있어요.`;
      await this.notifications.emitNotification(
        recipient.userId,
        'tournament_award_received',
        tournamentId,
        body,
      );
    }

    return this.listAwardsInternal(tournamentId);
  }
}
