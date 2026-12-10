import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Outlet, useLocation } from "react-router";
import { Unauthenticated } from "../api/client";
import { setLanguage } from "../i18n";
import { requestPersistentStorage } from "../storage/persist";
import { ME_KEY, useMe } from "./useMe";
import { useSettings } from "./settings";

let persistenceRequested = false;

export function RequireAuth() {
  const { t } = useTranslation();
  const location = useLocation();
  const queryClient = useQueryClient();
  const me = useMe();
  const settings = useSettings(Boolean(me.data));

  useEffect(() => {
    if (settings.data) setLanguage(settings.data.language);
  }, [settings.data]);

  useEffect(() => {
    if (me.data && !persistenceRequested) {
      persistenceRequested = true;
      void requestPersistentStorage();
    }
  }, [me.data]);

  // A request elsewhere found the session gone: forget the cached Account.
  useEffect(() => {
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query.state.error instanceof Unauthenticated) {
        queryClient.setQueryData(ME_KEY, null);
      }
    });
  }, [queryClient]);
  useEffect(() => {
    return queryClient.getMutationCache().subscribe((event) => {
      if (event.mutation?.state.error instanceof Unauthenticated) {
        queryClient.setQueryData(ME_KEY, null);
      }
    });
  }, [queryClient]);

  if (me.isPending) return <p className="p-6 text-muted">{t("common.loading")}</p>;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}
