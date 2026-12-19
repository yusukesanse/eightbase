/**
 * CS当日の「欠席」（同卓の人が、来ない人を欠席にする／取り消す）の監査ログ。4種目の申告ルートで共用する。
 * 欠席そのものの判定は純関数（src/lib/gameCsMatch.ts の markAbsent）。確定済みの卓のやり直し（申請と承認）もここ。申告と同じ PATCH に { action: "absent", targetUserId | targetIndex, absent } で送る。
 */
import { writeAuditLog } from "@/lib/auditLog";
import { todayJst } from "@/lib/date";
import { downstreamReported, hasNextMatch, reopenMatch } from "@/lib/mahjongCsBracket";
import { cutsFor, evaluateCsMatch, present, rejoin } from "@/lib/gameCsMatch";
import type { GameCsRules } from "@/lib/gameCsRules";
import { MAHJONG_TABLE_TOTAL, type MahjongCsEvent, type MahjongCsMatch, type MahjongCsRound } from "@/types";

/**
 * 確定済みの卓をやり直せない理由（やり直せるなら null）。
 * 行き先のある卓は次の卓に申告が入るまで。行き先の無い卓（決勝・3位決定戦）は開催日の当日中（JST）まで。
 */
export function absenteeRedoBlocked(event: Pick<MahjongCsEvent, "eventDate">, rounds: MahjongCsRound[], matchId: string): string | null {
  if (downstreamReported(rounds, matchId)) return "次の卓が始まっているため直せません。管理者に連絡してください";
  // 本番は TZ=UTC。JST の暦日の文字列どうしで比べる
  if (!hasNextMatch(rounds, matchId) && todayJst() > event.eventDate) return "開催日を過ぎたため直せません。管理者に連絡してください";
  return null;
}

/** 申請の承認待ちで次の卓の申告を止めるときの案内（3系統の申告APIで共通）。 */
export const WAITING_UPSTREAM_REDO = "前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。";

/**
 * この卓へ勝ち上がりが入る前の卓（札の出どころ）に、承認待ちの「来ていた」申請があるか。
 * ある間は、この卓の申告を止める（先に結果が入ると、申請を承認できなくなる）。
 * もう承認できない申請（この卓に結果が入っている等）は数えない。数えると、取り下げも却下もできないままこの卓が止まり続ける。
 * 前の卓が未確定ならこの卓の席は埋まらないので、見るのは直前の卓だけでよい。
 */
export function waitingUpstreamRedo(event: Pick<MahjongCsEvent, "eventDate">, rounds: MahjongCsRound[], match: MahjongCsMatch): boolean {
  const sources = new Set((match.seats ?? []).flatMap((s) => (s?.kind === "ticket" ? [s.fromMatchId] : [])));
  return rounds.some((r) => r.matches.some((m) => sources.has(m.matchId) && m.redoRequest != null
    && !absenteeRedoBlocked(event, rounds, m.matchId)));
}

export type RedoAction = "redoRequest" | "redoWithdraw" | "redoApprove" | "redoReject";
export const isRedoAction = (a: unknown): a is RedoAction =>
  a === "redoRequest" || a === "redoWithdraw" || a === "redoApprove" || a === "redoReject";
type RedoRequest = NonNullable<MahjongCsMatch["redoRequest"]>;

/** 欠席にされた本人が申請できるか（申請がまだ無いことは見ない）。申請の受付と公開DTOで同じ判定を使う。 */
export function redoRequestBlocked(
  event: Pick<MahjongCsEvent, "eventDate">, rounds: MahjongCsRound[], match: MahjongCsMatch, userId: string,
): string | null {
  const me = match.players.find((p) => p.lineUserId === userId);
  if (match.status !== "completed" || !me?.absent) return "欠席で確定した卓だけ申請できます";
  if (me.absentBy === "admin") return "管理者が欠席にしたため申請できません。管理者に連絡してください";
  // 却下された人は同じ卓に申請し直せない（申請中は次の卓の申告が止まるので、繰り返すと進行を止め続けられる）。取り下げは数えない
  if (match.redoRejectedIds?.includes(userId)) return "この卓の申請は却下されました。管理者に連絡してください";
  if (!match.players.some((p) => !p.absent)) return "承認できる同卓の人がいません。管理者に連絡してください";
  return absenteeRedoBlocked(event, rounds, match.matchId);
}

/** 申請の値を卓に入れる（点数の種目・麻雀）。持ち点のある人（追加勝負を出さずに欠席にされた）は、持ち点をそのままに欠席だけ外す。 */
export function withRedoValue(players: MahjongCsMatch["players"], request: RedoRequest): MahjongCsMatch["players"] {
  return request.points !== undefined
    ? rejoin(players, request.lineUserId, request.points)
    : players.map((p) => (p.lineUserId === request.lineUserId ? present(p) : p));
}

