import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  FolderTree,
  KeyRound,
  Search,
  Server,
  ShieldCheck,
  Unplug,
  Wrench,
} from "lucide-react";

import { MockupCard } from "./components/showcase/MockupCard";
import TerminalCard from "./components/TerminalCard";
import { CLAUDE_DIRECTORY_LINK, CLOUD_SIGNUP_LINK } from "./constants";
import type { McpCapability, McpClient, McpControl } from "./mcp-data";
import {
  MCP_ALTERNATIVES,
  MCP_CAPABILITIES,
  MCP_CLIENTS,
  MCP_CONTROLS,
  MCP_DOCS_LINK,
  MCP_FAQS,
  MCP_HEADLINE,
  MCP_INTRO,
  MCP_SELF_HOSTED,
} from "./mcp-data";

const capabilityIcons: Record<McpCapability["id"], LucideIcon> = {
  search: Search,
  read: BookOpen,
  save: BookmarkPlus,
  organize: FolderTree,
};

const controlIcons: Record<McpControl["id"], LucideIcon> = {
  signIn: KeyRound,
  scopes: ShieldCheck,
  revoke: Unplug,
  selfHost: Server,
};

const linkClass =
  "font-medium text-neutral-900 underline decoration-yellow-400 decoration-2 underline-offset-[3px] hover:decoration-neutral-900";

function Highlight({ children }: { children: ReactNode }) {
  return (
    <span className="bg-[linear-gradient(transparent_58%,#fde047_58%,#fde047_92%,transparent_92%)] [box-decoration-break:clone]">
      {children}
    </span>
  );
}

function SectionHeader({
  label,
  title,
  description,
}: {
  label: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
      <span className="text-xs font-bold tracking-[0.14em] text-neutral-500">
        {label}
      </span>
      <h2 className="font-display mt-3.5 text-3xl font-bold tracking-tight text-neutral-900 sm:text-[44px] sm:leading-[1.15]">
        {title}
      </h2>
      <p className="mt-4 text-lg leading-[1.6] text-neutral-600">
        {description}
      </p>
    </div>
  );
}

function CtaButtons() {
  return (
    <div className="mt-9 flex w-full flex-col items-center justify-center gap-4 sm:flex-row">
      <a
        href={CLAUDE_DIRECTORY_LINK}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "w-full px-9 shadow-[0_1px_2px_rgba(23,23,23,0.2),0_8px_24px_-8px_rgba(23,23,23,0.4)] sm:w-auto",
          buttonVariants({ variant: "brand", size: "lg" }),
        )}
      >
        Connect in Claude
      </a>
      <a
        href={CLOUD_SIGNUP_LINK}
        className={cn(
          "w-full px-9 sm:w-auto",
          buttonVariants({ variant: "outline", size: "lg" }),
        )}
      >
        Try Karakeep Cloud
      </a>
    </div>
  );
}

function ToolCall({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-2 self-start rounded-lg border border-neutral-200 bg-white px-3 py-1.5 font-mono text-[12.5px] text-neutral-600">
      <Wrench className="size-3.5 shrink-0 text-neutral-400" />
      {name}
    </div>
  );
}

