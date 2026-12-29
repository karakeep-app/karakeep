import type { CSSProperties, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import LogoIcon from "@/public/icons/logo-icon.svg";
import {
  Check,
  FileText,
  ImageIcon,
  Link as LinkIcon,
  NotepadText,
  Plus,
  Sparkles,
} from "lucide-react";

import { CoffeeArt, MountainArt, RamenArt, ToriiArt } from "./artwork";

// Illustrations are laid out on a fixed canvas, which is then scaled to fit.
const STAGE_WIDTH = 340;
const STAGE_HEIGHT = 350;
const MAX_SCALE = 1.2;

interface IllustrationProps {
  /** Whether the slide has been on screen, which starts its animation. */
  shown: boolean;
}

function Stage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    if (!ref.current) {
      return;
    }
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setScale(
        Math.min(
          contentRect.width / STAGE_WIDTH,
          contentRect.height / STAGE_HEIGHT,
          MAX_SCALE,
        ),
      ),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden
      // Positions are physical, so the layout is the same in every language.
      dir="ltr"
      className="relative flex-1 select-none"
    >
      <div
        className="absolute left-1/2 top-1/2"
        style={{
          width: STAGE_WIDTH,
          height: STAGE_HEIGHT,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** Springs its children from an offset into place once the slide is shown. */
function Pop({
  shown,
  delay = 0,
  x = 0,
  y = 0,
  rotate = 0,
  style,
  children,
}: IllustrationProps & {
  delay?: number;
  /** Where it starts, relative to where it ends up. */
  x?: number;
  y?: number;
  /** Its final tilt, in degrees. */
  rotate?: number;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "absolute",
        shown
          ? "animate-in fade-in-0 zoom-in-75 fill-mode-backwards motion-reduce:animate-none"
          : "opacity-0",
      )}
      style={
        {
          ...style,
          transform: `rotate(${rotate}deg)`,
          animationDuration: "600ms",
          animationDelay: `${delay}ms`,
          // Overshoots a little, like a spring.
          animationTimingFunction: "cubic-bezier(0.34, 1.4, 0.64, 1)",
          "--tw-enter-translate-x": `${x}px`,
          "--tw-enter-translate-y": `${y}px`,
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}

function Label({ children }: { children: string }) {
  return (
    <span className="min-w-0 truncate text-[13px] font-semibold leading-[18px]">
      {children}
    </span>
  );
}

function Line({ width }: { width: string }) {
  return (
    <div
      className="h-2 rounded-full bg-muted-foreground/20"
      style={{ width }}
    />
  );
}

function Card({
  width,
  height,
  children,
}: {
  width: number;
  height?: number;
  children: ReactNode;
}) {
  return (
    <div
      className="rounded-2xl border border-transparent bg-card p-2 text-card-foreground shadow-[0_6px_20px_rgba(0,0,0,0.12)] dark:border-foreground/10"
      style={{ width, height }}
    >
      {children}
    </div>
  );
}

function Thumbnail({
  height,
  children,
}: {
  height: number;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl" style={{ height }}>
      {children}
    </div>
  );
}

/** The bookmark that every slide follows. */
function RamenBookmark({ width }: { width: number }) {
  const { t } = useTranslation();
  return (
    <Card width={width}>
      <Thumbnail height={width * 0.58}>
        <RamenArt />
      </Thumbnail>
      <div className="flex flex-col gap-2 px-1.5 pb-1.5 pt-2.5">
        <Label>{t("onboarding.sample_bookmark")}</Label>
        <Line width="60%" />
      </div>
    </Card>
  );
}

function Badge({ children, size }: { children: ReactNode; size: number }) {
  return (
    <div
      className="flex items-center justify-center rounded-full bg-blue-600 text-white shadow-[0_3px_10px_rgba(0,0,0,0.12)]"
      style={{ width: size, height: size }}
    >
      {children}
    </div>
  );
}

export function SaveIllustration({ shown }: IllustrationProps) {
  return (
    <Stage>
      <Pop
        shown={shown}
        delay={150}
        x={70}
        y={60}
        rotate={-9}
        style={{ left: 8, top: 14 }}
      >
        <Card width={146}>
          <Thumbnail height={106}>
            <MountainArt />
          </Thumbnail>
        </Card>
      </Pop>
      <Pop
        shown={shown}
        delay={230}
        x={-70}
        y={60}
        rotate={8}
        style={{ left: 194, top: 8 }}
      >
        <div className="flex h-[126px] w-[134px] flex-col gap-2.5 rounded-2xl bg-[#FFE27A] p-4 text-[#7A5B00] shadow-[0_6px_20px_rgba(0,0,0,0.12)]">
          <NotepadText size={20} />
          {["100%", "85%", "55%"].map((width) => (
            <div
              key={width}
              className="h-2 rounded-full bg-current opacity-30"
              style={{ width }}
            />
          ))}
        </div>
      </Pop>
      <Pop
        shown={shown}
        delay={310}
        x={-60}
        y={-50}
        rotate={10}
        style={{ left: 226, top: 190 }}
      >
        <Card width={104} height={132}>
          <div className="flex flex-col gap-2.5 p-1.5">
            <FileText size={22} className="self-end text-destructive" />
            <Line width="100%" />
            <Line width="100%" />
            <Line width="80%" />
            <Line width="50%" />
          </div>
        </Card>
      </Pop>
      <Pop shown={shown} y={30} rotate={-2} style={{ left: 58, top: 104 }}>
        <RamenBookmark width={196} />
      </Pop>
      <Pop shown={shown} delay={420} style={{ left: 36, top: 268 }}>
        <Badge size={44}>
          <LinkIcon size={21} />
        </Badge>
      </Pop>
    </Stage>
  );
}

function TagChip({ name, color }: { name: string; color: string }) {
  return (
    <div className="whitespace-nowrap rounded-full bg-card px-4 py-2 font-semibold text-card-foreground shadow-[0_3px_10px_rgba(0,0,0,0.12)]">
      <span style={{ color }}>#</span>
      {name}
    </div>
  );
}

export function TagsIllustration({ shown }: IllustrationProps) {
  const { t } = useTranslation();

  return (
    <Stage>
      <div className="absolute" style={{ left: 62, top: 52 }}>
        <RamenBookmark width={216} />
      </div>
      <Pop shown={shown} delay={100} style={{ left: 254, top: 28 }}>
        <Badge size={52}>
          <Sparkles size={25} />
        </Badge>
      </Pop>
      <Pop
        shown={shown}
        delay={260}
        x={60}
        y={40}
        rotate={-6}
        style={{ left: 14, top: 84 }}
      >
        <TagChip name={t("onboarding.sample_tag_ramen")} color="#E0533D" />
      </Pop>
      <Pop
        shown={shown}
        delay={380}
        x={-60}
        y={20}
        rotate={5}
        style={{ right: 6, top: 146 }}
      >
        <TagChip name={t("onboarding.sample_tag_japan")} color="#2C8C6C" />
      </Pop>
      <Pop
        shown={shown}
        delay={500}
        x={50}
        y={-40}
        rotate={4}
        style={{ left: 30, top: 252 }}
      >
        <TagChip name={t("onboarding.sample_tag_travel")} color="#3B7DDD" />
      </Pop>
      <Pop
        shown={shown}
        delay={620}
        x={-40}
        y={-40}
        rotate={-4}
        style={{ right: 30, top: 264 }}
      >
        <TagChip name={t("onboarding.sample_tag_food")} color="#C98500" />
      </Pop>
    </Stage>
  );
}

function ListTile({
  emoji,
  name,
  children,
}: {
  emoji: string;
  name: string;
  children: ReactNode;
}) {
  return (
    <Card width={148}>
      <div className="flex items-center gap-1.5 px-1 pb-2 pt-1">
        <span className="leading-6">{emoji}</span>
        <Label>{name}</Label>
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </Card>
  );
}

function ListTileRow({
  children,
  highlighted,
}: {
  children: ReactNode;
  highlighted?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl p-1.5",
        highlighted && "bg-blue-500/10 dark:bg-blue-500/20",
      )}
    >
      <div className="h-8 w-11 shrink-0 overflow-hidden rounded-lg">
        {children}
      </div>
      <div className="flex flex-1 flex-col gap-1.5">
        <Line width="100%" />
        <Line width="60%" />
      </div>
    </div>
  );
}

export function ListsIllustration({ shown }: IllustrationProps) {
  const { t } = useTranslation();

  return (
    <Stage>
      <svg
        width={STAGE_WIDTH}
        height={STAGE_HEIGHT}
        className="absolute text-foreground"
      >
        <path
          d="M170 140C170 200 84 156 84 212M170 140C170 200 256 156 256 212"
          stroke="currentColor"
          strokeOpacity={0.35}
          strokeWidth={2.5}
          strokeDasharray="1 8"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      <div className="absolute" style={{ left: 86, top: 0 }}>
        <RamenBookmark width={168} />
      </div>
      <Pop
        shown={shown}
        delay={150}
        x={50}
        y={-60}
        rotate={-2}
        style={{ left: 10, top: 206 }}
      >
        <ListTile emoji="🗾" name={t("onboarding.sample_list_trip")}>
          <ListTileRow highlighted>
            <RamenArt />
          </ListTileRow>
          <ListTileRow>
            <ToriiArt />
          </ListTileRow>
        </ListTile>
      </Pop>
      <Pop
        shown={shown}
        delay={300}
        x={-50}
        y={-60}
        rotate={2}
        style={{ left: 182, top: 206 }}
      >
        <ListTile emoji="🍜" name={t("onboarding.sample_list_food")}>
          <ListTileRow highlighted>
            <RamenArt />
          </ListTileRow>
          <ListTileRow>
            <CoffeeArt />
          </ListTileRow>
        </ListTile>
      </Pop>
    </Stage>
  );
}

export function SmartListsIllustration({ shown }: IllustrationProps) {
  const { t } = useTranslation();

  return (
    <Stage>
      <Pop shown={shown} x={-30} rotate={-3} style={{ left: 4, top: 40 }}>
        <Card width={160}>
          <div className="flex flex-col gap-2 px-1 pb-2 pt-1">
            <Label>{t("lists.manual_list")}</Label>
            <Line width="70%" />
          </div>
          <div className="flex flex-col gap-1.5">
            {[ToriiArt, CoffeeArt, MountainArt].map((Art, i) => (
              <div key={i} className="relative">
                <ListTileRow>
                  <Art />
                </ListTileRow>
                <Pop
                  shown={shown}
                  delay={350 + i * 130}
                  style={{ left: 34, top: 22 }}
                >
                  <Badge size={20}>
                    <Check size={12} strokeWidth={3.5} />
                  </Badge>
                </Pop>
              </div>
            ))}
          </div>
        </Card>
      </Pop>
      <Pop
        shown={shown}
        delay={120}
        x={30}
        rotate={3}
        style={{ left: 176, top: 78 }}
      >
        <Card width={160}>
          <div className="flex flex-col gap-2 px-1 pb-2 pt-1">
            <Label>{t("lists.smart_list")}</Label>
            <div className="flex items-center gap-1.5 self-start rounded-full bg-blue-500/10 px-2.5 py-1 text-xs font-semibold text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
              <Sparkles size={13} />
              {`#${t("onboarding.sample_tag_ramen")}`}
            </div>
          </div>
          <div className="relative h-[150px]">
            {[0, 1, 2].map((i) => (
              <Pop
                key={i}
                shown={shown}
                delay={500 + i * 180}
                x={70}
                y={-30}
                style={{ left: 0, right: 0, top: i * 50 }}
              >
                <ListTileRow highlighted={i === 0}>
                  <RamenArt variant={i} />
                </ListTileRow>
              </Pop>
            ))}
          </div>
        </Card>
      </Pop>
    </Stage>
  );
}

export function AppsIllustration({ shown }: IllustrationProps) {
  return (
    <Stage>
      <Pop shown={shown} x={-30} rotate={-2} style={{ left: 6, top: 40 }}>
        <Card width={264} height={210}>
          <div className="flex items-center gap-1.5 px-1 pb-2 pt-0.5">
            {["#FF6B5E", "#FFC04A", "#4CC38A"].map((color) => (
              <div
                key={color}
                className="size-2.5 rounded-full"
                style={{ backgroundColor: color }}
              />
            ))}
            <div className="mx-1 h-5 flex-1 rounded-full bg-muted-foreground/15" />
            <div className="size-7" />
          </div>
          <Thumbnail height={100}>
            <RamenArt />
          </Thumbnail>
          <div className="flex flex-col gap-2.5 px-1.5 pt-3">
            <Line width="55%" />
            <Line width="45%" />
          </div>
        </Card>
        {/* The extension's button, in the browser's toolbar. */}
        <Pop shown={shown} delay={350} style={{ right: 5, top: 3 }}>
          <Badge size={36}>
            <LogoIcon width={18} height={18} className="fill-current" />
          </Badge>
        </Pop>
      </Pop>
      <Pop
        shown={shown}
        delay={180}
        x={40}
        y={50}
        rotate={4}
        style={{ left: 196, top: 92 }}
      >
        <div className="h-[244px] w-[132px] rounded-[26px] border border-transparent bg-card p-2 text-card-foreground shadow-[0_6px_20px_rgba(0,0,0,0.2)] dark:border-foreground/20">
          <div className="mx-auto mb-3 mt-1 h-1.5 w-9 rounded-full bg-muted-foreground/30" />
          <div className="flex flex-col gap-1">
            {[RamenArt, ToriiArt, CoffeeArt, MountainArt].map((Art, i) => (
              <Pop
                key={i}
                shown={shown}
                delay={500 + i * 130}
                y={-20}
                style={{ position: "relative" }}
              >
                <ListTileRow highlighted={i === 0}>
                  <Art />
                </ListTileRow>
              </Pop>
            ))}
          </div>
        </div>
      </Pop>
    </Stage>
  );
}

export function FirstBookmarkIllustration({ shown }: IllustrationProps) {
  const sources = [
    { Icon: LinkIcon, left: 18, top: 66, x: 60, y: 40, rotate: -8 },
    { Icon: NotepadText, left: 268, top: 30, x: -60, y: 60, rotate: 8 },
    { Icon: ImageIcon, left: 276, top: 216, x: -60, y: -30, rotate: -6 },
  ];

  return (
    <Stage>
      <div className="absolute left-[62px] top-[52px] h-[212px] w-[216px] rounded-3xl border-[2.5px] border-dashed border-foreground/30 bg-card/50">
        <div className="absolute inset-x-6 bottom-6 flex flex-col gap-2.5">
          <Line width="85%" />
          <Line width="50%" />
        </div>
      </div>
      {sources.map(({ Icon, left, top, x, y, rotate }, i) => (
        <Pop
          key={i}
          shown={shown}
          delay={250 + i * 120}
          x={x}
          y={y}
          rotate={rotate}
          style={{ left, top }}
        >
          <div className="flex size-[54px] items-center justify-center rounded-2xl bg-card text-card-foreground shadow-[0_3px_10px_rgba(0,0,0,0.12)]">
            <Icon size={25} />
          </div>
        </Pop>
      ))}
      <Pop shown={shown} delay={80} style={{ left: 132, top: 96 }}>
        <Badge size={76}>
          <Plus size={38} strokeWidth={2.5} />
        </Badge>
      </Pop>
    </Stage>
  );
}
