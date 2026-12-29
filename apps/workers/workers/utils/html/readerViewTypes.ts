import type {
  ZReaderViewReason,
  ZReaderViewStatus,
} from "@karakeep/shared/types/bookmarks";

export const READER_VIEW_CLASSIFIER_VERSION = 7;

export interface ReaderViewAssessment {
  status: ZReaderViewStatus;
  score: number;
  reasons: ZReaderViewReason[];
  classifierVersion: number;
}

export function unavailableReaderViewAssessment(): ReaderViewAssessment {
  return {
    status: "unavailable",
    score: 0,
    reasons: ["no_extracted_content"],
    classifierVersion: READER_VIEW_CLASSIFIER_VERSION,
  };
}

/**
 * Downgrades an assessment when the rendered page turned out to be a
 * bot-protection or consent challenge page, so challenge pages are never
 * stored as `readable`.
 */
export function applyChallengePageAssessment(
  assessment: ReaderViewAssessment | null,
  isChallengePage: boolean,
): ReaderViewAssessment | null {
  if (!assessment || !isChallengePage) {
    return assessment;
  }
  const reasons: ZReaderViewReason[] = assessment.reasons.includes(
    "challenge_page",
  )
    ? assessment.reasons
    : [...assessment.reasons, "challenge_page"];
  if (assessment.status === "unavailable") {
    return {
      ...assessment,
      reasons,
    };
  }
  return {
    ...assessment,
    status: "not_readable",
    score: 0,
    reasons,
  };
}
