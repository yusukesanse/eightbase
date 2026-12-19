/**
 * 麻雀CS（新方式）の「試合ごとに半荘の回数を選ぶ」: 管理者の setHanchan と、半荘が複数の卓の申告。
 * 回数1（未設定）の卓の動きは csMahjongAutoRank.test.ts が固定している（ここでは変えていないことだけ確かめる）。
 */
jest.mock("@/lib/auth", () => ({ requireGameUser: jest.fn() }));
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/adminAuth", () => ({ checkAdminAuth: jest.fn().mockResolvedValue("admin@example.com") }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(true) }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));
jest.mock("firebase-admin/firestore", () => {
  const deleteSentinel = Symbol("FieldValue.delete");
  return { FieldValue: { delete: jest.fn(() => deleteSentinel) } };
});

import { PATCH } from "@/app/api/mahjong/cs/match/route";
import { handleAdminCsFix } from "@/lib/gameCs/fix";
import { requireGameUser } from "@/lib/auth";
import { getDb } from "@/lib/firebaseAdmin";
import { writeAuditLog } from "@/lib/auditLog";
import { buildRunningRounds } from "@/lib/mahjongCsBracket";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { MAHJONG_CS_RULES, POKER_CS_RULES } from "@/lib/gameCsRules";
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
function seed(over: Record<string, unknown> = {}, collection = "mahjongCsEvents"): Db {
  const db = makeCsDb();
  (getDb as jest.Mock).mockReturnValue(db);
  db._set(collection, "cs1", { csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 6,
    priorityUserIds: [], entries: [], entrants, rounds: buildRunningRounds(draft, entrants), createdAt: "", updatedAt: "", ...over });
  return db;
}
const send = (uid: string, body: Record<string, unknown>, matchId = "A") => {
  (requireGameUser as jest.Mock).mockResolvedValue(uid);
  return PATCH({ json: async () => ({ csEventId: "cs1", matchId, ...body }) } as unknown as NextRequest);
};
const fix = (b: unknown, rules = MAHJONG_CS_RULES) => handleAdminCsFix(
  { json: async () => b } as unknown as NextRequest, { params: Promise.resolve({ csEventId: "cs1" }) }, rules);
const setHanchan = (matchId: string, count: unknown) => fix({ action: "setHanchan", matchId, count });
const event = (db: Db) => db._get("mahjongCsEvents", "cs1") as unknown as MahjongCsEvent;
const match = (db: Db, id = "A"): MahjongCsMatch => event(db).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const ranks = (db: Db, id = "A") => Object.fromEntries(match(db, id).players.map((p) => [p.lineUserId, p.rank]));
const dto = (db: Db, uid: string, id = "A") => toPublicCs(event(db), uid, MAHJONG_CS_RULES).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const reportAll = async (lists: number[][]) => {
  let res;
  for (const [i, id] of ["a", "b", "c", "d"].entries()) res = await send(id, { hanchanPoints: lists[i] });
  return res!;
};

beforeEach(() => jest.clearAllMocks());

