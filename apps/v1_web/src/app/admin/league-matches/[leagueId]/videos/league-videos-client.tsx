'use client';

import { useId, useMemo, useState } from 'react';
import { Clapperboard, ExternalLink, Film, Search, Trash2 } from 'lucide-react';
import { AdminEmpty } from '@/components/admin/admin-empty';
import { AdminListSkeleton } from '@/components/admin/admin-skeleton';
import { AdminToasts, useAdminToast } from '@/components/admin/admin-toast';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { FixtureVideoAddForm } from '@/components/fixture-videos/fixture-video-add-form';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { formatAdminKstDateTime } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import {
  useCreateLeagueFixtureVideoLink,
  useDeleteLeagueFixtureVideo,
  useLeagueFixtureVideos,
  useUploadLeagueFixtureVideo,
  VIDEO_UPLOAD_EXTENSION_LABEL,
  VIDEO_UPLOAD_MAX_LABEL,
  type TournamentFixtureVideo,
  type TournamentVideoFixture,
} from '@/hooks/use-v1-fixture-videos';

/**
 * 리그 대진 경기 영상 관리 — 대회 운영 콘솔의 영상 화면(videos-page-client.tsx)의 리그
 * 어드민 판. 그 화면을 그대로 재사용하지 않는 이유: 대회 쪽은 tournament-ops 셸(역할
 * 컨텍스트·OpsPageHeader·_gate)에 결합돼 있는데 리그 운영은 어드민 셸에서 이루어진다.
 * 등록 폼(FixtureVideoAddForm)과 데이터 모양(TournamentVideoFixture)은 공유한다.
 * 권한은 서버(AdminContextService.getMutationAdmin)가 판정한다 — 이 라우트에 들어온
 * 어드민은 전부 등록·삭제할 수 있어 대회 화면의 canManage 분기가 없다.
 */

function fixtureLabel(fixture: TournamentVideoFixture): string {
  const home = fixture.homeTeamName ?? '미정';
  const away = fixture.awayTeamName ?? '미정';
  // round 는 서버가 만든 'N주차' 라벨 그대로다(리그는 조·차수 개념이 없다).
  return `${fixture.round} · ${home} vs ${away}`;
}

