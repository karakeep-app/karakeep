import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  FileText,
  KeyRound,
  Sparkles,
  Terminal,
} from "lucide-react";

import TerminalCard from "./TerminalCard";

interface MiniFeature {
  icon: LucideIcon;
  title: string;
  description: string;
}

const miniFeatures: MiniFeature[] = [
  {
    icon: Sparkles,
    title: "Agentic skills",
    description:
      "Teach AI assistants to search, save, and organize through natural conversation.",
  },
  {
    icon: Terminal,
    title: "MCP server & CLI",
    description:
      "A first-party MCP server and a full CLI for scripts and agents.",
  },
  {
    icon: KeyRound,
    title: "Scoped API keys",
    description: "Set read-only, read & write, or no access per resource.",
  },
  {
    icon: FileText,
    title: "Clean Markdown output",
    description: "The API returns readable article text as clean Markdown.",
  },
];

export default function LlmReady() {
  return (
    <section className="bg-white px-4 pb-24">
      <div className="mx-auto flex max-w-[1248px] flex-col gap-10 rounded-3xl bg-[#171717] p-8 sm:p-12 lg:flex-row lg:items-center lg:gap-[72px] lg:p-16">
        <div className="flex flex-[1.2] flex-col gap-[18px]">
          <span className="text-xs font-bold tracking-[0.14em] text-[#fde047]">
            LLM-READY
          </span>
          <h3 className="font-display text-2xl font-bold tracking-[-0.02em] text-white sm:text-[32px] sm:leading-[1.2]">
            Works with your AI assistant
          </h3>
          <p className="text-base leading-[1.65] text-[#a3a3a3]">
            Connect Claude, ChatGPT, or your own agents to search your library,
            read saved pages, and save new links on your behalf, with
            permissions you control.
          </p>
          <div className="mt-3 grid gap-6 sm:grid-cols-2">
            {miniFeatures.map((feature) => (
              <div key={feature.title} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <feature.icon className="size-4 text-[#fde047]" />
                  <span className="text-[15px] font-semibold text-white">
                    {feature.title}
                  </span>
                </div>
                <span className="text-[13.5px] leading-[1.55] text-[#a3a3a3]">
                  {feature.description}
                </span>
              </div>
            ))}
          </div>
          <a
            href="/mcp/"
            className="mt-3 inline-flex items-center gap-1.5 self-start text-[15px] font-semibold text-[#fde047] underline-offset-4 hover:underline"
          >
            Set up the MCP server
            <ArrowRight className="size-4" />
          </a>
        </div>
        <div className="w-full flex-1">
          <TerminalCard
            lines={[
              "npx skills add karakeep-app/karakeep",
              "karakeep bookmarks list --json",
            ]}
          />
        </div>
      </div>
    </section>
  );
}
