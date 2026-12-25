'use client';

import { useState } from 'react';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { useV1TournamentRealNameVisibility, useV1UpdateTournamentRealNameVisibility } from '@/hooks/use-v1-api';
import { ErrorState } from '@/components/v1-ui/primitives';
import { ToggleStateLabel } from './toggle-state-label';

/**
 * 대회 경기 기록 실명 표시 토글 (2026-08-18 사용자 결정) -- `RecordConsentSettingsPageClient`
 * 바로 위와 같은 화면 구조를 재사용하되, "동의"가 아니라 표시 선호도 스위치라 policyHash가
 * 없고 소급 공개 경고 문구도 없다(대회 신청 때마다 다시 묻지 않고 언제든 여기서 끌 수 있다는
 * 점만 알리면 된다). 프로필에서 한 번 켜면 계속 적용된다는 게 이 정책의 핵심이라, 문구가 그
 * 사실을 분명히 전달해야 한다.
 *
 * 대회 신청 흐름과의 관계 (2026-08-18 업데이트 -- 위 문단이 예전 사실을 담고 있었다):
 * `tournament_privacy`(필수, 이름 등 수집·이용)와는 별개로, `tournament_record_disclosure`
 * (선택, 신설 정책)에 대회 신청 화면에서 동의하면 이 화면을 거치지 않고도 서버가 이 토글을
 * true로 켠다(`tournament-registrations.service.ts` submit() 참고, 이미 true거나 프로필
 * row가 없으면 조용히 no-op). 즉 "대회 신청 때마다 다시 묻지 않는다"는 이 화면의 스위치
 * 자체는 여전히 유효하지만, 신청 화면의 선택 동의 체크박스가 이 화면 밖에서 이 값을 켜는
 * 두 번째 진입점이 됐다 -- 이 화면은 "언제든 끌 수 있는" 유일한 진입점 역할은 그대로 유지.
 *
 */
export function TournamentRealNameVisibilitySettingsPageClient() {
  const visibility = useV1TournamentRealNameVisibility();
  const update = useV1UpdateTournamentRealNameVisibility();
  // 에러 분기는 셸 헤더가 유일한 헤더라 그대로 두고, 나머지는 자기 `.tm-desktop-page-head` 를 그리므로 셸 헤더를 끈다(알림 설정과 같은 R3 패턴).
  useShellOverride({ desktopHead: visibility.isError ? undefined : false });
  const [toggleError, setToggleError] = useState(false);

  if (visibility.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void visibility.refetch()} />
      </div>
    );
  }

  const visible = Boolean(visibility.data?.visible);
  const toggle = () => {
    setToggleError(false);
    update.mutate({ visible: !visible }, { onError: () => setToggleError(true) });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">대회 기록 실명 표시</h1>
          </div>
          <section>
            <div className="tm-my-section-label">공개</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggle}
                type="button"
                disabled={visibility.isLoading || update.isPending}
                role="switch"
                aria-checked={visible}
                aria-label="대회 기록 실명 표시"
                style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">대회 기록 실명 표시</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {update.isPending
                      ? '저장하는 중이에요…'
                      : visible
                        ? '끄면 닉네임으로 바뀌어요.'
                        : '지금은 닉네임으로 표시돼요. 켜면 실명으로 바뀌어요.'}
                  </div>
                </div>
                <ToggleStateLabel on={visible} />
                <span className={`tm-toggle ${visible ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
            </div>
            {/* "끄면 닉네임으로 표시"는 위 토글 서브텍스트가 이미 상태로 말한다(alpha 감사,
                2026-09-26) -- 여기서는 범위(어디에 붙는 이름인지)와 제약(언제 다시 안 묻는지)만. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              대회 라인업·득점자·MVP 이름이에요. 한 번 켜면 계속 적용돼요.
            </div>
          </section>
        </div>
      </div>
  );
}
