/**
 * ゲーム運用の監査ログを mahjongAuditLogs に一元記録する（種目は gameCategory で判別）。
 * 状態変更API（返金/キャンセル/休催化/進行確定/GM当日フロー）は必ずここへ書き込む。
 * 監査は本処理を止めない（書き込み失敗はログのみ）。
 * ※ 歴史的経緯でコレクション名は mahjongAuditLogs。種目は doc の gameCategory で分ける
 *   （未設定の旧データは麻雀として扱う）。
 */
import { getDb } from "@/lib/firebaseAdmin";

/** 監査対象の種目。未指定は麻雀（後方互換）。 */
export type AuditGameCategory = "mahjong" | "darts" | "billiards" | "poker";

export type AuditEventType =
  | "entry.autoRefunded" // 本人の期日前キャンセルをSquareで自動返金
  | "entry.refundSynced" // 管理者がSquare照合のうえ自動返金失敗entryを返金済みに記録
  | "entry.autoRefundFailed" // 自動返金失敗（entryは変更せず管理者へ通知）
  | "payment.cancelRequested" // 支払い済みのキャンセル依頼（利用者）
  | "payment.markedPaid" // 入金済みなのに未払いのまま残ったエントリーを管理者が支払い済みに戻した
  | "entry.adminAdded" // 管理者が参加者を追加（既定は「支払い済み」扱い。Square照合なしなので実行者を必ず残す）
  | "entry.adminRemoved" // 管理者が参加者を取り消した
  | "refund.refunded" // 返金処理（管理者）
  | "refund.rejected" // キャンセル却下（管理者）
  | "schedule.closed" // 休催化（管理者）
  | "schedule.reopened" // 休催解除（管理者）
  | "cs.deleted" // 管理者がCSを削除（削除時の状態を記録）
  | "cs.created" // 管理者がCSを作成
  | "cs.bracketConfirmed" // 管理者がCS編成を確定
  | "cs.bracketReopened" // 管理者がCS編成を再開
  | "cs.entryRemoved" // 管理者がCS参加者を取り消した
  | "cs.entryAdded" // 管理者がCS参加者を追加した（締切・参加資格を見ない。定員は守る）
  | "cs.entryClosed" // CS参加受付の締切・キャンセル待ちの繰り上げ
  | "cs.generated" // CS予選の自動生成（確定日到来・システム）
  | "cs.matchEdited" // CS試合結果の管理者修正
  | "cs.hanchanSet" // 麻雀CSの試合の半荘の回数を管理者が変更
  | "cs.playerAbsent" // CS当日、同卓の人が来ない人を欠席にした（actor＝押した人）
  | "cs.playerAbsentCleared" // CSの欠席の取り消し
  | "cs.absentRedoRequested" // 欠席で確定した卓に、欠席にされた本人が「来ていた」と申請（取り下げは meta.withdrawn）
  | "cs.absentRedoApproved" // 同卓の人が申請を承認（卓を評価し直す）
  | "cs.absentRedoRejected" // 同卓の人が申請を却下
  | "cs.reset" // CSブラケットの管理者リセット
  | "score.adminEdited" // 管理者が終了した開催日の1試合の点数を直した（ダーツ/ビリヤード/ポーカーの履歴タブ。前後の値は meta）
  | "table.completed" // 卓の集計確定（利用者申告が揃った）
  | "table.adminCreated" // 管理者が卓を新規作成（紙で付けた結果の後入力など）
  | "table.adminForceConfirmed" // 管理者が合計100,000点不一致のまま卓を確定（2026-09-07・合計点は meta.total に残す）
  | "day.advanced" // 抜け番で次半荘へ進行（システム）
  | "day.participant_removed" // 当日GMが参加者を外した（未払い/不参加）
  | "day.gm_claimed" // 当日GMの自己選出「GMをやる」（ダーツ/ビリヤード。交代もこれ）
  | "day.started" // GM の「ゲーム開始」＝受付締切（参加表明・支払いを締める）
  | "day.cancelled" // GM による開催日の中止（流会）。支払い済みは返金対象へ
  | "day.manual_assigned" // GM による手動卓振り分けの確定
  | "day.finished" // GM の「本日の対局を終了」（以降この日の卓は組めない）
  | "day.table_cancelled" // GM による卓の取り消し（その半荘のやり直し。メンバーは待機へ）
  | "day.reset"; // 当日進行の管理者リセット

export interface AuditLogInput {
  eventType: AuditEventType;
  /** 種目。未指定は麻雀（後方互換）。監査パネルの絞り込みに使う。 */
  gameCategory?: AuditGameCategory;
  actor: string; // 実行者: 管理者メール / 利用者 lineUserId / "system"
  target: { date?: string; entryId?: string; tableId?: string; lineUserId?: string };
  beforeStatus?: string | null;
  afterStatus?: string | null;
  meta?: Record<string, unknown>;
}

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await getDb()
      .collection("mahjongAuditLogs")
      .add({
        eventType: input.eventType,
        gameCategory: input.gameCategory ?? "mahjong",
        actor: input.actor,
        target: input.target ?? {},
        beforeStatus: input.beforeStatus ?? null,
        afterStatus: input.afterStatus ?? null,
        meta: input.meta ?? {},
        createdAt: new Date().toISOString(),
      });
  } catch (e) {
    console.error("[auditLog] write failed:", input.eventType, e);
  }
}
