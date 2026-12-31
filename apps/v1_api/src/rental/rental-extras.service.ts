import { Injectable } from '@nestjs/common';
import { V1AuthUser } from '../auth/v1-auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { friendlyTeamMatchWhere } from '../team-matches/team-match-public-where';
import { recruitingNowWhere } from '../common/pagination/list-facets';
import { REVIEW_TAGS, canReviewBooking } from './rental-rules';
import { RentalWeatherService } from './rental-weather';
import { bad, conflict, notFound, toDate } from './rental-shared';

/** 구장 상세의 덧붙이: 날씨, 상대를 구하는 팀, 홈구장, 후기. 구장 공개 여부는 이 서비스가 모두 확인한다. */
@Injectable()
export class RentalExtrasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly weather: RentalWeatherService,
  ) {}

  private async published(id: string) {
    const venue = await this.prisma.v1Venue.findFirst({ where: { id, deletedAt: null, status: 'published' } });
    if (!venue) throw notFound('VENUE_NOT_FOUND', '구장을 찾을 수 없어요.');
    return venue;
  }

  /** 그날의 날씨. 실내 구장이나 위치·예보가 없으면 null 이라 화면이 줄을 뺀다. */
  async venueWeather(id: string, dateText: string) {
    const venue = await this.published(id);
    toDate(dateText);
    const courts = await this.prisma.v1VenueCourt.findMany({ where: { venueId: id, deletedAt: null }, select: { indoor: true } });
    const allIndoor = courts.length > 0 && courts.every((c) => c.indoor);
    const weather = !allIndoor && venue.latitude !== null && venue.longitude !== null ? await this.weather.forDate(venue.latitude, venue.longitude, dateText) : null;
    return { indoor: allIndoor, weather };
  }

  /** 이 구장에서 상대를 구하는 팀. 장소 검색으로 고른 구장은 장소 id 로, 아니면 이름이 같은 경기를 찾는다. */
  async venueTeamMatches(id: string) {
    const venue = await this.published(id);
    const now = new Date();
    const here = [
      ...(venue.placeProvider && venue.placeProviderId ? [{ placeProvider: venue.placeProvider, placeProviderId: venue.placeProviderId }] : []),
      { placeName: venue.name },
    ];
    const rows = await this.prisma.v1TeamMatch.findMany({
      where: { AND: [friendlyTeamMatchWhere(), recruitingNowWhere(now), { OR: here }] },
      orderBy: { startAt: 'asc' },
      take: 5,
      select: { id: true, title: true, startAt: true, hostTeam: { select: { name: true } } },
    });
    return { items: rows.map((row) => ({ id: row.id, title: row.title, startsAt: row.startAt!.toISOString(), hostTeamName: row.hostTeam?.name ?? null })) };
  }

  /** 내가 속한 팀들의 홈구장. */
  async myHomeVenues(user: V1AuthUser) {
    const rows = await this.prisma.v1TeamMembership.findMany({
      where: { userId: user.id, status: 'active', team: { deletedAt: null, status: 'active' } },
      select: { teamId: true, team: { select: { homeVenue: { select: { id: true, deletedAt: true } } } } },
    });
    return { items: rows.map((row) => ({ teamId: row.teamId, homeVenueId: row.team.homeVenue && !row.team.homeVenue.deletedAt ? row.team.homeVenue.id : null })) };
  }

  /** 팀장·매니저가 팀의 홈구장을 정하거나(venueId) 비운다(null). */
  async setHomeVenue(user: V1AuthUser, teamId: string, venueId: string | null) {
    const member = await this.prisma.v1TeamMembership.findFirst({ where: { teamId, userId: user.id, status: 'active', role: { in: ['owner', 'manager'] }, team: { deletedAt: null } }, select: { id: true } });
    if (!member) throw bad('TEAM_HOME_NOT_ALLOWED', '팀장이나 매니저만 홈구장을 정할 수 있어요.');
    if (venueId) await this.published(venueId);
    await this.prisma.v1Team.update({ where: { id: teamId }, data: { homeVenueId: venueId } });
    return { teamId, homeVenueId: venueId };
  }

  /** 이용을 마친 내 예약에 후기(말머리)를 남긴다. 예약 하나에 한 번이다. */
  async review(user: V1AuthUser, bookingId: string, tags: readonly string[]) {
    const unique = [...new Set(tags)].filter((tag) => (REVIEW_TAGS as readonly string[]).includes(tag));
    if (unique.length === 0) throw bad('REVIEW_TAGS_REQUIRED', '좋았던 점을 하나 이상 골라 주세요.');
    const booking = await this.prisma.v1VenueBooking.findFirst({
      where: { id: bookingId, bookerUserId: user.id, deletedAt: null },
      select: { id: true, status: true, source: true, endsAt: true, court: { select: { venueId: true } }, review: { select: { id: true } } },
    });
    if (!booking) throw notFound('BOOKING_NOT_FOUND', '예약을 찾을 수 없어요.');
    if (booking.review) throw conflict('REVIEW_EXISTS', '이미 후기를 남겼어요.');
    if (!canReviewBooking(booking, new Date())) throw bad('REVIEW_NOT_ALLOWED', '이용을 마친 예약에만 후기를 남길 수 있어요.');
    try {
      await this.prisma.v1VenueReview.create({ data: { venueId: booking.court.venueId, bookingId: booking.id, userId: user.id, tags: unique } });
    } catch (error) {
      // 두 번 눌러 동시에 들어오면 booking_id 고유 제약이 막는다.
      if ((error as { code?: string }).code === 'P2002') throw conflict('REVIEW_EXISTS', '이미 후기를 남겼어요.');
      throw error;
    }
    return { review: { tags: unique } };
  }
}
