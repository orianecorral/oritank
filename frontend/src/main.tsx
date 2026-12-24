import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import { AppRoutes } from "./App";
import { listenToShell } from "./banner/shell";
import { startFromMemory } from "./auth/useMe";
import { localDb } from "./db/local";
import "./i18n";
import "./index.css";
import { recoverDrafts } from "./notes/draft";
import { Guard } from "./shell/Guard";
import { requestSync } from "./sync/sync";
import { LOG_KEY } from "./workouts/hooks";

listenToShell();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

registerSW({ immediate: true });

// A note typed right before the last page was killed.
void recoverDrafts(localDb).then((found) => {
  if (!found) return;
  requestSync();
  void queryClient.invalidateQueries({ queryKey: LOG_KEY });
});

await startFromMemory(queryClient);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Guard>
          <AppRoutes />
        </Guard>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