/** An example conversation, with the MCP tools the assistant calls. */
function ConversationMockup() {
  return (
    <MockupCard className="mx-auto flex max-w-[640px] flex-col gap-3 bg-[#f4f5f7] p-4 text-left sm:p-6">
      <p className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-[#171717] px-4 py-3 text-[15px] leading-[1.5] text-white">
        What did I save about garlic pasta? I want to cook it tonight.
      </p>
      <ToolCall name="search-bookmarks" />
      <ToolCall name="get-bookmark-content" />
      <div className="rounded-2xl rounded-bl-md border border-neutral-200 bg-white px-4 py-3 text-[15px] leading-[1.6] text-neutral-700">
        <p>
          You saved{" "}
          <span className="font-semibold text-neutral-900">
            Midnight Pasta with Crispy Garlic
          </span>{" "}
          in August. You&apos;ll need:
        </p>
        <ul className="mt-2 list-disc space-y-0.5 pl-5 marker:text-neutral-400">
          <li>Spaghetti</li>
          <li>Six cloves of garlic, thinly sliced</li>
          <li>Olive oil, chili flakes, and parsley</li>
        </ul>
      </div>
    </MockupCard>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden px-4 pb-24 pt-16 sm:pt-24">
      {/* Radial glow */}
      <div className="pointer-events-none absolute -top-56 left-1/2 h-[520px] w-[980px] -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(250,204,21,0.10),rgba(250,204,21,0.04),transparent)]" />
      <div className="relative mx-auto flex max-w-4xl flex-col items-center text-center">
        <span className="text-xs font-bold tracking-[0.14em] text-neutral-500">
          KARAKEEP MCP SERVER
        </span>
        <h1 className="font-display mt-4 text-4xl font-bold leading-[1.1] tracking-[-0.02em] text-neutral-900 sm:text-[56px]">
          {MCP_HEADLINE.start} <Highlight>{MCP_HEADLINE.highlight}</Highlight>
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-[1.6] text-neutral-600">
          {MCP_INTRO}
        </p>
        <CtaButtons />
        <p className="mt-5 text-sm text-neutral-500">
          Running your own server?{" "}
          <a href={MCP_DOCS_LINK} className={linkClass}>
            Self-host MCP
          </a>
        </p>
      </div>
      <div className="relative mt-14">
        <ConversationMockup />
      </div>
    </section>
  );
}

function Capabilities() {
  return (
    <section className="px-4 pb-24">
      <SectionHeader
        label="WHAT IT CAN DO"
        title="Just ask"
        description="Your assistant picks the right tools. Here are some prompts to try."
      />
      <div className="mx-auto mt-14 grid max-w-[1248px] gap-6 md:grid-cols-2">
        {MCP_CAPABILITIES.map((capability) => {
          const Icon = capabilityIcons[capability.id];
          return (
            <div
              key={capability.id}
              className="flex flex-col rounded-3xl border border-neutral-200 p-6 sm:p-9"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg border border-neutral-200">
                  <Icon className="size-[15px] text-neutral-500" />
                </span>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-neutral-900 sm:text-2xl">
                  {capability.title}
                </h3>
              </div>
              <p className="mt-4 text-base leading-[1.65] text-neutral-500">
                {capability.description}
              </p>
              <ul className="mt-6 flex flex-col gap-2.5">
                {capability.prompts.map((prompt) => (
                  <li
                    key={prompt}
                    className="rounded-xl bg-[#f4f5f7] px-4 py-3 text-[15px] leading-[1.5] text-neutral-800"
                  >
                    &ldquo;{prompt}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ClientCard({ client }: { client: McpClient }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-4 rounded-3xl border border-neutral-200 p-6 sm:p-9">
      <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-neutral-900 sm:text-2xl">
        {client.name}
      </h3>
      <p className="text-[15px] leading-[1.65] text-neutral-600 [overflow-wrap:anywhere]">
        {client.description}
      </p>
      {client.code && (
        <TerminalCard
          lines={client.code.lines}
          prompt={client.code.language === "bash"}
          wrap
          className="w-full"
        />
      )}
      {client.link && (
        <a
          href={client.link.href}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: "outline" })}
        >
          {client.link.label}
        </a>
      )}
      {client.note && (
        <p className="text-sm leading-[1.65] text-neutral-500 [overflow-wrap:anywhere]">
          {client.note}
        </p>
      )}
    </div>
  );
}

function Setup() {
  return (
    <section id="setup" className="scroll-mt-16 px-4 pb-24">
      <SectionHeader
        label="SETUP"
        title="Connect your assistant"
        description="Add the server, sign in to Karakeep, and start asking. These steps use Karakeep Cloud."
      />
      <div className="mx-auto mt-14 grid max-w-[1248px] gap-6 lg:grid-cols-2">
        {MCP_CLIENTS.map((client) => (
          <ClientCard key={client.name} client={client} />
        ))}
        <div className="rounded-3xl bg-[#fefce8] p-6 sm:p-9 lg:col-span-2">
          <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-neutral-900 sm:text-2xl">
            {MCP_SELF_HOSTED.title}
          </h3>
          <p className="mt-4 max-w-4xl text-[15px] leading-[1.65] text-neutral-700 [overflow-wrap:anywhere]">
            {MCP_SELF_HOSTED.text}{" "}
            <a href={MCP_SELF_HOSTED.link.href} className={linkClass}>
              {MCP_SELF_HOSTED.link.label}
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section className="px-4 pb-24">
      <div className="mx-auto max-w-[1248px] rounded-3xl bg-[#171717] p-8 sm:p-12 lg:p-16">
        <span className="text-xs font-bold tracking-[0.14em] text-[#fde047]">
          SECURITY
        </span>
        <h2 className="font-display mt-[18px] text-2xl font-bold tracking-[-0.02em] text-white sm:text-[32px] sm:leading-[1.2]">
          You control the access
        </h2>
        <div className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {MCP_CONTROLS.map((control) => {
            const Icon = controlIcons[control.id];
            return (
              <div key={control.id}>
                <Icon className="size-5 text-[#fde047]" />
                <h3 className="mt-3 text-[15px] font-semibold text-white">
                  {control.title}
                </h3>
                <p className="mt-1.5 text-sm leading-[1.6] text-[#a3a3a3]">
                  {control.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function BeyondMcp() {
  return (
    <section className="px-4 pb-24">
      <SectionHeader
        label="BEYOND MCP"
        title="More ways to connect"
        description="For scripts, agents, and your own apps."
      />
      <div className="mx-auto mt-14 grid max-w-[1248px] gap-6 md:grid-cols-3">
        {MCP_ALTERNATIVES.map((item) => (
          <a
            key={item.title}
            href={item.href}
            target="_blank"
            rel="noreferrer"
            className="group rounded-2xl border border-neutral-200 p-6 transition-colors hover:border-neutral-400"
          >
            <h3 className="flex items-center justify-between gap-2 text-base font-semibold text-neutral-900">
              {item.title}
              <ArrowRight className="size-4 text-neutral-400 transition-colors group-hover:text-neutral-900" />
            </h3>
            <p className="mt-2 text-[14.5px] leading-[1.65] text-neutral-500">
              {item.description}
            </p>
          </a>
        ))}
      </div>
    </section>
  );
}

function Faq() {
  return (
    <section className="mx-auto max-w-4xl px-4 pb-24">
      <h2 className="font-display text-center text-3xl font-bold tracking-[-0.02em] text-neutral-900 sm:text-[36px]">
        Frequently asked questions
      </h2>
      <div className="mt-14 grid gap-x-14 gap-y-10 md:grid-cols-2">
        {MCP_FAQS.map((faq) => (
          <div key={faq.question}>
            <h3 className="text-base font-semibold text-neutral-900">
              {faq.question}
            </h3>
            <p className="mt-2 text-[14.5px] leading-[1.65] text-neutral-500">
              {faq.answer}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function McpClosingCta() {
  return (
    <section className="px-4 pb-24">
      <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
        <h2 className="font-display text-3xl font-bold tracking-tight text-neutral-900 sm:text-[44px] sm:leading-[1.15]">
          Put your bookmarks <Highlight>to work</Highlight>
        </h2>
        <p className="mt-4 text-lg leading-[1.6] text-neutral-600">
          Free to try in the cloud, or{" "}
          <a href={MCP_DOCS_LINK} className={linkClass}>
            self-host it
          </a>
          .
        </p>
        <CtaButtons />
      </div>
    </section>
  );
}

export default function Mcp() {
  return (
    <main className="bg-white">
      <Hero />
      <Capabilities />
      <Setup />
      <Security />
      <BeyondMcp />
      <Faq />
      <McpClosingCta />
    </main>
  );
}
