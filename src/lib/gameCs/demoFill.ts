/**
 * DEV-ONLY: お試し環境（demo）のCSを1人で最後まで進めるための補完。純関数（Firestore 非依存）・4種目共通。
 * 呼ぶのは申告の3ハンドラだけで、条件は `event.demoDummy && !isProduction()`（本番では呼ばない）。
 * ダミー＝ event.entries の demoDummy が true の人（管理画面の「ダミーで定員まで埋める」）。実在の人の値には触れない。
 *  - fillDummyReports: 同じ卓の実在の人が全員申告し終えたら、未申告のダミーに値を入れる。
 *  - settleDummyMatches: 卓が確定したあと、席のそろった全員ダミーの卓を無くなるまで確定する（実在の人が1人でもいる卓は触らない）。
 */
import { cutsFor, evaluateCsMatch } from "@/lib/gameCsMatch";
import { claimWinner, settleWinner } from "@/lib/gameCsWinnerMatch";
import { afterMatchCompleted, downstreamReported } from "@/lib/mahjongCsBracket";
import type { CsGame } from "@/lib/gameCsRules";
import { MAHJONG_TABLE_TOTAL, type MahjongCsEvent, type MahjongCsMatch, type MahjongCsMatchPlayer, type MahjongCsRound } from "@/types";

type P = MahjongCsMatchPlayer;

export const dummyIds = (event: Pick<MahjongCsEvent, "entries">): Set<string> =>
  new Set((event.entries ?? []).filter((e) => e.demoDummy).map((e) => e.lineUserId));

// 麻雀の順位→持ち点の標準配分（4人で合計100,000点）
const MAHJONG_STD = [40000, 30000, 20000, 10000];
// ダミーの固定の値（席順に下がる）。自分の申告に左右されないので、高い値を入れれば勝ち、低い値を入れれば負ける
const FIXED: Record<Exclude<CsGame, "billiards">, number[]> = {
  mahjong: MAHJONG_STD,
  poker: [12000, 9000, 6000, 4000, 2000, 1000, 500], // 最大8人卓＝ダミーは最大7人
  darts: [500, 400, 300],
};

/** 卓に実在の人（ダミーでない人）がいるか。いる卓は auto でも連鎖でも確定しない。 */
export const hasRealPlayer = (event: Pick<MahjongCsEvent, "entries">, players: P[]): boolean => {
  const dummies = dummyIds(event);
  return players.some((p) => !dummies.has(p.lineUserId));
};

/**
 * 全員ダミーの卓・auto の確定値: 麻雀は席順に標準点、点数の種目は席順に下がる値、ビリヤードは席順の先頭が勝ち。
 * 欠席者は勝たせない: ビリヤードは欠席でない人の先頭が勝ち（全員欠席なら先頭）。
 * 麻雀・点数の種目は欠席者に値を入れない（判定関数が最下位にする）。
 */
export function autoPlayers(game: CsGame, players: P[]): P[] {
  if (game === "billiards") return settleWinner(players, (players.find((p) => !p.absent) ?? players[0]).lineUserId);
  const here = players.filter((p) => !p.absent);
  return players.map((p) => {
    const i = here.indexOf(p);
    if (i < 0) return p;
    return game === "mahjong" ? { ...p, rank: i + 1, points: MAHJONG_STD[i] ?? 0 } : { ...p, points: (here.length - i) * 1000 };
  });
}

