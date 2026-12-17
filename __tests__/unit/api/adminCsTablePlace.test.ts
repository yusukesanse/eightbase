/** 麻雀CS: 編成の「A卓・B卓のどちらで何回目か」（place）の保存・検証・引き継ぎ */
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/adminAuth", () => ({ checkAdminAuth: jest.fn().mockResolvedValue("admin@example.com") }));
jest.mock("@/lib/mahjong", () => ({ getActiveSeason: jest.fn(), computeStandings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(false) }));
jest.mock("firebase-admin/firestore", () => {
  const deleteSentinel = Symbol("FieldValue.delete");
  return { FieldValue: { delete: jest.fn(() => deleteSentinel) } };
});

import { PATCH } from "@/app/api/admin/mahjong/cs/[csEventId]/route";
import { POST as FIX } from "@/app/api/admin/mahjong/cs/[csEventId]/fix/route";
import { PATCH as POKER_PATCH } from "@/app/api/admin/poker/cs/[csEventId]/route";
import { getDb } from "@/lib/firebaseAdmin";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { MAHJONG_CS_RULES, POKER_CS_RULES } from "@/lib/gameCsRules";
import { makeCsDb } from "../../helpers/csDb";
import type { MahjongCsEvent, MahjongCsRound } from "@/types";
import type { NextRequest } from "next/server";

const body = (b: unknown) => ({ json: async () => b } as unknown as NextRequest);
const ctx = () => ({ params: Promise.resolve({ csEventId: "cs1" }) });
const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];

function seed(collection: "mahjongCsEvents" | "pokerCsEvents" = "mahjongCsEvents") {
  const db = makeCsDb();
  db._set(collection, "cs1", {
    seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "closed", capacity: 8, priorityUserIds: [],
    entries: ids.map((id, i) => ({ lineUserId: id, displayName: id, tier: "M3", rank: 100000,
      enteredAt: `2099-11-01T00:0${i}:00Z`, state: "confirmed" })),
    entrants: ids.map((id) => ({ lineUserId: id, displayName: id, rank: 100000, seed: false })),
    rounds: [], createdAt: "2099-11-01T00:00:00Z", updatedAt: "",
  });
  (getDb as jest.Mock).mockReturnValue(db);
  return db;
}
// 2卓 → 決勝（各卓2名通過）。p0 が左
const canvas = (p0: object = {}, p1: object = {}) => ({ tables: [
  { id: "p0", x: 0, y: 500, advanceCount: 2, to: "f", playerIds: ["a", "b", "c", "d"], ...p0 },
  { id: "p1", x: 300, y: 500, advanceCount: 2, to: "f", playerIds: ["e", "f", "g", "h"], ...p1 },
  { id: "f", x: 150, y: 0, advanceCount: 3, to: null, playerIds: [] },
] });
const save = (c: unknown, action = "saveBracket") => PATCH(body({ action, seedUserIds: [], canvas: c }), ctx());
const stored = (db: ReturnType<typeof makeCsDb>, collection = "mahjongCsEvents") => db._get(collection, "cs1") as unknown as MahjongCsEvent;
const B2 = { table: "B", turn: 2 };

test("下書き: place を保存する。無い卓にはフィールドごと書かない（余分なキーも落とす）", async () => {
  const db = seed();
  expect((await save(canvas({ place: { ...B2, extra: 1 } }))).status).toBe(200);
  const tables = stored(db).bracket!.canvas!.tables;
  expect(tables[0].place).toEqual(B2);
  expect(tables[1]).not.toHaveProperty("place");
});

test.each([
  ["turn 0", { table: "A", turn: 0 }], ["turn 小数", { table: "A", turn: 1.5 }], ["turn 51", { table: "A", turn: 51 }],
  ["turn 文字列", { table: "A", turn: "1" }], ["table C", { table: "C", turn: 1 }], ["形が違う", "A1"],
])("下書き: place の %s は 400 で保存しない", async (_, place) => {
  const db = seed();
  expect((await save(canvas({ place }))).status).toBe(400);
  expect(stored(db)).not.toHaveProperty("bracket");
});

