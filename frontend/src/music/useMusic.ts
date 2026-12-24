import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isGuest, useMe } from "../auth/useMe";
import { localDb } from "../db/local";
import { useOnline } from "../lib/useOnline";
import { type Command, type Playing, command, nowPlaying, playlists } from "./player";
import { type LinkState, type MusicProblem, clientId, forgetMusic, linkState, problemOf, signInUrl } from "./session";

const LINK = ["spotify", "link"] as const;
const PLAYER = ["spotify", "player"] as const;
const PLAYLISTS = ["spotify", "playlists"] as const;

const QUIET_MS = 30_000;
const MAX_WAIT_MS = 20_000;
/** Spotify needs a moment before it tells the new title. */
const SETTLE_MS = 700;

/** Null while unknown, in a build without Spotify, and for a guest: their Account lasts a day. */
export function useMusicLink(): LinkState | null {
  const me = useMe();
  const offered = clientId() !== "" && Boolean(me.data) && !isGuest(me.data);
  const link = useQuery({ queryKey: LINK, queryFn: () => linkState(localDb), enabled: offered, networkMode: "always" });
  return offered ? (link.data ?? null) : null;
}

export function useMusicAccount() {
  const queryClient = useQueryClient();
  return {
    connect: async (returnTo: string) => window.location.assign(await signInUrl(localDb, returnTo)),
    disconnect: async () => {
      await queryClient.cancelQueries({ queryKey: ["spotify"] });
      await forgetMusic(localDb);
      queryClient.removeQueries({ queryKey: PLAYER });
      queryClient.removeQueries({ queryKey: PLAYLISTS });
      await queryClient.invalidateQueries({ queryKey: LINK });
    },
  };
}

/** How long until the next look: at the end of the title, and never in a hurry. */
export const nextLook = (now: Playing | null | undefined, failed: boolean): number =>
  failed || !now?.playing ? QUIET_MS : Math.min(MAX_WAIT_MS, Math.max(1_500, now.leftMs + 800));

/** The title now playing and the buttons, for a linked account. Asks only while the page is in view. */
export function useMusic() {
  const queryClient = useQueryClient();
  const online = useOnline();
  const relink = (error: unknown) => {
    if (problemOf(error) === "expired") void queryClient.invalidateQueries({ queryKey: LINK });
  };
  const player = useQuery({
    queryKey: PLAYER,
    queryFn: async () => {
      try {
        return await nowPlaying(localDb);
      } catch (error) {
        relink(error);
        throw error;
      }
    },
    retry: false,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => nextLook(query.state.data, query.state.status === "error"),
  });
  const send = useMutation({
    mutationFn: (c: Command) => command(localDb, c),
    scope: { id: "spotify" }, // one after the other: two quick taps must not overtake each other
    networkMode: "always", // never kept for later: a pause sent ten minutes late helps nobody
    retry: false,
    onMutate: async (c) => {
      await queryClient.cancelQueries({ queryKey: PLAYER });
      if (c.do === "play" || c.do === "pause") {
        queryClient.setQueryData<Playing | null>(PLAYER, (now) => now && { ...now, playing: c.do === "play" });
      }
    },
    onError: relink,
    onSettled: () => {
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: PLAYER }), SETTLE_MS);
    },
  });
  let problem: MusicProblem | null = null;
  if (!online) problem = "offline";
  else if (send.isError) problem = problemOf(send.error);
  else if (player.isError) problem = problemOf(player.error);
  return { now: player.data ?? null, loading: player.isPending && online, problem, send: (c: Command) => send.mutate(c) };
}

export function usePlaylists() {
  return useQuery({ queryKey: PLAYLISTS, queryFn: () => playlists(localDb), staleTime: 10 * 60_000, retry: false });
}

export type Music = ReturnType<typeof useMusic>;
