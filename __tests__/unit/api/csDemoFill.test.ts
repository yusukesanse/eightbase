/**
 * お試し環境（demo）のCS: 実在の人が1回申告すると、同じ卓のダミーの結果が入り、全員ダミーの卓も続けて確定する
 *（src/lib/gameCs/demoFill.ts）。本番・ダミー投入していない大会では何も補完しない。
 */
jest.mock("@/lib/auth", () => ({ requireGameUser: jest.fn() }));
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(false) }));
jest.mock("@/lib/adminAuth", () => ({ checkAdminAuth: jest.fn().mockResolvedValue("admin@example.com") }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));

import { PATCH as MAHJONG } from "@/app/api/mahjong/cs/match/route";
import { PATCH as POKER } from "@/app/api/poker/cs/match/route";
import { PATCH as DARTS } from "@/app/api/darts/cs/match/route";
import { PATCH as BILLIARDS } from "@/app/api/billiards/cs/match/route";
import { handleAdminCsPatch } from "@/lib/gameCs/admin";
import { requireGameUser } from "@/lib/auth";
import { getDb } from "@/lib/firebaseAdmin";
import { isProduction } from "@/lib/env";
import { BILLIARDS_CS_RULES, DARTS_CS_RULES, MAHJONG_CS_RULES, POKER_CS_RULES, type GameCsRules } from "@/lib/gameCsRules";
import { makeCsDb } from "../../helpers/csDb";
import type { NextRequest } from "next/server";

type Db = ReturnType<typeof makeCsDb>;
type Body = Record<string, unknown>;
type Match = { matchId: string; status: string; claims?: Record<string, string>;
  players: { lineUserId: string; points: number | null; rank: number | null; absent?: boolean }[] };
type Podium = { gold: string | null; silver: string | null; bronze: string | null };
type Stored = { status: string; championId?: string; podium?: Podium; rounds: { type: string; matches: Match[] }[] };

const tb = (id: string, playerIds: string[], to: string | null, advanceCount: number, x: number, loserTo?: string) =>
  ({ id, x, y: 0, advanceCount, to, ...(loserTo ? { loserTo } : {}), playerIds });

/** me＝ids[0]（最初の卓の先頭）。win / lose は「勝つ申告」「負ける申告」。mate は me と同じ卓の2人目。 */
interface Kit {
  name: string;
  rules: GameCsRules;
  patch: (req: NextRequest) => Promise<Response>;
  ids: string[];
  seeds: string[];
  tables: ReturnType<typeof tb>[];
  first: string;
  others: string[];
  win: Body;
  lose: Body;
  mateBody: Body;
}

const mahjong: Kit = {
  name: "麻雀", rules: MAHJONG_CS_RULES, patch: MAHJONG, seeds: [], first: "A", others: ["B"],
  ids: ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"],
  tables: [tb("A", ["a1", "a2", "a3", "a4"], "F", 2, 0), tb("B", ["b1", "b2", "b3", "b4"], "F", 2, 1), tb("F", [], null, 1, 0)],
  win: { points: 50000 }, lose: { points: 0 }, mateBody: { points: 30000 },
};
const poker: Kit = {
  name: "ポーカー", rules: POKER_CS_RULES, patch: POKER, seeds: ["s"], first: "P", others: ["Q", "R"],
  ids: ["p1", "p2", "p3", "q1", "q2", "q3", "r1", "r2", "r3", "s"],
  tables: [tb("P", ["p1", "p2", "p3"], "F", 1, 0), tb("Q", ["q1", "q2", "q3"], "F", 1, 1), tb("R", ["r1", "r2", "r3"], "F", 1, 2),
    tb("F", ["s"], null, 3, 0)],
  win: { points: 20000 }, lose: { points: 0 }, mateBody: { points: 9000 },
};
const darts: Kit = {
  name: "ダーツ", rules: DARTS_CS_RULES, patch: DARTS, seeds: [], first: "X", others: ["Y"],
  ids: ["x1", "x2", "x3", "y1", "y2", "y3"],
  tables: [tb("X", ["x1", "x2", "x3"], "F", 2, 0), tb("Y", ["y1", "y2", "y3"], "F", 2, 1), tb("F", [], null, 3, 0)],
  win: { points: 900 }, lose: { points: 0 }, mateBody: { points: 400 },
};
const billiards: Kit = {
  name: "ビリヤード", rules: BILLIARDS_CS_RULES, patch: BILLIARDS, seeds: [], first: "A", others: ["B", "C", "D"],
  ids: ["a1", "a2", "b1", "b2", "c1", "c2", "d1", "d2"],
  tables: [tb("A", ["a1", "a2"], "S1", 1, 0), tb("B", ["b1", "b2"], "S1", 1, 1), tb("C", ["c1", "c2"], "S2", 1, 2), tb("D", ["d1", "d2"], "S2", 1, 3),
    tb("S1", [], "F", 1, 0, "T"), tb("S2", [], "F", 1, 1, "T"), tb("F", [], null, 1, 0), tb("T", [], null, 1, 1)],
  win: { winner: "me" }, lose: { winner: "opponent" }, mateBody: { winner: "me" },
};
const KITS = [mahjong, poker, darts, billiards];
const SCORE_KITS = [mahjong, poker, darts];

