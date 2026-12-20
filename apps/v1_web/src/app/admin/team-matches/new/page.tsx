'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminButton, AdminLinkButton, AdminPageHeader, AdminSelect, AdminToasts, useAdminToast } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1MasterRegions,
  useV1MasterSports,
  useV1UploadImages,
} from '@/hooks/use-v1-api';
import { useV1AdminMe } from '@/hooks/admin/use-v1-admin-console';
import { useV1CreateAdminTeamMatchRecruitment } from '@/hooks/admin/use-v1-admin-moderation';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import { MultiPresetChipSelector } from '@/components/v1-ui/create-form-fields';
import { teamMatchDateErrors } from '@/lib/team-match-dates';
import { parseTeamMatchLevelRange } from '@/lib/team-match-level-range';
import { GENDER_RULE_OPTIONS, matchGenderRuleLabel } from '@/lib/v1-status-labels';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import { toMatchPlacePayload, type PlaceValue, PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import { PlacePicker } from '@/components/v1-ui/place-picker';
import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { TeamMatchImagesField } from '@/components/team-matches/team-match-images';
import { TeamMatchLevelRangeField } from '@/components/team-matches/team-match-level-range-field';

const inputClass =
  'h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50';
const MATCH_STYLE_OPTIONS = ['친선', '매너 중시', '교환매치', '실력 중심', '초보 환영', '기타'] as const;
const UNIFORM_COLOR_OPTIONS = ['흰색', '검정', '빨강', '파랑', '노랑', '초록', '주황', '남색'] as const;

function formatOptions(sport?: { code?: string; name: string }) {
  const value = (sport?.code ?? sport?.name ?? '').toLowerCase();
  if (value.includes('futsal') || sport?.name.includes('풋살')) return ['6:6', '5:5', '4:4'];
  if (value.includes('soccer') || value.includes('football') || sport?.name.includes('축구')) return ['11:11', '9:9', '8:8', '7:7'];
  return [];
}

function normalizedCosts(totalCost: string, opponentCost: string) {
  return {
    total: Math.max(0, Number(totalCost) || 0),
    opponent: Math.max(0, Number(opponentCost) || 0),
  };
}

function moneyNote(totalCost: string, opponentCost: string) {
  const { total, opponent } = normalizedCosts(totalCost, opponentCost);
  return total || opponent
    ? `총 ${total.toLocaleString('ko-KR')}원 · 상대팀 ${opponent.toLocaleString('ko-KR')}원`
    : null;
}

export default function AdminTeamMatchNewPage() {
  const router = useRouter();
  const { toasts, showToast } = useAdminToast();
  const { data: adminMe } = useV1AdminMe();
  const canWrite = useAdminCanWrite();
  const [sportId, setSportId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [listImageUrl, setListImageUrl] = useState('');
  const [place, setPlace] = useState<PlaceValue | null>(null);
  const [deadlineAt, setDeadlineAt] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [grade, setGrade] = useState('');
  const [matchFormat, setMatchFormat] = useState('');
  const [matchStyle, setMatchStyle] = useState<string[]>([]);
  const [uniformColor, setUniformColor] = useState('');
  const [genderRule, setGenderRule] = useState('성별 무관');
  const [totalCost, setTotalCost] = useState('0');
  const [opponentCost, setOpponentCost] = useState('0');
  const [uploadingImage, setUploadingImage] = useState(false);

  const { data: sports } = useV1MasterSports();
  const { data: regions } = useV1MasterRegions();
  const regionOptions = toDistrictRegionOptions(regions ?? []);
  const createRecruitment = useV1CreateAdminTeamMatchRecruitment();
  const uploadImages = useV1UploadImages();
  const selectedSport = sports?.find((sport) => sport.id === sportId);
  const matchFormatOptions = useMemo(() => formatOptions(selectedSport), [selectedSport]);

  // 입력 원문(KST 벽시계)을 그대로 넘긴다 — 해석 실패는 검증이 필드 오류로 잡는다.
  const startIso = kstDatetimeLocalToIso(startsAt);
  const dateErrors = teamMatchDateErrors({ startsAt, endsAt, deadlineAt });
  const levelRange = parseTeamMatchLevelRange(grade);
  const datesValid = startsAt !== '' && Object.keys(dateErrors).length === 0;
  const normalized = normalizedCosts(totalCost, opponentCost);
  const costExceeded = normalized.opponent > normalized.total;
  const canSubmit =
    canWrite &&
    sportId !== '' &&
    regionId !== '' &&
    title.trim() !== '' &&
    place !== null &&
    startsAt !== '' &&
    datesValid &&
    !costExceeded &&
    !uploadingImage && levelRange !== null;

  const uploadImage = async (file: File) => {
    const result = await uploadImages.mutateAsync([file]);
    if (!result.urls[0]) throw new Error('이미지를 업로드하지 못했어요.');
    return result.urls[0];
  };

  const submit = async () => {
    if (!canSubmit || !startIso || !levelRange) return;
    try {
      const result = await createRecruitment.mutateAsync({
        clientCommandId: randomUuid(),
        sportId,
        regionId,
        title: title.trim(),
        description: description.trim() || null,
        imageUrl: imageUrl || null,
        listImageUrl: listImageUrl || null,
        startsAt: startIso,
        endsAt: kstDatetimeLocalToIso(endsAt),
        deadlineAt: kstDatetimeLocalToIso(deadlineAt),
        ...toMatchPlacePayload(place),
        costNote: moneyNote(totalCost, opponentCost),
        rulesText: null,
        ...levelRange,
        genderRule,
        matchFormat: matchFormat.trim() || null,
        matchStyle,
        uniformColor: uniformColor.trim() || null,
      });
      router.push(result.detailRoute);
    } catch (error) {
      showToast(extractOperatorErrorMessage(error, '팀매치 모집을 만들지 못했어요.'), 'error');
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <AdminPageHeader
        eyebrow="플랫폼 · 팀매치"
        title="팀매치 모집 만들기"
        description="모집을 연 뒤 신청한 팀 중 두 팀을 확정해요."
        action={
          <AdminLinkButton href="/admin/team-matches" variant="secondary" size="sm">
            목록
          </AdminLinkButton>
        }
      />

      {!canWrite && adminMe ? (
        <div role="alert" className="rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] p-4 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          지원 관리자에게는 팀매치 모집 생성 권한이 없어요.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
            <div className="space-y-5">
              <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">모집 조건</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                <span className="mb-1 block">종목</span>
                <AdminSelect
                  ariaLabel="종목"
                  fullWidth
                  value={sportId}
                  onChange={(value) => { setSportId(value); setMatchFormat(''); }}
                  options={[
                    { value: '', label: '종목 선택' },
                    ...(sports ?? []).map((sport) => ({ value: sport.id, label: sport.name })),
                  ]}
                />
              </div>
              <div className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                <span className="mb-1 block">지역</span>
                <AdminSelect
                  ariaLabel="지역"
                  fullWidth
                  value={regionId}
                  onChange={setRegionId}
                  options={[
                    { value: '', label: '시·군·구 선택' },
                    ...regionOptions.map((region) => ({ value: region.id, label: region.name })),
                  ]}
                />
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">경기 정보</h2>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
              매치 제목
              <input aria-label="매치 제목" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} placeholder="예: 강남 주말 친선전" className={"mt-1 " + inputClass} />
            </label>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
              모집 안내 (선택)
              <textarea aria-label="모집 안내 (선택)" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={4} className={`${inputClass} mt-1 h-auto min-h-[112px] py-3`} />
            </label>
            <TeamMatchImagesField images={{ imageUrl, listImageUrl }} sport={selectedSport?.name}
              onChange={(field, value) => field === 'listImageUrl' ? setListImageUrl(value) : setImageUrl(value)}
              onUpload={uploadImage} onUploadingChange={setUploadingImage} disabled={createRecruitment.isPending} />
          </section>
            </div>
            <div className="space-y-5">
          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">경기 조건</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2"><TeamMatchLevelRangeField value={grade} onChange={setGrade} /></div>
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                경기방식
                <input aria-label="경기방식" list="admin-team-match-formats" value={matchFormat} onChange={(event) => setMatchFormat(event.target.value)} maxLength={20} placeholder="예: 5:5" className={"mt-1 " + inputClass} />
                <datalist id="admin-team-match-formats">{matchFormatOptions.map((format) => <option key={format} value={format} />)}</datalist>
              </label>
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                유니폼 색상
                <input aria-label="유니폼 색상" list="admin-team-match-uniforms" value={uniformColor} onChange={(event) => setUniformColor(event.target.value)} maxLength={20} placeholder="예: 파랑" className={"mt-1 " + inputClass} />
                <datalist id="admin-team-match-uniforms">{UNIFORM_COLOR_OPTIONS.map((color) => <option key={color} value={color} />)}</datalist>
              </label>
              <div className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                <span className="mb-1 block">성별 조건</span>
                <AdminSelect
                  ariaLabel="성별 조건"
                  fullWidth
                  value={genderRule}
                  onChange={setGenderRule}
                  options={GENDER_RULE_OPTIONS.map((gender) => ({
                    value: gender,
                    label: matchGenderRuleLabel(gender),
                  }))}
                />
              </div>
            </div>
            <MultiPresetChipSelector
              label="경기 스타일"
              options={MATCH_STYLE_OPTIONS}
              values={matchStyle}
              allowFreeText
              freeTextPlaceholder="목록에 없으면 직접 입력해 주세요"
              maxItems={3}
              onChange={setMatchStyle}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                총비용
                <div className="relative mt-1">
                  <input aria-label="총비용" type="number" min="0" step="1000" value={totalCost} onChange={(event) => setTotalCost(event.target.value)} className={inputClass + " pr-10"} />
                  <span className="pointer-events-none absolute right-3 top-3 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">원</span>
                </div>
              </label>
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                상대팀 부담금
                <div className="relative mt-1">
                  <input aria-label="상대팀 부담금" type="number" min="0" step="1000" value={opponentCost} onChange={(event) => setOpponentCost(event.target.value)} className={inputClass + " pr-10"} />
                  <span className="pointer-events-none absolute right-3 top-3 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">원</span>
                </div>
              </label>
            </div>
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">상대팀 부담금이 0원이면 무료 초청으로 안내돼요.</p>
            {costExceeded && <p role="alert" className="text-[length:var(--font-size-body-sm)] text-[var(--red700)]">상대팀 부담금은 총비용보다 클 수 없어요.</p>}
          </section>

          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">장소와 시간</h2>
            <PlacePicker label="경기 장소" value={place} onChange={setPlace} maxLength={PLACE_NAME_MAX_LENGTH.match} />
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                경기 시작
                <input aria-label="경기 시작" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} min={deadlineAt || undefined} className={"mt-1 " + inputClass} />
              </label>
              <label className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                경기 종료 (선택)
                <input aria-label="경기 종료 (선택)" type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} min={startsAt || undefined} className={"mt-1 " + inputClass} />
              </label>
            </div>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
              신청 마감 (선택)
              <input aria-label="신청 마감" type="datetime-local" value={deadlineAt} onChange={(event) => setDeadlineAt(event.target.value)} max={startsAt || undefined} className={"mt-1 " + inputClass} />
              <span className="mt-1 block text-[length:var(--font-size-caption)] font-normal text-[var(--text-muted)]">비워두면 경기 시작 전까지 신청을 받아요.</span>
            </label>
            {Object.entries(dateErrors).map(([field, message]) => <p key={field} role="alert" className="text-[length:var(--font-size-body-sm)] text-[var(--red700)]">{message}</p>)}
          </section>
            </div>
          </div>

          <div className="rounded-xl bg-[var(--surface-soft)] p-4 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
            두 번째 팀을 승인하면 매치가 자동으로 확정돼요.
          </div>

          <div className="flex justify-end">
            <AdminButton
              type="button"
              variant="primary"
              onClick={() => void submit()}
              disabled={!canSubmit || createRecruitment.isPending}
              className="w-full sm:w-auto"
            >
              {createRecruitment.isPending ? '모집 만드는 중…' : '팀 신청 모집 시작하기'}
            </AdminButton>
          </div>
        </div>
      )}

      <AdminToasts toasts={toasts} />
    </div>
  );
}
