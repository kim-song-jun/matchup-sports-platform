'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ADMIN_INPUT_CLASS, ADMIN_TEXTAREA_CLASS, AdminButton, AdminToasts, useAdminToast } from '@/components/admin';
import { PlacePicker } from '@/components/v1-ui/place-picker';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useAdminNearby, useCreateVenue, useUpdateVenue } from '@/hooks/use-v1-rental';
import { V1ApiError } from '@/lib/api-client';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { placeFromView, type PlaceValue } from '@/lib/place';
import { AMENITY_OPTIONS, type RentalCourtInput, type RentalVenue } from '@/types/rental';
import { OwnerPicker } from './owner-picker';
import { VenueAdPanel } from './venue-ad-panel';
import { VenuePhotos } from './venue-photos';

const INPUT = ADMIN_INPUT_CLASS;
const CARD = 'rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5';

const FIELD_LABELS: Record<string, string> = { name: '구장 이름', phone: '전화번호', address: '주소', parkingFee: '주차 요금', parkingSpaces: '주차 가능 대수', courts: '코트 이름·크기·대관료' };

/** 서버가 어느 칸이 틀렸는지 알려 준 경우 그 칸 이름을 문장에 넣는다. */
function saveErrorMessage(error: unknown) {
  const details = error instanceof V1ApiError && error.code === 'VALIDATION_ERROR' && Array.isArray(error.details) ? (error.details as { field?: string }[]) : [];
  const labels = [...new Set(details.map((d) => FIELD_LABELS[d.field ?? ''] ?? d.field).filter(Boolean))];
  return labels.length ? `${labels.join(', ')}을(를) 다시 확인해 주세요.` : extractOperatorErrorMessage(error, '저장하지 못했어요.');
}

const emptyCourt = (n: number): RentalCourtInput => ({
  name: `${String.fromCharCode(64 + n)}코트`, sizeLabel: '', format: '5vs5', indoor: false, floor: 'artificial_turf',
  slotMinutes: 120, priceWon: 100_000, bookingMode: 'approval', discountEnabled: true,
});

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
      {label}
      {children}
    </label>
  );
}

