import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { api } from "../api/client";
import { localDb } from "../db/local";
import { forgetAccount } from "./useMe";

/** Ends the session, forgets everything on the phone and shows the login page. */
export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async () => {
    await api.post("/auth/logout");
    await forgetAccount(localDb);
    queryClient.clear();
    navigate("/login", { replace: true });
  };
}
