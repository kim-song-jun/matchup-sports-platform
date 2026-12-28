import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, V1NoticeAudience } from '@prisma/client';
import { withImageDimensions } from '../content/rich-content';
import { PrismaService } from '../prisma/prisma.service';
import { readUploadImageDimensions } from '../uploads/uploads.service';
import type { NoticesQueryDto } from './dto/notices-query.dto';

type PublicNotice = {
  noticeId: string;
  audience: V1NoticeAudience;
  category: string;
  title: string;
  body: string;
  content: Prisma.JsonValue | null;
  contentVersion: number;
  publishedAt: Date | null;
  updatedAt?: Date;
};

@Injectable()
export class NoticesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: NoticesQueryDto = {}): Promise<{
    notices: PublicNotice[];
    pageInfo: { hasNextPage: false; nextCursor: null };
  }> {
    const notices = await this.prisma.v1Notice.findMany({
      where: {
        status: 'published',
        audience: 'public',
        category: query.category ?? { not: '고정' },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      // ponytail: 「전체」는 전부 보여 준다(운영자가 쓰는 글이라 적다). 수백 건이 되면 커서 페이지를 붙인다.
      select: {
        id: true,
        audience: true,
        category: true,
        title: true,
        body: true,
        contentJson: true,
        contentVersion: true,
        publishedAt: true,
      },
    });

    return {
      notices: notices.map((notice) => ({
        noticeId: notice.id,
        audience: notice.audience,
        category: notice.category,
        title: notice.title,
        body: notice.body,
        content: notice.contentJson,
        contentVersion: notice.contentVersion,
        publishedAt: notice.publishedAt,
      })),
      pageInfo: {
        hasNextPage: false,
        nextCursor: null,
      },
    };
  }

  async detail(noticeId: string): Promise<{ notice: PublicNotice }> {
    const notice = await this.prisma.v1Notice.findFirst({
      where: {
        id: noticeId,
        status: 'published',
        audience: 'public',
        category: { not: '고정' },
      },
      select: {
        id: true,
        audience: true,
        category: true,
        title: true,
        body: true,
        contentJson: true,
        contentVersion: true,
        publishedAt: true,
        updatedAt: true,
      },
    });

    if (!notice) {
      throw new NotFoundException('공지를 찾을 수 없어요.');
    }

    return {
      notice: {
        noticeId: notice.id,
        audience: notice.audience,
        category: notice.category,
        title: notice.title,
        body: notice.body,
        content: await withImageDimensions(notice.contentJson, readUploadImageDimensions),
        contentVersion: notice.contentVersion,
        publishedAt: notice.publishedAt,
        updatedAt: notice.updatedAt,
      },
    };
  }
}