describe("管理者が試合ごとに半荘の回数を選ぶ（setHanchan）", () => {
  test("進行中の卓に回数を入れられる（席が埋まっていない卓も）。監査ログを残し、1回に戻すと未設定に戻る", async () => {
    const db = seed();
    expect((await setHanchan("A", 2)).status).toBe(200);
    expect((await setHanchan("F", 3)).status).toBe(200);
    expect(match(db).hanchanCount).toBe(2);
    expect(match(db, "F").hanchanCount).toBe(3);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cs.hanchanSet", actor: "admin@example.com",
      meta: { csEventId: "cs1", matchId: "A", from: 1, count: 2, cleared: false } }));
    expect((await setHanchan("A", 1)).status).toBe(200);
    expect("hanchanCount" in match(db)).toBe(false);
  });

  test("1〜99の整数以外は 400（5回以上も選べる）", async () => {
    const db = seed();
    for (const count of [0, -1, 100, 1.5, "2", null, undefined]) expect((await setHanchan("A", count)).status).toBe(400);
    expect((await setHanchan("A", 8)).status).toBe(200);
    expect((await setHanchan("F", 99)).status).toBe(200);
    expect(match(db).hanchanCount).toBe(8);
    expect(match(db, "F").hanchanCount).toBe(99);
  });

  test("申告が入った卓で回数を変えると、その卓の申告が消えて申告待ちに戻る（欠席の印は残す）。監査ログに消したことを残す", async () => {
    const db = seed();
    await setHanchan("A", 2);
    // 同点の着順選びの途中まで進める（a と b が同点・a は着順を選び済み）
    await reportAll([[35000, 25000], [25000, 35000], [30000, 30000], [10000, 10000]]);
    await send("a", { tieRank: 3, tiebreakRound: 1, expectedStatus: "tiebreak" });
    expect(match(db).status).toBe("tiebreak");
    // 画面が古くて「申告が消えます」を確かめていない変更（clear なし）は断り、申告を残す
    const stale = await setHanchan("A", 3);
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe("申告が入っています。もう一度選んでください");
    expect(match(db)).toMatchObject({ status: "tiebreak", hanchanCount: 2 });
    expect(match(db).players.find((p) => p.lineUserId === "a")).toMatchObject({ points: 60000, tiebreakPoints: [3] });
    const res = await fix({ action: "setHanchan", matchId: "A", count: 3, clear: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ cleared: true });
    expect(match(db)).toMatchObject({ status: "reporting", hanchanCount: 3 });
    for (const p of match(db).players) {
      expect(p).toMatchObject({ points: null, rank: null });
      expect(p.hanchanPoints).toBeUndefined();
      expect(p.tiebreakPoints).toBeUndefined();
    }
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cs.hanchanSet",
      meta: { csEventId: "cs1", matchId: "A", from: 2, count: 3, cleared: true } }));
    // 消したあとは新しい回数で申告できる
    expect((await send("a", { hanchanPoints: [25000, 25000, 25000] })).status).toBe(200);
  });

  test("1回の卓の申告も消える。欠席の印は残る", async () => {
    const db = seed();
    await send("a", { points: 25000 });
    await send("a", { action: "absent", targetUserId: "d", absent: true });
    expect((await fix({ action: "setHanchan", matchId: "A", count: 2, clear: true })).status).toBe(200);
    expect(match(db).players.map((p) => p.points)).toEqual([null, null, null, null]);
    expect(match(db).players.find((p) => p.lineUserId === "d")).toMatchObject({ absent: true, absentBy: "a" });
  });

  test("確定済みの卓と、次の卓に結果が入っている卓は 409（何も変えない）", async () => {
    const db = seed();
    for (const [i, id] of ["a", "b", "c", "d"].entries()) await send(id, { points: [40000, 30000, 20000, 10000][i] });
    const done = await setHanchan("A", 2);
    expect(done.status).toBe(409);
    expect((await done.json()).error).toBe("確定済みの試合は変えられません");
    // 次の卓（決勝）に結果が入っているのに、前の卓が未確定に見える状態（データの食い違い）でも変えさせない
    const ev = structuredClone(event(db));
    ev.rounds[0].matches[0].status = "reporting";
    ev.rounds[1].matches[0].players[0].points = 30000;
    db._set("mahjongCsEvents", "cs1", ev as unknown as Record<string, unknown>);
    const res = await setHanchan("A", 2);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("次の卓に結果が入っているため変えられません");
    expect(match(db).hanchanCount).toBeUndefined();
    expect(match(db).players.map((p) => p.points)).toEqual([40000, 30000, 20000, 10000]);
  });

  test("進行中でないCS・旧形式・麻雀以外は変えられない", async () => {
    seed({ status: "closed" });
    expect((await setHanchan("A", 2)).status).toBe(409);
    seed({ status: "finished" });
    expect((await setHanchan("A", 2)).status).toBe(409);
    seed({ capacity: undefined });
    expect((await setHanchan("A", 2)).status).toBe(409);
    const db = seed({}, "pokerCsEvents");
    expect((await fix({ action: "setHanchan", matchId: "A", count: 2 }, POKER_CS_RULES)).status).toBe(409);
    expect((db._get("pokerCsEvents", "cs1") as unknown as MahjongCsEvent).rounds[0].matches[0].hanchanCount).toBeUndefined();
  });

});

