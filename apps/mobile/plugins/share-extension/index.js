const fs = require("fs");
const path = require("path");
const plist = require("@expo/plist").default;
const { withXcodeProject } = require("expo/config-plugins");

// expo-share-intent sets up the extension: its target, identifiers, signing,
// and what it can be offered for. Its own code only forwards to the app, so
// this swaps that for ours, which saves without leaving the current app.

const TARGET = "ShareExtension";
const SOURCES = path.join(__dirname, "ShareExtension");
const LOCALES = path.join(__dirname, "../../lib/i18n/locales");
const STRINGS_FILE = "Localizable.xcstrings";

// Files named after codes that iOS doesn't know. See lib/i18n/index.ts.
const IOS_LANGUAGES = {
  nb_NO: "nb",
  pt: "pt-PT",
  pt_BR: "pt-BR",
  zh: "zh-Hans",
  zhtw: "zh-Hant",
};

// The xcode library quotes the names of new targets, but not of parsed ones.
const findKey = (section, name) =>
  Object.keys(section)
    .find(
      (key) =>
        key.endsWith("_comment") && section[key].replace(/"/g, "") === name,
    )
    ?.replace(/_comment$/, "");

const lookup = (strings, key) =>
  key.split(".").reduce((value, part) => value?.[part], strings);

/** Builds a string catalog with the app's translations of the keys in use. */
function buildStrings(swiftFiles) {
  const keys = new Set(
    swiftFiles.flatMap((file) =>
      [
        ...fs
          .readFileSync(path.join(SOURCES, file), "utf8")
          .matchAll(/\bL\("([^"]+)"\)/g),
      ].map((match) => match[1]),
    ),
  );
  const locales = fs.readdirSync(LOCALES).map((file) => {
    const code = path.basename(file, ".json");
    return {
      language: IOS_LANGUAGES[code] ?? code,
      strings: JSON.parse(fs.readFileSync(path.join(LOCALES, file), "utf8")),
    };
  });
  const english = locales.find(({ language }) => language === "en").strings;

  const strings = {};
  for (const key of keys) {
    const source = lookup(english, key);
    if (typeof source !== "string") {
      throw new Error(`[share-extension] "${key}" isn't in en.json`);
    }
    strings[key] = {
      extractionState: "manual",
      localizations: Object.fromEntries(
        locales.map(({ language, strings }) => [
          language,
          {
            stringUnit: {
              state: "translated",
              // iOS shows the key if a language lacks a string.
              value: lookup(strings, key) || source,
            },
          },
        ]),
      ),
    };
  }
  return JSON.stringify({ sourceLanguage: "en", version: "1.0", strings });
}

module.exports = (config) =>
  withXcodeProject(config, (config) => {
    const project = config.modResults;
    const { PBXNativeTarget, PBXGroup } = project.hash.project.objects;
    const target = findKey(PBXNativeTarget, TARGET);
    const group = findKey(PBXGroup, TARGET);
    if (!target || !group) {
      throw new Error("[share-extension] expo-share-intent has to run first");
    }

    const folder = path.join(config.modRequest.platformProjectRoot, TARGET);
    const files = fs
      .readdirSync(SOURCES)
      .filter((file) => /\.(swift|js)$/.test(file));
    const swiftFiles = files.filter((file) => file.endsWith(".swift"));
    for (const file of files) {
      fs.copyFileSync(path.join(SOURCES, file), path.join(folder, file));
    }
    fs.writeFileSync(path.join(folder, STRINGS_FILE), buildStrings(swiftFiles));

    // These do nothing for files that are already in the project.
    for (const file of swiftFiles) {
      project.addSourceFile(file, { target }, group);
    }
    if (!project.hasFile(STRINGS_FILE)) {
      const file = project.addFile(STRINGS_FILE, group, {
        lastKnownFileType: "text.json.xcstrings",
      });
      file.uuid = project.generateUuid();
      file.target = target;
      project.addToPbxBuildFileSection(file);
      project.addToPbxResourcesBuildPhase(file);
    }

    const infoFile = path.join(folder, `${TARGET}-Info.plist`);
    const info = plist.parse(fs.readFileSync(infoFile, "utf8"));
    // Same as the app: self-hosted servers don't always have HTTPS.
    info.NSAppTransportSecurity = { NSAllowsArbitraryLoads: true };
    // How the extension opens the app.
    info.AppScheme = config.scheme;
    // Shows our card over the page instead of inside an opaque, full-height
    // sheet. Apple doesn't document this key, but Firefox uses it too. Without
    // it, the card still works on top of that sheet.
    info.NSExtension.NSExtensionAttributes.NSExtensionShareWantsFullScreenPresentation = true;
    fs.writeFileSync(infoFile, plist.build(info));

    return config;
  });
