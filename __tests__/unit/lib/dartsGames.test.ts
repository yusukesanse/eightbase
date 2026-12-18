/** ダーツCSの3ゲーム（順位ポイント）の純関数。 */
import { dartsRankPoints, isLegacyDartsMatch, parseDartsGames, withDartsTotals } from "@/lib/gameCs/dartsGames";

const g = (countUp: number, zeroOne: number, cricket: number) => ({ countUp, zeroOne, cricket });
const pl = (id: string, over: Record<string, unknown> = {}) => ({ lineUserId: id, displayName: id, points: null, rank: null, ...over });

test("4人: ゲームごとに1位4pt〜4位1pt。01 は少ないほうが上", () => {
  // CU: a>b>c>d / 01: d<c<b<a / CR: a>b>c>d
  expect(dartsRankPoints([g(700, 90, 300), g(600, 60, 200), g(500, 30, 100), g(400, 0, 0)])).toEqual([4 + 1 + 4, 3 + 2 + 3, 2 + 3 + 2, 1 + 4 + 1]);
});

test("同じ値は同じ順位＝同じptで、次の順位は飛ばす", () => {
  // CU: a・b が同点1位（4pt・4pt）、c は3位（2pt）
  expect(dartsRankPoints([g(500, 0, 0), g(500, 0, 0), g(100, 0, 0)])).toEqual([4 + 4 + 4, 4 + 4 + 4, 2 + 4 + 4]);
});

test("3人・2人でも1位は4pt", () => {
  expect(dartsRankPoints([g(3, 0, 3), g(2, 10, 2), g(1, 20, 1)])).toEqual([12, 9, 6]);
  expect(dartsRankPoints([g(1, 5, 9), g(2, 0, 9)])).toEqual([3 + 3 + 4, 4 + 4 + 4]);
});

test("値は3つとも 0〜1,000,000 の整数", () => {
  expect(parseDartsGames(g(0, 0, 1_000_000))).toEqual(g(0, 0, 1_000_000));
  for (const bad of [g(-1, 0, 0), g(1.5, 0, 0), g(0, 0, 1_000_001), { countUp: 1, zeroOne: 2 }, { countUp: "1", zeroOne: 2, cricket: 3 }, null, "x"]) {
    expect(parseDartsGames(bad)).toBeNull();
  }
});

test("全員そろうまで points は空。そろうと合計pt。欠席者は順位に数えない", () => {
  const a = pl("a", { dartsGames: g(3, 0, 3) }), b = pl("b", { dartsGames: g(2, 5, 2) });
  expect(withDartsTotals([a, b, pl("c")]).map((p) => p.points)).toEqual([null, null, null]);
  expect(withDartsTotals([a, b, pl("c", { absent: true })]).map((p) => p.points)).toEqual([12, 9, null]);
  // そろったあとに1人欠けたら（欠席の取り消し）申告待ちに戻る
  expect(withDartsTotals([{ ...a, points: 12 }, { ...b, points: 9 }, pl("c")]).map((p) => p.points)).toEqual([null, null, null]);
});

test("points だけの人がいる卓は旧形式", () => {
  expect(isLegacyDartsMatch([pl("a"), pl("b", { dartsGames: g(1, 1, 1) })])).toBe(false);
  expect(isLegacyDartsMatch([pl("a", { points: 12, dartsGames: g(1, 1, 1) })])).toBe(false);
  expect(isLegacyDartsMatch([pl("a", { points: 500 }), pl("b")])).toBe(true);
});
