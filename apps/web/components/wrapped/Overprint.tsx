import { cn } from "@/lib/utils";

// Big type printed twice, pink under blue, slightly out of register. The pink
// pass slides into place each time a card appears (see `kk-register` in
// WrappedStory).
export function Overprint({
  children,
  className,
  as: Tag = "span",
}: {
  children: React.ReactNode;
  className?: string;
  as?: "span" | "p" | "h1" | "h2";
}) {
  return (
    <Tag className={cn("relative block", className)}>
      <span
        aria-hidden
        className="kk-register absolute inset-0 text-[var(--kk-pink)] mix-blend-multiply"
      >
        {children}
      </span>
      <span className="relative block text-[var(--kk-blue)] mix-blend-multiply">
        {children}
      </span>
    </Tag>
  );
}