function videoTitle(video: TournamentFixtureVideo, index: number): string {
  return video.title?.trim() || `경기 영상 ${index + 1}`;
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function LeagueFixtureVideoCard({
  leagueId,
  fixture,
  canWrite,
  onToast,
  onDelete,
}: {
  leagueId: string;
  fixture: TournamentVideoFixture;
  canWrite: boolean;
  onToast: (message: string, variant?: 'success' | 'error') => void;
  onDelete: (fixture: TournamentVideoFixture, video: TournamentFixtureVideo) => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const createLink = useCreateLeagueFixtureVideoLink(leagueId);
  const upload = useUploadLeagueFixtureVideo(leagueId);

  return (
    <li className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] px-4 py-3 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] break-keep">
            {fixtureLabel(fixture)}
          </p>
          <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)] mt-0.5">
            {fixture.scheduledAt ? formatAdminKstDateTime(fixture.scheduledAt) : '일정 미정'} · 영상{' '}
            {fixture.videos.length}개
          </p>
        </div>
        {canWrite ? (
          <button
            type="button"
            onClick={() => setFormOpen((open) => !open)}
            aria-expanded={formOpen}
            className="shrink-0 inline-flex items-center gap-2 h-[44px] px-3 rounded-xl text-[length:var(--font-size-body-sm)] font-semibold bg-[var(--surface-soft)] text-[var(--text-body)] hover:bg-[var(--border)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Film size={16} aria-hidden="true" />
            {formOpen ? '닫기' : '영상 추가'}
          </button>
        ) : null}
      </div>

      {fixture.videos.length === 0 ? (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">아직 등록된 영상이 없어요.</p>
      ) : (
        <ul className="flex flex-col gap-2" role="list">
          {fixture.videos.map((video, index) => (
            <li key={video.id} className="tm-on-tint flex items-center gap-2 rounded-xl bg-[var(--surface-soft)] px-3 py-2">
              <span className="text-[var(--text-muted)] shrink-0" aria-hidden="true">
                {video.source === 'upload' ? <Clapperboard size={16} /> : <ExternalLink size={16} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[length:var(--font-size-body-sm)] text-[var(--text-strong)] truncate">
                  {videoTitle(video, index)}
                </span>
                {/* 출처는 아이콘만으로 구분하지 않는다 — 텍스트를 함께 둔다. */}
                <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate">
                  {video.source === 'upload' ? '업로드한 파일' : '외부 링크'} ·{' '}
                  {isSafeHttpUrl(video.url) ? (
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--blue700)] underline underline-offset-2 hover:text-[var(--blue800)]"
                    >
                      {video.url}
                    </a>
                  ) : (
                    video.url
                  )}
                </span>
              </span>
              {canWrite ? (
                <button
                  type="button"
                  onClick={() => onDelete(fixture, video)}
                  aria-label={`${videoTitle(video, index)} 삭제`}
                  className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl text-[var(--text-muted)] hover:text-[var(--red700)] hover:bg-[var(--red50)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canWrite && formOpen && (
        <FixtureVideoAddForm
          idPrefix={fixture.fixtureId}
          isPending={createLink.isPending || upload.isPending}
          submitLink={(payload) => createLink.mutateAsync({ fixtureId: fixture.fixtureId, ...payload })}
          submitFile={(payload) => upload.mutateAsync({ fixtureId: fixture.fixtureId, ...payload })}
          onDone={(message) => {
            setFormOpen(false);
            onToast(message);
          }}
          onError={(message) => onToast(message, 'error')}
        />
      )}
    </li>
  );
}

export default function LeagueVideosClient({ leagueId }: { leagueId: string }) {
  const filterId = useId();
  const canWrite = useAdminCanWrite();
  const videos = useLeagueFixtureVideos(leagueId);
  const remove = useDeleteLeagueFixtureVideo(leagueId);
  const { toasts, showToast } = useAdminToast();
  const { confirm, ConfirmModal } = useConfirm();
  const [query, setQuery] = useState('');
  const [onlyWithVideos, setOnlyWithVideos] = useState(false);
  const [roundFilter, setRoundFilter] = useState('ALL');

  const fixtures = useMemo(() => videos.data?.items ?? [], [videos.data]);
  const totalVideos = useMemo(() => fixtures.reduce((sum, fixture) => sum + fixture.videos.length, 0), [fixtures]);
  const roundOptions = useMemo(() => Array.from(new Set(fixtures.map((f) => f.round))), [fixtures]);
  const filteredFixtures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fixtures.filter((fixture) => {
      if (onlyWithVideos && fixture.videos.length === 0) return false;
      if (roundFilter !== 'ALL' && fixture.round !== roundFilter) return false;
      if (!q) return true;
      return (
        fixture.round.toLowerCase().includes(q) ||
        (fixture.homeTeamName ?? '').toLowerCase().includes(q) ||
        (fixture.awayTeamName ?? '').toLowerCase().includes(q) ||
        fixture.videos.some((v) => (v.title ?? '').toLowerCase().includes(q))
      );
    });
  }, [fixtures, onlyWithVideos, query, roundFilter]);

  async function handleDelete(fixture: TournamentVideoFixture, video: TournamentFixtureVideo) {
    if (!canWrite) return;
    const isUpload = video.source === 'upload';
    const ok = await confirm({
      title: '이 영상을 삭제할까요?',
      message: isUpload
        ? '업로드한 영상 파일도 서버에서 함께 지워져요. 되돌릴 수 없어요.'
        : '등록된 링크가 경기에서 사라져요. 되돌릴 수 없어요.',
      confirmLabel: '영상 삭제',
      tone: 'danger',
    });
    if (!ok) return;
    remove.mutate(
      { fixtureId: fixture.fixtureId, videoId: video.id },
      {
        onSuccess: () => showToast('영상을 삭제했어요.'),
        onError: (error) => showToast(extractErrorMessage(error, '영상을 삭제하지 못했어요.'), 'error'),
      },
    );
  }

  return (
    <div className="tm-content-enter">
      {!canWrite ? (
        <p role="status" className="mb-3 tm-text-label text-[var(--text-muted)]">
          조회 권한으로 접속했어요. 영상을 등록하거나 삭제하려면 쓰기 권한이 필요해요.
        </p>
      ) : null}
      <p className="mb-4 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
        외부 링크나 {VIDEO_UPLOAD_EXTENSION_LABEL.replaceAll(', ', '·')} 파일을 {VIDEO_UPLOAD_MAX_LABEL}까지 올려요.
      </p>

      {videos.isPending ? (
        <AdminListSkeleton />
      ) : videos.isError ? (
        <AdminEmpty
          title="영상 정보를 불러오지 못했어요"
          description={extractErrorMessage(videos.error, '잠시 후 다시 시도해 주세요.')}
          action={
            <button
              type="button"
              onClick={() => void videos.refetch()}
              className="h-[44px] px-4 rounded-xl bg-blue-500 text-white text-[length:var(--font-size-body-sm)] font-semibold hover:bg-blue-600 transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              다시 시도
            </button>
          }
        />
      ) : fixtures.length === 0 ? (
        <AdminEmpty
          icon={<Film size={40} />}
          title="아직 대진이 없어요"
          description="일정에서 대진을 만들면 여기에서 영상을 등록할 수 있어요."
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                aria-label="경기 또는 영상 검색"
                placeholder="팀·주차·영상 제목 검색"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] pl-9 pr-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            {roundOptions.length > 1 ? (
              <select
                id={`${filterId}-round`}
                aria-label="주차 필터"
                value={roundFilter}
                onChange={(event) => setRoundFilter(event.target.value)}
                className="h-[44px] w-auto shrink-0 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="ALL">전체 주차</option>
                {roundOptions.map((round) => (
                  <option key={round} value={round}>
                    {round}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              aria-pressed={onlyWithVideos}
              onClick={() => setOnlyWithVideos((prev) => !prev)}
              className="min-h-[44px] rounded-xl border border-[var(--border-strong)] px-3 tm-text-label font-medium text-[var(--text-strong)] transition-colors aria-pressed:border-blue-500 aria-pressed:bg-[var(--blue50)] aria-pressed:text-[var(--blue700)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              영상 있는 경기만
            </button>
          </div>
          <p className="mb-2 text-[length:var(--font-size-label)] text-[var(--text-muted)]" role="status">
            경기 {fixtures.length}개 · 등록된 영상 {totalVideos}개
          </p>
          {filteredFixtures.length === 0 ? (
            <p className="py-6 text-center tm-text-label text-[var(--text-muted)]">조건에 맞는 경기가 없어요.</p>
          ) : (
            <ul className="flex flex-col gap-2" role="list">
              {filteredFixtures.map((fixture) => (
                <LeagueFixtureVideoCard
                  key={fixture.fixtureId}
                  leagueId={leagueId}
                  fixture={fixture}
                  canWrite={canWrite}
                  onToast={showToast}
                  onDelete={handleDelete}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {ConfirmModal}
      <AdminToasts toasts={toasts} />
    </div>
  );
}
