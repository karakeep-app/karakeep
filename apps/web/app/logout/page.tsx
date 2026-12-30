"use client";

import { useEffect } from "react";
import { reloadTo, signOut } from "@/lib/auth/client";

import { useSearchHistory } from "@karakeep/shared-react/hooks/search-history";

export default function Logout() {
  const { clearHistory } = useSearchHistory({
    getItem: (k: string) => localStorage.getItem(k),
    setItem: (k: string, v: string) => localStorage.setItem(k, v),
    removeItem: (k: string) => localStorage.removeItem(k),
  });
  useEffect(() => {
    signOut().then((resp) => {
      clearHistory();
      // Reloading would cancel the navigation to the OAuth provider's logout.
      if (!resp.redirected) {
        reloadTo("/");
      }
    });
  }, []);
  return <span />;
}
