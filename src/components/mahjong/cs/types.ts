/** CS（利用者向け）の公開DTOの形。画面どうしで共有する。 */
/** 公開DTO（サーバーで lineUserId を除去し isMe/seed を付与）。 */
export interface PubCsPlayer {
  /** 大会内だけの匿名識別子。内部ユーザーIDではない。 */
  playerKey?: string;
  displayName: string;
  pictureUrl?: string;
  points: number | null;
  rank: number | null;
  seed: boolean;
  isMe: boolean;
  /** 勝者を申告する種目（ビリヤード）だけ: 申告済みか */
  claimed?: boolean;
  /** 欠席（同卓の人が押した・欠席のまま勝ち上がった）。その卓で最下位になる */
  absent?: boolean;
  /** 追加勝負（麻雀は着順選び）で自分と同じ同点の組にいて、今の回をまだ出していない */
  tiebreakPending?: boolean;
  /** 追加勝負（麻雀は着順決め）の対象（卓の全員に見える） */
  tied?: boolean;
  /** 確定した卓の追加勝負の値（回の順） */
  tiebreakValues?: number[];
  /** ダーツの3ゲームの値（入れた人だけ） */
  games?: { countUp: number; zeroOne: number; cricket: number };
  /** 麻雀の半荘が複数の卓: 半荘ごとの持ち点（入れた人だけ。points はその合計） */
  hanchanPoints?: number[];
  /** ダーツの3ゲームの卓で同点の人: 今の回（「選ぶ」に付けて送る） */
  tieRound?: number;
}
export interface PubCsMatch {
  advanceCount?: number;
  matchId: string;
  label: string;
  status: "reporting" | "tiebreak" | "disputed" | "completed";
  players: PubCsPlayer[];
  /** 勝者を申告する種目（ビリヤード）だけ: 自分の申告。未申告は null */
  myClaim?: "me" | "opponent" | null;
  /** 勝者を申告する種目（ビリヤード）だけ: 敗者が3位決定戦へ進む卓か */
  loserAdvances?: boolean;
  /** 行き先が複数ある卓だけ（麻雀）: 着順（from〜to 位）ごとの行き先の卓名 */
  advanceTo?: { from: number; to: number; label: string }[];
  pendingSeats: string[];
  /** 麻雀の卓と回（A卓・B卓の何回目か）。別ブランチで追加中なので、無いデータも受ける */
  place?: { table: "A" | "B"; turn: number } | null;
  /** 同点の追加勝負（ポーカーの追加ハンド）で自分が対象のとき true。麻雀は常に false */
  tiebreakMine?: boolean;
  /** ダーツだけ: 3ゲームの値を入れる卓（同点は卓の誰かが上になる人を選ぶ）。無ければ1つの数を入れる今までの形 */
  threeGames?: boolean;
  /** 対象者だけ: 今の回の追加勝負の値を送ったか */
  tiebreakSubmitted?: boolean;
  /** 対象者だけ: 今の回（1始まり）。申告に付けて送る */
  tiebreakRound?: number;
  /** 対象者だけ: 今の回に自分が送った値（「申告を修正」でシートに入れる） */
  tiebreakValue?: number;
  /** 麻雀（新方式）の同点の人だけ: 選べる着順 */
  tieRankOptions?: number[];
  /** 麻雀（新方式）: 全員そろったのに合計が100,000点でない卓の合計 */
  totalMismatch?: number;
  /** 麻雀（新方式）: 半荘が複数の卓の回数（2〜4）。無ければ1回＝1つの持ち点を入れる今までの形 */
  hanchanCount?: number;
  /** 麻雀（新方式）: 合計が合わない半荘（1始まり）。半荘が複数の卓だけ */
  totalMismatchHanchan?: number;
  /** 麻雀（新方式）: 選んだ着順が重なって選び直しになっている */
  rankConflict?: boolean;
  /** 欠席で確定した卓に、欠席にされた本人が「来ていた」と申請できる（次の卓に申告が入るまで）。本人にだけ返る */
  canRedo?: boolean;
  /** 前の卓の「来ていた」申請が承認待ちで、この卓の申告を止めている */
  waitingUpstreamRedo?: boolean;
  /** 「来ていた」申請。申請した本人（mine）と、承認できる同卓の人にだけ返る。requestedAt は承認・却下に付けて送る */
  redoRequest?: { mine: boolean; approved?: boolean; displayName: string; requestedAt: string; points?: number; winnerName?: string };
}
export interface PubCsRound { type: string; label: string; advanceCount: number; matches: PubCsMatch[] }
export interface PubCsEvent {
  csEventId: string;
  name: string;
  eventDate: string;
  status: "setup" | "entry" | "closed" | "running" | "finished";
  capacity: number | null;
  entryOpensAt: string | null;
  entryClosesAt: string | null;
  confirmedCount: number;
  waitlistCount: number;
  myEntry: { state: "confirmed" | "waitlisted"; waitlistPosition: number | null } | null;
  demoDummy: boolean;
  champion: { displayName: string; pictureUrl?: string } | null;
  /** 決勝の確定で金銀銅を書く種目（ポーカー）だけ入る。麻雀は null */
  podium?: { gold: PubCsEvent["champion"]; silver: PubCsEvent["champion"]; bronze: PubCsEvent["champion"] } | null;
  entrants: { displayName: string; seed: boolean; isMe: boolean }[];
  rounds: PubCsRound[];
}

export type ReportBody = { points?: number; hanchanPoints?: number[]; games?: NonNullable<PubCsPlayer["games"]>; targetName?: string; rank?: number; tieRank?: number; winner?: "me" | "opponent"; auto?: boolean; expectedStatus?: PubCsMatch["status"]; tiebreakRound?: number;
  /** 欠席: 同卓の人を卓の中の並び位置で指す（画面は相手の ID を持たない） */
  action?: "absent" | "pick" | "redoRequest" | "redoWithdraw" | "redoApprove" | "redoReject"; targetIndex?: number; absent?: boolean;
  /** 承認・却下: 画面で見ていた申請の時刻（差し替えられた申請を承認しない） */
  requestedAt?: string };
