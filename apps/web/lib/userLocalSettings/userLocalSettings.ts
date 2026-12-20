import { cookies } from "next/headers";

import type { UserLocalSettings } from "./types";
import {
  parseUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

export async function getUserLocalSettings(): Promise<UserLocalSettings> {
  const userSettings = (await cookies()).get(USER_LOCAL_SETTINGS_COOKIE_NAME);
  return parseUserLocalSettings(userSettings?.value);
}
