/**
 * 麻雀CS（新方式）の申告: 着順は持ち点から自動で付ける。同点の人だけが、同点の人の中での着順を選ぶ。
 * 欠席者のいない卓で合計が100,000点でなければ確定せず、卓の全員に見えるよう公開DTOに合計を返す。
 */
jest.mock("@/lib/auth", () => ({ requireGameUser: jest.fn() }));
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(false) }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));

import { PATCH } from "@/app/api/mahjong/cs/match/route";
import { requireGameUser } from "@/lib/auth";
import { getDb } from "@/lib/firebaseAdmin";
import { buildRunningRounds } from "@/lib/mahjongCsBracket";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { MAHJONG_CS_RULES } from "@/lib/gameCsRules";
import { makeCsDb } from "../../helpers/csDb";
import type { MahjongCsEvent, MahjongCsMatch } from "@/types";
import type { NextRequest } from "next/server";

type Db = ReturnType<typeof makeCsDb>;
const P = (id: string) => ({ kind: "player" as const, lineUserId: id });
const T = (m: string, p: number) => ({ kind: "ticket" as const, fromMatchId: m, place: p });
const ids = ["a", "b", "c", "d", "e", "f"];
const entrants = ids.map((id) => ({ lineUserId: id, displayName: id, rank: 100000, seed: false }));
const draft = [
  { type: "prelim" as const, label: "予選", advanceCount: 2, matches: [
    { matchId: "A", label: "予選A卓", players: [], status: "reporting" as const, seats: [P("a"), P("b"), P("c"), P("d")] }] },
  { type: "final" as const, label: "決勝", advanceCount: 1, matches: [
    { matchId: "F", label: "決勝卓", players: [], status: "reporting" as const, seats: [T("A", 1), T("A", 2), P("e"), P("f")] }] },
];
function seed(): Db {
  const db = makeCsDb();
  (getDb as jest.Mock).mockReturnValue(db);
  db._set("mahjongCsEvents", "cs1", { csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 6,
    priorityUserIds: [], entries: [], entrants, rounds: buildRunningRounds(draft, entrants), createdAt: "", updatedAt: "" });
  return db;
}
const send = (uid: string, body: Record<string, unknown>, matchId = "A") => {
  (requireGameUser as jest.Mock).mockResolvedValue(uid);
  return PATCH({ json: async () => ({ csEventId: "cs1", matchId, ...body }) } as unknown as NextRequest);
};
const event = (db: Db) => db._get("mahjongCsEvents", "cs1") as unknown as MahjongCsEvent;
const match = (db: Db, id = "A"): MahjongCsMatch => event(db).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const ranks = (db: Db, id = "A") => Object.fromEntries(match(db, id).players.map((p) => [p.lineUserId, p.rank]));
const dto = (db: Db, uid: string, id = "A") => toPublicCs(event(db), uid, MAHJONG_CS_RULES).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const reportAll = async (points: number[]) => {
  let res;
  for (const [i, id] of ["a", "b", "c", "d"].entries()) res = await send(id, { points: points[i] });
  return res!;
};

test("着順は送らなくても、持ち点の高い順に付く", async () => {
  const db = seed();
  const res = await reportAll([20000, 40000, 10000, 30000]);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ completed: true, matchStatus: "completed" });
  expect(match(db).status).toBe("completed");
  expect(ranks(db)).toEqual({ b: 1, d: 2, a: 3, c: 4 });
  expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["b", "d", "e", "f"]);
});

test("持ち点と食い違う着順を送られても無視する（点数順で確定する）", async () => {
  const db = seed();
  for (const [i, id] of ["a", "b", "c", "d"].entries()) {
    expect((await send(id, { points: [20000, 40000, 10000, 30000][i], rank: i + 1 })).status).toBe(200);
  }
  expect(match(db).status).toBe("completed");
  expect(ranks(db)).toEqual({ b: 1, d: 2, a: 3, c: 4 });
});

test("同点があると確定せず、同点の人だけが同点の中での着順を選ぶ", async () => {
  const db = seed();
  const res = await reportAll([30000, 30000, 25000, 15000]);
  expect(await res.json()).toMatchObject({ completed: false, matchStatus: "tiebreak" });
  expect(match(db).status).toBe("tiebreak");
  expect(match(db, "F").players.map((p) => p.lineUserId)).toEqual(["e", "f"]);
  // 公開DTO: 同点の人だけ対象。選べる着順は同点の人の位置（1着・2着）
  expect(dto(db, "a")).toMatchObject({ tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false, tieRankOptions: [1, 2] });
  expect(dto(db, "c").tiebreakMine).toBe(false);
  expect("tieRankOptions" in dto(db, "c")).toBe(false);

  // 対象外の人は選べない。範囲外の着順は 400
  expect((await send("c", { tieRank: 3, tiebreakRound: 1 })).status).toBe(409);
  expect((await send("a", { tieRank: 3, tiebreakRound: 1 })).status).toBe(400);
  expect((await send("a", { tieRank: 2, tiebreakRound: 1 })).status).toBe(200);
  expect(match(db).status).toBe("tiebreak");
  expect(dto(db, "a")).toMatchObject({ tiebreakSubmitted: true, tiebreakValue: 2 });
  const done = await send("b", { tieRank: 1, tiebreakRound: 1 });
  expect(await done.json()).toMatchObject({ completed: true, matchStatus: "completed" });
  expect(ranks(db)).toEqual({ b: 1, a: 2, c: 3, d: 4 });
  expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["a", "b", "e", "f"]);
});