/** 구장 등록·수정. 코트는 등록할 때 같이 보내고, 등록 뒤에는 구장 상세의 「코트 관리」·「영업시간·가격」 탭에서 다룬다. */
export function VenueForm({
  venue,
  onToast,
}: {
  venue?: RentalVenue;
  onToast?: (message: string, variant?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const canWrite = useAdminCanWrite();
  const { toasts, showToast: showLocalToast, dismiss } = useAdminToast();
  const showToast = onToast ?? showLocalToast;
  const create = useCreateVenue();
  const update = useUpdateVenue();
  const [name, setName] = useState(venue?.name ?? '');
  const [phone, setPhone] = useState(venue?.phone ?? '');
  const [address, setAddress] = useState(venue?.address ?? '');
  // 지도 핀. 검색에서 고른 장소만 좌표가 있고, 그래야 이용자 「지도로 보기」에 나온다.
  const [place, setPlace] = useState<PlaceValue | null>(() =>
    venue && venue.latitude !== null && venue.longitude !== null
      ? placeFromView({ name: venue.name, address: venue.address, latitude: venue.latitude, longitude: venue.longitude, provider: venue.placeProvider === 'kakao' ? 'kakao' : null, providerPlaceId: venue.placeProviderId })
      : null,
  );
  const [photoUrls, setPhotoUrls] = useState<string[]>(venue?.photoUrls ?? []);
  const [parkingSpaces, setParkingSpaces] = useState(venue?.parkingSpaces?.toString() ?? '');
  const [parkingFee, setParkingFee] = useState(venue?.parkingFee ?? '');
  const [nearbyStation, setNearbyStation] = useState(venue?.nearbyStation ?? '');
  const [nearbyParking, setNearbyParking] = useState(venue?.nearbyParking ?? '');
  const lookupNearby = useAdminNearby();
  const [amenities, setAmenities] = useState<string[]>(venue?.amenities ?? []);
  const [rules, setRules] = useState((venue?.usageRules ?? []).join('\n'));
  const [d24, setD24] = useState(String(venue?.discount24hPercent ?? 0));
  const [d6, setD6] = useState(String(venue?.discount6hPercent ?? 0));
  const [minPrice, setMinPrice] = useState(venue?.minPriceWon?.toString() ?? '');
  const [ownerUserId, setOwnerUserId] = useState(venue?.owner?.id ?? '');
  const [courts, setCourts] = useState<RentalCourtInput[]>(venue ? [] : [emptyCourt(1)]);
  // 등록은 됐는데 공개가 막힌 경우 — 다시 누르면 새로 만들지 않고 이 구장을 고친다.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const existingId = venue?.id ?? createdId;
  const pending = create.isPending || update.isPending;

  const patchCourt = (i: number, patch: Partial<RentalCourtInput>) => setCourts((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  // 서버의 공개 조건과 같은 세 가지. 공개하기 전에 무엇이 남았는지 보여 준다.
  const courtList = venue ? venue.courts : courts;
  const checks = [
    { label: '기본 정보', done: Boolean(name.trim() && address.trim()) },
    { label: '코트 이름과 크기', done: courtList.length > 0 && courtList.every((c) => c.name.trim() && c.sizeLabel.trim()) },
    { label: '구장주 연결', done: Boolean(ownerUserId.trim()) },
  ];
  const left = checks.filter((c) => !c.done).length;

  // 저장하려면 꼭 필요한 칸. 서버도 같은 칸을 요구하므로, 보내기 전에 어느 칸인지 말해 준다.
  const missing = [
    !name.trim() && '구장 이름',
    !address.trim() && '주소',
    !existingId && courts.some((c) => !c.name.trim()) && '코트 이름',
    !existingId && courts.some((c) => !c.sizeLabel.trim()) && '코트 크기',
  ].filter((label): label is string => Boolean(label));
  const [tried, setTried] = useState(false);
  const bad = (invalid: boolean) => (tried && invalid ? `${INPUT} border-[var(--red500)]` : INPUT);

  async function save(publish: boolean) {
    if (missing.length) {
      setTried(true);
      showToast(`${missing.join(', ')}을(를) 채워 주세요.`, 'error');
      return;
    }
    const body = {
      name, phone: phone || null, address,
      ...(place?.kind === 'picked'
        ? { latitude: place.latitude, longitude: place.longitude, placeProvider: 'kakao' as const, placeProviderId: place.providerPlaceId }
        : { latitude: null, longitude: null, placeProvider: null, placeProviderId: null }),
      photoUrls,
      parkingSpaces: parkingSpaces === '' ? null : Number(parkingSpaces), parkingFee: parkingFee || null,
      nearbyStation: nearbyStation.trim() || null, nearbyParking: nearbyParking.trim() || null,
      amenities, usageRules: rules.split('\n').map((r) => r.trim()).filter(Boolean),
      discount24hPercent: Number(d24) || 0, discount6hPercent: Number(d6) || 0,
      minPriceWon: minPrice === '' ? null : Number(minPrice), ownerUserId: ownerUserId.trim() || null,
    };
    try {
      if (existingId) {
        await update.mutateAsync({ id: existingId, body: { ...body, ...(publish ? { status: 'published' as const } : {}) } });
        if (venue) showToast(publish ? '구장을 공개했어요.' : '저장했어요.');
        else router.replace(`/admin/venues/${existingId}`);
      } else {
        const { venue: created } = await create.mutateAsync({ ...body, courts });
        setCreatedId(created.id);
        if (publish) {
          try {
            await update.mutateAsync({ id: created.id, body: { status: 'published' } });
          } catch (error) {
            showToast(`구장은 저장했어요. ${extractOperatorErrorMessage(error, '공개하지 못했어요.')}`, 'error');
            return;
          }
        }
        router.replace(`/admin/venues/${created.id}`);
      }
    } catch (error) {
      showToast(saveErrorMessage(error), 'error');
    }
  }

  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-start">
    <div className="flex min-w-0 flex-col gap-4">
      <section className={CARD}>
        <h2 className="mb-3 font-bold text-[var(--text-strong)]">기본 정보</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="구장 이름"><input className={bad(!name.trim())} aria-invalid={tried && !name.trim()} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="전화번호"><input className={INPUT} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="주소"><input className={bad(!address.trim())} aria-invalid={tried && !address.trim()} value={address} onChange={(e) => setAddress(e.target.value)} /></Field></div>
          <div className="md:col-span-2">
            <PlacePicker
              label="지도 위치 (선택)"
              fieldTone="outlined"
              maxLength={80}
              value={place}
              onChange={(next) => {
                setPlace(next);
                if (next?.kind === 'picked' && next.address) setAddress(next.address);
                // 장소를 고르면 가까운 역·주차장을 찾아 두 칸을 채운다. 못 찾거나 실패해도 직접 적을 수 있다.
                if (next?.kind === 'picked') {
                  void lookupNearby(next.latitude, next.longitude).then((found) => {
                    if (found.station) setNearbyStation(found.station);
                    if (found.parking) setNearbyParking(found.parking);
                  }).catch(() => undefined);
                }
              }}
              manualHint="검색에서 고른 장소만 「지도로 보기」에 표시돼요."
            />
          </div>
          <div className="md:col-span-2"><VenuePhotos urls={photoUrls} onChange={setPhotoUrls} onError={(message) => showToast(message, 'error')} /></div>
        </div>
      </section>

      {!existingId && (
        <section className={CARD}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold text-[var(--text-strong)]">코트</h2>
            <AdminButton size="sm" variant="accent" onClick={() => setCourts((cs) => [...cs, emptyCourt(cs.length + 1)])}>코트 추가</AdminButton>
          </div>
          <div className="flex flex-col divide-y divide-[var(--list-row-border)]">
            {courts.map((court, i) => (
              <div key={i} className="grid gap-3 py-3 first:pt-0 last:pb-0 md:grid-cols-4">
                <Field label="이름"><input className={bad(!court.name.trim())} aria-invalid={tried && !court.name.trim()} value={court.name} onChange={(e) => patchCourt(i, { name: e.target.value })} /></Field>
                <Field label="크기"><input className={bad(!court.sizeLabel.trim())} aria-invalid={tried && !court.sizeLabel.trim()} placeholder="40×20m" value={court.sizeLabel} onChange={(e) => patchCourt(i, { sizeLabel: e.target.value })} /></Field>
                <Field label="인원">
                  <select className={INPUT} value={court.format} onChange={(e) => patchCourt(i, { format: e.target.value as RentalCourtInput['format'] })}>
                    <option value="5vs5">5vs5</option><option value="6vs6">6vs6</option>
                  </select>
                </Field>
                <Field label="1회 대관료(원)"><input className={INPUT} inputMode="numeric" value={court.priceWon} onChange={(e) => patchCourt(i, { priceWon: Number(e.target.value.replace(/\D/g, '')) })} /></Field>
                <Field label="이용 시간(분)"><input className={INPUT} inputMode="numeric" value={court.slotMinutes} onChange={(e) => patchCourt(i, { slotMinutes: Number(e.target.value.replace(/\D/g, '')) })} /></Field>
                <Field label="바닥">
                  <select className={INPUT} value={court.floor} onChange={(e) => patchCourt(i, { floor: e.target.value as RentalCourtInput['floor'] })}>
                    <option value="artificial_turf">인조잔디</option><option value="urethane">우레탄</option>
                  </select>
                </Field>
                <Field label="신청 방식">
                  <select className={INPUT} value={court.bookingMode} onChange={(e) => patchCourt(i, { bookingMode: e.target.value as RentalCourtInput['bookingMode'] })}>
                    <option value="approval">구장 확인 후 확정</option><option value="instant">바로 예약</option>
                  </select>
                </Field>
                <div className="flex items-end gap-3 pb-2 text-[length:var(--font-size-label)]">
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={court.indoor} onChange={(e) => patchCourt(i, { indoor: e.target.checked })} />실내</label>
                  {courts.length > 1 && <button type="button" className="text-[var(--red700)]" onClick={() => setCourts((cs) => cs.filter((_, j) => j !== i))}>삭제</button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={CARD}>
        <h2 className="mb-3 font-bold text-[var(--text-strong)]">주차와 시설</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="주차 가능 대수"><input className={INPUT} inputMode="numeric" value={parkingSpaces} onChange={(e) => setParkingSpaces(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="주차 요금"><input className={INPUT} placeholder="예: 무료, 시간당 1,000원" value={parkingFee} onChange={(e) => setParkingFee(e.target.value)} /></Field>
          <Field label="가까운 지하철역"><input className={INPUT} placeholder="장소를 고르면 채워져요" value={nearbyStation} onChange={(e) => setNearbyStation(e.target.value)} /></Field>
          <Field label="가까운 주차장"><input className={INPUT} placeholder="장소를 고르면 채워져요" value={nearbyParking} onChange={(e) => setNearbyParking(e.target.value)} /></Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {AMENITY_OPTIONS.map((a) => {
            const on = amenities.includes(a);
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => setAmenities((cur) => (on ? cur.filter((x) => x !== a) : [...cur, a]))}
                className={`h-8 rounded-full px-3 text-[length:var(--font-size-caption)] font-semibold transition-colors ${on ? 'bg-[var(--blue500)] text-white' : 'bg-[var(--surface-soft)] text-[var(--text-body)] hover:bg-[var(--grey200)]/70'}`}>
                {a}
              </button>
            );
          })}
        </div>
        <div className="mt-3"><Field label="이용 수칙 (한 줄에 하나)"><textarea className={`${ADMIN_TEXTAREA_CLASS} h-24`} value={rules} onChange={(e) => setRules(e.target.value)} /></Field></div>
      </section>

      <section className={CARD}>
        <h2 className="mb-3 font-bold text-[var(--text-strong)]">임박 할인</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="24시간 이내(%)"><input className={INPUT} inputMode="numeric" value={d24} onChange={(e) => setD24(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="6시간 이내(%)"><input className={INPUT} inputMode="numeric" value={d6} onChange={(e) => setD6(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="최저가(원)"><input className={INPUT} inputMode="numeric" value={minPrice} onChange={(e) => setMinPrice(e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
      </section>

      <section className={CARD}>
        <h2 className="mb-3 font-bold text-[var(--text-strong)]">구장주 계정</h2>
        <OwnerPicker value={ownerUserId} connectedName={venue?.owner ? (venue.owner.name ?? venue.owner.email ?? venue.owner.id) : null} connectedId={venue?.owner?.id ?? null} onChange={setOwnerUserId} />
        <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">연결하면 이 구장의 예약, 시간표, 할인만 다룰 수 있어요. 어드민은 열리지 않아요.</p>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <AdminButton variant="secondary" disabled={!canWrite || pending} onClick={() => void save(false)}>{existingId ? '저장' : '준비 중으로 저장'}</AdminButton>
        {!canWrite && <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">조회만 가능한 계정이에요.</span>}
      </div>
    </div>
      <aside className={`${CARD} flex flex-col gap-3 lg:sticky lg:top-[calc(var(--admin-sticky-top,56px)+16px)]`} aria-label="공개 준비">
        <h2 className="font-bold text-[var(--text-strong)]">{venue?.status === 'published' ? '공개 중이에요' : left ? `${left}가지가 남았어요` : '공개할 수 있어요'}</h2>
        <ul className="flex flex-col gap-2 text-[length:var(--font-size-label)]">
          {checks.map((c) => (
            <li key={c.label} className={`flex items-center gap-2 ${c.done ? 'text-[var(--text-strong)]' : 'text-[var(--text-muted)]'}`}>
              <span aria-hidden="true" className={`grid h-5 w-5 place-items-center rounded-full text-[length:var(--font-size-caption)] ${c.done ? 'bg-[var(--blue500)] text-white' : 'bg-[var(--surface-soft)]'}`}>{c.done ? '✓' : '–'}</span>
              {c.label}
              <span className="sr-only">{c.done ? '채움' : '남음'}</span>
            </li>
          ))}
        </ul>
        {venue?.status === 'published' ? (
          <AdminButton variant="subtle" disabled={!canWrite || pending} onClick={() => void update.mutateAsync({ id: venue.id, body: { status: 'draft' } }).then(() => showToast('준비 중으로 돌렸어요.')).catch((e) => showToast(extractOperatorErrorMessage(e, '바꾸지 못했어요.'), 'error'))}>공개 멈추기</AdminButton>
        ) : (
          <AdminButton variant="primary" disabled={!canWrite || pending || left > 0} onClick={() => void save(true)}>구장 공개하기</AdminButton>
        )}
        {venue ? (
          <div className="border-t border-[var(--list-row-border)] pt-3">
            <VenueAdPanel embedded venue={venue} canWrite={canWrite} onDone={(message, tone) => showToast(message, tone)} />
          </div>
        ) : null}
      </aside>
      {onToast ? null : <AdminToasts toasts={toasts} onDismiss={dismiss} />}
    </div>
  );
}