describe("半荘が複数の試合を管理者が直す（editMatch）", () => {
  const results = (points: number[]) => ["a", "b", "c", "d"].map((id, i) => ({ lineUserId: id, points: points[i], rank: i + 1 }));
  const edit = (points: number[], over: Record<string, unknown> = {}) => fix({ action: "editMatch", matchId: "A", results: results(points), ...over });

  test("各人の持ち点の合計と着順で確定できる（合計は 100,000 × 回数）。半荘ごとの値は消え、上位が次の卓へ入る", async () => {
    const db = seed();
    await setHanchan("A", 2);
    await reportAll([[40000, 40000], [30000, 30000], [20000, 20000], [10000, 11000]]);
    // 1回ぶんの合計（100,000）は通さない
    const bad = await edit([40000, 30000, 20000, 10000]);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("200,000点");
    expect(match(db).status).toBe("reporting");
    // 1半荘の上限（200,000）を超える合計も、回数ぶんの範囲なら入れられる
    const res = await edit([250000, 30000, 20000, -100000]);
    expect(res.status).toBe(200);
    expect(match(db).status).toBe("completed");
    expect(match(db).players.map((p) => [p.lineUserId, p.points, p.rank])).toEqual([["a", 250000, 1], ["b", 30000, 2], ["c", 20000, 3], ["d", -100000, 4]]);
    expect(match(db).players.every((p) => !("hanchanPoints" in p))).toBe(true);
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["a", "b", "e", "f"]);
    // 公開DTOは壊れない（回数は残り、半荘ごとの値は出ない）
    const m = dto(db, "a");
    expect(m).toMatchObject({ status: "completed", hanchanCount: 2 });
    expect(m.players.every((p) => !("hanchanPoints" in p))).toBe(true);
  });

  test("範囲は回数ぶんまで（半荘2回なら ±400,000）。1回の卓は今までどおり ±200,000", async () => {
    seed();
    await setHanchan("A", 2);
    expect((await edit([500000, -100000, -100000, -100000])).status).toBe(400);
    seed();
    expect((await edit([250000, -50000, -50000, -50000])).status).toBe(400);
    expect((await edit([40000, 30000, 20000, 10000])).status).toBe(200);
  });

  test("管理者が合計だけ入れて欠席のまま確定した卓で「来ていた」が承認されたら、合計だけの人も申告待ちに戻り、全員が入れ直すと確定する", async () => {
    const db = seed();
    await setHanchan("A", 2);
    await send("a", { hanchanPoints: [40000, 10000] });
    await send("a", { action: "absent", targetUserId: "d", absent: true });
    await fix({ action: "editMatch", matchId: "A", absentUserIds: ["d"],
      results: [{ lineUserId: "a", points: 90000, rank: 1 }, { lineUserId: "b", points: 60000, rank: 2 }, { lineUserId: "c", points: 20000, rank: 3 }] });
    await send("d", { action: "redoRequest" });
    const requestedAt = match(db).redoRequest!.requestedAt;
    await send("a", { action: "redoApprove", requestedAt });
    await send("b", { action: "redoApprove", requestedAt });
    expect(match(db).status).toBe("reporting");
    expect(match(db).players.map((p) => p.points)).toEqual([null, null, null, null]);
    await reportAll([[40000, 40000], [30000, 30000], [20000, 20000], [10000, 10000]]);
    expect(match(db).status).toBe("completed");
    expect(ranks(db)).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  });

  test("欠席のまま確定もできる（合計は見ない。欠席者は最下位）", async () => {
    const db = seed();
    await setHanchan("A", 2);
    await send("a", { hanchanPoints: [40000, 10000] });
    const res = await fix({ action: "editMatch", matchId: "A", absentUserIds: ["d"],
      results: [{ lineUserId: "a", points: 90000, rank: 1 }, { lineUserId: "b", points: 60000, rank: 2 }, { lineUserId: "c", points: 20000, rank: 3 }] });
    expect(res.status).toBe(200);
    expect(match(db).status).toBe("completed");
    expect(ranks(db)).toEqual({ a: 1, b: 2, c: 3, d: 4 });
    expect(match(db).players.find((p) => p.lineUserId === "d")).toMatchObject({ absent: true, absentBy: "admin", points: null });
    expect(match(db).players.every((p) => !("hanchanPoints" in p))).toBe(true);
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["a", "b", "e", "f"]);
  });
});

