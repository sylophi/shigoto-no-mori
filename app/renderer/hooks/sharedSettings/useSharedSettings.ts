import { useAtomValue } from "@effect/atom-react";
import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
import { sharedSettingsContract } from "@shigomori/contracts/modules/sharedSettings";
import type {
  SharedSettingsDoc,
  SharedSettingValue,
} from "@shigomori/contracts/schemas";
import { sharedStringSetting } from "@shigomori/contracts/sharedSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { writeSharedSetting } from "@/lib/remote/sharedSettingsSync";
import { hostViewAtom, shown, viewStateOf } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useRegistry, useViewErrorToast } from "@/lib/runtime/viewHooks";

export const sharedSettingsAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(sharedSettingsContract, "watch", undefined),
  }),
);

const shownSharedSettingsAtom = (deviceId: string) =>
  shown(sharedSettingsAtom(deviceId));

const docOf = (
  result: AsyncResult.AsyncResult<SharedSettingsDoc, unknown>,
): SharedSettingsDoc | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined;

// Selected so an observer re-renders only when its own setting moves: the
// sidebar holds one per project row, and the document moves on peer traffic.
export function useSharedStringSetting(
  key: string | undefined,
): string | undefined {
  return useAtomValue(shownSharedSettingsAtom(useApi().deviceId), (result) => {
    const doc = docOf(result);
    return doc === undefined || key === undefined
      ? undefined
      : sharedStringSetting(doc, key);
  });
}

// A reading equal to the last is handed back as the last one, so an observer
// re-renders only when it moved.
export function useSharedSettingsView<T>(
  select: (doc: SharedSettingsDoc) => T,
): T | undefined {
  const last = useRef<{ json: string; value: T } | null>(null);
  return useAtomValue(shownSharedSettingsAtom(useApi().deviceId), (result) => {
    const doc = docOf(result);
    if (doc === undefined) return undefined;
    const value = select(doc);
    const json = JSON.stringify(value);
    if (last.current?.json === json) return last.current.value;
    last.current = { json, value };
    return value;
  });
}

// Until read, an unset setting and an unread one look alike. A failed read
// keeps it off, since a write over a document never read would replace what
// is stored.
export function useSharedSettingsSettled(): boolean {
  const deviceId = useApi().deviceId;
  const error = useAtomValue(
    shownSharedSettingsAtom(deviceId),
    (result) => viewStateOf(result, true).error,
  );
  useViewErrorToast({ error }, "Couldn't load shared settings");
  return useAtomValue(shownSharedSettingsAtom(deviceId), (result) => {
    const state = viewStateOf(result, true);
    return state.data !== undefined && state.error === null;
  });
}

export function useSetSharedSetting(
  key: string | undefined,
  errorTitle: string,
) {
  const api = useApi();
  const registry = useRegistry();
  const mutation = useMutation({
    mutationFn: (write: { key: string; value: SharedSettingValue }) =>
      writeSharedSetting(api, registry, write.key, write.value),
    meta: { errorTitle },
  });
  // `onFailed` goes to `mutate`, not `useMutation`, so only the latest
  // write's failure runs it and an older one can't take back a newer draft.
  return (value: SharedSettingValue, onFailed?: () => void) => {
    if (key !== undefined) {
      mutation.mutate({ key, value }, { onError: () => onFailed?.() });
    }
  };
}
