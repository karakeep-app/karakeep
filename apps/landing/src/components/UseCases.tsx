import {
  Archive,
  BookOpen,
  BrainCircuit,
  FileText,
  Highlighter,
  Link2,
  ScanText,
  Smartphone,
  Tag,
  Text,
  Workflow,
  Zap,
} from "lucide-react";

import FeatureShowcase, { FeatureShowcaseHalf } from "./FeatureShowcase";
import CollabListCardMockup from "./showcase/CollabListCardMockup";
import RssFeedsCardMockup from "./showcase/RssFeedsCardMockup";
import RuleCardMockup from "./showcase/RuleCardMockup";
import {
  BrowserScreenshotCard,
  PaperScreenshotCard,
} from "./showcase/ScreenshotCard";
import SearchCardMockup from "./showcase/SearchCardMockup";
import TagsCardMockup from "./showcase/TagsCardMockup";

import libraryVignette from "/screenshots/library-vignette.webp?url";
import readerVignette from "/screenshots/reader-vignette.webp?url";

function SearchModesIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 4h-5" />
      <path d="M10 4H3" />
      <path d="M21 12h-9" />
      <path d="M6 12H3" />
      <path d="M21 20h-3" />
      <path d="M12 20H3" />
      <circle cx="13" cy="4" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="15" cy="20" r="2" />
    </svg>
  );
}

export default function UseCases() {
  return (
    <section className="bg-white px-4 pb-24 pt-8">
      <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
        <span className="text-xs font-bold tracking-[0.14em] text-neutral-500">
          FEATURES
        </span>
        <h2 className="font-display mt-3.5 text-3xl font-bold tracking-tight text-neutral-900 sm:text-[44px] sm:leading-[1.15]">
          Save, organize, and rediscover
        </h2>
        <p className="mt-4 text-lg leading-[1.6] text-neutral-600">
          From quick captures to automated workflows, here&apos;s how Karakeep
          fits the way you collect.
        </p>
      </div>

      <div className="mx-auto mt-16 flex max-w-[1248px] flex-col gap-10">
        <FeatureShowcase
          label="BOOKMARKING"
          tint="lavender"
          headline="One place for all your bookmarks"
          description="Save links, notes, images, and PDFs from any device. Karakeep automatically fetches titles, descriptions, and previews so you never lose context."
          bullets={[
            { icon: Link2, text: "Save any link with one click" },
            { icon: FileText, text: "Import from Pocket, browsers, and more" },
            {
              icon: Archive,
              text: "Full-page archives protect against link rot",
            },
          ]}
        >
          <BrowserScreenshotCard
            src={libraryVignette}
            alt="Saved bookmarks in Karakeep"
            width={1400}
            height={988}
          />
        </FeatureShowcase>

        <FeatureShowcase
          label="SEARCH"
          tint="peach"
          headline="Find it the way you remember it"
          description="Search the full text of everything you save, or switch to semantic search and find bookmarks by what they mean, not just the words they contain."
          bullets={[
            {
              icon: Zap,
              text: "Millisecond full-text search across titles, notes, and saved article text",
            },
            {
              icon: SearchModesIcon,
              text: "Keyword, hybrid, and semantic modes in the search bar",
            },
            {
              icon: ScanText,
              text: "OCR makes text inside images and screenshots searchable",
            },
          ]}
          reverse
        >
          <SearchCardMockup />
        </FeatureShowcase>

        <FeatureShowcase
          label="ORGANIZATION"
          tint="lavender"
          headline="Let AI organize your bookmarks"
          description="Karakeep tags and summarizes new saves automatically, so you don't have to file everything away by hand."
          bullets={[
            {
              icon: BrainCircuit,
              text: "Automatic AI tagging based on page content",
            },
            { icon: Text, text: "AI-generated summaries" },
            { icon: Zap, text: "Nested lists and smart search lists" },
          ]}
        >
          <TagsCardMockup />
        </FeatureShowcase>

        <FeatureShowcase
          label="READING"
          tint="mint"
          headline="Read, highlight, and revisit"
          description="Open saved articles in a clean reader view. Highlight key passages and keep them together for quick reference."
          bullets={[
            {
              icon: BookOpen,
              text: "Clean, distraction-free article view",
            },
            { icon: Highlighter, text: "Highlight passages as you read" },
            { icon: Smartphone, text: "Read offline in the mobile apps" },
          ]}
          reverse
        >
          <PaperScreenshotCard
            src={readerVignette}
            alt="Highlighted passage in reader view"
            width={1500}
            height={1270}
          />
        </FeatureShowcase>

        <FeatureShowcase
          label="AUTOMATION"
          tint="sky"
          headline="Automate your workflow"
          description="Create rules that tag, file into lists, favourite, or archive bookmarks automatically whenever they're saved or updated."
          bullets={[
            {
              icon: Workflow,
              text: "Match by URL, title, source, tags, or RSS feed",
            },
            {
              icon: Zap,
              text: "Trigger on new saves, tag or list changes, and archives",
            },
            {
              icon: Tag,
              text: "Auto-tag, add to lists, or save full-page archives",
            },
          ]}
        >
          <RuleCardMockup />
        </FeatureShowcase>

        <div className="grid gap-10 lg:grid-cols-2">
          <FeatureShowcaseHalf
            label="RSS FEEDS"
            tint="peach"
            headline="Your feeds, on autopilot"
            description="Subscribe to blogs and news sites, and Karakeep saves new posts automatically. They're indexed, searchable, and tagged like everything else. Any list can be published back out as an RSS feed, too."
          >
            <RssFeedsCardMockup />
          </FeatureShowcaseHalf>
          <FeatureShowcaseHalf
            label="COLLABORATION"
            tint="mint"
            headline="Curate lists together"
            description="Invite friends or teammates to a shared list as editors or viewers. Plan a trip, run a book club, or build a team reading list. Everyone sees the same collection."
          >
            <CollabListCardMockup />
          </FeatureShowcaseHalf>
        </div>
      </div>
    </section>
  );
}
