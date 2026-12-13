/** 前の卓に「来ていた」申請が残っている間は、次の卓の申告を止める（判定の純関数）。 */
import { waitingUpstreamRedo } from "@/lib/gameCs/absent";
import type { MahjongCsMatch, MahjongCsMatchPlayer, MahjongCsRound } from "@/types";

const P = (id: string) => ({ kind: "player" as const, lineUserId: id });
const T = (m: string, p: number) => ({ kind: "ticket" as const, fromMatchId: m, place: p, lineUserId: `${m}${p}` });
const pl = (id: string, over: Partial<MahjongCsMatchPlayer> = {}): MahjongCsMatchPlayer =>
  ({ lineUserId: id, displayName: id, points: null, rank: null, ...over });
const m = (matchId: string, seats: MahjongCsMatch["seats"], players: MahjongCsMatchPlayer[], over: Partial<MahjongCsMatch> = {}): MahjongCsMatch =>
  ({ matchId, label: matchId, seats, players, status: "reporting", ...over });
const event = { eventDate: "2099-12-01" };

// A(a,b,c 上位2名・c は欠席で確定) → M(A1位・A2位) → F(M1位・d・e)
const rounds = (request: boolean): MahjongCsRound[] => [
  { type: "prelim", label: "予選", advanceCount: 2, matches: [m("A", [P("a"), P("b"), P("c")],
    [pl("a", { points: 9, rank: 1 }), pl("b", { points: 5, rank: 2 }), pl("c", { rank: 3, absent: true, absentBy: "a" })],
    { status: "completed", ...(request ? { redoRequest: { lineUserId: "c", requestedAt: "t", points: 10 } } : {}) })] },
  { type: "prelim", label: "準決勝", advanceCount: 1, matches: [m("M", [T("A", 1), T("A", 2)], [pl("a"), pl("b")])] },
  { type: "final", label: "決勝", advanceCount: 1, matches: [m("F", [T("M", 1), P("d"), P("e")], [pl("d"), pl("e")])] },
];
const find = (r: MahjongCsRound[], id: string) => r.flatMap((x) => x.matches).find((x) => x.matchId === id)!;

test("前の卓に承認待ちの申請があれば、その卓から勝ち上がりが入る卓は待つ", () => {
  const r = rounds(true);
  expect(waitingUpstreamRedo(event, r, find(r, "M"))).toBe(true);
});

test("申請が無い（却下・取り下げ・承認で処理済み）なら待たない", () => {
  const r = rounds(false);
  expect(waitingUpstreamRedo(event, r, find(r, "M"))).toBe(false);
});

test("待つのは申請のある卓の直後の卓だけ。申請のある卓そのもの・その先の卓は待たない", () => {
  const r = rounds(true);
  expect(waitingUpstreamRedo(event, r, find(r, "A"))).toBe(false);
  expect(waitingUpstreamRedo(event, r, find(r, "F"))).toBe(false);
});

test("もう承認できない申請（次の卓に結果が入っている）は数えない（次の卓が永久に止まらないように）", () => {
  const r = rounds(true);
  find(r, "M").players[0].points = 1;
  expect(waitingUpstreamRedo(event, r, find(r, "M"))).toBe(false);
});
