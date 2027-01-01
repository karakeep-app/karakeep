import type { NativeIntent } from "expo-router";

export const redirectSystemPath: NativeIntent["redirectSystemPath"] = ({
  path,
  initial,
}) => {
  // The iOS share extension opens a bare "karakeep://" to bring up the app. If
  // it's already running, stay on the current screen.
  if (!initial && path.endsWith("://")) {
    return null;
  }
  return path;
};