/** どの卓の申請か（種目・決勝か・通過人数）。承認できる人を決めるのに使う。 */
/** splits＝行き先が複数ある卓の着順の切れ目（match.advanceCuts。麻雀だけ） */
export interface RedoContext { rules: GameCsRules; isFinal: boolean; advance: number; splits?: number[] }

/**
 * 申請を承認できる人（ユーザー決定）。申請の値を入れた結果を先に計算し（純関数・読み取りなし）、
 * 勝ち上がりから外れる人（決勝は表彰の順位が下がる人。境目の同点で外れうる人も含む）がいれば、**その人たち全員**の承認が要る（all）。
 * 外れる人がいなければ、欠席でない同卓者の誰か1人でよい。外れる人が欠席で承認できないときは申請を受け付けない（error）。
 * ビリヤードは相手だけ。申請時・承認時・公開DTOで同じ判定を使う。
 */
export function redoApprovers(ctx: RedoContext, match: MahjongCsMatch, request: RedoRequest): { ids: string[]; all: boolean } | { error: string } {
  const others = match.players.filter((p) => p.lineUserId !== request.lineUserId);
  const anyone = others.filter((p) => !p.absent).map((p) => p.lineUserId);
  const none = { error: "承認できる同卓の人がいません。管理者に連絡してください" };
  if (ctx.rules.report === "winner") return anyone.length > 0 ? { ids: anyone, all: false } : none;
  const after = evaluateCsMatch(ctx.rules.game, withRedoValue(match.players, request), cutsFor(ctx.isFinal, ctx.advance, ctx.splits));
  // 申請を入れたあとに、その人が落ちうる一番下の順位（同点の組にいれば組の最後）
  const worst = (id: string) => {
    const rank = after.players.find((p) => p.lineUserId === id)?.rank ?? Infinity;
    const level = after.tiebreakLevel[id];
    const size = level ? after.players.filter((p) => after.tiebreakLevel[p.lineUserId] === level && p.rank === rank).length : 1;
    return after.status === "reporting" ? Infinity : rank + size - 1;
  };
  const affected = others.filter((p) => p.rank != null
    // 欠席の人（欠席のまま通過している人・決勝で表彰に載らない人）は、外れる人に数えない
    && !p.absent && (ctx.isFinal ? p.rank <= 3 && worst(p.lineUserId) > p.rank : [...(ctx.splits ?? []), ctx.advance].some((cut) => p.rank! <= cut && worst(p.lineUserId) > cut)));
  if (affected.length > 0) return { ids: affected.map((p) => p.lineUserId), all: true };
  return anyone.length > 0 ? { ids: anyone, all: false } : none;
}

/**
 * 確定済みの卓のやり直し＝申請と承認（4種目の申告ルートで共用。rounds を書き換える）。
 * 1人の入力だけでは確定済みの結果を動かさない: 申請・取り下げ・却下は match.redoRequest を書くだけで、卓・勝ち上がり・優勝・表彰に触れない。
 * 承認できる人は redoApprovers（結果で外れる人がいればその全員。1人目の承認は approvedBy に残すだけで卓は動かない）。
 * 承認がそろったら条件（行き先に申告なし・期限）を確かめ直し、卓を申告待ちに戻して次の卓へ入れた人を席から外す（reopenMatch）。
 * 申請の値を入れて評価し直すのは呼ぶ側（approved を受け取って続ける。点数の種目は withRedoValue）。
 * 承認・却下は、画面で見ていた申請の requestedAt を付ける（確認している間に差し替えられた値を承認させない）。
 * 承認でやり直した卓では、承認した人が戻った人を欠席にすることだけできる（match.redoApproved。管理者が直すまで残る）。
 */
