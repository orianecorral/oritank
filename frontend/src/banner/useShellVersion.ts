import { useSyncExternalStore } from "react";
import { onShellChange, shellVersion } from "./shell";

/** The version of the Android app this page is open in; null in a browser. */
export const useShellVersion = () => useSyncExternalStore(onShellChange, shellVersion);
