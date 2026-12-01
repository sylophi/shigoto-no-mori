import { useEffect } from "react";

export function useHoldWhile(flag: boolean, set: (on: boolean) => void) {
  useEffect(() => {
    if (!flag) return;
    set(true);
    // On unmount too, or a view gone midway would leave the parent held.
    return () => set(false);
  }, [flag, set]);
}
