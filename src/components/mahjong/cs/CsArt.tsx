import type { CsGame } from "@/lib/gameCsRules";

/** CS画面の絵（自前の SVG。外部の素材は使わない）。どれも飾りなので読み上げない。 */

/** 種目の色（見出しの帯・札）。決勝は FINAL_BG＋金。 */
export const GAME_COLOR: Record<CsGame, string> = { mahjong: "#2B7350", darts: "#2F373D", poker: "#7C2334", billiards: "#2F373D" };
export const FINAL_BG = "#191817";
export const FINAL_GOLD = "#D8A526";
/** 濃い地の上に置く金の文字（#191817・種目の色のどれに置いても 4.5:1 以上） */
export const GOLD_ON_DARK = "#F7DC92";

/** 種目の印（ポーカー＝チップ、ダーツ＝的、麻雀＝牌）。 */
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
        <rect x="9" y="3" width="30" height="42" rx="6" fill="#2B7350" />
        <rect x="9" y="3" width="30" height="37" rx="6" fill="#FBF8EF" stroke="#2B7350" strokeWidth="2" />
        <circle cx="24" cy="21" r="8" fill="none" stroke="#B23A24" strokeWidth="3" />
        <circle cx="24" cy="21" r="2.5" fill="#2B7350" />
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
