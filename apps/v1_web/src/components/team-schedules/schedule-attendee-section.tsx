'use client';

import { useId, useRef, useState } from 'react';
import { AlertBanner, SectionTitle } from '@/components/v1-ui/primitives';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { onTabListKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { useToast } from '@/components/v1-ui/toast';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { friendlyRsvpLabel, scheduleRsvpLabel } from '@/lib/v1-status-labels';
import type { ProxyAttendanceStatus, ScheduleAttendeeItem, ScheduleAttendeeListModel } from './team-schedules.types';
import styles from './team-schedules-detail.module.css';

type AttendeeStatus = ScheduleAttendeeItem['status'];

/** 기본은 참석, 옆으로 넘기면 미응답 → 불참. 대기는 정원이 차서 생긴 사람이 있을 때만 참석 다음에 끼운다. */
const PAGE_ORDER: readonly AttendeeStatus[] = ['GOING', 'WAITLISTED', 'NO_RESPONSE', 'NOT_GOING'];
const TONE_CLASS: Record<AttendeeStatus, string> = {
  GOING: styles.toneGoing,
  WAITLISTED: styles.toneWaitlisted,
  NO_RESPONSE: styles.toneNoResponse,
  NOT_GOING: styles.toneNotGoing,
};
const PAGE_LIMIT = 8;
const PROXY_CHOICES: readonly ProxyAttendanceStatus[] = ['NO_RESPONSE', 'GOING', 'NOT_GOING'];

/** 정원이 차 대기로 남은 사람도 팀장이 고른 값은 「참석」이다. */
const proxyValue = (item: ScheduleAttendeeItem): ProxyAttendanceStatus => (item.status === 'WAITLISTED' ? 'GOING' : item.status);

/** 내 응답을 바꾸는 액션과 분리한 팀원 응답 조회예요. */
export function ScheduleAttendeeSection({ model, friendlyMatch, onJumpToManagement }: {
  readonly model: ScheduleAttendeeListModel;
  readonly friendlyMatch: boolean;
  readonly onJumpToManagement?: () => void;
}) {
  const headingId = useId();
  const pagesRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<AttendeeStatus>('GOING');
  const [expanded, setExpanded] = useState<readonly AttendeeStatus[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { showToast, toast } = useToast();
  if (!model.visible) return null;

  const label = friendlyMatch ? friendlyRsvpLabel : scheduleRsvpLabel;
  const by = (status: AttendeeStatus) => model.items.filter((item) => item.status === status);
  const pages = PAGE_ORDER.filter((status) => status !== 'WAITLISTED' || by(status).length > 0);
  const current = pages.includes(selected) ? selected : 'GOING';
  const tabStops = rovingTabIndexes(pages.map((status) => ({ selected: status === current })));
  // 본인이 직접 답한 사람은 넣지 않는다 — 서버도 409 로 막는다. 내 응답은 위 「내 참석」에서 바꾼다.
  const settable =
    model.canProxy && model.viewerUserId !== null
      ? model.items.filter((item) => item.userId !== model.viewerUserId && (item.status === 'NO_RESPONSE' || item.proxied))
      : [];

  function openPage(status: AttendeeStatus) {
    const element = pagesRef.current;
    // 넘기는 동안 고른 탭이 흔들리지 않게, 탭 표시는 실제 스크롤 위치(onScroll)만 따른다.
    if (element && element.clientWidth > 0) element.scrollTo({ left: pages.indexOf(status) * element.clientWidth });
    else setSelected(status);
  }

  function followScroll() {
    const element = pagesRef.current;
    if (!element || element.clientWidth === 0) return;
    const next = pages[Math.round(element.scrollLeft / element.clientWidth)];
    if (next && next !== current) setSelected(next);
  }

  return (
    <section aria-labelledby={headingId}>
      <div className={styles.attendanceHeading}>
        <SectionTitle id={headingId} title={friendlyMatch ? '응답 현황' : '참석 현황'} compact />
        <div className={styles.attendanceHeadingActions}>
          {onJumpToManagement ? (
            <div className="tm-show-desktop">
              <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={onJumpToManagement}>
                운영으로 바로가기
              </button>
            </div>
          ) : null}
          {settable.length > 0 ? (
            <button type="button" className={`tm-btn tm-btn-sm tm-btn-neutral ${styles.settingsButton}`} onClick={() => setSettingsOpen(true)}>
              미응답 설정
            </button>
          ) : (
            <span className="tm-text-caption">멤버 {model.items.length}명</span>
          )}
        </div>
      </div>
      <div className={styles.attendanceBar} aria-hidden="true">
        {pages.map((status) => {
          const count = by(status).length;
          return count > 0 ? <i key={status} className={TONE_CLASS[status]} style={{ flexGrow: count }} /> : null;
        })}
      </div>
      <div
        className={styles.attendanceTabs}
        role="tablist"
        aria-label={friendlyMatch ? '응답 현황' : '참석 현황'}
        style={{ gridTemplateColumns: `repeat(${pages.length}, minmax(0, 1fr))` }}
        onKeyDown={onTabListKeyDown}
      >
        {pages.map((status, index) => (
          <button
            key={status}
            type="button"
            role="tab"
            id={`${headingId}-tab-${status}`}
            aria-controls={`${headingId}-page-${status}`}
            aria-selected={status === current}
            tabIndex={tabStops[index]}
            className="tm-text-label"
            onClick={() => openPage(status)}
          >
            <span className={`${styles.attendanceDot} ${TONE_CLASS[status]}`} aria-hidden="true" />
            <span>{label(status)} {by(status).length}</span>
          </button>
        ))}
      </div>
      <div ref={pagesRef} className={styles.attendancePages} onScroll={followScroll}>
        {pages.map((status) => {
          const people = by(status);
          const open = expanded.includes(status);
          return (
            <div
              key={status}
              role="tabpanel"
              id={`${headingId}-page-${status}`}
              aria-labelledby={`${headingId}-tab-${status}`}
              inert={status !== current}
            >
              {people.length === 0 ? (
                <p className={`tm-text-caption ${styles.attendeeEmpty}`}>해당하는 팀원이 없어요.</p>
              ) : (
                <ul className={styles.attendeeList}>
                  {(open ? people : people.slice(0, PAGE_LIMIT)).map((item) => (
                    <li key={item.userId} className={styles.attendeeRow}>
                      <UserAvatar imageUrl={item.profileImageUrl} size={28} />
                      <AttendeeName item={item} />
                      {item.absent ? <span className="tm-badge tm-badge-sm tm-badge-orange" style={{ flex: 'none' }}>결장</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              {people.length > PAGE_LIMIT ? (
                <button
                  type="button"
                  className={`tm-btn tm-btn-md tm-btn-neutral tm-btn-block ${styles.moreButton}`}
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? expanded.filter((value) => value !== status) : [...expanded, status])}
                >
                  {open ? '접기' : `${people.length - PAGE_LIMIT}명 더 보기`}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {settingsOpen && settable.length > 0 ? (
        <ProxyAttendanceSheet
          model={model}
          items={settable}
          label={label}
          onClose={() => setSettingsOpen(false)}
          onSaved={(count) => {
            setSettingsOpen(false);
            showToast(`${count}명의 응답을 저장했어요`);
          }}
        />
      ) : null}
      {toast}
    </section>
  );
}

function AttendeeName({ item }: { readonly item: ScheduleAttendeeItem }) {
  return (
    <span className={styles.attendeeName}>
      <span className="tm-text-label">{item.nickname}</span>
      {item.proxied ? <span className="tm-text-caption">대신 응답</span> : null}
    </span>
  );
}

/** 아직 답하지 않은 팀원의 응답을 한 번에 대신 정한다. 연 동안만 마운트되어 고르던 값이 남지 않는다. */
function ProxyAttendanceSheet({ model, items, label, onClose, onSaved }: {
  readonly model: ScheduleAttendeeListModel;
  readonly items: readonly ScheduleAttendeeItem[];
  readonly label: (status: string) => string;
  readonly onClose: () => void;
  readonly onSaved: (count: number) => void;
}) {
  const [draft, setDraft] = useState<Readonly<Record<string, ProxyAttendanceStatus>>>({});
  // 일부만 저장돼 목록이 새로 오면, 이미 저장된 사람은 값이 같아져 저절로 빠진다.
  const changes = items.flatMap((item) => {
    const status = draft[item.userId];
    return status && status !== proxyValue(item) ? [{ userId: item.userId, status, expectedVersion: item.version ?? 0 }] : [];
  });

  async function save() {
    if (await model.onSaveProxy(changes)) onSaved(changes.length);
  }

  return (
    <BottomSheet open title="미응답 설정" onClose={onClose} pending={model.proxyPending}>
      <p className={`tm-text-caption ${styles.sheetGuide}`}>
        아직 답하지 않은 멤버의 응답을 대신 정해요. 본인이 직접 답한 멤버는 바꿀 수 없어서 여기에 나오지 않아요.
      </p>
      <ul className={styles.sheetList}>
        {items.map((item) => (
          <li key={item.userId}>
            <UserAvatar imageUrl={item.profileImageUrl} size={32} />
            <AttendeeName item={item} />
            <div className={styles.sheetChoices} role="group" aria-label={`${item.nickname} 응답`}>
              {PROXY_CHOICES.map((status) => (
                <button
                  key={status}
                  type="button"
                  className="tm-text-caption"
                  aria-pressed={(draft[item.userId] ?? proxyValue(item)) === status}
                  disabled={model.proxyPending}
                  onClick={() => setDraft((prev) => ({ ...prev, [item.userId]: status }))}
                >
                  {label(status)}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {model.proxyError ? <div className={styles.sheetError}><AlertBanner tone="error" message={model.proxyError} /></div> : null}
      <button
        type="button"
        className={`tm-btn tm-btn-lg tm-btn-primary tm-btn-block ${styles.sheetSave}`}
        disabled={changes.length === 0 || model.proxyPending}
        onClick={() => void save()}
      >
        {model.proxyPending ? '저장하는 중…' : changes.length > 0 ? `${changes.length}명 저장` : '저장'}
      </button>
    </BottomSheet>
  );
}
