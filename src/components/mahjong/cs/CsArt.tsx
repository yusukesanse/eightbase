import type { CsGame } from "@/lib/gameCsRules";

/** CS画面の絵（自前の SVG。外部の素材は使わない）。どれも飾りなので読み上げない。 */

/** 種目の色（見出しの帯・札）。決勝は FINAL_BG＋金。 */
export const GAME_COLOR: Record<CsGame, string> = { mahjong: "#2B7350", darts: "#2F373D", poker: "#7C2334", billiards: "#1F5F8B" };
export const FINAL_BG = "#191817";
export const FINAL_GOLD = "#D8A526";
/** 試合の画面の帯の外枠（種目の色より一段濃い色）。決勝は金 */
export const BAND_FRAME: Record<CsGame, string> = { mahjong: "#153F2D", darts: "#14181A", poker: "#3B1119", billiards: "#123A57" };
/** 濃い地の上に置く金の文字（#191817・種目の色のどれに置いても 4.5:1 以上） */
export const GOLD_ON_DARK = "#F7DC92";

/** 種目の印（ポーカー＝チップ、ダーツ＝的、麻雀＝「中」の牌、ビリヤード＝8番の玉）。 */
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
  return <Ball n={8} size={size} />;
}

/** ビリヤードの玉（8＝黒・1＝黄・3＝赤）。8番は濃い地でも輪郭が見えるよう、ふちを灰色にする。 */
const BALL_COLOR = { 8: "#14181A", 1: "#F5B400", 3: "#D62B2B" };
export type BallNo = keyof typeof BALL_COLOR;
export function Ball({ n, size = 48 }: { n: BallNo; size?: number }) {
  return (
    <svg data-cs-art="ball" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <circle cx="24" cy="24" r="22.5" fill={BALL_COLOR[n]} stroke={n === 8 ? "#59636B" : "#14181A"} strokeWidth="1.5" />
      <circle cx="24" cy="24" r="11" fill="#fff" />
      <text x="24" y="29.5" textAnchor="middle" fontSize="16" fontWeight="900" fill="#14181A">{n}</text>
    </svg>
  );
}

