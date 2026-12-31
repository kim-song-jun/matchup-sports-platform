'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { CheckIcon, XIcon } from 'lucide-react';
import { DateStrip } from '@/components/browse/date-strip';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { useToast } from '@/components/v1-ui/toast';
import { useV1MyTeams } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useRentalPublicVenue, useRentalVenueSlots, useRequestRental } from '@/hooks/use-v1-rental';
import { retryTransientFailure } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import { getLoginPathForRedirect } from '@/lib/session-storage';
import { normalizeMyTeamsResponse } from '@/lib/team-role';
import { AMENITY_OPTIONS } from '@/types/rental';
import { dayLabel, slotRange, won } from './rental-format';
import { RentalLocation } from './rental-location';
import { HomeVenueButton, VenueDistance, VenueNearby, VenueReviews, VenueTeamMatches, VenueTitle, VenueWeatherLine, parkingFeeLabel } from './venue-extras';
import styles from './rentals.module.css';

const FLOOR = { artificial_turf: '인조잔디', urethane: '우레탄' } as const;
const SECTIONS = [['book', '예약'], ['facility', '시설'], ['parking', '주차·위치'], ['rules', '이용 안내'], ['reviews', '후기']] as const;

const unique = <T,>(values: T[]) => [...new Set(values)];