/** 編成を確定して running にする。reals 以外は fillDummies と同じ印（entries の demoDummy）を付ける。 */
async function start(kit: Kit, reals: string[] = [kit.ids[0]], demo = true): Promise<Db> {
  const db = makeCsDb();
  (getDb as jest.Mock).mockReturnValue(db);
  db._set(kit.rules.collection, "cs1", {
    seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "closed", capacity: kit.ids.length, priorityUserIds: [],
    entryOpensAt: "2099-11-01T00:00:00+09:00", entryClosesAt: "2099-11-02T00:00:00+09:00",
    entries: kit.ids.map((id, i) => ({ lineUserId: id, displayName: id, tier: kit.rules.tierLabels[2], rank: i + 1,
      enteredAt: `2099-11-01T00:00:${String(i).padStart(2, "0")}Z`, state: "confirmed", ...(reals.includes(id) ? {} : { demoDummy: true }) })),
    entrants: kit.ids.map((id, i) => ({ lineUserId: id, displayName: id, rank: i + 1, seed: false })),
    rounds: [], createdAt: "2099-11-01T00:00:00Z", updatedAt: "", ...(demo ? { demoDummy: true } : {}),
  });
  const res = await handleAdminCsPatch(
    { json: async () => ({ action: "confirmBracket", seedUserIds: kit.seeds, canvas: { tables: kit.tables } }) } as unknown as NextRequest,
    { params: Promise.resolve({ csEventId: "cs1" }) }, kit.rules);
  if (res.status !== 200) throw new Error(`編成の確定に失敗: ${JSON.stringify(await res.json())}`);
  return db;
}

const raw = (kit: Kit, uid: string, matchId: string, b: Body) =>
  kit.patch({ json: async () => ({ csEventId: "cs1", matchId, ...b }), uid } as unknown as NextRequest);
const send = async (kit: Kit, uid: string, matchId: string, b: Body) => {
  const res = await raw(kit, uid, matchId, b);
  if (res.status !== 200) throw new Error(`${uid} の申告（${matchId}）が ${res.status}: ${JSON.stringify(await res.json())}`);
};
const ev = (db: Db, kit: Kit) => db._get(kit.rules.collection, "cs1") as unknown as Stored;
const match = (db: Db, kit: Kit, id: string) => ev(db, kit).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const ids = (db: Db, kit: Kit, id: string) => match(db, kit, id).players.map((p) => p.lineUserId);
const pointsOf = (db: Db, kit: Kit, id: string) => match(db, kit, id).players.map((p) => p.points);

beforeAll(() => { jest.spyOn(global, "fetch").mockRejectedValue(new Error("外部送信は想定外")); });
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date("2099-12-01T03:00:00Z"));
  (isProduction as jest.Mock).mockReturnValue(false);
  (requireGameUser as jest.Mock).mockImplementation(async (req: { uid?: string }) => req.uid ?? null);
});
afterEach(() => jest.useRealTimers());