/** 同じ卓の補完。欠席でない実在の人が全員申告し終えたときだけ、未申告で欠席でないダミーに値を入れる（判定は呼ぶ側）。 */
export function fillDummyReports(game: CsGame, match: MahjongCsMatch, dummies: Set<string>): MahjongCsMatch {
  const open = (p: P) => !p.absent && (game === "billiards" ? match.claims?.[p.lineUserId] == null : p.points == null);
  const targets = match.players.filter((p) => dummies.has(p.lineUserId) && open(p));
  if (match.status === "completed" || targets.length === 0 || match.players.some((p) => !dummies.has(p.lineUserId) && open(p))) return match;

  if (game === "billiards") {
    // 相手のダミーは、申告した人と同じ勝者を申告する
    const winnerId = Object.values(match.claims ?? {})[0];
    if (winnerId === undefined) return match;
    return targets.reduce((m, p) => {
      const claimed = claimWinner(m, p.lineUserId, winnerId);
      return claimed.ok ? claimed.match : m;
    }, match);
  }

  const used = new Set(match.players.flatMap((p) => (p.points == null ? [] : [p.points])));
  let values: number[] = [];
  if (game === "mahjong" && match.players.every((p) => p.points != null || targets.includes(p))) {
    // 4人とも値が入る卓: 残り（合計100,000点になる分）を重ならないよう配る。d を変えると全部の値が動き、
    // 入っている値と重なる d は高々6つなので、11通り試せば見つかる。
    // ponytail: ダミーが1人だけ（実在3人）のときは値が残り点で決まり、実在の人と同点になりうる。
    // そのときはダミー入りの着順選びで止まるので、同点の人がダミーを欠席にして進める。1人体験では起きない
    const k = targets.length;
    const rest = MAHJONG_TABLE_TOTAL - match.players.reduce((s, p) => s + (p.points ?? 0), 0);
    const base = Math.floor(rest / (k * 100)) * 100;
    for (let d = 1000; d <= 2000; d += 100) {
      const head = Array.from({ length: k - 1 }, (_, i) => base + (k - 1 - i) * d);
      values = [...head, rest - head.reduce((s, x) => s + x, 0)];
      if (!values.some((v) => used.has(v))) break;
    }
  } else {
    // 固定の値。入っている値と重なったら下へずらす（同点にしない）
    const step = game === "mahjong" ? 100 : 1;
    values = targets.map((_, i) => {
      let v = FIXED[game][Math.min(i, FIXED[game].length - 1)];
      while (used.has(v)) v -= step;
      used.add(v);
      return v;
    });
  }
  const valueOf = new Map(targets.map((p, i) => [p.lineUserId, values[i]]));
  return { ...match, players: match.players.map((p) => (valueOf.has(p.lineUserId) ? { ...p, points: valueOf.get(p.lineUserId)! } : p)) };
}

type Done = { rounds: MahjongCsRound[]; status: "running" | "finished"; championId?: string };

/**
 * 卓が確定した直後（done＝ afterMatchCompleted の結果）に、席がそろっていて未確定で全員ダミーの卓を、無くなるまで1卓ずつ確定する。
 * 勝ち上がりは必ず afterMatchCompleted。戻り値も同じ形なので、呼ぶ側の status / championId / podium の計算はそのまま使える。
 * 1回の繰り返しで必ず1卓が確定するので終わる。
 * ponytail: 上流に承認待ちの申請があるかは見ない（demo だけ）。
 */
export function settleDummyMatches(game: CsGame, event: Pick<MahjongCsEvent, "entries" | "entrants">, done: Done): Done {
  const dummies = dummyIds(event);
  for (;;) {
    const { rounds } = done;
    const ready = (m: MahjongCsMatch) => m.status !== "completed" && m.players.length > 0 && m.players.length === (m.seats ?? []).length
      && m.players.every((p) => dummies.has(p.lineUserId)) && !downstreamReported(rounds, m.matchId);
    const ri = rounds.findIndex((r) => r.matches.some(ready));
    if (ri < 0) return done;
    const round = rounds[ri];
    const match = round.matches.find(ready)!;
    const players = autoPlayers(game, match.players);
    if (game === "billiards") {
      match.players = players;
      match.status = "completed";
    } else {
      const ev = evaluateCsMatch(game, players, cutsFor(ri === rounds.length - 1, match.advanceCount ?? round.advanceCount));
      if (ev.status !== "completed") return done;
      match.players = ev.players;
      match.status = ev.status;
    }
    done = afterMatchCompleted(event, rounds, match.matchId);
  }
}
