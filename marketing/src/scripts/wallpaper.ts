export function pauseOffscreenWallpaper(): void {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.classList.toggle("wall-idle", !entry.isIntersecting);
    }
  });
  for (const band of document.querySelectorAll("[data-wall]")) {
    observer.observe(band);
  }
}
