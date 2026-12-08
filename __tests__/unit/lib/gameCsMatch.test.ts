import { cutsFor, evaluateMahjongMatch, evaluateScoreMatch, markAbsent, podiumOf, rejoin, reportedIn, sameTieGroup, tieRankOptions, withPoints, withTiebreak } from "@/lib/gameCsMatch";
import type { MahjongCsMatchPlayer } from "@/types";

const p = (id: string, points: number | null, tiebreakPoints?: number[]): MahjongCsMatchPlayer =>
  ({ lineUserId: id, displayName: id, points, rank: null, ...(tiebreakPoints ? { tiebreakPoints } : {}) });
const ranks = (r: { players: MahjongCsMatchPlayer[] }) => Object.fromEntries(r.players.map((x) => [x.lineUserId, x.rank]));

test("cutsFor: 決勝以外は通過人数、決勝は1・2・3", () => {
  expect(cutsFor(false, 2)).toEqual([2]);
  expect(cutsFor(true, 1)).toEqual([1, 2, 3]);
});

test("未申告がいれば申告待ち", () => {
  expect(evaluateScoreMatch([p("a", 10), p("b", null)], [1]).status).toBe("reporting");
});

test("同点がなければ確定し、高い順に順位", () => {
  const r = evaluateScoreMatch([p("a", 10), p("b", 30), p("c", 20)], [1]);
  expect(r.status).toBe("completed");
  expect(r.players.map((x) => x.lineUserId)).toEqual(["b", "c", "a"]);
  expect(ranks(r)).toEqual({ b: 1, c: 2, a: 3 });
});

test("上位2名通過で1位と2位が同点（通過する人どうし）は追加勝負しない", () => {
  const r = evaluateScoreMatch([p("a", 50), p("b", 50), p("c", 10)], cutsFor(false, 2));
  expect(r.status).toBe("completed");
  expect(ranks(r)).toEqual({ a: 1, b: 1, c: 3 });
});

test("上位2名通過で2位と3位が同点（境目）は追加勝負", () => {
  const r = evaluateScoreMatch([p("a", 90), p("b", 50), p("c", 50), p("d", 10)], cutsFor(false, 2));
  expect(r.status).toBe("tiebreak");
  expect(r.tiebreakIds.sort()).toEqual(["b", "c"]);
  expect(r.tiebreakLevel).toEqual({ b: 1, c: 1 });
});

test("上位2名通過で3位と4位が同点（通過しない人どうし）は追加勝負しない", () => {
  const r = evaluateScoreMatch([p("a", 90), p("b", 80), p("c", 10), p("d", 10)], cutsFor(false, 2));
  expect(r.status).toBe("completed");
  expect(ranks(r)).toEqual({ a: 1, b: 2, c: 3, d: 3 });
});

test("上位1名通過で1位が3人同点なら3人とも追加勝負", () => {
  const r = evaluateScoreMatch([p("a", 50), p("b", 50), p("c", 50), p("d", 10)], cutsFor(false, 1));
  expect(r.tiebreakIds.sort()).toEqual(["a", "b", "c"]);
});

test("追加勝負は全員がそろうまで待つ（先に入れた人だけで決めない）", () => {
  const r = evaluateScoreMatch([p("a", 90), p("b", 50, [7]), p("c", 50), p("d", 10)], cutsFor(false, 2));
  expect(r.status).toBe("tiebreak");
  expect(r.tiebreakIds.sort()).toEqual(["b", "c"]);
});

test("追加勝負で決着すれば確定", () => {
  const r = evaluateScoreMatch([p("a", 90), p("b", 50, [3]), p("c", 50, [7]), p("d", 10)], cutsFor(false, 2));
  expect(r.status).toBe("completed");
  expect(ranks(r)).toEqual({ a: 1, c: 2, b: 3, d: 4 });
});