test("選んだ着順が重なったら確定せず、全員に重なりを知らせて選び直す。古い回の送信は 409", async () => {
  const db = seed();
  await reportAll([40000, 20000, 20000, 20000]);
  expect(dto(db, "b").tieRankOptions).toEqual([2, 3, 4]);
  expect(dto(db, "a").rankConflict).toBe(false);
  await send("b", { tieRank: 2, tiebreakRound: 1 });
  await send("c", { tieRank: 2, tiebreakRound: 1 });
  await send("d", { tieRank: 4, tiebreakRound: 1 });
  expect(match(db).status).toBe("tiebreak");
  // 選んだ着順（2・2・4）が選べる着順（2・3・4）と一致しないので、同点の3人とも選び直す（番号を詰めない）。
  // 対象でない a にも重なりが見える
  expect(dto(db, "a")).toMatchObject({ rankConflict: true, tiebreakMine: false });
  expect(dto(db, "b")).toMatchObject({ rankConflict: true, tiebreakMine: true, tiebreakRound: 2, tieRankOptions: [2, 3, 4], tiebreakSubmitted: false });
  expect(dto(db, "d")).toMatchObject({ tiebreakMine: true, tiebreakRound: 2 });
  const stale = await send("b", { tieRank: 3, tiebreakRound: 1 });
  expect(stale.status).toBe(409);
  expect((await stale.json()).error).toBe("画面が古くなっています。更新してください");
  await send("b", { tieRank: 3, tiebreakRound: 2 });
  await send("c", { tieRank: 2, tiebreakRound: 2 });
  expect(match(db).status).toBe("tiebreak");
  await send("d", { tieRank: 4, tiebreakRound: 2 });
  expect(match(db).status).toBe("completed");
  expect(ranks(db)).toEqual({ a: 1, c: 2, b: 3, d: 4 });
});

test("着順を選んでいる間に、持ち点の申告（古い画面）が来たら 409 で何も変えない", async () => {
  const db = seed();
  await reportAll([30000, 30000, 25000, 15000]);
  const before = structuredClone(match(db));
  expect((await send("a", { points: 31000 })).status).toBe(409);
  expect((await send("c", { points: 24000, expectedStatus: "reporting" })).status).toBe(409);
  expect(match(db)).toEqual(before);
});

test("欠席者のいない卓で合計が100,000点でないと確定せず、合計を卓の全員に見せる。入れ直すと確定する", async () => {
  const db = seed();
  const res = await reportAll([40000, 30000, 20000, 9000]);
  const json = await res.json();
  expect(json).toMatchObject({ completed: false, mismatch: true, matchStatus: "reporting",
    error: "合計が 99,000 点です。10万点になるよう入れ直してください" });
  expect(match(db).status).toBe("reporting");
  for (const uid of ["a", "b", "c", "d"]) expect(dto(db, uid).totalMismatch).toBe(99000);
  expect((await (await send("d", { points: 10000 })).json()).completed).toBe(true);
  expect(ranks(db)).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  expect("totalMismatch" in dto(db, "a")).toBe(false);
});

test("全員そろうまでは合計の不一致を出さない", async () => {
  const db = seed();
  await send("a", { points: 99900 });
  await send("b", { points: 99900 });
  expect("totalMismatch" in dto(db, "a")).toBe(false);
  expect(dto(db, "a").tiebreakMine).toBe(false);
});

test("申告済みの人には自分の前回の値がDTOで返る（「申告を修正」でシートに入れる）", async () => {
  const db = seed();
  await send("a", { points: 32000 });
  expect(dto(db, "a").players.find((p) => p.isMe)?.points).toBe(32000);
});

test.each([25000, 0, 100000, 26000, 24000, -1200, 33300])("デモの補完: 自分が %i 点でも止まらず、4人とも別の値で合計100,000点になる", async (points) => {
  const db = seed();
  // 補完されるのはダミー（entries の demoDummy）だけ。同卓の b・c・d をダミーにする
  db._set("mahjongCsEvents", "cs1", { ...db._get("mahjongCsEvents", "cs1"), demoDummy: true,
    entries: ["b", "c", "d"].map((lineUserId) => ({ lineUserId, demoDummy: true })) });
  const res = await send("a", { points });
  expect(await res.json()).toMatchObject({ completed: true });
  const pts = match(db).players.map((p) => p.points as number);
  expect(match(db).players.find((p) => p.lineUserId === "a")?.points).toBe(points);
  expect(new Set(pts).size).toBe(4);
  expect(pts.reduce((s, x) => s + x, 0)).toBe(100000);
});

test("M-8: 申告の応答に同卓者の lineUserId（championId）を出さない", async () => {
  seed();
  await reportAll([40000, 30000, 20000, 10000]);
  for (const id of ["a", "b", "e"]) await send(id, { points: 25000 }, "F");
  const res = await send("f", { points: 25000 }, "F");
  const json = await res.json();
  expect(json).not.toHaveProperty("championId");
  expect(JSON.stringify(json)).not.toMatch(/"(a|b|e|f)"/);
});
