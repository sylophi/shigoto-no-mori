import { useNavigate, useRouter } from "@tanstack/react-router";

// `home` is for a page whose work may have removed the page behind it.
export function useGoBack({ home = false } = {}): () => void {
  const navigate = useNavigate();
  const router = useRouter();
  return () =>
    !home && router.history.canGoBack()
      ? router.history.back()
      : void navigate({ to: "/" });
}
