import type { ReactNode } from "react";
import type { ViewStyle } from "react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import {
  CoffeeArt,
  MountainArt,
  RamenArt,
  ToriiArt,
} from "@/components/onboarding/artwork";
import { AppIcon } from "@/components/ui/AppIcon";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import {
  Check,
  FileText,
  ImageIcon,
  Link as LinkIcon,
  NotepadText,
  Plus,
  Sparkles,
} from "lucide-react-native";

// Illustrations are laid out on a fixed canvas, which is then scaled to fit.
const STAGE_WIDTH = 340;
const STAGE_HEIGHT = 350;
const MAX_SCALE = 1.4;

const CARD_SHADOW = "0 6px 20px rgba(0, 0, 0, 0.12)";
const SMALL_SHADOW = "0 3px 10px rgba(0, 0, 0, 0.12)";

export interface IllustrationProps {
  /** Whether the slide is on screen, which starts its animation. */
  active: boolean;
}

function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(0);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-1 items-center justify-center"
      onLayout={({ nativeEvent: { layout } }) =>
        setScale(
          Math.min(
            layout.width / STAGE_WIDTH,
            layout.height / STAGE_HEIGHT,
            MAX_SCALE,
          ),
        )
      }
    >
      <View
        style={{
          position: "absolute",
          width: STAGE_WIDTH,
          height: STAGE_HEIGHT,
          transform: [{ scale }],
        }}
      >
        {children}
      </View>
    </View>
  );
}

/** Springs its children from an offset into place once the slide is shown. */
function Pop({
  active,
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
  style?: ViewStyle;
  children: ReactNode;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (active) {
      progress.value = withDelay(
        delay,
        withSpring(1, { damping: 15, stiffness: 130 }),
      );
    }
  }, [active]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [0, 1], "clamp"),
    transform: [
      { translateX: (1 - progress.value) * x },
      { translateY: (1 - progress.value) * y },
      { rotate: `${progress.value * rotate}deg` },
      { scale: interpolate(progress.value, [0, 1], [0.7, 1]) },
    ],
  }));

  return (
    <Animated.View
      // iOS doesn't smooth the edges of tilted views otherwise.
      shouldRasterizeIOS={rotate !== 0}
      style={[{ position: "absolute" }, style, animatedStyle]}
    >
      {children}
    </Animated.View>
  );
}

/** Text drawn into an illustration, which can't grow with the font size. */
function Label({ children }: { children: string }) {
  return (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      variant="footnote"
      className="shrink font-semibold leading-[18px]"
    >
      {children}
    </Text>
  );
}

function Line({ width }: { width: ViewStyle["width"] }) {
  return <View className="h-2 rounded-full bg-muted/40" style={{ width }} />;
}

function Card({
  width,
  children,
  style,
}: {
  width: number;
  children: ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      className="rounded-2xl border border-transparent bg-card p-2 dark:border-foreground/10"
      style={{
        width,
        borderCurve: "continuous",
        boxShadow: CARD_SHADOW,
        ...style,
      }}
    >
      {children}
    </View>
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
    <View
      className="overflow-hidden rounded-xl"
      style={{ height, borderCurve: "continuous" }}
    >
      {children}
    </View>
  );
}

/** The bookmark that every slide follows. */
function RamenBookmark({ width }: { width: number }) {
  const { t } = useSharedTranslation();
  return (
    <Card width={width}>
      <Thumbnail height={width * 0.58}>
        <RamenArt />
      </Thumbnail>
      <View className="gap-2 px-1.5 pb-1.5 pt-2.5">
        <Label>{t("onboarding.sample_bookmark")}</Label>
        <Line width="60%" />
      </View>
    </Card>
  );
}

function Badge({
  children,
  size = 40,
  className = "bg-primary",
}: {
  children: ReactNode;
  size?: number;
  className?: string;
}) {
  return (
    <View
      className={`items-center justify-center rounded-full ${className}`}
      style={{ width: size, height: size, boxShadow: SMALL_SHADOW }}
    >
      {children}
    </View>
  );
}

