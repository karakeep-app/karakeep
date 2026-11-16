import { AssetTypes } from "../types/assets";
import type { ZAssetType } from "../types/bookmarks";

export function getAssetUrl(assetId: string, options?: { download: boolean }) {
  return `/api/assets/${assetId}${options?.download ? "?download=1" : ""}`;
}

export function mapDBAssetTypeToUserType(assetType: AssetTypes): ZAssetType {
  const map: Record<AssetTypes, ZAssetType> = {
    [AssetTypes.LINK_SCREENSHOT]: "screenshot",
    [AssetTypes.LINK_PDF]: "pdf",
    [AssetTypes.ASSET_SCREENSHOT]: "assetScreenshot",
    [AssetTypes.LINK_FULL_PAGE_ARCHIVE]: "fullPageArchive",
    [AssetTypes.LINK_PRECRAWLED_ARCHIVE]: "precrawledArchive",
    [AssetTypes.LINK_BANNER_IMAGE]: "bannerImage",
    [AssetTypes.LINK_VIDEO]: "video",
    [AssetTypes.LINK_HTML_CONTENT]: "linkHtmlContent",
    [AssetTypes.TTS_AUDIO]: "ttsAudio",
    [AssetTypes.BOOKMARK_ASSET]: "bookmarkAsset",
    [AssetTypes.USER_UPLOADED]: "userUploaded",
    [AssetTypes.AVATAR]: "avatar",
    [AssetTypes.BACKUP]: "unknown", // Backups are not displayed as regular assets
    [AssetTypes.UNKNOWN]: "unknown",
  };
  return map[assetType];
}

export function mapSchemaAssetTypeToDB(assetType: ZAssetType): AssetTypes {
  const map: Record<ZAssetType, AssetTypes> = {
    screenshot: AssetTypes.LINK_SCREENSHOT,
    pdf: AssetTypes.LINK_PDF,
    assetScreenshot: AssetTypes.ASSET_SCREENSHOT,
    fullPageArchive: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
    precrawledArchive: AssetTypes.LINK_PRECRAWLED_ARCHIVE,
    bannerImage: AssetTypes.LINK_BANNER_IMAGE,
    video: AssetTypes.LINK_VIDEO,
    bookmarkAsset: AssetTypes.BOOKMARK_ASSET,
    linkHtmlContent: AssetTypes.LINK_HTML_CONTENT,
    ttsAudio: AssetTypes.TTS_AUDIO,
    userUploaded: AssetTypes.USER_UPLOADED,
    avatar: AssetTypes.AVATAR,
    unknown: AssetTypes.UNKNOWN,
  };
  return map[assetType];
}

export function humanFriendlyNameForAssertType(type: ZAssetType) {
  const map: Record<ZAssetType, string> = {
    screenshot: "Screenshot",
    pdf: "PDF",
    assetScreenshot: "Asset Screenshot",
    fullPageArchive: "Full Page Archive",
    precrawledArchive: "Precrawled Archive",
    bannerImage: "Banner Image",
    video: "Video",
    ttsAudio: "Narration Audio",
    bookmarkAsset: "Bookmark Asset",
    linkHtmlContent: "HTML Content",
    userUploaded: "User Uploaded File",
    avatar: "Avatar",
    unknown: "Unknown",
  };
  return map[type];
}

export function isAllowedToAttachAsset(type: ZAssetType) {
  const map: Record<ZAssetType, boolean> = {
    screenshot: true,
    pdf: true,
    assetScreenshot: true,
    fullPageArchive: false,
    precrawledArchive: true,
    bannerImage: true,
    video: true,
    bookmarkAsset: false,
    linkHtmlContent: false,
    ttsAudio: false,
    userUploaded: true,
    avatar: false,
    unknown: false,
  };
  return map[type];
}

export function isAllowedToDetachAsset(type: ZAssetType) {
  const map: Record<ZAssetType, boolean> = {
    screenshot: true,
    pdf: true,
    assetScreenshot: true,
    fullPageArchive: true,
    precrawledArchive: true,
    bannerImage: true,
    video: true,
    bookmarkAsset: false,
    linkHtmlContent: false,
    ttsAudio: false,
    userUploaded: true,
    avatar: false,
    unknown: false,
  };
  return map[type];
}
