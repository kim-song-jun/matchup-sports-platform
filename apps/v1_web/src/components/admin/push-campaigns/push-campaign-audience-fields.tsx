'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Megaphone, Trophy, User, Users, X } from 'lucide-react';
import { useV1MasterRegions, useV1MasterSports } from '@/hooks/use-v1-api';
import { useV1AdminLeagueMatchList } from '@/hooks/admin/use-v1-admin-leagues';
import { useV1AdminUsers } from '@/hooks/admin/use-v1-admin-moderation';
import { useV1AdminTournaments } from '@/hooks/admin/use-v1-admin-tournaments';
import { LAST_LOGIN_PRESETS, type CampaignForm } from '@/lib/push-campaign';
import type { V1AdminPushSendTarget } from '@/types/api';
import { ADMIN_FIELD_LABEL_BASE_CLASS, ADMIN_INPUT_CLASS } from '../admin-form-styles';
import { AdminSelect } from '../admin-select';
import { EntityPicker, type EntityPickerItem } from '../entity-picker';
import { SegmentedChoice } from './push-campaign-segmented';

const FIELD_LABEL = ADMIN_FIELD_LABEL_BASE_CLASS;
const DATE_INPUT = `${ADMIN_INPUT_CLASS} !w-auto`;

const TARGET_OPTIONS = [
  { value: 'user', label: '특정 유저', icon: <User size={16} aria-hidden="true" /> },
  { value: 'broadcast', label: '전체 회원', icon: <Users size={16} aria-hidden="true" /> },
  { value: 'competition', label: '참가팀', icon: <Trophy size={16} aria-hidden="true" /> },
] as const satisfies readonly { value: V1AdminPushSendTarget; label: string; icon: ReactNode }[];

type ConditionKind = 'gender' | 'sports' | 'regions' | 'lastLogin' | 'joined';

const CONDITION_LABEL: Record<ConditionKind, string> = {
  gender: '성별',
  sports: '종목',
  regions: '지역',
  lastLogin: '마지막 접속',
  joined: '가입일',
};

/** A freshly added condition starts on a real value, so what the editor shows is what the filter does. */
const ADD_DEFAULTS: Partial<Record<ConditionKind, Partial<CampaignForm>>> = {
  gender: { gender: 'male' },
  lastLogin: { lastLogin: 'inactive_over:30' },
};

function activeKinds(form: CampaignForm): ConditionKind[] {
  const kinds: ConditionKind[] = [];
  if (form.gender) kinds.push('gender');
  if (form.sportIds.length > 0) kinds.push('sports');
  if (form.regionIds.length > 0) kinds.push('regions');
  if (form.lastLogin) kinds.push('lastLogin');
  if (form.joinedFrom || form.joinedTo) kinds.push('joined');
  return kinds;
}

/** What a folded chip says: the chosen values, or a prompt while nothing is chosen yet. */
function summarizeCondition(kind: ConditionKind, form: CampaignForm, names: ReadonlyMap<string, string>): string {
  const named = (ids: string[], empty: string) => (ids.length > 0 ? ids.map((id) => names.get(id) ?? '선택').join('·') : empty);
  switch (kind) {
    case 'gender': return form.gender === 'female' ? '여성' : '남성';
    case 'sports': return named(form.sportIds, '종목 고르기');
    case 'regions': return named(form.regionIds, '지역 고르기');
    case 'lastLogin': return LAST_LOGIN_PRESETS.find((preset) => preset.value === form.lastLogin)?.label ?? '조건 고르기';
    case 'joined':
      if (form.joinedFrom && form.joinedTo) return `${form.joinedFrom}~${form.joinedTo} 가입`;
      if (form.joinedFrom) return `${form.joinedFrom} 이후 가입`;
      if (form.joinedTo) return `${form.joinedTo}까지 가입`;
      return '기간 고르기';
  }
}

function CompetitionPicker({ value, onChange, disabled }: { value: EntityPickerItem | null; onChange: (item: EntityPickerItem | null) => void; disabled: boolean }) {
  const [query, setQuery] = useState('');
  const q = query.trim() || undefined;
  const { data: tournaments, isPending: tournamentsPending } = useV1AdminTournaments({ q, limit: 10 });
  const { data: leagues, isPending: leaguesPending } = useV1AdminLeagueMatchList({ q });
  // The server shares one id space for tournaments and leagues, so either id goes through unchanged.
  const items: EntityPickerItem[] = [
    ...(tournaments?.items ?? []).map((row) => ({ id: row.id, label: row.title, description: '대회' })),
    ...(leagues?.items ?? []).slice(0, 10).map((row) => ({ id: row.leagueId, label: row.title, description: '리그' })),
  ];
  return (
    <EntityPicker
      id="push-campaign-competition"
      value={value}
      onChange={onChange}
      items={items}
      onSearch={setQuery}
      loading={tournamentsPending || leaguesPending}
      placeholder="대회·리그 이름 검색"
      disabled={disabled}
      emptyText="결과가 없어요."
      showResultsWithoutQuery
    />
  );
}

