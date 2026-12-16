import { EmptyState } from '@/components/v1-ui/primitives';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import type { V1TournamentFixture } from '@/types/api';

/**
 * 순위표에서 팀을 펼쳤을 때 그 행 아래에 붙는 상세 — 그 팀이 이 조에서 치른/치를
 * 경기 목록이다. 오너 지시("클릭했을 때 팀 전적 페이지로 넘어가는 것보다 하단에
 * 상세를 보여주는 게 낫다")대로 화면 전환 없이 순위 맥락을 유지한 채 보여준다.
 *
 * 이미 받아 둔 `fixtures` 만 쓰므로 추가 네트워크 요청이 없다.
 *
 * 매칭은 teamId로 한다. 참가팀 공개 정책 통일(fix/v1-publish) 이후 모집 중엔
 * teamId가 null이라 여러 비공개 팀이 서로 같은 "팀"으로 잘못 묶일 수 있지만,
 * 호출부(TournamentStandingsTable)가 teamName===null(비공개)인 행에는 애초에
 * 펼침 버튼 자체를 렌더하지 않으므로(정적 행으로 대체) 이 컴포넌트는 실제로는
 * teamId가 항상 채워진 상태로만 호출된다. 그래도 그 호출부 불변조건이 나중에
 * 깨지는 경우까지 방어하기 위해 teamId===null이면 매칭을 아예 시도하지 않고
 * "배정된 경기 없음"으로 안전하게 떨어뜨린다(여러 비공개 팀을 서로 같은 팀으로
 * 잘못 묶어 보여주는 것보다, 상세를 못 보여주는 쪽이 훨씬 안전한 실패 모드다).
 */
export function TeamFixturesDetail({ teamId, fixtures }: { teamId: string | null; fixtures: V1TournamentFixture[] }) {
  const mine =
    teamId === null
      ? []
      : fixtures
          .filter((f) => f.homeTeamId === teamId || f.awayTeamId === teamId)
          .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''));

  if (mine.length === 0) {
    return (
      <EmptyState
        title="이 조에서 배정된 경기가 아직 없어요"
        sub="대진이 확정되면 이 팀의 경기가 여기에 표시돼요."
      />
    );
  }

  return (
    <ul style={{ display: 'flex', flexDirection: 'column', gap: 8, listStyle: 'none', margin: 0, padding: '8px 0 0' }}>
      {mine.map((f) => {
        const isHome = f.homeTeamId === teamId;
        const opponent = (isHome ? f.awayTeamName : f.homeTeamName) ?? '비공개';
        const scored = f.result ? (isHome ? f.result.homeScore : f.result.awayScore) : null;
        const conceded = f.result ? (isHome ? f.result.awayScore : f.result.homeScore) : null;
        const outcome =
          scored === null || conceded === null ? null : scored > conceded ? '승' : scored < conceded ? '패' : '무';
        return (
          <li
            key={f.id}
            className="tm-on-tint"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 'var(--radius-field)',
              background: outcome === '승' ? 'var(--blue50)' : outcome === '패' ? 'var(--red50)' : 'var(--surface-soft)',
              fontSize: 'var(--font-size-caption)',
            }}
          >
            <span style={{ color: 'var(--text-caption)', minWidth: 26 }}>{isHome ? '홈' : '원정'}</span>
            <span style={{ color: 'var(--text-strong)', fontWeight: 600, flex: 1, minWidth: 0 }}>{opponent}</span>
            {outcome ? (
              <span className="tab-num" style={{ color: outcome === '승' ? 'var(--blue700)' : outcome === '패' ? 'var(--red700)' : 'var(--text-body)', fontWeight: 700 }}>
                {outcome} {scored}-{conceded}
              </span>
            ) : (
              <span style={{ color: 'var(--text-caption)' }}>
                {formatTournamentDateTimeShort(f.scheduledAt) ?? '시간 미정'}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
