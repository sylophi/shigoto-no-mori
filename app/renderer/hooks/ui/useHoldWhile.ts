import { useEffect } from "react";

export function useHoldWhile(flag: boolean, set: (on: boolean) => void) {
  useEffect(() => {
    if (!flag) return;
    set(true);
    return () => set(false);
  }, [flag, set]);
}
