package kr.co.teameet;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** 위젯 토큰(읽기 + 내 참석 응답 저장만 되는 값)과 마지막으로 받은 화면 데이터. 앱 전용 저장소에만 둔다. */
final class WidgetTokenStore {
    private static final String FILE = "teameet_widget";
    private static final String TOKEN = "token";
    private static final String CACHE = "home_json";
    private static final String CACHED_AT = "home_cached_at";
    private static final String LAST_ISSUE_ATTEMPT = "last_issue_attempt";
    private static final String LAST_REFRESH = "last_refresh";
    private static final String CARD_DISMISSED = "card_dismissed_game";

    private static final String CARD_ANSWER = "card_answer";
    private static final String CARDS_DISMISSED = "dismissed_schedule_cards";

    private WidgetTokenStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    /** 사용자가 알림 카드를 직접 닫은 경기 — 같은 경기는 다시 띄우지 않는다. */
    static String dismissedCardGame(Context context) {
        return prefs(context).getString(CARD_DISMISSED, null);
    }

    static void saveDismissedCardGame(Context context, String gameId) {
        prefs(context).edit().putString(CARD_DISMISSED, gameId).apply();
    }

    static Set<String> dismissedCards(Context context) {
        return prefs(context).getStringSet(CARDS_DISMISSED, Collections.emptySet());
    }

    static void dismissCard(Context context, String key) {
        Set<String> keys = new HashSet<>(dismissedCards(context));
        if (keys.size() >= 50) keys.clear(); // 지난 일정의 기록이라 비워도 된다.
        keys.add(key);
        prefs(context).edit().putStringSet(CARDS_DISMISSED, keys).apply();
    }

    /** 카드에서 한 응답. 서버 목록에서 그 일정이 빠져도 카드를 그릴 수 있게 일정 원본을 함께 둔다. */
    static void saveCardAnswer(Context context, JSONObject schedule, String status, long nowMs) {
        try {
            JSONObject value = new JSONObject().put("schedule", schedule).put("at", nowMs).putOpt("status", status);
            prefs(context).edit().putString(CARD_ANSWER, value.toString()).apply();
        } catch (JSONException ignored) {
            // 저장하지 못하면 카드만 다음 내용으로 넘어간다.
        }
    }

    static JSONObject cardAnswerJson(Context context, String scheduleId) {
        try {
            String raw = prefs(context).getString(CARD_ANSWER, null);
            JSONObject schedule = raw == null ? null : new JSONObject(raw).getJSONObject("schedule");
            return schedule != null && scheduleId.equals(schedule.optString("scheduleId")) ? schedule : null;
        } catch (JSONException e) {
            return null;
        }
    }

    static ScheduleCardPolicy.Answer cardAnswer(Context context) {
        String raw = prefs(context).getString(CARD_ANSWER, null);
        if (raw == null) return null;
        try {
            JSONObject value = new JSONObject(raw);
            return new ScheduleCardPolicy.Answer(WidgetModel.readSchedule(value.getJSONObject("schedule")),
                value.has("status") ? value.getString("status") : null, value.getLong("at"));
        } catch (JSONException e) {
            return null;
        }
    }

    static String token(Context context) {
        String value = prefs(context).getString(TOKEN, null);
        return value == null || value.isBlank() ? null : value;
    }

    static void saveToken(Context context, String token) {
        prefs(context).edit().putString(TOKEN, token).apply();
    }

    /** 로그아웃·토큰 폐기: 토큰과 캐시를 함께 지워 다른 사람 정보가 위젯에 남지 않게 한다. */
    static void clear(Context context) {
        prefs(context).edit().remove(TOKEN).remove(CACHE).remove(CACHED_AT).remove(CARD_ANSWER).remove(CARDS_DISMISSED).apply();
    }

    static void cache(Context context, String json, long nowMs) {
        prefs(context).edit().putString(CACHE, json).putLong(CACHED_AT, nowMs).apply();
    }

    static String cachedJson(Context context) {
        return prefs(context).getString(CACHE, null);
    }

    static long cachedAt(Context context) {
        return prefs(context).getLong(CACHED_AT, 0);
    }

    /** 이 시간 안에 이미 시도했으면 true — 페이지를 넘길 때마다 토큰을 새로 받지 않게. */
    static boolean issueAttemptedWithin(Context context, long nowMs, long windowMs) {
        return nowMs - prefs(context).getLong(LAST_ISSUE_ATTEMPT, 0) < windowMs;
    }

    static void markIssueAttempt(Context context, long nowMs) {
        prefs(context).edit().putLong(LAST_ISSUE_ATTEMPT, nowMs).apply();
    }

    static void clearIssueAttempt(Context context) {
        prefs(context).edit().remove(LAST_ISSUE_ATTEMPT).apply();
    }

    static boolean refreshedWithin(Context context, long nowMs, long windowMs) {
        return nowMs - prefs(context).getLong(LAST_REFRESH, 0) < windowMs;
    }

    static void markRefresh(Context context, long nowMs) {
        prefs(context).edit().putLong(LAST_REFRESH, nowMs).apply();
    }
}
