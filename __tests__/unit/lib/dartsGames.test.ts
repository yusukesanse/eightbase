/** ダーツCSの3ゲーム（各ゲームの自分の順位 → リーグと同じ配点の合計）の純関数。 */
import { dartsRankPoints, isLegacyDartsMatch, parseDartsGames, withDartsTotals } from "@/lib/gameCs/dartsGames";

const g = (countUp: number, zeroOne: number, cricket: number) => ({ countUp, zeroOne, cricket });
const pl = (id: string, over: Record<string, unknown> = {}) => ({ lineUserId: id, displayName: id, points: null, rank: null, ...over });

test("4人: 1位8・2位5.5・3位3.5・4位1 を3ゲームぶん足す", () => {
  expect(dartsRankPoints([g(1, 4, 1), g(2, 3, 2), g(3, 2, 3), g(4, 1, 4)])).toEqual([8 + 1 + 8, 5.5 + 3.5 + 5.5, 3.5 + 5.5 + 3.5, 1 + 8 + 1]);
});

test("3人は 8・4.5・1、2人は 8・1", () => {
  expect(dartsRankPoints([g(1, 1, 1), g(2, 2, 2), g(3, 3, 3)])).toEqual([24, 13.5, 3]);
  expect(dartsRankPoints([g(1, 2, 1), g(2, 1, 2)])).toEqual([17, 10]);
});

test("同じ順位を入れた人は、占める順位の点の平均。1,1,3,4 も 1,1,2,3 も同じ扱い", () => {
  // CU: a・b が同点1位＝(8+5.5)/2=6.75 ずつ、c は3位（3.5）、d は4位（1）
  const want = [6.75 + 8 + 8, 6.75 + 5.5 + 5.5, 3.5 * 3, 3];
  expect(dartsRankPoints([g(1, 1, 1), g(1, 2, 2), g(3, 3, 3), g(4, 4, 4)])).toEqual(want);
  expect(dartsRankPoints([g(1, 1, 1), g(1, 2, 2), g(2, 3, 3), g(3, 4, 4)])).toEqual(want);
});

test("3人が同じ順位（割り切れない平均）でも、同じ入力なら合計はぴったり同じ（小数2桁に丸める）", () => {
  // 3ゲームとも a・b・c が同点1位＝17/3 ずつ。足す順が違っても一致する
  const [a, b, c, d] = dartsRankPoints([g(1, 1, 1), g(1, 1, 1), g(1, 1, 1), g(4, 4, 4)]);
  expect([a, b, c, d]).toEqual([17, 17, 17, 3]);
  const [x, y] = dartsRankPoints([g(1, 1, 4), g(4, 1, 1), g(1, 4, 1), g(1, 1, 1)]);
  expect(x).toBe(y);
  expect(x).toBe(12.33);
});

test("順位は3つとも 1〜8（既定）の整数。上限は引数で狭められる", () => {
  expect(parseDartsGames(g(1, 4, 8))).toEqual(g(1, 4, 8));
  for (const bad of [g(0, 1, 1), g(1.5, 1, 1), g(1, 1, 9), g(612, 0, 240), { countUp: 1, zeroOne: 2 }, { countUp: "1", zeroOne: 2, cricket: 3 }, null, "x"]) {
    expect(parseDartsGames(bad)).toBeNull();
  }
  expect(parseDartsGames(g(1, 1, 4), 3)).toBeNull();
});

test("全員そろうまで points は空。そろうと合計pt。欠席者は人数 n に数えない", () => {
  const a = pl("a", { dartsGames: g(1, 1, 1) }), b = pl("b", { dartsGames: g(2, 2, 2) });
  expect(withDartsTotals([a, b, pl("c")]).map((p) => p.points)).toEqual([null, null, null]);
  // c が欠席＝2人の表（8・1）
  expect(withDartsTotals([a, b, pl("c", { absent: true })]).map((p) => p.points)).toEqual([24, 3, null]);
  // 4人の卓で1人欠席: 残った人が「4位」を入れていても3人の表（8・4.5・1）の最下位
  const d = pl("d", { dartsGames: g(4, 4, 4) });
  expect(withDartsTotals([a, b, pl("c", { absent: true }), d]).map((p) => p.points)).toEqual([24, 13.5, null, 3]);
  // そろったあとに1人欠けたら（欠席の取り消し）申告待ちに戻る
  expect(withDartsTotals([{ ...a, points: 24 }, { ...b, points: 3 }, pl("c")]).map((p) => p.points)).toEqual([null, null, null]);
});

test("points だけの人がいる卓は旧形式", () => {
  expect(isLegacyDartsMatch([pl("a"), pl("b", { dartsGames: g(1, 1, 1) })])).toBe(false);
  expect(isLegacyDartsMatch([pl("a", { points: 12, dartsGames: g(1, 1, 1) })])).toBe(false);
  expect(isLegacyDartsMatch([pl("a", { points: 500 }), pl("b")])).toBe(true);
});
