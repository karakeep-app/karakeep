import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";

import { i18n } from "./i18n";
import { getUploadableImageFile } from "./upload";
import type { UploadFile } from "./upload";

/** Resolves with nothing if the picker is dismissed. */
export async function pickPhoto(
  quality: number,
): Promise<UploadFile | undefined> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality,
      allowsMultipleSelection: false,
      // Hand us JPEGs rather than HEIC, which the server can't store.
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    });
    const asset = result.assets?.[0];
    return asset && getUploadableImageFile(asset);
  } catch {
    throw new Error(i18n.t("home.failed_open_photo_library"));
  }
}

/** Resolves with nothing if the picker is dismissed. */
export async function pickFile(
  mimeTypes: Set<string>,
): Promise<UploadFile | undefined> {
  const picked = await File.pickFileAsync({ mimeTypes: [...mimeTypes] });
  if (picked.canceled) {
    return undefined;
  }
  try {
    // Android's content:// URIs don't carry the file's name, and the uploader
    // can't read all of them. A copy has a name and a path. Only the last one
    // is kept.
    const directory = new Directory(Paths.cache, "picked-file");
    if (directory.exists) {
      directory.delete();
    }
    directory.create();
    await picked.result.copy(directory);
    const [file] = directory.list();
    if (!(file instanceof File)) {
      return undefined;
    }
    return {
      type: file.type || "application/octet-stream",
      name: file.name,
      // The uploader takes a path, which isn't percent-encoded.
      uri: decodeURIComponent(file.uri),
    };
  } catch {
    throw new Error(i18n.t("attachments.failed_open_file"));
  }
}
