import Markdown from "react-native-markdown-display";
import { TailwindResolver } from "@/components/TailwindResolver";
import { useColorScheme } from "@/lib/useColorScheme";

export default function BookmarkTextMarkdown({
  text,
  size = "body",
  muted = false,
}: {
  text: string;
  size?: "body" | "subhead";
  muted?: boolean;
}) {
  const { colors } = useColorScheme();
  const fontSize = size === "body" ? 17 : 15;
  const lineHeight = size === "body" ? 24 : 20;

  return (
    <TailwindResolver
      className={muted ? "text-muted-foreground" : "text-foreground"}
      comp={(styles) => {
        const color = styles?.color?.toString();
        // The library's defaults for these are fixed light mode colors.
        const box = {
          backgroundColor: colors.grey6,
          borderColor: colors.grey4,
        };
        const code = { ...box, color };
        return (
          <Markdown
            style={{
              text: { color },
              body: { fontSize, lineHeight },
              paragraph: { marginTop: 0, marginBottom: lineHeight / 2 },
              // Headings larger than the text would be cut off at its line height.
              heading1: { lineHeight: 40 },
              heading2: { lineHeight: 30 },
              heading3: { lineHeight: 24 },
              code_inline: code,
              code_block: code,
              fence: code,
              blockquote: box,
              hr: { backgroundColor: color },
              table: { borderColor: color },
              tr: { borderColor: color },
              // List bullets and numbers are rendered with these pseudo-class
              // styles and don't inherit from `text`, so they'd otherwise fall
              // back to the default black and be invisible in dark mode.
              bullet_list_icon: { color },
              ordered_list_icon: { color },
            }}
          >
            {text}
          </Markdown>
        );
      }}
    />
  );
}
