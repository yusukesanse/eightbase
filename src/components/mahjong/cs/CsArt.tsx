import type { CsGame } from "@/lib/gameCsRules";

/** CS画面の絵（自前の SVG。外部の素材は使わない）。どれも飾りなので読み上げない。 */

/** 種目の色（見出しの帯・札）。決勝は FINAL_BG＋金。 */
export const GAME_COLOR: Record<CsGame, string> = { mahjong: "#2B7350", darts: "#2F373D", poker: "#7C2334", billiards: "#2F373D" };
export const FINAL_BG = "#191817";
export const FINAL_GOLD = "#D8A526";
/** 試合の画面の帯の外枠（種目の色より一段濃い色）。決勝は金 */
export const BAND_FRAME: Record<CsGame, string> = { mahjong: "#153F2D", darts: "#14181A", poker: "#3B1119", billiards: "#3B1119" };
/** 濃い地の上に置く金の文字（#191817・種目の色のどれに置いても 4.5:1 以上） */
export const GOLD_ON_DARK = "#F7DC92";

/** 種目の印（ポーカー＝チップ、ダーツ＝的、麻雀＝「中」の牌）。 */
export function GameMark({ game, size = 48 }: { game: CsGame; size?: number }) {
  if (game === "poker") {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
        <circle cx="24" cy="24" r="23" fill="#7C2334" />
        <circle cx="24" cy="24" r="19.5" fill="none" stroke="#fff" strokeWidth="6" strokeDasharray="8.2 12.2" />
        <circle cx="24" cy="24" r="14" fill="#fff" />
        <path d="M24 14c-3 4.5-8 7-8 11.5a4.5 4.5 0 0 0 7 3.7c-.2 1.8-.9 3.4-2 4.8h6c-1.100-1.400-1.800-3-2-4.800a4.500 4.500 0 0 0 7-3.700C32 21 27 18.500 24 14z" fill="#7C2334" />
      </svg>
    );
  }
  if (game === "mahjong") {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
        <g transform="translate(6 0)">{tileBody("中")}</g>
      </svg>
    );
  }
  if (game === "darts") {
    // 盤: 20 の区切り（生成りと黒が交互）、外の輪と中の輪（赤と緑が交互）、まんなかの的
    const ring = (r: number, width: number, on: string, base?: string) => (
      <>
        {base && <circle cx="24" cy="24" r={r} fill="none" stroke={base} strokeWidth={width} />}
        <circle cx="24" cy="24" r={r} fill="none" stroke={on} strokeWidth={width}
          strokeDasharray={`${(Math.PI * r) / 10} ${(Math.PI * r) / 10}`} transform="rotate(-9 24 24)" />
      </>
    );
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
        <circle cx="24" cy="24" r="23.5" fill="#14181A" />
        <circle cx="24" cy="24" r="23" fill="none" stroke="#59636B" strokeWidth="1" />
        <circle cx="24" cy="24" r="18.5" fill="#F3EFE4" />
        {ring(9.25, 18.5, "#14181A")}
        {ring(17.5, 2.2, "#C8372D", "#1F8A55")}
        {ring(10.5, 2.2, "#C8372D", "#1F8A55")}
        <circle cx="24" cy="24" r="3.6" fill="#1F8A55" stroke="#14181A" strokeWidth=".6" />
        <circle cx="24" cy="24" r="1.7" fill="#C8372D" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <circle cx="24" cy="24" r="23" fill="#14181A" />
      <circle cx="24" cy="24" r="18" fill="#F3EFE4" />
      <circle cx="24" cy="24" r="18" fill="none" stroke="#2F373D" strokeWidth="18" strokeDasharray="5.65 5.65" opacity=".85" />
      <circle cx="24" cy="24" r="18" fill="none" stroke="#B23A24" strokeWidth="3" />
      <circle cx="24" cy="24" r="10" fill="none" stroke="#23935E" strokeWidth="2.5" />
      <circle cx="24" cy="24" r="4" fill="#23935E" />
      <circle cx="24" cy="24" r="1.8" fill="#B23A24" />
    </svg>
  );
}