export function applyRedo(
  event: Pick<MahjongCsEvent, "entrants" | "eventDate">, rounds: MahjongCsRound[], match: MahjongCsMatch, userId: string,
  action: RedoAction, value: { points?: number; claim?: string }, requestedAt: unknown, now: string, ctx: RedoContext,
): { status: 400 | 403 | 409; error: string } | { status: 200; request: RedoRequest; approved: boolean } {
  const me = match.players.find((p) => p.lineUserId === userId);
  if (!me) return { status: 403, error: "自分が参加していない卓は操作できません" };
  const request = match.redoRequest;
  if (action === "redoRequest") {
    const blocked = redoRequestBlocked(event, rounds, match, userId);
    if (blocked) return { status: 409, error: blocked };
    if (request && request.lineUserId !== userId) return { status: 409, error: "この卓にはすでに申請があります" };
    // 追加勝負の値を出さずに欠席にされた人は持ち点が残っているので、値は要らない（承認されたら追加勝負に戻る）
    // 麻雀の半荘が複数の卓も値は要らない（1つの数では入れられない。承認されたら本人が半荘ごとの持ち点を入れる）。送られても使わない
    const needsValue = value.claim === undefined && me.points == null && (match.hanchanCount ?? 1) === 1;
    if (needsValue && value.points === undefined) return { status: 400, error: "自分の結果を入力してください" };
    const next: RedoRequest = {
      lineUserId: userId, requestedAt: now,
      ...(value.claim !== undefined ? { claim: value.claim } : needsValue ? { points: value.points } : {}),
    };
    // 麻雀: ほかの3人の持ち点がそろっている卓は、合わせて10万点になる値だけ受け付ける（ほかにも欠席者がいれば確かめられないので見ない）
    const rest = match.players.filter((p) => p !== me);
    if (ctx.rules.game === "mahjong" && next.points !== undefined && match.players.length === 4 && rest.every((p) => p.points != null)
      && rest.reduce((sum, p) => sum + (p.points as number), next.points) !== MAHJONG_TABLE_TOTAL) {
      return { status: 409, error: "ほかの3人の持ち点と合わせて10万点になりません。持ち点を確かめてください" };
    }
    const approvers = redoApprovers(ctx, match, next);
    if ("error" in approvers) return { status: 409, error: approvers.error };
    match.redoRequest = next;
    return { status: 200, request: next, approved: false };
  }
  if (!request) return { status: 409, error: "申請がありません。画面を更新してください" };
  if (action === "redoWithdraw") {
    if (request.lineUserId !== userId) return { status: 403, error: "取り下げられるのは申請した本人だけです" };
    delete match.redoRequest;
    return { status: 200, request, approved: false };
  }
  const approvers = redoApprovers(ctx, match, request);
  if ("error" in approvers) return { status: 409, error: approvers.error };
  if (!approvers.ids.includes(userId)) {
    return { status: 403, error: "承認・却下できるのは、この申請で結果が変わる人（いなければ欠席でなかった同卓の人）だけです" };
  }
  if (requestedAt !== request.requestedAt) return { status: 409, error: "申請の内容が変わりました。画面を更新してください" };
  if (action === "redoReject") {
    delete match.redoRequest;
    match.redoRejectedIds = [...new Set([...(match.redoRejectedIds ?? []), request.lineUserId])];
    return { status: 200, request, approved: false };
  }
  // 承認は、申請のときと同じ条件を確かめ直してから（拒否するときは何も書き換えない）
  const blocked = redoRequestBlocked(event, rounds, match, request.lineUserId);
  if (blocked) return { status: 409, error: blocked };
  const approvedBy = approvers.all ? [...new Set([...(request.approvedBy ?? []), userId])] : [userId];
  const done: RedoRequest = approvers.all ? { ...request, approvedBy } : request;
  if (approvers.all && !approvers.ids.every((id) => approvedBy.includes(id))) {
    // 全員の承認がそろうまでは、承認した人を残すだけ（卓は動かさない）
    match.redoRequest = done;
    return { status: 200, request: done, approved: false };
  }
  delete match.redoRequest;
  reopenMatch(rounds, match.matchId, event.entrants ?? []);
  match.status = "reporting";
  match.redoApproved = { lineUserId: request.lineUserId, by: approvedBy };
  return { status: 200, request: done, approved: true };
}

/** 申請・取り下げ・承認・却下を残す。actor は操作した人、target は申請した人。meta に申請の値。 */
export function writeRedoAudit(
  rules: GameCsRules, actor: string, csEventId: string, matchId: string, action: RedoAction, request: RedoRequest,
): Promise<void> {
  return writeAuditLog({
    eventType: action === "redoApprove" ? "cs.absentRedoApproved" : action === "redoReject" ? "cs.absentRedoRejected" : "cs.absentRedoRequested",
    gameCategory: rules.game, actor, target: { lineUserId: request.lineUserId },
    meta: {
      game: rules.game, csEventId, matchId, requestedBy: request.lineUserId,
      ...(request.points !== undefined ? { points: request.points } : {}), ...(request.claim !== undefined ? { claim: request.claim } : {}),
      ...(action === "redoWithdraw" ? { withdrawn: true } : {}),
      // 全員の承認が要る申請: ここまでに承認した人
      ...(action === "redoApprove" && request.approvedBy ? { approvedBy: request.approvedBy } : {}),
    },
  });
}

/** 誰が誰を欠席にしたか（取り消したか）を残す。actor は押した人の lineUserId。 */
export function writeAbsentAudit(
  rules: GameCsRules, actor: string, csEventId: string, matchId: string, targetUserId: string, absent: boolean,
): Promise<void> {
  return writeAuditLog({
    eventType: absent ? "cs.playerAbsent" : "cs.playerAbsentCleared",
    gameCategory: rules.game, actor, target: { lineUserId: targetUserId },
    meta: { game: rules.game, csEventId, matchId, targetUserId },
  });
}
