/**
 * CS当日の「欠席」（同卓の人が、来ない人を欠席にする／取り消す）の監査ログ。4種目の申告ルートで共用する。
 * 欠席そのものの判定は純関数（src/lib/gameCsMatch.ts の markAbsent）。申告と同じ PATCH に { action: "absent", targetUserId | targetIndex, absent } で送る。
 */
import { writeAuditLog } from "@/lib/auditLog";
import { todayJst } from "@/lib/date";
import { downstreamReported, hasNextMatch, reopenMatch } from "@/lib/mahjongCsBracket";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent, MahjongCsMatch, MahjongCsRound } from "@/types";

/**
 * 欠席で確定した卓を、欠席にされた本人がやり直せるか（悪用対策）。確定済みの卓に送れるのは、その卓で欠席になっている本人の
 * 「自分の結果の申告」か「自分の欠席の取り消し」だけ。次の卓に申告が入るまで（reopenForAbsentee が確かめる）。
 */
export function isAbsenteeRedo(
  match: MahjongCsMatch, userId: string, body: { action?: unknown; absent?: unknown } | null, absentTarget: string | undefined,
): boolean {
  if (match.status !== "completed" || !match.players.some((p) => p.lineUserId === userId && p.absent)) return false;
  return body?.action !== "absent" || (absentTarget === userId && body.absent === false);
}

/**
 * 欠席にされた本人が確定済みの卓をやり直せない理由（やり直せるなら null）。公開DTOの canRedo と申告ルートで同じ判定を使う。
 * 行き先のある卓は次の卓に申告が入るまで。行き先の無い卓（決勝・3位決定戦）は開催日の当日中（JST）まで。
 */
export function absenteeRedoBlocked(event: Pick<MahjongCsEvent, "eventDate">, rounds: MahjongCsRound[], matchId: string): string | null {
  if (downstreamReported(rounds, matchId)) return "次の卓が始まっているため直せません。管理者に連絡してください";
  // 本番は TZ=UTC。JST の暦日の文字列どうしで比べる
  if (!hasNextMatch(rounds, matchId) && todayJst() > event.eventDate) return "開催日を過ぎたため直せません。管理者に連絡してください";
  return null;
}

/**
 * 確定済みの卓を申告待ちに戻す（rounds を書き換える）。次の卓へ入れた人は席から外す。
 * このあと呼ぶ側が申告を入れて評価し直し、また確定したら通常どおり勝ち上がりを流し直す（管理者の結果修正と同じ再適用）。
 * やり直せなければ 409（absenteeRedoBlocked）。
 */
export function reopenForAbsentee(
  event: Pick<MahjongCsEvent, "entrants" | "eventDate">, rounds: MahjongCsRound[], match: MahjongCsMatch,
): { status: 409; error: string } | null {
  const error = absenteeRedoBlocked(event, rounds, match.matchId);
  if (error) return { status: 409, error };
  reopenMatch(rounds, match.matchId, event.entrants ?? []);
  match.status = "reporting";
  return null;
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