function UserPicker({ value, onChange, disabled }: { value: EntityPickerItem | null; onChange: (item: EntityPickerItem | null) => void; disabled: boolean }) {
  const [query, setQuery] = useState('');
  const { data, isPending } = useV1AdminUsers(query ? { q: query, limit: 10 } : undefined);
  const items: EntityPickerItem[] = (data?.items ?? []).map((user) => ({
    id: user.userId,
    label: user.nickname ?? user.displayName ?? user.email ?? '이름 없음',
    description: user.email ?? undefined,
  }));
  return (
    <EntityPicker
      id="push-campaign-user"
      value={value}
      onChange={onChange}
      items={items}
      onSearch={setQuery}
      loading={isPending}
      placeholder="닉네임 또는 이메일 검색"
      disabled={disabled}
      emptyText="결과가 없어요."
    />
  );
}

/** Picks entries one at a time from a master list; chosen ones show as removable chips. */
function MultiPick({ id, label, ids, onChange, options, disabled }: { id: string; label: string; ids: string[]; onChange: (ids: string[]) => void; options: EntityPickerItem[]; disabled: boolean }) {
  const names = useMemo(() => new Map(options.map((option) => [option.id, option.label])), [options]);
  return (
    <div className="flex flex-col gap-2">
      <EntityPicker
        id={id}
        value={null}
        onChange={(item) => item && !ids.includes(item.id) && onChange([...ids, item.id])}
        items={options.filter((option) => !ids.includes(option.id))}
        placeholder={`${label} 검색해서 추가`}
        disabled={disabled}
        emptyText="추가할 항목이 없어요."
      />
      <ul className="flex flex-wrap gap-2" aria-label={`고른 ${label}`}>
        {ids.map((chosen) => (
          <li key={chosen}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(ids.filter((value) => value !== chosen))}
              aria-label={`${names.get(chosen) ?? label} 빼기`}
              className="relative tm-admin-hit tm-on-tint inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--blue50)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              {names.get(chosen) ?? label}
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface PushCampaignAudienceFieldsProps {
  form: CampaignForm;
  onChange: (patch: Partial<CampaignForm>) => void;
  disabled: boolean;
  /** Ads reach only consenting members in bulk, so the single-user target is off while the ad is on. */
  advertisement: boolean;
}

export function PushCampaignAudienceFields({ form, onChange, disabled, advertisement }: PushCampaignAudienceFieldsProps) {
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const [shown, setShown] = useState<ConditionKind[]>(() => activeKinds(form));
  // Chosen conditions fold into chips; at most one chip's editor is open, so the panel stays short.
  const [editing, setEditing] = useState<ConditionKind | null>(null);
  const bulk = form.target !== 'user';

  const sportOptions = useMemo<EntityPickerItem[]>(() => (sports.data ?? []).map((sport) => ({ id: sport.id, label: sport.name })), [sports.data]);
  const regionOptions = useMemo<EntityPickerItem[]>(() => {
    const all = regions.data ?? [];
    const parents = new Map(all.map((region) => [region.id, region.name]));
    return all.map((region) => ({ id: region.id, label: region.parentId ? `${parents.get(region.parentId) ?? ''} ${region.name}`.trim() : region.name }));
  }, [regions.data]);

  const availableKinds = (Object.keys(CONDITION_LABEL) as ConditionKind[]).filter((kind) => !shown.includes(kind));
  const optionNames = useMemo(() => new Map([...sportOptions, ...regionOptions].map((option) => [option.id, option.label])), [sportOptions, regionOptions]);

  function addCondition(kind: ConditionKind) {
    setShown((current) => [...current, kind]);
    setEditing(kind);
    const defaults = ADD_DEFAULTS[kind];
    if (defaults) onChange(defaults);
  }

  function dropCondition(kind: ConditionKind) {
    setShown((current) => current.filter((value) => value !== kind));
    setEditing((current) => (current === kind ? null : current));
    const cleared: Record<ConditionKind, Partial<CampaignForm>> = {
      gender: { gender: '' },
      sports: { sportIds: [] },
      regions: { regionIds: [] },
      lastLogin: { lastLogin: '' },
      joined: { joinedFrom: '', joinedTo: '' },
    };
    onChange(cleared[kind]);
  }

  function renderEditor(kind: ConditionKind) {
    switch (kind) {
      case 'gender':
        return (
          <SegmentedChoice
            label="성별"
            value={form.gender || 'male'}
            options={[{ value: 'male', label: '남성' }, { value: 'female', label: '여성' }]}
            onChange={(gender) => onChange({ gender })}
            disabled={disabled}
          />
        );
      case 'sports':
        return <MultiPick id="push-campaign-sports" label="종목" ids={form.sportIds} onChange={(sportIds) => onChange({ sportIds })} options={sportOptions} disabled={disabled} />;
      case 'regions':
        return <MultiPick id="push-campaign-regions" label="지역" ids={form.regionIds} onChange={(regionIds) => onChange({ regionIds })} options={regionOptions} disabled={disabled} />;
      case 'lastLogin':
        return (
          <AdminSelect
            ariaLabel="마지막 접속 조건"
            hideLabel
            fullWidth
            disabled={disabled}
            value={form.lastLogin}
            onChange={(lastLogin) => onChange({ lastLogin })}
            options={[{ value: '', label: '조건을 골라 주세요' }, ...LAST_LOGIN_PRESETS]}
          />
        );
      case 'joined':
        return (
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" aria-label="가입일 시작" value={form.joinedFrom} max={form.joinedTo || undefined} disabled={disabled} onChange={(e) => onChange({ joinedFrom: e.target.value })} className={DATE_INPUT} />
            <span aria-hidden="true">~</span>
            <input type="date" aria-label="가입일 끝" value={form.joinedTo} min={form.joinedFrom || undefined} disabled={disabled} onChange={(e) => onChange({ joinedTo: e.target.value })} className={DATE_INPUT} />
          </div>
        );
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SegmentedChoice
        label="누구에게"
        value={form.target}
        options={TARGET_OPTIONS.map((option) => ({ ...option, disabled: advertisement && option.value === 'user' }))}
        onChange={(target) => onChange({ target })}
        disabled={disabled}
      />

      {form.target === 'user' && (
        <div className="flex flex-col gap-2">
          <label htmlFor="push-campaign-user" className={FIELD_LABEL}>받는 사람</label>
          <UserPicker value={form.user} onChange={(user) => onChange({ user })} disabled={disabled} />
        </div>
      )}

      {form.target === 'competition' && (
        <div className="flex flex-col gap-2">
          <label htmlFor="push-campaign-competition" className={FIELD_LABEL}>대회·리그</label>
          <CompetitionPicker value={form.competition} onChange={(competition) => onChange({ competition })} disabled={disabled} />
        </div>
      )}

      {bulk && (
        <div className="flex flex-col gap-3">
          <span className={FIELD_LABEL}>조건</span>
          {advertisement && (
            <p className="flex items-center gap-1.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              <Megaphone size={12} aria-hidden="true" />
              광고 수신에 동의한 회원에게만 가요.
            </p>
          )}
          {shown.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="고른 조건">
              {shown.map((kind) => {
                const summary = summarizeCondition(kind, form, optionNames);
                const open = editing === kind;
                return (
                  <li
                    key={kind}
                    className={`tm-on-tint inline-flex items-center rounded-lg bg-[var(--blue50)] text-[var(--blue700)] ${open ? 'ring-2 ring-[var(--blue500)]' : ''}`}
                  >
                    <button
                      type="button"
                      disabled={disabled}
                      aria-expanded={open}
                      aria-label={`${CONDITION_LABEL[kind]} 조건 고치기: ${summary}`}
                      onClick={() => setEditing(open ? null : kind)}
                      className="relative inline-flex min-h-[32px] items-center rounded-l-lg pl-2.5 pr-1 text-[length:var(--font-size-caption)] font-semibold before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1.5 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    >
                      <span className="block max-w-[16rem] truncate">{summary}</span>
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => dropCondition(kind)}
                      aria-label={`${CONDITION_LABEL[kind]} 조건 빼기`}
                      className="relative inline-flex h-8 w-8 items-center justify-center rounded-r-lg before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1.5 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {editing && shown.includes(editing) && (
            <div className="flex flex-col gap-2 border-t border-[var(--list-row-border)] pt-3">
              <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">{CONDITION_LABEL[editing]}</span>
              {renderEditor(editing)}
            </div>
          )}
          {availableKinds.length > 0 && (
            <AdminSelect
              ariaLabel="조건 추가"
              hideLabel
              disabled={disabled}
              value=""
              onChange={(kind) => kind && addCondition(kind as ConditionKind)}
              options={[{ value: '', label: '+ 조건 추가' }, ...availableKinds.map((kind) => ({ value: kind, label: CONDITION_LABEL[kind] }))]}
            />
          )}
        </div>
      )}
    </div>
  );
}
