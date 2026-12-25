import { V1ApiError, isTransientFailure } from '@/lib/api-client';
import { isAccessDeniedError } from '@/lib/access-denied-error';

export type DetailLoadError = {
  title: string;
  description: string;
  /** 다시 불러와도 같은 답이면 false — 화면은 재시도 대신 목록으로 돌아가는 길만 준다. */
  retryable: boolean;
};

/** 한 건(매치·팀매치) 상세를 못 불러왔을 때의 안내. `noun` 은 받침 없는 이름("매치", "팀매치")만 쓴다. */
export function describeDetailLoadError(error: unknown, noun: '매치' | '팀매치'): DetailLoadError {
  if (isAccessDeniedError(error)) {
    return {
      title: `이 ${noun}는 볼 수 없어요`,
      description: `이 ${noun}를 볼 수 있는 권한이 없어요. 로그인한 계정을 확인해 주세요.`,
      retryable: false,
    };
  }
  if (error instanceof V1ApiError && error.statusCode === 404) {
    return {
      title: `삭제됐거나 볼 수 없는 ${noun}예요`,
      description: `주최자가 지웠거나 공개를 멈췄을 수 있어요. 목록에서 다른 ${noun}를 찾아보세요.`,
      retryable: false,
    };
  }
  return {
    title: `${noun} 정보를 불러오지 못했어요`,
    description: isTransientFailure(error)
      ? `일시적으로 ${noun} 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.`
      : `${noun} 정보를 불러오지 못했어요. 목록으로 돌아가 다시 열어 주세요.`,
    retryable: isTransientFailure(error),
  };
}
