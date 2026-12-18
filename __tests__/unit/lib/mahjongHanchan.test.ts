/**
 * 麻雀CSの「1試合＝半荘を複数回」の純関数: 個数の確認・連対数・半荘ごとの10万点確認・順位（合計 → 連対数 → 着順決め）。
 */
import { hanchanMismatch, hanchanRentai, parseHanchanPoints } from "@/lib/gameCs/mahjongHanchan";
import { evaluateMahjongMatch, mahjongTotalMessage, tieRankOptions, withTiebreak } from "@/lib/gameCsMatch";
import type { MahjongCsMatchPlayer } from "@/types";

const sum = (l: number[]) => l.reduce((s, v) => s + v, 0);
const pl = (id: string, list?: number[], over: Partial<MahjongCsMatchPlayer> = {}): MahjongCsMatchPlayer =>
  ({ lineUserId: id, displayName: id, points: list ? sum(list) : null, rank: null, ...(list ? { hanchanPoints: list } : {}), ...over });
const ranks = (players: MahjongCsMatchPlayer[]) => Object.fromEntries(players.map((p) => [p.lineUserId, p.rank]));

test("個数が回数と違う・100点単位でない・数でない値は受け付けない", () => {
  expect(parseHanchanPoints([25000, -1000], 2)).toEqual([25000, -1000]);
  expect(parseHanchanPoints([25000], 2)).toBeNull();
  expect(parseHanchanPoints([25000, 25000, 25000], 2)).toBeNull();
  expect(parseHanchanPoints([25000, 25050], 2)).toBeNull();
  expect(parseHanchanPoints([25000, "25000"], 2)).toBeNull();
  expect(parseHanchanPoints(50000, 2)).toBeNull();
  expect(parseHanchanPoints([25000, 300000], 2)).toBeNull();
});

test("連対数は半荘ごとに1着か2着だった回数。半荘内の同点は同じ着順。値の無い人は数えない", () => {
  expect(hanchanRentai([[40000, 10000], [30000, 20000], [20000, 30000], [10000, 40000]])).toEqual([1, 1, 1, 1]);
  // 1半荘目: 3人が同点の1着（3人とも連対）
  expect(hanchanRentai([[30000, 10000], [30000, 20000], [30000, 30000], [10000, 40000]])).toEqual([1, 1, 2, 1]);
  // 欠席で値の無い人がいる卓は、値を持つ3人の中で着順を数える
  expect(hanchanRentai([[40000], undefined, [30000], [20000]])).toEqual([1, 0, 1, 0]);
});

test("合計が10万点でない最初の半荘を返す", () => {
  expect(hanchanMismatch([[40000, 40000], [30000, 30000], [20000, 20000], [10000, 10000]])).toBeNull();
  expect(hanchanMismatch([[40000, 40000], [30000, 30000], [20000, 20000], [10000, 9000]])).toEqual({ index: 2, total: 99000 });
  expect(mahjongTotalMessage(99000, 2)).toBe("第2半荘の合計が 99,000 点です。10万点になるよう入れ直してください");
  expect(mahjongTotalMessage(99000)).toBe("合計が 99,000 点です。10万点になるよう入れ直してください");
});

test("全員そろうまで確定しない。そろったら持ち点の合計が多い順", () => {
  const three = [pl("a", [40000, 10000]), pl("b", [30000, 40000]), pl("c", [20000, 25000]), pl("d")];
  expect(evaluateMahjongMatch(three).status).toBe("reporting");
  const ev = evaluateMahjongMatch([...three.slice(0, 3), pl("d", [10000, 25000])]);
  expect(ev.status).toBe("completed");
  expect(ranks(ev.players)).toEqual({ b: 1, a: 2, c: 3, d: 4 });
  // points は合計のまま（連対数を足した値を残さない）
  expect(ev.players.find((p) => p.lineUserId === "b")!.points).toBe(70000);
});

test("合計が同じなら連対数が多いほうが上", () => {
  // a: 50,000（1着・4着＝連対1）、b: 50,000（2着・2着＝連対2）
  const ev = evaluateMahjongMatch([pl("a", [45000, 5000]), pl("b", [30000, 20000]), pl("c", [15000, 60000]), pl("d", [10000, 15000])]);
  expect(ev.status).toBe("completed");
  expect(ranks(ev.players)).toEqual({ c: 1, b: 2, a: 3, d: 4 });
  expect(ev.players.find((p) => p.lineUserId === "a")!.points).toBe(50000);
});

test("合計も連対数も同じなら着順決め（同点の人が着順を選ぶ）へ進み、選ぶと確定する", () => {
  // 3人とも 60,000。連対数は c が2（2着・2着）、a と b が1（1着・3着）→ c が1位、a と b が2位の同点
  const ev = evaluateMahjongMatch([pl("a", [35000, 25000]), pl("b", [25000, 35000]), pl("c", [30000, 30000]), pl("d", [10000, 10000])]);
  expect(ev.status).toBe("tiebreak");
  expect([...ev.tiebreakIds].sort()).toEqual(["a", "b"]);
  expect(tieRankOptions(ev, "a")).toEqual([2, 3]);
  // 選んだ着順が重なったら選び直し
  const clash = evaluateMahjongMatch(withTiebreak(withTiebreak(ev.players, "a", 1, 2), "b", 1, 2));
  expect(clash.status).toBe("tiebreak");
  const done = evaluateMahjongMatch(withTiebreak(withTiebreak(ev.players, "a", 1, 3), "b", 1, 2));
  expect(done.status).toBe("completed");
  expect(ranks(done.players)).toEqual({ c: 1, b: 2, a: 3, d: 4 });
  expect(done.players.every((p) => p.points === (p.lineUserId === "d" ? 20000 : 60000))).toBe(true);
});

test("4人そろって合計が10万点でない半荘があれば確定せず、何番目の半荘かと合計を返す", () => {
  const ev = evaluateMahjongMatch([pl("a", [40000, 40000]), pl("b", [30000, 30000]), pl("c", [20000, 20000]), pl("d", [10000, 11000])]);
  expect(ev).toMatchObject({ status: "reporting", total: 101000, hanchan: 2 });
});

test("欠席者（値なし）がいる卓は合計を確かめず、欠席者は最下位", () => {
  const ev = evaluateMahjongMatch([pl("a", [40000, 10000]), pl("b", undefined, { absent: true }), pl("c", [20000, 20000]), pl("d", [10000, 50000])]);
  expect(ev.status).toBe("completed");
  expect(ranks(ev.players)).toEqual({ d: 1, a: 2, c: 3, b: 4 });
});

test("半荘ごとの値が無いのに points だけある人がいる卓は確定させない", () => {
  const ev = evaluateMahjongMatch([pl("a", [40000, 40000]), pl("b", [30000, 30000]), pl("c", [20000, 20000]), { ...pl("d"), points: 20000 }]);
  expect(ev.status).toBe("reporting");
});