/** ビリヤードの帯の絵: 1番・3番・8番の玉。決勝も同じ絵（枠が金になる）。 */
export function BilliardsArt() {
  return (
    <span data-cs-art="billiards" aria-hidden="true" className="relative block h-16 w-[84px] shrink-0">
      <span className="absolute left-0 top-0"><Ball n={1} size={38} /></span>
      <span className="absolute left-[44px] top-[2px]"><Ball n={3} size={38} /></span>
      <span className="absolute left-[20px] top-[26px]"><Ball n={8} size={38} /></span>
    </span>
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

/** 遊び心のある見た目（墨と黄緑。csSchedule の CS_PLAYFUL_GAMES の種目）。黄緑は「あなた」と押すボタン、今の試合の番号、「同点」の札、自分が進む先の札（麻雀）、優勝のマーカーだけに使う。 */
export const PLAY_INK = "#212121";
export const PLAY_LIME = "#d9ff00";

const MASCOT_BODY = "M45.9784 56.0849C45.9784 56.0849 45.9293 56.0366 45.9293 56.0123C45.7326 55.7696 45.5359 55.5026 45.3392 55.26C44.6754 54.3138 44.6754 53.877 45.3392 52.9306C45.5359 52.688 45.7326 52.4453 45.9293 52.1783C45.9293 52.154 45.9784 52.13 45.9784 52.1057C49.0274 47.9807 50.8468 42.885 50.8468 37.377C50.8223 23.5461 39.4381 12.3115 25.3988 12.3115C11.3594 12.3115 0 23.5461 0 37.377C0 42.885 1.79488 47.9807 4.86831 52.1057C4.86831 52.1057 4.91747 52.154 4.94208 52.1783C5.13878 52.421 5.31088 52.6637 5.50758 52.9063C6.19604 53.8527 6.19604 54.2895 5.50758 55.2357C5.31088 55.4783 5.11417 55.721 4.94208 55.9637C4.94208 55.988 4.89289 56.0123 4.89289 56.0366C1.84406 60.1856 0.0245874 65.257 0.0245874 70.7652C0.0245874 84.6203 11.4086 95.8305 25.4234 95.8305C39.4381 95.8305 50.8223 84.596 50.8223 70.7652C50.8223 65.257 49.0274 60.1616 45.9538 56.0366L45.9784 56.0849ZM25.3988 79.5975C20.4813 79.5975 16.4982 75.6666 16.4982 70.8138C16.4982 65.9608 20.4813 62.0299 25.3988 62.0299C30.3164 62.0299 34.2996 65.9608 34.2996 70.8138C34.2996 75.6666 30.3164 79.5975 25.3988 79.5975ZM25.3988 46.1607C20.4813 46.1607 16.4982 42.2298 16.4982 37.377C16.4982 32.524 20.4813 28.5931 25.3988 28.5931C30.3164 28.5931 34.2996 32.524 34.2996 37.377C34.2996 42.2298 30.3164 46.1607 25.3988 46.1607Z";
const MASCOT_HEAD = "M42.9892 10.6843C42.9892 16.526 38.2779 21.2643 32.4612 21.2643C30.1463 21.2643 28.0094 20.5114 26.2733 19.2401C26.2622 19.2289 26.251 19.2215 26.2399 19.214C26.1323 19.1357 26.0286 19.0572 25.9284 18.9752C25.5352 18.6956 25.3459 18.6957 24.9528 18.9752C24.8526 19.0535 24.7449 19.1357 24.6411 19.214C24.6299 19.2215 24.6076 19.2401 24.6076 19.2401L24.6114 19.2325C22.8753 20.5038 20.7384 21.257 18.4236 21.257C12.6105 21.257 7.89551 16.5185 7.89551 10.6767C7.89555 4.83495 12.6068 0.0967074 18.4236 0.0966797C20.7384 0.0966797 22.8753 0.84607 24.6114 2.11732C24.6225 2.12848 24.6338 2.13599 24.6449 2.14343C24.7487 2.2217 24.8526 2.29998 24.9528 2.38197C25.3459 2.66522 25.5388 2.66522 25.932 2.38197C26.0321 2.29998 26.136 2.2217 26.2399 2.14343C26.2507 2.13618 26.2722 2.11827 26.2733 2.11732C28.0095 0.849799 30.15 0.0966797 32.4612 0.0966797C38.2743 0.0967093 42.9892 4.84254 42.9892 10.6843Z";
const MASCOT_WHITES = [
  "M40.2042 10.6804C40.2042 6.37339 36.7128 2.88184 32.4057 2.88184C28.0986 2.88184 24.6071 6.37339 24.6071 10.6804C24.6071 11.6016 24.7667 12.4854 25.0599 13.3057C25.8446 15.5009 27.5852 17.2419 29.7804 18.0265C30.6007 18.3196 31.4846 18.479 32.4057 18.479C36.7128 18.479 40.2042 14.9875 40.2042 10.6804Z",
  "M26.2781 10.6804C26.2781 6.37339 22.7865 2.88184 18.4795 2.88184C14.1724 2.88184 10.6808 6.37339 10.6808 10.6804C10.6808 11.6015 10.8405 12.4854 11.1337 13.3057C11.9183 15.5009 13.659 17.2418 15.8542 18.0264C16.6745 18.3196 17.5584 18.479 18.4795 18.479C22.7865 18.479 26.2781 14.9875 26.2781 10.6804Z",
];
/** 目: [色, path]。ふつう＝黒目と光、にっこり＝弧。 */
const MASCOT_EYES: [string, string][] = [
  [PLAY_INK, "M37.0271 10.5912C37.0271 8.05313 35.0321 5.99561 32.5708 5.99561C30.1097 5.99561 28.1145 8.05313 28.1145 10.5912C28.1145 11.134 28.2057 11.6548 28.3733 12.1382C28.8216 13.4318 29.8163 14.4577 31.0707 14.9201C31.5394 15.0929 32.0445 15.1868 32.5708 15.1868C35.0321 15.1868 37.0271 13.1293 37.0271 10.5912Z"],
  ["#fff", "M35.7584 8.92796C36.4506 8.92796 37.0118 9.6138 37.0118 10.4598C37.0118 11.3059 36.4506 11.9917 35.7584 11.9917C35.0662 11.9917 34.5051 11.3059 34.5051 10.4598C34.5051 9.6138 35.0662 8.92796 35.7584 8.92796Z"],
  [PLAY_INK, "M22.9529 10.5912C22.9529 8.05313 20.9577 5.99561 18.4966 5.99561C16.0354 5.99561 14.0402 8.05313 14.0402 10.5912C14.0402 11.134 14.1315 11.6548 14.299 12.1383C14.7474 13.4319 15.742 14.4578 16.9964 14.9201C17.4652 15.0929 17.9702 15.1868 18.4966 15.1868C20.9577 15.1868 22.9529 13.1293 22.9529 10.5912Z"],
  ["#fff", "M21.6841 8.92796C22.3763 8.92796 22.9374 9.6138 22.9374 10.4598C22.9374 11.3059 22.3763 11.9917 21.6841 11.9917C20.9919 11.9917 20.4307 11.3059 20.4307 10.4598C20.4307 9.6138 20.9919 8.92796 21.6841 8.92796Z"],
];
const MASCOT_SMILE: [string, string][] = [
  [PLAY_INK, "M34.9323 10.4197C34.9323 9.06224 33.8319 7.96179 32.4744 7.96179C31.1169 7.96179 30.0165 9.06224 30.0165 10.4197C30.0165 11.0984 29.4663 11.6486 28.7875 11.6486C28.1088 11.6486 27.5586 11.0984 27.5586 10.4197C27.5586 7.70477 29.7595 5.50391 32.4744 5.50391C35.1894 5.50391 37.3901 7.70477 37.3901 10.4197C37.3901 11.0984 36.8398 11.6486 36.1612 11.6486C35.4826 11.6486 34.9323 11.0984 34.9323 10.4197Z"],
  [PLAY_INK, "M20.9224 10.4197C20.9224 9.06224 19.8219 7.96179 18.4645 7.96179C17.107 7.96179 16.0066 9.06224 16.0066 10.4197C16.0066 11.0984 15.4564 11.6486 14.7776 11.6486C14.0989 11.6486 13.5487 11.0984 13.5487 10.4197C13.5487 7.70477 15.7496 5.50391 18.4645 5.50391C21.1794 5.50391 23.3803 7.70477 23.3803 10.4197C23.3803 11.0984 22.8301 11.6486 22.1513 11.6486C21.4726 11.6486 20.9224 11.0984 20.9224 10.4197Z"],
];
/** キャラクター（遊び心のある見た目の種目だけ）。飾りなので読み上げず、押せない。size＝高さ。 */
export function CsMascot({ size = 40, smile = false, rotate = 0 }: { size?: number; smile?: boolean; rotate?: number }) {
  return (
    <svg data-cs-mascot width={(size * 51) / 96} height={size} viewBox="0 0 51 96" fill="none" aria-hidden="true" className="shrink-0"
      style={{ pointerEvents: "none", transform: rotate ? `rotate(${rotate}deg)` : undefined }}>
      <path d={MASCOT_BODY} fill={PLAY_INK} />
      <path d={MASCOT_HEAD} fill={PLAY_INK} />
      {MASCOT_WHITES.map((d) => <path key={d} d={d} fill="#FAFAFA" />)}
      {(smile ? MASCOT_SMILE : MASCOT_EYES).map(([fill, d]) => <path key={d} d={d} fill={fill} />)}
    </svg>
  );
}
