package kr.co.teameet;

import java.util.function.BiConsumer;
import java.util.function.Consumer;

/**
 * Asks the page about an open overlay before a back press is treated as navigation.
 * WebView.goBack() skips history entries added without a user gesture; history.back() does not.
 */
final class OverlayBackPress {
    /** Must equal OVERLAY_STATE_KEY in apps/v1_web/src/lib/navigation-history.ts. */
    static final String OVERLAY_STATE_KEY = "__tmOverlay";
    static final long ANSWER_TIMEOUT_MILLIS = 500L;
    static final String QUERY_SCRIPT =
        "!!(history.state&&typeof history.state." + OVERLAY_STATE_KEY + "==='string')";
    static final String CLOSE_SCRIPT = "history.back()";

    private Object pending;

    /**
     * Runs closeOverlay or otherwise exactly once per accepted press. A press made while the page
     * has not answered yet is dropped, and an answer that arrives after the timeout is ignored.
     */
    void press(
        boolean hasEarlierEntry,
        Consumer<Consumer<String>> askPage,
        BiConsumer<Runnable, Long> schedule,
        Runnable closeOverlay,
        Runnable otherwise
    ) {
        if (pending != null) return;
        // Without an earlier entry history.back() does nothing, so a leftover marker must not swallow the press.
        if (!hasEarlierEntry) {
            otherwise.run();
            return;
        }
        Object ticket = new Object();
        pending = ticket;
        Consumer<String> settle = answer -> {
            if (pending != ticket) return;
            pending = null;
            ("true".equals(answer) ? closeOverlay : otherwise).run();
        };
        schedule.accept(() -> settle.accept(null), ANSWER_TIMEOUT_MILLIS);
        askPage.accept(settle);
    }
}