describe("1人で最後まで: 1回の申告で自分の卓とほかの全員ダミーの卓が確定する", () => {
  test.each(SCORE_KITS)("$name: 勝てば次の卓に自分が入り、そこでも勝てば優勝", async (kit) => {
    const me = kit.ids[0];
    const db = await start(kit);
    await send(kit, me, kit.first, kit.win);
    for (const id of [kit.first, ...kit.others]) expect(match(db, kit, id).status).toBe("completed");
    // 自分の値はそのまま。同じ卓に同点は無い
    const mine = match(db, kit, kit.first).players;
    expect(mine.find((p) => p.lineUserId === me)?.points).toBe(kit.win.points);
    expect(new Set(mine.map((p) => p.points)).size).toBe(mine.length);
    expect(ids(db, kit, "F")).toContain(me);
    expect(match(db, kit, "F").players).toHaveLength(4);
    expect(ev(db, kit).status).toBe("running");
    expect(match(db, kit, "F").status).not.toBe("completed");

    await send(kit, me, "F", kit.win);
    expect(ev(db, kit)).toMatchObject({ status: "finished", championId: me });
    if (kit.rules.writesPodium) expect(ev(db, kit).podium).toMatchObject({ gold: me, silver: expect.any(String), bronze: expect.any(String) });
  });

  test.each(SCORE_KITS)("$name: 負ければ残りは全員ダミーなので、優勝決定まで進む", async (kit) => {
    const me = kit.ids[0];
    const db = await start(kit);
    await send(kit, me, kit.first, kit.lose);
    expect(ids(db, kit, "F")).not.toContain(me);
    const done = ev(db, kit);
    expect(done.status).toBe("finished");
    expect(kit.ids).toContain(done.championId);
    expect(done.championId).not.toBe(me);
    if (kit.rules.writesPodium) expect(done.podium).toEqual({ gold: done.championId, silver: expect.any(String), bronze: expect.any(String) });
  });

  test("麻雀: 補完した卓は4人とも別の値で合計100,000点", async () => {
    const db = await start(mahjong);
    await send(mahjong, "a1", "A", { points: 25000 });
    const pts = pointsOf(db, mahjong, "A") as number[];
    expect(new Set(pts).size).toBe(4);
    expect(pts.reduce((s, x) => s + x, 0)).toBe(100000);
  });

  test("ビリヤード: 勝ち続ければ優勝。相手のダミーは同じ勝者を申告して確定する", async () => {
    const db = await start(billiards);
    await send(billiards, "a1", "A", billiards.win);
    for (const id of ["A", "B", "C", "D", "S2"]) expect(match(db, billiards, id).status).toBe("completed");
    expect(match(db, billiards, "A").claims).toEqual({ a1: "a1", a2: "a1" });
    expect(ids(db, billiards, "S1")).toEqual(["a1", "b1"]);
    expect(match(db, billiards, "S1").status).not.toBe("completed");
    expect(ev(db, billiards).status).toBe("running");

    await send(billiards, "a1", "S1", billiards.win);
    expect(match(db, billiards, "T").status).toBe("completed"); // 3位決定戦は全員ダミー
    expect(ids(db, billiards, "F")).toEqual(["a1", "c1"]);
    expect(ev(db, billiards).status).toBe("running");

    await send(billiards, "a1", "F", billiards.win);
    expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "a1", podium: { gold: "a1", silver: "c1", bronze: "b1" } });
  });

  test("ビリヤード: 1回戦で負ければ優勝決定まで進む。準決勝で負けたら自分のいる3位決定戦だけ残る", async () => {
    let db = await start(billiards);
    await send(billiards, "a1", "A", billiards.lose);
    expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "a2", podium: { gold: "a2", silver: "c1", bronze: "b1" } });

    db = await start(billiards);
    await send(billiards, "a1", "A", billiards.win);
    await send(billiards, "a1", "S1", billiards.lose);
    expect(match(db, billiards, "F").status).toBe("completed");
    expect(ids(db, billiards, "T")).toContain("a1");
    expect(match(db, billiards, "T").status).not.toBe("completed");
    expect(ev(db, billiards).status).toBe("running");
    await send(billiards, "a1", "T", billiards.win);
    expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "b1", podium: { gold: "b1", bronze: "a1" } });
  });

  test("ポーカー: auto で全員ダミーの卓を1つ進めると、ほかの全員ダミーの卓も続けて確定する（実在の人のいる卓は残る）", async () => {
    const db = await start(poker);
    await send(poker, "p1", "Q", { auto: true });
    expect(match(db, poker, "Q").status).toBe("completed");
    expect(match(db, poker, "R").status).toBe("completed");
    expect(pointsOf(db, poker, "P")).toEqual([null, null, null]);
    expect(ev(db, poker).status).toBe("running");
  });
});

