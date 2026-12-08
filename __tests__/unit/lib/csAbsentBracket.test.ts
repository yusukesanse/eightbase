/** 欠席の持ち越しと、全員欠席の卓の自動確定（勝ち上がりの純関数）。 */
import { applyCompletedMatch, downstreamReported, reopenMatch } from "@/lib/mahjongCsBracket";
import { evaluateScoreMatch, podiumOf } from "@/lib/gameCsMatch";
import { winnerPodium } from "@/lib/gameCsWinnerMatch";
import type { MahjongCsMatch, MahjongCsMatchPlayer, MahjongCsRound } from "@/types";

const P = (id: string) => ({ kind: "player" as const, lineUserId: id });
const T = (m: string, p: number) => ({ kind: "ticket" as const, fromMatchId: m, place: p });
const pl = (id: string, over: Partial<MahjongCsMatchPlayer> = {}): MahjongCsMatchPlayer =>
  ({ lineUserId: id, displayName: id, points: null, rank: null, ...over });
const m = (matchId: string, seats: MahjongCsMatch["seats"], players: MahjongCsMatchPlayer[] = [], status: MahjongCsMatch["status"] = "reporting"): MahjongCsMatch =>
  ({ matchId, label: matchId, seats, players, status });
const entrants = ["a", "b", "c", "d", "e"].map((id) => ({ lineUserId: id, displayName: id, rank: 1, seed: false }));
const find = (rounds: MahjongCsRound[], id: string) => rounds.flatMap((r) => r.matches).find((x) => x.matchId === id)!;

// A(a,b,c 上位2名) → M(A1位・A2位 上位1名) → F(M1位・d・e)
const rounds = (aPlayers: MahjongCsMatchPlayer[]): MahjongCsRound[] => [
  { type: "prelim", label: "予選", advanceCount: 2, matches: [m("A", [P("a"), P("b"), P("c")], aPlayers, "completed")] },
  { type: "prelim", label: "準決勝", advanceCount: 1, matches: [m("M", [T("A", 1), T("A", 2)])] },
  { type: "final", label: "決勝", advanceCount: 1, matches: [m("F", [T("M", 1), P("d"), P("e")], [pl("d"), pl("e")])] },
];

test("欠席のまま通過した人は、次の卓でも欠席（absentBy は carried）。出席者は欠席にならない", () => {
  const out = applyCompletedMatch(rounds([pl("a", { points: 9, rank: 1 }), pl("b", { rank: 2, absent: true, absentBy: "a" }), pl("c", { rank: 3, absent: true, absentBy: "a" })]), "A", entrants);
  expect(find(out.rounds, "M").players).toEqual([pl("a"), pl("b", { absent: true, absentBy: "carried" })]);
  expect(find(out.rounds, "M").status).toBe("reporting");
  expect(out.finished).toBe(false);
});

test("持ち越しで席がそろった卓が全員欠席なら自動確定し、その先の卓へも連鎖する", () => {
  const allAbsent = ["a", "b", "c"].map((id, i) => pl(id, { rank: i + 1, absent: true, absentBy: "x" }));
  const out = applyCompletedMatch(rounds(allAbsent), "A", entrants);
  // M は a・b とも欠席 → 席順で順位を付けて確定 → 1位の a が欠席のまま決勝へ
  expect(find(out.rounds, "M")).toMatchObject({ status: "completed", players: [{ lineUserId: "a", rank: 1, absent: true }, { lineUserId: "b", rank: 2, absent: true }] });
  expect(find(out.rounds, "F").players).toEqual([pl("a", { absent: true, absentBy: "carried" }), pl("d"), pl("e")]);
  expect(find(out.rounds, "F").status).toBe("reporting");
  expect(out.finished).toBe(false);
});

test("決勝まで全員欠席なら大会は終了し、優勝者は無し", () => {
  const r = rounds(["a", "b", "c"].map((id, i) => pl(id, { rank: i + 1, absent: true, absentBy: "x" })));
  r[2].matches[0] = m("F", [T("M", 1), T("M", 2)]);
  r[1].advanceCount = 2;
  const out = applyCompletedMatch(r, "A", entrants);
  expect(find(out.rounds, "F").status).toBe("completed");
  expect(out).toMatchObject({ finished: true });
  expect(out.championId).toBeUndefined();
  expect(podiumOf(find(out.rounds, "F").players)).toEqual({ gold: null, silver: null, bronze: null });
});

