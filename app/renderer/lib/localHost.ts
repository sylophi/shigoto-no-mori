import { useApi } from "@/lib/runtime/pageApi";

// The web client is a hostless controller: every device it shows is a
// peer.
export function useHasLocalHost(): boolean {
  return useApi().isElectron;
}