describe("実在の人が2人いる卓", () => {
  test.each(SCORE_KITS)("$name: 1人目の申告では確定せず、ダミーも2人目も空のまま。2人目の値は上書きしない", async (kit) => {
    const [me, mate] = kit.ids;
    const db = await start(kit, [me, mate]);
    await send(kit, me, kit.first, kit.win);
    expect(match(db, kit, kit.first).status).not.toBe("completed");
    expect(pointsOf(db, kit, kit.first).filter((x) => x != null)).toEqual([kit.win.points]);

    await send(kit, mate, kit.first, kit.mateBody);
    const players = match(db, kit, kit.first).players;
    expect(match(db, kit, kit.first).status).toBe("completed");
    expect(players.find((p) => p.lineUserId === me)?.points).toBe(kit.win.points);
    expect(players.find((p) => p.lineUserId === mate)?.points).toBe(kit.mateBody.points);
    expect(new Set(players.map((p) => p.points)).size).toBe(players.length);
    if (kit === mahjong) expect(players.reduce((s, p) => s + (p.points as number), 0)).toBe(100000);
  });

  test("ビリヤード: 1人目の申告では確定せず、2人目の申告を入れない", async () => {
    const db = await start(billiards, ["a1", "a2"]);
    await send(billiards, "a1", "A", billiards.win);
    expect(match(db, billiards, "A").status).toBe("reporting");
    expect(match(db, billiards, "A").claims).toEqual({ a1: "a1" });
  });

  test("麻雀: 1人目が2人目を欠席にしたら、残りのダミーが埋まって確定する（止まらない）", async () => {
    const db = await start(mahjong, ["a1", "a2"]);
    await send(mahjong, "a1", "A", { points: 40000 });
    await send(mahjong, "a1", "A", { action: "absent", targetUserId: "a2", absent: true });
    const players = match(db, mahjong, "A").players;
    expect(match(db, mahjong, "A").status).toBe("completed");
    expect(players.find((p) => p.lineUserId === "a2")).toMatchObject({ absent: true, points: null, rank: 4 });
    expect(new Set(players.map((p) => p.points)).size).toBe(4);
  });
});

