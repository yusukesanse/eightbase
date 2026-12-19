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
import { hanchanMismatch, hanchanRentai, sumOf } from "@/lib/gameCs/mahjongHanchan";

type P = MahjongCsMatchPlayer;

/** 同点を解消する境目。splits＝行き先が複数ある卓の着順の切れ目（match.advanceCuts。1・2位→決勝、3位→別の卓 なら [2]） */
export function cutsFor(isFinal: boolean, advanceCount: number, splits: number[] = []): number[] {
  return isFinal ? [1, 2, 3] : [...splits, advanceCount];
}

export interface ScoreMatchResult {
  status: "reporting" | "tiebreak" | "completed";
  players: P[];
  tiebreakIds: string[];
  tiebreakLevel: Record<string, number>;
}

/** 追加勝負の値を捨てた選手（持ち点を書き直した・卓が申告待ちに戻った）。 */
export function dropTiebreak(p: P): P {
  const { tiebreakPoints: _tiebreakPoints, ...rest } = p;
  return rest;
}

/**
 * pickRank＝追加勝負の値が「選んだ着順」の種目（麻雀）。選んだ着順が選べる着順（同点の人たちの位置）と
 * ぴったり一致したときだけ確定し、重なり・抜けがあれば同点の全員が次の回で選び直す（番号を詰めない）。
 * 欠席者: 見ている値（持ち点・その回の追加勝負の値）が無い欠席者は、その組の最後に席順で並べ、残りの人だけで決める。
 *  - 持ち点の無い欠席者（来なかった人）は卓の最下位。
 *  - 追加勝負の値を出さずに帰って欠席にされた人は、同点の組の中で最下位。
 */
