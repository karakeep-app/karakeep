import { cn } from "@/lib/utils";

export default function TerminalCard({
  lines,
  prompt = true,
  wrap = false,
  className,
}: {
  lines: string[];
  /** Set to false for file contents, which aren't commands. */
  prompt?: boolean;
  /** Wrap long lines instead of scrolling. */
  wrap?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-[#2a2a2a] bg-[#0f0f0f]",
        className,
      )}
    >
      <div className="flex items-center gap-[7px] border-b border-[#2a2a2a] px-4 py-3">
        <div className="size-2.5 rounded-full bg-[#404040]" />
        <div className="size-2.5 rounded-full bg-[#404040]" />
        <div className="size-2.5 rounded-full bg-[#404040]" />
      </div>
      <div className="overflow-x-auto p-5 text-left font-mono text-[13.5px] leading-[2.1]">
        {lines.map((line, index) => (
          <div
            key={index}
            className={
              wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
            }
          >
            {prompt && <span className="select-none text-[#fde047]">$ </span>}
            <span className="text-neutral-200">{line}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