describe("本番・ダミー投入していない大会では何も補完しない", () => {
  const cases = KITS.flatMap((kit) => [{ kit, label: "本番（demoDummy あり）", prod: true, demo: true }, { kit, label: "demoDummy の無い大会", prod: false, demo: false }]);
  test.each(cases)("$kit.name: $label", async ({ kit, prod, demo }) => {
    const me = kit.ids[0];
    const db = await start(kit, [me], demo);
    (isProduction as jest.Mock).mockReturnValue(prod);
    await send(kit, me, kit.first, kit.win);
    const mine = match(db, kit, kit.first);
    expect(mine.status).toBe("reporting");
    expect(mine.players.filter((p) => p.points != null).map((p) => p.lineUserId)).toEqual(kit === billiards ? [] : [me]);
    if (kit === billiards) expect(mine.claims).toEqual({ a1: "a1" });
    for (const id of kit.others) {
      expect(match(db, kit, id).status).not.toBe("completed");
      expect(pointsOf(db, kit, id).every((x) => x == null)).toBe(true);
    }
    expect(ev(db, kit).status).toBe("running");
  });

  // 卓が確定しても、ほかの全員ダミーの卓を続けて確定しない（settleDummyMatches のガード）
  const allReport: Record<string, (i: number) => Body> = {
    麻雀: (i) => ({ points: [40000, 30000, 20000, 10000][i] }),
    ポーカー: (i) => ({ points: [300, 200, 100][i] }),
    ダーツ: (i) => ({ points: [300, 200, 100][i] }),
    ビリヤード: () => ({ winnerId: "a1" }),
  };
  test.each(cases)("$kit.name: $label で最初の卓を全員の申告で確定させても、ほかの全員ダミーの卓は動かない", async ({ kit, prod, demo }) => {
    const db = await start(kit, [kit.ids[0]], demo);
    (isProduction as jest.Mock).mockReturnValue(prod);
    for (const [i, uid] of ids(db, kit, kit.first).entries()) await send(kit, uid, kit.first, allReport[kit.name](i));
    expect(match(db, kit, kit.first).status).toBe("completed");
    for (const id of kit.others) {
      expect(match(db, kit, id).status).not.toBe("completed");
      expect(pointsOf(db, kit, id).every((x) => x == null)).toBe(true);
    }
    expect(ev(db, kit).status).toBe("running");
  });

  test.each(KITS)("$name: auto は本番では 403（demoDummy があっても）", async (kit) => {
    const db = await start(kit);
    (isProduction as jest.Mock).mockReturnValue(true);
    const res = await raw(kit, kit.ids[0], kit.others[0], { auto: true });
    expect(res.status).toBe(403);
    expect(pointsOf(db, kit, kit.others[0]).every((x) => x == null)).toBe(true);
  });
});

describe("auto と欠席", () => {
  test.each(KITS)("$name: 実在の人がいる卓は auto で進められない（409・値を入れない）", async (kit) => {
    const db = await start(kit);
    const res = await raw(kit, kit.ids[0], kit.first, { auto: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("実在の参加者がいる卓は自動で進められません");
    expect(match(db, kit, kit.first).status).not.toBe("completed");
    expect(pointsOf(db, kit, kit.first).every((x) => x == null)).toBe(true);
  });

  test("ビリヤード: 準決勝で欠席にしたダミーは、3位決定戦の自動確定で勝たない（銅は出席のダミー）", async () => {
    const db = await start(billiards);
    await send(billiards, "a1", "A", billiards.win);
    await send(billiards, "a1", "S1", { action: "absent", targetUserId: "b1", absent: true });
    expect(ids(db, billiards, "T")).toEqual(["b1", "d1"]);
    expect(match(db, billiards, "T")).toMatchObject({ status: "completed",
      players: [{ lineUserId: "b1", absent: true, rank: 2 }, { lineUserId: "d1", rank: 1 }] });
    await send(billiards, "a1", "F", billiards.win);
    expect(ev(db, billiards)).toMatchObject({ status: "finished", podium: { gold: "a1", silver: "c1", bronze: "d1" } });
  });

  test.each(SCORE_KITS)("$name: 欠席にしたダミーには値を入れず、最下位にする", async (kit) => {
    const me = kit.ids[0];
    const db = await start(kit);
    // 欠席のまま座っている形を直接作る: 全員ダミーの卓の先頭を欠席にして auto
    const stored = db._get(kit.rules.collection, "cs1") as unknown as Stored;
    const target = stored.rounds.flatMap((r) => r.matches).find((m) => m.matchId === kit.others[0])!;
    target.players[0].absent = true;
    db._set(kit.rules.collection, "cs1", stored as unknown as Record<string, unknown>);
    await send(kit, me, kit.others[0], { auto: true });
    const players = match(db, kit, kit.others[0]).players;
    expect(match(db, kit, kit.others[0]).status).toBe("completed");
    expect(players.find((p) => p.absent)).toMatchObject({ points: null, rank: players.length });
  });
});