test("麻雀以外（ポーカー）に place が来たら 400", async () => {
  const db = seed("pokerCsEvents");
  const res = await POKER_PATCH(body({ action: "saveBracket", seedUserIds: [], canvas: canvas({ place: B2 }) }), ctx());
  expect(res.status).toBe(400);
  expect(stored(db, "pokerCsEvents")).not.toHaveProperty("bracket");
});

test("同じ枠の重複は下書きなら保存でき、確定は 400 で止まる", async () => {
  const db = seed();
  const dup = canvas({ place: { table: "A", turn: 1 } }, { place: { table: "A", turn: 1 } });
  expect((await save(dup)).status).toBe(200);
  const res = await save(dup, "confirmBracket");
  expect(res.status).toBe(400);
  expect((await res.json()).errors).toContain("準決勝: A卓1回目が重なっています");
  expect(stored(db).status).toBe("closed");
});

test("確定: 対局に place が入る。編成に戻しても canvas の手直しは残る", async () => {
  const db = seed();
  expect((await save(canvas({ place: B2 }), "confirmBracket")).status).toBe(200);
  const running = stored(db);
  expect(running.status).toBe("running");
  expect(running.rounds.map((r) => r.matches.map((m) => [m.label, m.place]))).toEqual([
    [["準決勝B卓2", B2], ["準決勝A卓1", { table: "A", turn: 1 }]], [["決勝卓", { table: "A", turn: 1 }]],
  ]);
  expect((await FIX(body({ action: "resetBracket" }), ctx())).status).toBe(200);
  const back = stored(db);
  expect(back.status).toBe("closed");
  expect(back.bracket!.canvas!.tables[0].place).toEqual(B2);
  expect(back.bracket!.canvas!.tables[1]).not.toHaveProperty("place");
});

test("締切後に参加者を外しても canvas の place は残る", async () => {
  const db = seed();
  await save(canvas({ place: B2 }));
  expect((await PATCH(body({ action: "removeEntry", lineUserId: "a" }), ctx())).status).toBe(200);
  const tables = stored(db).bracket!.canvas!.tables;
  expect(tables[0]).toMatchObject({ place: B2, playerIds: ["b", "c", "d"] });
  expect(tables[1]).not.toHaveProperty("place");
});

test("ポーカーの確定: 命名は今までどおりで、対局に place を持たない", async () => {
  const db = seed("pokerCsEvents");
  const res = await POKER_PATCH(body({ action: "confirmBracket", seedUserIds: [], canvas: canvas() }), ctx());
  expect(res.status).toBe(200);
  const rounds = stored(db, "pokerCsEvents").rounds;
  expect(rounds.map((r) => r.matches.map((m) => m.label))).toEqual([["準決勝A卓", "準決勝B卓"], ["決勝卓"]]);
  for (const m of rounds.flatMap((r) => r.matches)) expect(m).not.toHaveProperty("place");
  const dto = toPublicCs(stored(db, "pokerCsEvents"), "a", POKER_CS_RULES);
  for (const m of dto.rounds.flatMap((r) => r.matches)) expect(m).not.toHaveProperty("place");
});

test("利用者向けデータ: 麻雀は対局ごとに place を返し、place の無い進行中CSは null", async () => {
  const db = seed();
  await save(canvas({ place: B2 }), "confirmBracket");
  const dto = toPublicCs(stored(db), "a", MAHJONG_CS_RULES);
  expect(dto.rounds.map((r) => r.matches.map((m) => m.place))).toEqual([[B2, { table: "A", turn: 1 }], [{ table: "A", turn: 1 }]]);
  // 確定済みの古いデータ（place 無し・名前は旧命名）
  const old: MahjongCsRound[] = stored(db).rounds.map((r) => ({ ...r, matches: r.matches.map((m, i) => {
    const copy = { ...m, label: r.matches.length > 1 ? `準決勝${"AB"[i]}卓` : m.label };
    delete copy.place;
    return copy;
  }) }));
  const oldDto = toPublicCs({ ...stored(db), rounds: old }, "a", MAHJONG_CS_RULES);
  expect(oldDto.rounds.map((r) => r.matches.map((m) => [m.label, m.place]))).toEqual([
    [["準決勝A卓", null], ["準決勝B卓", null]], [["決勝卓", null]]]);
});