export function SaveIllustration({ active }: IllustrationProps) {
  const { colors } = useColorScheme();

  return (
    <Stage>
      <Pop
        active={active}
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
        active={active}
        delay={230}
        x={-70}
        y={60}
        rotate={8}
        style={{ left: 194, top: 8 }}
      >
        <View
          className="gap-2.5 rounded-2xl p-4"
          style={{
            width: 134,
            height: 126,
            backgroundColor: "#FFE27A",
            borderCurve: "continuous",
            boxShadow: CARD_SHADOW,
          }}
        >
          <NotepadText size={20} color="#7A5B00" />
          {(["100%", "85%", "55%"] as const).map((width) => (
            <View
              key={width}
              className="h-2 rounded-full"
              style={{ width, backgroundColor: "rgba(122, 91, 0, 0.28)" }}
            />
          ))}
        </View>
      </Pop>
      <Pop
        active={active}
        delay={310}
        x={-60}
        y={-50}
        rotate={10}
        style={{ left: 226, top: 190 }}
      >
        <Card width={104} style={{ height: 132 }}>
          <View className="gap-2.5 p-1.5">
            <View className="self-end">
              <FileText size={22} color={colors.destructive} />
            </View>
            <Line width="100%" />
            <Line width="100%" />
            <Line width="80%" />
            <Line width="50%" />
          </View>
        </Card>
      </Pop>
      <Pop active={active} y={30} rotate={-2} style={{ left: 58, top: 104 }}>
        <RamenBookmark width={196} />
      </Pop>
      <Pop active={active} delay={420} style={{ left: 36, top: 268 }}>
        <Badge size={44}>
          <LinkIcon size={21} color="white" />
        </Badge>
      </Pop>
    </Stage>
  );
}

function TagChip({ name, color }: { name: string; color: string }) {
  return (
    <View
      className="flex-row items-center rounded-full bg-card px-4 py-2"
      style={{ boxShadow: SMALL_SHADOW }}
    >
      <Text
        allowFontScaling={false}
        className="font-semibold"
        style={{ color }}
      >
        #
      </Text>
      <Text allowFontScaling={false} className="font-semibold">
        {name}
      </Text>
    </View>
  );
}

export function TagsIllustration({ active }: IllustrationProps) {
  const { t } = useSharedTranslation();

  return (
    <Stage>
      <View style={{ position: "absolute", left: 62, top: 52 }}>
        <RamenBookmark width={216} />
      </View>
      <Pop active={active} delay={100} style={{ left: 254, top: 28 }}>
        <Badge size={52}>
          <AppIcon icon={Sparkles} size={25} color="white" />
        </Badge>
      </Pop>
      <Pop
        active={active}
        delay={260}
        x={60}
        y={40}
        rotate={-6}
        style={{ left: 14, top: 84 }}
      >
        <TagChip name={t("onboarding.sample_tag_ramen")} color="#E0533D" />
      </Pop>
      <Pop
        active={active}
        delay={380}
        x={-60}
        y={20}
        rotate={5}
        style={{ right: 6, top: 146 }}
      >
        <TagChip name={t("onboarding.sample_tag_japan")} color="#2C8C6C" />
      </Pop>
      <Pop
        active={active}
        delay={500}
        x={50}
        y={-40}
        rotate={4}
        style={{ left: 30, top: 252 }}
      >
        <TagChip name={t("onboarding.sample_tag_travel")} color="#3B7DDD" />
      </Pop>
      <Pop
        active={active}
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
      <View className="flex-row items-center gap-1.5 px-1 pb-2 pt-1">
        <Text allowFontScaling={false} className="text-base">
          {emoji}
        </Text>
        <Label>{name}</Label>
      </View>
      <View className="gap-1.5">{children}</View>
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
    <View
      className={`flex-row items-center gap-2 rounded-xl p-1.5 ${highlighted ? "bg-primary/10" : ""}`}
      style={{ borderCurve: "continuous" }}
    >
      <View
        className="overflow-hidden rounded-lg"
        style={{ width: 44, height: 32, borderCurve: "continuous" }}
      >
        {children}
      </View>
      <View className="flex-1 gap-1.5">
        <Line width="100%" />
        <Line width="60%" />
      </View>
    </View>
  );
}

