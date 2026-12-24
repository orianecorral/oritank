package app.vercel.oritank;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class BannerTest {
    private static String step(String id, String round, boolean done) {
        return "{\"id\":\"" + id + "\",\"round\":\"" + round + "\",\"name\":\"Dips\",\"line\":\"20 kg x 5\",\"tickable\":true,\"done\":" + done
            + ",\"fill\":{\"load_kg\":20,\"reps\":5},\"rest\":{\"seconds\":120,\"key\":\"dips\",\"lastId\":\"" + id + "\"}}";
    }

    private static JSONObject plan(String current, String... steps) throws Exception {
        return new JSONObject("{\"current\":\"" + current + "\",\"rest\":null,\"labels\":{\"rest\":\"Repos\"},\"steps\":[" + String.join(",", steps) + "]}");
    }

    private static Banner with(JSONObject plan) {
        Banner banner = new Banner(null, null);
        banner.receive(plan, 0);
        return banner;
    }

    @Test
    public void aSetDoneStartsItsRestThenShowsTheNext() throws Exception {
        Banner banner = with(plan("a", step("a", "1", false), step("b", "2", false)));
        assertTrue(banner.done("a", 10_000));
        assertEquals("b", banner.current().getString("id"));
        assertEquals(130_000, banner.restEnd());
        assertTrue(banner.resting(129_999));
        assertFalse(banner.resting(130_000));
        assertTrue(banner.resize(15, 20_000));
        assertEquals(145_000, banner.restEnd());
        assertTrue(banner.skip(30_000));
        assertEquals(0, banner.restEnd());
    }

    @Test
    public void noRestInsideARound() throws Exception {
        Banner banner = with(plan("a", step("a", "1", false), step("b", "1", false), step("c", "2", false)));
        banner.done("a", 10_000);
        assertNull(banner.rest());
        banner.done("b", 20_000);
        assertEquals(140_000, banner.restEnd());
    }

    @Test
    public void theLastSetHasNothingToWaitFor() throws Exception {
        Banner banner = with(plan("a", step("a", "1", false)));
        banner.done("a", 10_000);
        assertNull(banner.current());
        assertNotNull(banner.rest());
        assertEquals(0, banner.restEnd());
    }

    @Test
    public void aSecondTapIsAnAccidentAndAnOldButtonDoesNothing() throws Exception {
        Banner banner = with(plan("a", step("a", "1", false), step("b", "1", false)));
        assertTrue(banner.done("a", 10_000));
        assertFalse(banner.done("b", 10_300));
        assertFalse(banner.done("a", 20_000));
        assertEquals(1, banner.events().length());
    }

    @Test
    public void eventsStayUntilThePageWroteThemDown() throws Exception {
        String[] fresh = {step("a", "1", false), step("b", "2", false), step("c", "3", false)};
        Banner banner = with(plan("a", fresh));
        banner.done("a", 10_000);
        banner.skip(20_000);
        banner.done("b", 30_000);
        // Stopped by Android, then started again.
        Banner again = new Banner(banner.planJson(), banner.eventsJson());
        assertEquals("c", again.current().getString("id"));
        // An older plan changes nothing; the page then answers for the first two.
        again.receive(plan("a", fresh), 0);
        assertEquals("c", again.current().getString("id"));
        again.receive(plan("b", step("a", "1", true), step("b", "2", false), step("c", "3", false)), 20_000);
        assertEquals(1, again.events().length());
        assertEquals("c", again.current().getString("id"));
        assertEquals(150_000, again.restEnd());
    }

    @Test
    public void aRestMadeLongerStaysSoForTheNextSets() throws Exception {
        Banner banner = with(plan("a", step("a", "1", false), step("b", "2", false), step("c", "3", false)));
        banner.done("a", 10_000);
        banner.resize(15, 11_000);
        banner.skip(12_000);
        banner.done("b", 20_000);
        assertEquals(20_000 + 135_000, banner.restEnd());
    }

    @Test
    public void aSkippedExerciseComesBackAtTheEnd() throws Exception {
        Banner banner = with(plan("b", step("a", "1", false), step("b", "2", false)));
        banner.done("b", 10_000);
        assertEquals("a", banner.current().getString("id"));
    }
}
