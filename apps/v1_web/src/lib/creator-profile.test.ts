import { describe, expect, it } from 'vitest';
import { V1ApiError } from './api-client';
import { getCreatorProfilePrompt, profileEditHref } from './creator-profile';

describe('creator profile helpers', () => {
  it('turns missing fields into a user-facing prompt', () => {
    const error = new V1ApiError({
      status: 'error',
      statusCode: 422,
      code: 'PROFILE_COMPLETION_REQUIRED',
      message: 'profile required',
      details: { missingFields: ['realName', 'phone'] },
      timestamp: '2026-07-16T00:00:00.000Z',
    });

    expect(getCreatorProfilePrompt(error, '매치')).toBe('매치를 만들려면 이름, 휴대폰 번호를 입력해 주세요. 프로필을 수정할까요?');
  });

  it('picks 을/를 from the last character of the resource and of the missing field', () => {
    const missing = (...missingFields: string[]) =>
      new V1ApiError({
        status: 'error',
        statusCode: 422,
        code: 'PROFILE_COMPLETION_REQUIRED',
        message: 'profile required',
        details: { missingFields },
        timestamp: '2026-07-16T00:00:00.000Z',
      });

    expect(getCreatorProfilePrompt(missing('realName'), '팀')).toBe('팀을 만들려면 이름을 입력해 주세요. 프로필을 수정할까요?');
    expect(getCreatorProfilePrompt(missing('gender'), '팀매치')).toBe('팀매치를 만들려면 성별을 입력해 주세요. 프로필을 수정할까요?');
    expect(getCreatorProfilePrompt(missing(), '매치')).toBe('매치를 만들려면 프로필 정보를 입력해 주세요. 프로필을 수정할까요?');
  });

  it('ignores unrelated failures and rejects external return routes', () => {
    expect(getCreatorProfilePrompt(new Error('network'), '팀')).toBeNull();
    expect(profileEditHref('//evil.example')).toBe('/my/profile/edit?returnTo=%2Fmy');
  });
});