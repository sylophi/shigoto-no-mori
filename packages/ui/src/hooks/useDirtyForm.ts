import type { Dispatch, SetStateAction } from "react";
import { useEffect, useRef, useState } from "react";

export function fieldSetter<T>(setForm: Dispatch<SetStateAction<T>>) {
  return <K extends keyof T>(key: K) =>
    (value: T[K]) =>
      setForm((prev) => ({ ...prev, [key]: value }));
}

export function keepTouched<T extends object>(form: T, saved: T, next: T): T {
  const merged = { ...next };
  for (const key of Object.keys(form) as (keyof T)[]) {
    if (JSON.stringify(form[key]) !== JSON.stringify(saved[key])) {
      merged[key] = form[key];
    }
  }
  return merged;
}

// A key gone from `now` is given as undefined, its default stored by omission.
export function changedKeys<T extends object>(was: T, now: T): Partial<T> {
  const changed: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
  for (const key of keys) {
    const before = (was as Record<string, unknown>)[key];
    const after = (now as Record<string, unknown>)[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) changed[key] = after;
  }
  return changed as Partial<T>;
}

// JSON.stringify comparison, fine for the shallow shapes these forms hold.
export function useDirtyForm<T>(initial: T) {
  const [form, setForm] = useState<T>(initial);
  const [savedSnapshot, setSavedSnapshot] = useState<T>(initial);
  const isDirty = JSON.stringify(form) !== JSON.stringify(savedSnapshot);

  // A ref so reseed stays stable and callers can list it in effect deps.
  const latest = useRef({ form, savedSnapshot });
  useEffect(() => {
    latest.current = { form, savedSnapshot };
  });

  // A clean form takes `next` whole. A dirty one keeps its draft, merged by
  // the caller, and its snapshot moves so Save diffs against reality.
  const reseed = (
    next: T,
    mergeWhenDirty: (prevForm: T, prevSnapshot: T, next: T) => T,
  ): void => {
    const { form: prevForm, savedSnapshot: prevSnapshot } = latest.current;
    if (JSON.stringify(next) === JSON.stringify(prevSnapshot)) return;
    if (JSON.stringify(prevForm) === JSON.stringify(prevSnapshot)) {
      setForm(next);
    } else {
      setForm((prev) => mergeWhenDirty(prev, prevSnapshot, next));
    }
    setSavedSnapshot(next);
  };

  return { form, setForm, savedSnapshot, setSavedSnapshot, isDirty, reseed };
}