export function RentalVenueClient({ venueId }: { venueId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [today] = useState(() => toKstDateString(new Date()));
  const [date, setDate] = useState(() => {
    const asked = params.get('date') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked >= today ? asked : today;
  });
  const [picked, setPicked] = useState(() => ({ courtId: params.get('court') ?? '', startsAt: params.get('start') ?? '' }));
  const [who, setWho] = useState<'team' | 'me'>('team');
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>('book');
  const [teamId, setTeamId] = useState('');
  // 구장에 실명·전화번호가 넘어가므로 동의해야 신청할 수 있다(서버도 같은 값을 요구한다).
  const [agreed, setAgreed] = useState(false);

  const venue = useRentalPublicVenue(venueId);
  const slots = useRentalVenueSlots(venueId, date);
  const me = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const signedIn = Boolean(me.data?.user?.id) && !me.isError;
  const myTeams = useV1MyTeams(undefined, { enabled: signedIn });
  // 팀 이름으로 빌리는 건 팀장·매니저만 된다.
  const teams = normalizeMyTeamsResponse(myTeams.data).filter((team) => team.role !== 'member');
  const request = useRequestRental();
  const { showToast, toast } = useToast();

  if (venue.isError) {
    return <EmptyState title="구장을 찾을 수 없어요" sub="지금은 대관을 받지 않는 구장이에요." cta="다른 구장 보기" ctaHref="/rentals" />;
  }
  if (!venue.data) return <div className="tm-skeleton" style={{ height: 360, margin: 20 }} aria-hidden="true" />;
  const v = venue.data.venue;

  const courtSlots = v.courts.map((court) => ({
    court,
    slots: (slots.data?.courts.find((c) => c.courtId === court.id)?.slots ?? []).filter((slot) => slot.state !== 'past'),
  }));
  const free = courtSlots.flatMap(({ court, slots: list }) => list.filter((slot) => slot.state === 'free').map((slot) => ({ court, slot })));
  const selected = free.find(({ court, slot }) => court.id === picked.courtId && slot.startsAt === picked.startsAt) ?? free[0] ?? null;
  const team = teams.find((t) => t.teamId === teamId) ?? teams[0] ?? null;
  const asTeam = who === 'team' && team !== null;

  const submit = () => {
    if (!selected) return;
    if (!signedIn) {
      const back = `/rentals/${venueId}?${new URLSearchParams({ date, court: selected.court.id, start: selected.slot.startsAt })}`;
      router.push(getLoginPathForRedirect(back));
      return;
    }
    request.mutate(
      { courtId: selected.court.id, startsAt: selected.slot.startsAt, shareContactConsent: true, ...(asTeam ? { teamId: team.teamId } : {}) },
      {
        onSuccess: ({ booking }) => router.push(`/rentals/bookings/${booking.id}`),
        onError: (error) => showToast(extractErrorMessage(error, '예약을 신청하지 못했어요.'), 'info'),
      },
    );
  };

  const summary = selected ? (
    <>
      <div className={styles.kv}><span>대관료</span><span>{won(selected.slot.baseAmountWon)}</span></div>
      {selected.slot.discountPercent ? (
        <div className={styles.kv}><span>빈 시간 할인 {selected.slot.discountPercent}%</span><span>-{won(selected.slot.baseAmountWon - selected.slot.amountWon)}</span></div>
      ) : null}
      <div className={`${styles.kv} ${styles.total}`}><span>결제 금액</span><span>{won(selected.slot.amountWon)}</span></div>
    </>
  ) : null;
  const consent = signedIn ? (
    <label className={`tm-auth-check-row ${styles.consent}`}>
      <input type="checkbox" className="sr-only" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
      <span aria-hidden="true" className={`tm-auth-check${agreed ? ' tm-auth-check-on' : ''}`}>✓</span>
      <span>
        <b>[필수] {v.name}에 내 실명·휴대전화 번호를 전달하는 데 동의해요</b>
        <small>예약 확인과 연락에 써요. 동의해야 신청할 수 있어요.</small>
      </span>
    </label>
  ) : null;
  const submitButton = (
    <button type="button" className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" disabled={!selected || request.isPending || (signedIn && !agreed)} onClick={submit}>
      예약 신청
    </button>
  );

  const parking = v.parkingSpaces === null ? '정보 없음' : v.parkingSpaces === 0 ? '없어요' : `${v.parkingSpaces}대`;
  const facts = [
    ['구장 크기', unique(v.courts.map((c) => c.sizeLabel).filter(Boolean)).join(', ') || '정보 없음'],
    ['인원', unique(v.courts.map((c) => c.format)).join(' · ')],
    ['실내·실외', unique(v.courts.map((c) => (c.indoor ? '실내' : '실외'))).join(' · ')],
    ['바닥', unique(v.courts.map((c) => FLOOR[c.floor])).join(' · ')],
    ['코트', `${v.courts.length}면`],
    ['주차', parking],
  ];

  return (
    <div className={styles.page}>
      <div className={styles.gallery}>
        {v.photoUrls.length ? (
          v.photoUrls.map((url) => <img key={url} src={url} alt={`${v.name} 사진`} />)
        ) : (
          <div><SportIllustration sport="풋살" sizes="(min-width: 1024px) 720px, 100vw" /></div>
        )}
      </div>
      <div className={styles.split}>
        <div className={styles.section} style={{ gap: 24 }}>
          <div className={styles.section}>
            <div className={styles.venueHead}>
              <VenueTitle name={v.name}>
                <HomeVenueButton venueId={venueId} team={team ? { teamId: team.teamId, name: team.name } : null} />
              </VenueTitle>
              <p className={styles.note}>{v.address} <VenueDistance latitude={v.latitude} longitude={v.longitude} /></p>
              <div className={styles.inlineLinks}>
                <button type="button" className={styles.textLink} onClick={() => { void navigator.clipboard?.writeText(v.address).then(() => showToast('주소를 복사했어요'), () => showToast('주소를 복사하지 못했어요', 'info')); }}>주소 복사</button>
                {v.phone ? <a className={styles.textLink} href={`tel:${v.phone}`} aria-label={`전화하기 ${v.phone}`}>{v.phone}</a> : null}
              </div>
            </div>
            <dl className={styles.facts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          </div>
          <nav className={styles.anchors} aria-label="구장 정보">
            {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} aria-current={section === id ? 'true' : undefined} onClick={() => setSection(id)}>{label}</a>)}
          </nav>

          <section id="book" className={styles.section}>
            <DateStrip value={date} onChange={(next) => setDate(next ?? today)} />
            <VenueWeatherLine venueId={venueId} date={date} today={today} />
            {slots.isError ? (
              <ErrorState title="빈 시간을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void slots.refetch()} retryLabel="다시 불러오기" />
            ) : slots.isPending ? (
              <div className="tm-skeleton" style={{ height: 120 }} aria-hidden="true" />
            ) : (
              courtSlots.map(({ court, slots: list }) => (
                <div key={court.id} className={`${styles.section} ${styles.courtBlock}`}>
                  <h2 className={styles.court}>
                    {court.name} <small>{[court.sizeLabel, court.bookingMode === 'instant' ? '바로 예약' : '구장 확인 후 결제'].filter(Boolean).join(' · ')}</small>
                  </h2>
                  {list.length === 0 ? (
                    <p className={styles.note}>이 날은 열린 시간이 없어요.</p>
                  ) : (
                    <div className={styles.slots}>
                      {list.map((slot) => (
                        <button
                          key={slot.startsAt}
                          type="button"
                          className={styles.slot}
                          disabled={slot.state !== 'free'}
                          aria-pressed={selected?.court.id === court.id && selected.slot.startsAt === slot.startsAt}
                          onClick={() => setPicked({ courtId: court.id, startsAt: slot.startsAt })}
                        >
                          <span>{slotRange(slot.startsAt, slot.endsAt)}</span>
                          <small>
                            {slot.state !== 'free' ? '예약됨' : (
                              <>
                                {slot.discountPercent ? <em className={styles.discount}>{slot.discountPercent}% 할인 </em> : null}
                                {won(slot.amountWon)}
                              </>
                            )}
                          </small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {selected && signedIn ? (
              <fieldset className={`${styles.section} ${styles.who}`}>
                <legend className={styles.heading} style={{ marginBottom: 8 }}>누가 대관하나요?</legend>
                <div className={styles.two}>
                  <button type="button" className={styles.choice} aria-pressed={asTeam} disabled={!team} onClick={() => setWho('team')}>우리 팀</button>
                  <button type="button" className={styles.choice} aria-pressed={!asTeam} onClick={() => setWho('me')}>개인</button>
                </div>
                {asTeam && teams.length > 1 ? (
                  <select className="tm-input tm-input-select" aria-label="빌리는 팀" value={team.teamId} onChange={(event) => setTeamId(event.target.value)}>
                    {teams.map((t) => <option key={t.teamId} value={t.teamId}>{t.name}</option>)}
                  </select>
                ) : null}
                {!team && myTeams.isSuccess ? <p className={styles.note}>팀 이름으로는 팀장·매니저만 빌릴 수 있어요.</p> : null}
              </fieldset>
            ) : null}
          </section>

          <section id="facility" className={`${styles.section} ${styles.band}`}>
            <h2 className={styles.heading}>시설</h2>
            <ul className={styles.amenities}>
              {AMENITY_OPTIONS.map((name) => {
                const has = v.amenities.includes(name);
                return (
                  <li key={name} data-has={has}>
                    {has ? <CheckIcon size={18} strokeWidth={2.2} aria-hidden="true" /> : <XIcon size={18} strokeWidth={2.2} aria-hidden="true" />}
                    <b>{name}</b>
                    <span>{has ? '있어요' : '없어요'}</span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section id="parking" className={`${styles.section} ${styles.band}`}>
            <h2 className={styles.heading}>주차</h2>
            <div>
              <div className={styles.kv}><span>댈 수 있는 차</span><span>{parking}</span></div>
              {v.parkingFee ? <div className={styles.kv}><span>요금</span><span>{parkingFeeLabel(v.parkingFee)}</span></div> : null}
              <VenueNearby station={v.nearbyStation} parking={v.nearbyParking} />
              {v.parkingNote ? <p className={styles.note}>{v.parkingNote}</p> : null}
            </div>
            <h2 className={`${styles.heading} ${styles.headingNext}`}>위치</h2>
            <RentalLocation name={v.name} latitude={v.latitude} longitude={v.longitude} map />
            <div>
              <div className={styles.kv}><span>주소</span><span>{v.address}</span></div>
              {v.phone ? <div className={styles.kv}><span>전화</span><span>{v.phone}</span></div> : null}
            </div>
          </section>

          <section id="rules" className={`${styles.section} ${styles.band}`}>
            <h2 className={styles.heading}>이용 안내</h2>
            {v.usageRules.length ? <ul className={styles.rules}>{v.usageRules.map((rule) => <li key={rule}>{rule}</li>)}</ul> : <p className={styles.note}>아직 안내가 없어요.</p>}
            <p className={styles.note}>
              {v.infoCheckedOn ? `${dayLabel(v.infoCheckedOn)}에 구장이 확인한 정보예요. ` : ''}
              <Link className={styles.textLink} href="/my/inquiries/new">잘못된 정보 알리기</Link>
            </p>
          </section>

          <VenueReviews reviews={v.reviews} />
          <VenueTeamMatches venueId={venueId} />
        </div>

        <aside className={styles.aside} aria-label="예약 요약">
          {selected ? (
            <>
              <h2 className={styles.heading}>{selected.court.name}</h2>
              <p className={styles.note}>{dayLabel(date)} {slotRange(selected.slot.startsAt, selected.slot.endsAt)}</p>
              {summary}
              {consent}
              {submitButton}
            </>
          ) : (
            <p className={styles.note}>빈 시간이 있는 날짜를 골라 주세요.</p>
          )}
        </aside>
      </div>

      <div className={`tm-fixed-cta ${styles.mobileCta}`}>
        {selected ? consent : null}
        {submitButton}
      </div>
      {toast}
    </div>
  );
}
