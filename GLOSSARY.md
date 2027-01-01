# oritank

A personal training log for streetlifting and powerlifting. It plans what to lift, records what was lifted, and judges recorded lifts against competition rules.

## Language

### Planning

**Program**:
A planned sequence of **Sessions** the **Athlete** intends to follow.
_Avoid_: Prog (ambiguous with **Progress**), plan, routine

**Session**:
One planned training day within a **Program**: an ordered list of **Exercises** with target sets, reps and load.
_Avoid_: Routine, template

**Program Import**:
Turning a training-split spreadsheet into a **Program** exactly as written, after the **Athlete** reviews anything that couldn't be read.
_Avoid_: Upload, sync

**Program File**:
The spreadsheet in Google Drive a **Program** follows. When it changes, the **Athlete** sees which **Sessions** differ and chooses which to take; a Session already logged is never touched.
_Avoid_: Sync, source, sheet

**Program Generation**:
Drafting a new **Program** from the **Athlete**'s past Programs, **Progress** and a conversation about their goals.
_Avoid_: Auto-program, AI coach

**Week**:
One numbered week of a **Program**, holding its **Sessions**. It may carry a phase label such as build, peak or taper.

**Today's Session**:
The **Session** of the active **Program** the **Athlete** does next: one whose **Workout** is still open, else the next one planned from today on. In a Program without **Planned Days**, the first Session after the last logged one. Earlier Sessions not logged show as missed and can still be logged.
_Avoid_: Next workout, current day

**Planned Day**:
The calendar date a **Session** is meant for. Only the **Athlete** sets or moves it; moving it never changes the Session's content. Once logged, a Session shows on the day it was done.
_Avoid_: Schedule, due date

**Day Off**:
A date the **Athlete** marks as not available for training, with an optional reason. The app then offers to shift the Sessions on it, and never does so by itself.
_Avoid_: Rest day (a day with no Session), holiday

**Prescription**:
One planned **Exercise** within a **Session**: sets, reps or a rep range, and an intensity given as % of **Reference Max**, RPE or kg, plus any AMRAP, per-side, **EMOM** or **Superset** marking.
_Avoid_: Target, line, row

**Reference Max**:
The max the **Athlete** sets for an **Exercise**, against which percentage **Prescriptions** are worked out. For weighted bodyweight Exercises the percentage applies to total mass.
_Avoid_: 1RM (when you mean this set value), training max

**Attempt Plan**:
The planned opener, second and third **Attempts** per **Competition Lift** for a target **Competition**, with the Athlete's decision rules as written.
_Avoid_: Attempt selection, comp plan

**Exercise Schema**:
The demonstration media for an **Exercise**: a short video, animation or drawing. A **Variation** without its own uses its parent's.
_Avoid_: Human schema, illustration, GIF

**Exercise Sheet**:
The reference page for an **Exercise**: its **Exercise Schema**, primary and secondary muscles, steps, and common mistakes. For a **Competition Lift** it also shows the **Ruleset** criteria.
_Avoid_: Fiche, exercise detail

**Exercise Tag**:
A label such as Upper, Lower, Back, Pull ups or MU that groups **Exercises** so they are easier to find. An Exercise can carry several.
_Avoid_: Category (it is not exclusive), body part

**Alias**:
Another name that points to an **Exercise**, such as "CU" or "tractions lestées". The Athlete's display names and confirmed import spellings all become Aliases.
_Avoid_: Synonym, nickname

**Exercise Catalog**:
Every **Exercise** the **Athlete** can plan or log: a seeded library of common Exercises plus the Athlete's own custom Exercises and **Variations**.
_Avoid_: Exercise library, database

**Override**:
The **Athlete**'s private edit of a shared **Exercise**: its display name, **Exercise Tags**, load kind, load step or unilateral flag. The shared Exercise never changes, and other Athletes never see it. Resetting a field brings back the shared value.
_Avoid_: Custom field, local copy

**Merge**:
Folding one **Exercise** into another the **Athlete** keeps ("Merge into…"). The merged Exercise leaves the Athlete's **Exercise Catalog**; its history, PRs and **Aliases** count for the kept one. It is private to the Athlete.
_Avoid_: Delete, combine, dedupe

### Logging

**Note**:
What the **Athlete** writes about a **Workout**, one **Exercise** in it or one **Set**, with optional quick tags such as pain or hard. It belongs to that day. The coach's own words stay on the **Prescription** and are never edited by a Note.
_Avoid_: Comment, remark

**Cue**:
A short reminder the **Athlete** pins to an **Exercise**, shown every time that Exercise is trained: rack height, grip, a technical point. An Exercise can have several.
_Avoid_: Pinned note, tip

**Athlete**:
The person who trains and whose **Workouts** are logged. There is one Athlete for now; there may be several later.
_Avoid_: User, lifter

**Account**:
The login someone signs in with. It is separate from the **Athlete** whose training it holds; in v1 each Account has exactly one Athlete.
_Avoid_: User, profile

**Guest**:
Someone trying the app without an **Account** of their own. They get a private, throwaway one filled with invented training, erased after a day or as soon as they leave.
_Avoid_: Demo user, anonymous

**Guided Tour**:
A walk through the real tabs with a card on each saying what it is for. Offered to a **Guest** and to an **Athlete** with no **Workout** yet, and always available in the settings. It logs and creates nothing.
_Avoid_: Onboarding, tutorial

