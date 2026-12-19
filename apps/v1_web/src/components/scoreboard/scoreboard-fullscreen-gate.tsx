'use client';

import { Maximize2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { SCOREBOARD_TV_GUIDE } from './scoreboard-constants';
import styles from './scoreboard.module.css';

export interface ScoreboardFullscreenGateProps {
  /** `document.fullscreenEnabled` — false 면 버튼 대신 TV 설정 안내를 보인다 */
  supported: boolean;
  active: boolean;
  onEnter: () => void;
}

const noopSubscribe = () => () => {};

/**
 * 처음 열 때 판 위에 한 번 뜨는 전체 화면 안내. 브라우저는 사용자가 한 번 눌러야만 전체 화면을 허락해서
 * (주소창은 웹페이지가 지울 수 없다) 그 한 번을 화면 가운데에 크게 둔다. 눌러도, 닫아도, 전체 화면이 켜져도 다시 뜨지 않는다.
 */
export function ScoreboardFullscreenGate({ supported, active, onEnter }: ScoreboardFullscreenGateProps) {
  // 서버 HTML 에는 `supported` 가 늘 false 라 안내가 먼저 깜빡이지 않게 마운트 뒤에만 그린다.
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const [dismissed, setDismissed] = useState(false);
  const titleId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const open = mounted && !dismissed && !active;

  useEffect(() => {
    if (active) setDismissed(true);
  }, [active]);

  useEffect(() => {
    if (!open) return;
    primaryRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDismissed(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <section className={styles.fsGate} aria-labelledby={titleId}>
      <div className={styles.fsGateCard}>
        {supported ? (
          <>
            <h2 id={titleId} className={styles.fsGateTitle}>
              TV 에 꽉 차게 띄울까요?
            </h2>
            <p className={styles.fsGateText}>한 번 누르면 주소창과 메뉴가 사라져요</p>
            <button
              ref={primaryRef}
              type="button"
              className={styles.fsGateAction}
              onClick={() => {
                setDismissed(true);
                onEnter();
              }}
            >
              <Maximize2 className={styles.fsGateIcon} aria-hidden="true" />
              전체 화면으로 보기
            </button>
            <p className={styles.fsGateText}>ESC 를 누르면 원래대로 돌아와요</p>
            <button type="button" className={styles.fsGateSkip} onClick={() => setDismissed(true)}>
              이대로 볼게요
            </button>
          </>
        ) : (
          <>
            <h2 id={titleId} className={styles.fsGateTitle}>
              주소창 없이 크게 보려면
            </h2>
            <ol className={styles.fsGateSteps}>
              <li>{SCOREBOARD_TV_GUIDE.desktopKey}</li>
              <li>{SCOREBOARD_TV_GUIDE.mobile}</li>
            </ol>
            <button ref={primaryRef} type="button" className={styles.fsGateAction} onClick={() => setDismissed(true)}>
              확인했어요
            </button>
          </>
        )}
      </div>
    </section>
  );
}
