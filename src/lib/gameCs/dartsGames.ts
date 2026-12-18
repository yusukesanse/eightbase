/**
 * ダーツCSの「1試合＝3ゲーム（カウントアップ・01・クリケット）」。純関数（Firestore 非依存・画面からも読む）。
 * 各自が3ゲームの「自分の順位」を入れ、卓の欠席でない全員がそろったら、順位をリーグと同じ配点（rankPoint。4人なら 8・5.5・3.5・1）に
 * 変えて合計を points に入れる。同じ順位を入れた人がいれば、その人たちが占める順位の点の平均を付ける（リーグと同じ）。
 * points が入ったあとの勝ち上がり・同点の判定は今までどおり evaluateScoreMatch。
 * 互換: 「points はあるのに3ゲームの値が無い人」がいる卓は旧形式（1つの数を入れる・追加スロー）のまま動かす。
 * ※ dartsGames の中身は、以前は各ゲームの点数だった（2026-12-18 に順位へ変更。フィールド名はそのまま）。
 */
import { computeEventPoints } from "@/lib/dartsScore";
import type { MahjongCsMatchPlayer } from "@/types";

type P = MahjongCsMatchPlayer;
/** 各ゲームの自分の順位（1始まり）。 */
export interface DartsGames { countUp: number; zeroOne: number; cricket: number }

/** 順位の上限（配点表が8人まで）。卓の席の数を超えないかは、卓を読んだあとサーバーが確かめる。 */
export const DARTS_RANK_MAX = 8;
/** 画面の欄の並びと見出し。 */
export const DARTS_GAME_FIELDS: { key: keyof DartsGames; label: string; short: string; hint: string }[] = [
  { key: "countUp", label: "カウントアップ", short: "CU", hint: "自分の順位" },
  { key: "zeroOne", label: "01（ゼロワン）", short: "01", hint: "自分の順位" },
  { key: "cricket", label: "クリケット", short: "CR", hint: "自分の順位" },
];

/** 旧形式の卓か（1つの数で申告が始まっている・管理者やデモが points を直接入れた）。 */
export const isLegacyDartsMatch = (players: P[]) => players.some((p) => p.points != null && !p.dartsGames);

/** 送られた3ゲームの順位。3つとも 1〜max の整数でなければ null。 */
export function parseDartsGames(raw: unknown, max = DARTS_RANK_MAX): DartsGames | null {
  const g = raw as Partial<Record<keyof DartsGames, unknown>> | null;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max;
  return g && typeof g === "object" && ok(g.countUp) && ok(g.zeroOne) && ok(g.cricket)
    ? { countUp: g.countUp, zeroOne: g.zeroOne, cricket: g.cricket } : null;
}

/**
 * 順位ポイントの合計（入力と同じ並び）。人数 n＝渡された人数。同じ順位を入れた人は、占める順位の点の平均（1,1,3,4 も 1,1,2,3 も同じ扱い）。
 * 合計は小数2桁に丸める（3人が同じ順位だと 17/3 のような値が出る。足す順で誤差が変わると同点を見落とすため）。
 */
export function dartsRankPoints(games: DartsGames[]): number[] {
  const totals = games.map(() => 0);
  for (const { key } of DARTS_GAME_FIELDS) {
    for (const e of computeEventPoints(games.map((g, i) => ({ id: String(i), value: g[key] })), false)) totals[Number(e.id)] += e.points;
  }
  return totals.map((t) => Math.round(t * 100) / 100);
}

/**
 * 3ゲームの卓の points をそろえる。欠席でない全員に3つの順位があれば合計ptを入れ、そろっていなければ points を空に戻す
 *（未申告扱い。欠席を取り消して1人欠けたときも申告待ちに戻る）。欠席者は人数に数えず、points は触らない。
 */
export function withDartsTotals(players: P[]): P[] {
  const here = players.filter((p) => !p.absent);
  const ready = here.length > 0 && here.every((p) => p.dartsGames);
  const totals = ready ? dartsRankPoints(here.map((p) => p.dartsGames!)) : [];
  return players.map((p) => (p.absent ? p : { ...p, points: ready ? totals[here.indexOf(p)] : null }));
}
