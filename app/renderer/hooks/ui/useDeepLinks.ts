// Also taken on mount: main holds the link, and one that launched the app
// arrived before anything listened.
import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { navContract } from "@shigomori/contracts/modules/nav";
import { useHasLocalHost } from "@/lib/localHost";
import { useApi } from "@/lib/runtime/pageApi";

export function useDeepLinks(): void {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  const navigate = useNavigate();
  useEffect(() => {
    if (!hasLocalHost) return;
    const take = () => {
      api
        .run(api.nav.takeDeepLink())
        .then((route) => {
          if (route !== null) void navigate({ href: route });
        })
        .catch((error: unknown) => {
          console.warn("[deep link] couldn't take the pending link:", error);
        });
    };
    take();
    return api.listen(api.pushes(navContract, "deepLink"), take);
  }, [navigate, api, hasLocalHost]);
}