describe("半荘2回の卓の申告", () => {
  const two = async () => { const db = seed(); await setHanchan("A", 2); await setHanchan("F", 2); return db; };

  test("全員そろうまで確定しない。そろったら合計の多い順に着順が付き、上位が次の卓へ進む（次の卓の回数は残る）", async () => {
    const db = await two();
    for (const [id, list] of [["a", [40000, 10000]], ["b", [30000, 40000]], ["c", [20000, 25000]]] as const) {
      const res = await send(id, { hanchanPoints: list });
      expect(await res.json()).toMatchObject({ completed: false, waiting: true, matchStatus: "reporting" });
    }
    expect(match(db).players.find((p) => p.lineUserId === "a")).toMatchObject({ points: 50000, hanchanPoints: [40000, 10000] });
    const res = await send("d", { hanchanPoints: [10000, 25000] });
    expect(await res.json()).toMatchObject({ completed: true, matchStatus: "completed" });
    expect(ranks(db)).toEqual({ b: 1, a: 2, c: 3, d: 4 });
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["a", "b", "e", "f"]);
    expect(match(db, "F").hanchanCount).toBe(2);
    // 次の卓へ進んだ人に、前の卓の値は持ち越さない
    expect(match(db, "F").players.every((p) => p.points === null && p.hanchanPoints === undefined)).toBe(true);
  });

  test("個数が回数と違う・1つの数だけ（古い画面）は 400。1回の卓に半荘ごとの値を送っても 400", async () => {
    const db = await two();
    expect((await send("a", { hanchanPoints: [25000] })).status).toBe(400);
    expect((await send("a", { hanchanPoints: [25000, 25000, 25000] })).status).toBe(400);
    expect((await send("a", { points: 50000 })).status).toBe(400);
    expect((await send("a", { hanchanPoints: [25000, 25050] })).status).toBe(400);
    expect(match(db).players.every((p) => p.points === null)).toBe(true);
    seed();
    expect((await send("a", { hanchanPoints: [25000, 25000] })).status).toBe(400);
  });

  test("合計が10万点でない半荘があれば確定せず、何番目の半荘かを応答と公開DTOで卓の全員に出す。直すと確定する", async () => {
    const db = await two();
    const res = await reportAll([[40000, 40000], [30000, 30000], [20000, 20000], [10000, 11000]]);
    expect(await res.json()).toMatchObject({ completed: false, mismatch: true, matchStatus: "reporting",
      error: "第2半荘の合計が 101,000 点です。10万点になるよう入れ直してください" });
    expect(dto(db, "a")).toMatchObject({ hanchanCount: 2, totalMismatch: 101000, totalMismatchHanchan: 2 });
    expect(match(db, "F").players).toHaveLength(2);
    const fixed = await send("d", { hanchanPoints: [10000, 10000] });
    expect(await fixed.json()).toMatchObject({ completed: true });
    expect(ranks(db)).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  });

  test("合計が同じなら連対数の多いほうが上", async () => {
    const db = await two();
    await reportAll([[45000, 5000], [30000, 20000], [15000, 60000], [10000, 15000]]);
    expect(match(db).status).toBe("completed");
    expect(ranks(db)).toEqual({ c: 1, b: 2, a: 3, d: 4 });
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["b", "c", "e", "f"]);
  });

  test("合計も連対数も同じなら着順決めへ進み、同点の人が着順を選ぶと確定する", async () => {
    const db = await two();
    const res = await reportAll([[35000, 25000], [25000, 35000], [30000, 30000], [10000, 10000]]);
    expect(await res.json()).toMatchObject({ completed: false, mismatch: false, matchStatus: "tiebreak" });
    expect(dto(db, "a")).toMatchObject({ tiebreakMine: true, tieRankOptions: [2, 3], tiebreakRound: 1 });
    expect(dto(db, "c").tiebreakMine).toBe(false);
    await send("a", { tieRank: 3, tiebreakRound: 1, expectedStatus: "tiebreak" });
    const done = await send("b", { tieRank: 2, tiebreakRound: 1, expectedStatus: "tiebreak" });
    expect(await done.json()).toMatchObject({ completed: true });
    expect(ranks(db)).toEqual({ c: 1, b: 2, a: 3, d: 4 });
    expect(match(db).players.find((p) => p.lineUserId === "a")!.points).toBe(60000);
  });

  test("選んだ着順が重なったら2回目の着順選びへ進み、選び直すと確定する", async () => {
    const db = await two();
    await reportAll([[35000, 25000], [25000, 35000], [30000, 30000], [10000, 10000]]);
    await send("a", { tieRank: 2, tiebreakRound: 1, expectedStatus: "tiebreak" });
    const clash = await send("b", { tieRank: 2, tiebreakRound: 1, expectedStatus: "tiebreak" });
    expect(await clash.json()).toMatchObject({ completed: false, matchStatus: "tiebreak" });
    expect(dto(db, "a")).toMatchObject({ tiebreakMine: true, tiebreakRound: 2, tiebreakSubmitted: false, tieRankOptions: [2, 3], rankConflict: true });
    // 1回目の番号のままの送信（古い画面）は受けない
    expect((await send("a", { tieRank: 2, tiebreakRound: 1, expectedStatus: "tiebreak" })).status).toBe(409);
    await send("a", { tieRank: 2, tiebreakRound: 2, expectedStatus: "tiebreak" });
    const done = await send("b", { tieRank: 3, tiebreakRound: 2, expectedStatus: "tiebreak" });
    expect(await done.json()).toMatchObject({ completed: true });
    expect(ranks(db)).toEqual({ c: 1, a: 2, b: 3, d: 4 });
    expect(match(db).players.find((p) => p.lineUserId === "b")).toMatchObject({ points: 60000, hanchanPoints: [25000, 35000] });
  });

  test("欠席者がいる卓は合計を確かめず、欠席者は最下位。公開DTOは半荘ごとの値を返す", async () => {
    const db = await two();
    await send("a", { hanchanPoints: [40000, 10000] });
    await send("b", { hanchanPoints: [30000, 30000] });
    await send("c", { hanchanPoints: [20000, 20000] });
    const res = await send("a", { action: "absent", targetUserId: "d", absent: true });
    expect(res.status).toBe(200);
    expect(match(db).status).toBe("completed");
    expect(ranks(db)).toEqual({ b: 1, a: 2, c: 3, d: 4 });
    expect(dto(db, "b").players.find((p) => p.displayName === "a")).toMatchObject({ points: 50000, hanchanPoints: [40000, 10000] });
  });

  test("「来ていた」申請は数なしで通る（数を送っても使わない・残さない）。承認されたら欠席だけ外して申告待ちに戻る", async () => {
    const db = await two();
    await send("a", { hanchanPoints: [40000, 5000] });
    await send("b", { hanchanPoints: [30000, 35000] });
    await send("c", { hanchanPoints: [20000, 20000] });
    await send("a", { action: "absent", targetUserId: "d", absent: true });
    const req = await send("d", { action: "redoRequest" });
    expect(req.status).toBe(200);
    expect(match(db).redoRequest!.points).toBeUndefined();
    expect("points" in dto(db, "a").redoRequest!).toBe(false);
    // 古い画面が数を送っても残さない
    expect((await send("d", { action: "redoRequest", points: 25000 })).status).toBe(200);
    expect(match(db).redoRequest!.points).toBeUndefined();
    const requestedAt = match(db).redoRequest!.requestedAt;
    // 値を使わないので、通過していた人（a・b）全員の承認が要る
    await send("a", { action: "redoApprove", requestedAt });
    expect(match(db).status).toBe("completed");
    const ok = await send("b", { action: "redoApprove", requestedAt });
    expect(ok.status).toBe(200);
    expect(match(db).status).toBe("reporting");
    expect(match(db).players.find((p) => p.lineUserId === "d")).toMatchObject({ points: null });
    expect(match(db).players.find((p) => p.lineUserId === "d")!.absent).toBeUndefined();
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["e", "f"]);
    await send("d", { hanchanPoints: [10000, 40000] });
    expect(match(db).status).toBe("completed");
    expect(ranks(db)).toEqual({ b: 1, d: 2, a: 3, c: 4 });
    expect(match(db, "F").players.map((p) => p.lineUserId).sort()).toEqual(["b", "d", "e", "f"]);
  });
});

