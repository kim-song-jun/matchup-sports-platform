export interface DeliveryChannel {
  /** Web: subscribed browsers. Native: registered devices. */
  targets: number;
  delivered: number;
  failed: number;
  /** The server has no keys for this channel. Unknown (absent) is not the same as off. */
  disabled?: boolean;
}

function toneClass(channel: DeliveryChannel): string {
  if (channel.disabled || channel.failed > 0) return 'border-[var(--tint-red-border)] bg-[var(--red50)] text-[var(--red700)]';
  if (channel.targets === 0) return 'border-[var(--tint-orange-border)] bg-[var(--orange50)] text-[var(--orange700)]';
  return 'border-[var(--tint-blue-border)] bg-[var(--blue50)] text-[var(--blue700)]';
}

function message(channel: DeliveryChannel, unit: string, offText: string, emptyText: string): string {
  if (channel.disabled) return offText;
  if (channel.targets === 0) return emptyText;
  const failed = channel.failed > 0 ? `, ${channel.failed}${unit} 실패` : '';
  return `${channel.targets}${unit} 중 ${channel.delivered}${unit} 전송${failed}`;
}

/**
 * Web and app are separate lines on purpose: merged, a phone that received the push would hide a broken browser
 * subscription, and the reverse would hide an app outage. Zero targets reads as a sentence, not a bare "0".
 */
export function PushCampaignDeliveryNote({ web, native }: { web: DeliveryChannel | null; native: DeliveryChannel | null }) {
  const lines = [
    web && {
      label: '웹 푸시',
      channel: web,
      text: message(web, '건', '서버에 웹 푸시 키가 없어 웹 푸시가 꺼져 있어요. 알림함에만 남았어요.', '브라우저 알림을 켠 사용자가 없어 웹 푸시는 나가지 않았어요.'),
    },
    native && {
      label: '앱 푸시',
      channel: native,
      text: message(native, '대', '서버에 앱 푸시 키가 없어 앱 푸시가 꺼져 있어요. 알림함에만 남았어요.', '앱에서 알림을 켠 기기가 없어 앱 푸시는 나가지 않았어요.'),
    },
  ].filter((line): line is NonNullable<typeof line> => Boolean(line));
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {lines.map((line) => (
        <p key={line.label} className={`rounded-xl border px-3 py-3 text-[length:var(--font-size-label)] leading-relaxed ${toneClass(line.channel)}`}>
          <span className="font-semibold">{line.label} </span>
          {line.text}
        </p>
      ))}
    </div>
  );
}
