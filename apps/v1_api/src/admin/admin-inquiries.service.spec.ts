/**
 * admin-inquiries.service.spec.ts
 *
 * Focused null-safety coverage for AdminService.listInquiries / getInquiry now that
 * V1Inquiry.userId is nullable (guest/비회원 문의 지원). Before this change `row.user`
 * was always a non-null relation object; a guest inquiry row now returns `user: null`
 * and the admin mapper must fall back to guestEmail/guestPhone instead of throwing on
 * `row.user.profile` / `row.user.email`.
 */

import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

const adminAuthUser = {
  id: 'admin-user-id',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const nonAdminAuthUser = {
  id: 'regular-user-id',
  email: 'regular@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const activeAdminRecord = {
  id: 'admin-record-id',
  userId: 'admin-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

function makeGuestInquiryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inquiry-guest-1',
    userId: null,
    guestEmail: 'guest@teameet.test',
    guestPhone: '010-1234-5678',
    category: 'tournament',
    title: '대회 일정 문의',
    status: 'received',
    relatedType: 'tournament',
    relatedId: 'tournament-1',
    createdAt: new Date('2026-07-14T00:00:00.000Z'),
    updatedAt: new Date('2026-07-14T00:00:00.000Z'),
    closedAt: null,
    user: null,
    _count: { replies: 0 },
    ...overrides,
  };
}

describe('AdminService — inquiries null-safety (guest inquiries)', () => {
  let service: AdminService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1Inquiry: { findMany: jest.Mock; findUnique: jest.Mock; count: jest.Mock; groupBy: jest.Mock };
    v1PostEventReview: { findUnique: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1Inquiry: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      v1PostEventReview: { findUnique: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(AdminService);
    prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
  });

  afterEach(() => jest.clearAllMocks());

  it('listInquiries throws 403 for non-admin', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.listInquiries(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
  });

  it('listInquiries maps a guest row (user: null) without throwing, using guestEmail as requesterEmail', async () => {
    prisma.v1Inquiry.findMany.mockResolvedValue([makeGuestInquiryRow()]);

    const result = await service.listInquiries(adminAuthUser, {});

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      inquiryId: 'inquiry-guest-1',
      userId: null,
      isGuest: true,
      requesterName: null,
      requesterEmail: 'guest@teameet.test',
      guestEmail: 'guest@teameet.test',
      guestPhone: '010-1234-5678',
    });
  });

  it('listInquiries prefers the member profile nickname over guestEmail when userId is present', async () => {
    prisma.v1Inquiry.findMany.mockResolvedValue([
      makeGuestInquiryRow({
        id: 'inquiry-member-1',
        userId: 'user-1',
        guestEmail: null,
        guestPhone: null,
        user: { email: 'member@teameet.test', profile: { nickname: '멤버닉', displayName: null } },
      }),
    ]);

    const result = await service.listInquiries(adminAuthUser, {});

    expect(result.items[0]).toMatchObject({
      isGuest: false,
      requesterName: '멤버닉',
      requesterEmail: 'member@teameet.test',
    });
  });

  it('getInquiry maps a guest detail row (user: null) without throwing', async () => {
    prisma.v1Inquiry.findUnique.mockResolvedValue({
      ...makeGuestInquiryRow(),
      body: '대회 일정이 언제 확정되나요?',
      contact: null,
      replies: [],
    });

    const result = await service.getInquiry(adminAuthUser, 'inquiry-guest-1');

    expect(result).toMatchObject({
      inquiryId: 'inquiry-guest-1',
      isGuest: true,
      requesterName: null,
      requesterEmail: 'guest@teameet.test',
      guestPhone: '010-1234-5678',
      replies: [],
    });
  });

  describe('getInquiry — review reports', () => {
    const reviewReportRow = () => ({
      ...makeGuestInquiryRow({ id: 'inquiry-review-1', userId: 'reporter-1', category: 'report', relatedType: 'review', relatedId: 'review-1',
        user: { email: 'reporter@teameet.test', profile: { nickname: '신고자', displayName: null } } }),
      body: '내용',
      contact: null,
      reportedTeam: null,
      replies: [],
    });

    it('resolves who wrote the reported review and leaves reportedTeam empty', async () => {
      prisma.v1Inquiry.findUnique.mockResolvedValue(reviewReportRow());
      prisma.v1PostEventReview.findUnique.mockResolvedValue({
        id: 'review-1',
        reviewerUserId: 'writer-1',
        reviewerUser: { email: 'writer@teameet.test', profile: { nickname: '작성자', displayName: null } },
        reviewerTeamId: 'team-7',
        reviewerTeam: { name: '작성 팀' },
      });

      const result = await service.getInquiry(adminAuthUser, 'inquiry-review-1');

      expect(prisma.v1PostEventReview.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'review-1' } }));
      expect(result.reportedTeam).toBeNull();
      expect(result.relatedReview).toEqual({
        reviewId: 'review-1',
        reviewerUser: { userId: 'writer-1', name: '작성자' },
        reviewerTeam: { teamId: 'team-7', name: '작성 팀' },
      });
    });

    it('gives a null team for a review written without a team, and null when the review is gone', async () => {
      prisma.v1Inquiry.findUnique.mockResolvedValue(reviewReportRow());
      prisma.v1PostEventReview.findUnique.mockResolvedValueOnce({
        id: 'review-1', reviewerUserId: 'writer-1', reviewerUser: { email: null, profile: null }, reviewerTeamId: null, reviewerTeam: null,
      });
      await expect(service.getInquiry(adminAuthUser, 'inquiry-review-1')).resolves.toMatchObject({
        relatedReview: { reviewerUser: { userId: 'writer-1', name: null }, reviewerTeam: null },
      });

      prisma.v1PostEventReview.findUnique.mockResolvedValueOnce(null);
      await expect(service.getInquiry(adminAuthUser, 'inquiry-review-1')).resolves.toMatchObject({ relatedReview: null });
    });

    it('does not look up reviews for inquiries about anything else', async () => {
      prisma.v1Inquiry.findUnique.mockResolvedValue({ ...makeGuestInquiryRow(), body: '문의', contact: null, reportedTeam: null, replies: [] });

      await expect(service.getInquiry(adminAuthUser, 'inquiry-guest-1')).resolves.toMatchObject({ relatedReview: null });
      expect(prisma.v1PostEventReview.findUnique).not.toHaveBeenCalled();
    });
  });

  it('getInquiry throws 404 with code NOT_FOUND when inquiry is missing', async () => {
    prisma.v1Inquiry.findUnique.mockResolvedValue(null);
    await expect(service.getInquiry(adminAuthUser, 'missing')).rejects.toThrow(NotFoundException);
  });

  it('getPendingInquiryCount throws 403 for non-admin', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.getPendingInquiryCount(nonAdminAuthUser)).rejects.toThrow(ForbiddenException);
    expect(prisma.v1Inquiry.count).not.toHaveBeenCalled();
  });

  it('getPendingInquiryCount counts only received/reviewing (미답변) inquiries, not answered/closed', async () => {
    prisma.v1Inquiry.count.mockResolvedValue(3);

    const result = await service.getPendingInquiryCount(adminAuthUser);

    expect(prisma.v1Inquiry.count).toHaveBeenCalledWith({
      where: { status: { in: ['received', 'reviewing'] } },
    });
    expect(result).toEqual({ count: 3 });
  });
});

