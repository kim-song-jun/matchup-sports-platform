'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { AdminButton } from '@/components/admin';
import { STICKY_BELOW_ADMIN_TABS } from '@/components/admin/admin-tab-nav';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useV1CreateTournamentField, useV1RenameTournamentField, useV1TournamentFields } from '@/hooks/use-v1-api';
import { useV1AdminBracket, useV1UpdateFixture } from '@/hooks/admin/use-v1-admin-tournaments';
import { useCreateFixtureScheduleTime, useFixtureScheduleTimes, useUpdateFixtureScheduleTime } from '@/hooks/use-fixture-schedule-times';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { randomUuid } from '@/lib/uuid';
import { assignmentCourts, assignmentPatch, assignmentTimes, fixtureCourtKey, findAssignmentConflict, hasAssignmentCollision, instant, isAssigned,
  type AssignmentMode, type CourtChoice } from '@/lib/fixture-assignment';
import type { V1AdminBracketFixture } from '@/types/api';
import { buildSideLabelContext, fixtureSideLabel } from '@/lib/bracket-canvas-layout';
import { fixtureTitle } from './bracket-canvas';
import { BracketInspectorDrawer } from './bracket-inspector-drawer';
import { useV1SetBracketSources } from '@/hooks/use-v1-bracket-canvas';
import { GroupRankWorkbookControl } from './group-rank-workbook-control';
import { BracketWorkbookControl } from './bracket-workbook-control';
import { FixtureAssignmentContext } from './fixture-assignment-context';

