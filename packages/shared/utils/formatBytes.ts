const BYTE_UNITS_LONG = [
  "Bytes",
  "KB",
  "MB",
  "GB",
  "TB",
  "PB",
  "EB",
  "ZB",
  "YB",
] as const;

const BYTE_UNITS_SHORT = [
  "B",
  "KB",
  "MB",
  "GB",
  "TB",
  "PB",
  "EB",
  "ZB",
  "YB",
] as const;

const numberFormatterCache = new Map<string, Intl.NumberFormat>();

function getCachedNumberFormatter(
  locale: string | undefined,
  decimals: number,
): Intl.NumberFormat {
  const key = `${locale ?? "default"}:${decimals}`;
  let formatter = numberFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      maximumFractionDigits: decimals,
    });
    numberFormatterCache.set(key, formatter);
  }
  return formatter;
}

export interface FormatBytesOptions {
  decimals?: number;
  fixedDecimals?: boolean;
  shortBytesUnit?: boolean;
  locale?: string;
  useLocale?: boolean;
}

export function formatBytes(
  bytes: number,
  options: number | FormatBytesOptions = 2,
): string {
  const resolved: FormatBytesOptions =
    typeof options === "number" ? { decimals: options } : options;
  const decimals = Math.max(0, resolved.decimals ?? 2);
  const units = resolved.shortBytesUnit ? BYTE_UNITS_SHORT : BYTE_UNITS_LONG;

  if (!Number.isFinite(bytes) || bytes <= 0) {
    return `0 ${units[0]}`;
  }

  const k = 1024;
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(k)),
    units.length - 1,
  );
  const value = bytes / Math.pow(k, i);

  if (resolved.useLocale || resolved.locale !== undefined) {
    const formatted = getCachedNumberFormatter(
      resolved.locale,
      i === 0 ? 0 : decimals,
    ).format(value);
    return `${formatted} ${units[i]}`;
  }

  const fixed = value.toFixed(decimals);
  return `${resolved.fixedDecimals ? fixed : parseFloat(fixed)} ${units[i]}`;
}
