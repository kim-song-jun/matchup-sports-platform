import { Injectable } from '@nestjs/common';
import { maskContactNumbers } from '../../common/public-text';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPlayerCardForUser, PUBLIC_PLAYER_CARD_USER_WHERE } from '../../profile/player-card-for-user';
import { hiddenTeamMatchIds } from '../../team-schedules/schedule-visibility';
import { teamMatchPublicWhere } from '../../team-matches/team-match-public-where';
import { findInviteLinkByToken, inviteLinkState } from '../../teams/team-invite-link-state';
import { publicTeamWhere } from '../../teams/team-public-where';
import { findPublicCompetitionDetail } from '../../tournaments/tournament-surface-lookup';
import { ChatShareTargetDto } from '../dto/chat.dto';
import { FIXTURE_SELECT, fixtureTitle, publicFixtureWhere, TOURNAMENT_SELECT, tournamentRoute } from './share-card.competition';
import type { ShareLinkTarget } from './share-link.parser';
import { internalImageUrl, teamMatchShareRoute } from './share-card.snapshot';
import type { StoredShareCard } from './share-card.types';

type CardBody = Omit<StoredShareCard, 'source'>;

/** 대상이 없거나, 보내는 사람이 못 보거나, 이 방에 보낼 수 없다. `userMessage` 는 존재를 드러내지 않는 문구다. */
export class ShareTargetRejected extends Error {
  constructor(readonly userMessage: string) {
    super(userMessage);
  }
}

/**
 * 공유 대상을 보내는 사람 기준으로 열람 확인하고 카드 스냅숏을 만든다. 못 보면 `ShareTargetRejected`(존재를 드러내지 않는다).
 * 보내는 사람 검사 → 방 청중 검사 순서라, 팀원이 아닌 사람은 일정이 있다는 사실도 알 수 없다. 판정은 상세 화면의 같은 조건을 쓴다.
 */
@Injectable()
export class ShareCardResolver {
  constructor(private readonly prisma: PrismaService) {}

  /** 「+」 패널에서 고른 대상. */
  async resolve(userId: string, target: ChatShareTargetDto, room: { teamId: string | null }): Promise<StoredShareCard> {
    return { ...(await this.pick(userId, target, room)), source: 'pick' };
  }

  /**
   * 붙여넣은 주소가 가리키는 대상. 같은 열람 규칙을 쓰고, 열 수 없는 대상은 `ShareTargetRejected`(호출자가 카드 없이 글로 둔다).
   * 주소에서 온 대회·경기·초대·선수 카드는 이 길로만 만들어진다.
   */
  async resolveLink(userId: string, target: ShareLinkTarget, room: { teamId: string | null }): Promise<StoredShareCard> {
    const card = await this.link(userId, target, room);
    if (card === null) throw new ShareTargetRejected('주소의 대상을 카드로 만들 수 없어요.');
    return { ...card, source: 'link' };
  }

  private async pick(userId: string, target: ChatShareTargetDto, room: { teamId: string | null }): Promise<CardBody> {
    switch (target.kind) {
      case 'team_schedule':
        return this.teamSchedule(userId, target.targetId, room);
      case 'match':
        return this.match(target.targetId);
      case 'team_match':
        return (await this.teamMatch(target.targetId)) ?? reject('공유할 팀 매치를 찾을 수 없어요.');
      case 'team':
        return this.team(target.targetId);
      default:
        // 검증을 빠져나온 이상한 종류가 어느 분기로 흘러 `id: undefined` 조회(= 아무 대상)가 되지 않게 닫는다.
        throw new ShareTargetRejected('공유할 대상을 알 수 없어요.');
    }
  }

