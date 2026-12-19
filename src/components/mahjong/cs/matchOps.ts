/**
 * CS の卓で「いま何ができるか」の判定（純関数）。今の卓カード（MatchCard）と新しい画面が同じ関数を使う。
 * 条件を画面ごとに書き写さないこと（片方だけ直すと、押せるのにサーバーが 409 を返す画面ができる）。
 */
import type { GameCsRules } from "@/lib/gameCsRules";
import type { PubCsMatch, PubCsPlayer, PubCsRound } from "./types";

export const isDone = (m: PubCsMatch) => m.status === "completed";
export const byRank = (players: PubCsPlayer[]) => [...players].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));

/** 通過人数。旧方式と決勝は 1。 */
export function passCountOf(match: PubCsMatch, round: PubCsRound, manual: boolean) {
  return manual && round.type !== "final" ? match.advanceCount ?? round.advanceCount : 1;
}
/** 次のラウンド。3位決定戦（ビリヤードだけ）は勝ち上がりの先ではないので飛ばす。 */
export function nextRoundOf(rounds: PubCsRound[], index: number) {
  return rounds.slice(index + 1).find((r) => r.type !== "third");
}
/** 「1位が決勝へ」「上位2名が準決勝へ」「1位が優勝」。winner＝勝者を申告する種目は「勝者が決勝へ」「勝者が3位」「勝者が優勝」。 */
export function advanceText(count: number, next: PubCsRound | undefined, final: boolean, winner = false, third = false) {
  if (winner) return third ? "勝者が3位" : final || !next ? "勝者が優勝" : `勝者が${next.label}へ`;
  if (final || !next) return "1位が優勝";
  return count > 1 ? `上位${count}名が${next.label}へ` : `1位が${next.label}へ`;
}

/** 行き先が複数ある卓: 「1・2位→決勝卓／3位→準決勝B卓」。合計人数で「上位3名が…へ」とは言わない。 */
export function splitAdvanceText(advanceTo: NonNullable<PubCsMatch["advanceTo"]>) {
  return advanceTo.map((a) => `${Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i).join("・")}位→${a.label}`).join("／");
}

export interface MatchOpsInput {
  match: PubCsMatch;
  round: PubCsRound;
  next: PubCsRound | undefined;
  manual: boolean;
  rules: GameCsRules;
  running: boolean;
  /** 自分の卓として操作を出す場所か（欠席にする／取り消す・「来ていた」申請）。一覧の中の卓は false */
  own: boolean;
  /** 同じ卓が別の場所（あなたの卓）に出ているので、こちらでは申告まわりを省く */
  hideReport?: boolean;
}

export function matchOps({ match, round, next, manual, rules, running, own, hideReport = false }: MatchOpsInput) {
  const done = isDone(match);
  const pendingSeats = manual ? match.pendingSeats ?? [] : [];
  // 席が埋まった卓だけ申告できる（麻雀は4人固定、ポーカーは minSeats 以上）。旧形式は麻雀だけ申告できる。
  // 前の卓の「来ていた」申請が承認待ちの間は申告できない（サーバーも 409。欠席の操作も一緒に止める）
  const waitingRedo = manual && !done && match.waitingUpstreamRedo === true;
  const canReport = manual
    ? running && match.players.length >= rules.minSeats && pendingSeats.length === 0 && !waitingRedo
    : rules.game === "mahjong";
  const me = match.players.find((p) => p.isMe);
  const iAmIn = me != null;
  const tiebreak = match.status === "tiebreak";
  const winner = rules.report === "winner";
  // 追加勝負の途中は、今の回の値まで出して「申告済み」
  const reported = (p: PubCsPlayer) => (winner ? p.claimed === true : (p.points != null || p.games != null) && !p.tiebreakPending);
  // 欠席の操作は、申告できる自分の卓だけ。欠席にできるのは未申告の人で、点数の種目は自分が申告済みのとき（サーバーも同じ条件で確かめる）
  const canAbsent = own && !done && iAmIn && canReport && running;
  // 追加勝負の途中は、同じ同点の組で今の回を出し終えた人だけ（組の外の人は押せない）
  const canMark = canAbsent && !me.absent && (winner || reported(me)) && (!tiebreak || match.tiebreakMine === true);
  // 欠席にされた本人。確定済みの卓は「来ていた」と申請して、同卓の人に承認してもらう（canRedo）。
  // 未確定の卓は自分の結果を申告すれば欠席が外れる: 持ち点が無ければ持ち点、追加勝負の値を出さずに欠席にされた人（持ち点あり）は追加勝負の値
  const redo = own && done && match.canRedo === true;
  const absentPick = me?.absent === true && tiebreak && !winner && me.points != null;
  const meAbsent = me?.absent === true && !absentPick && (redo || (!hideReport && !done && canReport));
  // 確定済みの卓で持ち点が残っている人は、値を添えずに申請する（勝者を申告する種目は確定時に points が入るので見ない）
  // 麻雀の半荘が複数の卓も値を添えない（承認されたら半荘ごとの持ち点を入れる。サーバーも値を受け取らない）
  const redoNoValue = redo && !winner && (me?.points != null || (match.hanchanCount ?? 1) > 1);
  const third = round.type === "third";
  const final = round.type === "final" || !next;
  const passCount = passCountOf(match, round, manual);
  return {
    done, pendingSeats, waitingRedo, canReport, me, iAmIn, tiebreak, winner, reported, canAbsent, canMark, redo, absentPick, meAbsent, redoNoValue,
    // 麻雀の tiebreak は「同点の人が着順を選ぶ」（追加の勝負はしない）
    pickRank: rules.game === "mahjong",
    disputed: match.status === "disputed",
    third, final, passCount,
    advance: match.advanceTo?.length ? splitAdvanceText(match.advanceTo) : advanceText(passCount, next, final, winner, third),
    /** 行き先が着順で分かれる卓か（advance がそのまま行き先の全文） */
    split: !!match.advanceTo?.length,
    /** 同卓の人の行に出す欠席の操作。mark＝欠席にする（確認をはさむ）・clear＝取り消す。自分の行と操作できない人は null */
    absentAction(p: PubCsPlayer): "mark" | "clear" | null {
      if (!canAbsent || p.isMe) return null;
      // 追加勝負の途中は同卓の人は取り消せない（サーバーが 409）
      if (p.absent) return tiebreak ? null : "clear";
      return canMark && !reported(p) ? "mark" : null;
    },
  };
}
export type MatchOps = ReturnType<typeof matchOps>;

