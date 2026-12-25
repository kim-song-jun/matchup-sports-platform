package kr.co.teameet;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** 위젯 안에서 일어나는 일: 참석·불참 버튼, 경기 중 1분 갱신. 앱을 열지 않고 처리한다. */
public final class WidgetActionReceiver extends BroadcastReceiver {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        PendingResult pending = goAsync();
        if (WidgetUpdater.ACTION_REFRESH.equals(action)) {
            WidgetUpdater.refresh(context, pending::finish);
            return;
        }
        if (LiveCard.ACTION_DISMISSED.equals(action)) {
            // 사용자가 카드를 직접 밀어 닫았다 — 같은 경기는 다시 띄우지 않는다.
            String gameId = intent.getStringExtra(LiveCard.EXTRA_GAME_ID);
            if (gameId != null) WidgetTokenStore.saveDismissedCardGame(context, gameId);
            pending.finish();
            return;
        }
        if (ScheduleCard.ACTION_DISMISSED.equals(action)) {
            String key = intent.getStringExtra(ScheduleCard.EXTRA_KEY);
            if (key != null) WidgetTokenStore.dismissCard(context, key);
            pending.finish();
            return;
        }
        if (ScheduleCard.ACTION_REOPEN.equals(action)) {
            String scheduleId = intent.getStringExtra(WidgetRenderer.EXTRA_SCHEDULE_ID);
            JSONObject schedule = scheduleId == null ? null : WidgetTokenStore.cardAnswerJson(context, scheduleId);
            if (schedule != null) WidgetTokenStore.saveCardAnswer(context, schedule, null, System.currentTimeMillis());
            WidgetUpdater.renderCached(context, pending::finish);
            return;
        }
        if (WidgetRenderer.ACTION_RESPOND.equals(action)) {
            boolean fromCard = intent.getBooleanExtra(WidgetRenderer.EXTRA_FROM_CARD, false);
            String scheduleId = intent.getStringExtra(WidgetRenderer.EXTRA_SCHEDULE_ID);
            String status = intent.getStringExtra(WidgetRenderer.EXTRA_STATUS);
            Context app = context.getApplicationContext();
            EXECUTOR.execute(() -> {
                try {
                    respond(app, scheduleId, status, fromCard);
                } finally {
                    pending.finish();
                }
            });
            return;
        }
        pending.finish();
    }

    private static void respond(Context context, String scheduleId, String status, boolean fromCard) {
        String token = WidgetTokenStore.token(context);
        String saved = null;
        // 응답하면 목록에서 빠질 수 있어 먼저 일정 원본을 잡아 둔다.
        JSONObject schedule = fromCard && scheduleId != null ? cardSchedule(context, scheduleId) : null;
        if (token != null && scheduleId != null && ("GOING".equals(status) || "NOT_GOING".equals(status))) {
            try {
                saved = WidgetApi.respond(token, scheduleId, status);
            } catch (WidgetApi.Unauthorized e) {
                WidgetTokenStore.clear(context);
            } catch (Exception ignored) {
                // 네트워크가 안 되면 저장 실패로 알린다.
            }
        }
        if (saved != null && schedule != null) WidgetTokenStore.saveCardAnswer(context, schedule, saved, System.currentTimeMillis());
        String message = WidgetFormat.savedMessage(saved);
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(context, message, Toast.LENGTH_SHORT).show());
        WidgetUpdater.refresh(context, null);
    }

    private static JSONObject cardSchedule(Context context, String scheduleId) {
        try {
            String cached = WidgetTokenStore.cachedJson(context);
            JSONObject found = cached == null ? null : WidgetModel.findSchedule(cached, scheduleId);
            return found != null ? found : WidgetTokenStore.cardAnswerJson(context, scheduleId);
        } catch (JSONException e) {
            return null;
        }
    }
}
