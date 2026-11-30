'use client';

import { Maximize2, Minimize2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatKstTime } from '@/lib/date-utils';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import styles from './scoreboard.module.css';
import { useFullscreen } from './use-board-env';

const KST_SECONDS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function kstTime(ms: number): string {
  return formatKstTime(new Date(ms).toISOString());
}

function pollLabel(pollMs: number): string {
  return pollMs % 60_000 === 0 ? `${pollMs / 60_000}분` : `${pollMs / 1000}초`;
}

export interface ScoreboardFrameProps {
  title: string;
  place: string | null;
  nowMs: number;
  footerNote: string | null;
  offline: boolean;
  lastSuccessAtMs: number | null;
  idle: boolean;
  /** 본문 판 */
  children: ReactNode;
  /** 판의 아래 줄(다음 일정 등) */
  zone: ReactNode;
  /** 띠. 있으면 아래 줄을 통째로 가리고 스크린 리더에서도 뺀다 */
  banner: ReactNode;
  /** 일정을 받는 주기. 바닥 줄 안내 문구에 쓴다 */
  pollMs?: number;
}

/** 16:9 무대를 머리 · 본문 · 띠 칸 · 바닥 네 칸으로 나눈다. 띠 자리(`role="status"`)는 늘 하나만 마운트돼 있다. */
export function ScoreboardFrame({
  title,
  place,
  nowMs,
  footerNote,
  offline,
  lastSuccessAtMs,
  idle,
  children,
  zone,
  banner,
  pollMs = SCOREBOARD_TIMING.livePollMs,
}: ScoreboardFrameProps) {
  const fullscreen = useFullscreen();
  const [buttonFocused, setButtonFocused] = useState(false);
  const hasBanner = banner !== null && banner !== undefined && banner !== false;
  const offlineNotice =
    lastSuccessAtMs === null
      ? '연결이 잠깐 끊겼어요 · 다시 연결하는 중'
      : `연결이 잠깐 끊겼어요 · 다시 연결하는 중 · 마지막 점수 ${kstTime(lastSuccessAtMs)}`;

  return (
    <main className={styles.root} data-sb-root data-idle={idle ? 'true' : 'false'}>
      <div className={styles.stage}>
        <header className={styles.head} data-sb-region="head">
          <h1 className={styles.title}>{title}</h1>
          {place === null ? null : <span className={styles.place}>{place}</span>}
          <div className={styles.headAside}>
            {fullscreen.supported ? (
              <button
                type="button"
                className={styles.fsButton}
                data-sb-fullscreen
                data-visible={!idle || buttonFocused ? 'true' : 'false'}
                onClick={fullscreen.toggle}
                onFocus={(event) => setButtonFocused(event.currentTarget.matches(':focus-visible'))}
                onBlur={() => setButtonFocused(false)}
              >
                {fullscreen.active ? (
                  <Minimize2 className={styles.fsIcon} aria-hidden="true" />
                ) : (
                  <Maximize2 className={styles.fsIcon} aria-hidden="true" />
                )}
                {fullscreen.active ? '전체 화면 끝내기' : '전체 화면'}
              </button>
            ) : null}
            {nowMs > 0 ? <span className={styles.now}>{`지금 ${kstTime(nowMs)}`}</span> : null}
          </div>
        </header>
        <div className={styles.body} data-sb-region="body" data-stale={offline ? 'true' : 'false'}>
          {children}
        </div>
        <div className={styles.zone} data-sb-region="zone">
          <div className={styles.zoneRow} aria-hidden={hasBanner ? 'true' : undefined}>
            {zone}
          </div>
          <div className={styles.bannerSlot} role="status">
            {banner}
          </div>
        </div>
        <footer className={styles.foot} data-sb-region="foot">
          {footerNote === null ? null : <p className={styles.footNote}>{footerNote}</p>}
          {offline ? (
            <p className={styles.offline}>{offlineNotice}</p>
          ) : lastSuccessAtMs === null ? null : (
            <p className={styles.sync}>
              <span className={styles.syncDot} aria-hidden="true" />
              {`${pollLabel(pollMs)}마다 새로 받아요 · ${KST_SECONDS.format(lastSuccessAtMs)}`}
            </p>
          )}
        </footer>
      </div>
    </main>
  );
}
