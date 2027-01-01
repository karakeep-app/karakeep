const IS_DEV = process.env.APP_VARIANT === "development";

export default {
  expo: {
    ...(IS_DEV
      ? {
          name: "Karakeep (Dev)",
          scheme: "karakeep-dev",
        }
      : {
          name: "Karakeep",
          scheme: "karakeep",
        }),
    slug: "hoarder",
    version: "1.18.1",
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "automatic",
    assetBundlePatterns: ["**/*"],
    experiments: {
      reactCompiler: true,
    },
    ios: {
      supportsTablet: true,
      icon: {
        light: "./assets/icon.png",
        tinted: "./assets/icon-tinted.png",
      },
      bundleIdentifier: IS_DEV
        ? "app.hoarder.hoardermobile.dev"
        : "app.hoarder.hoardermobile",
      config: {
        usesNonExemptEncryption: false,
      },
      infoPlist: {
        NSAppTransportSecurity: {
          NSAllowsArbitraryLoads: true,
        },
      },
      buildNumber: "68",
    },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#000000",
        monochromeImage: "./assets/adaptive-icon.png",
      },
      package: IS_DEV
        ? "app.hoarder.hoardermobile.dev"
        : "app.hoarder.hoardermobile",
      versionCode: 68,
    },
    plugins: [
      "./plugins/trust-local-certs.js",
      "./plugins/camera-not-required.js",
      "expo-router",
      [
        "expo-share-intent",
        {
          iosActivationRules: {
            NSExtensionActivationSupportsWebURLWithMaxCount: 1,
            NSExtensionActivationSupportsWebPageWithMaxCount: 1,
            NSExtensionActivationSupportsImageWithMaxCount: 1,
            NSExtensionActivationSupportsMovieWithMaxCount: 0,
            NSExtensionActivationSupportsText: true,
            NSExtensionActivationSupportsFileWithMaxCount: 10,
            NSExtensionActivationRule:
              'SUBQUERY (extensionItems, $extensionItem, SUBQUERY ($extensionItem.attachments, $attachment, SUBQUERY ($attachment.registeredTypeIdentifiers, $uti, $uti UTI-CONFORMS-TO "com.adobe.pdf" || $uti UTI-CONFORMS-TO "public.image" || $uti UTI-CONFORMS-TO "public.url" || $uti UTI-CONFORMS-TO "public.plain-text").@count >= 1).@count >= 1).@count >= 1',
          },
          androidIntentFilters: ["text/*", "image/*", "application/pdf"],
        },
      ],
      "expo-secure-store",
      [
        "expo-image-picker",
        {
          photosPermission:
            "The app access your photo gallary on your request to hoard them.",
        },
      ],
      [
        "expo-build-properties",
        {
          android: {
            usesCleartextTraffic: true,
            targetSdkVersion: 36,
            ndkVersion: "27.1.12297006",
            enableMinifyInReleaseBuilds: true,
            enableShrinkResourcesInReleaseBuilds: true,
          },
        },
      ],
      "expo-image",
      "expo-sharing",
      [
        "expo-splash-screen",
        {
          ios: {
            // The image has wide transparent margins, so the logo itself ends up
            // a bit under half this wide.
            image: "./assets/splash.png",
            imageWidth: 400,
            backgroundColor: "#ffffff",
            dark: {
              image: "./assets/splash-white.png",
              backgroundColor: "#000000",
            },
          },
          android: {
            // Android crops this to a circle. 288 fills its whole splash icon
            // canvas, so it looks the same as the launcher icon.
            image: "./assets/splash-icon.png",
            imageWidth: 288,
            backgroundColor: "#ffffff",
            dark: {
              backgroundColor: "#000000",
            },
          },
        },
      ],
      "expo-status-bar",
      "expo-web-browser",
      [
        "@sentry/react-native/expo",
        {
          url: "https://sentry.io/",
          project: "react-native",
          organization: "localhost-labs-ltd",
          experimental_android: {
            enableAndroidGradlePlugin: true,
          },
        },
      ],
    ],
    extra: {
      router: {
        origin: false,
      },
      eas: {
        projectId: "d6d14643-ad43-4cd3-902a-92c5944d5e45",
      },
    },
  },
};