test("決勝卓を半荘2回で最後まで申告すると、大会が終了して優勝が決まる", async () => {
  const db = seed();
  await setHanchan("F", 2);
  for (const [i, id] of ["a", "b", "c", "d"].entries()) await send(id, { points: [40000, 30000, 20000, 10000][i] });
  const lists: Record<string, number[]> = { a: [10000, 20000], b: [20000, 5000], e: [30000, 45000], f: [40000, 30000] };
  for (const id of ["a", "b", "e", "f"]) await send(id, { hanchanPoints: lists[id] }, "F");
  expect(event(db).status).toBe("finished");
  expect(event(db).championId).toBe("e");
  expect(ranks(db, "F")).toEqual({ e: 1, f: 2, a: 3, b: 4 });
});

test("回数を選んでいない卓は今までどおり（1つの持ち点・公開DTOに半荘のキーを足さない）", async () => {
  const db = seed();
  for (const [i, id] of ["a", "b", "c", "d"].entries()) await send(id, { points: [20000, 40000, 10000, 30000][i] });
  expect(ranks(db)).toEqual({ b: 1, d: 2, a: 3, c: 4 });
  const m = dto(db, "a");
  expect("hanchanCount" in m).toBe(false);
  expect(m.players.every((p) => !("hanchanPoints" in p))).toBe(true);
});
