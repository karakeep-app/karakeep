import { useEffect } from "react";
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { create } from "zustand";

import { zReaderFontFamilySchema } from "@karakeep/shared/types/users";

import { setClientCertificateServer } from "@/modules/client-certificate";

const SETTING_NAME = "settings";

const zToolbarActionId = z.enum([
  "lists",
  "tags",
  "info",
  "favourite",
  "archive",
  "browser",
  "offline",
  "share",
  "recrawl",
  "delete",
]);

export type ToolbarActionId = z.infer<typeof zToolbarActionId>;

export const DEFAULT_TOOLBAR_ACTIONS: ToolbarActionId[] = [
  "favourite",
  "archive",
  "tags",
  "lists",
  "share",
];

export const DEFAULT_OVERFLOW_ACTIONS: ToolbarActionId[] = [
  "info",
  "offline",
  "browser",
  "recrawl",
  "delete",
];

const zSettingsSchema = z.object({
  apiKey: z.string().optional(),
  apiKeyId: z.string().optional(),
  address: z.string().optional().default("https://cloud.karakeep.com"),
  language: z.string().optional().default("system"),
  imageQuality: z.number().optional().default(0.2),
  theme: z.enum(["light", "dark", "system"]).optional().default("system"),
  defaultBookmarkView: z
    .enum(["reader", "browser", "externalBrowser"])
    .optional()
    .default("reader"),
  bookmarkLayout: z.enum(["card", "list"]).optional().default("list"),
  bookmarkSortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
  tagSortOrder: z.enum(["usage", "name"]).optional().default("usage"),
  showNotes: z.boolean().optional().default(false),
  keepScreenOnWhileReading: z.boolean().optional().default(false),
  // Wide iOS windows show a sidebar instead of the tab bar unless this is off.
  showSidebar: z.boolean().optional().default(true),
  // Set once people have saved through the share sheet, or have seen or
  // dismissed the tip that shows them how.
  shareSheetTipSeen: z.boolean().optional().default(false),
  // Set once the onboarding slides were shown, or turned out not to be needed.
  onboardingSeen: z.boolean().optional().default(false),
  customHeaders: z.record(z.string(), z.string()).optional().default({}),
  // Reader settings (local device overrides)
  readerFontSize: z.number().int().min(12).max(24).optional(),
  readerLineHeight: z.number().min(1.2).max(2.5).optional(),
  readerFontFamily: zReaderFontFamilySchema.optional(),
  // Toolbar customization
  toolbarActions: z
    .array(zToolbarActionId)
    .optional()
    .default(DEFAULT_TOOLBAR_ACTIONS),
  overflowActions: z
    .array(zToolbarActionId)
    .optional()
    .default(DEFAULT_OVERFLOW_ACTIONS),
});

export type Settings = z.infer<typeof zSettingsSchema>;

interface AppSettingsState {
  settings: { isLoading: boolean; settings: Settings };
  setSettings: (settings: Settings) => Promise<void>;
  load: () => Promise<void>;
}

const useSettings = create<AppSettingsState>((set, get) => ({
  settings: {
    isLoading: true,
    settings: {
      address: "https://cloud.karakeep.com",
      language: "system",
      imageQuality: 0.2,
      theme: "system",
      defaultBookmarkView: "reader",
      bookmarkLayout: "list",
      bookmarkSortOrder: "desc",
      tagSortOrder: "usage",
      showNotes: false,
      keepScreenOnWhileReading: false,
      showSidebar: true,
      shareSheetTipSeen: false,
      onboardingSeen: false,
      customHeaders: {},
      toolbarActions: DEFAULT_TOOLBAR_ACTIONS,
      overflowActions: DEFAULT_OVERFLOW_ACTIONS,
    },
  },
  setSettings: async (settings) => {
    await SecureStore.setItemAsync(SETTING_NAME, JSON.stringify(settings));
    // Before the state update, so requests it triggers already use the
    // client certificate against the new server.
    setClientCertificateServer(settings.address);
    set((_state) => ({ settings: { isLoading: false, settings } }));
  },
  load: async () => {
    if (!get().settings.isLoading) {
      return;
    }
    const strVal = await SecureStore.getItemAsync(SETTING_NAME);
    if (!strVal) {
      setClientCertificateServer(get().settings.settings.address);
      set((state) => ({
        settings: { isLoading: false, settings: state.settings.settings },
      }));
      return;
    }
    const parsed = zSettingsSchema.safeParse(JSON.parse(strVal));
    if (!parsed.success) {
      // Wipe the state if invalid
      set((state) => ({
        settings: { isLoading: false, settings: state.settings.settings },
      }));
      return;
    }

    // Ensure any new action IDs (added in future updates) appear in overflow
    const knownIds = new Set([
      ...parsed.data.toolbarActions,
      ...parsed.data.overflowActions,
    ]);
    const missing = zToolbarActionId.options.filter((id) => !knownIds.has(id));
    if (missing.length > 0) {
      parsed.data.overflowActions = [
        ...parsed.data.overflowActions,
        ...missing,
      ];
    }

    setClientCertificateServer(parsed.data.address);
    set((_state) => ({
      settings: { isLoading: false, settings: parsed.data },
    }));
  },
}));

export default function useAppSettings() {
  const { settings, setSettings, load } = useSettings();

  useEffect(() => {
    if (!settings.isLoading) {
      return;
    }
    load();
    // iOS can start the app in the background while the phone is locked, when
    // the keychain can't be read. Try again once the app is opened.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        load();
      }
    });
    return () => subscription.remove();
  }, [load, settings.isLoading]);

  return { ...settings, setSettings, load };
}

export { useSettings };
