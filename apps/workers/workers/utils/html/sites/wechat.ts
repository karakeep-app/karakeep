import type { SiteAdapter } from "./types";

export const wechat: SiteAdapter = {
  id: "wechat",
  humanOnlyInterstitials: {
    // Environment verification ("the environment is abnormal, complete the
    // verification to continue").
    bodyMarkers: [
      "当前环境异常，完成验证后即可继续访问",
      "wappoc_appmsgcaptcha",
    ],
  },
};
