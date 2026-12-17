/**
 * 利用者のCS画面に出す「試合の順番」と卓名の読み替え（純関数）。
 * 順番は目安の表示だけ。申告できるかどうかには一切使わない（順番が前後しても申告できる）。元データは変えない。
 */
import type { CsGame } from "@/lib/gameCsRules";

/** 新しいCS画面を使う種目。切り替えはここだけで決める（ビリヤードは対象外）。 */
export const CS_NEW_VIEW_GAMES: readonly CsGame[] = ["poker"];
/** 遊び心のある見た目（墨と黄緑・キャラクター）にする種目。使うかどうかはこの一覧だけで決める。 */
export const CS_PLAYFUL_GAMES: readonly CsGame[] = ["poker"];

interface ScheduleMatch { matchId: string; label: string; pendingSeats?: string[] }
interface ScheduleRound { type: string; label: string; matches: ScheduleMatch[] }

export interface CsScheduleItem {
  matchId: string;
  /** 全ラウンドを通した順番（1始まり） */
  no: number;
  /** 画面に出す名前。自動の卓名は「第n試合」（決勝は「決勝」）、管理者が付けた名前はそのまま */
  title: string;
  final: boolean;
  /** 自動の卓名（段名＋英字＋「卓」）だったか */
  auto: boolean;
  roundIndex: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEAT = /^(.*)\s+(\d+位|勝者|敗者)$/;

/** ボード・卓が1つの種目（ダーツ・ポーカー）: 全ラウンドの卓を順に通し番号にする。 */
export function buildCsSchedule(rounds: ScheduleRound[]) {
  const items: CsScheduleItem[] = [];
  rounds.forEach((round, roundIndex) => {
    // 自動の卓名は「段名＋卓」（1卓だけの段）か「段名＋英字＋卓」（mahjongCsCanvas の canvasToRounds）
    const auto = new RegExp(`^${escapeRe(round.label)}[A-Z]*卓$`);
    for (const match of round.matches) {
      const no = items.length + 1;
      const final = round.type === "final";
      const isAuto = auto.test(match.label);
      items.push({ matchId: match.matchId, no, final, auto: isAuto, roundIndex, title: !isAuto ? match.label : final ? "決勝" : `第${no}試合` });
    }
  });
  const byId = new Map(items.map((item) => [item.matchId, item]));
  const all = rounds.flatMap((round) => round.matches);
  const titleByLabel = new Map(all.map((match) => [match.label, byId.get(match.matchId)!.title]));
  return {
    items,
    byId,
    /** 空席の札（「準々決勝B卓 1位」）を画面の名前に読み替える。引き当てられなければ元の文字のまま。 */
    seatText(pending: string): string {
      const hit = SEAT.exec(pending);
      const title = hit ? titleByLabel.get(hit[1]) : undefined;
      return title ? `${title} ${hit![2]}` : pending;
    },
    /** この卓から勝ち上がる先の名前。後ろの卓の空席の札から引くので、1つに決まるときだけ返す（公開データに席の出どころは無い）。 */
    destOf(matchId: string): string | null {
      const label = all.find((match) => match.matchId === matchId)?.label;
      const targets = all.filter((match) => (match.pendingSeats ?? []).some((seat) => SEAT.exec(seat)?.[1] === label));
      return targets.length === 1 ? byId.get(targets[0].matchId)!.title : null;
    },
  };
}
export type CsSchedule = ReturnType<typeof buildCsSchedule>;
