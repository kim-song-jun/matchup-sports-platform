'use client';

import { Maximize2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { SCOREBOARD_TIMING, tvGuide } from './scoreboard-constants';
import styles from './scoreboard.module.css';

/**
 * pending: 마운트 전 — 서버 HTML 과 첫 렌더에는 안내가 없다
 * card: 판 위를 덮은 안내 · collapsed: 안내를 접었지만 머리 줄 「전체 화면」 버튼을 계속 보여 준다 · closed: 끝
 */
export type FullscreenGatePhase = 'pending' | 'card' | 'collapsed' | 'closed';

const DISMISSED_KEY = 'teameet.scoreboard.fullscreenGate';

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch (error) {
    // 키오스크·사생활 보호 모드는 저장소 접근이 막힌다. 해제 표시를 못 읽으면 「해제 안 됨」으로 보고 안내를 다시 띄운다(15초 뒤 접힌다).
    console.warn('[scoreboard] 전체 화면 안내 해제 표시를 읽지 못했어요', error);
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.sessionStorage.setItem(DISMISSED_KEY, '1');
  } catch (error) {
    console.warn('[scoreboard] 전체 화면 안내 해제 표시를 저장하지 못했어요', error);
  }
}

/** 전체 화면 API 밖에서 이미 꽉 찬 화면인지 — PWA·키오스크의 display-mode, 또는 F11 처럼 창이 화면과 같은 크기. */
function alreadyFillsScreen(): boolean {
  if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: fullscreen)').matches) return true;
  const { width, height } = window.screen;
  return width > 0 && height > 0 && window.innerWidth >= width && window.innerHeight >= height;
}

export interface FullscreenGate {
  phase: FullscreenGatePhase;
  /** 사용자가 닫았거나 전체 화면에 들어갔다 — 같은 탭에서는 다시 뜨지 않는다 */
  dismiss: () => void;
}

/**
 * 처음 열 때의 전체 화면 안내 상태. 안내는 무인 TV 에서 점수를 가리면 안 되므로 같은 탭 재로드(배포 감지 새로고침 등)·
 * 이미 꽉 찬 화면에서는 뜨지 않고, 아무도 안 누르면 `fullscreenGateMs` 뒤 접힌다.
 */
export function useFullscreenGate({ supported, active, idle }: { supported: boolean; active: boolean; idle: boolean }): FullscreenGate {
  const [phase, setPhase] = useState<FullscreenGatePhase>('pending');
  const supportedRef = useRef(supported);
  supportedRef.current = supported;

  const dismiss = useCallback(() => {
    writeDismissed();
    setPhase('closed');
  }, []);

  useEffect(() => {
    setPhase(readDismissed() || active || alreadyFillsScreen() ? 'closed' : 'card');
    // 처음 한 번만 정한다 — 뒤의 `active` 변화는 아래 효과가 다룬다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (active) {
      writeDismissed();
      setPhase((current) => (current === 'pending' ? current : 'closed'));
    }
  }, [active]);

  useEffect(() => {
    if (phase !== 'card') return;
    const id = setTimeout(() => {
      writeDismissed();
      setPhase(supportedRef.current ? 'collapsed' : 'closed');
    }, SCOREBOARD_TIMING.fullscreenGateMs);
    return () => clearTimeout(id);
  }, [phase]);

  // 접힌 뒤 처음 사람 손길(마우스·키·터치)이 닿으면 머리 줄 버튼은 보통의 숨김 규칙으로 돌아간다.
  useEffect(() => {
    if (phase === 'collapsed' && !idle) setPhase('closed');
  }, [phase, idle]);

  return { phase, dismiss };
}

export interface ScoreboardFullscreenGateProps {
  gate: FullscreenGate;
  /** `document.fullscreenEnabled` — false 면 버튼 대신 TV 설정 안내를 보인다 */
  supported: boolean;
  /** 전체 화면을 요청한다. 브라우저가 거절하면 false */
  onEnter: () => Promise<boolean>;
}

export function ScoreboardFullscreenGate({ gate, supported, onEnter }: ScoreboardFullscreenGateProps) {
  if (gate.phase !== 'card') return null;
  return <GateDialog supported={supported} onEnter={onEnter} onDismiss={gate.dismiss} />;
}

/**
 * 브라우저는 사용자가 한 번 눌러야만 전체 화면을 허락해서(주소창은 웹페이지가 지울 수 없다) 그 한 번을 화면 가운데에 크게 둔다.
 * 판 위를 덮는 모달이라 포커스 가두기·Esc·포커스 복원은 공용 모달 훅이 맡는다.
 */
function GateDialog({ supported, onEnter, onDismiss }: { supported: boolean; onEnter: () => Promise<boolean>; onDismiss: () => void }) {
  const titleId = useId();
  const [refused, setRefused] = useState(false);
  const { dialogRef, initialFocusRef, onBackdropClick } = useModalA11y<HTMLButtonElement, HTMLDivElement>({
    open: true,
    onClose: onDismiss,
    closeOnBack: false,
  });
  const guide = tvGuide();

  async function enter() {
    setRefused(false);
    if (await onEnter()) onDismiss();
    else setRefused(true);
  }

  return (
    <div className={styles.fsGate} onClick={onBackdropClick}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={styles.fsGateCard}>
        {supported ? (
          <>
            <h2 id={titleId} className={styles.fsGateTitle}>
              TV 에 꽉 차게 띄울까요?
            </h2>
            <p className={styles.fsGateText}>한 번 누르면 주소창과 메뉴가 사라져요</p>
            <button ref={initialFocusRef} type="button" className={styles.fsGateAction} onClick={() => void enter()}>
              <Maximize2 className={styles.fsGateIcon} aria-hidden="true" />
              전체 화면으로 보기
            </button>
            {refused ? (
              <p role="alert" className={styles.fsGateText}>
                {guide.refused}
              </p>
            ) : (
              <p className={styles.fsGateText}>ESC 를 누르면 원래대로 돌아와요</p>
            )}
            <button type="button" className={styles.fsGateSkip} onClick={onDismiss}>
              이대로 볼게요
            </button>
          </>
        ) : (
          <>
            <h2 id={titleId} className={styles.fsGateTitle}>
              주소창 없이 크게 보려면
            </h2>
            <ol className={styles.fsGateSteps}>
              <li>{guide.desktopKey}</li>
              <li>{guide.mobile}</li>
            </ol>
            <button ref={initialFocusRef} type="button" className={styles.fsGateAction} onClick={onDismiss}>
              확인했어요
            </button>
          </>
        )}
      </div>
    </div>
  );
}
