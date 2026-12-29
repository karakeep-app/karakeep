import React from "react";
import CopyBtn from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

type HighlighterComponent = React.ComponentType<{
  language: string;
  code: string;
}>;

let cachedHighlighter: HighlighterComponent | null = null;
let highlighterPromise: Promise<HighlighterComponent | null> | null = null;

function loadHighlighter(): Promise<HighlighterComponent | null> {
  highlighterPromise ??= import("./syntax-highlighter")
    .then((mod) => {
      cachedHighlighter = mod.default;
      return mod.default;
    })
    .catch(() => {
      highlighterPromise = null;
      return null;
    });
  return highlighterPromise;
}

// Render plain <code> during SSR and while the Prism chunk loads so server-
// rendered pages (e.g. public lists) and the copy button always have the code
// text without loading Prism grammars on the server.
function DeferredCodeBlock({
  language,
  className,
  code,
}: {
  language: string;
  className?: string;
  code: string;
}) {
  const [Highlighter, setHighlighter] =
    React.useState<HighlighterComponent | null>(() => cachedHighlighter);

  React.useEffect(() => {
    if (Highlighter) {
      return;
    }
    let cancelled = false;
    void loadHighlighter().then((Comp) => {
      if (!cancelled && Comp) {
        setHighlighter(() => Comp);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [Highlighter]);

  if (!Highlighter) {
    return <code className={className}>{code}</code>;
  }
  return <Highlighter language={language} code={code} />;
}

function PreWithCopyBtn({ className, ...props }: React.ComponentProps<"pre">) {
  const ref = React.useRef<HTMLPreElement>(null);
  return (
    <span className="group relative">
      <CopyBtn
        className="absolute right-1 top-1 m-1 hidden text-white group-hover:block"
        getStringToCopy={() => {
          return ref.current?.textContent ?? "";
        }}
      />
      <pre ref={ref} className={cn(className, "")} {...props} />
    </span>
  );
}

export function MarkdownReadonly({
  children: markdown,
  className,
  onSave,
  skipHtml,
}: {
  children: string;
  className?: string;
  onSave?: (markdown: string) => void;
  // Drops raw HTML instead of showing it as text.
  skipHtml?: boolean;
}) {
  /**
   * This method is triggered when a checkbox is toggled from the masonry view
   * It finds the index of the clicked checkbox inside of the note
   * It then finds the corresponding markdown and changes it accordingly
   */
  const handleTodoClick = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.preventDefault();
    const parent = e.target.closest(".prose");
    if (!parent) return;
    const allCheckboxes = parent.querySelectorAll(".todo-checkbox");
    let checkboxIndex = 0;
    allCheckboxes.forEach((cb, i) => {
      if (cb === e.target) checkboxIndex = i;
    });
    let i = 0;
    const todoPattern = /^(\s*[-*+]\s*\[)( |x|X)(\])/gm;
    const newMarkdown = markdown.replace(
      todoPattern,
      (match, prefix: string, state: string, suffix: string) => {
        const currentIndex = i++;
        if (currentIndex !== checkboxIndex) {
          return match;
        }
        const isDone = state.toLowerCase() === "x";
        const nextState = isDone ? " " : "x";
        return `${prefix}${nextState}${suffix}`;
      },
    );
    if (onSave) {
      onSave(newMarkdown);
    }
  };

  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkBreaks]}
      skipHtml={skipHtml}
      className={cn(
        // A task's checkbox is its marker
        "prose dark:prose-invert [&_li.task-list-item]:list-none",
        className,
      )}
      components={{
        input: (props) =>
          props.type === "checkbox" ? (
            <input
              checked={props.checked}
              onChange={handleTodoClick}
              type="checkbox"
              className="todo-checkbox"
            />
          ) : (
            <input {...props} readOnly />
          ),
        pre({ ...props }) {
          return <PreWithCopyBtn {...props} />;
        },
        code({ className, children, ...props }) {
          const match = /language-(\w+)/.exec(className ?? "");
          return match ? (
            <DeferredCodeBlock
              language={match[1]}
              className={className}
              code={String(children).replace(/\n$/, "")}
            />
          ) : (
            <code className={className} {...props}>
              {children}
            </code>
          );
        },
      }}
    >
      {markdown}
    </Markdown>
  );
}
