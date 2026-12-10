import { Navigate, Route, Routes } from "react-router";
import { LoginPage } from "./auth/LoginPage";
import { RequireAuth } from "./auth/RequireAuth";
import { ExercisesPage } from "./catalog/ExercisesPage";
import { Placeholder } from "./shell/Placeholder";
import { SettingsPage } from "./shell/SettingsPage";
import { Shell } from "./shell/Shell";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/workout" replace />} />
          <Route path="/workout" element={<Placeholder titleKey="nav.workout" />} />
          <Route path="/program" element={<Placeholder titleKey="nav.program" />} />
          <Route path="/progress" element={<Placeholder titleKey="nav.progress" />} />
          <Route path="/exercises" element={<ExercisesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/workout" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
