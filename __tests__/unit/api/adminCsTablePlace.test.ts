/** 麻雀CS: 台の指定（place）はやめた（来ても保存しない）。代わりに卓ごとの半荘の回数（hanchanCount）を保存・検証・引き継ぐ */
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

test("下書き: 以前の画面が付けた place が来ても弾かないが、保存はしない（台の指定はやめた）", async () => {
  const db = seed();
  expect((await save(canvas({ place: { ...B2, extra: 1 } }))).status).toBe(200);
  for (const t of stored(db).bracket!.canvas!.tables) expect(t).not.toHaveProperty("place");
});

test("下書き: 半荘の回数（2〜99）を保存する。1回・未指定の卓にはフィールドごと書かない", async () => {
  const db = seed();
  expect((await save(canvas({ hanchanCount: 3 }, { hanchanCount: 1 }))).status).toBe(200);
  const tables = stored(db).bracket!.canvas!.tables;
  expect(tables[0].hanchanCount).toBe(3);
  expect(tables[1]).not.toHaveProperty("hanchanCount");
  expect(tables[2]).not.toHaveProperty("hanchanCount");
  expect((await save(canvas({ hanchanCount: 99 }))).status).toBe(200);
});

test.each([0, -1, 1.5, 100, "2", null])("下書き: 半荘の回数 %p は 400 で保存しない", async (hanchanCount) => {
  const db = seed();
  expect((await save(canvas({ hanchanCount }))).status).toBe(400);
  expect(stored(db)).not.toHaveProperty("bracket");
});

test("麻雀以外（ポーカー）に半荘の回数が来たら 400", async () => {
  const db = seed("pokerCsEvents");
  const res = await POKER_PATCH(body({ action: "saveBracket", seedUserIds: [], canvas: canvas({ hanchanCount: 2 }) }), ctx());
  expect(res.status).toBe(400);
  expect(stored(db, "pokerCsEvents")).not.toHaveProperty("bracket");
});

test("確定: 卓に持たせた半荘の回数が対局に入り、編成に戻しても canvas に残る。締切後に参加者を外しても残る", async () => {
  const db = seed();
  expect((await save(canvas({ hanchanCount: 2 }), "confirmBracket")).status).toBe(200);
  expect(stored(db).rounds.map((r) => r.matches.map((m) => m.hanchanCount))).toEqual([[2, undefined], [undefined]]);
  expect(toPublicCs(stored(db), "a", MAHJONG_CS_RULES).rounds[0].matches[0].hanchanCount).toBe(2);
  expect((await FIX(body({ action: "resetBracket" }), ctx())).status).toBe(200);
  expect(stored(db).bracket!.canvas!.tables[0].hanchanCount).toBe(2);
  expect((await PATCH(body({ action: "removeEntry", lineUserId: "a" }), ctx())).status).toBe(200);
  expect(stored(db).bracket!.canvas!.tables[0]).toMatchObject({ hanchanCount: 2, playerIds: ["b", "c", "d"] });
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

test("同じ枠（以前の place）が重なっていても確定できる。対局に place は入らず、卓名は段＋左からの英字", async () => {
  const db = seed();
  const dup = canvas({ place: { table: "A", turn: 1 } }, { place: { table: "A", turn: 1 } });
  expect((await save(dup, "confirmBracket")).status).toBe(200);
  const running = stored(db);
  expect(running.status).toBe("running");
  expect(running.rounds.map((r) => r.matches.map((m) => m.label))).toEqual([["準決勝A卓", "準決勝B卓"], ["決勝卓"]]);
  for (const m of running.rounds.flatMap((r) => r.matches)) expect(m).not.toHaveProperty("place");
  expect((await FIX(body({ action: "resetBracket" }), ctx())).status).toBe(200);
  for (const t of stored(db).bracket!.canvas!.tables) expect(t).not.toHaveProperty("place");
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

test("利用者向けデータ: 新しく確定した麻雀の対局は place が null。place つきで確定済みの大会はそのまま返す", async () => {
  const db = seed();
  await save(canvas({ place: B2 }), "confirmBracket");
  const dto = toPublicCs(stored(db), "a", MAHJONG_CS_RULES);
  expect(dto.rounds.map((r) => r.matches.map((m) => [m.label, m.place]))).toEqual([
    [["準決勝A卓", null], ["準決勝B卓", null]], [["決勝卓", null]]]);
  // 台の指定があった頃に確定した大会（place あり）
  const old: MahjongCsRound[] = stored(db).rounds.map((r) => ({ ...r, matches: r.matches.map((m, i) => ({ ...m, place: { table: "AB"[i] as "A" | "B", turn: 1 } })) }));
  const oldDto = toPublicCs({ ...stored(db), rounds: old }, "a", MAHJONG_CS_RULES);
  expect(oldDto.rounds.map((r) => r.matches.map((m) => m.place))).toEqual([[{ table: "A", turn: 1 }, { table: "B", turn: 1 }], [{ table: "A", turn: 1 }]]);
});

test("追加の矢印（moreTo）は下書きに保存する（黙って消さない）。形が不正・麻雀以外は 400", async () => {
  const db = seed();
  const more = [{ to: "f", count: 1 }];
  // p0 の1本目を別の卓へ向け、決勝へは追加の矢印で入る形（確定できるかは問わない。下書きは形だけ確かめる）
  expect((await save(canvas({ to: "p1", moreTo: [{ ...more[0], extra: 1 }] }))).status).toBe(200);
  expect(stored(db).bracket!.canvas!.tables[0].moreTo).toEqual(more);
  expect(stored(db).bracket!.canvas!.tables[1]).not.toHaveProperty("moreTo");
  for (const bad of [[{ to: "f", count: 0 }], [{ to: "f", count: 3 }], [{ to: 1, count: 1 }], "f", [more[0], more[0], more[0]]]) {
    expect((await save(canvas({ moreTo: bad }))).status).toBe(400);
  }
  seed("pokerCsEvents");
  expect((await POKER_PATCH(body({ action: "saveBracket", seedUserIds: [], canvas: canvas({ moreTo: more }) }), ctx())).status).toBe(400);
});