export function ListsIllustration({ active }: IllustrationProps) {
  const { t } = useSharedTranslation();
  const { colors } = useColorScheme();

  return (
    <Stage>
      <Svg
        width={STAGE_WIDTH}
        height={STAGE_HEIGHT}
        style={{ position: "absolute" }}
      >
        <Path
          d="M170 140C170 200 84 156 84 212M170 140C170 200 256 156 256 212"
          stroke={colors.foreground}
          strokeOpacity={0.35}
          strokeWidth={2.5}
          strokeDasharray="1 8"
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
      <View style={{ position: "absolute", left: 86, top: 0 }}>
        <RamenBookmark width={168} />
      </View>
      <Pop
        active={active}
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
        active={active}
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

export function SmartListsIllustration({ active }: IllustrationProps) {
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();

  return (
    <Stage>
      <Pop active={active} x={-30} rotate={-3} style={{ left: 4, top: 40 }}>
        <Card width={160}>
          <View className="gap-2 px-1 pb-2 pt-1">
            <Label>{t("lists.type_manual")}</Label>
            <Line width="70%" />
          </View>
          <View className="gap-1.5">
            {[ToriiArt, CoffeeArt, MountainArt].map((Art, i) => (
              <View key={i}>
                <ListTileRow>
                  <Art />
                </ListTileRow>
                <Pop
                  active={active}
                  delay={350 + i * 130}
                  style={{ left: 34, top: 22 }}
                >
                  <Badge size={20}>
                    <Check size={12} strokeWidth={3.5} color="white" />
                  </Badge>
                </Pop>
              </View>
            ))}
          </View>
        </Card>
      </Pop>
      <Pop
        active={active}
        delay={120}
        x={30}
        rotate={3}
        style={{ left: 176, top: 78 }}
      >
        <Card width={160}>
          <View className="gap-2 px-1 pb-2 pt-1">
            <Label>{t("lists.type_smart")}</Label>
            <View className="flex-row items-center gap-1.5 self-start rounded-full bg-primary/10 px-2.5 py-1">
              <AppIcon icon={Sparkles} size={13} color={colors.primary} />
              <Text
                allowFontScaling={false}
                variant="caption1"
                className="font-semibold text-primary"
              >
                {`#${tShared("onboarding.sample_tag_ramen")}`}
              </Text>
            </View>
          </View>
          <View style={{ height: 150 }}>
            {[0, 1, 2].map((i) => (
              <Pop
                key={i}
                active={active}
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
          </View>
        </Card>
      </Pop>
    </Stage>
  );
}

export function FirstBookmarkIllustration({ active }: IllustrationProps) {
  const { colors } = useColorScheme();
  const sources = [
    { icon: LinkIcon, left: 18, top: 66, x: 60, y: 40, rotate: -8 },
    { icon: NotepadText, left: 268, top: 30, x: -60, y: 60, rotate: 8 },
    { icon: ImageIcon, left: 276, top: 216, x: -60, y: -30, rotate: -6 },
  ];

  return (
    <Stage>
      <View
        className="items-center justify-center rounded-3xl border-foreground/30 bg-card/50"
        style={{
          position: "absolute",
          left: 62,
          top: 52,
          width: 216,
          height: 212,
          borderWidth: 2.5,
          borderStyle: "dashed",
        }}
      >
        <View className="absolute bottom-6 left-6 right-6 gap-2.5">
          <Line width="85%" />
          <Line width="50%" />
        </View>
      </View>
      {sources.map(({ icon, left, top, x, y, rotate }, i) => (
        <Pop
          key={i}
          active={active}
          delay={250 + i * 120}
          x={x}
          y={y}
          rotate={rotate}
          style={{ left, top }}
        >
          <View
            className="items-center justify-center rounded-2xl bg-card"
            style={{
              width: 54,
              height: 54,
              borderCurve: "continuous",
              boxShadow: SMALL_SHADOW,
            }}
          >
            <AppIcon icon={icon} size={25} color={colors.foreground} />
          </View>
        </Pop>
      ))}
      <Pop active={active} delay={80} style={{ left: 132, top: 96 }}>
        <Badge size={76}>
          <Plus size={38} strokeWidth={2.5} color="white" />
        </Badge>
      </Pop>
    </Stage>
  );
}
