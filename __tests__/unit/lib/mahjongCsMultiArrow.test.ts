/** 麻雀CS: 1つの卓から着順ごとに行き先を分ける（追加の矢印 moreTo） */
import { arrowsOf, canvasToRounds, connect, disconnect, incomingCount, removeTable, setMoreTo, type CanvasDraft } from "@/lib/mahjongCsCanvas";
import { applyCompletedMatch, buildRunningRounds, validateBracket } from "@/lib/mahjongCsBracket";
import { splitAdvanceText } from "@/components/mahjong/cs/matchOps";
import { cutsFor, evaluateScoreMatch } from "@/lib/gameCsMatch";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { MAHJONG_CS_RULES, POKER_CS_RULES } from "@/lib/gameCsRules";
import type { MahjongCsCanvasTable, MahjongCsEvent } from "@/types";

const table = (id: string, to: string | null, extra: Partial<MahjongCsCanvasTable> = {}): MahjongCsCanvasTable =>
  ({ id, to, x: 0, y: 0, advanceCount: 1, playerIds: [], ...extra });
const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
const entrants = ids.map((id) => ({ lineUserId: id, displayName: id, rank: 1, seed: false }));
// p0: 1・2位→決勝、3位→準決勝。p1: 上位3名→準決勝。準決勝: 上位2名→決勝
const tables = () => [
  table("p0", "f", { advanceCount: 2, moreTo: [{ to: "s", count: 1 }], playerIds: ["a", "b", "c", "d"] }),
  table("p1", "s", { x: 1, advanceCount: 3, playerIds: ["e", "f", "g", "h"] }),
  table("s", "f", { advanceCount: 2 }),
  table("f", null, { advanceCount: 3 }),
];
const ticket = (fromMatchId: string, place: number) => ({ kind: "ticket", fromMatchId, place });

test("着順は上から続けて受け持つ。段は決勝までのいちばん長い道のりで数え、札は着順ごとに行き先へ入る", () => {
  expect(arrowsOf(tables()[0])).toEqual([{ to: "f", count: 2, from: 1 }, { to: "s", count: 1, from: 3 }]);
  expect(incomingCount(tables(), "s")).toBe(4);
  expect(incomingCount(tables(), "f")).toBe(4);
  const out = canvasToRounds(tables());
  expect(out.errors).toEqual([]);
  expect(out.rounds.map((r) => [r.label, r.matches.map((m) => m.label)])).toEqual([["予選", ["予選A卓", "予選B卓"]], ["準決勝", ["準決勝卓"]], ["決勝", ["決勝卓"]]]);
  const [p0, p1] = out.rounds[0].matches;
  expect(p0).toMatchObject({ advanceCount: 3, advanceCuts: [2] });
  expect(p1).not.toHaveProperty("advanceCuts");
  expect(out.rounds[1].matches[0].seats).toEqual([ticket("p0", 3), ticket("p1", 1), ticket("p1", 2), ticket("p1", 3)]);
  expect(out.rounds[2].matches[0].seats).toEqual([ticket("p0", 1), ticket("p0", 2), ticket("s", 1), ticket("s", 2)]);
  // 札は直前のラウンドに限らない（予選 → 決勝）
  expect(validateBracket(out.rounds, ids)).toEqual([]);
});

test("当日: 確定すると 1・2位は決勝へ、3位は準決勝へ入る。参加者には着順ごとの行き先を返す（確定後も）", () => {
  const running = buildRunningRounds(canvasToRounds(tables()).rounds, entrants);
  const event = { status: "running", capacity: 8, rounds: running, entrants, entries: [] } as unknown as MahjongCsEvent;
  const text = (e: MahjongCsEvent) => splitAdvanceText(toPublicCs(e, "a", MAHJONG_CS_RULES).rounds[0].matches[0].advanceTo!);
  expect(text(event)).toBe("1・2位→決勝卓／3位→準決勝卓");
  expect(toPublicCs(event, "a", MAHJONG_CS_RULES).rounds[0].matches[1]).not.toHaveProperty("advanceTo");
  const p0 = running[0].matches[0];
  p0.status = "completed";
  p0.players = ["b", "a", "d", "c"].map((id, i) => ({ lineUserId: id, displayName: id, points: 40000 - i * 10000, rank: i + 1 }));
  const out = applyCompletedMatch(running, "p0", entrants);
  expect(out.rounds[2].matches[0].players.map((p) => p.lineUserId)).toEqual(["b", "a"]);
  expect(out.rounds[1].matches[0].players.map((p) => p.lineUserId)).toEqual(["d"]);
  expect(text({ ...event, rounds: out.rounds })).toBe("1・2位→決勝卓／3位→準決勝卓");
});

