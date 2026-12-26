// Rendered inside the reader's web view (see BookmarkHtmlHighlighterDom), so
// this is DOM rather than React Native.
import { useEffect, useMemo, useRef, useState } from "react";

/** Where the article's title is relative to the native header above it. */
export type ReaderTitlePosition = "visible" | "under-header" | "away";

export interface ReaderHeadingContent {
  title: string;
  host: string;
  favicon: string | null;
  date: string;
  tags: { id: string; name: string }[];
  canOpenTags: boolean;
  description: string | null;
  /** Only tells images apart. The page can't load it, so see loadImage. */
  imageUrl: string | null;
}

// Images smaller than this are icons or tracking pixels, not pictures.
const MIN_IMAGE_SIZE = 200;
// Enough to tell a few topics apart without pushing the title up the screen.
const MAX_COLLAPSED_TAGS = 6;
// Looks past a byline or a caption at the start of the article.
const REPEAT_SEARCH_LENGTH = 500;

const lettersOnly = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Many sites use the article's first sentences as its description. */
function repeatsArticleStart(description: string, htmlContent: string) {
  const text =
    new DOMParser().parseFromString(htmlContent, "text/html").body
      .textContent ?? "";
  return lettersOnly(
    text.slice(0, description.length * 2 + REPEAT_SEARCH_LENGTH),
  ).includes(lettersOnly(description));
}

const styles = `
  /* iOS only knows the text size set in the system through its own text
     styles. Android scales the whole page and ignores these. */
  .rh-title { font-size: 28px; font: -apple-system-title1; }
  .rh-small { font-size: 13px; font: -apple-system-footnote; }
  .rh-title { font-family: var(--rh-font); font-weight: 700; line-height: 1.2; }
  .rh-small { font-family: -apple-system, system-ui, sans-serif; line-height: 1.3; }
  .rh-tag {
    max-width: 100%; padding: 3px 10px; border-radius: 999px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    -webkit-user-select: none; user-select: none;
  }
  button.rh-tag:active { opacity: 0.6; }
`;

