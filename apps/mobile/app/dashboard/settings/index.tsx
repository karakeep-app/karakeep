import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsLinkRow,
  SettingsNavigationRow,
  SettingsScreen,
  SettingsSeparator,
  SettingsToggleRow,
  SettingsValueRow,
} from "@/components/settings/settings-list";
import { UserProfileHeader } from "@/components/settings/UserProfileHeader";
import { Text } from "@/components/ui/Text";
import XLogo from "@/components/XLogo";
import { useClientConfig } from "@/lib/client-config";
import { useServerVersion } from "@/lib/hooks";
import { getSystemLanguage } from "@/lib/i18n";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import {
  getOfflineLibraryScope,
  useOfflineLibrary,
} from "@/lib/offlineLibrary";
import { useSession } from "@/lib/session";
import {
  getBookmarkViewLabels,
  getTranslatedUploadQualityLabel,
} from "@/lib/settings-display";
import useAppSettings from "@/lib/settings";
import { useUpdateUserSettingsOptimistic } from "@/lib/userSettings";
import { useMutation, useQuery } from "@tanstack/react-query";

import { langNameMappings } from "@karakeep/shared/langs";
import { useTRPC } from "@karakeep/shared-react/trpc";

export default function Settings() {
  const router = useRouter();
  const { fontScale } = useWindowDimensions();
  const api = useTRPC();
  const { logout } = useSession();
  const { settings, isLoading } = useAppSettings();
  const { t } = useTranslation();
  const actions = useCommonActions();
  const offlineLibrary = useOfflineLibrary(getOfflineLibraryScope(settings));
  const { data, error } = useQuery(api.users.whoami.queryOptions());
  const { data: userSettings } = useQuery(api.users.settings.queryOptions());
  const updateUserSettings = useUpdateUserSettingsOptimistic();
  const { data: serverVersion } = useServerVersion();
  const clientConfig = useClientConfig();
  const showSubscription =
    clientConfig.stripe.isConfigured || clientConfig.revenueCat.isConfigured;
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [password, setPassword] = useState("");

  const themeLabels = {
    dark: t("settings.theme_option_dark"),
    light: t("settings.theme_option_light"),
    system: t("settings.theme_system"),
  };
  const systemLanguage = getSystemLanguage();
  const languageLabel =
    settings.language === "system" || !settings.language
      ? t("settings.language_system", {
          language: langNameMappings[systemLanguage] ?? systemLanguage,
        })
      : (langNameMappings[settings.language] ?? settings.language);

  // The "X" in the label is drawn as the logo, wherever the translation puts it.
  const followUsLabel = actions.t("options.follow_us_on_x");
  const [beforeLogo, afterLogo] = followUsLabel.split("X");

  const { mutate: deleteAccount, isPending: isDeleting } = useMutation(
    api.users.deleteAccount.mutationOptions({
      onSuccess: () => {
        setShowPasswordModal(false);
        setPassword("");
        Alert.alert(
          t("settings.account_deleted_title"),
          t("settings.account_deleted_message"),
          [{ text: t("actions.ok"), onPress: logout }],
        );
      },
      onError: (mutationError) => {
        if (mutationError.data?.code === "UNAUTHORIZED") {
          Alert.alert(
            t("app.error_title"),
            t("settings.delete_invalid_password"),
          );
        } else {
          Alert.alert(t("app.error_title"), t("settings.delete_failed"));
        }
      },
    }),
  );

  useEffect(() => {
    if (error?.data?.code === "UNAUTHORIZED") {
      void logout();
    }
  }, [error?.data?.code, logout]);

  const closePasswordModal = () => {
    setShowPasswordModal(false);
    setPassword("");
  };

  const handleLogout = () => {
    Alert.alert(t("settings.log_out_title"), t("settings.log_out_message"), [
      { text: actions.cancel, style: "cancel" },
      {
        text: t("auth.log_out"),
        style: "destructive",
        onPress: () => void logout(),
      },
    ]);
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      t("settings.delete_account_confirm_title"),
      t("settings.delete_account_confirm_message"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: t("bookmark_actions.delete"),
          style: "destructive",
          onPress: () => {
            if (data?.localUser ?? false) {
              setShowPasswordModal(true);
            } else {
              deleteAccount({});
            }
          },
        },
      ],
    );
  };

  return (
    <SettingsScreen>
      <UserProfileHeader
        image={data?.image}
        name={data?.name}
        email={data?.email}
        onPress={() => router.push("/dashboard/settings/profile")}
      />

      <SettingsGroup>
        <SettingsNavigationRow
          label={t("onboarding.settings_label")}
          onPress={() => router.push("/dashboard/onboarding")}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={t("share_sheet.title")}
          onPress={() => router.push("/dashboard/settings/share-sheet")}
        />
      </SettingsGroup>

      <SettingsGroup header={t("settings.preferences")}>
        <SettingsNavigationRow
          label={t("settings.language")}
          onPress={() => router.push("/dashboard/settings/language")}
          value={languageLabel}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={t("settings.theme")}
          onPress={() => router.push("/dashboard/settings/theme")}
          value={themeLabels[settings.theme]}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          isLoading={isLoading}
          label={t("headers.open_bookmarks_in")}
          onPress={() =>
            router.push("/dashboard/settings/bookmark-default-view")
          }
          value={getBookmarkViewLabels()[settings.defaultBookmarkView]}
        />
        <SettingsSeparator />
        <SettingsToggleRow
          disabled={!userSettings}
          label={t("settings.show_archived")}
          onValueChange={(show) =>
            updateUserSettings({
              archiveDisplayBehaviour: show ? "show" : "hide",
            })
          }
          value={userSettings?.archiveDisplayBehaviour === "show"}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={t("headers.reader_settings")}
          onPress={() => router.push("/dashboard/settings/reading")}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          isLoading={isLoading}
          label={t("settings.uploads")}
          onPress={() => router.push("/dashboard/settings/uploads")}
          value={getTranslatedUploadQualityLabel(settings.imageQuality)}
        />
        {clientConfig.inference.isConfigured ? (
          <>
            <SettingsSeparator />
            <SettingsNavigationRow
              label={t("headers.ai_settings")}
              onPress={() => router.push("/dashboard/settings/ai")}
            />
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup header={t("settings.data")}>
        <SettingsNavigationRow
          label={t("settings.downloads")}
          onPress={() => router.push("/dashboard/settings/offline")}
          value={String(offlineLibrary.length)}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={t("headers.rss_feeds")}
          onPress={() => router.push("/dashboard/settings/feeds")}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={t("settings.statistics")}
          onPress={() => router.push("/dashboard/settings/usage")}
        />
      </SettingsGroup>

      {showSubscription ? (
        <SettingsGroup header={t("settings.account")}>
          <SettingsNavigationRow
            label={t("settings.subscription")}
            onPress={() => router.push("/dashboard/settings/subscription")}
          />
        </SettingsGroup>
      ) : null}

      <SettingsGroup header={t("settings.about")}>
        <SettingsNavigationRow
          label={t("headers.server_connection")}
          value={
            isLoading
              ? t("settings.loading_ellipsis")
              : settings.address?.replace(/^https?:\/\//, "")
          }
          onPress={() => router.push("/test-connection")}
        />
        <SettingsSeparator />
        <SettingsValueRow
          label={t("settings.app_version")}
          value={Constants.expoConfig?.version ?? t("settings.unknown_version")}
        />
        {serverVersion && serverVersion.toLowerCase() !== "unknown" ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("settings.server_version")}
              value={serverVersion}
            />
          </>
        ) : null}
        <SettingsSeparator />
        <SettingsLinkRow
          accessibilityLabel={followUsLabel}
          onPress={() => void Linking.openURL("https://x.com/karakeep_app")}
        >
          {beforeLogo}
          <XLogo size={14 * fontScale} />
          {afterLogo}
        </SettingsLinkRow>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsActionRow
          centered
          label={t("auth.log_out")}
          onPress={handleLogout}
          tone="default"
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsActionRow
          centered
          disabled={isDeleting}
          isLoading={isDeleting}
          label={t("settings.delete_account")}
          onPress={handleDeleteAccount}
        />
      </SettingsGroup>

      <Modal
        animationType="fade"
        onRequestClose={closePasswordModal}
        transparent
        visible={showPasswordModal}
      >
        <Pressable
          accessibilityViewIsModal
          className="flex-1 items-center justify-center bg-black/50 px-8"
          onPress={closePasswordModal}
        >
          <Pressable
            className="w-full max-w-sm rounded-2xl bg-card p-6"
            onPress={(event) => event.stopPropagation()}
            style={{ borderCurve: "continuous" }}
          >
            <Text className="mb-2 text-lg font-bold">
              {t("settings.enter_password")}
            </Text>
            <Text className="mb-4 text-sm text-muted-foreground">
              {t("settings.enter_password_hint")}
            </Text>
            <TextInput
              autoFocus
              className="mb-4 rounded-lg border border-input bg-background px-3 py-2 text-foreground"
              onChangeText={setPassword}
              placeholder={t("auth.password")}
              secureTextEntry
              value={password}
            />
            <View className="flex-row justify-end gap-3">
              <Pressable
                className="rounded-lg px-4 py-2"
                onPress={closePasswordModal}
              >
                <Text className="text-muted-foreground">{actions.cancel}</Text>
              </Pressable>
              <Pressable
                className="rounded-lg bg-destructive px-4 py-2"
                disabled={isDeleting || password.length === 0}
                onPress={() => deleteAccount({ password })}
              >
                {isDeleting ? (
                  <ActivityIndicator color="white" size="small" />
                ) : (
                  <Text className="font-medium text-destructive-foreground">
                    {t("bookmark_actions.delete")}
                  </Text>
                )}
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SettingsScreen>
  );
}