describe('AdminService — replyInquiry notifies the asker', () => {
  let service: AdminService;
  let notifications: { emitNotification: jest.Mock };
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1Inquiry: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    v1Inquiry: { findUnique: jest.Mock; updateMany: jest.Mock };
    v1InquiryReply: { create: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
  };

  beforeEach(async () => {
    tx = {
      v1Inquiry: { findUnique: jest.fn(), updateMany: jest.fn() },
      v1InquiryReply: { create: jest.fn() },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
    };
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1Inquiry: { findUnique: jest.fn() },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    };
    notifications = { emitNotification: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(AdminService);
    prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    tx.v1Inquiry.updateMany.mockResolvedValue({ count: 1 });
    // replyInquiry 마지막의 getInquiry 재조회
    prisma.v1Inquiry.findUnique.mockResolvedValue({
      ...makeGuestInquiryRow({ id: 'inquiry-1' }),
      body: '문의 본문',
      contact: null,
      replies: [],
    });
  });

  afterEach(() => jest.clearAllMocks());

  it('emits an inquiry_answered notification to the member who asked, carrying a reply preview', async () => {
    tx.v1Inquiry.findUnique.mockResolvedValue({
      id: 'inquiry-1',
      userId: 'asker-user-id',
      title: '환불 언제 되나요',
      status: 'received',
    });

    await service.replyInquiry(adminAuthUser, 'inquiry-1', { body: '3영업일 내에 처리됩니다.' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'asker-user-id',
      'inquiry_answered',
      'inquiry-1',
      '"환불 언제 되나요" 문의 답변: 3영업일 내에 처리됩니다.',
    );
  });

  it('does not notify for a guest inquiry (userId=null) — no account to deliver to', async () => {
    tx.v1Inquiry.findUnique.mockResolvedValue({
      id: 'inquiry-1',
      userId: null,
      title: '비회원 문의',
      status: 'received',
    });

    await service.replyInquiry(adminAuthUser, 'inquiry-1', { body: '메일로 회신드렸어요.' });

    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it('refuses to answer a purged inquiry — a new reply there would never be purged again', async () => {
    tx.v1Inquiry.findUnique.mockResolvedValue({ id: 'inquiry-1', userId: null, title: '파기', status: 'closed', purgedAt: new Date() });

    await expect(service.replyInquiry(adminAuthUser, 'inquiry-1', { body: '홍길동님 답변' })).rejects.toThrow(ConflictException);
    expect(tx.v1InquiryReply.create).not.toHaveBeenCalled();
  });

  it('rolls the reply back when a purge committed between the read and the status write', async () => {
    tx.v1Inquiry.findUnique.mockResolvedValue({ id: 'inquiry-1', userId: null, title: '비회원', status: 'closed', purgedAt: null });
    tx.v1Inquiry.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.replyInquiry(adminAuthUser, 'inquiry-1', { body: '답변' })).rejects.toThrow(ConflictException);
    expect(tx.v1Inquiry.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'inquiry-1', purgedAt: null } }));
  });

  it('does not notify when the inquiry does not exist (transaction throws before commit)', async () => {
    tx.v1Inquiry.findUnique.mockResolvedValue(null);

    await expect(
      service.replyInquiry(adminAuthUser, 'missing-inquiry', { body: '답변' }),
    ).rejects.toThrow(NotFoundException);
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });
});