export default function ReaderHeading({
  heading,
  htmlContent,
  contentStyle,
  isDark,
  headerInset,
  headerScrimColor,
  loadImage,
  onImageUnusable,
  onTitlePositionChange,
  onTagPress,
}: {
  heading: ReaderHeadingContent;
  htmlContent: string;
  contentStyle?: React.CSSProperties;
  isDark: boolean;
  /** Height of the native header floating over the top of the page. */
  headerInset: number;
  headerScrimColor: string;
  loadImage?: () => Promise<string | null>;
  onImageUnusable?: () => void;
  onTitlePositionChange?: (position: ReaderTitlePosition) => void;
  onTagPress?: (tagId: string) => void;
}) {
  const { title, host, favicon, date, tags, imageUrl, description } = heading;
  const hasImage = !!imageUrl;
  const [image, setImage] = useState<string | null>(null);
  const [isImageShown, setIsImageShown] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Functions from the native side are new on every render.
  const callbacks = useRef({
    loadImage,
    onImageUnusable,
    onTitlePositionChange,
  });
  callbacks.current = { loadImage, onImageUnusable, onTitlePositionChange };

  useEffect(() => {
    if (!imageUrl) {
      return;
    }
    let cancelled = false;
    void callbacks.current
      .loadImage?.()
      .catch(() => null)
      .then((uri) => {
        if (cancelled) {
          return;
        }
        if (uri) {
          setImage(uri);
        } else {
          callbacks.current.onImageUnusable?.();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  useEffect(() => {
    const element = titleRef.current;
    if (!element) {
      return;
    }
    let lastPosition: ReaderTitlePosition | null = null;
    const updatePosition = () => {
      const { top, bottom } = element.getBoundingClientRect();
      const position =
        bottom <= headerInset
          ? "away"
          : top < headerInset
            ? "under-header"
            : "visible";
      if (position !== lastPosition) {
        lastPosition = position;
        callbacks.current.onTitlePositionChange?.(position);
      }
    };
    updatePosition();
    window.addEventListener("scroll", updatePosition, { passive: true });
    return () => window.removeEventListener("scroll", updatePosition);
  }, [headerInset]);

  const shownDescription = useMemo(
    () =>
      description?.trim() && !repeatsArticleStart(description, htmlContent)
        ? description.trim()
        : null,
    [description, htmlContent],
  );

  const shownTags = showAllTags ? tags : tags.slice(0, MAX_COLLAPSED_TAGS);
  const hiddenTagCount = tags.length - shownTags.length;

  const tagStyle: React.CSSProperties = hasImage
    ? {
        background: "rgba(0, 0, 0, 0.45)",
        border: "1px solid rgba(255, 255, 255, 0.28)",
        color: "#fff",
      }
    : {
        background: isDark ? "rgba(112, 112, 115, 0.25)" : "#fff",
        border: "1px solid transparent",
        color: isDark ? "rgba(255, 255, 255, 0.8)" : "#636366",
      };

  const text = (
    <div
      style={{
        maxWidth: contentStyle?.maxWidth,
        margin: "0 auto",
        padding: hasImage ? "0 24px 20px" : "16px 24px 4px",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <h1
        ref={titleRef}
        dir="auto"
        className="rh-title"
        style={{
          margin: 0,
          overflowWrap: "anywhere",
          color: hasImage || isDark ? "#fff" : "#111",
        }}
      >
        {title}
      </h1>
      {tags.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {shownTags.map((tag) =>
            heading.canOpenTags ? (
              <button
                key={tag.id}
                type="button"
                dir="auto"
                className="rh-small rh-tag"
                style={tagStyle}
                onClick={() => onTagPress?.(tag.id)}
              >
                {tag.name}
              </button>
            ) : (
              <span
                key={tag.id}
                dir="auto"
                className="rh-small rh-tag"
                style={tagStyle}
              >
                {tag.name}
              </span>
            ),
          )}
          {hiddenTagCount > 0 ? (
            <button
              type="button"
              className="rh-small rh-tag"
              style={tagStyle}
              onClick={() => setShowAllTags(true)}
            >
              +{hiddenTagCount}
            </button>
          ) : null}
        </div>
      ) : null}
      <div
        className="rh-small"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          color: hasImage
            ? "rgba(255, 255, 255, 0.9)"
            : isDark
              ? "#98989f"
              : "#636366",
        }}
      >
        {favicon && !faviconFailed ? (
          <img
            src={favicon}
            alt=""
            onError={() => setFaviconFailed(true)}
            // Not a picture from the article, so a tap shouldn't open it.
            style={{
              width: 16,
              height: 16,
              borderRadius: 3,
              pointerEvents: "none",
            }}
          />
        ) : null}
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {host}
        </span>
        <span aria-hidden>·</span>
        <span style={{ flexShrink: 0 }}>{date}</span>
      </div>
    </div>
  );

  return (
    <>
      <style>{styles}</style>
      <header
        style={
          {
            "--rh-font": contentStyle?.fontFamily,
            position: "relative",
            ...(hasImage && {
              minHeight: "clamp(360px, 45vh, 480px)",
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
              overflow: "hidden",
              // Shows until the image is there.
              background: "#1c1c1e",
            }),
          } as React.CSSProperties
        }
      >
        {hasImage ? (
          <>
            {image ? (
              <img
                src={image}
                alt=""
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
                  Math.min(naturalWidth, naturalHeight) < MIN_IMAGE_SIZE
                    ? onImageUnusable?.()
                    : setIsImageShown(true)
                }
                onError={() => onImageUnusable?.()}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  pointerEvents: "none",
                  opacity: isImageShown ? 1 : 0,
                  transition: "opacity 200ms ease-out",
                }}
              />
            ) : null}
            {/* Keeps the status bar and header buttons readable. */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                inset: "0 0 auto",
                height: headerInset + 24,
                background: `linear-gradient(${headerScrimColor}99, ${headerScrimColor}00)`,
              }}
            />
            {/* Sits behind the text itself, so however long that gets, it's
                always on the dark part. */}
            <div
              style={{
                position: "relative",
                // Leaves a strip of image above long titles, with room for the
                // reader's "Continue where you left off" bar.
                paddingTop: headerInset + 72,
              }}
            >
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  inset: `${headerInset - 8}px 0 0`,
                  background:
                    "linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.6) 80px, rgba(0, 0, 0, 0.75))",
                }}
              />
              <div style={{ position: "relative" }}>{text}</div>
            </div>
          </>
        ) : (
          text
        )}
      </header>
      {shownDescription ? (
        <div
          style={{
            maxWidth: contentStyle?.maxWidth,
            margin: "0 auto",
            padding: "16px 16px 0",
          }}
        >
          <p
            dir="auto"
            style={{
              margin: 0,
              padding: 16,
              borderRadius: 16,
              background: isDark ? "#1c1c1e" : "#fff",
              color: contentStyle?.color,
              fontFamily: contentStyle?.fontFamily,
              fontSize: contentStyle?.fontSize,
              lineHeight: contentStyle?.lineHeight,
              overflowWrap: "anywhere",
            }}
          >
            {shownDescription}
          </p>
        </div>
      ) : null}
    </>
  );
}
