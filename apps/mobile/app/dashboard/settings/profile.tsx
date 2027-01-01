import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { router, Stack } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
  SettingsValueRow,
} from "@/components/settings/settings-list";
import { Avatar } from "@/components/ui/Avatar";
import { HeaderTextButton, useDiscardGuard } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useClientConfig } from "@/lib/client-config";
import {
  useCommonActions,
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import useAppSettings from "@/lib/settings";
import { getUploadableImageFile, uploadAssetFile } from "@/lib/upload";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMutation } from "@tanstack/react-query";

import {
  useUpdateUserAvatar,
  useUpdateUserProfile,
  useWhoAmI,
} from "@karakeep/shared-react/hooks/users";

type WhoAmI = NonNullable<ReturnType<typeof useWhoAmI>["data"]>;

function ProfileEditor({ user }: { user: WhoAmI }) {
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();
  const strings = useCommonStrings();
  const { colors } = useColorScheme();
  const { settings } = useAppSettings();
  const clientConfig = useClientConfig();
  const { toast } = useToast();

  // Compare against the name as it was when the screen opened, not a later
  // refetch, which the input doesn't follow.
  const [initialName] = useState(user.name ?? "");
  const [name, setName] = useState(initialName);
  const isDirty = name !== initialName;
  const leave = useDiscardGuard(isDirty);

  const showError = (message?: string) =>
    toast({
      message: message || strings.somethingWentWrong,
      variant: "destructive",
    });
  // Older servers don't have the endpoints (name: 0.35, avatar: 0.30).
  const showSaveError = (e: {
    message: string;
    data?: { code: string } | null;
  }) =>
    showError(
      e.data?.code === "NOT_FOUND" ? t("profile.server_too_old") : e.message,
    );

  const { mutate: updateProfile, isPending: isSaving } = useUpdateUserProfile({
    onError: (e) => {
      const fieldErrors = Object.values(e.data?.zodError?.fieldErrors ?? {});
      if (fieldErrors.length > 0) {
        showError(fieldErrors.flat().join("\n"));
      } else {
        showSaveError(e);
      }
    },
  });
  const save = () =>
    updateProfile(
      { name: name.trim() },
      // Passed per call, so it's skipped if the screen was already left.
      {
        onSuccess: () => {
          leave();
          router.back();
        },
      },
    );

  const { mutate: updateAvatar, isPending: isUpdatingAvatar } =
    useUpdateUserAvatar({ onError: showSaveError });
  const { mutate: uploadAvatar, isPending: isUploading } = useMutation({
    mutationFn: (asset: ImagePicker.ImagePickerAsset) =>
      uploadAssetFile(settings, getUploadableImageFile(asset)),
    onSuccess: ({ assetId }) => updateAvatar({ assetId }),
    onError: (e) => showError(e.message),
  });
  const isAvatarBusy = isUploading || isUpdatingAvatar;

  const pickAvatar = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        // Hand us JPEGs rather than HEIC, which the server can't store.
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (!result.canceled && result.assets[0]) {
        uploadAvatar(result.assets[0]);
      }
    } catch {
      showError(t("home.failed_open_photo_library"));
    }
  };

  const confirmRemoveAvatar = () => {
    Alert.alert(
      tShared("settings.info.avatar.remove_confirm_title"),
      tShared("settings.info.avatar.remove_confirm_description"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.remove,
          style: "destructive",
          onPress: () => updateAvatar({ assetId: null }),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            isSaving ? (
              <ActivityIndicator className="px-2" size="small" />
            ) : isDirty ? (
              <HeaderTextButton
                disabled={name.trim().length === 0}
                emphasized
                label={actions.save}
                onPress={save}
              />
            ) : null,
        }}
      />
      <SettingsScreen keyboardShouldPersistTaps="handled">
        <View className="items-center pt-2">
          <Avatar image={user.image} name={user.name} size={88} />
        </View>

        <SettingsGroup>
          <SettingsActionRow
            centered
            disabled={isAvatarBusy}
            isLoading={isAvatarBusy}
            label={
              user.image
                ? tShared("settings.info.avatar.change")
                : tShared("settings.info.avatar.upload")
            }
            onPress={() => void pickAvatar()}
            tone="primary"
          />
          {user.image ? (
            <>
              <SettingsSeparator />
              <SettingsActionRow
                centered
                disabled={isAvatarBusy}
                label={tShared("settings.info.avatar.remove")}
                onPress={confirmRemoveAvatar}
              />
            </>
          ) : null}
        </SettingsGroup>

        <SettingsGroup footer={t("profile.name_hint")}>
          <View className="min-h-11 flex-row items-center gap-4 px-4 py-1.5">
            <Text>{strings.name}</Text>
            <TextInput
              accessibilityLabel={strings.name}
              autoComplete="name"
              autoCorrect={false}
              className="flex-1 px-0 py-1 text-right text-[17px] text-foreground"
              editable={!isSaving}
              onChangeText={setName}
              placeholder={strings.name}
              placeholderTextColor={colors.grey}
              returnKeyType="done"
              selectionColor={
                Platform.OS === "ios" ? colors.primary : undefined
              }
              value={name}
            />
          </View>
          <SettingsSeparator />
          <SettingsValueRow label={strings.email} value={user.email ?? ""} />
        </SettingsGroup>

        {user.localUser && !clientConfig.auth.disablePasswordAuth ? (
          <SettingsGroup footer={t("profile.change_password_hint")}>
            <SettingsActionRow
              label={tShared("settings.info.change_password")}
              onPress={() =>
                void Linking.openURL(
                  `${settings.address}/.well-known/change-password`,
                ).catch(() => showError())
              }
              tone="primary"
            />
          </SettingsGroup>
        ) : null}
      </SettingsScreen>
    </>
  );
}

export default function ProfilePage() {
  const { data: user, error, refetch } = useWhoAmI();

  if (!user) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }
  return <ProfileEditor user={user} />;
}
