/**
 * 点数を申告する種目（ポーカー・ダーツ）のCSの1卓の判定。純関数（Firestore 非依存）。
 * 点数が高いほど上位。同点の追加勝負は「境目」をまたぐ同点だけ（2026-11-09 ユーザー決定）:
 *  - 決勝以外: 上位 n 名通過なら n 位と n+1 位の境目だけ（cuts = [n]）
 *  - 決勝: 1-2位・2-3位・3-4位の境目（cuts = [1, 2, 3]）
 * 追加勝負の値は tiebreakPoints[回-1]。また同点なら、その人たちだけ次の回を入れる。
 * 麻雀（新方式）も同じ判定に載せる（evaluateMahjongMatch）: 着順は持ち点の高い順で、同点の人だけが
 * 「同点の人の中での着順」を選ぶ。選んだ着順を追加勝負の値として持つ（小さいほうが上。重なったらその人たちだけ選び直す）。
 */
import { MAHJONG_TABLE_TOTAL, type MahjongCsMatchPlayer } from "@/types";

type P = MahjongCsMatchPlayer;

export function cutsFor(isFinal: boolean, advanceCount: number): number[] {
  return isFinal ? [1, 2, 3] : [advanceCount];
}

export interface ScoreMatchResult {
  status: "reporting" | "tiebreak" | "completed";
  players: P[];
  tiebreakIds: string[];
  tiebreakLevel: Record<string, number>;
}

/** pickRank＝追加勝負の値が「選んだ着順」の種目（麻雀）。小さいほうが上になる。 */
export function evaluateScoreMatch(players: P[], cuts: number[], pickRank = false): ScoreMatchResult {
  if (players.some((x) => x.points == null)) {
    return { status: "reporting", players, tiebreakIds: [], tiebreakLevel: {} };
  }
  // 位置 start（1始まり）から size 人の同点の組が、どれかの境目をまたぐか
  const crosses = (start: number, size: number) => cuts.some((k) => start <= k && k <= start + size - 2);
  const keyAt = (x: P, level: number): number | undefined => {
    if (level === 0) return x.points as number;
    const v = x.tiebreakPoints?.[level - 1];
    return v == null ? undefined : pickRank ? -v : v;
  };
  const out: P[] = [];
  const tiebreakLevel: Record<string, number> = {};

  // group は level-1 までの値がすべて等しい組
  const settle = (group: P[], pos: number, level: number) => {
    if (level > 0 && (group.length === 1 || !crosses(pos, group.length))) {
      for (const x of group) out.push({ ...x, rank: pos });
      return;
    }
    if (group.some((x) => keyAt(x, level) == null)) {
      for (const x of group) {
        tiebreakLevel[x.lineUserId] = level;
        out.push({ ...x, rank: pos });
      }
      return;
    }
    const sorted = [...group].sort((a, b) => (keyAt(b, level) as number) - (keyAt(a, level) as number));
    for (let i = 0; i < sorted.length;) {
      let j = i;
      while (j < sorted.length && keyAt(sorted[j], level) === keyAt(sorted[i], level)) j++;
      settle(sorted.slice(i, j), pos + i, level + 1);
      i = j;
    }
  };
  settle(players, 1, 0);

  const tiebreakIds = Object.keys(tiebreakLevel);
  return tiebreakIds.length > 0
    ? { status: "tiebreak", players: out, tiebreakIds, tiebreakLevel }
    : { status: "completed", players: out, tiebreakIds: [], tiebreakLevel: {} };
}

/**
 * 麻雀（新方式）の1卓の判定。全員そろったら持ち点の高い順に着順を付ける（着順は申告させない）。
 * 4人そろって合計が100,000点でなければ確定せず、申告待ちのまま合計（total）を返す。
 * 同点はどの着順でも、同点の人が着順を選ぶまで確定しない（境目は 1-2・2-3・3-4 のすべて）。
 */
export function evaluateMahjongMatch(players: P[]): ScoreMatchResult & { total?: number } {
  if (players.length === 4 && players.every((x) => x.points != null)) {
    const total = players.reduce((s, x) => s + (x.points as number), 0);
    if (total !== MAHJONG_TABLE_TOTAL) return { status: "reporting", players, tiebreakIds: [], tiebreakLevel: {}, total };
  }
  return evaluateScoreMatch(players, [1, 2, 3], true);
}

/** 種目に合った1卓の判定（公開DTOと申告で同じものを使う）。 */
export function evaluateCsMatch(game: string, players: P[], cuts: number[]): ScoreMatchResult & { total?: number } {
  return game === "mahjong" ? evaluateMahjongMatch(players) : evaluateScoreMatch(players, cuts);
}

/** 同点で着順を選ぶ人が選べる着順（同点の人たちの位置）。対象でなければ空。 */
export function tieRankOptions(result: ScoreMatchResult, lineUserId: string): number[] {
  const level = result.tiebreakLevel[lineUserId];
  const start = result.players.find((x) => x.lineUserId === lineUserId)?.rank;
  if (!level || start == null) return [];
  const size = result.players.filter((x) => result.tiebreakLevel[x.lineUserId] === level && x.rank === start).length;
  return Array.from({ length: size }, (_, i) => start + i);
}

/** 麻雀の合計不一致の案内（申告の応答と画面で同じ文）。 */
export const mahjongTotalMessage = (total: number) =>
  `合計が ${total.toLocaleString("en-US")} 点です。10万点になるよう入れ直してください`;

/** level 回目（1始まり）の追加勝負の値を入れる。それより後の回は捨てる（入れ直し）。 */
export function withTiebreak(players: P[], lineUserId: string, level: number, value: number): P[] {
  return players.map((x) => {
    if (x.lineUserId !== lineUserId) return x;
    const tiebreakPoints = (x.tiebreakPoints ?? []).slice(0, level - 1);
    tiebreakPoints[level - 1] = value;
    return { ...x, tiebreakPoints };
  });
}

export function podiumOf(players: P[]): { gold: string | null; silver: string | null; bronze: string | null } {
  const sorted = [...players].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return {
    gold: sorted[0]?.lineUserId ?? null,
    silver: sorted[1]?.lineUserId ?? null,
    bronze: sorted.length >= 3 ? sorted[2].lineUserId : null,
  };
}

/** 旧形式（capacity なし）の選手の値。ポーカーは chips、ダーツは score に入っている。表示だけに使う。 */
export function legacyPoints(p: object): number | undefined {
  const legacy = p as { chips?: number | null; score?: number | null };
  return legacy.chips ?? legacy.score ?? undefined;
}
