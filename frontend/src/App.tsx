import { Navigate, Route, Routes } from "react-router";
import { LoginPage } from "./auth/LoginPage";
import { ForgotPasswordPage } from "./auth/ForgotPasswordPage";
import { JoinPage } from "./auth/JoinPage";
import { DriveCallback } from "./drive/DriveCallback";
import { DriveUpdatePage } from "./drive/DriveUpdatePage";
import { DRIVE_CALLBACK } from "./drive/link";
import { MusicCallback } from "./music/MusicCallback";
import { MUSIC_CALLBACK } from "./music/session";
import { PrivacyPage } from "./auth/PrivacyPage";
import { RecentRepsPage } from "./reps/RecentRepsPage";
import { RepsPage } from "./reps/RepsPage";
import { RequireAuth } from "./auth/RequireAuth";
import { ResetPasswordPage } from "./auth/ResetPasswordPage";
import { CyclePage } from "./cycle/CyclePage";
import { ExerciseSheet } from "./catalog/ExerciseSheet";
import { ExerciseEditPage } from "./catalog/ExerciseEditPage";
import { ExercisesPage } from "./catalog/ExercisesPage";
import { NewCompetitionPage } from "./competitions/NewCompetitionPage";
import { GymPage } from "./gym/GymPage";
import { HevyImportPage } from "./hevy/HevyImportPage";
import { NotesPage } from "./notes/NotesPage";
import { ProgramEditor } from "./programs/ProgramEditor";
import { ProgramListPage } from "./programs/ProgramListPage";
import { ProgramImportPage } from "./programs/ProgramImportPage";
import { ProgramTab } from "./programs/ProgramTab";
import { SessionPage } from "./programs/SessionPage";
import { ProgressTab } from "./progress/ProgressTab";
import { SettingsPage } from "./shell/SettingsPage";
import { Shell } from "./shell/Shell";
import { HistoryPage } from "./workouts/HistoryPage";
import { WorkoutPage } from "./workouts/WorkoutPage";
import { WorkoutTab } from "./workouts/WorkoutTab";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route element={<RequireAuth />}>
        <Route path={MUSIC_CALLBACK} element={<MusicCallback />} />
        <Route path={DRIVE_CALLBACK} element={<DriveCallback />} />
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/workout" replace />} />
          <Route path="/workout" element={<WorkoutTab />} />
          <Route path="/workout/new-competition" element={<NewCompetitionPage />} />
          <Route path="/workout/import-hevy" element={<HevyImportPage />} />
          <Route path="/workout/notes" element={<NotesPage />} />
          <Route path="/workout/planned/:programId/:sessionId" element={<SessionPage from="workout" />} />
          <Route path="/workout/:workoutId" element={<WorkoutPage />} />
          <Route path="/workout/:workoutId/gym" element={<GymPage />} />
          <Route path="/workout/:workoutId/reps/:setId" element={<RepsPage />} />
          <Route path="/history/reps" element={<RecentRepsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/program" element={<ProgramTab />} />
          <Route path="/program/list" element={<ProgramListPage />} />
          <Route path="/program/import" element={<ProgramImportPage />} />
          <Route path="/program/:programId/edit" element={<ProgramEditor />} />
          <Route path="/program/:programId/update" element={<DriveUpdatePage />} />
          <Route path="/program/:programId/sessions/:sessionId" element={<SessionPage />} />
          <Route path="/progress" element={<ProgressTab />} />
          <Route path="/exercises" element={<ExercisesPage />} />
          <Route path="/exercises/:id" element={<ExerciseSheet />} />
          <Route path="/exercises/new" element={<ExerciseEditPage />} />
          <Route path="/exercises/:id/edit" element={<ExerciseEditPage />} />
          <Route path="/cycle" element={<CyclePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/workout" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