export function evaluateScoreMatch(all: P[], cuts: number[], pickRank = false): ScoreMatchResult {
  if (all.some((x) => !x.absent && x.points == null)) {
    // 申告待ちに戻った卓は追加勝負の値を捨てる（顔ぶれの変わった同点に古い値を効かせない）
    return { status: "reporting", players: all.map(dropTiebreak), tiebreakIds: [], tiebreakLevel: {} };
  }
  // 位置 start（1始まり）から size 人の同点の組が、どれかの境目をまたぐか
  const crosses = (start: number, size: number) => cuts.some((k) => start <= k && k <= start + size - 2);
  const keyAt = (x: P, level: number): number | null | undefined =>
    (level === 0 ? x.points : x.tiebreakPoints?.[level - 1]);
  const out: P[] = [];
  const tiebreakLevel: Record<string, number> = {};

  // group は level-1 までの値がすべて等しい組
  const settle = (group: P[], pos: number, level: number) => {
    if (level > 0 && (group.length === 1 || !crosses(pos, group.length))) {
      for (const x of group) out.push({ ...x, rank: pos });
      return;
    }
    const away = group.filter((x) => x.absent && keyAt(x, level) == null);
    if (away.length > 0) {
      const here = group.filter((x) => !away.includes(x));
      if (here.length > 0) settle(here, pos, level);
      away.forEach((x, i) => out.push({ ...x, rank: pos + here.length + i }));
      return;
    }
    if (group.some((x) => keyAt(x, level) == null)) {
      for (const x of group) {
        tiebreakLevel[x.lineUserId] = level;
        out.push({ ...x, rank: pos });
      }
      return;
    }
    if (pickRank && level > 0) {
      const byPick = [...group].sort((a, b) => (keyAt(a, level) as number) - (keyAt(b, level) as number));
      if (byPick.some((x, i) => keyAt(x, level) !== pos + i)) settle(group, pos, level + 1);
      else byPick.forEach((x, i) => out.push({ ...x, rank: pos + i }));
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
  settle(all, 1, 0);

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
export function evaluateMahjongMatch(players: P[]): ScoreMatchResult & { total?: number; hanchan?: number } {
  // 半荘が複数の卓（誰かが半荘ごとの持ち点を持つ）は別の判定
  const n = Math.max(0, ...players.map((x) => x.hanchanPoints?.length ?? 0));
  if (n > 0) return evaluateHanchanMatch(players, n);
  // 欠席者がいる卓は合計を確かめない（欠席者は持ち点なしの最下位。points が空なのでここを通らない）
  if (players.length === 4 && players.every((x) => x.points != null)) {
    const total = players.reduce((s, x) => s + (x.points as number), 0);
    if (total !== MAHJONG_TABLE_TOTAL) return { status: "reporting", players: players.map(dropTiebreak), tiebreakIds: [], tiebreakLevel: {}, total };
  }
  return evaluateScoreMatch(players, [1, 2, 3], true);
}

/**
 * 半荘が複数の卓の判定（src/lib/gameCs/mahjongHanchan.ts）。申告した人の points は持ち点の合計。
 * 4人とも値があれば半荘ごとに合計100,000点を確かめ、合わなければ申告待ちのまま、その半荘（hanchan・1始まり）と合計（total）を返す。
 * 順位は 合計 → 連対数 → 着順決め。合計は100点単位・連対数は4以下なので「合計＋連対数」を1つの値にして今の判定に通し、返す前に合計へ戻す。
 * 値が points だけの人（半荘ごとの値が無い・個数が違う）がいる卓は確定させない。
 */
function evaluateHanchanMatch(players: P[], n: number): ScoreMatchResult & { total?: number; hanchan?: number } {
  const waiting = (extra: { total?: number; hanchan?: number } = {}) =>
    ({ status: "reporting" as const, players: players.map(dropTiebreak), tiebreakIds: [], tiebreakLevel: {}, ...extra });
  if (players.some((x) => (x.points != null ? x.hanchanPoints?.length !== n : !x.absent))) return waiting();
  const lists = players.map((x) => (x.points != null ? x.hanchanPoints : undefined));
  if (players.length === 4 && lists.every((l) => l)) {
    const bad = hanchanMismatch(lists as number[][]);
    if (bad) return waiting({ total: bad.total, hanchan: bad.index });
  }
  const rentai = hanchanRentai(lists);
  const ev = evaluateScoreMatch(players.map((x, i) => (lists[i] ? { ...x, points: sumOf(lists[i]!) + rentai[i] } : x)), [1, 2, 3], true);
  return { ...ev, players: ev.players.map((x) => (x.points != null && x.hanchanPoints ? { ...x, points: sumOf(x.hanchanPoints) } : x)) };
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
export const mahjongTotalMessage = (total: number, hanchan?: number) =>
  `${hanchan ? `第${hanchan}半荘の` : ""}合計が ${total.toLocaleString("en-US")} 点です。10万点になるよう入れ直してください`;

/** level 回目（1始まり）の追加勝負の値を入れる。それより後の回は捨てる（入れ直し）。 */
export function withTiebreak(players: P[], lineUserId: string, level: number, value: number): P[] {
  return players.map((x) => {
    if (x.lineUserId !== lineUserId) return x;
    const tiebreakPoints = (x.tiebreakPoints ?? []).slice(0, level - 1);
    tiebreakPoints[level - 1] = value;
    return { ...x, tiebreakPoints };
  });
}

/** 自分の持ち点を入れる（書き直す）。その人の欠席と、前に出した追加勝負の値は消える。 */
export function withPoints(p: P, points: number): P {
  return { ...dropTiebreak(present(p)), points };
}

/**
 * 持ち点の無い欠席者（来なかった人）が遅れて来て持ち点を入れる（確定前の申告・承認された申請）。
 * 顔ぶれが変わるのは「その人と同じ持ち点の組」だけなので、その組の追加勝負の値だけ捨ててやり直す。
 * ほかの組の値は残す（決着済みの同点を開き直さない。開き直せると、戻る人と組んで着順を取り直せる）。
 */
export function rejoin(players: P[], lineUserId: string, points: number): P[] {
  return players.map((x) => (x.lineUserId === lineUserId ? withPoints(x, points) : x.points === points ? dropTiebreak(x) : x));
}

/**
 * 「その人は今出すべきものを出し終えているか」（点数の種目）。持ち点があり、追加勝負の対象なら今の回の値も出している。
 * 欠席にできるのは出し終えていない人だけで、押せるのは出し終えた人だけ（markAbsent の reported に渡す）。
 */
export function reportedIn(result: ScoreMatchResult): (p: P) => boolean {
  return (p) => {
    const level = result.tiebreakLevel[p.lineUserId];
    return p.points != null && (!level || p.tiebreakPoints?.[level - 1] != null);
  };
}

/** 決勝卓の着順から金銀銅を出す。欠席者は表彰しない（その順位は null）。 */
export function podiumOf(players: P[]): { gold: string | null; silver: string | null; bronze: string | null } {
  const sorted = [...players].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const at = (i: number) => (sorted[i] && !sorted[i].absent ? sorted[i].lineUserId : null);
  return { gold: at(0), silver: at(1), bronze: at(2) };
}

// ─── 欠席（4種目共通） ───

/** 欠席の印を外した選手（本人が申告した・取り消した・管理者が結果を入れた）。 */
export function present(p: P): P {
  const { absent: _absent, absentBy: _absentBy, ...rest } = p;
  return rest;
}

/** 管理者が欠席のまま確定するときの選手（値なし）。すでに欠席の人は、誰が欠席にしたかを残す。 */
export function asAbsent(p: P, by: string): P {
  return { ...dropTiebreak(p), points: null, rank: null, absent: true, absentBy: p.absentBy ?? by };
}

/**
 * 欠席にする相手。画面は他人の lineUserId を持たない（公開DTOが落としている）ので、卓の中の並び位置（targetIndex）でも指せる。
 * 並びが変わるのは卓の状態が変わったときだけで、それは申告と同じ expectedStatus の照合で弾く。
 */
export function absentTargetId(players: P[], body: { targetUserId?: unknown; targetIndex?: unknown } | null): string | undefined {
  if (typeof body?.targetUserId === "string") return body.targetUserId;
  return typeof body?.targetIndex === "number" ? players[body.targetIndex]?.lineUserId : undefined;
}

export type AbsentResult = { ok: true; players: P[] } | { ok: false; status: 400 | 403 | 409; error: string };

/**
 * 追加勝負（麻雀は着順選び）で「同じ同点の組」か。評価結果で回番号と順位が同じ人どうし。
 * 追加勝負の途中に欠席にできるのは同じ組の人だけ（markAbsent の extra.sameGroup に渡す）。
 */
export function sameTieGroup(result: ScoreMatchResult): (a: P, b: P) => boolean {
  const rank = (p: P) => result.players.find((x) => x.lineUserId === p.lineUserId)?.rank;
  const level = (p: P) => result.tiebreakLevel[p.lineUserId];
  return (a, b) => !!level(a) && level(a) === level(b) && rank(a) === rank(b);
}

/**
 * 同卓の人が targetId を欠席にする／欠席を取り消す。卓が未確定・席がそろっていることは呼ぶ側で確かめる。
 * - 欠席にする: 押す人は卓にいて欠席でない。mustReport の種目は押す人が自分の結果を申告済み。対象は同じ卓の別人で、まだ申告していない人。
 *   欠席から戻った人（extra.returnedIds）はこの卓で押せない。
 *   承認でやり直した卓（extra.redoApproved）は、承認した人が戻った人を欠席にすることだけできる（承認していない同点の人が、承認した人を追い出せないように）。追加勝負の途中は、同じ同点の組（extra.sameGroup）の人だけ押せる。
 * - 取り消す: 同卓の別の人だけ。追加勝負の途中（tiebreak）は取り消せない（外すと、出ている追加勝負の値を残したまま持ち点を書き直せる）。
 *   本人は取り消せない（自分の結果を申告すれば欠席が外れる。確定済みの卓は申請と承認）。
 * reported は「その人が自分の結果を申告済みか」（点数の種目は points、勝者を申告する種目は claims）。
 */
export function markAbsent(
  players: P[], actorId: string, targetId: string | undefined, absent: boolean,
  reported: (p: P) => boolean, mustReport: boolean, tiebreak = false,
  extra: { returnedIds?: string[]; redoApproved?: { lineUserId: string; by: string[] }; sameGroup?: (a: P, b: P) => boolean } = {},
): AbsentResult {
  const actor = players.find((x) => x.lineUserId === actorId);
  const target = players.find((x) => x.lineUserId === targetId);
  if (!actor) return { ok: false, status: 403, error: "自分が参加していない卓は操作できません" };
  if (!target) return { ok: false, status: 400, error: "欠席にする人が同じ卓にいません" };
  if (!absent) {
    if (!target.absent) return { ok: false, status: 409, error: "この人は欠席になっていません" };
    if (target === actor) return { ok: false, status: 409, error: "自分の欠席は取り消せません。自分の結果を申告すると欠席が外れます" };
    if (tiebreak) return { ok: false, status: 409, error: "同点の決着がつくまで取り消せません。本人が申告すると欠席が外れます" };
    return { ok: true, players: players.map((x) => (x === target ? present(x) : x)) };
  }
  if (target === actor) return { ok: false, status: 400, error: "自分を欠席にはできません" };
  if (actor.absent) return { ok: false, status: 409, error: "欠席の人は操作できません。先に自分の結果を申告してください" };
  if (extra.redoApproved && !(extra.redoApproved.by.includes(actorId) && targetId === extra.redoApproved.lineUserId)) {
    return { ok: false, status: 409, error: "承認でやり直した卓では、承認した人が、戻った人を欠席にすることだけできます" };
  }
  if (extra.returnedIds?.includes(actorId)) return { ok: false, status: 409, error: "欠席から戻った人は、この卓でほかの人を欠席にできません" };
  if (mustReport && !reported(actor)) return { ok: false, status: 409, error: "自分の結果を申告してから操作してください" };
  if (reported(target)) return { ok: false, status: 409, error: "申告済みの人は欠席にできません" };
  if (target.absent) return { ok: false, status: 409, error: "この人はすでに欠席になっています" };
  if (tiebreak && extra.sameGroup && !extra.sameGroup(actor, target)) return { ok: false, status: 409, error: "同点の相手だけ欠席にできます" };
  return { ok: true, players: players.map((x) => (x === target ? { ...x, absent: true, absentBy: actorId } : x)) };
}

/** 旧形式（capacity なし）の選手の値。ポーカーは chips、ダーツは score に入っている。表示だけに使う。 */
export function legacyPoints(p: object): number | undefined {
  const legacy = p as { chips?: number | null; score?: number | null };
  return legacy.chips ?? legacy.score ?? undefined;
}
