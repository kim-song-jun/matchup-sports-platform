package kr.co.teameet;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;

final class NotificationChannels {
    static final String GENERAL = "teameet_general";
    static final String LIVE = "teameet_live_card";
    static final String SCHEDULE = "teameet_schedule_card";
    /** 낮은 중요도였던 예전 채널 — 무음 알림을 잠금화면에서 숨기는 폰에서 카드가 안 보였다. */
    private static final String OLD_LIVE = "teameet_live";

    private NotificationChannels() {}

    static void create(Context context) {
        NotificationChannel channel = new NotificationChannel(
            GENERAL,
            context.getString(R.string.notification_channel_general),
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(context.getString(R.string.notification_channel_general_description));
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    /** 경기 실시간 카드 — 잠금화면에 보이도록 기본 중요도로 두되 소리·진동은 끈다(득점마다 울리면 시끄럽다). */
    static void createLive(Context context) {
        createQuiet(context, LIVE, OLD_LIVE, R.string.notification_channel_live, R.string.notification_channel_live_description);
    }

    static void createSchedule(Context context) {
        createQuiet(context, SCHEDULE, null, R.string.notification_channel_schedule, R.string.notification_channel_schedule_description);
    }

    private static void createQuiet(Context context, String id, String oldId, int name, int description) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel old = oldId == null ? null : manager.getNotificationChannel(oldId);
        // 채널 중요도는 만든 뒤 바꿀 수 없어 새 채널로 옮긴다. 예전 채널을 꺼 둔 사람은 계속 꺼 둔다.
        boolean blocked = old != null && old.getImportance() == NotificationManager.IMPORTANCE_NONE;
        NotificationChannel channel = new NotificationChannel(id, context.getString(name),
            blocked ? NotificationManager.IMPORTANCE_NONE : NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(context.getString(description));
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
        if (old != null) manager.deleteNotificationChannel(oldId);
    }
}
