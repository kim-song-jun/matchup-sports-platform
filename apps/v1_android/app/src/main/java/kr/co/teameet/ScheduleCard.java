package kr.co.teameet;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationCompat;

/** 응답 대기·다음 일정 알림 카드. 판단은 {@link ScheduleCardPolicy}, 그리기는 {@link WidgetRenderer}. */
final class ScheduleCard {
    static final String ACTION_DISMISSED = "kr.co.teameet.widget.SCHEDULE_CARD_DISMISSED";
    static final String ACTION_REOPEN = "kr.co.teameet.widget.SCHEDULE_CARD_REOPEN";
    static final String EXTRA_KEY = "cardKey";
    private static final int NOTIFICATION_ID = 7002;
    private static final int OPEN_REQUEST = 13;

    private ScheduleCard() {}

    /** 카드를 맞춰 놓고, 다음에 깨어날 시각(없으면 -1)을 돌려준다. */
    static long sync(Context context, WidgetModel model, long now) {
        if (!LiveCard.allowed(context)) {
            cancel(context);
            return -1;
        }
        ScheduleCardPolicy.Card card = ScheduleCardPolicy.pick(model, WidgetTokenStore.cardAnswer(context), WidgetTokenStore.dismissedCards(context), now);
        if (card == null) cancel(context);
        else show(context, card, now);
        return ScheduleCardPolicy.nextWake(model, card, now);
    }

    private static void show(Context context, ScheduleCardPolicy.Card card, long now) {
        NotificationChannels.createSchedule(context);
        Intent dismissed = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_DISMISSED).putExtra(EXTRA_KEY, card.key());
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, NotificationChannels.SCHEDULE)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.notification_color))
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(WidgetRenderer.scheduleCard(context, card, now, false))
            .setCustomBigContentView(WidgetRenderer.scheduleCard(context, card, now, true))
            .setContentIntent(WidgetRenderer.openApp(context, "/my/schedule", OPEN_REQUEST))
            .setDeleteIntent(PendingIntent.getBroadcast(context, NOTIFICATION_ID, dismissed, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setTimeoutAfter(Math.max(1_000, card.untilMs - now))
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, builder.build());
    }

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
    }
}
