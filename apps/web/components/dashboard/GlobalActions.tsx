"use client";

import BulkBookmarksAction from "@/components/dashboard/BulkBookmarksAction";
import NewItemButton from "@/components/dashboard/NewItemButton";
import SortOrderToggle from "@/components/dashboard/SortOrderToggle";
import ViewOptions from "@/components/dashboard/ViewOptions";
import { useInBookmarkGridStore } from "@/lib/store/useInBookmarkGridStore";

export default function GlobalActions() {
  const inBookmarkGrid = useInBookmarkGridStore(
    (state) => state.inBookmarkGrid,
  );
  return (
    <div className="flex min-w-max flex-wrap overflow-hidden max-md:peer-focus-within:hidden">
      {inBookmarkGrid && <NewItemButton />}
      {inBookmarkGrid && <ViewOptions />}
      {inBookmarkGrid && <BulkBookmarksAction />}
      {inBookmarkGrid && <SortOrderToggle />}
    </div>
  );
}