describe('AdminService — updateInquiryReply', () => {
  const replyUpdatedAt = new Date('2026-07-15T00:00:00.000Z');
  let service: AdminService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1Inquiry: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    v1InquiryReply: { findUnique: jest.Mock; updateMany: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
  };

  beforeEach(async () => {
    tx = {
      v1InquiryReply: { findUnique: jest.fn(), updateMany: jest.fn() },
      v1AdminActionLog: { create: jest.fn() },
    };
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1Inquiry: { findUnique: jest.fn() },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(AdminService);
    prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
  });

  afterEach(() => jest.clearAllMocks());

  it('updates the reply body and re-fetches the inquiry', async () => {
    tx.v1InquiryReply.findUnique.mockResolvedValue({
      id: 'reply-1',
      inquiryId: 'inquiry-1',
      body: '기존 답변',
      updatedAt: replyUpdatedAt,
      inquiry: { purgedAt: null },
    });
    tx.v1InquiryReply.updateMany.mockResolvedValue({ count: 1 });
    prisma.v1Inquiry.findUnique.mockResolvedValue({
      ...makeGuestInquiryRow({ id: 'inquiry-1' }),
      body: '문의 본문',
      contact: null,
      replies: [],
    });

    const result = await service.updateInquiryReply(adminAuthUser, 'inquiry-1', 'reply-1', { body: '수정된 답변' });

    expect(tx.v1InquiryReply.updateMany).toHaveBeenCalledWith({
      where: { id: 'reply-1', updatedAt: replyUpdatedAt },
      data: { body: '수정된 답변' },
    });
    expect(tx.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ inquiryId: 'inquiry-1' });
  });

  it('refuses to edit a reply on a purged inquiry — it would overwrite the purge placeholder', async () => {
    tx.v1InquiryReply.findUnique.mockResolvedValue({
      id: 'reply-1',
      inquiryId: 'inquiry-1',
      body: '[보관 기간이 지나 파기된 답변]',
      updatedAt: replyUpdatedAt,
      inquiry: { purgedAt: new Date() },
    });

    await expect(
      service.updateInquiryReply(adminAuthUser, 'inquiry-1', 'reply-1', { body: '홍길동님 답변 복원' }),
    ).rejects.toThrow(ConflictException);
    expect(tx.v1InquiryReply.updateMany).not.toHaveBeenCalled();
  });

  it('writes nothing when the reply changed after it was read (a purge landed in between)', async () => {
    tx.v1InquiryReply.findUnique.mockResolvedValue({
      id: 'reply-1',
      inquiryId: 'inquiry-1',
      body: '기존 답변',
      updatedAt: replyUpdatedAt,
      inquiry: { purgedAt: null },
    });
    tx.v1InquiryReply.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.updateInquiryReply(adminAuthUser, 'inquiry-1', 'reply-1', { body: '수정된 답변' }),
    ).rejects.toThrow(ConflictException);
    expect(tx.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('throws NOT_FOUND when the reply does not exist', async () => {
    tx.v1InquiryReply.findUnique.mockResolvedValue(null);

    await expect(
      service.updateInquiryReply(adminAuthUser, 'inquiry-1', 'missing-reply', { body: '수정된 답변' }),
    ).rejects.toThrow(NotFoundException);
    expect(tx.v1InquiryReply.updateMany).not.toHaveBeenCalled();
  });

  it('throws NOT_FOUND when the reply belongs to a different inquiry (prevents cross-inquiry edits)', async () => {
    tx.v1InquiryReply.findUnique.mockResolvedValue({
      id: 'reply-1',
      inquiryId: 'some-other-inquiry',
      body: '기존 답변',
    });

    await expect(
      service.updateInquiryReply(adminAuthUser, 'inquiry-1', 'reply-1', { body: '수정된 답변' }),
    ).rejects.toThrow(NotFoundException);
    expect(tx.v1InquiryReply.updateMany).not.toHaveBeenCalled();
  });
});

describe('AdminService — changeInquiryStatus on a purged inquiry', () => {
  it('refuses with 409 before opening a transaction', async () => {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(activeAdminRecord) },
      v1Inquiry: { findUnique: jest.fn().mockResolvedValue({ id: 'inquiry-1', status: 'closed', purgedAt: new Date() }) },
      $transaction: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    await expect(
      module.get(AdminService).changeInquiryStatus(adminAuthUser, 'inquiry-1', { status: 'reviewing' }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
