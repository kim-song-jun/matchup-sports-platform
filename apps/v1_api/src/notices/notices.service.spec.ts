import { NoticesService } from './notices.service';

describe('NoticesService.list', () => {
  it('공개된 공지를 개수 제한 없이 모두 읽는다', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await new NoticesService({ v1Notice: { findMany } } as never).list();

    expect(findMany.mock.calls[0][0]).not.toHaveProperty('take');
    expect(findMany.mock.calls[0][0].where).toEqual({ status: 'published', audience: 'public', category: { not: '고정' } });
  });
});
