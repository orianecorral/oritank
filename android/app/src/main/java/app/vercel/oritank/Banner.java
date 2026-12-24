package app.vercel.oritank;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the banner knows and how it moves on, with no Android in it.
 *
 * The page sends a plan: the sets in order, what each asks for and the rest after it. A tap on
 * the banner adds an event, kept until the page says it wrote it down (`acked`), so nothing is
 * lost while Android has the page asleep. Until then the events win over the plan.
 */
final class Banner {
    /** The rest and the next set trade places under the finger: a second tap this soon is an accident. */
    static final long TAP_GUARD_MS = 700;

    private JSONObject plan;
    private JSONArray events;
    private long tappedAt;

    Banner(String planJson, String eventsJson) {
        plan = object(planJson);
        events = array(eventsJson);
    }

    String planJson() {
        return plan == null ? null : plan.toString();
    }

    String eventsJson() {
        return events.toString();
    }

    JSONArray events() {
        return events;
    }

    boolean running() {
        return plan != null;
    }

    /** A newer plan, null when no Workout runs. Events the page has written down go. */
    void receive(JSONObject next, long acked) {
        JSONArray left = new JSONArray();
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if (e.optLong("n") > acked) left.put(e);
        }
        events = left;
        plan = next;
    }

    String label(String key) {
        JSONObject labels = plan == null ? null : plan.optJSONObject("labels");
        return labels == null ? "" : labels.optString(key);
    }

    /** The step to do now; null when all are done. */
    JSONObject current() {
        JSONArray steps = steps();
        int from = -1;
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if ("done".equals(e.optString("kind"))) from = indexOf(e.optString("id"));
        }
        if (from < 0) {
            int at = indexOf(plan == null ? "" : plan.optString("current"));
            if (at >= 0 && !isDone(steps.optJSONObject(at))) return steps.optJSONObject(at);
        }
        for (int i = from + 1; i < steps.length(); i++) if (!isDone(steps.optJSONObject(i))) return steps.optJSONObject(i);
        for (int i = 0; i < steps.length(); i++) if (!isDone(steps.optJSONObject(i))) return steps.optJSONObject(i);
        return null;
    }

    /** The rest under way, over or not; null when the next set is due. */
    JSONObject rest() {
        for (int i = events.length() - 1; i >= 0; i--) {
            JSONObject e = events.optJSONObject(i);
            if (e.has("rest")) return e.optJSONObject("rest");
        }
        return plan == null ? null : plan.optJSONObject("rest");
    }

    /** When the rest ends; 0 without one to count down. */
    long restEnd() {
        JSONObject rest = rest();
        return rest == null || rest.isNull("seconds") ? 0 : rest.optLong("startedAt") + rest.optLong("seconds") * 1000;
    }

    boolean resting(long now) {
        return restEnd() > now;
    }

    /** The set shown was done. Returns whether anything changed. */
    boolean done(String id, long now) {
        JSONObject step = current();
        if (step == null || !id.equals(step.optString("id")) || !step.optBoolean("tickable") || guarded(now)) return false;
        try {
            JSONObject event = event("done", now).put("id", id).put("fill", step.opt("fill"));
            events.put(event);
            JSONObject next = current();
            Object rest = JSONObject.NULL;
            boolean sameRound = next != null && next.optString("round").equals(step.optString("round"));
            if (!sameRound && step.optJSONObject("rest") != null) {
                JSONObject started = new JSONObject(step.optJSONObject("rest").toString()).put("startedAt", now);
                started.put("seconds", next == null ? JSONObject.NULL : chosenSeconds(started));
                rest = started;
            }
            event.put("rest", rest);
            return true;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The length last chosen here for the same rest, which the plan may not know yet. */
    private long chosenSeconds(JSONObject rest) {
        for (int i = events.length() - 1; i >= 0; i--) {
            JSONObject e = events.optJSONObject(i);
            JSONObject other = "resize".equals(e.optString("kind")) ? e.optJSONObject("rest") : null;
            if (other != null && rest.optString("key").equals(other.optString("key"))) return other.optLong("seconds");
        }
        return rest.optLong("seconds");
    }

    /** Where to open oritank: on the running Workout, else its first page. */
    String path() {
        String id = plan == null ? "" : plan.optString("workoutId");
        return id.isEmpty() ? "/" : "/workout/" + id + "/gym";
    }

    boolean resize(int by, long now) {
        JSONObject rest = rest();
        if (rest == null || !resting(now)) return false;
        try {
            long seconds = Math.min(15 * 60, Math.max(15, rest.optLong("seconds") + by));
            events.put(event("resize", now).put("rest", new JSONObject(rest.toString()).put("seconds", seconds)));
            return true;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    boolean skip(long now) {
        if (rest() == null || guarded(now)) return false;
        try {
            events.put(event("skip", now).put("rest", JSONObject.NULL));
            return true;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private boolean guarded(long now) {
        if (now - tappedAt < TAP_GUARD_MS) return true;
        tappedAt = now;
        return false;
    }

    /** Numbered by the clock, so a number is never used twice, even after a reinstall. */
    private JSONObject event(String kind, long now) throws JSONException {
        long last = events.length() == 0 ? 0 : events.optJSONObject(events.length() - 1).optLong("n");
        return new JSONObject().put("n", Math.max(now, last + 1)).put("kind", kind).put("at", now);
    }

    private boolean isDone(JSONObject step) {
        if (step.optBoolean("done")) return true;
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if ("done".equals(e.optString("kind")) && step.optString("id").equals(e.optString("id"))) return true;
        }
        return false;
    }

    private JSONArray steps() {
        JSONArray steps = plan == null ? null : plan.optJSONArray("steps");
        return steps == null ? new JSONArray() : steps;
    }

    private int indexOf(String id) {
        JSONArray steps = steps();
        for (int i = 0; i < steps.length(); i++) if (id.equals(steps.optJSONObject(i).optString("id"))) return i;
        return -1;
    }

    private static JSONObject object(String json) {
        try {
            return json == null ? null : new JSONObject(json);
        } catch (JSONException e) {
            return null;
        }
    }

    private static JSONArray array(String json) {
        try {
            return json == null ? new JSONArray() : new JSONArray(json);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
