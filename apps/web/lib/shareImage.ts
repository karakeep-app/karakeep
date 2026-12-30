export function canShareFiles() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share !== "undefined" &&
    typeof navigator.canShare !== "undefined"
  );
}

/** Opens the system's share sheet, or downloads the image where there isn't one. */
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
      } catch (e) {
        // Dismissing the share sheet isn't an error worth reporting.
        if (!(e instanceof DOMException && e.name === "AbortError")) {
          throw e;
        }
      }
      return;
    }
  }

  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