/** 選手の行の補足（欠席・申告済み・次のラウンドへ進出 など）。確定前は申告の状態、確定後は結果を出す。 */
export function playerSub(p: PubCsPlayer, o: { tiebreakLabel: string; done: boolean; advanced: boolean; final: boolean; winner: boolean; third: boolean; toThird: boolean }) {
  // 勝者を申告する種目は確定まで points が空なので、申告済みかは claimed で見る
  // ダーツの3ゲームの卓は全員そろうまで points が空なので、3ゲームの値があれば申告済み
  const reported = o.winner ? p.claimed === true : p.points != null || p.games != null;
  const sub = p.absent ? "欠席" : o.done
    ? o.advanced ? (o.third ? "3位" : o.final && p.rank === 1 ? "優勝" : "次のラウンドへ進出") : o.toThird ? "3位決定戦へ" : null
    : p.tied ? `同点・${o.tiebreakLabel}` : reported ? "申告済み" : "まだ申告していません";
  return { sub, reported };
}

type Placed = { displayName: string; pictureUrl?: string } | null;
/** podium（ポーカー）があればその金銀銅を1〜3位の選手として並べ、点数は決勝卓から着順で引く（決勝の1〜3位は必ず別順位）。無ければ決勝卓の着順のまま。 */
export function podiumPlayers(podium: { gold: Placed; silver: Placed; bronze: Placed } | null | undefined, finalPlayers: PubCsPlayer[]): PubCsPlayer[] {
  // 欠席者は表彰しない（欠席者は必ず出席者の後ろの順位なので、除いても順位は詰まらない）
  if (!podium) return byRank(finalPlayers.filter((p) => !p.absent));
  return [podium.gold, podium.silver, podium.bronze].flatMap((p, i) => {
    if (!p) return [];
    const onTable = finalPlayers.find((x) => x.rank === i + 1);
    return [{ displayName: p.displayName, pictureUrl: p.pictureUrl ?? onTable?.pictureUrl, points: onTable?.points ?? null,
      rank: i + 1, seed: onTable?.seed ?? false, isMe: onTable?.isMe ?? false }];
  });
}

/**
 * 表彰台に出す人。1位は champion を優先する。
 * places: その大会にある順位の数（決勝卓の人数。3位決定戦があれば3）。ある順位が欠席で空いたときだけ「該当なし」（undefined）を出す。
 */
export function podiumSlots(champ: Placed, players: PubCsPlayer[], places: number) {
  const first = players.find((p) => p.rank === 1);
  const winner = champ ?? first;
  if (!winner) return null;
  const minor = [2, 3].filter((rank) => rank <= places || players.some((p) => p.rank === rank))
    .map((rank) => players.find((p) => p.rank === rank));
  // 決勝の点数は、決勝卓の1位と優勝者が同じ人のときだけ出す
  return { winner, minor, firstPoints: first?.points != null && first.displayName === winner.displayName ? first.points : null };
}