  private async link(userId: string, target: ShareLinkTarget, room: { teamId: string | null }): Promise<CardBody | null> {
    switch (target.kind) {
      case 'team_schedule':
        return this.teamSchedule(userId, target.targetId, room, target.teamId);
      case 'match':
        return this.match(target.targetId);
      case 'team_match':
        // `/team-matches/:id` 는 대회·리그 경기에서도 쓰인 주소다 — 친선이 아니면 경기 카드로 읽는다.
        return (await this.teamMatch(target.targetId)) ?? this.fixture(target.targetId, null);
      case 'team':
        return this.team(target.targetId);
      case 'tournament':
        return this.tournament(target.targetId);
      case 'fixture':
        return this.fixture(target.targetId, target.competitionId);
      case 'team_invite':
        return this.teamInvite(target.token);
      case 'player_card':
        return this.playerCard(target.targetId);
    }
  }

  /**
   * 팀 일정: 팀이 살아 있고, 공개 일정이거나 보내는 사람이 활성 팀원(팀 일정 상세의 규칙과 같다).
   * 카드를 읽는 사람은 일정을 볼 수 있는 사람의 부분집합이어야 한다 — 팀 내 공개(TEAM·MEMBERS)는 그 팀의 채팅방에만
   * 보낼 수 있고(매치·팀 매치·컨택·다른 팀 방에는 팀원이 아닌 사람도 있다), 비공개(PRIVATE, 팀장·매니저만)는 팀 방에도 일반
   * 팀원이 있어 어느 방에도 보낼 수 없다.
   * 팀 매치 일정이면 카드는 상대 팀도 열 수 있는 경기 화면(친선은 팀 매치, 대회·리그는 공개 경기 상세)으로 연다.
   */
  private async teamSchedule(userId: string, targetId: string, room: { teamId: string | null }, pathTeamId?: string): Promise<CardBody> {
    // 주소의 팀 id 가 일정의 실제 팀과 다르면 그 일정은 없는 것으로 본다.
    const schedule = await this.prisma.v1TeamSchedule.findFirst({
      where: { id: targetId, ...(pathTeamId === undefined ? {} : { teamId: pathTeamId }) },
      select: { id: true, teamId: true, teamMatchId: true, title: true, startAt: true, visibility: true, state: true },
    });
    const team = schedule
      ? await this.prisma.v1Team.findFirst({
          where: { id: schedule.teamId, ...publicTeamWhere() },
          select: { name: true, sport: { select: { code: true } } },
        })
      : null;
    const member = schedule && team
      ? await this.prisma.v1TeamMembership.findFirst({ where: { teamId: schedule.teamId, userId, status: 'active' }, select: { id: true } })
      : null;
    // 비공개(PRIVATE) 일정은 팀장·매니저만 보는데 어느 방이든 일반 팀원·상대 팀이 함께 읽으므로 보낼 수 없다.
    if (!schedule || !team || schedule.visibility === 'PRIVATE' || (schedule.visibility !== 'PUBLIC' && !member)) {
      throw new ShareTargetRejected('공유할 일정을 찾을 수 없어요.');
    }
    if (schedule.visibility !== 'PUBLIC' && room.teamId !== schedule.teamId) {
      throw new ShareTargetRejected('이 일정은 팀 채팅방에서만 공유할 수 있어요.');
    }
    // 취소·삭제된 팀 매치나 삭제·보류된 대회·리그 경기의 일정은 일정 상세도 못 찾는다(읽을 때 카드를 가리는 규칙과 같다).
    if (schedule.teamMatchId && (await hiddenTeamMatchIds(this.prisma, [schedule.teamId], [schedule.teamMatchId])).length > 0) {
      throw new ShareTargetRejected('공유할 일정을 찾을 수 없어요.');
    }
    // 읽을 때 상태를 덧입히지만, 취소·끝난 일정은 처음부터 보내지 못하게 막는다.
    if (schedule.state !== 'SCHEDULED') throw new ShareTargetRejected('취소됐거나 끝난 일정은 공유할 수 없어요.');
    const teamMatch = schedule.teamMatchId
      ? await this.prisma.v1TeamMatch.findFirst({
          where: { id: schedule.teamMatchId, deletedAt: null },
          select: { id: true, placeName: true, leagueId: true, tournamentId: true },
        })
      : null;
    return {
      v: 2,
      kind: 'team_schedule',
      targetId: schedule.id,
      route: teamMatch ? teamMatchShareRoute(teamMatch) : `/teams/${schedule.teamId}/schedules/${schedule.id}`,
      title: maskContactNumbers(schedule.title),
      startAt: schedule.startAt.toISOString(),
      place: teamMatch?.placeName ? maskContactNumbers(teamMatch.placeName) : null,
      sub: team.name,
      sportCode: team.sport.code,
      imageUrl: null,
      avatar: false,
    };
  }

