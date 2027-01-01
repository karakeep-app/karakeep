import { Alert } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useToast } from "@/components/ui/Toast";
import { useTranslation } from "@/lib/i18n/hooks";
import { useRoute } from "expo-router";
import { create } from "zustand";

import { limitConcurrency } from "@karakeep/shared/concurrency";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import type { ZBookmarkList } from "@karakeep/shared/types/lists";

// There's no bulk endpoint, so this is one call per bookmark, like on the web.
const MAX_CONCURRENT_CALLS = 50;

// What the server says when a bookmark is gone, or already out of the list.
const GONE_CODES = ["NOT_FOUND", "BAD_REQUEST"];

/**
 * Lives outside the list because the header menus and the tag and list sheets,
 * which are other screens, use it too.
 */
interface BulkSelectionState {
  /** Route key of the screen being selected on. Lists on other screens ignore it. */
  screen: string | null;
  bookmarks: ZBookmark[];
  /**
   * Outlasts the selection: closing it doesn't stop the calls, and finishing
   * them would clear a newer selection from under an open sheet.
   */
  isRunning: boolean;
}

const NOTHING = { screen: null, bookmarks: [] };

export const useBulkSelection = create<BulkSelectionState>(() => ({
  ...NOTHING,
  isRunning: false,
}));

export function startSelecting(screen: string, bookmarks: ZBookmark[] = []) {
  // The search keyboard would cover the action bar. React Native's own dismiss
  // doesn't work on iOS's native search bar.
  void KeyboardController.dismiss();
  useBulkSelection.setState({ screen, bookmarks });
}

export function stopSelecting(screen: string) {
  useBulkSelection.setState((state) =>
    state.screen === screen ? NOTHING : state,
  );
}

export function setSelected(bookmarks: ZBookmark[]) {
  useBulkSelection.setState({ bookmarks });
}

export function toggleSelected(bookmark: ZBookmark) {
  useBulkSelection.setState(({ bookmarks }) => ({
    bookmarks: bookmarks.some((b) => b.id === bookmark.id)
      ? bookmarks.filter((b) => b.id !== bookmark.id)
      : [...bookmarks, bookmark],
  }));
}

/** Whether the screen this is rendered on (or in the header of) is selecting. */
export function useIsSelecting() {
  const { key } = useRoute();
  return useBulkSelection((state) => state.screen === key);
}

/** The list's editors can take out anyone's bookmark, not just their own. */
export function canRemoveFromList(list?: ZBookmarkList) {
  return (
    list?.type === "manual" &&
    (list.userRole === "owner" || list.userRole === "editor")
  );
}

/** Runs one call per bookmark and says how it went. */
export function useBulkAction() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const isRunning = useBulkSelection((state) => state.isRunning);

  /** Resolves to whether nothing is left to try again. */
  const run = async (
    targets: ZBookmark[],
    action: (bookmark: ZBookmark) => Promise<unknown>,
    successMessage: string,
  ) => {
    const { screen } = useBulkSelection.getState();
    useBulkSelection.setState({ isRunning: true });
    const results = await Promise.allSettled(
      limitConcurrency(
        targets.map((bookmark) => () => action(bookmark)),
        MAX_CONCURRENT_CALLS,
      ),
    );
    useBulkSelection.setState({ isRunning: false });

    const failures = targets.flatMap(({ id }, index) => {
      const result = results[index];
      return result.status === "rejected"
        ? [{ id, code: result.reason?.data?.code }]
        : [];
    });
    const retryable = new Set(
      failures.filter((f) => !GONE_CODES.includes(f.code)).map((f) => f.id),
    );
    // What can be tried again stays selected, along with anything this skipped or
    // that was picked in the meantime.
    const done = new Set(
      targets.map((b) => b.id).filter((id) => !retryable.has(id)),
    );
    useBulkSelection.setState((state) => {
      if (state.screen !== screen) {
        return state;
      }
      const bookmarks = state.bookmarks.filter((b) => !done.has(b.id));
      return bookmarks.length > 0 ? { bookmarks } : NOTHING;
    });

    if (failures.length === 0) {
      toast({ message: successMessage, showProgress: false });
      return true;
    }
    const canRetry = useBulkSelection
      .getState()
      .bookmarks.some((b) => retryable.has(b.id));
    // An alert rather than a toast, which would cover the action bar.
    Alert.alert(
      t("bulk.failed_title", {
        count: targets.length,
        failed: failures.length,
      }),
      canRetry ? t("bulk.failed_message") : undefined,
      [{ text: t("actions.ok") }],
    );
    return !canRetry;
  };

  return { run, isRunning };
}