test("自動確定した卓（結果は空）の手前を直そうとしたら、結果が入っている扱いで止める", () => {
  const allAbsent = ["a", "b", "c"].map((id, i) => pl(id, { rank: i + 1, absent: true, absentBy: "x" }));
  const out = applyCompletedMatch(rounds(allAbsent), "A", entrants);
  expect(() => applyCompletedMatch(out.rounds, "A", entrants)).toThrow("DOWNSTREAM_REPORTED");
});

test("点数の判定: 欠席者は値が無くても確定を妨げず、出席者の後ろに席順で並ぶ。同点の追加勝負は出席者だけで見る", () => {
  const away = { absent: true, absentBy: "a" };
  const done = evaluateScoreMatch([pl("a", { points: 10 }), pl("b", away), pl("c", { points: 30 }), pl("d", away)], [1]);
  expect(done.status).toBe("completed");
  expect(done.players.map((x) => [x.lineUserId, x.rank])).toEqual([["c", 1], ["a", 2], ["b", 3], ["d", 4]]);
  expect(evaluateScoreMatch([pl("a", { points: 10 }), pl("b", away), pl("c")], [1]).status).toBe("reporting");
  const tie = evaluateScoreMatch([pl("a", { points: 10 }), pl("b", away), pl("c", { points: 10 })], [1]);
  expect(tie).toMatchObject({ status: "tiebreak", tiebreakLevel: { a: 1, c: 1 } });
  // 全員欠席は席順で確定
  expect(evaluateScoreMatch([pl("a", away), pl("b", away)], [1])).toMatchObject({ status: "completed", players: [{ rank: 1 }, { rank: 2 }] });
});

test("表彰: 欠席者の順位は null。ビリヤードの3位決定戦の勝者が欠席なら銅は null", () => {
  expect(podiumOf([pl("a", { rank: 1 }), pl("b", { rank: 2, absent: true }), pl("c", { rank: 3 })])).toEqual({ gold: "a", silver: null, bronze: "c" });
  const r: MahjongCsRound[] = [
    { type: "third", label: "3位決定戦", advanceCount: 1, matches: [m("T", [], [pl("c", { rank: 1, absent: true }), pl("d", { rank: 2, absent: true })], "completed")] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [m("F", [], [pl("a", { rank: 1, points: 1 }), pl("b", { rank: 2, points: 0, absent: true })], "completed")] },
  ];
  expect(winnerPodium(r)).toEqual({ gold: "a", silver: null, bronze: null });
});

describe("確定した卓を未確定に戻す（欠席にされた本人のやり直し）", () => {
  const settled = () => applyCompletedMatch(
    rounds([pl("a", { points: 9, rank: 1 }), pl("b", { points: 5, rank: 2 }), pl("c", { rank: 3, absent: true, absentBy: "a" })]), "A", entrants).rounds;

  test("次の卓に結果が無ければ、札の席と選手を空に戻す（ほかの席は残す）", () => {
    const r = settled();
    expect(find(r, "M").players.map((p) => p.lineUserId)).toEqual(["a", "b"]);
    expect(downstreamReported(r, "A")).toBe(false);
    reopenMatch(r, "A", entrants);
    expect(find(r, "M").players).toEqual([]);
    expect(JSON.stringify(find(r, "M").seats)).not.toMatch(/lineUserId/);
    expect(find(r, "F").players.map((p) => p.lineUserId)).toEqual(["d", "e"]);
  });

  test("次の卓に申告が入っていたら戻せない（確定済み・申告あり・勝者申告の claims）", () => {
    for (const touch of [
      (m: MahjongCsMatch) => { m.players[0].points = 1; },
      (m: MahjongCsMatch) => { m.status = "completed"; },
      (m: MahjongCsMatch) => { m.claims = { a: "a" }; },
    ]) {
      const r = settled();
      touch(find(r, "M"));
      expect(downstreamReported(r, "A")).toBe(true);
      expect(() => reopenMatch(r, "A", entrants)).toThrow("DOWNSTREAM_REPORTED");
    }
  });

  test("決勝は行き先が無いので、いつでも戻せる", () => {
    expect(downstreamReported(settled(), "F")).toBe(false);
  });
});
