import type { ReactNode } from "react";
import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

/** Flat drawings used as bookmark thumbnails. They fill their container. */
function Scene({ children }: { children: ReactNode }) {
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 160 100"
      preserveAspectRatio="xMidYMid slice"
    >
      {children}
    </Svg>
  );
}

const RAMEN_COLORS = [
  { table: "#FFC861", glow: "#FFDB94", bowl: "#D93F2E", rim: "#F0604C" },
  { table: "#A5D8E6", glow: "#C6E8F1", bowl: "#2F5D8C", rim: "#4A7DB0" },
  { table: "#F5B8C4", glow: "#FAD3DB", bowl: "#3C7A5E", rim: "#58987A" },
];

export function RamenArt({ variant = 0 }: { variant?: number }) {
  const { table, glow, bowl, rim } = RAMEN_COLORS[variant];
  return (
    <Scene>
      <Rect width={160} height={100} fill={table} />
      <Circle cx={80} cy={48} r={44} fill={glow} />
      <G stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" fill="none">
        <Path d="M58 27c-5-5 5-8 0-14" />
        <Path d="M74 23c-5-5 5-8 0-14" />
      </G>
      <Path d="M62 84h36l-4 8H66z" fill={bowl} />
      <Path d="M62 84h36l-4 8H66z" fill="#000000" opacity={0.2} />
      <Path d="M32 48c0 26 20 40 48 40s48-14 48-40z" fill={bowl} />
      <Path
        d="M37 63c5 5 9 5 14 0s9-5 14 0 10 5 15 0 10-5 15 0 9 5 14 0 9-5 14 0"
        stroke="#FFE9CF"
        strokeWidth={3}
        strokeLinecap="round"
        fill="none"
      />
      <Path d="M94 48V22l18 3v24z" fill="#24443A" />
      <Path d="M106 49V28l14 4v17z" fill="#315A4D" />
      <Ellipse cx={80} cy={48} rx={48} ry={12} fill={rim} />
      <Ellipse cx={80} cy={49} rx={42} ry={9} fill="#F2A33A" />
      <G stroke="#FFE7A8" strokeWidth={2.6} strokeLinecap="round" fill="none">
        <Path d="M46 51c8-6 16 4 25-1s14 5 22 1" />
        <Path d="M52 55c9-5 16 2 24-1s14 3 22 0" />
        <Path d="M66 45c7-3 13 3 20 0" />
      </G>
      <Ellipse cx={58} cy={46} rx={12} ry={7} fill="#FFFFFF" />
      <Ellipse cx={58} cy={46} rx={6.5} ry={4} fill="#FF9F1C" />
      <Circle cx={84} cy={45} r={6.5} fill="#FFFFFF" />
      <Path
        d="M84 45a2 2 0 0 1 2-2 3.4 3.4 0 0 1 0 6"
        stroke="#F0708F"
        strokeWidth={1.8}
        strokeLinecap="round"
        fill="none"
      />
      <G fill="#5BA85A">
        <Circle cx={98} cy={52} r={2.2} />
        <Circle cx={104} cy={49} r={2.2} />
        <Circle cx={73} cy={52} r={2.2} />
      </G>
      <G stroke="#8A4B2A" strokeWidth={3.4} strokeLinecap="round">
        <Path d="M100 46L146 12" />
        <Path d="M105 49L152 21" />
      </G>
    </Scene>
  );
}

export function MountainArt() {
  return (
    <Scene>
      <Rect width={160} height={100} fill="#A9D3FF" />
      <Circle cx={118} cy={30} r={13} fill="#FF7A59" />
      <Path d="M10 92L66 26q8-8 16 0l58 66z" fill="#3E6FB0" />
      <Path d="M66 26q8-8 16 0l17 19-9 6-8-6-8 8-9-8-9 5-9-4z" fill="#FFFFFF" />
      <Path d="M0 82q40-14 80-4t80-6v28H0z" fill="#2B8A6E" />
      <Path d="M0 92q46-10 90-3t70-3v14H0z" fill="#206B56" />
    </Scene>
  );
}

export function ToriiArt() {
  return (
    <Scene>
      <Rect width={160} height={100} fill="#FFD5C7" />
      <Circle cx={80} cy={52} r={30} fill="#FFEDE4" />
      <Rect y={84} width={160} height={16} fill="#8DBF9A" />
      <G fill="#D93F2E">
        <Rect x={48} y={30} width={8} height={56} />
        <Rect x={104} y={30} width={8} height={56} />
        <Rect x={40} y={42} width={80} height={6} />
        <Path d="M30 18q50 9 100 0v9q-50 9-100 0z" />
        <Rect x={76} y={29} width={8} height={14} />
      </G>
      <Path d="M29 16q51 9 102 0v4q-51 9-102 0z" fill="#3A2A2A" />
    </Scene>
  );
}

export function CoffeeArt() {
  return (
    <Scene>
      <Rect width={160} height={100} fill="#BFE3D0" />
      <Ellipse cx={78} cy={84} rx={42} ry={6} fill="#8FC4AA" />
      <Path
        d="M106 46h8a11 11 0 0 1 0 22h-10"
        stroke="#FFFFFF"
        strokeWidth={6}
        fill="none"
      />
      <Path
        d="M46 38h62v24a22 22 0 0 1-22 22H68a22 22 0 0 1-22-22z"
        fill="#FFFFFF"
      />
      <Ellipse cx={77} cy={38} rx={31} ry={7} fill="#F1ECE4" />
      <Ellipse cx={77} cy={39} rx={26} ry={5} fill="#7A4A2E" />
      <G stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" fill="none">
        <Path d="M68 26c-5-5 5-8 0-14" />
        <Path d="M84 26c-5-5 5-8 0-14" />
      </G>
    </Scene>
  );
}
