import type { MarkdownStyle } from "@expensify/react-native-live-markdown";
import type { EditResult, LineFormat, Selection } from "@/lib/markdownEditing";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useMemo, useRef } from "react";
import { Keyboard, Platform, Pressable, ScrollView, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import {
  continueList,
  insertLink,
  toggleCode,
  toggleLineFormat,
  toggleStyle,
} from "@/lib/markdownEditing";
import { parseMarkdown } from "@/lib/markdownParser";
import { useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
// Imported directly so the package index doesn't pull in the ExpensiMark
// parser and its expensify-common dependency, which we don't use.
import MarkdownTextInput from "@expensify/react-native-live-markdown/src/MarkdownTextInput";
import {
  Bold,
  Code,
  Heading,
  Italic,
  KeyboardOff,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Strikethrough,
  TextQuote,
} from "lucide-react-native";

const MONOSPACE_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

const lineAction =
  (format: LineFormat) => (text: string, selection: Selection) =>
    toggleLineFormat(text, selection, format);
const styleAction =
  (style: "bold" | "italic" | "strikethrough") =>
  (text: string, selection: Selection) =>
    toggleStyle(text, selection, style);

const TOOLBAR_ACTIONS = [
  {
    labelKey: "bookmarks.format_heading",
    Icon: Heading,
    apply: lineAction("heading"),
  },
  { labelKey: "bookmarks.format_bold", Icon: Bold, apply: styleAction("bold") },
  {
    labelKey: "bookmarks.format_italic",
    Icon: Italic,
    apply: styleAction("italic"),
  },
  {
    labelKey: "bookmarks.format_strikethrough",
    Icon: Strikethrough,
    apply: styleAction("strikethrough"),
  },
  {
    labelKey: "bookmarks.format_bulleted_list",
    Icon: List,
    apply: lineAction("bullet"),
  },
  {
    labelKey: "bookmarks.format_numbered_list",
    Icon: ListOrdered,
    apply: lineAction("numbered"),
  },
  {
    labelKey: "bookmarks.format_checklist",
    Icon: ListTodo,
    apply: lineAction("task"),
  },
  {
    labelKey: "bookmarks.format_quote",
    Icon: TextQuote,
    apply: lineAction("quote"),
  },
  { labelKey: "bookmarks.format_code", Icon: Code, apply: toggleCode },
  { labelKey: "bookmarks.format_link", Icon: Link, apply: insertLink },
] as const satisfies {
  labelKey: string;
  Icon: LucideIcon;
  apply: (text: string, selection: Selection) => EditResult;
}[];

interface MarkdownEditorProps {
  value: string;
  onChangeText: (text: string) => void;
  editable?: boolean;
  placeholder?: string;
  contentPadding: number;
}

export default function MarkdownEditor({
  value,
  onChangeText,
  editable = true,
  placeholder,
  contentPadding,
}: MarkdownEditorProps) {
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const inputRef = useRef<React.ElementRef<typeof MarkdownTextInput>>(null);
  const selectionRef = useRef<Selection>({
    start: value.length,
    end: value.length,
  });
  const pendingSelectionRef = useRef<Selection | null>(null);

  // Restore the cursor after a programmatic edit, once the new text has been
  // rendered.
  useEffect(() => {
    const selection = pendingSelectionRef.current;
    if (selection) {
      pendingSelectionRef.current = null;
      selectionRef.current = selection;
      inputRef.current?.setSelection(selection.start, selection.end);
    }
  }, [value]);

  const applyEdit = ({ text, selection }: EditResult) => {
    if (text === value) {
      selectionRef.current = selection;
      inputRef.current?.setSelection(selection.start, selection.end);
      return;
    }
    pendingSelectionRef.current = selection;
    onChangeText(text);
  };

  const handleChangeText = (text: string) => {
    const continued = continueList(value, text, selectionRef.current);
    if (continued) {
      applyEdit(continued);
    } else {
      onChangeText(text);
    }
  };

  const markdownStyle = useMemo<MarkdownStyle>(
    () => ({
      syntax: { color: colors.grey },
      link: { color: colors.primary },
      h1: { fontSize: 24 },
      blockquote: {
        borderColor: colors.grey3,
        borderWidth: 3,
        marginLeft: 2,
        paddingLeft: 10,
      },
      code: {
        fontFamily: MONOSPACE_FONT,
        fontSize: 15,
        color: colors.foreground,
        backgroundColor: colors.grey5,
        borderColor: colors.grey5,
        borderWidth: 0,
        borderRadius: 4,
        padding: 0,
      },
      pre: {
        fontFamily: MONOSPACE_FONT,
        fontSize: 15,
        color: colors.foreground,
        backgroundColor: colors.grey5,
        borderColor: colors.grey5,
        borderWidth: 0,
        borderRadius: 4,
        padding: 2,
      },
    }),
    [colors],
  );

  return (
    <View className="flex-1">
      <MarkdownTextInput
        ref={inputRef}
        value={value}
        onChangeText={handleChangeText}
        onSelectionChange={(e) => {
          selectionRef.current = e.nativeEvent.selection;
        }}
        parser={parseMarkdown}
        markdownStyle={markdownStyle}
        multiline
        autoFocus
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={colors.grey}
        selectionColor={Platform.OS === "ios" ? colors.primary : undefined}
        textAlignVertical="top"
        style={{
          flex: 1,
          fontSize: 17,
          color: colors.foreground,
          padding: contentPadding,
          paddingTop: contentPadding,
        }}
      />
      <View
        className="flex-row items-center border-t border-border bg-card"
        style={{ paddingBottom: isKeyboardVisible ? 0 : insets.bottom }}
      >
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="px-2"
        >
          {TOOLBAR_ACTIONS.map(({ labelKey, Icon, apply }) => (
            <ToolbarButton
              key={labelKey}
              label={t(labelKey)}
              disabled={!editable}
              onPress={() => applyEdit(apply(value, selectionRef.current))}
            >
              <Icon size={20} color={colors.foreground} />
            </ToolbarButton>
          ))}
        </ScrollView>
        {isKeyboardVisible && (
          <ToolbarButton
            label={t("bookmarks.hide_keyboard")}
            className="border-l border-border"
            onPress={() => Keyboard.dismiss()}
          >
            <KeyboardOff size={20} color={colors.grey} />
          </ToolbarButton>
        )}
      </View>
    </View>
  );
}

function ToolbarButton({
  label,
  onPress,
  disabled,
  className,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        Haptics.selectionAsync().catch(() => {
          // Ignore — haptics unavailable (e.g. simulator)
        });
        onPress();
      }}
      className={`h-11 w-11 items-center justify-center active:opacity-50 ${className ?? ""}`}
    >
      {children}
    </Pressable>
  );
}
