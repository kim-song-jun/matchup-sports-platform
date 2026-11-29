package kr.co.teameet;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import androidx.core.app.NotificationCompat;
import java.util.Map;

/**
 * 진행 중인 내 팀 경기를 알림창·잠금화면에 고정하는 카드(아이폰의 실시간 카드에 해당).
 * 위젯과 같은 갱신 길({@link WidgetUpdater}) 위에서 움직이고, 득점·종료는 서버의 `widget_refresh` 푸시가 깨워 준다.
 */
final class LiveCard {
    static final String ACTION_DISMISSED = "kr.co.teameet.widget.CARD_DISMISSED";
    static final String EXTRA_GAME_ID = "gameId";
    private static final int NOTIFICATION_ID = 7001;
    private static final int OPEN_REQUEST = 12;

    private LiveCard() {}

    /** 알림 권한과 동의가 있을 때만 카드를 쓴다(없으면 위젯만). */
    static boolean allowed(Context context) {
        return PushDeliveryPolicy.shouldDisplay(PushPermission.isGranted(context), InstallationIdentity.isOptedIn(context));
    }

    static void sync(Context context, WidgetPlan plan, long now, Map<String, Bitmap> logos) {
        WidgetModel.Live live = plan.kind == WidgetPlan.Kind.LIVE ? plan.live : null;
        if (!allowed(context) || !LiveCardPolicy.shouldShow(live, WidgetTokenStore.dismissedCardGame(context), now)) {
            cancel(context);
            return;
        }
        NotificationChannels.createLive(context);
        boolean ended = "ENDED".equals(live.state);
        Intent dismissed = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_DISMISSED).putExtra(EXTRA_GAME_ID, live.gameId);
        NotificationCompat.Builder card = new NotificationCompat.Builder(context, NotificationChannels.LIVE)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.notification_color))
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(WidgetRenderer.card(context, live, now, logos, false))
            .setCustomBigContentView(WidgetRenderer.card(context, live, now, logos, true))
            .setContentIntent(WidgetRenderer.openApp(context, null, OPEN_REQUEST))
            .setDeleteIntent(PendingIntent.getBroadcast(context, NOTIFICATION_ID, dismissed, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(!ended)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        if (ended) card.setTimeoutAfter(LiveCardPolicy.endedRemainingMs(live, now));
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, card.build());
    }

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
    }
}
