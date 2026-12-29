import { formatBytes } from "@karakeep/shared/utils/formatBytes";

export function formatStorageSize(bytes: number, locale?: string) {
  return formatBytes(bytes, {
    decimals: 1,
    shortBytesUnit: true,
    useLocale: true,
    locale,
  });
}

export function megabytesToBytes(megabytes: number) {
  return megabytes * 1024 * 1024;
}