  /** 매치: 지워지지 않은 매치(매치 상세의 규칙과 같다). 취소·보관된 매치는 보낼 때 막는다. */
  private async match(targetId: string): Promise<CardBody> {
    const match = await this.prisma.v1Match.findFirst({
      where: { id: targetId, deletedAt: null },
      select: { id: true, title: true, startAt: true, placeName: true, status: true, imageUrl: true, sport: { select: { code: true } } },
    });
    if (!match) throw new ShareTargetRejected('공유할 매치를 찾을 수 없어요.');
    if (match.status === 'cancelled' || match.status === 'archived') throw new ShareTargetRejected('취소된 매치는 공유할 수 없어요.');
    return {
      v: 2,
      kind: 'match',
      targetId: match.id,
      route: `/matches/${match.id}`,
      title: maskContactNumbers(match.title),
      startAt: match.startAt.toISOString(),
      place: match.placeName ? maskContactNumbers(match.placeName) : null,
      sub: null,
      sportCode: match.sport.code,
      imageUrl: internalImageUrl(match.imageUrl),
      avatar: false,
    };
  }

  /** 친선 팀 매치: 팀 매치 상세가 열리는 조건(`teamMatchPublicWhere`)에 리그·대회 경기가 아닌 것만. 대회·리그 경기는 `fixture` 다. */
  private async teamMatch(targetId: string): Promise<CardBody | null> {
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({
      where: { id: targetId, ...teamMatchPublicWhere(), leagueId: null, tournamentId: null },
      select: {
        id: true, title: true, startAt: true, placeName: true, imageUrl: true, listImageUrl: true,
        sport: { select: { code: true } }, hostTeam: { select: { name: true } },
      },
    });
    if (!teamMatch) return null;
    return {
      v: 2,
      kind: 'team_match',
      targetId: teamMatch.id,
      route: `/team-matches/${teamMatch.id}`,
      title: maskContactNumbers(teamMatch.title),
      startAt: teamMatch.startAt?.toISOString() ?? null,
      place: teamMatch.placeName ? maskContactNumbers(teamMatch.placeName) : null,
      sub: teamMatch.hostTeam?.name ?? null,
      sportCode: teamMatch.sport.code,
      imageUrl: internalImageUrl(teamMatch.listImageUrl ?? teamMatch.imageUrl),
      avatar: false,
    };
  }

