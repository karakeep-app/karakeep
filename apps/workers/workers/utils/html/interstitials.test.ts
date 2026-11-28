import { describe, expect, it } from "vitest";

import {
  extractHtmlTitle,
  isHumanOnlyInterstitial,
  isLikelyChallengePage,
  isWaitableChallenge,
} from "./interstitials";

describe("isLikelyChallengePage", () => {
  it("detects known challenge-page titles regardless of case and whitespace", () => {
    expect(isLikelyChallengePage({ title: "Just a moment..." })).toBe(true);
    expect(isLikelyChallengePage({ title: "  JUST A MOMENT...  " })).toBe(true);
    expect(
      isLikelyChallengePage({ title: "Attention Required! | Cloudflare" }),
    ).toBe(true);
    expect(isLikelyChallengePage({ title: "Access Denied" })).toBe(true);
    expect(isLikelyChallengePage({ title: "Robot Check" })).toBe(true);
    expect(isLikelyChallengePage({ title: "Robot or human?" })).toBe(true);
    expect(
      isLikelyChallengePage({ title: "Reddit - Prove your humanity" }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({ title: "Before you continue to YouTube" }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({ title: "Before you continue to Google" }),
    ).toBe(true);
    expect(isLikelyChallengePage({ title: "安全验证 - 知乎" })).toBe(true);
  });

  it("does not match challenge titles as substrings of real titles", () => {
    expect(
      isLikelyChallengePage({
        title: "Access denied: a deep dive into HTTP 403 semantics",
      }),
    ).toBe(false);
  });

  it("detects challenge markers in small page bodies", () => {
    expect(
      isLikelyChallengePage({
        title: "example.com",
        htmlContent: `<html><body><script>window._cf_chl_opt = {};</script></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        htmlContent: `<html><body><div id="px-captcha"></div></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        htmlContent: `<html><body><iframe src="https://geo.captcha-delivery.com/captcha/"></iframe></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        htmlContent: `<html><body><p>Checking your browser before accessing example.com</p></body></html>`,
      }),
    ).toBe(true);
  });

  it("ignores body markers in large documents (e.g. articles quoting them)", () => {
    const article =
      `<html><body><p>Cloudflare shows "checking your browser before accessing" on its interstitial.</p>` +
      `<p>${"lorem ipsum ".repeat(10_000)}</p></body></html>`;
    expect(isLikelyChallengePage({ htmlContent: article })).toBe(false);
  });

  it("does not flag normal pages that merely mention bot-protection vendors", () => {
    expect(
      isLikelyChallengePage({
        title: "How Cloudflare and DataDome detect bots",
        htmlContent:
          "<html><body><p>An overview of Cloudflare, DataDome, PerimeterX and Akamai bot protection.</p></body></html>",
      }),
    ).toBe(false);
  });

  it("returns false for missing inputs", () => {
    expect(isLikelyChallengePage({})).toBe(false);
    expect(isLikelyChallengePage({ title: null, htmlContent: null })).toBe(
      false,
    );
  });
});

describe("extractHtmlTitle", () => {
  it("reads the title, decoding entities and collapsing whitespace", () => {
    expect(
      extractHtmlTitle(
        "<html><head><TITLE lang='en'>\n  Robot &amp;\n Check </TITLE></head></html>",
      ),
    ).toBe("Robot & Check");
  });

  it("returns null without a title", () => {
    expect(extractHtmlTitle("<html><body>Hello</body></html>")).toBeNull();
  });

  it("lets title-only challenge pages be detected", () => {
    const htmlContent =
      "<html><head><title>Robot Check</title></head><body><p>Type the characters you see</p></body></html>";
    expect(isLikelyChallengePage({ htmlContent })).toBe(false);
    expect(
      isLikelyChallengePage({
        title: extractHtmlTitle(htmlContent),
        htmlContent,
      }),
    ).toBe(true);
  });
});

describe("isWaitableChallenge", () => {
  it("waits on Cloudflare's interstitial", () => {
    expect(
      isWaitableChallenge(
        "Just a moment...",
        "<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script></body></html>",
      ),
    ).toBe(true);
  });

  it("waits on DataDome's device check", () => {
    expect(
      isWaitableChallenge(
        "wsj.com",
        "<html><body><script>var dd={'rt':'i','cid':'x','host':'geo.captcha-delivery.com'}</script></body></html>",
      ),
    ).toBe(true);
  });

  it("doesn't wait on DataDome's captcha, which needs a human", () => {
    expect(
      isWaitableChallenge(
        "wsj.com",
        "<html><body><script>var dd={'rt':'c','cid':'x','host':'geo.captcha-delivery.com'}</script></body></html>",
      ),
    ).toBe(false);
  });

  it("doesn't wait on human-solved verification or consent interstitials", () => {
    for (const title of [
      "Reddit - Prove your humanity",
      "Log in or sign up to view",
      "Before you continue to YouTube",
      "安全验证 - 知乎",
    ]) {
      expect(isHumanOnlyInterstitial(title)).toBe(true);
      expect(
        isWaitableChallenge(title, `<html><title>${title}</title></html>`),
      ).toBe(false);
    }
    const wechatCaptcha =
      "<html><title>微信公众平台</title><body>当前环境异常，完成验证后即可继续访问。</body></html>";
    expect(isHumanOnlyInterstitial("微信公众平台", wechatCaptcha)).toBe(true);
    expect(isWaitableChallenge("微信公众平台", wechatCaptcha)).toBe(false);
    expect(isHumanOnlyInterstitial("Just a moment...")).toBe(false);
  });

  it("doesn't wait on regular pages", () => {
    expect(
      isWaitableChallenge(
        "Example Domain",
        "<html><head><title>Example Domain</title></head><body><p>Hello</p></body></html>",
      ),
    ).toBe(false);
  });
});
