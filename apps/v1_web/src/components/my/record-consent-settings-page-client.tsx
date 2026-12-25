'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { useV1RecordConsent, useV1Tournament, useV1UpdateRecordConsent } from '@/hooks/use-v1-api';
import { formatTournamentDateTimeLong } from '@/lib/date-utils';
import { ErrorState } from '@/components/v1-ui/primitives';
import { RECORD_CONSENT_POLICY_HASH } from '@/lib/record-consent';
import { RecordConsentFirstAnswer } from './record-consent-first-answer';

// F2: 이 문자열이 바뀌면(정책 개정) 기존 GRANTED 동의는 재동의를 요구해야 한다는 뜻이지만,
// 지금은 v1 최초 버전이라 상수 하나로 고정한다 — 서버는 이 값을 그대로
// V1UserRecordConsent.policyHash에 저장할 뿐 검증하지 않는다(신뢰 경계는 프론트가 아니라
// "무엇에 동의했는지" 감사 로그 목적).
// 정책 해시는 홈 넛지 배너(Task 154 P0-3)와 공유한다 -- 두 곳이 다른 값을 보내면
// 같은 동의가 서로 다른 문구에 동의한 것으로 기록된다.

/**
 * 알림에서 온 사람에게만 뜨는 맥락 배너 (Task 154 P0-6, 사용자 선택 A안).
 *
 * 이 설정 화면은 원래 맥락 없는 토글이다. 대회 명단에 올라 알림을 받고 들어온 사람에게
 * "왜 지금 이걸 보고 있는지" 를 설명해 주지 않으면 그냥 나가버린다 -- 그래서 알림
 * 딥링크가 실어 보낸 대회를 여기서 이름으로 되돌려 준다.
 *
 * 설정 메뉴로 직접 들어온 사람에게는 아무것도 렌더하지 않는다(파라미터가 없다).
 * 대회 조회가 실패하거나 아직 로딩 중이면 이름 없이 "대회 명단" 으로만 말한다 --
 * 배너가 사라졌다 나타나면 그 아래 토글 위치가 흔들려 오탭을 유발한다.
 */
function RecordConsentTournamentContext() {
  const params = useSearchParams();
  const tournamentId = params.get('tournamentId') ?? '';
  const fromTournament = Boolean(tournamentId);
  const tournament = useV1Tournament(fromTournament ? tournamentId : '');
  if (!fromTournament) return null;
  const title = tournament.data?.title;
  return (
    <Card pad={16} style={{ marginBottom: 8, background: 'var(--blue-soft)' }}>
      <div className="tm-text-label" style={{ color: 'var(--blue700)' }}>
        {title ? `"${title}" 명단에 올랐어요` : '대회 명단에 올랐어요'}
      </div>
      <div className="tm-text-caption" style={{ marginTop: 4, color: 'var(--blue700)' }}>
        공개를 켜면 이 대회 기록이 프로필에 표시돼요. 켜지 않으면 나에게만 보여요.
      </div>
    </Card>
  );
}

export function RecordConsentSettingsPageClient() {
  const consent = useV1RecordConsent();
  const update = useV1UpdateRecordConsent();
  const [toggleError, setToggleError] = useState(false);

  // 성공 분기만 자기 `.tm-desktop-page-head` 를 그리므로 셸의 데스크톱 헤더를 끈다(알림 설정과 같은 R3 패턴).
  // 로딩·에러는 테이블 기본값(desktopHead:true)의 셸 헤더를 그대로 쓴다.
  useShellOverride({ desktopHead: consent.isError || consent.isLoading || !consent.data ? undefined : false });

  if (consent.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void consent.refetch()} />
      </div>
    );
  }

  // 응답이 오기 전에는 토글을 그리지 않는다 -- 처음 답하는 화면으로 바뀔 사람에게 OFF 토글이 먼저
  // 깜빡였다가 사라지게 된다.
  if (consent.isLoading) {
    return (
      <div className="tm-my-shell">
        <div className="tm-skeleton" style={{ height: 96, borderRadius: 'var(--radius-control)' }} />
      </div>
    );
  }

  const granted = Boolean(consent.data?.granted);
  const answer = (nextGranted: boolean) => {
    setToggleError(false);
    update.mutate(
      { granted: nextGranted, policyHash: RECORD_CONSENT_POLICY_HASH },
      { onError: () => setToggleError(true) },
    );
  };
  const toggle = () => answer(!granted);
  // 아직 한 번도 답하지 않았고 공개를 기다리는 기록이 있으면 토글 대신 "무엇이 공개되는지 보고 답하는"
  // 화면이다. 기록이 없으면 보여 줄 게 없으니 예전 토글 화면 그대로다.
  const pendingCount = consent.data?.pendingRecordCount ?? 0;
  const firstAnswer = consent.data?.hasResponded === false && pendingCount > 0;

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref="/my/settings">
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">경기 기록 공개</h1>
          </div>
          <RecordConsentTournamentContext />
          {firstAnswer ? (
            <RecordConsentFirstAnswer
              pendingCount={pendingCount}
              saving={update.isPending}
              error={toggleError}
              onAnswer={answer}
            />
          ) : (
            <>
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
                    disabled={consent.isLoading || update.isPending}
                    role="switch"
                    aria-checked={granted}
                    aria-label="경기 기록 공개"
                    style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="tm-text-body">경기 기록 공개</div>
                      <div className="tm-text-caption" style={{ marginTop: 3 }}>
                        {update.isPending
                          ? '저장하는 중이에요…'
                          : granted
                            ? `공개 중${consent.data?.effectiveAt ? ` · ${formatTournamentDateTimeLong(consent.data.effectiveAt)}부터` : ''}`
                            : '지금은 비공개예요.'}
                      </div>
                    </div>
                    <span className={`tm-toggle ${granted ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
                  </button>
                </div>
                {/* 각주는 **무엇이** 공개되는지와 켜기·끄기의 영향을 말한다. 현재 상태는 스위치 행이,
                    "왜 지금 이 화면인지"는 대회 맥락 배너가 맡는다 — 같은 말을 반복하지 않는다. */}
                <div className="tm-text-caption tm-my-settings-footnote">
                  {/* 소급 공개("지난 경기도 함께")는 켜기 전에 반드시 알아야 하는 조건(사용자 명시 결정)이다. */}
                  출전·득점·도움·경고·퇴장·MVP가 프로필에 보여요.
                  내 계정이 라인업에 있는 경기만, 지난 경기도 함께예요. 팀 명예의 전당의 참석 횟수도 이 설정을 따라요.
                  끄면 바로 비공개예요.
                </div>
              </section>
            </>
          )}
        </div>
      </div>
  );
}
