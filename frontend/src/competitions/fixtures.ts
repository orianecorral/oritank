import { exercise } from "../catalog/fixtures";

/** The seeded Competition Lifts, with the ids the Rulesets file names. Invented otherwise. */
export const MUSCLE_UP = exercise("0d46227f-eff4-5abe-8b67-e5f532e50f7f", "Muscle-up", {
  load_kind: "weighted_bodyweight",
  is_competition_lift: true,
});
export const PULL_UP = exercise("94b87104-6de2-50db-a7a2-e5c66e8692ef", "Weighted pull-up", {
  load_kind: "weighted_bodyweight",
  is_competition_lift: true,
});
export const CHIN_UP = exercise("82588ed5-3c7e-56bd-bd3c-672116ec3db0", "Weighted chin-up", {
  load_kind: "weighted_bodyweight",
  is_competition_lift: true,
});
export const DIP = exercise("4dd83c27-aea0-5062-acf4-c430c90c4afe", "Weighted dip", {
  load_kind: "weighted_bodyweight",
  is_competition_lift: true,
});
export const COMP_SQUAT = exercise("96510eda-7ec4-50ff-b9b0-7bfb81eba989", "Squat", { is_competition_lift: true });

export const COMPETITION_LIFTS = [MUSCLE_UP, PULL_UP, CHIN_UP, DIP, COMP_SQUAT];