**Invitation**:
A link the owner of this oritank makes for one person, who creates their own **Account** with it, once. It shares nobody's training.
_Avoid_: Sign-up code

**Workout**:
What the **Athlete** actually did on a given day, as logged sets of weight × reps. A Workout may follow a **Session**, or it may be ad hoc.
_Avoid_: Session (that is the plan, not the record)

**Gym Mode**:
The running **Workout** shown one set at a time on the whole screen, with the **Rest** after each. It logs the same sets as the logbook and either can take over from the other.
_Avoid_: Focus mode, player

**Dictation**:
Saying a set in **Gym Mode** instead of typing it: load, reps, RPE, and "done". The phone's own recogniser turns the voice into text, only after the **Athlete** agrees on that phone. What is not understood is never guessed.
_Avoid_: Voice assistant, voice command

**Music**:
Remote control, in **Gym Mode**, of the Spotify app the **Athlete** already uses: current title, pause, next, playlists. The link to Spotify stays on the phone and is never synced; no training data goes to Spotify.
_Avoid_: Player, Now playing

**Rest**:
The countdown between two sets in **Gym Mode**. Its length is the **Athlete**'s own per **Exercise**, kept on the phone and never synced. A Superset rests after the round, not inside it.
_Avoid_: Pause, break

**Exercise**:
A movement that can be planned or logged and that has its own PRs. Weighted pull-up and weighted chin-up are therefore two Exercises.
_Avoid_: Movement, lift (when you mean any exercise)

**Training PR**:
The **Athlete**'s best logged performance on an **Exercise** in a normal **Workout**.
_Avoid_: PR (on its own; say which kind)

**Competition PR**:
The **Athlete**'s best successful attempt on a **Competition Lift** at a meet. It is tracked separately from the **Training PR**, and either can be the higher one.
_Avoid_: Meet PR, total

**Total**:
The sum of the **Athlete**'s best successful **Attempt** on each **Competition Lift** of a **Ruleset** within one **Competition**. An estimated Total adds up current estimated maxes instead.
_Avoid_: Score, points

**Competition**:
A **Workout** held at a meet under a federation's **Ruleset**. Its lifts are recorded as **Attempts**, not sets.
_Avoid_: Meet, comp

**Attempt**:
One numbered try (1st, 2nd or 3rd) at a **Competition Lift** during a **Competition**, judged Good Lift or No Lift.
_Avoid_: Set (in a Competition)

**Weigh-in**:
A recorded bodyweight with its date. Each **Workout** uses the most recent Weigh-in to turn added or assisted load into total load.
_Avoid_: Bodyweight entry

**Drop Set**:
A single set in which the load is lowered step by step without rest, used for volume. Only its first step counts for **Training PRs** and e1RM.

**Superset**:
Two or more **Exercises** performed back to back as one unit within a **Session** or **Workout**, round by round. Each Exercise's sets count for its own **Training PRs**.

**EMOM**:
A timed block where a set starts at the top of every minute for a fixed number of minutes, alternating its **Exercises** if it has several. Each minute is done, missed or blank; the clock never marks one on its own.
_Avoid_: Interval (too general)

**Variation**:
An **Exercise** that modifies a parent Exercise, such as pause squat or high-bar squat as Variations of squat. It has its own PRs. A tempo or a pause becomes a Variation only when it is fixed and repeated. The Athlete's own Variation follows its parent's load kind, load step, **Exercise Tags** and **Exercise Schema** until that field is changed on the Variation.
_Avoid_: Accessory, modifier

**Uncounted Set**:
A logged set that does not meet the standard, typically because of bad form. It stays in history but is left out of PRs and e1RM.
_Avoid_: Bad set, invalid set

**Progress**:
How the **Athlete**'s logged performance changes over time: PRs and estimated maxes per **Exercise**.
_Avoid_: Prog, gains

**Health Day**:
What the **Athlete**'s watch measured on one date: the night that ended that morning, resting heart rate, Body Battery and steps. It is shown as it is, never turned into advice.
_Avoid_: Recovery score, readiness

**Workout Heart Rate**:
The heart rate during a **Workout**, cut out of the watch's all-day record between the Workout's start and end. No activity needs to be started on the watch.
_Avoid_: Cardio, activity

**Period**:
The days of menstruation the **Athlete** noted, from a first day to a last one. Off until they turn it on. The next one is an estimate; none of it is turned into advice or changes a **Program**.
_Avoid_: Cycle phase, block (a training block is not a Period)

### Judging

**Competition Lift**:
An **Exercise** that has a **Ruleset** to judge it against. Streetlifting lifts come first.
_Avoid_: Main lift

**Ruleset**:
A federation's written standard for what makes a **Competition Lift** valid. The first Rulesets are Final Rep and FNSL.
_Avoid_: Rules, standards

**Lift Video**:
A recording attached to one logged set or **Attempt**. It is kept for replay now and judged by **Verdicts** later.

**Rep Quality**:
What the phone measures on a video of one logged set: each rep's depth or height against the set's best, its speed and body angles, with images of the reps side by side. The video is analysed on the phone and not kept. It never says whether a rep is valid: that is a **Verdict**.
_Avoid_: Form score, rep count

**Verdict**:
Whether a **Lift Video** shows a valid rep under a **Ruleset**: Rep or No Rep, with the rule that caused a No Rep.
_Avoid_: Judgment, score
