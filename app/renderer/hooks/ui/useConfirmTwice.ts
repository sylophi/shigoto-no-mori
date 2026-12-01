import { useEffect, useRef, useState } from "react";
import { type Deadline, deadlineIn, deadlinePassed } from "@/lib/deadline";

// Higher for destructive ops so a stray double-click can't trigger them.
export const CONFIRM_QUICK_MS = 3_000;
export const CONFIRM_DESTRUCTIVE_MS = 5_000;

export function useConfirmTwice(timeoutMs = 2_500) {
  const keyed = useConfirmTwiceKeyed(timeoutMs);
  return {
    armed: keyed.armedKey !== null,
    trigger: (action: () => void) => keyed.trigger("", action),
    reset: keyed.reset,
  };
}

// Arming another item moves the arm, so a list never holds two
// half-confirmed actions.
export function useConfirmTwiceKeyed(timeoutMs: number) {
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  // The second click is checked against this, not the timer: a hidden
  // window's timers run late, and a sleep stops them.
  const armRef = useRef<{ key: string; until: Deadline } | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const reset = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    armRef.current = null;
    setArmedKey(null);
  };

  const trigger = (key: string, action: () => void) => {
    const arm = armRef.current;
    if (arm?.key === key && !deadlinePassed(arm.until)) {
      reset();
      action();
      return;
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    armRef.current = { key, until: deadlineIn(timeoutMs) };
    setArmedKey(key);
    timerRef.current = window.setTimeout(reset, timeoutMs);
  };

  return { armedKey, trigger, reset };
}