test("追加勝負でまた同点なら、その人だけ2回目", () => {
  const r = evaluateScoreMatch(
    [p("a", 50, [9]), p("b", 50, [5]), p("c", 50, [5]), p("d", 10)], cutsFor(false, 2));
  // a は1回目で1位に決まり、b と c が 2位/3位の境目で再び同点
  expect(r.status).toBe("tiebreak");
  expect(r.tiebreakIds.sort()).toEqual(["b", "c"]);
  expect(r.tiebreakLevel).toEqual({ b: 2, c: 2 });
  const done = evaluateScoreMatch(
    [p("a", 50, [9]), p("b", 50, [5, 1]), p("c", 50, [5, 4]), p("d", 10)], cutsFor(false, 2));
  expect(ranks(done)).toEqual({ a: 1, c: 2, b: 3, d: 4 });
});

test("決勝は1-2位・2-3位・3-4位のどの境目の同点も追加勝負", () => {
  const cuts = cutsFor(true, 1);
  expect(evaluateScoreMatch([p("a", 50), p("b", 50), p("c", 30), p("d", 10)], cuts).tiebreakIds.sort()).toEqual(["a", "b"]);
  expect(evaluateScoreMatch([p("a", 90), p("b", 50), p("c", 50), p("d", 10)], cuts).tiebreakIds.sort()).toEqual(["b", "c"]);
  expect(evaluateScoreMatch([p("a", 90), p("b", 70), p("c", 10), p("d", 10)], cuts).tiebreakIds.sort()).toEqual(["c", "d"]);
});

test("決勝の4位と5位の同点は追加勝負しない", () => {
  const r = evaluateScoreMatch([p("a", 90), p("b", 70), p("c", 50), p("d", 10), p("e", 10)], cutsFor(true, 1));
  expect(r.status).toBe("completed");
});

test("withTiebreak は指定の回の値を入れ、前の回は残す（入れ直しは上書き）", () => {
  const players = [p("b", 50, [5]), p("c", 50, [5])];
  expect(withTiebreak(players, "b", 2, 1)[0].tiebreakPoints).toEqual([5, 1]);
  expect(withTiebreak(players, "b", 1, 8)[0].tiebreakPoints).toEqual([8]);
});

test("podiumOf は順位から金銀銅。3名未満なら銅は null", () => {
  const r = evaluateScoreMatch([p("a", 10), p("b", 30), p("c", 20)], cutsFor(true, 1));
  expect(podiumOf(r.players)).toEqual({ gold: "b", silver: "c", bronze: "a" });
  const two = evaluateScoreMatch([p("a", 10), p("b", 30)], cutsFor(true, 1));
  expect(podiumOf(two.players)).toEqual({ gold: "b", silver: "a", bronze: null });
});

describe("麻雀: 着順は持ち点から自動。同点の人だけ着順を選ぶ（小さい着順が上）", () => {
  test("同点がなければ持ち点の高い順で確定", () => {
    const r = evaluateMahjongMatch([p("a", 20000), p("b", 40000), p("c", 10000), p("d", 30000)]);
    expect(r.status).toBe("completed");
    expect(ranks(r)).toEqual({ b: 1, d: 2, a: 3, c: 4 });
  });
  test("通過に関係ない3・4着の同点でも、着順を選ぶまで確定しない", () => {
    const r = evaluateMahjongMatch([p("a", 40000), p("b", 30000), p("c", 15000), p("d", 15000)]);
    expect(r.status).toBe("tiebreak");
    expect(r.tiebreakLevel).toEqual({ c: 1, d: 1 });
  });
  test("選んだ着順の小さいほうが上。重なったら同点の全員が次の回で選び直す", () => {
    const done = evaluateMahjongMatch([p("a", 40000), p("b", 30000), p("c", 15000, [4]), p("d", 15000, [3])]);
    expect(done.status).toBe("completed");
    expect(ranks(done)).toEqual({ a: 1, b: 2, d: 3, c: 4 });
    // 2・2・4 は選べる着順（2・3・4）と一致しないので、3人とも次の回で選び直す（M-1）
    const again = evaluateMahjongMatch([p("a", 40000), p("b", 20000, [2]), p("c", 20000, [2]), p("d", 20000, [4])]);
    expect(again.status).toBe("tiebreak");
    expect(again.tiebreakLevel).toEqual({ b: 2, c: 2, d: 2 });
    expect(ranks(again)).toMatchObject({ a: 1, b: 2, c: 2, d: 2 });
  });
  test("4人の合計が100,000点でなければ申告待ちのまま、合計を返す", () => {
    const r = evaluateMahjongMatch([p("a", 40000), p("b", 30000), p("c", 20000), p("d", 9000)]);
    expect(r).toMatchObject({ status: "reporting", total: 99000 });
    expect(evaluateMahjongMatch([p("a", 40000), p("b", 30000), p("c", 20000), p("d", null)]).total).toBeUndefined();
  });
});

