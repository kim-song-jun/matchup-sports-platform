import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import { KST_OFFSET_MS } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';
import { StartTeamDuesDto } from './dto/start-team-dues.dto';

type TeamRole = 'owner' | 'manager' | 'member';

/** 회비 탭이 한 번에 받는 요약. 시작 전이면 `setting` 이 null 이다. */
export type TeamDuesOverview = {
  teamId: string;
  started: boolean;
  /** 팀 정보에 적어 둔 월 회비(원). 시작 전 회원 화면의 「월 회비」 한 줄이 이 값을 쓴다. */
  membershipFee: number | null;
  viewer: {
    role: TeamRole;
    isTreasurer: boolean;
    /** 시작 전이고 팀장일 때만 true — 「회비 관리 시작하기」는 팀장만 한다. */
    canStart: boolean;
    /** 시작 뒤 팀장·총무만 true — 입금 확인·장부 쓰기 권한. 매니저는 보기만 한다. */
    canManage: boolean;
  };
  setting: {
    monthlyAmount: number;
    dueDay: number;
    bankName: string;
    accountNumber: string;
    accountHolder: string;
    openingBalance: number;
    treasurer: { userId: string; displayName: string } | null;
    firstPeriod: string;
    startedAt: string;
  } | null;
};

const settingSelect = {
  monthlyAmount: true,
  dueDay: true,
  bankName: true,
  accountNumber: true,
  accountHolder: true,
  openingBalance: true,
  treasurerUserId: true,
  firstPeriod: true,
  startedAt: true,
  treasurer: { select: { profile: { select: { nickname: true, displayName: true } } } },
} satisfies Prisma.V1TeamDuesSettingSelect;

type SettingRow = Prisma.V1TeamDuesSettingGetPayload<{ select: typeof settingSelect }>;

/** KST 기준 "YYYY-MM" — 회비를 걷기 시작한 달. 월말 밤(UTC 15시 이후)에 시작해도 KST 달로 센다. */
export function kstPeriod(at: Date): string {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

function badInput(field: string, message: string) {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
}

function requiredText(value: string, field: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) throw badInput(field, `${label}을 적어 주세요.`);
  return trimmed;
}

@Injectable()
export class TeamDuesService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(user: V1AuthUser, teamId: string): Promise<TeamDuesOverview> {
    const { team, role } = await this.loadTeamForMember(teamId, user.id);
    const setting = await this.prisma.v1TeamDuesSetting.findUnique({ where: { teamId }, select: settingSelect });
    return this.toOverview(teamId, user.id, role, team.profile?.membershipFee ?? null, setting);
  }

  async start(user: V1AuthUser, teamId: string, dto: StartTeamDuesDto): Promise<TeamDuesOverview> {
    const { role } = await this.loadTeamForMember(teamId, user.id);
    if (role !== 'owner') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀장만 회비 관리를 시작할 수 있어요.' });
    }

    const bankName = requiredText(dto.bankName, 'bankName', '은행');
    const accountNumber = dto.accountNumber.trim();
    const accountHolder = requiredText(dto.accountHolder, 'accountHolder', '예금주');
    const treasurerUserId = dto.treasurerUserId ?? null;
    if (treasurerUserId !== null) {
      // 팀장은 이미 모든 권한이 있으니 자기 자신을 총무로 고르는 건 「총무 없음」과 같다 — 화면이 그 선택지를
      // 「없어요, 제가 할게요」로 따로 두므로 여기 들어오면 화면 버그다. 조용히 바꾸지 않고 거절한다.
      if (treasurerUserId === user.id) throw badInput('treasurerUserId', '팀장 말고 다른 팀원을 총무로 골라 주세요.');
      const treasurer = await this.prisma.v1TeamMembership.findFirst({
        where: { teamId, userId: treasurerUserId, status: 'active' },
        select: { id: true },
      });
      if (treasurer === null) throw badInput('treasurerUserId', '총무는 지금 팀에 있는 팀원 중에서 골라 주세요.');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.v1TeamDuesSetting.create({
          data: {
            teamId,
            monthlyAmount: dto.monthlyAmount,
            dueDay: dto.dueDay,
            bankName,
            accountNumber,
            accountHolder,
            openingBalance: dto.openingBalance,
            treasurerUserId,
            firstPeriod: kstPeriod(new Date()),
            startedByUserId: user.id,
          },
        });
        // 시작한 뒤의 월 회비 기준은 회비 설정이다. 팀 정보의 월 회비 칸이 다른 금액을 말하지 않게 같이 맞춘다
        // (팀 프로필이 없는 팀이면 맞출 칸도 없다 — updateMany 가 0건으로 지나간다).
        await tx.v1TeamProfile.updateMany({ where: { teamId }, data: { membershipFee: dto.monthlyAmount } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'DUES_ALREADY_STARTED', message: '이미 회비 관리를 시작한 팀이에요.' });
      }
      throw error;
    }
    return this.getOverview(user, teamId);
  }

  /**
   * 회비 정보는 팀원에게만 보인다(계좌번호가 실려 있다). 팀이 없을 때만 404, 팀원이 아니면 언제나 같은 403 —
   * 응답 차이로 팀 존재 여부를 흘리지 않는 라인업 접근 규칙(`team-lineup-access.ts`)과 같다.
   */
  private async loadTeamForMember(teamId: string, userId: string) {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, deletedAt: null },
      select: { id: true, profile: { select: { membershipFee: true } } },
    });
    if (team === null) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '팀을 찾을 수 없어요.' });
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: { teamId, userId, status: 'active' },
      select: { role: true },
    });
    if (membership === null) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀원만 볼 수 있어요.' });
    }
    return { team, role: membership.role as TeamRole };
  }

  private async toOverview(
    teamId: string,
    viewerUserId: string,
    role: TeamRole,
    membershipFee: number | null,
    setting: SettingRow | null,
  ): Promise<TeamDuesOverview> {
    if (setting === null) {
      return {
        teamId,
        started: false,
        membershipFee,
        viewer: { role, isTreasurer: false, canStart: role === 'owner', canManage: false },
        setting: null,
      };
    }
    // 총무가 팀을 떠났으면 행에 id 가 남아 있어도 총무가 아니다 — 떠난 사람이 계속 입금을 확인하면 안 된다.
    const treasurerActive =
      setting.treasurerUserId !== null &&
      (await this.prisma.v1TeamMembership.findFirst({
        where: { teamId, userId: setting.treasurerUserId, status: 'active' },
        select: { id: true },
      })) !== null;
    const isTreasurer = treasurerActive && setting.treasurerUserId === viewerUserId;
    const profile = setting.treasurer?.profile;
    return {
      teamId,
      started: true,
      membershipFee,
      viewer: { role, isTreasurer, canStart: false, canManage: role === 'owner' || isTreasurer },
      setting: {
        monthlyAmount: setting.monthlyAmount,
        dueDay: setting.dueDay,
        bankName: setting.bankName,
        accountNumber: setting.accountNumber,
        accountHolder: setting.accountHolder,
        openingBalance: setting.openingBalance,
        treasurer:
          treasurerActive && setting.treasurerUserId !== null
            ? { userId: setting.treasurerUserId, displayName: profile?.nickname ?? profile?.displayName ?? '총무' }
            : null,
        firstPeriod: setting.firstPeriod,
        startedAt: setting.startedAt.toISOString(),
      },
    };
  }
}
