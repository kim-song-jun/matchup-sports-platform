package kr.co.teameet;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;

final class NotificationChannels {
    static final String GENERAL = "teameet_general";
    static final String LIVE = "teameet_live";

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

    /** 경기 실시간 카드 — 소리·진동 없이 조용히 고정한다(득점마다 울리면 시끄럽다). */
    static void createLive(Context context) {
        NotificationChannel channel = new NotificationChannel(
            LIVE,
            context.getString(R.string.notification_channel_live),
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription(context.getString(R.string.notification_channel_live_description));
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }
}