  /** 팀: 팀 상세가 열리는 팀(활성이거나 해체됨). 정지·삭제된 팀은 보낼 수 없다. */
  private async team(targetId: string): Promise<CardBody> {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: targetId, ...publicTeamWhere({ includeDissolved: true }) },
      select: {
        id: true, name: true, sport: { select: { code: true } }, region: { select: { name: true } },
        profile: { select: { logoUrl: true, coverImageUrl: true } },
      },
    });
    if (!team) throw new ShareTargetRejected('공유할 팀을 찾을 수 없어요.');
    const cover = internalImageUrl(team.profile?.coverImageUrl);
    const logo = internalImageUrl(team.profile?.logoUrl);
    return {
      v: 2,
      kind: 'team',
      targetId: team.id,
      route: `/teams/${team.id}`,
      title: maskContactNumbers(team.name),
      startAt: null,
      place: null,
      sub: team.region.name,
      sportCode: team.sport.code,
      imageUrl: cover ?? logo,
      avatar: cover === null && logo !== null,
    };
  }

  /** 대회·리그: 공개 대회 상세가 열리는 대회(`findPublicCompetitionDetail`). */
  private async tournament(targetId: string): Promise<CardBody | null> {
    const row = await findPublicCompetitionDetail(this.prisma, { where: { id: targetId }, select: TOURNAMENT_SELECT });
    if (!row) return null;
    return {
      v: 2,
      kind: 'tournament',
      targetId: row.id,
      route: tournamentRoute(row),
      title: maskContactNumbers(row.title),
      startAt: row.scheduledAt?.toISOString() ?? null,
      place: row.venue ? maskContactNumbers(row.venue) : null,
      sub: null,
      sportCode: row.sport.code,
      imageUrl: internalImageUrl(row.listImageUrl ?? row.coverImageUrl),
      avatar: false,
    };
  }

  /**
   * 대회·리그 경기: 공개 경기 화면이 열리는 경기(`publicFixtureWhere`). 주소에 대회 id 가 있으면 경기의 대회와 같아야 한다.
   * 참가팀을 감추는 대회·리그는 제목에 팀 이름을 넣지 않는다.
   */
  private async fixture(targetId: string, competitionId: string | null): Promise<CardBody | null> {
    const row = await this.prisma.v1TeamMatch.findFirst({
      where: { AND: [publicFixtureWhere(new Date()), { id: targetId }, competitionId === null ? {} : { tournamentId: competitionId }] },
      select: { ...FIXTURE_SELECT, sport: { select: { code: true } } },
    });
    if (!row) return null;
    return {
      v: 2,
      kind: 'fixture',
      targetId: row.id,
      route: teamMatchShareRoute(row),
      title: maskContactNumbers(fixtureTitle(row)),
      startAt: row.startAt?.toISOString() ?? null,
      place: row.placeName ? maskContactNumbers(row.placeName) : null,
      sub: row.tournament ? maskContactNumbers(row.tournament.title) : null,
      sportCode: row.sport.code,
      imageUrl: internalImageUrl(row.tournament?.listImageUrl ?? row.tournament?.coverImageUrl),
      avatar: false,
    };
  }

  /**
   * 팀 초대: 지금 쓸 수 있는 링크만(만료·폐기·팀 비활성은 카드가 되지 않는다). `targetId` 는 링크 행의 id 이고 토큰은 `route` 에만 든다 —
   * 글에 이미 있는 값이라 카드가 새로 퍼뜨리지 않는다.
   */
  private async teamInvite(token: string): Promise<CardBody | null> {
    const link = await findInviteLinkByToken(this.prisma, token);
    if (!link || inviteLinkState(link, new Date()) !== 'active') return null;
    const logo = internalImageUrl(link.team.profile?.logoUrl);
    return {
      v: 2,
      kind: 'team_invite',
      targetId: link.id,
      route: `/invite/${token}`,
      title: maskContactNumbers(link.team.name),
      startAt: null,
      place: null,
      sub: maskContactNumbers(link.team.region.name),
      sportCode: link.team.sport.code,
      imageUrl: logo,
      avatar: logo !== null,
    };
  }

  /** 선수 카드: 활성·미삭제 사용자의 공개된 카드. 기록 수치는 보낼 때의 값으로 스냅숏한다. */
  private async playerCard(targetId: string): Promise<CardBody | null> {
    const user = await this.prisma.v1User.findFirst({
      where: { id: targetId, ...PUBLIC_PLAYER_CARD_USER_WHERE },
      select: { id: true, profile: { select: { nickname: true, profileImageUrl: true, playerCardShape: true } } },
    });
    if (!user) return null;
    const card = await buildPlayerCardForUser(this.prisma, user.id, user.profile?.playerCardShape);
    const avatar = internalImageUrl(user.profile?.profileImageUrl);
    return {
      v: 2,
      kind: 'player_card',
      targetId: user.id,
      route: `/users/${user.id}/card`,
      title: maskContactNumbers(user.profile?.nickname ?? '사용자'),
      startAt: null,
      place: null,
      sub: null,
      sportCode: null,
      imageUrl: avatar,
      avatar: avatar !== null,
      extra: { overall: card.overall, appearances: card.appearances, tier: card.tier },
    };
  }
}

function reject(userMessage: string): never {
  throw new ShareTargetRejected(userMessage);
}
