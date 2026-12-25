import { useEffect, useState } from "react";
import { Check } from "lucide-react";

import {
  useAutoRefreshingBookmarkQuery,
  useUpdateBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";

import Spinner from "../Spinner";
import { t } from "../utils/i18n";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

export function NoteEditor({ bookmarkId }: { bookmarkId: string }) {
  const { data: bookmark } = useAutoRefreshingBookmarkQuery({ bookmarkId });
  const [error, setError] = useState<string | null>(null);
  const [noteValue, setNoteValue] = useState("");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Update local state when bookmark changes, but only if there are no unsaved changes
  // This prevents overwriting user's edits while they're typing
  useEffect(() => {
    if (bookmark && !hasUnsavedChanges) {
      setNoteValue(bookmark.note ?? "");
    }
  }, [bookmark?.note, bookmark, hasUnsavedChanges]);

  const updateBookmarkMutator = useUpdateBookmark({
    onSuccess: () => {
      setError(null);
      setHasUnsavedChanges(false);
    },
    onError: (e) => {
      setError(e.message || t("failed_to_save_note"));
    },
  });
  const isSaving = updateBookmarkMutator.isPending;
  const normalizedBookmarkNote = bookmark?.note ?? "";

  const handleSave = () => {
    if (!bookmark || noteValue === normalizedBookmarkNote || isSaving) {
      return;
    }
    setError(null);
    updateBookmarkMutator.mutate({
      bookmarkId: bookmark.id,
      note: noteValue,
    });
  };

  if (!bookmark) {
    return null;
  }

  const showStatusRow = isSaving || !!error || hasUnsavedChanges;

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        autoFocus
        className="h-24 w-full resize-none overflow-auto bg-background text-sm"
        value={noteValue}
        placeholder={t("add_a_note")}
        onChange={(e) => {
          setNoteValue(e.currentTarget.value);
          setHasUnsavedChanges(
            e.currentTarget.value !== normalizedBookmarkNote,
          );
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            handleSave();
          }
        }}
      />
      {!showStatusRow && noteValue && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Check className="size-3.5 text-green-600 dark:text-green-500" />
          {t("saved")}
        </p>
      )}
      {showStatusRow && (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 text-xs">
            {error ? (
              <p className="text-destructive">{error}</p>
            ) : (
              hasUnsavedChanges &&
              !isSaving && (
                <p className="text-muted-foreground">{t("unsaved_changes")}</p>
              )
            )}
          </div>
          <Button
            onClick={handleSave}
            disabled={isSaving}
            size="sm"
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            {isSaving ? (
              <Spinner className="size-3.5" />
            ) : (
              <Check className="size-3.5" />
            )}
            {isSaving ? t("saving") : t("save_note")}
          </Button>
        </div>
      )}
    </div>
  );
}
