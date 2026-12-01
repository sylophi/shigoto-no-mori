import { useEffect, useState } from "react";

// Suppresses sub-second indicator flicker on quick refetches.
export function useDelayedFlag(active: boolean, delayMs = 250): boolean {
  const [visible, setVisible] = useState(false);

  // Reset during render (not in an effect) so consumers never commit a
  // frame where `active` is off but the flag still reads `true`.
  if (!active && visible) setVisible(false);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [active, delayMs]);

  return visible;
}
