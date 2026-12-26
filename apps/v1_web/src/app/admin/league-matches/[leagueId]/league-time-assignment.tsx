'use client';

import { useId, useState, type ReactNode, type FormEvent } from 'react';
import { useAdminPageActionItems } from '@/components/admin';
import { STICKY_BELOW_ADMIN_TABS } from '@/components/admin/admin-tab-nav';
import { CompetitionFieldPicker } from '@/components/admin/competition-field-picker';
import { Clock3 } from 'lucide-react';
import { BracketInspectorDrawer } from '@/components/admin/bracket-canvas/bracket-inspector-drawer';
import { Button } from '@/components/v1-ui/button';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ErrorState } from '@/components/v1-ui/primitives';
import { MD_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useCreateFixtureScheduleTime, useFixtureScheduleTimes } from '@/hooks/use-fixture-schedule-times';
import { useV1UpdateLeagueFixture } from '@/hooks/admin/use-v1-admin-leagues';
import { assignmentTimes, instant } from '@/lib/fixture-assignment';
import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import { isUnsetPlace } from '@/lib/place';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1LeagueFixture } from '@/types/league-match';

const startsAtInstant = (fixture: V1LeagueFixture, time: string) => fixture.startAt !== null && instant(fixture.startAt) === time;

export function LeagueTimeAssignment({ leagueId, fixtures, canWrite, fixtureName, refresh, showToast, onEditCourt, children }: {
  onEditCourt?: (fixture: V1LeagueFixture) => void;
  children?: ReactNode; leagueId: string; fixtures: readonly V1LeagueFixture[]; canWrite: boolean;
  fixtureName: (fixture: V1LeagueFixture) => string;
  refresh: () => Promise<{ isError: boolean }>;
  showToast: (message: string, variant?: 'success' | 'error') => void;
}) {
  const id = useId();
  const { confirm, ConfirmModal } = useConfirm();
  const wide = useMediaQuery('(min-width: 1440px)');
  // 768 이상은 도구 버튼을 펼쳐 두고, 폰은 같은 도구를 「설정」 패널 항목으로 올린다.
  const expanded = useMediaQuery(MD_UP_MEDIA_QUERY);
  const [open, setOpen] = useState(false);
  const [courtId, setCourtId] = useState('');
  const [courtOpen, setCourtOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const times = useFixtureScheduleTimes(leagueId, 'league-matches');
  const create = useCreateFixtureScheduleTime(leagueId, 'league-matches');
  const update = useV1UpdateLeagueFixture(leagueId);
  const busy = saving || create.isPending;
  const choices = assignmentTimes(fixtures.map(f => ({ scheduledAt: f.startAt })), times.data?.items ?? []);
  const unavailable = times.isPending || times.isError;
  const [onlyUnassignedCourt, setOnlyUnassignedCourt] = useState(false);
  const tools = [
    {
      key: 'time-assign',
      label: '시간 배정',
      description: '시간을 등록하고 경기를 골라 넣어요.',
      active: open,
      toggle: () => { setOpen(value => !value); setCourtOpen(false); },
    },
    ...(onEditCourt
      ? [{
          key: 'court-assign',
          label: '구장 배정',
          description: '경기마다 구장을 정해요.',
          active: courtOpen,
          toggle: () => { setCourtOpen(value => !value); setOpen(false); setError(null); },
        }]
      : []),
  ];
  useAdminPageActionItems(
    'league-time-tools',
    !expanded && fixtures.length > 0
      ? tools.map(tool => ({
          key: tool.key,
          label: tool.label,
          description: tool.description,
          groupLabel: '일정 도구',
          disabled: busy,
          disabledReason: busy ? '저장이 끝나면 바꿀 수 있어요' : undefined,
          onSelect: () => { if (!tool.active) tool.toggle(); },
        }))
      : [],
  );
  if (fixtures.length === 0) return <div className="min-w-0">{children}</div>;
  const close = () => { if (!busy) setOpen(false); };
  const confirmOverlap = (conflict: V1LeagueFixture) => confirm({ title: '시간·구장이 겹쳐요', confirmLabel: '그대로 배정',
    message: `${fixtureName(conflict)} 경기와 시간·구장이 겹쳐요. 그대로 배정할까요?` });
  async function add(event: FormEvent) {
    event.preventDefault();
    if (!canWrite || busy || unavailable) return;
    setError(null);
    const value = kstDatetimeLocalToIso(draft);
    if (!value) { setError('날짜와 시간을 확인해 주세요.'); return; }
    if (choices.includes(value)) { setError('이미 등록된 시간이에요.'); return; }
    try { await create.mutateAsync(value); setDraft(''); showToast('시간을 등록했어요.', 'success'); }
    catch (err) { setError(extractOperatorErrorMessage(err, '시간을 등록하지 못했어요.')); }
  }
  async function assignBatch(startsAt: string, selected: V1LeagueFixture[]) {
    if (!canWrite || busy || unavailable || selected.length === 0) return;
    const selectedIds = new Set(selected.map(row => row.teamMatchId));
    const others = fixtures.filter(row => !selectedIds.has(row.teamMatchId));
    for (const fixture of selected) {
      if (fixture.status === 'cancelled') continue;
      const conflict = others.find(row => row.status !== 'cancelled' &&
        startsAtInstant(row, instant(startsAt)) && (fixture.fieldId ? row.fieldId === fixture.fieldId :
          !row.fieldId && fixture.placeName && fixture.placeName !== '장소 미정' && fixture.placeName === row.placeName && fixture.placeAddress === row.placeAddress));
      if (conflict && !await confirmOverlap(conflict)) return;
      if (conflict) break;
    }
    setError(null); setSaving(true);
    const saved = new Set<string>();
    const failures: string[] = [];
    try {
      for (const fixture of selected) {
        try {
          await update.mutateAsync({ teamMatchId: fixture.teamMatchId, body: { startsAt } });
          saved.add(fixture.teamMatchId);
        } catch (err) {
          failures.push(extractOperatorErrorMessage(err, '시간 배정을 저장하지 못했어요.'));
        }
      }
      setSelections(prev => ({
        ...prev,
        [startsAt]: (prev[startsAt] ?? []).filter(selectedId => !saved.has(selectedId)),
      }));
      if (saved.size > 0) {
        const result = await refresh();
        if (failures.length || result.isError) {
          setError([
            ...failures,
            ...(result.isError ? ['배정은 저장됐지만 최신 대진을 불러오지 못했어요. 다시 불러와 확인해 주세요.'] : []),
          ].join(' '));
          return;
        }
        showToast(saved.size === 1 ? '시간 배정을 저장했어요.' : `${saved.size}경기의 시간 배정을 저장했어요.`, 'success');
      } else if (failures.length) {
        setError(failures.join(' '));
      }
    } finally {
      setSaving(false);
    }
  }
  async function assignCourt(teamMatchId: string) {
    const target = fixtures.find(f => f.teamMatchId === teamMatchId);
    if (!canWrite || busy || !courtId || !target || target.status === 'cancelled') return;
    const time = target.startAt === null ? null : instant(target.startAt);
    const conflict = time === null ? undefined : fixtures.find(f => f.teamMatchId !== teamMatchId && f.status !== 'cancelled' &&
      f.fieldId === courtId && startsAtInstant(f, time));
    if (conflict && !await confirmOverlap(conflict)) return;
    setSaving(true); setError(null);
    try {
      await update.mutateAsync({ teamMatchId, body: { fieldId: courtId } });
      const result = await refresh();
      if (result.isError) setError('구장을 저장했지만 최신 대진을 불러오지 못했어요.');
      else showToast('구장 배정을 저장했어요.', 'success');
    } catch (err) { setError(extractOperatorErrorMessage(err, '구장 배정을 저장하지 못했어요.')); }
    finally { setSaving(false); }
  }
  const panel = <section className="flex flex-col gap-4 p-4" aria-label="시간 배정">
    <div className="sticky top-0 z-10 -mx-4 -mt-4 flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--card-surface)] p-4">
      <h2 className="tm-text-body-lg font-bold">시간 배정</h2>
      <Button variant="ghost" onClick={close} disabled={busy} aria-label="시간 배정 닫기">닫기</Button>
    </div>
    <p className="tm-text-caption text-[var(--text-muted)]">시간을 등록하고 경기를 골라 넣어요. 구장과 팀은 유지돼요. 제목을 누르면 경기 목록을 접거나 펼칠 수 있어요.</p>
    {canWrite ? <form onSubmit={event => void add(event)} className="flex flex-col gap-2">
      <label htmlFor={id + '-add'} className="tm-text-label">시간 추가 (한국 시간)</label>
      <div className="flex flex-wrap items-center gap-2"><input id={id + '-add'} type="datetime-local" className="tm-input min-w-0 flex-[1_1_15.5rem]" value={draft} onChange={event => setDraft(event.target.value)} required disabled={busy || unavailable} />
        <Button type="submit" variant="outline" className="ml-auto" loading={create.isPending} disabled={busy || unavailable}>추가</Button></div>
    </form> : null}
    {error ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{error}</p> : null}
    {times.isError ? <ErrorState compact message={extractOperatorErrorMessage(times.error, '시간 목록을 불러오지 못했어요.')} onRetry={() => void times.refetch()} /> : null}
    {times.isPending ? <p role="status" className="tm-text-caption">불러오는 중이에요.</p> : null}
    {!unavailable ? <div className="flex flex-col divide-y divide-[var(--border)]">
      {choices.length === 0 ? <p className="tm-text-caption py-4 text-[var(--text-muted)]">등록된 시간이 없어요.</p> : null}
      {choices.map((time) => {
        const assigned = fixtures.filter(f => startsAtInstant(f, time));
        const candidates = fixtures.filter(f => !startsAtInstant(f, time) && f.status !== 'cancelled');
        const label = formatKstDateShort(time) + ' ' + formatKstTime(time);
        const selectedIds = selections[time] ?? [];
        const selectedCandidates = candidates.filter(c => selectedIds.includes(c.teamMatchId));
        const allSelected = candidates.length > 0 && selectedCandidates.length === candidates.length;
        const courtKeys = assigned.filter(f => f.status !== 'cancelled' && (f.fieldId || !isUnsetPlace(f.place ?? { name: f.placeName, address: f.placeAddress ?? null, latitude: null, longitude: null }))).flatMap(f => f.fieldId ? ['field:' + f.fieldId] : f.placeName ? [JSON.stringify(f.place ?? { name: f.placeName, address: f.placeAddress ?? null })] : []);
        return <details key={time} className="py-3" open={!collapsed.has(time)}>
          <summary className="min-h-11 cursor-pointer tm-text-label" onClick={event => {
            event.preventDefault(); setCollapsed(previous => { const next = new Set(previous); if (next.has(time)) next.delete(time); else next.add(time); return next; });
          }}>{label} · {assigned.length}경기</summary>
          {!collapsed.has(time) ? <div className="flex flex-col gap-2 pt-2">
            {new Set(courtKeys).size < courtKeys.length ? <p className="tm-text-caption text-[var(--orange700)]">같은 시간·구장에 여러 경기가 있어요. 일정을 확인해 주세요.</p> : null}
            {assigned.map(f => <p key={f.teamMatchId} className="rounded-xl bg-[var(--surface-soft)] p-3 tm-text-label">{fixtureName(f)} · {f.placeName || '구장 미정'}</p>)}
            {canWrite ? (
              <fieldset aria-label={`${label}에 경기 배정`} disabled={busy} className="flex min-w-0 flex-col gap-2">
                <legend className="tm-text-label font-semibold">{label}에 경기 배정</legend>
                {candidates.length === 0 ? (
                  <p className="tm-text-caption text-[var(--text-muted)]">배정할 경기가 없어요.</p>
                ) : (
                  <>
                    <label className="flex min-h-11 items-center gap-2 tm-text-label">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={() => setSelections(prev => ({
                          ...prev,
                          [time]: allSelected ? [] : candidates.map(c => c.teamMatchId),
                        }))}
                      />
                      전체 선택
                    </label>
                    <div className="max-h-48 overflow-y-auto overscroll-contain">
                      {candidates.map(f => (
                        <label key={f.teamMatchId} className="flex min-h-11 items-center gap-2 py-1 tm-text-label">
                          <input
                            type="checkbox"
                            value={f.teamMatchId}
                            checked={selectedIds.includes(f.teamMatchId)}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              setSelections(prev => ({
                                ...prev,
                                [time]: checked
                                  ? [...(prev[time] ?? []), f.teamMatchId]
                                  : (prev[time] ?? []).filter(idItem => idItem !== f.teamMatchId),
                              }));
                            }}
                          />
                          <span className="min-w-0 break-words">{fixtureName(f)}</span>
                        </label>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || selectedCandidates.length === 0}
                      onClick={() => void assignBatch(time, selectedCandidates)}
                    >
                      {`선택한 ${selectedCandidates.length}경기 배정`}
                    </Button>
                  </>
                )}
              </fieldset>
            ) : null}
          </div> : null}
        </details>;
      })}
    </div> : null}
  </section>;
  return <div className="flex min-w-0 flex-col gap-4">
    {expanded ? (
      <div className="flex flex-wrap gap-2">
        {tools.map(tool => (
          <Button key={tool.key} className={tool.key === 'time-assign' ? 'self-start' : undefined} variant={tool.active ? 'primary' : 'outline'} onClick={tool.toggle} disabled={busy}
            aria-expanded={tool.active} aria-controls={tool.key === 'time-assign' ? id + '-panel' : undefined}>
            {tool.key === 'time-assign' ? <Clock3 size={16} aria-hidden="true" /> : null}{tool.label}
          </Button>
        ))}
      </div>
    ) : null}
    {courtOpen && <section aria-label="구장 배정" className="flex flex-col gap-2">
      {!expanded && <div className="flex items-center justify-between gap-3">
        <h2 className="tm-text-body-lg font-bold">구장 배정</h2>
        <Button variant="ghost" onClick={() => { setCourtOpen(false); setError(null); }} disabled={busy} aria-label="구장 배정 닫기">닫기</Button>
      </div>}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <CompetitionFieldPicker tournamentId={leagueId} value={courtId} onChange={setCourtId} allowNew={canWrite}
            emptyLabel="구장 선택" disabled={busy} />
        </div>
        <button
          type="button"
          aria-pressed={onlyUnassignedCourt}
          onClick={() => setOnlyUnassignedCourt((prev) => !prev)}
          className="min-h-[44px] rounded-xl border border-[var(--border-strong)] px-3 tm-text-label font-medium text-[var(--text-strong)] transition-colors aria-pressed:border-blue-500 aria-pressed:bg-[var(--blue50)] aria-pressed:text-[var(--blue700)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          구장 미정만
        </button>
      </div>
      {canWrite && courtId && <label className="tm-text-label">이 구장에 경기 배정
        <select className="tm-input" value="" disabled={busy} onChange={event => void assignCourt(event.target.value)}>
          <option value="">경기 선택</option>
          {fixtures.filter(f => f.status !== 'cancelled' && f.fieldId !== courtId).map(f =>
            <option key={f.teamMatchId} value={f.teamMatchId}>{fixtureName(f)} · {f.startAt ? `${formatKstDateShort(f.startAt)} ${formatKstTime(f.startAt)}` : '시간 미정'}</option>)}
        </select></label>}
      {error && <p role="alert">{error}</p>}
      {fixtures.length === 0 && <p>배정할 경기가 없어요.</p>}
      {fixtures
        .filter((f) => (!courtId || f.fieldId === courtId) && (!onlyUnassignedCourt || (!f.fieldId && (!f.placeName || f.placeName === '장소 미정'))))
        .map(f => <Button key={f.teamMatchId} variant="outline" disabled={!canWrite || busy || f.status === 'cancelled'}
        onClick={() => onEditCourt?.(f)}>{fixtureName(f)} · {f.startAt ? `${formatKstDateShort(f.startAt)} ${formatKstTime(f.startAt)}` : '시간 미정'} · {f.placeName || '구장 미정'}</Button>)}
    </section>}
    <div className={open && wide ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_360px] items-start gap-4' : 'min-w-0'}>
      <div className="min-w-0">{children}</div>
      {wide && open ? <aside id={id + '-panel'} className={`${STICKY_BELOW_ADMIN_TABS} overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]`}>{panel}</aside> : null}
    </div>
    {!wide && open ? (
      <BracketInspectorDrawer open={open} onClose={close} ariaLabel="시간 배정">
        <div id={id + '-panel'}>{panel}</div>
      </BracketInspectorDrawer>
    ) : null}
    {ConfirmModal}
  </div>;
}
