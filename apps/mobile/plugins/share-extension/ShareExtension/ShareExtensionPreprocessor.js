// Runs in the page when sharing from Safari. SharedContent.swift reads the
// result.
var ExtensionPreprocessingJS = {
  run({ completionFunction }) {
    const meta = (name) =>
      document
        .querySelector(`meta[property="${name}"], meta[name="${name}"]`)
        ?.getAttribute("content") || undefined;

    completionFunction({
      url: document.URL,
      title: meta("og:title") ?? document.title,
      image: meta("og:image") ?? meta("twitter:image"),
    });
  },
};
