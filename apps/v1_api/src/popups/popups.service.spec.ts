import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { UploadsService } from '../uploads/uploads.service';
import { PopupsService } from './popups.service';

describe('PopupsService', () => {
  it('selects the newest active popup targeting the requested screen', async () => {
    const publishedAt = new Date('2026-07-18T00:00:00.000Z');
    const prisma = {
      v1Popup: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'popup-1',
          title: '매치 안내',
          body: '매치 화면 공지',
          targetScreens: ['matches', 'teams'],
          targetPaths: [],
          linkUrl: '/matches',
          linkLabel: '매치 보기',
          publishedAt,
        }),
      },
    };
    const service = new PopupsService(prisma as never);

    await expect(service.findActive('matches')).resolves.toEqual({
      popupId: 'popup-1',
      title: '매치 안내',
      body: '매치 화면 공지',
      targetScreens: ['matches', 'teams'],
      targetPaths: [],
      linkUrl: '/matches',
      linkLabel: '매치 보기',
      publishedAt,
    });
    expect(prisma.v1Popup.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: 'published',
        audience: 'public',
        targetScreens: { has: 'matches' },
      }),
    }));
  });

  it('prefers an exact path popup over the broader screen popup', async () => {
    const exact = {
      id: 'popup-exact',
      title: '대회 상세 안내',
      body: '이 대회에만 노출',
      contentJson: null,
      contentVersion: 1,
      targetScreens: [],
      targetPaths: ['/tournaments/tournament-1'],
      linkUrl: null,
      linkLabel: null,
      publishedAt: new Date('2026-08-04T00:00:00.000Z'),
    };
    const prisma = { v1Popup: { findFirst: jest.fn().mockResolvedValue(exact) } };
    const service = new PopupsService(prisma as never);

    await expect(service.findActive('tournaments', '/tournaments/tournament-1')).resolves.toEqual({
      popupId: exact.id,
      title: exact.title,
      body: exact.body,
      content: exact.contentJson,
      contentVersion: exact.contentVersion,
      targetScreens: exact.targetScreens,
      targetPaths: exact.targetPaths,
      linkUrl: null,
      linkLabel: null,
      publishedAt: exact.publishedAt,
    });
    expect(prisma.v1Popup.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.v1Popup.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ targetPaths: { has: '/tournaments/tournament-1' } }),
    }));
  });

  it('returns null when no popup targets the screen in the active window', async () => {
    const prisma = { v1Popup: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new PopupsService(prisma as never);

    await expect(service.findActive('league_matches')).resolves.toBeNull();
  });

  describe('본문 그림 크기', () => {
    const originalUploadBase = UploadsService.UPLOAD_BASE;
    let tempDir: string;

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teameet-popup-dimensions-'));
      Object.defineProperty(UploadsService, 'UPLOAD_BASE', { configurable: true, value: tempDir });
    });

    afterEach(async () => {
      Object.defineProperty(UploadsService, 'UPLOAD_BASE', { configurable: true, value: originalUploadBase });
      await fs.rm(tempDir, { recursive: true, force: true });
    });

    it('크기 없이 저장된 그림에 파일의 실제 크기를 실어 보낸다', async () => {
      const assetId = '11111111-1111-4111-8111-111111111111';
      await fs.mkdir(path.join(tempDir, '2026', '11'), { recursive: true });
      await fs.copyFile(
        path.join(__dirname, '../../test/fixtures/images/portrait-40x50.jpg'),
        path.join(tempDir, '2026', '11', `${assetId}.jpg`),
      );
      const image = { type: 'image', attrs: { assetId, src: `/uploads/2026/11/${assetId}.jpg`, alt: '마감임박' } };
      const prisma = {
        v1Popup: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'popup-legacy-image',
            title: '마감임박',
            body: '[이미지: 마감임박]',
            contentJson: { type: 'doc', content: [image] },
            contentVersion: 1,
            targetScreens: ['tournaments'],
            targetPaths: [],
            linkUrl: null,
            linkLabel: null,
            publishedAt: null,
          }),
        },
      };

      const popup = await new PopupsService(prisma as never).findActive('tournaments');

      expect(popup?.content).toEqual({ type: 'doc', content: [{ ...image, attrs: { ...image.attrs, width: 40, height: 50 } }] });
    });
  });
});