/** 시간·구장 일괄 배정 패널. 어느 패널을 열지는 도구 메뉴가 쥐고(`mode`), 이 컴포넌트는 그 값을 그린다. */
export function FixtureAssignmentWorkspace({ tournamentId, canWrite, canManageFields, showToast, mode, onModeChange, children, classicRanks }: {
  classicRanks?: boolean; tournamentId: string; canWrite: boolean; canManageFields: boolean;
  showToast: (message: string, variant?: 'success' | 'error') => void;
  mode: AssignmentMode | null; onModeChange: (next: AssignmentMode | null) => void; children: ReactNode;
}) {
  const id = useId();
  const { confirm, ConfirmModal } = useConfirm();
  const [entryOpenOverrides, setEntryOpenOverrides] = useState<Record<string, boolean>>({});
  const [timeDraft, setTimeDraft] = useState('');
  const [courtDraft, setCourtDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ key: string; value: string; initialValue: string; fixtureIds: string[]; scheduleTimeId?: string | null; fieldId?: string; expectedVersion?: number } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const assigning = useRef(false);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const editInput = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const fieldRequest = useRef<{ name: string; scopeKey: string } | null>(null);
  const wide = useMediaQuery('(min-width: 1440px)');
  const bracket = useV1AdminBracket(tournamentId);
  const times = useFixtureScheduleTimes(tournamentId);
  const fields = useV1TournamentFields(tournamentId);
  const addTime = useCreateFixtureScheduleTime(tournamentId);
  const addField = useV1CreateTournamentField(tournamentId);
  const editTime = useUpdateFixtureScheduleTime(tournamentId);
  const editField = useV1RenameTournamentField(tournamentId);
  const setSources = useV1SetBracketSources(tournamentId);
  const update = useV1UpdateFixture(tournamentId);
  const fixtures = bracket.data?.fixtures ?? [];
  const groups = bracket.data?.groups ?? [];
  const context = useMemo(() => buildSideLabelContext(groups, fixtures, bracket.data?.slots ?? []), [bracket.data]);
  const courts = assignmentCourts(fixtures, fields.data?.items ?? []);
  const timeChoices = assignmentTimes(fixtures, times.data?.items ?? []);
  const busy = saving || addTime.isPending || addField.isPending || editTime.isPending || editField.isPending;
  const label = mode === 'court' ? '구장' : '시간';
  const assignedCount = fixtures.filter(f => mode === 'court' ? fixtureCourtKey(f) : f.scheduledAt).length;
  const fixtureName = (f: V1AdminBracketFixture) => `${fixtureSideLabel(f, 'HOME', context)} vs ${fixtureSideLabel(f, 'AWAY', context)}`;
  const cancelEdit = () => { if (!busy) {
    setEditing(null); setEditError(null);
    if (editTrigger.current?.isConnected) editTrigger.current.focus(); else panelRef.current?.focus();
  } };
  const close = () => { if (!busy) onModeChange(null); };
  // 다른 패널로 바뀌거나 닫히면 쓰던 입력·오류는 버린다.
  useEffect(() => { setError(null); setEditing(null); setEditError(null); setSelections({}); setOnlyUnassigned(false); }, [mode]);

  async function saveEntry(event: FormEvent) {
    event.preventDefault();
    if (!editing || busy || !mode || !canWrite || mode === 'court' && !canManageFields) return;
    if (editing.value === editing.initialValue) { cancelEdit(); return; }
    const value = mode === 'time' ? kstDatetimeLocalToIso(editing.value) : editing.value.trim();
    if (!value) { setEditError(mode === 'time' ? '날짜와 시간을 확인해 주세요.' : '구장 이름을 입력해 주세요.'); return; }
    if (mode === 'time' ? value === editing.key : courts.find(court => court.key === editing.key)?.name === value) {
      cancelEdit(); return;
    }
    setSaving(true); setEditError(null);
    try {
      if (mode === 'time') {
        const expectedScheduleTimeId = editing.scheduleTimeId ?? null;
        await editTime.mutateAsync({ expectedScheduleTimeId, expectedScheduledAt: editing.key, scheduledAt: value,
          ...(expectedScheduleTimeId === null ? { expectedFixtureIds: editing.fixtureIds } : {}) });
      } else {
        if (editing.fieldId === undefined || editing.expectedVersion === undefined) throw new Error('등록된 구장을 다시 불러온 뒤 수정해 주세요.');
        await editField.mutateAsync({ fieldId: editing.fieldId, expectedVersion: editing.expectedVersion, name: value });
      }
      const [freshBracket, freshSource] = await Promise.all([bracket.refetch(), mode === 'time' ? times.refetch() : fields.refetch()]);
      if (freshBracket.isError || freshSource.isError) {
        setEditing(null); setError('수정은 저장됐지만 최신 목록을 불러오지 못했어요. 다시 불러와 확인해 주세요.'); return;
      }
      setEditing(null); panelRef.current?.focus();
      showToast(mode === 'time' ? '시간과 배정된 경기 일정을 수정했어요.' : '구장 이름과 배정된 경기 표시를 수정했어요.', 'success');
    } catch (err) { setEditError(extractOperatorErrorMessage(err, `${label}을 수정하지 못했어요.`)); }
    finally { setSaving(false); }
  }

  async function assign(selectionKey: string, selected: V1AdminBracketFixture[], value: string | CourtChoice | null) {
    if (!mode || !canWrite || busy || assigning.current || !selected.length) return;
    assigning.current = true;
    const saved = new Set<string>();
    const failures: string[] = [];
    try {
      if (value) {
        const ids = new Set(selected.map(fixture => fixture.id));
        const others = fixtures.filter(fixture => !ids.has(fixture.id));
        const projected = new Map<string, V1AdminBracketFixture>();
        for (const fixture of selected) {
          if (fixture.game?.state === 'CANCELLED') continue;
          const court = typeof value === 'string' ? fixtureCourtKey(fixture) : value.key;
          const time = typeof value === 'string' ? value : fixture.scheduledAt;
          const key = time && court ? JSON.stringify([instant(time), court]) : null;
          const conflict = findAssignmentConflict(others, fixture.id, time, court) ?? (key ? projected.get(key) : undefined);
          if (conflict && !await confirm({ title: '시간·구장이 겹쳐요', confirmLabel: '그대로 배정',
            message: `${fixtureTitle(fixture, groups)}와 ${fixtureTitle(conflict, groups)} · ${fixtureName(conflict)} 경기의 시간·구장이 겹쳐요. 선택한 경기를 그대로 배정할까요?` })) return;
          if (key) projected.set(key, fixture);
          if (conflict) break;
        }
      }
      setError(null);
      setSaving(true);
      const patch = assignmentPatch(mode, value);
      for (const fixture of selected) {
        try {
          await update.mutateAsync({ fixtureId: fixture.id, ...patch });
          saved.add(fixture.id);
        } catch (err) {
          failures.push(`${fixtureTitle(fixture, groups)}: ${extractOperatorErrorMessage(err, '저장하지 못했어요.')}`);
        }
      }
      setSelections(previous => ({ ...previous, [selectionKey]: (previous[selectionKey] ?? []).filter(id => !saved.has(id)) }));
      const refreshed = await bracket.refetch();
      if (failures.length || refreshed.isError) {
        const result = `${selected.length}경기 중 ${saved.size}경기의 ${label} 배정을 ${value ? '저장' : '해제'}했어요.`;
        setError([result, ...failures, ...(refreshed.isError ? ['최신 대진을 불러오지 못했어요. 다시 불러와 확인해 주세요.'] : [])].join(' '));
        return;
      }
      showToast(`${saved.size}경기의 ${label} 배정을 ${value ? '저장' : '해제'}했어요.`, 'success');
    } finally {
      assigning.current = false;
      setSaving(false);
    }
  }
  function selectionControls(key: string, title: string, rows: V1AdminBracketFixture[], value: string | CourtChoice | null, enabled = true) {
    if (!canWrite || (!value && !rows.length)) return null;
    const filteredRows =
      value !== null && onlyUnassigned
        ? rows.filter((row) => (mode === 'court' ? !fixtureCourtKey(row) : !row.scheduledAt))
        : rows;
    const ids = selections[key] ?? [];
    const selected = filteredRows.filter(row => ids.includes(row.id));
    const all = filteredRows.length > 0 && selected.length === filteredRows.length;
    const action = value ? '배정' : '해제';
    return <fieldset aria-label={title} disabled={busy || !enabled} className="flex min-w-0 flex-col gap-2">
      <legend className="tm-text-label font-semibold">{title}</legend>
      {filteredRows.length === 0 ? <p className="tm-text-caption">배정할 경기가 없어요.</p> : <label className="flex min-h-11 items-center gap-2 tm-text-label">
        <input type="checkbox" checked={all} onChange={() => setSelections(previous => ({ ...previous, [key]: all ? [] : filteredRows.map(row => row.id) }))} />
        전체 선택
      </label>}
      <div className="max-h-48 overflow-y-auto overscroll-contain" style={{ touchAction: 'pan-y' }}>
        {filteredRows.map(row => <label key={row.id} className="flex min-h-11 items-center gap-2 py-2 tm-text-label">
          <input type="checkbox" value={row.id} checked={ids.includes(row.id)} onChange={event => {
            const checked = event.currentTarget.checked;
            setSelections(previous => ({ ...previous, [key]: checked ? [...(previous[key] ?? []), row.id] : (previous[key] ?? []).filter(id => id !== row.id) }));
          }} />
          <span className="min-w-0 break-words">{fixtureTitle(row, groups)} · {fixtureName(row)}</span>
        </label>)}
      </div>
      <AdminButton type="button" variant="secondary" disabled={busy || !enabled || !selected.length}
        onClick={() => void assign(key, selected, value)}>선택한 {selected.length}경기 {action}</AdminButton>
    </fieldset>;
  }
  async function add(event: FormEvent) {
    event.preventDefault(); setError(null);
    try {
      if (mode === 'time') {
        const value = kstDatetimeLocalToIso(timeDraft);
        if (!value) { setError('날짜와 시간을 확인해 주세요.'); return; }
        if (timeChoices.includes(value)) { setError('이미 등록된 시간이에요.'); return; }
        await addTime.mutateAsync(value); setTimeDraft('');
      } else {
        const name = courtDraft.trim();
        if (!canManageFields || !name) return;
        if (courts.some(court => court.name === name)) { setError('같은 이름의 구장이 있어요. 기존 구장을 확인해 주세요.'); return; }
        if (fieldRequest.current?.name !== name) fieldRequest.current = { name, scopeKey: randomUuid() };
        await addField.mutateAsync(fieldRequest.current);
        const refreshed = await fields.refetch();
        if (refreshed.isError) { setError('구장은 등록됐지만 목록을 불러오지 못했어요. 다시 불러와 주세요.'); return; }
        setCourtDraft(''); fieldRequest.current = null;
      }
      showToast(`${label}을 등록했어요.`, 'success');
    } catch (err) { setError(extractOperatorErrorMessage(err, `${label}을 등록하지 못했어요.`)); }
  }
  const source = mode === 'court' ? fields : times;
  const unavailable = bracket.isPending || bracket.isError || source.isPending || source.isError;
  const entries = mode === 'court' ? courts.map(court => ({ key: court.key, title: court.name, value: court, active: court.active }))
    : timeChoices.map(value => ({ key: value, title: `${formatKstDateShort(value)} ${formatKstTime(value)}`, value, active: true }));
  const editSourceMissing = Boolean(editing && !busy && (unavailable || !entries.some(entry => entry.key === editing.key)));
  const defaultEntryOpen = entries.length <= 3;
  const editExpanded = editing ? (entryOpenOverrides[`${mode}:${editing.key}`] ?? defaultEntryOpen) : false;
  useEffect(() => { if (editExpanded) editInput.current?.focus(); }, [editing?.key, editSourceMissing, editExpanded]);
  const panel = <section ref={panelRef} tabIndex={-1} className="flex min-h-0 flex-col" aria-label={`${label} 배정`}>
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] p-4">
      <h2 className="tm-text-body-lg font-bold">{label} 배정</h2>
      <AdminButton type="button" variant="ghost" size="sm" aria-label={`${label} 배정 닫기`} onClick={close} disabled={busy}><X size={18} aria-hidden="true" /></AdminButton>
    </div>
    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="tm-text-caption text-[var(--text-muted)]" role="status">{label} 배정 {assignedCount}/{fixtures.length}경기 · 미배정 {fixtures.length - assignedCount}경기</p>
        {canWrite && entries.length > 0 ? (
          <label className="flex min-h-[36px] cursor-pointer items-center gap-2 tm-text-caption font-semibold text-[var(--text-body)]">
            <input
              type="checkbox"
              checked={onlyUnassigned}
              onChange={(event) => setOnlyUnassigned(event.target.checked)}
            />
            미배정 경기만 보기
          </label>
        ) : null}
      </div>
      {canWrite && (mode === 'time' || canManageFields) ? <form onSubmit={event => void add(event)} className="flex flex-col gap-2">
        <label htmlFor={`${id}-add-${mode}`} className="tm-text-label">{label} 추가{mode === 'time' ? ' (한국 시간)' : ''}</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id={`${id}-add-${mode}`} className={`tm-input min-w-0 ${mode === 'time' ? 'flex-[1_1_15.5rem]' : 'flex-1'}`} type={mode === 'time' ? 'datetime-local' : 'text'}
            value={mode === 'time' ? timeDraft : courtDraft} maxLength={mode === 'court' ? 120 : undefined} required disabled={busy || unavailable}
            placeholder={mode === 'court' ? '예: A구장' : undefined} onChange={event => mode === 'time' ? setTimeDraft(event.target.value) : setCourtDraft(event.target.value)} />
          <AdminButton type="submit" variant="secondary" className="ml-auto" disabled={busy || unavailable}>
            {addTime.isPending || addField.isPending ? '추가 중…' : '추가'}
          </AdminButton>
        </div>
      </form> : mode === 'court' && canWrite ? <p className="tm-text-caption text-[var(--text-muted)]">구장 등록은 플랫폼 운영자가 할 수 있어요.</p> : null}
      <p className="tm-text-caption text-[var(--text-muted)]">{mode === 'court' ? '구장을 바꿔도 경기 시간은 유지돼요.' : '시간을 바꿔도 경기 구장은 유지돼요.'}</p>
      {error ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{error}</p> : null}
      {bracket.isError ? <ErrorState compact message={extractOperatorErrorMessage(bracket.error, '대진을 불러오지 못했어요.')} onRetry={() => void bracket.refetch()} /> : null}
      {source.isError ? <ErrorState compact message={extractOperatorErrorMessage(source.error, `${label} 목록을 불러오지 못했어요.`)} onRetry={() => void source.refetch()} /> : null}
      {bracket.isPending || source.isPending ? <p role="status" className="tm-text-caption">불러오는 중이에요.</p> : null}
      {editing && editSourceMissing ? <div className="flex flex-col gap-2 py-3">
        <p role="alert" className="tm-text-caption text-[var(--red700)]">수정 중이던 항목을 최신 목록에서 확인할 수 없어요. 입력값을 남겨 두었으니 확인 후 취소하고 항목을 다시 선택해 주세요.</p>
        <label htmlFor={`${id}-unavailable-edit`} className="tm-text-label">{mode === 'time' ? '시간 수정 (한국 시간)' : '구장 이름 수정'}</label>
        <input ref={editInput} id={`${id}-unavailable-edit`} className="tm-input w-full" type={mode === 'time' ? 'datetime-local' : 'text'} value={editing.value} readOnly />
        <AdminButton type="button" variant="secondary" onClick={cancelEdit}>취소</AdminButton>
      </div> : null}
      {!unavailable ? <div className="flex flex-col divide-y divide-[var(--border)]">
        {entries.length === 0 ? <p className="py-4 tm-text-caption text-[var(--text-muted)]">등록된 {label}이 없어요.</p> : null}
        {entries.map((entry, index) => {
          const assigned = fixtures.filter(f => isAssigned(f, mode!, entry.key));
          const candidates = fixtures.filter(f => !isAssigned(f, mode!, entry.key));
          const stateKey = `${mode}:${entry.key}`;
          const expanded = entryOpenOverrides[stateKey] ?? defaultEntryOpen;
          const field = mode === 'court' ? fields.data?.items.find(item => `field:${item.id}` === entry.key) : undefined;
          const editable = canWrite && (mode === 'time' || canManageFields && field !== undefined);
          const editingEntry = editing?.key === entry.key;
          return <div key={stateKey} className="relative py-3"><details open={expanded}>
            <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500 ${editable ? 'pr-16' : ''}`}
              onClick={event => { event.preventDefault(); if (busy) return; setEntryOpenOverrides(previous => ({ ...previous, [stateKey]: !expanded })); }}>
              <span className="min-w-0 break-words tm-text-body font-bold">{entry.title}{!entry.active ? ' (사용 안 함)' : ''}</span>
              <span className="flex shrink-0 items-center gap-2"><span className="tm-text-caption text-[var(--text-muted)]">{assigned.length}경기</span><ChevronDown size={16} aria-hidden="true" className={expanded ? '' : '-rotate-90'} /></span>
            </summary>
            {editingEntry && editing && !editSourceMissing ? <form id={`${id}-edit-form-${index}`} onSubmit={event => void saveEntry(event)} className="flex flex-col gap-2 py-3">
              <label htmlFor={`${id}-edit-${index}`} className="tm-text-label">{mode === 'time' ? '시간 수정 (한국 시간)' : '구장 이름 수정'}</label>
              <input ref={editInput} id={`${id}-edit-${index}`} className="tm-input w-full" type={mode === 'time' ? 'datetime-local' : 'text'}
                value={editing.value} maxLength={mode === 'court' ? 120 : undefined} required disabled={busy}
                onChange={event => setEditing(previous => previous ? { ...previous, value: event.target.value } : null)}
                onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelEdit(); } }} />
              <p className="tm-text-caption text-[var(--text-muted)]">이 항목에 배정된 {assigned.length}경기의 {mode === 'time' ? '시간' : '구장 이름'}도 함께 바뀌어요.</p>
              {editError ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{editError}</p> : null}
              <div className="flex gap-2"><AdminButton type="submit" variant="primary" disabled={busy}>{saving ? '저장 중…' : '저장'}</AdminButton>
                <AdminButton type="button" variant="secondary" disabled={busy} onClick={cancelEdit}>취소</AdminButton></div>
            </form> : null}
            {expanded ? <div className="flex flex-col gap-2 pt-2">
              {hasAssignmentCollision(assigned) ? <p className="tm-text-caption text-[var(--orange700)]">같은 시간·구장에 여러 경기가 있어요. 일정을 확인해 주세요.</p> : null}
              {assigned.map(fixture => <div key={fixture.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3">
                <div className="min-w-0"><p className="tm-text-caption text-[var(--text-muted)]">{fixtureTitle(fixture, groups)}</p><p className="break-words tm-text-label font-semibold">{fixtureName(fixture)}</p>
                  <p className="tm-text-caption text-[var(--text-muted)]">{mode === 'time' ? courts.find(court => court.key === fixtureCourtKey(fixture))?.name ?? '구장 미정' : fixture.scheduledAt ? `${formatKstDateShort(fixture.scheduledAt)} ${formatKstTime(fixture.scheduledAt)}` : '시간 미정'}</p></div>
                {canWrite ? (
                  <AdminButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${entry.title}에서 ${fixtureTitle(fixture, groups)} 배정 해제`}
                    disabled={busy}
                    onClick={() => void assign(`${stateKey}:clear`, [fixture], null)}
                    className="min-w-[36px] shrink-0 px-2"
                  >
                    <X size={16} aria-hidden="true" />
                  </AdminButton>
                ) : null}
              </div>)}
              {selectionControls(stateKey + ':assign', `${entry.title}에 경기 배정`, candidates, entry.value, entry.active)}
            </div> : null}
          </details>{editable ? <AdminButton type="button" variant="ghost" size="sm" className="absolute right-0 top-3"
            aria-label={`${entry.title} ${mode === 'court' ? '이름' : '시간'} 수정`} aria-expanded={editingEntry} aria-controls={`${id}-edit-form-${index}`} disabled={busy}
            onClick={event => {
              setEntryOpenOverrides(previous => ({ ...previous, [stateKey]: true }));
              if (editingEntry) { editInput.current?.focus(); return; }
              editTrigger.current = event.currentTarget; setEditError(null);
              const initialValue = mode === 'time' ? isoToKstDatetimeLocal(String(entry.value)) : entry.title;
              setEditing({ key: entry.key, value: initialValue, initialValue, fixtureIds: assigned.map(fixture => fixture.id),
                ...(mode === 'time' ? { scheduleTimeId: times.data?.items.find(item => instant(item.scheduledAt) === entry.key)?.id ?? null } : {}),
                ...(field ? { fieldId: field.id, expectedVersion: field.version } : {}) });
            }}>수정</AdminButton> : null}</div>;
        })}
      </div> : null}
    </div>
  </section>;
  return <FixtureAssignmentContext.Provider value><div className="flex min-w-0 flex-col gap-4">
    {classicRanks && bracket.data && <GroupRankWorkbookControl id={tournamentId} bracket={bracket.data} canWrite={canWrite} />}
    {bracket.data && fields.data && <BracketWorkbookControl tournamentId={tournamentId} bracket={bracket.data} courts={courts} canWrite={canWrite}
      refresh={async () => {
        const result = await bracket.refetch();
        if (result.isError || !result.data) throw new Error('최신 대진표를 불러오지 못했어요.');
        return result.data;
      }} save={edit => edit.sources ? setSources.mutateAsync({ fixtureId: edit.fixtureId, ...edit.sources }) : update.mutateAsync({ fixtureId: edit.fixtureId, ...edit.patch })} />}
    <div className={mode && wide ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_360px] items-start gap-4' : 'min-w-0'}>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
      {mode && wide ? <aside id={`${id}-panel`} className={`${STICKY_BELOW_ADMIN_TABS} flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]`}>{panel}</aside> : null}
    </div>
    {!wide ? (
      <BracketInspectorDrawer open={mode !== null} onClose={close} ariaLabel={`${label} 배정`}>
        <div id={`${id}-panel`}>{panel}</div>
      </BracketInspectorDrawer>
    ) : null}
    {ConfirmModal}
  </div></FixtureAssignmentContext.Provider>;
}
