export const REFERRAL_COOKIE_NAME = "karakeep_ref";
export const REFERRAL_CODE_LENGTH = 8;

// Unambiguous uppercase alphabet (no 0/O, 1/I/L)
export const REFERRAL_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

export function normalizeReferralCode(
  raw: string | null | undefined,
): string | null {
  if (!raw) {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  return REFERRAL_CODE_REGEX.test(normalized) ? normalized : null;
}
