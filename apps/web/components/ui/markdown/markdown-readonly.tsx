import React from "react";
import CopyBtn from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import Markdown from "react-markdown";
import { toggleTaskAtLine } from "./markdown-task-line";
import { PrismLight as SyntaxHighlighter } from "react-syntax-highlighter";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import c from "react-syntax-highlighter/dist/esm/languages/prism/c";
import cpp from "react-syntax-highlighter/dist/esm/languages/prism/cpp";
import csharp from "react-syntax-highlighter/dist/esm/languages/prism/csharp";
import css from "react-syntax-highlighter/dist/esm/languages/prism/css";
import diff from "react-syntax-highlighter/dist/esm/languages/prism/diff";
import docker from "react-syntax-highlighter/dist/esm/languages/prism/docker";
import go from "react-syntax-highlighter/dist/esm/languages/prism/go";
import java from "react-syntax-highlighter/dist/esm/languages/prism/java";
import javascript from "react-syntax-highlighter/dist/esm/languages/prism/javascript";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import jsx from "react-syntax-highlighter/dist/esm/languages/prism/jsx";
import kotlin from "react-syntax-highlighter/dist/esm/languages/prism/kotlin";
import markdownLang from "react-syntax-highlighter/dist/esm/languages/prism/markdown";
import markup from "react-syntax-highlighter/dist/esm/languages/prism/markup";
import php from "react-syntax-highlighter/dist/esm/languages/prism/php";
import python from "react-syntax-highlighter/dist/esm/languages/prism/python";
import ruby from "react-syntax-highlighter/dist/esm/languages/prism/ruby";
import rust from "react-syntax-highlighter/dist/esm/languages/prism/rust";
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql";
import swift from "react-syntax-highlighter/dist/esm/languages/prism/swift";
import toml from "react-syntax-highlighter/dist/esm/languages/prism/toml";
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx";
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript";
import yaml from "react-syntax-highlighter/dist/esm/languages/prism/yaml";
import dracula from "react-syntax-highlighter/dist/esm/styles/prism/dracula";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

// The full Prism build bundles ~300 languages. Register only the common ones;
// code blocks in other languages render unhighlighted.
SyntaxHighlighter.registerLanguage("bash", bash);
SyntaxHighlighter.registerLanguage("c", c);
SyntaxHighlighter.registerLanguage("cpp", cpp);
SyntaxHighlighter.registerLanguage("csharp", csharp);
SyntaxHighlighter.registerLanguage("css", css);
SyntaxHighlighter.registerLanguage("diff", diff);
SyntaxHighlighter.registerLanguage("docker", docker);
SyntaxHighlighter.registerLanguage("go", go);
SyntaxHighlighter.registerLanguage("java", java);
SyntaxHighlighter.registerLanguage("javascript", javascript);
SyntaxHighlighter.registerLanguage("json", json);
SyntaxHighlighter.registerLanguage("jsx", jsx);
SyntaxHighlighter.registerLanguage("kotlin", kotlin);
SyntaxHighlighter.registerLanguage("markdown", markdownLang);
SyntaxHighlighter.registerLanguage("markup", markup);
SyntaxHighlighter.registerLanguage("php", php);
SyntaxHighlighter.registerLanguage("python", python);
SyntaxHighlighter.registerLanguage("ruby", ruby);
SyntaxHighlighter.registerLanguage("rust", rust);
SyntaxHighlighter.registerLanguage("sql", sql);
SyntaxHighlighter.registerLanguage("swift", swift);
SyntaxHighlighter.registerLanguage("toml", toml);
SyntaxHighlighter.registerLanguage("tsx", tsx);
SyntaxHighlighter.registerLanguage("typescript", typescript);
SyntaxHighlighter.registerLanguage("yaml", yaml);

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

type TaskToggle = (line: number) => void;
const TaskToggleContext = React.createContext<TaskToggle>(() => undefined);
const TaskLineContext = React.createContext<number | null>(null);

type MarkdownListItemProps = React.ComponentPropsWithoutRef<"li"> & {
  node?: { position?: { start?: { line?: number } } };
};

function MarkdownListItem({ children, node, ...props }: MarkdownListItemProps) {
  const line = node?.position?.start?.line;
  return (
    <li {...props}>
      {line === undefined ? (
        children
      ) : (
        <TaskLineContext.Provider value={line}>
          {children}
        </TaskLineContext.Provider>
      )}
    </li>
  );
}

function TaskCheckbox({ checked }: { checked?: boolean }) {
  const line = React.useContext(TaskLineContext);
  const toggleTask = React.useContext(TaskToggleContext);
  return (
    <input
      checked={checked}
      onChange={(e) => {
        e.preventDefault();
        if (line !== null) toggleTask(line);
      }}
      type="checkbox"
      className="todo-checkbox"
    />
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
  // The clicked checkbox carries the source line of its list item, so only
  // that task marker changes even when code blocks or ordered tasks are nearby.
  const handleToggleLine = (line: number) => {
    const newMarkdown = toggleTaskAtLine(markdown, line);
    if (newMarkdown !== markdown && onSave) {
      onSave(newMarkdown);
    }
  };

  return (
    <TaskToggleContext.Provider value={handleToggleLine}>
      <Markdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        skipHtml={skipHtml}
        className={cn(
          // A task's checkbox is its marker
          "prose dark:prose-invert [&_li.task-list-item]:list-none",
          className,
        )}
        components={{
          li: MarkdownListItem,
          input: (props) =>
            props.type === "checkbox" ? (
              <TaskCheckbox checked={props.checked} />
            ) : (
              <input {...props} readOnly />
            ),
          pre({ ...props }) {
            return <PreWithCopyBtn {...props} />;
          },
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className ?? "");
            return match ? (
              <SyntaxHighlighter
                PreTag="div"
                language={match[1]}
                {...props}
                style={dracula}
              >
                {String(children).replace(/\n$/, "")}
              </SyntaxHighlighter>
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
    </TaskToggleContext.Provider>
  );
}
