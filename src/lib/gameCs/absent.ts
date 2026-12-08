/**
 * CS当日の「欠席」（同卓の人が、来ない人を欠席にする／取り消す）の監査ログ。4種目の申告ルートで共用する。
 * 欠席そのものの判定は純関数（src/lib/gameCsMatch.ts の markAbsent）。確定済みの卓のやり直し（申請と承認）もここ。申告と同じ PATCH に { action: "absent", targetUserId | targetIndex, absent } で送る。
 */
import { writeAuditLog } from "@/lib/auditLog";
import { todayJst } from "@/lib/date";
import { downstreamReported, hasNextMatch, reopenMatch } from "@/lib/mahjongCsBracket";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent, MahjongCsMatch, MahjongCsRound } from "@/types";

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
  if (!match.players.some((p) => !p.absent)) return "承認できる同卓の人がいません。管理者に連絡してください";
  return absenteeRedoBlocked(event, rounds, match.matchId);
}

/**
 * 確定済みの卓のやり直し＝申請と承認（4種目の申告ルートで共用。rounds を書き換える）。
 * 1人の入力だけでは確定済みの結果を動かさない: 申請・取り下げ・却下は match.redoRequest を書くだけで、卓・勝ち上がり・優勝・表彰に触れない。
 * 承認できるのは、その卓で欠席でなかった同卓者（申請者以外）。承認のときに条件（行き先に申告なし・期限）を確かめ直し、
 * 卓を申告待ちに戻して次の卓へ入れた人を席から外す（reopenMatch）。申請の値を入れて評価し直すのは呼ぶ側（approved を受け取って続ける）。
 * 承認・却下は、画面で見ていた申請の requestedAt を付ける（確認している間に差し替えられた値を承認させない）。
 */
export function applyRedo(
  event: Pick<MahjongCsEvent, "entrants" | "eventDate">, rounds: MahjongCsRound[], match: MahjongCsMatch, userId: string,
  action: RedoAction, value: { points?: number; claim?: string }, requestedAt: unknown, now: string,
): { status: 400 | 403 | 409; error: string } | { status: 200; request: RedoRequest; approved: boolean } {
  const me = match.players.find((p) => p.lineUserId === userId);
  if (!me) return { status: 403, error: "自分が参加していない卓は操作できません" };
  const request = match.redoRequest;
  if (action === "redoRequest") {
    const blocked = redoRequestBlocked(event, rounds, match, userId);
    if (blocked) return { status: 409, error: blocked };
    if (request && request.lineUserId !== userId) return { status: 409, error: "この卓にはすでに申請があります" };
    // 追加勝負の値を出さずに欠席にされた人は持ち点が残っているので、値は要らない（承認されたら追加勝負に戻る）
    const needsValue = value.claim === undefined && me.points == null;
    if (needsValue && value.points === undefined) return { status: 400, error: "自分の結果を入力してください" };
    match.redoRequest = {
      lineUserId: userId, requestedAt: now,
      ...(value.claim !== undefined ? { claim: value.claim } : needsValue ? { points: value.points } : {}),
    };
    return { status: 200, request: match.redoRequest, approved: false };
  }
  if (!request) return { status: 409, error: "申請がありません。画面を更新してください" };
  if (action === "redoWithdraw") {
    if (request.lineUserId !== userId) return { status: 403, error: "取り下げられるのは申請した本人だけです" };
  } else {
    if (me.absent || request.lineUserId === userId) return { status: 403, error: "承認・却下できるのは、欠席でなかった同卓の人だけです" };
    if (requestedAt !== request.requestedAt) return { status: 409, error: "申請の内容が変わりました。画面を更新してください" };
  }
  // 承認は、申請のときと同じ条件を確かめ直してから（拒否するときは何も書き換えない）
  const blocked = action === "redoApprove" ? redoRequestBlocked(event, rounds, match, request.lineUserId) : null;
  if (blocked) return { status: 409, error: blocked };
  delete match.redoRequest;
  if (action !== "redoApprove") return { status: 200, request, approved: false };
  reopenMatch(rounds, match.matchId, event.entrants ?? []);
  match.status = "reporting";
  match.returnedIds = [...(match.returnedIds ?? []), request.lineUserId];
  return { status: 200, request, approved: true };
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
