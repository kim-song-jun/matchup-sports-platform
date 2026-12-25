import { ScoreboardEmpty } from './scoreboard-empty';
import styles from './scoreboard.module.css';
import { ScoreboardThemeLock } from './scoreboard-theme-lock';

/** 로딩·404 처럼 판 없이 안내 한 줄만 무대 가운데 두는 화면. */
export function ScoreboardStageMessage({ kind }: { kind: 'private' | 'loading' }) {
  return (
    <main className={styles.root} data-sb-root data-idle="false">
      <ScoreboardThemeLock />
      <div className={styles.stage}>
        <div className={styles.stageMessage}>
          <ScoreboardEmpty kind={kind} scoreboardKind="tournament" />
        </div>
      </div>
    </main>
  );
}