describe("追加勝負の途中の欠席・復帰（2026-12-08 追加決定）", () => {
  const away = (x: MahjongCsMatchPlayer): MahjongCsMatchPlayer => ({ ...x, absent: true, absentBy: "z" });

  test("今の回の値を出していない同点の人を欠席にすると、その人は同点の組の中で最下位になり、残りで確定する", () => {
    // 上位1名通過。a,b,c が 100 で同点。a,b は追加勝負を出し、c は出さずに帰った
    const r = evaluateScoreMatch([p("a", 100, [5]), p("b", 100, [9]), away(p("c", 100)), p("d", 50)], [1]);
    expect(r.status).toBe("completed");
    expect(ranks(r)).toEqual({ b: 1, a: 2, c: 3, d: 4 });
  });

  test("欠席にしたあとも残りの人が同点なら、その人たちだけ追加勝負が続く（欠席者は対象にしない）", () => {
    const r = evaluateScoreMatch([p("a", 100), p("b", 100, [9]), away(p("c", 100)), p("d", 50)], [1]);
    expect(r).toMatchObject({ status: "tiebreak", tiebreakLevel: { a: 1, b: 1 } });
    expect(ranks(r)).toEqual({ a: 1, b: 1, c: 3, d: 4 });
  });

  test("持ち点のある欠席者は持ち点の順位に入り、同点の相手より下になる", () => {
    const r = evaluateScoreMatch([p("a", 100, [1]), away(p("b", 100)), p("c", 300)], [2]);
    expect(r.status).toBe("completed");
    expect(ranks(r)).toEqual({ c: 1, a: 2, b: 3 });
  });

  test("麻雀: 着順選びを出していない人を欠席にすると、選べる着順が詰まり、前に選んだ値は選び直しになる", () => {
    // a 40000 / b,c,d が 20000 で同点（2〜4着）。b=3 c=4 を選んだあと d が欠席 → b,c は 2・3 から選び直す
    const r = evaluateMahjongMatch([p("a", 40000), p("b", 20000, [3]), p("c", 20000, [4]), away(p("d", 20000))]);
    expect(r).toMatchObject({ status: "tiebreak", tiebreakLevel: { b: 2, c: 2 } });
    expect(ranks(r)).toEqual({ a: 1, b: 2, c: 2, d: 4 });
    expect(tieRankOptions(r, "b")).toEqual([2, 3]);
  });

  test("麻雀（M-1）: 選んだ着順の集合が選べる着順と一致しなければ、番号を詰めずに全員選び直す", () => {
    // 2〜4着の3人が 3・4・4 → 3 を選んだ人を 2着に詰めない
    const r = evaluateMahjongMatch([p("a", 40000), p("b", 20000, [3]), p("c", 20000, [4]), p("d", 20000, [4])]);
    expect(r).toMatchObject({ status: "tiebreak", tiebreakLevel: { b: 2, c: 2, d: 2 } });
    expect(tieRankOptions(r, "b")).toEqual([2, 3, 4]);
    // そろえば選んだ着順のとおり
    const ok = evaluateMahjongMatch([p("a", 40000), p("b", 20000, [3]), p("c", 20000, [4]), p("d", 20000, [2])]);
    expect(ranks(ok)).toEqual({ a: 1, d: 2, b: 3, c: 4 });
  });

  test("申告待ちに戻った卓は、出ていた追加勝負の値を捨てる（顔ぶれの変わった同点に古い値を効かせない）", () => {
    const r = evaluateScoreMatch([p("a", 100, [5]), p("b", 100, [9]), p("c", null)], [1]);
    expect(r.status).toBe("reporting");
    expect(r.players.every((x) => x.tiebreakPoints === undefined)).toBe(true);
    const m = evaluateMahjongMatch([p("a", 30000, [1]), p("b", 30000, [2]), p("c", 20000), p("d", 10000)]);
    expect(m).toMatchObject({ status: "reporting", total: 90000 });
    expect(m.players.every((x) => x.tiebreakPoints === undefined)).toBe(true);
  });

  test("withPoints: 持ち点を書き直したら、その人の追加勝負の値と欠席は消える", () => {
    expect(withPoints(away(p("a", 100, [5])), 200)).toEqual(p("a", 200));
  });

  test("rejoin: 持ち点の無い欠席者が復帰したら、同じ持ち点の組の追加勝負の値だけ捨てる（ほかの組の決着は残す）", () => {
    const out = rejoin([p("a", 100, [5]), p("b", 100, [9]), away(p("c", null))], "c", 100);
    expect(out).toEqual([p("a", 100), p("b", 100), p("c", 100)]);
    expect(rejoin([p("a", 100, [5]), p("b", 100, [9]), away(p("c", null))], "c", 50)).toEqual([p("a", 100, [5]), p("b", 100, [9]), p("c", 50)]);
  });

  describe("markAbsent", () => {
    const players = [p("a", 100, [5]), p("b", 100), p("c", 50), away(p("d", null)), away(p("e", 100))];
    const pre = evaluateScoreMatch(players, [1]);
    const mark = (actor: string, target: string, on = true) => markAbsent(players, actor, target, on, reportedIn(pre), true, true);

    test("追加勝負中: 値を出していない対象者は、出し済みの人・対象でない人が欠席にできる", () => {
      expect(mark("a", "b")).toMatchObject({ ok: true });
      expect(mark("c", "b")).toMatchObject({ ok: true });
    });
    test("追加勝負中: 自分が今の回を出していない人は押せない。出し済みの人は欠席にできない", () => {
      expect(mark("b", "a")).toMatchObject({ ok: false, status: 409 });
      expect(mark("c", "a")).toMatchObject({ ok: false, status: 409, error: "申告済みの人は欠席にできません" });
    });
    test("欠席の取り消し: 追加勝負中は同卓の人も取り消せない（409）。本人はいつでも取り消せない（申告で戻る）", () => {
      expect(mark("a", "d", false)).toMatchObject({ ok: false, status: 409 });
      expect(mark("a", "e", false)).toMatchObject({ ok: false, status: 409 });
      for (const id of ["d", "e"]) {
        expect(mark(id, id, false)).toMatchObject({ ok: false, status: 409 });
        expect(markAbsent(players, id, id, false, reportedIn(pre), true, false)).toMatchObject({ ok: false, status: 409 });
      }
      // 追加勝負でなければ、同卓の別の人は取り消せる
      expect(markAbsent(players, "a", "d", false, reportedIn(pre), true, false)).toMatchObject({ ok: true });
    });
    test("追加勝負中: 同じ同点の組の人だけ欠席にできる（組の外の人は押せない）。欠席から戻った人は押せない", () => {
      const extra = { sameGroup: sameTieGroup(pre) };
      const go = (actor: string, target: string, more = {}) =>
        markAbsent(players, actor, target, true, reportedIn(pre), true, true, { ...extra, ...more });
      expect(go("a", "b")).toMatchObject({ ok: true });
      expect(go("c", "b")).toMatchObject({ ok: false, status: 409, error: "同点の相手だけ欠席にできます" });
      expect(go("a", "b", { returnedIds: ["a"] })).toMatchObject({ ok: false, status: 409 });
    });
  });
});
