/**
 * 利用者のCS画面に出す「試合の順番」と卓名の読み替え（純関数）。
 * 順番は目安の表示だけ。申告できるかどうかには一切使わない（順番が前後しても申告できる）。元データは変えない。
 */
import type { CsGame } from "@/lib/gameCsRules";

/** 新しいCS画面を使う種目。切り替えはここだけで決める（4種目とも新しい画面）。 */
export const CS_NEW_VIEW_GAMES: readonly CsGame[] = ["poker", "darts", "mahjong", "billiards"];
/** 遊び心のある見た目（墨と黄緑・キャラクター）にする種目。使うかどうかはこの一覧だけで決める。 */
export const CS_PLAYFUL_GAMES: readonly CsGame[] = ["poker", "darts", "mahjong", "billiards"];

type Table = "A" | "B";
interface ScheduleMatch { matchId: string; label: string; pendingSeats?: string[]; place?: { table: Table; turn: number } | null }
interface ScheduleRound { type: string; label: string; matches: ScheduleMatch[] }

export interface CsScheduleItem {
  matchId: string;
  /** 全ラウンドを通した順番（1始まり） */
  no: number;
  /** 画面に出す名前。自動の卓名は「第n試合」（決勝は「決勝」）、管理者が付けた名前はそのまま。実物の卓がある種目（麻雀）は卓名のまま */
  title: string;
  final: boolean;
  /** 自動の卓名（段名＋英字＋「卓」）だったか */
  auto: boolean;
  roundIndex: number;
  /** 実物の卓がある種目（麻雀）だけ: どの卓の何回目か。of＝その段の回の数。guessed＝データに無く並び順から推測した（本人に卓を言い切らない） */
  place?: { table: Table; turn: number; of: number; guessed?: true };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEAT = /^(.*)\s+(\d+位|勝者|敗者)$/;

/**
 * 全ラウンドの卓を順に通し番号にする。ボード・卓・台が1つの種目（ダーツ・ポーカー・ビリヤード）は自動の卓名を「第n試合」に読み替える。
 * ビリヤードの3位決定戦は卓名が「3位決定戦」（自動名の形ではない）なので、そのままの名前で出る。
 * tables（実物の卓。麻雀の A卓・B卓）を渡した種目は「卓」と呼ぶので読み替えず、どの卓の何回目か（place）を付ける。
 * どの卓にも place が無い大会（台の指定をやめたあとの確定）は place を付けない。
 * place のある卓が1つでもある大会で欠けた卓は、段ごとに並び順で A1,B1,A2,B2… とみなす（表示だけ。元データは変えない）。
 */
export function buildCsSchedule(rounds: ScheduleRound[], tables?: readonly Table[]) {
  const items: CsScheduleItem[] = [];
  // 台の指定をやめたあとに確定した大会は、どの卓にも place が無い。そのときは台を推測せず、卓名のまま並び順で出す
  const placed = rounds.some((round) => round.matches.some((match) => match.place));
  rounds.forEach((round, roundIndex) => {
    // 自動の卓名は「段名＋卓」（1卓だけの段）か「段名＋英字＋卓」（mahjongCsCanvas の canvasToRounds）
    const auto = new RegExp(`^${escapeRe(round.label)}[A-Z]*卓$`);
    if (tables?.length && !placed) {
      for (const match of round.matches) items.push({ matchId: match.matchId, no: items.length + 1, final: round.type === "final", auto: auto.test(match.label), roundIndex, title: match.label });
      return;
    }
    if (tables?.length) {
      const places = round.matches.map((match, i) => match.place ?? { table: tables[i % tables.length], turn: Math.floor(i / tables.length) + 1 });
      const of = Math.max(1, ...places.map((place) => place.turn));
      round.matches.forEach((match, i) => items.push({ matchId: match.matchId, no: items.length + 1, final: round.type === "final", auto: auto.test(match.label), roundIndex,
        title: match.label, place: { table: places[i].table, turn: places[i].turn, of, ...(match.place || of === 1 ? {} : { guessed: true as const }) } }));
      return;
    }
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
    /** 空席の札（「準々決勝B卓 1位」）を画面の名前に読み替える。引き当てられなければ元の文字のまま。麻雀は「予選A卓1の1位」。 */
    seatText(pending: string): string {
      const hit = SEAT.exec(pending);
      if (tables?.length) return hit ? `${hit[1]}の${hit[2]}` : pending;
      const title = hit ? titleByLabel.get(hit[1]) : undefined;
      return title ? `${title} ${hit![2]}` : pending;
    },
    /**
     * この卓から進む先の名前。後ろの卓の空席の札から引くので、1つに決まるときだけ返す（公開データに席の出どころは無い）。
     * who: 勝者と敗者で行き先が分かれる種目（ビリヤード。準決勝の勝者は決勝、敗者は3位決定戦）は、どちらの札かで絞る。
     * 札は試合が確定すると埋まって消えるので、確定後は null（画面は段の名前・3位決定戦の名前で補う）。
     */
    destOf(matchId: string, who?: "勝者" | "敗者"): string | null {
      const label = all.find((match) => match.matchId === matchId)?.label;
      const targets = all.filter((match) => (match.pendingSeats ?? []).some((seat) => {
        const hit = SEAT.exec(seat);
        return hit != null && hit[1] === label && (!who || hit[2] === who);
      }));
      return targets.length === 1 ? byId.get(targets[0].matchId)!.title : null;
    },
  };
}
export type CsSchedule = ReturnType<typeof buildCsSchedule>;
