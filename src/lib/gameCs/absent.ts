/**
 * CS当日の「欠席」（同卓の人が、来ない人を欠席にする／取り消す）の監査ログ。4種目の申告ルートで共用する。
 * 欠席そのものの判定は純関数（src/lib/gameCsMatch.ts の markAbsent）。申告と同じ PATCH に { action: "absent", targetUserId | targetIndex, absent } で送る。
 */
import { writeAuditLog } from "@/lib/auditLog";
import type { GameCsRules } from "@/lib/gameCsRules";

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
