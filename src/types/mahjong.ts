/**
 * 麻雀リーグ / CS / スケジュールのドメイン型・定数。
 * （旧 src/types/index.ts から分離。`@/types` からの再エクスポートで参照互換）
 */
// ─── 麻雀リーグ ───────────────────────────────────────────────────────────────

/** 同卓4人の合計点（検証用） */
export const MAHJONG_TABLE_TOTAL = 100000;

export type MahjongLeagueTier = "M1" | "M2" | "M3";

/**
 * 卓のステータス
 * - reporting: メンバーの申告待ち（未申告者あり、または検証未通過）
 * - completed: 全員申告済み＋合計100,000点の検証通過。集計対象
 */
export type MahjongTableStatus = "reporting" | "completed";

/** 卓メンバーの申告 */
export interface MahjongTableMember {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  /** 最終持ち点（未申告は null） */
  points: number | null;
  /** 卓内順位 1〜4（未申告は null） */
  rank: number | null;
  reportedAt: string | null;
}

/** 麻雀の卓（1卓 = 1半荘 = 1試合） */
export interface MahjongTable {
  tableId: string;
  seasonId: string;
  eventDate: string;       // YYYY-MM-DD
  createdBy: string;       // 代表者の lineUserId（卓組み自動生成時は "system"）
  memberIds: string[];     // 4人の lineUserId
  members: MahjongTableMember[];
  status: MahjongTableStatus;
  /** 卓組みで生成されたラウンド番号（1始まり）。手動作成卓は undefined */
  round?: number;
  /** 卓ラベル（A / B）。卓組み生成時に付与 */
  tableLabel?: string;
  /** 自己申告の異常検知フラグ（集計汚染疑い＝管理者レビュー対象）。申告自体は受理する。 */
  needsReview?: boolean;
  reviewReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 卓メンバーの **公開用**（クライアント返却用）表現。
 * LINE 内部ID（lineUserId）は出さず、自席判定は `isCurrentUser` で行う。
 */
export interface PublicMahjongTableMember {
  displayName: string;
  pictureUrl?: string;
  points: number | null;
  rank: number | null;
  reportedAt: string | null;
  /** この席がリクエスト元ユーザー自身か（内部IDを露出せず自席強調/申告可否に使う） */
  isCurrentUser: boolean;
}

/**
 * 卓の **公開用**（クライアント返却用）表現。
 * `memberIds` / `members[].lineUserId` / `createdBy` などの内部IDは含めない。
 */
export interface PublicMahjongTable {
  tableId: string;
  seasonId: string;
  eventDate: string;
  status: MahjongTableStatus;
  round?: number;
  tableLabel?: string;
  createdAt: string;
  updatedAt: string;
  members: PublicMahjongTableMember[];
  /** リクエスト元がこの卓のメンバーか（自分の卓判定用） */
  mine: boolean;
}

/**
 * 参加費（3,000円）の支払い状態（WP3）。
 * - pending: 決済リンク発行済み・未確定（pendingExpiresAt でTTL）
 * - paid: 決済確定（卓組対象になる）
 * - cancelRequested: 利用者がキャンセル依頼（自動返金せず管理者へ手動返金通知）
 * staff（エイト社員）等 支払い免除者にはこのフィールドを付与しない。
 */
export type MahjongPaymentStatus = "pending" | "paid" | "cancelRequested";

/** リーグ戦 開催日への参加表明 */
export interface MahjongEntry {
  entryId: string;
  seasonId: string;
  eventDate: string;       // YYYY-MM-DD
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  enteredAt: string;
  /** 参加ステータス（状態機械 src/lib/mahjongEntryStatus）。staffは参加時点で paid。 */
  status?: "reserved" | "paid" | "cancelRequested" | "refunded" | "cancelRejected";
  // ─ WP3: 参加費支払い（会員/ゲストのみ。staffは免除＝未設定）─
  paymentStatus?: MahjongPaymentStatus;
  paymentTransactionId?: string; // Square orderId（決済照合用・本人以外へは非公開）
  paymentAmount?: number;        // 参加表明時の開催日の参加費（円）
  paidAt?: string;               // 決済確定時刻 ISO8601
  cancelRequestedAt?: string;    // キャンセル依頼時刻 ISO8601（監査用）
  refundProcessedAt?: string;    // 返金/却下の処理時刻 ISO8601（監査用）
  refundProcessedBy?: string;    // 処理した管理者（監査用）
  pendingExpiresAt?: string;     // 決済リンクのTTL失効 ISO8601
  /**
   * 発行済みの Square 決済URL（本人以外へは返さない）。
   * 「参加する」＝支払いへ進む（WP2）にしたため、戻りが届かなかった人を
   * **同じリンク**へ戻せるように保存する（新しいリンクを切ると注文が二重になる）。
   */
  paymentUrl?: string;
  /** キャンセル/返金の理由。"forfeit"=人数不足による自動中止（流会）。返金管理UIの絞り込みに使う。 */
  cancelReason?: "forfeit" | "self"; // self: 本人の自動返金キャンセル
  refundedAt?: string; // 自動返金の反映日時
  squareRefundId?: string | null; // Square返金ID
  squareRefundStatus?: string | null; // Square返金状態
  refundMethod?: "auto" | "manualSync"; // 自動返金 / 管理者によるSquare照合同期
}

/**
 * `GET /api/mahjong/entries?mine=1` が返す「自分の参加」1件（利用者UI用）。
 * 自分の分だけなので entryId・決済URL・仮押さえ期限を含めてよい。
 * ここに現れるものは全て席を持っている（未払いも席を持つ・2026-09-11）。
 */
export interface MahjongMyEntry {
  /** 発行時の参加費。日程料金の変更後もこの金額を表示する。 */
  paymentAmount?: number;
  entryId: string;
  eventDate: string;
  paymentStatus: MahjongPaymentStatus | null;
  /** 仮押さえの失効時刻（ISO8601）。pending のときだけ入る。 */
  pendingExpiresAt: string | null;
  /** 発行済みの Square 決済URL。pending のときだけ入る。 */
  paymentUrl: string | null;
  /**
   * 未払い（旧 reserved／期限切れの仮押さえ）。席は持つが支払いが済んでいない。
   * ⚠️ この人を支払いへ進めるときは paymentUrl を使わず pay API で発行し直す（古い注文で払うと返金対応になる）。
   */
  unpaid?: true;
}

/**
 * 人数不足による自動中止（流会）の記録。開催日ごと1件（docId=eventDate）。
 * 管理者が事前に閉じる「休催（mahjongClosedDates）」とは別概念。
 */
export interface MahjongCancelledDate {
  seasonId: string;
  eventDate: string;   // YYYY-MM-DD（= docId）
  reason: "insufficient";
  paidCount: number;   // 判定時点の成立カウント（支払い済み＝staff含む）
  decidedAt: string;   // ISO8601
  decidedBy: "system";
}

/** CS（チャンピオンシップ）出場に必要なリーグ戦試合数 */
export const MAHJONG_CS_MIN_GAMES = 5;

/** リーグ戦1開催日あたりの参加枠（先着）。これを超える参加表明は不可。 */
export const MAHJONG_MAX_ENTRIES_PER_DATE = 8;

/** リーグ戦の参加費（円・税込）。支払い対象は staff 以外（member / guest）。 */
export const MAHJONG_ENTRY_FEE = 3000;

/** 参加費は円単位の正の整数（上限10万円）。 */
export function isValidMahjongEntryFee(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 100000;
}

/** 通算成績（standings APIの計算結果） */
export interface MahjongStanding {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  gamesPlayed: number;
  totalPoints: number;
  /** シーズン通算アベレージ（最終持ち点の平均） */
  average: number;
  /** 1位の回数 */
  firstCount: number;
  /** 連対（1位または2位）の回数 */
  top2Count: number;
  /** 1位率（タイブレーク第1キー） */
  firstRate: number;
  /** 連対率（タイブレーク第2キー） */
  top2Rate: number;
  /** CS出場資格（リーグ戦5試合以上） */
  csEligible: boolean;
  rank: number;            // 1始まり
  tier: MahjongLeagueTier; // 1-4位=M1, 5-8位=M2, 9位〜=M3
}

/** プレイヤー戦歴: 1試合（1半荘）分 */
export interface MahjongPlayerGame {
  tableId: string;
  eventDate: string;       // YYYY-MM-DD
  round?: number;          // 第n回戦
  points: number;          // 最終持ち点
  rank: number;            // 卓内順位 1〜4
}

/** プレイヤー戦歴ビュー（/api/mahjong/players/[lineUserId]/history の返却） */
export interface MahjongPlayerHistory {
  seasonId: string;
  player: { lineUserId: string; displayName: string; pictureUrl?: string };
  /** そのシーズンの通算成績・順位（standings と一致）。試合が無ければ null */
  standing: {
    gamesPlayed: number;
    average: number;
    firstCount: number;
    top2Count: number;
    firstRate: number;
    top2Rate: number;
    csEligible: boolean;
    rank: number;
    tier: MahjongLeagueTier;
  } | null;
  /** 戦歴リスト（新しい順・表示用） */
  games: MahjongPlayerGame[];
  /** AVG推移（時系列・各試合終了時点の累積アベレージ。スパークライン用） */
  avgTrend: { date: string; cumulativeAverage: number }[];
}

/** portal 向けシーズン要約（/api/mahjong/seasons の返却要素） */
export interface MahjongSeasonSummary {
  seasonId: string;
  name: string;
  startDate: string;
  endDate: string;
  active: boolean;
}

/** リーグ編成のスナップショット項目（確定時点の1人分） */
export interface MahjongLeagueAssignmentEntry {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  rank: number;
  tier: MahjongLeagueTier;
  average: number;
  gamesPlayed: number;
  firstRate: number;
  top2Rate: number;
  csEligible: boolean;
}

/**
 * リーグ編成スナップショット
 * 管理者が開催日終了後に「確定」した時点の順位・所属リーグを固定保存する。
 * 次回リーグ戦の卓組みと CS シードの基準になる。
 */
export interface MahjongLeagueAssignment {
  assignmentId: string;
  seasonId: string;
  /** 確定対象の開催日（YYYY-MM-DD）。どの開催日終了後の編成か */
  eventDate: string;
  /** 確定時刻 */
  confirmedAt: string;
  confirmedBy: string;       // 管理者メール
  entries: MahjongLeagueAssignmentEntry[];
  /** 集計に含めた完了卓の数（参考） */
  tableCount: number;
}

// ─── 麻雀リーグ 当日状態（抜け番・待機キュー） ───────────────────────────────

export interface MahjongRotMember {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
}

/** 直近の交代結果（「次の卓はこちらです」モーダル表示に使う）。 */
export interface MahjongDaySwap {
  round: number; // 確定した半荘（この結果で次半荘を生成）
  out: MahjongRotMember[];
  in: MahjongRotMember[];
  shrunk: boolean;
  reason?: string | null;
}

/** 開催日ごとの進行状態。待機キュー(FIFO)と現ラウンドを保持し、自動生成の冪等性を担保。 */
export interface MahjongDayState {
  seasonId: string;
  eventDate: string;
  round: number; // 現在募集中の半荘
  waiting: MahjongRotMember[]; // 待機キュー（先頭が次にIN）
  tableLabels: string[];
  lastSwap?: MahjongDaySwap | null;
  /** GM シーズンで、この半荘をまだ GM が振り分けていない。 */
  awaitingAssignment?: boolean;
  /**
   * GM が「ゲーム開始」を押した時刻（ISO）。これがこの開催日の**受付締切**。
   * 以降は参加表明も参加費の支払いもできず、その時点の支払い済みメンバーで卓を組む。
   * 未設定 = まだ開始していない（受付中）。
   */
  entryClosedAt?: string | null;
  /** 「ゲーム開始」を押した GM の lineUserId。 */
  startedBy?: string | null;
  /**
   * GM が「本日の対局を終了」を押した時刻（ISO）。以降この開催日の卓は組めない。
   * 未設定 = 進行中（半荘が終わるたび次の振り分け待ちに戻る）。
   */
  finishedAt?: string | null;
  /** 「本日の対局を終了」を押した GM の lineUserId。 */
  finishedBy?: string | null;
  updatedAt: string;
}

// ─── CS（チャンピオンシップ・4種目共通の形。名前は麻雀のまま） ───

/** "third" は3位決定戦（敗者の矢印を使う種目＝ビリヤードだけ） */
export type MahjongCsRoundType = "prelim" | "semi" | "final" | "third";
export type MahjongCsStatus = "setup" | "entry" | "closed" | "running" | "finished";

export type MahjongCsEntryState = "confirmed" | "waitlisted";

/** 新方式の参加表明（先着順）。 */
export interface MahjongCsEntry {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  tier: string;              // 段の名前（麻雀 M1〜M3 / ポーカー P1〜P3）。確定編成に無ければ最下段
  rank: number;              // 確定編成の順位。無ければ 100000
  enteredAt: string;         // ISO
  state: MahjongCsEntryState;
  demoDummy?: boolean;
  adminAdded?: boolean;      // 管理者が追加した人（表示用の印。定員には普通に数える）
}

/** 新方式の卓の席。draft では null（空席）を許す。 */
export type MahjongCsSeat =
  | { kind: "player"; lineUserId: string }
  | { kind: "ticket"; fromMatchId: string; place: number; lineUserId?: string }
  | null;
/** "disputed" は勝者の申告が食い違って止まった卓（ビリヤードだけ） */
export type MahjongCsMatchStatus = "reporting" | "tiebreak" | "disputed" | "completed";

/** CS参戦者（自己エントリー済みの参加者） */
export interface MahjongCsEntrant {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  /** リーグ確定編成での所属。CSは誰でも参加可のため、リーグ未参加の自己エントリーでは未設定。 */
  tier?: string;
  /** リーグ確定時の順位（シード判定・並びに使用）。リーグ未参加者は末尾送りの番兵値。 */
  rank: number;
  /** M1のシード権（予選免除→準決から） */
  seed: boolean;
}

/** CSの1試合の中の1人 */
export interface MahjongCsMatchPlayer {
  lineUserId: string;
  displayName: string;
  pictureUrl?: string;
  points: number | null;
  rank: number | null;
  /** 同点の追加勝負の値（1回目・2回目…）。麻雀（新方式）は同点の人が選んだ着順 */
  tiebreakPoints?: number[];
  /** ダーツCSだけ: 3ゲームそれぞれの自分の順位（src/lib/gameCs/dartsGames.ts）。卓の全員がそろうと順位ポイントの合計が points に入る */
  dartsGames?: { countUp: number; zeroOne: number; cricket: number };
  /** 麻雀CSの半荘が複数の卓だけ: 半荘ごとの最終持ち点（src/lib/gameCs/mahjongHanchan.ts）。points はその合計 */
  hanchanPoints?: number[];
  /** 欠席（同卓の人が押す）。その卓で最下位になり、値が無くても卓の確定を妨げない */
  absent?: boolean;
  /** 欠席を押した人の lineUserId。欠席のまま勝ち上がって次の卓でも欠席になった人は "carried" */
  absentBy?: string;
}

/** 実物の卓（A卓・B卓）のどちらで、何回目（1始まり）に対局するか。麻雀だけ */
export interface MahjongCsPlace { table: "A" | "B"; turn: number }

/** CSの1試合（1卓=1半荘） */
export interface MahjongCsMatch {
  matchId: string;
  label: string;            // 例: 予選A, 準決1, 決勝
  players: MahjongCsMatchPlayer[];
  status: MahjongCsMatchStatus;
  seats?: MahjongCsSeat[];
  advanceCount?: number;   // 未設定ならラウンドの値を使う（行き先が複数ある卓は合計人数）
  /** 行き先が複数ある卓だけ: 着順の切れ目（例: 1・2位と3位で行き先が違えば [2]）。札そのものは行き先の卓の seats にある。麻雀だけ */
  advanceCuts?: number[];
  /** 台の指定があった頃に確定したCSにだけ入っている卓と順番。今の確定では書かない */
  place?: MahjongCsPlace;
  /** この試合の半荘の回数（1〜99）。未設定＝1回。麻雀の新方式だけ。編成の卓カードで決め、進行中も管理者が卓ごとに変えられる */
  hanchanCount?: number;
  /** 勝者の申告（申告者の lineUserId → 勝ったと申告した人）。ビリヤードだけ */
  claims?: Record<string, string>;
  /**
   * 欠席で確定した卓の「来ていた」申請（卓に1件）。同卓の欠席でなかった人が承認するまで、卓・勝ち上がりは動かない。
   * points＝申請の値（点数の種目・麻雀）、claim＝勝ったと申請した人の lineUserId（ビリヤード）。
   */
  redoRequest?: {
    lineUserId: string; points?: number; claim?: string; requestedAt: string;
    /** 結果で外れる人が複数いて全員の承認が要るとき、承認し終えた人 */
    approvedBy?: string[];
  };
  /** 「来ていた」申請を却下された人。同じ卓にはもう申請できない（申請と却下の繰り返しで次の卓を止め続けない）。管理者が卓を直すと消える。公開DTOには出さない */
  redoRejectedIds?: string[];
  /** 確定前に申告で欠席から戻った人。この卓ではほかの人を欠席にできない */
  returnedIds?: string[];
  /** 承認でやり直した卓の印（管理者が直すまで残る）。この卓で欠席にできるのは lineUserId（戻った人）だけで、押せるのは by（承認した人）だけ */
  redoApproved?: { lineUserId: string; by: string[] };
}

/** CSの1ラウンド（予選/準決/決勝） */
export interface MahjongCsRound {
  type: MahjongCsRoundType;
  label: string;            // 例: 予選, 準決勝, 決勝
  /** 各試合から勝ち上がる人数（現行は常に1着通過） */
  advanceCount: number;
  matches: MahjongCsMatch[];
  /** このラウンドで不戦勝（bye）＝端数調整で次ラウンドへ自動進出する人。卓は必ず4名にするため。 */
  byes?: MahjongCsMatchPlayer[];
}

// 編成キャンバスの卓と矢印
export interface MahjongCsCanvasTable {
  name?: string;        // 未指定ならラウンドと左右順から自動命名
  id: string;            // 確定時にそのまま matchId になる
  x: number; y: number;  // キャンバス座標（表示専用）
  advanceCount: number;  // 1〜3。決勝は表彰人数
  to: string | null;     // 矢印の先の卓 id。null = 矢印なし
  loserTo?: string | null; // 敗者の矢印の先（3位決定戦）。ビリヤードだけ。他種目は書かない
  playerIds: string[];   // 直接置いた人（シード含む）。順序 = 席順
  place?: MahjongCsPlace; // 台の指定はやめた（以前の下書きにだけ残る。保存時に落とす）
  /** 追加の矢印（最大2本）。着順は1本目（to・advanceCount）の続きを上から受け持つ。合計3名まで。麻雀だけ */
  moreTo?: { to: string; count: number }[];
  hanchanCount?: number;  // 半荘の回数（2〜99）。未指定＝1回。麻雀だけ。確定時に match.hanchanCount へ入る
}
export interface MahjongCsCanvas { tables: MahjongCsCanvasTable[] }

/** CSイベント（年1回のチャンピオンシップ） */
export interface MahjongCsEvent {
  csEventId: string;
  seasonId: string;
  name: string;
  eventDate: string;        // YYYY-MM-DD
  status: MahjongCsStatus;
  capacity?: number;            // これがあれば新方式
  entryOpensAt?: string;
  entryClosesAt?: string;
  priorityUserIds?: string[];   // 作成時の M1・M2
  entries?: MahjongCsEntry[];
  closedAt?: string;
  bracket?: { seedUserIds: string[]; rounds: MahjongCsRound[]; canvas?: MahjongCsCanvas };  // 編成の下書き
  demoDummy?: boolean;
  /** 参戦者（自己エントリー済み） */
  entrants: MahjongCsEntrant[];
  rounds: MahjongCsRound[];
  championId?: string;
  /** 決勝の金銀銅（lineUserId）。ポーカー以降の種目だけが書く。麻雀は書かない */
  podium?: { gold: string | null; silver: string | null; bronze: string | null };
  createdAt: string;
  updatedAt: string;
}

// ─── 麻雀スケジュール ─────────────────────────────────────────────────────────

export type MahjongScheduleType = "league" | "championship";

/** 麻雀の開催日（リーグ戦 / チャンピオンシップ） */
export interface MahjongScheduleEntry {
  /** 開催日の参加費（円）。未設定は MAHJONG_ENTRY_FEE。 */
  entryFee?: number;
  scheduleId: string;
  seasonId: string;
  date: string;        // YYYY-MM-DD
  startTime: string;   // HH:MM
  endTime: string;     // HH:MM
  type: MahjongScheduleType;
  createdAt: string;
}

/** 資料準拠の年間日程テンプレート（2026/07〜2027/06） */
export const MAHJONG_SCHEDULE_TEMPLATE: {
  date: string;
  startTime: string;
  endTime: string;
  type: MahjongScheduleType;
}[] = [
  { date: "2026-07-11", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2026-08-08", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2026-09-05", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2026-10-10", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2026-11-14", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2026-12-19", startTime: "10:00", endTime: "18:00", type: "championship" },
  { date: "2027-01-16", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2027-02-13", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2027-03-13", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2027-04-17", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2027-05-15", startTime: "12:00", endTime: "18:00", type: "league" },
  { date: "2027-06-12", startTime: "12:00", endTime: "18:00", type: "league" },
];
