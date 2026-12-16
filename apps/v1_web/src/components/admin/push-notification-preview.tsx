import { SectionTitle } from '@/components/v1-ui/primitives';
import { NotificationTypeIcon, notificationVisualType } from '@/components/community/notification-visual';

/** Display examples only: no local notification, remote send, or target navigation. */
export function PushNotificationPreview({
  title,
  body,
  url,
  layout = 'stack',
  isPlaceholder = false,
}: {
  title: string;
  body: string | null;
  url?: string | null;
  layout?: 'stack' | 'grid';
  isPlaceholder?: boolean;
}) {
  const visualType = notificationVisualType('notice', url);
  const titleToneClass = isPlaceholder ? 'text-[var(--text-muted)]' : 'text-[var(--text-strong)]';
  const containerClass = layout === 'grid' ? 'grid min-w-0 gap-5 sm:grid-cols-2' : 'flex min-w-0 flex-col gap-4';

  return (
    <section className="min-w-0 space-y-4" aria-label="알림 표시 미리보기">
      <div>
        <SectionTitle title="알림 미리보기" compact />
        <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          기기마다 줄바꿈이 달라질 수 있어요.
        </p>
      </div>
      <div className={containerClass}>
        <div className="min-w-0 space-y-2">
          <h3 className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-muted)]">휴대폰 푸시</h3>
          <div
            className="tm-on-tint flex min-w-0 items-start gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-4 py-3.5"
            data-testid="phone-push-preview"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Service worker (`public/sw-push.js`) pushes `/brand/icon-192.png` directly */}
            <img
              src="/brand/icon-192.png"
              alt=""
              width={40}
              height={40}
              aria-hidden="true"
              className="size-10 shrink-0 rounded-xl object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                <span className="font-semibold">팀밋</span>
                <span>지금</span>
              </div>
              <p className={`mt-1 break-words text-[length:var(--font-size-label)] font-bold ${titleToneClass}`}>{title}</p>
              {body && <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-[length:var(--font-size-label)] text-[var(--text-body)]">{body}</p>}
            </div>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <h3 className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-muted)]">앱 알림함</h3>
          <div
            className="flex min-w-0 gap-3 rounded-2xl border border-[var(--blue100)] bg-[var(--bg)] p-4"
            data-testid="inbox-push-preview"
          >
            <span
              className="grid size-[42px] shrink-0 place-items-center rounded-xl bg-[var(--blue50)] text-[var(--blue500)]"
              aria-hidden="true"
            >
              <NotificationTypeIcon type={visualType} size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className={`break-words text-[length:var(--font-size-body)] font-extrabold ${titleToneClass}`}>{title}</p>
                <span className="size-1.5 shrink-0 rounded-full bg-[var(--blue500)]" aria-hidden="true" />
              </div>
              {body && <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{body}</p>}
              <p className="mt-2 text-[length:var(--font-size-caption)] font-bold text-[var(--text-caption)]">방금 전</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
