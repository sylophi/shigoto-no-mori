import { viteEnv } from "./account/config";
import { browserHintsOf } from "./account/deviceName";
import { disposeWithPage } from "@/lib/runtime/client";
import {
  CLIENT_CONFIG_KEY,
  createWebBridge,
  establishWebDeviceId,
  PROFILE_KEY,
  SHARED_SETTINGS_KEY,
  type WebBridge,
} from "./ipc/register";

export function installWebBridge(): Promise<WebBridge> {
  // Wrap so synchronous localStorage errors reject the returned promise.
  return Promise.resolve()
    .then(() => establishWebDeviceId(window.localStorage))
    .then(install);
}

async function install(deviceId: string): Promise<WebBridge> {
  const bridge = await createWebBridge({
    localStorage: window.localStorage,
    deviceId,
    env: viteEnv(),
    userAgent: navigator.userAgent,
    browserHints: browserHintsOf(navigator),
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    isDev: import.meta.env.DEV,
    appVersion: __APP_VERSION__,
  });
  disposeWithPage({ dispose: bridge.stop });
  // Forward cross-tab localStorage updates (key === null means a full clear).
  window.addEventListener("storage", (event) => {
    if (event.key === PROFILE_KEY || event.key === null) {
      bridge.notifyProfileChanged();
    }
    if (event.key === CLIENT_CONFIG_KEY || event.key === null) {
      bridge.notifyClientConfigChanged();
    }
    if (event.key === SHARED_SETTINGS_KEY || event.key === null) {
      bridge.notifySharedSettingsChanged();
    }
  });
  return bridge;
}