test.each([
  ["合計が3名を超える", [{ to: "s", count: 2 }], "予選A卓: 勝ち抜け人数は行き先の合計で1〜3名にしてください"],
  ["同じ卓へ2本", [{ to: "f", count: 1 }], "卓(p0): 同じ卓へ2本の矢印は引けません"],
  ["行き先の卓が無い", [{ to: "x", count: 1 }], "卓(p0): 追加の行き先の卓がありません"],
  ["輪になる", [{ to: "p1", count: 1 }], "矢印が輪になっています"],
])("確定できない: %s", (_, moreTo, error) => {
  const t = tables();
  t[0].moreTo = moreTo;
  if (error.includes("輪")) t[1].moreTo = [{ to: "p0", count: 1 }];
  expect(canvasToRounds(t).errors).toContain(error);
});

test("麻雀以外では使えない。矢印の無い卓（決勝）には付けられない", () => {
  expect(canvasToRounds(tables(), POKER_CS_RULES).errors).toContain("卓(p0): 追加の行き先は使えません");
  const t = tables();
  t[3].moreTo = [{ to: "s", count: 1 }];
  expect(canvasToRounds(t).errors).toContain("卓(f): 矢印が出ていない卓に追加の行き先は付けられません");
});

test("setMoreTo: 不正な行き先（自分・1本目と同じ・重複・無い卓・3本目）は外す。卓の削除・付け替え・矢印を消すと追従する", () => {
  const d: CanvasDraft = { seedUserIds: [], tables: tables() };
  const before = JSON.stringify(d);
  const more = (x: CanvasDraft) => x.tables[0].moreTo;
  expect(more(setMoreTo(d, "p0", [{ to: "p0", count: 1 }, { to: "f", count: 1 }, { to: "x", count: 1 }, { to: "s", count: 3 }]))).toBeUndefined();
  expect(more(setMoreTo(d, "p0", [{ to: "s", count: 1 }, { to: "s", count: 1 }, { to: "p1", count: 2 }, { to: "f", count: 1 }]))).toEqual([{ to: "s", count: 1 }, { to: "p1", count: 2 }]);
  expect(more(removeTable(d, "s"))).toBeUndefined();
  expect(more(connect(d, "p0", "s"))).toBeUndefined();
  expect(more(disconnect(d, "p0"))).toBeUndefined();
  expect(JSON.stringify(d)).toBe(before);
});

test("同点の境目: 矢印の切れ目（2位と3位）も境目にする。決勝は今までどおり", () => {
  expect(cutsFor(false, 3, [2])).toEqual([2, 3]);
  expect(cutsFor(false, 2)).toEqual([2]);
  expect(cutsFor(true, 3, [2])).toEqual([1, 2, 3]);
  const players = [40000, 20000, 20000, 20000].map((points, i) => ({ lineUserId: ids[i], displayName: ids[i], points, rank: null }));
  // 上位3名が同じ卓へ進むだけなら 2位と3位の同点は決めなくてよいが、行き先が分かれるなら決める
  expect(evaluateScoreMatch(players.slice(0, 3).concat({ ...players[3], points: 10000 }), cutsFor(false, 3)).status).toBe("completed");
  expect(evaluateScoreMatch(players.slice(0, 3).concat({ ...players[3], points: 10000 }), cutsFor(false, 3, [2])).status).toBe("tiebreak");
});
