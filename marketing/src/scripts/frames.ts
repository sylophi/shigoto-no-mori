export function liveFramesNearScreen(): void {
  const start = () => requestIdleCallback(observe, { timeout: 2000 });
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}

function observe(): void {
  const near = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        near.unobserve(entry.target);
        void goLive(entry.target as HTMLElement);
      }
    },
    { rootMargin: "50% 0px" },
  );
  for (const frame of document.querySelectorAll("[data-live]")) {
    near.observe(frame);
  }
}

async function goLive(root: HTMLElement): Promise<void> {
  const { mountFrame } =
    await import("shigoto-no-mori/lab/fake-host/frames.tsx");
  root.inert = false;
  root.closest("figure")?.removeAttribute("role");
  await mountFrame(root, root.dataset["live"] ?? "/");
}
