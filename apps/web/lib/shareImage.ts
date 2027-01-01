export function canShareFiles() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share !== "undefined" &&
    typeof navigator.canShare !== "undefined"
  );
}

/** Opens the system's share sheet, or downloads the image where that isn't possible. */
export async function shareOrDownloadImage({
  dataUrl,
  fileName,
  title,
}: {
  dataUrl: string;
  fileName: string;
  title?: string;
}) {
  if (canShareFiles()) {
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        return;
      } catch (e) {
        const reason = e instanceof DOMException ? e.name : null;
        // Dismissing the share sheet isn't an error worth reporting.
        if (reason === "AbortError") {
          return;
        }
        // The browser refuses when drawing the image took too long after the
        // click, so download it instead.
        if (reason !== "NotAllowedError") {
          throw e;
        }
      }
    }
  }

  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
