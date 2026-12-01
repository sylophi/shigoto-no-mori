import { app } from "electron";
import {
  DEV_PROFILE_ENV,
  devProfileNameSuffix,
  profileFromEnv,
} from "@shared/packaging/appName.mts";
import { envSetting } from "@shared/config";

let profile: string | null = null;

export function initDevProfile(): string | null {
  const name = profileFromEnv(app.isPackaged, {
    [DEV_PROFILE_ENV]: envSetting(DEV_PROFILE_ENV),
  });
  if (name !== null && envSetting("SHIGOMORI_DATA_DIR") === undefined) {
    throw new Error(
      `${DEV_PROFILE_ENV} needs SHIGOMORI_DATA_DIR set to the profile's own ` +
        "data dir. Use `pnpm start --profile <name>` or " +
        "`pnpm device <name>`, which set both.",
    );
  }
  profile = name;
  return name;
}

export function devProfileSuffix(): string {
  return profile === null ? "" : devProfileNameSuffix(profile);
}
