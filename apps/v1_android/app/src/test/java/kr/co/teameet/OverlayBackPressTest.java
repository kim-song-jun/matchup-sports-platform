package kr.co.teameet;

import static org.junit.Assert.assertEquals;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.junit.Test;

public final class OverlayBackPressTest {
    private final OverlayBackPress backPress = new OverlayBackPress();
    private final List<Consumer<String>> questions = new ArrayList<>();
    private final List<Runnable> timeouts = new ArrayList<>();
    private final List<String> outcomes = new ArrayList<>();

    private void press(boolean hasEarlierEntry) {
        backPress.press(hasEarlierEntry, questions::add, (task, delay) -> timeouts.add(task),
            () -> outcomes.add("close"), () -> outcomes.add("navigate"));
    }

    @Test public void closesTheOverlayWhenThePageReportsOne() {
        press(true);
        questions.get(0).accept("true");
        timeouts.get(0).run();
        assertEquals(List.of("close"), outcomes);
    }

    @Test public void keepsNavigationWhenThePageHasNoOverlay() {
        press(true);
        questions.get(0).accept("false");
        press(true);
        questions.get(1).accept("null");
        assertEquals(List.of("navigate", "navigate"), outcomes);
    }

    @Test public void fallsBackOnTimeoutAndIgnoresTheLateAnswer() {
        press(true);
        timeouts.get(0).run();
        questions.get(0).accept("true");
        assertEquals(List.of("navigate"), outcomes);
    }

    @Test public void dropsPressesWhileWaitingAndAcceptsTheNextOne() {
        press(true);
        press(true);
        press(false);
        assertEquals(1, questions.size());
        questions.get(0).accept("true");
        press(true);
        // The first press's timer must not settle the second press.
        timeouts.get(0).run();
        questions.get(1).accept("false");
        assertEquals(List.of("close", "navigate"), outcomes);
    }

    @Test public void doesNotAskWhenThereIsNoEarlierEntry() {
        press(false);
        assertEquals(0, questions.size());
        assertEquals(List.of("navigate"), outcomes);
    }
}
