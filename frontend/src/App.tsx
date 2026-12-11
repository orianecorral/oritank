import { Navigate, Route, Routes } from "react-router";
import { LoginPage } from "./auth/LoginPage";
import { RequireAuth } from "./auth/RequireAuth";
import { ExerciseSheet } from "./catalog/ExerciseSheet";
import { ExerciseEditPage } from "./catalog/ExerciseEditPage";
import { ExercisesPage } from "./catalog/ExercisesPage";
import { Placeholder } from "./shell/Placeholder";
import { SettingsPage } from "./shell/SettingsPage";
import { Shell } from "./shell/Shell";
import { WorkoutPage } from "./workouts/WorkoutPage";
import { WorkoutTab } from "./workouts/WorkoutTab";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/workout" replace />} />
          <Route path="/workout" element={<WorkoutTab />} />
          <Route path="/workout/:workoutId" element={<WorkoutPage />} />
          <Route path="/program" element={<Placeholder titleKey="nav.program" />} />
          <Route path="/progress" element={<Placeholder titleKey="nav.progress" />} />
          <Route path="/exercises" element={<ExercisesPage />} />
          <Route path="/exercises/:id" element={<ExerciseSheet />} />
          <Route path="/exercises/new" element={<ExerciseEditPage />} />
          <Route path="/exercises/:id/edit" element={<ExerciseEditPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/workout" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
