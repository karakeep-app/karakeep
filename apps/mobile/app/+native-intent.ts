import type { NativeIntent } from "expo-router";

export const redirectSystemPath: NativeIntent["redirectSystemPath"] = ({
  path,
  initial,
}) => {
  // The iOS share extension opens "karakeep://dataUrl=...", and the root layout
  // shows the share. Following the link too would push an unknown route and
  // leave one more dashboard mounted under it after every share.
  if (!initial && path.includes("://dataUrl=")) {
    return null;
  }
  return path;
};
