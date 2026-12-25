import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { kstDayStart } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';
import type { TeamCompetitionEntriesDto, TeamCompetitionEntryDto } from './dto/team-competition-entries.dto';
import { rosterBlockReason } from './roster-cleanup';

const ENDED_STATUSES: ReadonlySet<string> = new Set(['completed', 'cancelled']);

/**
 * 끝난 대회·리그 — 종료·취소 처리됐거나, 기간 마지막 날(끝 날짜가 없으면 시작일)이 오늘(KST) 이전이다.
 * 마지막 날 당일까지는 참가 중으로 본다. 날짜가 아직 없으면 끝나지 않았다.
 * 팀 상세 "참가 중인 경기"는 이것을 빼고 보여 준다 — 지난 대회는 기록 탭에서 본다(2026-12-07 결정).
 * 공개 목록의 `teamId` 필터(`tournament-list-query.ts`·`league-match-public.service.ts`)도 같은 기준이다.
 */
export function isCompetitionOver(
  competition: { status: string; scheduledAt: Date | null; scheduledEndAt: Date | null },
  now: Date,
): boolean {
  if (ENDED_STATUSES.has(competition.status)) return true;
  const lastDay = competition.scheduledEndAt ?? competition.scheduledAt;
  return lastDay !== null && lastDay.getTime() < kstDayStart(now).getTime();
}

/**
 * 팀 상세 "참가 중인 대회·리그"(Task 180 R-1 B) — 이 팀의 신청을 대회·리그 구분 없이 모은다.
 * 신청 상태·신청 id 는 팀 내부 정보라 활성 팀원에게만 준다(팀이 없으면 404, 팀원이 아니면 403).
 */
@Injectable()
export class TeamCompetitionEntriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: V1AuthUser, teamId: string, now: Date = new Date()): Promise<TeamCompetitionEntriesDto> {
    const team = await this.prisma.v1Team.findFirst({ where: { id: teamId, deletedAt: null }, select: { id: true } });
    if (team === null) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '팀을 찾을 수 없어요.' });
    }
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: { teamId, userId: user.id, status: 'active' },
      select: { role: true },
    });
    if (membership === null) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀원만 이 팀의 대회·리그 참가 내역을 볼 수 있어요.',
      });
    }

    const rows = await this.prisma.v1TournamentRegistration.findMany({
      where: { teamId, tournament: { deletedAt: null } },
      select: {
        id: true,
        status: true,
        rosterLockedAt: true,
        rosterDeadlineOverrideAt: true,
        tournament: {
          select: {
            id: true,
            title: true,
            kind: true,
            status: true,
            scheduledAt: true,
            scheduledEndAt: true,
            rosterDeadlineAt: true,
            registrationDeadlineAt: true,
            venue: true,
            createdAt: true,
          },
        },
      },
    });
    // 취소된 신청은 참가가 아니다 — 다시 신청할 수 있는 상태라 목록에서 뺀다. 취소된 대회·리그도 뺀다.
    // 정상 종료됐거나 기간이 지난 대회·리그는 남기고 맨 아래에 둔다(2026-12-19 사용자 확정).
    const registrations = rows.filter((row) => row.status !== 'cancelled' && row.tournament.status !== 'cancelled');
    const counts = registrations.length
      ? await this.prisma.v1TournamentPlayer.groupBy({
          by: ['registrationId'],
          where: { registrationId: { in: registrations.map((row) => row.id) }, removedAt: null },
          _count: { registrationId: true },
        })
      : [];
    const playerCountById = new Map(counts.map((row) => [row.registrationId, row._count.registrationId]));

    const entries = registrations.map((row) => {
      const blockedBy = rosterBlockReason(row, row.tournament, {}, now);
      const item: TeamCompetitionEntryDto = {
        competitionId: row.tournament.id,
        competitionKind: row.tournament.kind,
        title: row.tournament.title,
        status: row.tournament.status,
        scheduledAt: row.tournament.scheduledAt,
        scheduledEndAt: row.tournament.scheduledEndAt,
        venue: row.tournament.venue,
        registrationId: row.id,
        registrationStatus: row.status,
        playerCount: playerCountById.get(row.id) ?? 0,
        rosterDeadlineAt: row.tournament.rosterDeadlineAt,
        rosterEditable: blockedBy === null,
        rosterBlockedBy: blockedBy,
      };
      return { item, order: entryOrderKey(row.tournament, now) };
    });

    return {
      teamId,
      viewerCanManageRoster: membership.role === 'owner' || membership.role === 'manager',
      items: entries.sort((a, b) => compareEntryOrder(a.order, b.order, a.item.competitionId, b.item.competitionId)).map((entry) => entry.item),
    };
  }
}

/** 정렬에만 쓰는 값 — 응답에는 싣지 않는다. */
export type EntryOrderKey = { rank: number; sortAt: number | null };

/**
 * 비회원 공개 목록(`tournament-list-query.ts`의 GROUP_RANK_SQL)과 같은 묶음 순서다 —
 * 진행 중 0 → 모집 중 1 → 준비 중 2 → 모집 마감 3 → 종료 4. 끝난 대회·리그(`isCompetitionOver`)는 상태와 무관하게 4.
 * 정원이 찬 대회를 마감으로 치는 부분은 따르지 않는다(팀 상세는 이미 참가한 대회만 보여 줘 정원이 의미가 적다).
 */
export function entryOrderKey(
  competition: {
    status: string;
    scheduledAt: Date | null;
    scheduledEndAt: Date | null;
    registrationDeadlineAt: Date | null;
    createdAt: Date;
  },
  now: Date,
): EntryOrderKey {
  const lastDay = competition.scheduledEndAt ?? competition.scheduledAt;
  if (isCompetitionOver(competition, now)) return { rank: 4, sortAt: lastDay?.getTime() ?? null };
  const createdAt = competition.createdAt.getTime();
  switch (competition.status) {
    case 'in_progress':
      return { rank: 0, sortAt: createdAt };
    case 'open':
      return {
        rank: competition.registrationDeadlineAt !== null && competition.registrationDeadlineAt.getTime() < now.getTime() ? 3 : 1,
        sortAt: createdAt,
      };
    case 'draft':
      return { rank: 2, sortAt: createdAt };
    case 'closed':
      return { rank: 3, sortAt: createdAt };
    default:
      return { rank: 5, sortAt: createdAt };
  }
}

/** 묶음 순서 → 같은 묶음 안에서는 최근 등록 순(끝난 것은 최근에 끝난 순) → 날짜 없는 것은 뒤 → id. */
export function compareEntryOrder(a: EntryOrderKey, b: EntryOrderKey, aId: string, bId: string): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.sortAt !== b.sortAt) {
    if (a.sortAt === null) return 1;
    if (b.sortAt === null) return -1;
    return b.sortAt - a.sortAt;
  }
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}
