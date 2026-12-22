import { create } from "zustand";

import type { ZGetBookmarksRequest } from "@karakeep/shared/types/bookmarks";

interface InBookmarkGridState {
  query?: ZGetBookmarksRequest;
  inBookmarkGrid: boolean;
  setInBookmarkGrid: (
    inBookmarkGrid: boolean,
    query?: ZGetBookmarksRequest,
  ) => void;
}

export const useInBookmarkGridStore = create<InBookmarkGridState>((set) => ({
  inBookmarkGrid: false,
  setInBookmarkGrid: (inBookmarkGrid, query) => set({ inBookmarkGrid, query }),
}));
