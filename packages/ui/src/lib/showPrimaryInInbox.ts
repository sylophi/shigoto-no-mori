import {
  PROJECT_CONFIG_DEFAULTS,
  type ShigomoriConfig,
} from "@shigomori/contracts/schemas";

// Undefined while the config is unread, false for a project with no config.
export function showPrimaryInInbox(
  config: ShigomoriConfig | null | undefined,
): boolean | undefined {
  return config === undefined
    ? undefined
    : (config?.showPrimaryInInbox ??
        PROJECT_CONFIG_DEFAULTS.showPrimaryInInbox);
}
