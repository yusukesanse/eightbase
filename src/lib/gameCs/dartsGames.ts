/**
 * ダーツCSの「1試合＝3ゲーム（カウントアップ・01・クリケット）」。純関数（Firestore 非依存・画面からも読む）。
 * 各自が3ゲームの値を入れ、卓の欠席でない全員がそろったら、ゲームごとの卓内順位を順位ポイント（1位4pt〜4位1pt）にして合計を points に入れる。
 * points が入ったあとの勝ち上がり・同点の判定は今までどおり evaluateScoreMatch。
 * 互換: 「points はあるのに3ゲームの値が無い人」がいる卓は旧形式（1つの数を入れる・追加スロー）のまま動かす。
 */
import type { MahjongCsMatchPlayer } from "@/types";

type P = MahjongCsMatchPlayer;
export interface DartsGames { countUp: number; zeroOne: number; cricket: number }

export const DARTS_GAME_MAX = 1_000_000;
/** 画面の欄の並びと見出し。01 だけ少ないほうが上。 */
export const DARTS_GAME_FIELDS: { key: keyof DartsGames; label: string; short: string; hint: string }[] = [
  { key: "countUp", label: "カウントアップ", short: "CU", hint: "合計点（多いほうが上）" },
  { key: "zeroOne", label: "01（ゼロワン）", short: "01", hint: "残りの点（少ないほうが上。上がったら0）" },
  { key: "cricket", label: "クリケット", short: "CR", hint: "最後の点（多いほうが上）" },
];

/** 旧形式の卓か（1つの数で申告が始まっている・管理者やデモが points を直接入れた）。 */
export const isLegacyDartsMatch = (players: P[]) => players.some((p) => p.points != null && !p.dartsGames);

/** 送られた3ゲームの値。3つとも 0〜1,000,000 の整数でなければ null。 */
export function parseDartsGames(raw: unknown): DartsGames | null {
  const g = raw as Partial<Record<keyof DartsGames, unknown>> | null;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= DARTS_GAME_MAX;
  return g && typeof g === "object" && ok(g.countUp) && ok(g.zeroOne) && ok(g.cricket)
    ? { countUp: g.countUp, zeroOne: g.zeroOne, cricket: g.cricket } : null;
}

/** 順位ポイントの合計（入力と同じ並び）。同じ値は同じ順位＝同じpt で、次の順位は飛ばす。 */
export function dartsRankPoints(games: DartsGames[]): number[] {
  // better(a, b)＝a が b より上
  const pts = (key: keyof DartsGames, better: (a: number, b: number) => boolean) =>
    games.map((g) => 4 - games.filter((o) => better(o[key], g[key])).length);
  const more = (a: number, b: number) => a > b;
  const cu = pts("countUp", more), zo = pts("zeroOne", (a, b) => a < b), cr = pts("cricket", more);
  return games.map((_, i) => cu[i] + zo[i] + cr[i]);
}

/**
 * 3ゲームの卓の points をそろえる。欠席でない全員に3つの値があれば合計ptを入れ、そろっていなければ points を空に戻す
 *（未申告扱い。欠席を取り消して1人欠けたときも申告待ちに戻る）。欠席者は順位に数えず、points は触らない。
 */
export function withDartsTotals(players: P[]): P[] {
  const here = players.filter((p) => !p.absent);
  const ready = here.length > 0 && here.every((p) => p.dartsGames);
  const totals = ready ? dartsRankPoints(here.map((p) => p.dartsGames!)) : [];
  return players.map((p) => (p.absent ? p : { ...p, points: ready ? totals[here.indexOf(p)] : null }));
}
