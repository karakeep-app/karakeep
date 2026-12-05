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
    expect(
      isLikelyChallengePage({ title: "Bloomberg - Are you a robot?" }),
    ).toBe(true);
    expect(isLikelyChallengePage({ title: "Error Page | eBay" })).toBe(true);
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
    expect(
      isLikelyChallengePage({
        htmlContent: `<html><body><noscript><p>Enable JavaScript and cookies to continue</p></noscript></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        title: "Reddit",
        htmlContent: `<html><body><form><input type="hidden" name="js_challenge" value="1"/><input type="hidden" name="jsc_token" value="abc"/></form></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        title: "Amazon.com",
        htmlContent: `<html><body><h4>Click the button below to continue shopping</h4><form action="/errors_page/validateCaptcha"></form></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        title: "Welcome to Reddit",
        htmlContent: `<html><body><h1>Log in to use old Reddit</h1></body></html>`,
      }),
    ).toBe(true);
    expect(
      isLikelyChallengePage({
        title: "Sorry...",
        htmlContent: `<html><body><p>Our systems have detected unusual traffic from your computer network.</p></body></html>`,
      }),
    ).toBe(true);
  });

  it("still detects challenge markers when injected styles or SVGs inflate raw HTML past the cap", () => {
    const ghosteryStyle = `<style>${".ad{display:none}".repeat(8_000)}</style>`;
    const bigSvg = `<svg>${"<path d='M0 0'/>".repeat(8_000)}</svg>`;
    const cfBloated = `<html><head>${ghosteryStyle}</head><body><script>window._cf_chl_opt={};</script><p>Enable JavaScript and cookies to continue</p></body></html>`;
    const oldRedditBloated = `<html><head>${ghosteryStyle}</head><body>${bigSvg}<h1>Log in to use old Reddit</h1></body></html>`;
    expect(cfBloated.length).toBeGreaterThan(115_000);
    expect(oldRedditBloated.length).toBeGreaterThan(115_000);
    expect(isLikelyChallengePage({ htmlContent: cfBloated })).toBe(true);
    expect(
      isLikelyChallengePage({
        title: "Welcome to Reddit",
        htmlContent: oldRedditBloated,
      }),
    ).toBe(true);
    expect(isHumanOnlyInterstitial("Welcome to Reddit", oldRedditBloated)).toBe(
      true,
    );
  });

  it("handles uppercase, self-closing, custom, and unclosed skipped tags safely", () => {
    const uppercaseAndSelfClosing =
      `<html><head><STYLE type="text/css">${".a{color:red}".repeat(8_000)}</STYLE ></head>` +
      `<body><svg viewBox="0 0 1 1"/><h1>Log in to use old Reddit</h1></body></html>`;
    expect(uppercaseAndSelfClosing.length).toBeGreaterThan(100_000);
    expect(
      isLikelyChallengePage({ htmlContent: uppercaseAndSelfClosing }),
    ).toBe(true);

    // Custom tags like <svg-icon> are real content, not skipped <svg> blocks.
    const largeCustomTagArticle =
      `<html><body><svg-icon>${"lorem ipsum ".repeat(10_000)}</svg-icon>` +
      `<p>Checking your browser before accessing</p></body></html>`;
    expect(isLikelyChallengePage({ htmlContent: largeCustomTagArticle })).toBe(
      false,
    );

    // Unclosed <style> terminates linearly without backtracking and counts
    // trailing markup so a large article quoting a marker isn't flagged.
    const unclosedStyle =
      `<html><head><style>${".a{color:red}".repeat(10_000)}` +
      `<p>Checking your browser before accessing</p>`;
    expect(isLikelyChallengePage({ htmlContent: unclosedStyle })).toBe(false);

    // Quoted `/>` inside an attribute must not be mistaken for a self-closing
    // tag, so the `<svg>` body is still skipped.
    const quotedAttrSvg =
      `<html><body><svg data-html="<br/>">${"<path d='M0 0'/>".repeat(8_000)}</svg>` +
      `<h1>Log in to use old Reddit</h1></body></html>`;
    expect(quotedAttrSvg.length).toBeGreaterThan(100_000);
    expect(isLikelyChallengePage({ htmlContent: quotedAttrSvg })).toBe(true);
  });

  it("ignores markers inside large JSON or streaming hydration scripts that exceed the size cap", () => {
    const nextData = JSON.stringify({
      props: {
        article:
          'Cloudflare shows "checking your browser before accessing", sets cf_chl_opt, and old Reddit says "Log in to use old Reddit". ' +
          "lorem ipsum ".repeat(15_000),
      },
    });
    const ssrPage =
      `<html><head><title>How Bot Protection Works</title></head>` +
      `<body><main><p>An article rendered by Next.js.</p></main>` +
      `<script id="__NEXT_DATA__" type="application/json">${nextData}</script></body></html>`;
    expect(ssrPage.length).toBeGreaterThan(100_000);
    expect(
      isLikelyChallengePage({
        title: "How Bot Protection Works",
        htmlContent: ssrPage,
      }),
    ).toBe(false);
    expect(isHumanOnlyInterstitial("How Bot Protection Works", ssrPage)).toBe(
      false,
    );
    expect(isWaitableChallenge("How Bot Protection Works", ssrPage)).toBe(
      false,
    );

    // Next.js App Router streaming hydration chunks (`self.__next_f.push`)
    // quoting vendor globals or assignments must not trigger detection either.
    const streamingPage =
      `<html><head><title>How Cloudflare Works</title></head>` +
      `<body><main><p>Article shell.</p></main>` +
      `<script>self.__next_f.push([1,"Related: window._cf_chl_opt = {} and cf_chl_opt"])</script>` +
      `<script>self.__next_f.push([1,"${"lorem ipsum ".repeat(10_000)}"])</script></body></html>`;
    expect(streamingPage.length).toBeGreaterThan(100_000);
    expect(
      isLikelyChallengePage({
        title: "How Cloudflare Works",
        htmlContent: streamingPage,
      }),
    ).toBe(false);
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

  it("handles quoted angle brackets and returns null on unclosed title tags", () => {
    expect(
      extractHtmlTitle(
        '<html><head><title data-x="a>b">Robot Check</title></head></html>',
      ),
    ).toBe("Robot Check");
    expect(
      extractHtmlTitle(`${"<title>".repeat(2_000)}${"a".repeat(200_000)}`),
    ).toBeNull();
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
      "Bloomberg - Are you a robot?",
      "Error Page | eBay",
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

    const pxCaptcha =
      '<html><title>Example</title><body><div id="px-captcha"></div></body></html>';
    expect(isHumanOnlyInterstitial("Example", pxCaptcha)).toBe(true);
    expect(isWaitableChallenge("Example", pxCaptcha)).toBe(false);

    const amazonSoftBlock =
      "<html><title>Amazon.com</title><body><h4>Click the button below to continue shopping</h4></body></html>";
    expect(isHumanOnlyInterstitial("Amazon.com", amazonSoftBlock)).toBe(true);
    expect(isWaitableChallenge("Amazon.com", amazonSoftBlock)).toBe(false);

    expect(isHumanOnlyInterstitial("Just a moment...")).toBe(false);
  });

  it("treats Reddit's auto-submitting JS challenge as waitable", () => {
    const redditJsChallenge =
      '<html><title>Reddit</title><body><form><input type="hidden" name="js_challenge" value="1"/></form></body></html>';
    expect(isHumanOnlyInterstitial("Reddit", redditJsChallenge)).toBe(false);
    expect(isWaitableChallenge("Reddit", redditJsChallenge)).toBe(true);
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
