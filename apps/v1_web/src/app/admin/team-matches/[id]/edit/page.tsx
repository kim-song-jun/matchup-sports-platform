'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AdminButton, AdminEmpty, AdminLinkButton, AdminPageHeader, AdminSelect, AdminTableSkeleton, AdminToasts, useAdminToast } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1MasterRegions,
  useV1UploadImages,
} from '@/hooks/use-v1-api';
import { useV1AdminMe } from '@/hooks/admin/use-v1-admin-console';
import {
  useV1AdminTeamMatch,
  useV1UpdateAdminTeamMatchRecruitment,
} from '@/hooks/admin/use-v1-admin-moderation';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import { teamMatchDateErrors } from '@/lib/team-match-dates';
import { V1_LEVELS } from '@/lib/v1-levels';
import { GENDER_RULE_OPTIONS, genderRuleLabel, matchGenderRuleLabel } from '@/lib/v1-status-labels';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import { placeFromView, toMatchPlacePayload, type PlaceValue, PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import { PlacePicker } from '@/components/v1-ui/place-picker';
import type { V1AdminTeamMatchDetail } from '@/types/api';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { TeamMatchImagesField } from '@/components/team-matches/team-match-images';

const inputClass = 'mt-1 min-h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60';

function EditForm({ teamMatch }: { teamMatch: V1AdminTeamMatchDetail }) {
  const router = useRouter();
  const { toasts, showToast } = useAdminToast();
  const { data: adminMe } = useV1AdminMe();
  const { data: regions } = useV1MasterRegions();
  const mutation = useV1UpdateAdminTeamMatchRecruitment(teamMatch.teamMatchId);
  const uploadImages = useV1UploadImages();
  const canWrite = useAdminCanWrite();
  const [title, setTitle] = useState(teamMatch.title);
  const [description, setDescription] = useState(teamMatch.description ?? '');
  const [imageUrl, setImageUrl] = useState(teamMatch.imageUrl ?? '');
  const [listImageUrl, setListImageUrl] = useState(teamMatch.listImageUrl ?? '');
  const [regionId, setRegionId] = useState(teamMatch.regionId);
  const [place, setPlace] = useState<PlaceValue | null>(
    () => placeFromView(teamMatch.place) ?? (teamMatch.placeName ? { kind: 'manual', name: teamMatch.placeName, address: teamMatch.placeAddress } : null),
  );
  const [startsAt, setStartsAt] = useState(isoToKstDatetimeLocal(teamMatch.startAt));
  const [endsAt, setEndsAt] = useState(isoToKstDatetimeLocal(teamMatch.endAt));
  const [deadlineAt, setDeadlineAt] = useState(isoToKstDatetimeLocal(teamMatch.deadlineAt));
  const [minLevelCode, setMinLevelCode] = useState(teamMatch.minLevelCode ?? '');
  const [maxLevelCode, setMaxLevelCode] = useState(teamMatch.maxLevelCode ?? '');
  const [matchFormat, setMatchFormat] = useState(teamMatch.matchFormat ?? '');
  const [matchStyle, setMatchStyle] = useState(teamMatch.matchStyle.join(', '));
  const [genderRule, setGenderRule] = useState(genderRuleLabel(teamMatch.genderRule));
  const [uniformColor, setUniformColor] = useState(teamMatch.uniformColor ?? '');
  const [costNote, setCostNote] = useState(teamMatch.costNote ?? '');
  const [rulesText, setRulesText] = useState(teamMatch.formatNote ?? '');
  const [uploading, setUploading] = useState(false);
  // 입력 원문(KST 벽시계)을 그대로 넘긴다 — 해석 실패는 검증이 필드 오류로 잡는다.
  const dateErrors = teamMatchDateErrors({
    startsAt,
    endsAt,
    deadlineAt,
    existingDeadlineAt: teamMatch.deadlineAt,
  });
  const canSubmit = canWrite && title.trim() !== '' && regionId !== '' && place !== null && startsAt !== '' && Object.keys(dateErrors).length === 0 && !uploading;

  const uploadImage = async (file: File) => {
    const result = await uploadImages.mutateAsync([file]);
    if (!result.urls[0]) throw new Error('이미지를 업로드하지 못했어요.');
    return result.urls[0];
  };

  const submit = async () => {
    const startsAtIso = kstDatetimeLocalToIso(startsAt);
    if (!canSubmit || !startsAtIso) return;
    try {
      const result = await mutation.mutateAsync({
        clientCommandId: randomUuid(),
        version: teamMatch.version,
        sportId: teamMatch.sportId,
        regionId,
        title: title.trim(),
        description: description.trim() || null,
        imageUrl: imageUrl || null,
        listImageUrl: listImageUrl || null,
        startsAt: startsAtIso,
        endsAt: kstDatetimeLocalToIso(endsAt),
        deadlineAt: kstDatetimeLocalToIso(deadlineAt),
        ...toMatchPlacePayload(place),
        costNote: costNote.trim() || null,
        rulesText: rulesText.trim() || null,
        minLevelCode: minLevelCode || null,
        maxLevelCode: maxLevelCode || null,
        genderRule: genderRule.trim() || null,
        matchFormat: matchFormat.trim() || null,
        matchStyle: matchStyle.split(',').map((value) => value.trim()).filter(Boolean).slice(0, 3),
        uniformColor: uniformColor.trim() || null,
      });
      router.push(result.detailRoute);
    } catch (error) {
      showToast(extractOperatorErrorMessage(error, '팀매치 모집을 수정하지 못했어요.'), 'error');
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <AdminPageHeader
        eyebrow="플랫폼 · 팀매치"
        title="팀매치 모집 수정"
        description="신청 팀을 확정하기 전까지 모집 조건을 수정할 수 있어요. 종목은 변경할 수 없어요."
        action={<AdminLinkButton href={`/admin/team-matches/${encodeURIComponent(teamMatch.teamMatchId)}`} variant="secondary" size="sm">상세로</AdminLinkButton>}
      />
      {!canWrite && adminMe ? (
        <div role="alert" className="rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] p-4 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">모집을 수정할 권한이 없어요.</div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">기본 정보</h2>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">종목<input aria-label="종목" value={teamMatch.sportName} disabled className={inputClass} /></label>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">제목<input aria-label="제목" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} className={inputClass} /></label>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">모집 안내<textarea aria-label="모집 안내" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={4} className={`${inputClass} py-3`} /></label>
            <div className="block text-[length:var(--font-size-body-sm)] font-medium">
              <span className="mb-1 block">지역</span>
              <AdminSelect
                ariaLabel="지역"
                fullWidth
                value={regionId}
                onChange={setRegionId}
                options={[
                  { value: '', label: '지역 선택' },
                  ...toDistrictRegionOptions(regions ?? []).map((region) => ({ value: region.id, label: region.name })),
                ]}
              />
            </div>
            <TeamMatchImagesField images={{ imageUrl, listImageUrl }} sport={teamMatch.sportName}
              onChange={(field, value) => field === 'listImageUrl' ? setListImageUrl(value) : setImageUrl(value)}
              onUpload={uploadImage} onUploadingChange={setUploading} disabled={mutation.isPending} />
          </section>

          <div className="space-y-5">
          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">장소와 시간</h2>
            <PlacePicker label="경기 장소" value={place} onChange={setPlace} maxLength={PLACE_NAME_MAX_LENGTH.match} />
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-[length:var(--font-size-body-sm)] font-medium">경기 시작<input aria-label="경기 시작" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} className={inputClass} /></label>
              <label className="text-[length:var(--font-size-body-sm)] font-medium">경기 종료<input aria-label="경기 종료" type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} className={inputClass} /></label>
            </div>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">신청 마감<input aria-label="신청 마감" type="datetime-local" value={deadlineAt} onChange={(event) => setDeadlineAt(event.target.value)} className={inputClass} /></label>
            {Object.entries(dateErrors).map(([field, message]) => <p key={field} role="alert" className="text-[length:var(--font-size-body-sm)] text-[var(--red700)]">{message}</p>)}
          </section>

          <section className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">경기 조건</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="text-[length:var(--font-size-body-sm)] font-medium">
                <span className="mb-1 block">최소 등급</span>
                <AdminSelect
                  ariaLabel="최소 등급"
                  fullWidth
                  value={minLevelCode}
                  onChange={setMinLevelCode}
                  options={[{ value: '', label: '미지정' }, ...V1_LEVELS.map((level) => ({ value: level.code, label: level.label }))]}
                />
              </div>
              <div className="text-[length:var(--font-size-body-sm)] font-medium">
                <span className="mb-1 block">최대 등급</span>
                <AdminSelect
                  ariaLabel="최대 등급"
                  fullWidth
                  value={maxLevelCode}
                  onChange={setMaxLevelCode}
                  options={[{ value: '', label: '미지정' }, ...V1_LEVELS.map((level) => ({ value: level.code, label: level.label }))]}
                />
              </div>
              <label className="text-[length:var(--font-size-body-sm)] font-medium">경기 형식<input aria-label="경기 형식" value={matchFormat} onChange={(event) => setMatchFormat(event.target.value)} maxLength={20} className={inputClass} /></label>
              <label className="text-[length:var(--font-size-body-sm)] font-medium">유니폼 색<input aria-label="유니폼 색" value={uniformColor} onChange={(event) => setUniformColor(event.target.value)} maxLength={20} className={inputClass} /></label>
              <div className="text-[length:var(--font-size-body-sm)] font-medium">
                <span className="mb-1 block">성별 조건</span>
                <AdminSelect
                  ariaLabel="성별 조건"
                  fullWidth
                  value={genderRule}
                  onChange={setGenderRule}
                  options={[{ value: '', label: '미지정' }, ...GENDER_RULE_OPTIONS.map((gender) => ({ value: gender, label: matchGenderRuleLabel(gender) }))]}
                />
              </div>
              <label className="text-[length:var(--font-size-body-sm)] font-medium">경기 성격<input aria-label="경기 성격" value={matchStyle} onChange={(event) => setMatchStyle(event.target.value)} placeholder="쉼표로 최대 3개" className={inputClass} /></label>
            </div>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">비용 안내<input aria-label="비용 안내" value={costNote} onChange={(event) => setCostNote(event.target.value)} maxLength={500} className={inputClass} /></label>
            <label className="block text-[length:var(--font-size-body-sm)] font-medium">경기 규칙<textarea aria-label="경기 규칙" value={rulesText} onChange={(event) => setRulesText(event.target.value)} maxLength={2000} rows={3} className={`${inputClass} py-3`} /></label>
          </section>
          </div>

          <div className="lg:col-span-2 flex justify-end">
            <AdminButton type="button" variant="primary" disabled={!canSubmit || mutation.isPending} onClick={() => void submit()} className="w-full sm:w-auto">
              {mutation.isPending ? '저장 중…' : '수정 내용 저장'}
            </AdminButton>
          </div>
        </div>
      )}
      <AdminToasts toasts={toasts} />
    </div>
  );
}

export default function AdminTeamMatchEditPage() {
  const params = useParams<{ id: string }>();
  const { data, isPending, isError, error, refetch } = useV1AdminTeamMatch(params.id);
  if (isPending) return <AdminTableSkeleton rows={6} />;
  if (isError || !data) return <AdminEmpty title="팀매치 정보를 불러오지 못했어요" description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')} action={<AdminButton type="button" variant="primary" onClick={() => void refetch()}>다시 시도</AdminButton>} />;
  if (!data.platformManaged || !['recruiting', 'closed'].includes(data.status) || data.league || data.tournament) return <AdminEmpty title="수정할 수 없는 팀매치예요" description="모집 중·마감된 팀매치만 고칠 수 있어요." action={<AdminLinkButton href={`/admin/team-matches/${encodeURIComponent(data.teamMatchId)}`} variant="secondary">상세로</AdminLinkButton>} />;
  return <EditForm key={data.version} teamMatch={data} />;
}