/** 麻雀の牌（三元牌の中・發・白だけ。風牌は席の方角に見えるので使わない）。back＝裏。36×48 の中に描く。 */
export type TileFace = "中" | "發" | "白" | "back";
function tileBody(face: TileFace) {
  return (
    <>
      <rect width="36" height="48" rx="7" fill="#2F7D57" />
      {face !== "back" && <rect width="36" height="43" rx="7" fill="#F8FAF9" />}
      {face === "白" && <rect x="9.5" y="8.5" width="17" height="26" rx="3.5" fill="none" stroke="#4F78B5" strokeWidth="2" />}
      {(face === "中" || face === "發") && (
        <text x="18" y="31" textAnchor="middle" fontSize="25" fontWeight="900" fontFamily="'Noto Serif JP', serif" fill={face === "中" ? "#C8372D" : "#1F7A50"}>{face}</text>
      )}
    </>
  );
}
export function MahjongTile({ face, size = 36 }: { face: TileFace; size?: number }) {
  return (
    <svg width={size} height={(size * 4) / 3} viewBox="0 0 36 48" aria-hidden="true" className="shrink-0" style={{ filter: "drop-shadow(0 3px 3px rgba(11,35,24,.22))" }}>
      {tileBody(face)}
    </svg>
  );
}

/** 点棒（白い棒に赤と黒の点）。 */
function Stick({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="76" height="9" rx="3" fill="#F8FAF9" stroke="#C9D3CE" strokeWidth=".8" />
      {[26, 32, 44, 50].map((cx) => <circle key={cx} cx={cx} cy="4.5" r="1.3" fill="#17231D" />)}
      <circle cx="38" cy="4.5" r="2.2" fill="#C8372D" />
    </g>
  );
}

/** 麻雀の帯の絵: 中・發・白の牌と点棒。サイコロ・風牌・卓のまわりの人は描かない。 */
export function MahjongTableArt({ width = 112 }: { width?: number }) {
  const tile = (face: TileFace, x: number, y: number, deg: number) => (
    <g transform={`translate(${x} ${y}) rotate(${deg} 22.5 30) scale(1.25)`}>{tileBody(face)}</g>
  );
  return (
    <svg data-cs-art="mahjong" width={width} height={(width * 88) / 142} viewBox="0 0 142 88" aria-hidden="true" className="shrink-0"
      style={{ filter: "drop-shadow(0 3px 3px rgba(11,35,24,.22))" }}>
      {tile("中", 3, 10, -6)}
      {tile("白", 91, 10, 6)}
      {tile("發", 47, 2, 0)}
      <Stick x={8} y={68} />
      <Stick x={54} y={78} />
    </svg>
  );
}

/** ダーツの矢。針は右上を向く（枠の左から 82%・上から 18% の位置が針の先）。 */
export const DART_TIP = { x: 0.818, y: 0.182 };
export function Dart({ size = 40 }: { size?: number }) {
  return (
    <svg data-cs-art="dart" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="shrink-0 overflow-visible">
      <g transform="rotate(-45 20 20)">
        <path d="M30 20h8" stroke="#D9DEE1" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="17" y="18" width="13.5" height="4" rx="1.6" fill="#D8A526" stroke="#14181A" strokeWidth=".6" />
        <path d="M20.5 18v4M23.5 18v4M26.5 18v4" stroke="#8A6A12" strokeWidth=".8" />
        <rect x="9" y="19.1" width="8.5" height="1.8" fill="#E9E4D8" stroke="#14181A" strokeWidth=".5" />
        <path d="M11.5 20 6 13.5H1.5L5 20l-3.5 6.5H6z" fill="#C8372D" stroke="#14181A" strokeWidth=".6" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

/** 優勝カップ（金）。 */
export function Trophy({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <path d="M9 4h14v7a7 7 0 0 1-14 0V4z" fill="#F0C75E" />
      <path d="M9 6H4v2a6 6 0 0 0 6 6M23 6h5v2a6 6 0 0 1-6 6" fill="none" stroke="#F0C75E" strokeWidth="2.4" />
      <path d="M14 18h4v5h-4z" fill="#D8A526" />
      <rect x="9" y="23" width="14" height="4.5" rx="1.5" fill="#F0C75E" />
    </svg>
  );
}

const LEAVES = [200, 222, 244, 266, 288, 310, 332];
/** 月桂冠（金）。中に children（カップ・写真）を重ねる。 */
export function Laurel({ size = 72, children }: { size?: number; children?: React.ReactNode }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 72 72" aria-hidden="true" className="absolute inset-0">
        {[1, -1].map((side) => (
          <g key={side} transform={side === -1 ? "translate(72 0) scale(-1 1)" : undefined}>
            {LEAVES.map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const x = 36 + Math.sin(rad) * 29;
              const y = 36 - Math.cos(rad) * 29;
              return <ellipse key={deg} cx={x} cy={y} rx="3.2" ry="7.5" fill="#E0B13A" transform={`rotate(${deg + 30} ${x} ${y})`} />;
            })}
          </g>
        ))}
      </svg>
      <span className="relative">{children}</span>
    </span>
  );
}
