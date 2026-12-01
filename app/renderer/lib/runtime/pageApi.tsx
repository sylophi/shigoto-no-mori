// Nothing reads it off a global: each entry builds it and hands it to the
// boot.
import { createContext, type ReactNode, use } from "react";
import type { ElectronBridge } from "../../../main/preload";
import type { ClientApi } from "./Api";

export type RendererApi = Omit<
  ElectronBridge,
  "requestShellPort" | "route" | "isLab" | "sidebarSide"
> & {
  readonly deviceId: string;
} & ClientApi;

const ApiContext = createContext<RendererApi | null>(null);

export function ApiProvider({
  api,
  children,
}: {
  api: RendererApi;
  children?: ReactNode;
}) {
  return <ApiContext value={api}>{children}</ApiContext>;
}

export function useApi(): RendererApi {
  const api = use(ApiContext);
  if (api === null) throw new Error("useApi outside the page's ApiProvider");
  return api;
}
