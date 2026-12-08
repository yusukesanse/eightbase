/**
 * CS（麻雀・ポーカー・ダーツ・ビリヤード）の当日の通しテスト。
 * 管理APIで編成を確定（running）したあと、参加者が自分の申告APIを叩くだけで優勝者確定まで進むかを、
 * 実際のルートハンドラーで確かめる。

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
import { BILLIARDS_CS_RULES, DARTS_CS_RULES, MAHJONG_CS_RULES, POKER_CS_RULES, type GameCsRules } from "@/lib/gameCsRules";
import { makeCsDb } from "../../helpers/csDb";
import type { NextRequest } from "next/server";

type Db = ReturnType<typeof makeCsDb>;
type Body = Record<string, unknown>;
type Match = { matchId: string; status: string; claims?: Record<string, string>;
  players: { lineUserId: string; points: number | null; rank: number | null; tiebreakPoints?: number[] }[] };
type Stored = { status: string; championId?: string; podium?: unknown; rounds: { type: string; matches: Match[] }[] };

const EVENT_DATE = "2099-12-01";
const EVENT_DAY_NOON_JST = "2099-12-01T03:00:00Z";

const tb = (id: string, playerIds: string[], to: string | null, advanceCount: number, x: number, loserTo?: string) =>
  ({ id, x, y: 0, advanceCount, to, ...(loserTo ? { loserTo } : {}), playerIds });

/** 種目ごとの「編成」と「最初の卓を素直に確定させる申告」。first.next は最初の卓の勝者が入る卓。 */
interface Kit {
  name: string;
  rules: GameCsRules;
  patch: (req: NextRequest) => Promise<Response>;
  ids: string[];
  seeds: string[];
  tables: ReturnType<typeof tb>[];
  first: { matchId: string; players: string[]; next: string; nextBefore: string[]; advance: number; body: (i: number) => Body };
}

const MAHJONG_STD = [40000, 30000, 20000, 10000];
const mahjongBody = (i: number): Body => ({ points: MAHJONG_STD[i], rank: i + 1 });

const mahjong: Kit = {
  name: "麻雀", rules: MAHJONG_CS_RULES, patch: MAHJONG, seeds: [],
  ids: ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"],
  tables: [tb("A", ["a1", "a2", "a3", "a4"], "F", 2, 0), tb("B", ["b1", "b2", "b3", "b4"], "F", 2, 1), tb("F", [], null, 1, 0)],
  first: { matchId: "A", players: ["a1", "a2", "a3", "a4"], next: "F", nextBefore: [], advance: 2, body: mahjongBody },
};
const poker: Kit = {
  name: "ポーカー", rules: POKER_CS_RULES, patch: POKER, seeds: ["s"],
  ids: ["p1", "p2", "p3", "q1", "q2", "q3", "r1", "r2", "r3", "s"],
  tables: [tb("P", ["p1", "p2", "p3"], "F", 1, 0), tb("Q", ["q1", "q2", "q3"], "F", 1, 1), tb("R", ["r1", "r2", "r3"], "F", 1, 2),
    tb("F", ["s"], null, 3, 0)],
  first: { matchId: "P", players: ["p1", "p2", "p3"], next: "F", nextBefore: ["s"], advance: 1, body: (i) => ({ points: (3 - i) * 100 }) },
};
const darts: Kit = {
  name: "ダーツ", rules: DARTS_CS_RULES, patch: DARTS, seeds: [],
  ids: ["x1", "x2", "x3", "y1", "y2", "y3"],
  tables: [tb("X", ["x1", "x2", "x3"], "F", 2, 0), tb("Y", ["y1", "y2", "y3"], "F", 2, 1), tb("F", [], null, 3, 0)],
  first: { matchId: "X", players: ["x1", "x2", "x3"], next: "F", nextBefore: [], advance: 2, body: (i) => ({ points: (3 - i) * 100 }) },
};
const billiards: Kit = {
  name: "ビリヤード", rules: BILLIARDS_CS_RULES, patch: BILLIARDS, seeds: [],
  ids: ["a1", "a2", "b1", "b2", "c1", "c2", "d1", "d2"],
  tables: [tb("A", ["a1", "a2"], "S1", 1, 0), tb("B", ["b1", "b2"], "S1", 1, 1), tb("C", ["c1", "c2"], "S2", 1, 2), tb("D", ["d1", "d2"], "S2", 1, 3),
    tb("S1", [], "F", 1, 0, "T"), tb("S2", [], "F", 1, 1, "T"), tb("F", [], null, 1, 0), tb("T", [], null, 1, 1)],
  first: { matchId: "A", players: ["a1", "a2"], next: "S1", nextBefore: [], advance: 1, body: () => ({ winnerId: "a1" }) },
};
const KITS = [mahjong, poker, darts, billiards];

/** 締切済み（closed）のCSを置き、管理APIの「確定」を通して running にする。 */
async function start(kit: Kit): Promise<Db> {
  const db = makeCsDb();
  (getDb as jest.Mock).mockReturnValue(db);
  db._set(kit.rules.collection, "cs1", {
    seasonId: "s1", name: "CS", eventDate: EVENT_DATE, status: "closed", capacity: kit.ids.length, priorityUserIds: [],
    entryOpensAt: "2099-11-01T00:00:00+09:00", entryClosesAt: "2099-11-02T00:00:00+09:00",
    entries: kit.ids.map((id, i) => ({ lineUserId: id, displayName: id, tier: kit.rules.tierLabels[2], rank: i + 1,
      enteredAt: `2099-11-01T00:00:${String(i).padStart(2, "0")}Z`, state: "confirmed" })),
    entrants: kit.ids.map((id, i) => ({ lineUserId: id, displayName: id, rank: i + 1, seed: false })),
    rounds: [], createdAt: "2099-11-01T00:00:00Z", updatedAt: "",
  });
  const res = await handleAdminCsPatch(
    { json: async () => ({ action: "confirmBracket", seedUserIds: kit.seeds, canvas: { tables: kit.tables } }) } as unknown as NextRequest,
    { params: Promise.resolve({ csEventId: "cs1" }) }, kit.rules);
  if (res.status !== 200) throw new Error(`編成の確定に失敗: ${JSON.stringify(await res.json())}`);
  return db;
}

/** 参加者 uid として申告APIを叩く（誰が送ったかはリクエストに持たせる。同時送信でも取り違えない）。 */
const send = (kit: Kit, uid: string, matchId: string, b: Body) =>
  kit.patch({ json: async () => ({ csEventId: "cs1", matchId, ...b }), uid } as unknown as NextRequest);
const ok = async (kit: Kit, uid: string, matchId: string, b: Body) => {
  const res = await send(kit, uid, matchId, b);
  const json = await res.json();
  if (res.status !== 200) throw new Error(`${uid} の申告（${matchId}）が ${res.status}: ${JSON.stringify(json)}`);
  return json as { status: string; eventStatus?: string; completed?: boolean };
};
const ev = (db: Db, kit: Kit) => db._get(kit.rules.collection, "cs1") as unknown as Stored;
const match = (db: Db, kit: Kit, id: string) => ev(db, kit).rounds.flatMap((r) => r.matches).find((m) => m.matchId === id)!;
const playerIds = (db: Db, kit: Kit, id: string) => match(db, kit, id).players.map((p) => p.lineUserId);
/** 卓の全員が順に申告する（i 番目の人が body(i)）。 */
const reportAll = async (kit: Kit, matchId: string, players: string[], body: (i: number) => Body) => {
  let last;
  for (const [i, uid] of players.entries()) last = await ok(kit, uid, matchId, body(i));
  return last!;
};

let fetchSpy: jest.SpyInstance;
beforeAll(() => { fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("外部送信は想定外")); });
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date(EVENT_DAY_NOON_JST));
  (requireGameUser as jest.Mock).mockImplementation(async (req: { uid?: string }) => req.uid ?? null);
});
afterEach(() => jest.useRealTimers());

describe("A. 通し: 参加者の申告だけで優勝者確定まで進む", () => {
  test("麻雀: 8人・予選2卓（各上位2名）→ 決勝1卓", async () => {
    const db = await start(mahjong);
    expect(ev(db, mahjong).status).toBe("running");
    // 決勝はまだ席が空なので申告できない
    expect((await send(mahjong, "a1", "F", mahjongBody(0))).status).toBe(409);

    expect((await reportAll(mahjong, "A", ["a1", "a2", "a3", "a4"], mahjongBody)).completed).toBe(true);
    expect(playerIds(db, mahjong, "F")).toEqual(["a1", "a2"]);
    expect((await send(mahjong, "a1", "F", mahjongBody(0))).status).toBe(409); // まだ2人
    await reportAll(mahjong, "B", ["b1", "b2", "b3", "b4"], mahjongBody);
    expect(playerIds(db, mahjong, "F")).toEqual(["a1", "a2", "b1", "b2"]);
    expect(ev(db, mahjong).status).toBe("running");

    // 決勝: b2 が1着
    const last = await reportAll(mahjong, "F", ["b2", "a1", "b1", "a2"], mahjongBody);
    expect(last).toMatchObject({ completed: true, status: "finished" });
    expect(ev(db, mahjong)).toMatchObject({ status: "finished", championId: "b2" });
    expect((await send(mahjong, "a1", "F", mahjongBody(0))).status).toBe(409); // 終了後は申告できない
  });

  test("ポーカー: 予選3卓（3人卓・各1位通過）＋シード1名 → 決勝4人。予選の境目の同点は追加ハンド1回で決着", async () => {
    const db = await start(poker);
    // シードは決勝に直接座っているが、卓がそろうまで申告できない
    expect(playerIds(db, poker, "F")).toEqual(["s"]);
    expect((await send(poker, "s", "F", { points: 100 })).status).toBe(409);

    await reportAll(poker, "P", ["p1", "p2", "p3"], (i) => ({ points: [300, 200, 100][i] }));
    // Q卓: 1位が同点 → 追加ハンド
    await ok(poker, "q1", "Q", { points: 500 });
    await ok(poker, "q2", "Q", { points: 500 });
    expect((await ok(poker, "q3", "Q", { points: 100 })).status).toBe("tiebreak");
    expect((await send(poker, "q3", "Q", { points: 999 })).status).toBe(409); // 対象外の人は入れられない
    expect(playerIds(db, poker, "F").sort()).toEqual(["p1", "s"]);
    expect((await ok(poker, "q1", "Q", { points: 3, expectedStatus: "tiebreak", tiebreakRound: 1 })).status).toBe("tiebreak");
    expect((await ok(poker, "q2", "Q", { points: 7, expectedStatus: "tiebreak", tiebreakRound: 1 })).status).toBe("completed");
    await reportAll(poker, "R", ["r1", "r2", "r3"], (i) => ({ points: [100, 200, 300][i] }));
    expect(playerIds(db, poker, "F").sort()).toEqual(["p1", "q2", "r3", "s"]);
    expect(ev(db, poker).status).toBe("running");

    const last = await reportAll(poker, "F", ["p1", "q2", "r3", "s"], (i) => ({ points: [1000, 4000, 2000, 3000][i] }));
    expect(last).toEqual({ success: true, status: "completed", eventStatus: "finished" });
    expect(ev(db, poker)).toMatchObject({ status: "finished", championId: "q2", podium: { gold: "q2", silver: "s", bronze: "r3" } });
  });

  test("ダーツ: 6人・予選2卓（3人卓・各上位2名）→ 決勝4人。決勝の銀銅の同点は追加スロー2回（1回目も同点）で決着", async () => {
    const db = await start(darts);
    await reportAll(darts, "X", ["x1", "x2", "x3"], (i) => ({ points: [300, 200, 100][i] }));
    await reportAll(darts, "Y", ["y1", "y2", "y3"], (i) => ({ points: [300, 200, 100][i] }));
    expect(playerIds(db, darts, "F")).toEqual(["x1", "x2", "y1", "y2"]);

    // 決勝: x1=900 / x2=500 / y1=500 / y2=100 → 2位と3位が同点
    const tie = await reportAll(darts, "F", ["x1", "x2", "y1", "y2"], (i) => ({ points: [900, 500, 500, 100][i] }));
    expect(tie).toEqual({ success: true, status: "tiebreak", eventStatus: "running" });
    expect((await send(darts, "x1", "F", { points: 1 })).status).toBe(409); // 1位は対象外
    await ok(darts, "x2", "F", { points: 60, tiebreakRound: 1 });
    expect((await ok(darts, "y1", "F", { points: 60, tiebreakRound: 1 })).status).toBe("tiebreak"); // 1回目も同点
    expect(ev(db, darts).status).toBe("running");
    await ok(darts, "x2", "F", { points: 20, tiebreakRound: 2 });
    const done = await ok(darts, "y1", "F", { points: 45, tiebreakRound: 2 });
    expect(done).toEqual({ success: true, status: "completed", eventStatus: "finished" });
    expect(match(db, darts, "F").players.find((p) => p.lineUserId === "x2")?.tiebreakPoints).toEqual([60, 20]);
    expect(ev(db, darts)).toMatchObject({ status: "finished", championId: "x1", podium: { gold: "x1", silver: "y1", bronze: "x2" } });
  });

  test("ビリヤード: 8人・1回戦4試合 → 準決勝2 → 決勝＋3位決定戦。食い違いは出し直しで確定、3位決定戦が先でも両方終わるまで finished にならない", async () => {
    const db = await start(billiards);
    const agree = (matchId: string, p1: string, p2: string, winnerId: string) => reportAll(billiards, matchId, [p1, p2], () => ({ winnerId }));
    await agree("A", "a1", "a2", "a1");
    await agree("B", "b1", "b2", "b1");
    await agree("C", "c1", "c2", "c1");
    await agree("D", "d1", "d2", "d1");
    expect(playerIds(db, billiards, "S1")).toEqual(["a1", "b1"]);
    expect(playerIds(db, billiards, "S2")).toEqual(["c1", "d1"]);

    // 準決勝1: 申告が食い違う → 確認待ちで止まる → 片方が出し直して一致
    await ok(billiards, "a1", "S1", { winner: "me" });
    expect((await ok(billiards, "b1", "S1", { winner: "me" })).status).toBe("disputed");
    expect(playerIds(db, billiards, "F")).toEqual([]);
    expect(playerIds(db, billiards, "T")).toEqual([]);
    expect((await ok(billiards, "b1", "S1", { winner: "opponent", expectedStatus: "disputed" })).status).toBe("completed");
    await agree("S2", "c1", "d1", "d1");
    expect(playerIds(db, billiards, "F")).toEqual(["a1", "d1"]);
    expect(playerIds(db, billiards, "T")).toEqual(["b1", "c1"]);

    // 3位決定戦を決勝より先に終える
    expect(await agree("T", "b1", "c1", "c1")).toEqual({ success: true, status: "completed", eventStatus: "running" });
    expect(ev(db, billiards).status).toBe("running");
    expect(ev(db, billiards).podium).toBeUndefined();
    expect(ev(db, billiards).championId).toBeUndefined();

    expect(await agree("F", "a1", "d1", "a1")).toEqual({ success: true, status: "completed", eventStatus: "finished" });
    expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "a1", podium: { gold: "a1", silver: "d1", bronze: "c1" } });
  });
});

describe("A2. ポーカーの8人卓・7人卓（1卓2〜8人）", () => {
  const big: Kit = {
    name: "ポーカー（8人卓）", rules: POKER_CS_RULES, patch: POKER, seeds: ["s1", "s2", "s3", "s4"],
    ids: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "s1", "s2", "s3", "s4"],
    tables: [tb("P", ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"], "F", 3, 0), tb("F", ["s1", "s2", "s3", "s4"], null, 3, 0)],
    first: { matchId: "P", players: [], next: "F", nextBefore: [], advance: 3, body: () => ({}) },
  };
  test("8人卓は8人目の申告で確定し、上位3名が7人の決勝へ。決勝は7人の申告で終わる", async () => {
    const db = await start(big);
    const p = big.ids.slice(0, 8);
    await reportAll(big, "P", p.slice(0, 7), (i) => ({ points: (i + 1) * 100 }));
    expect(match(db, big, "P").status).toBe("reporting");
    expect((await ok(big, "p8", "P", { points: 800 })).status).toBe("completed");
    expect(match(db, big, "P").players.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(playerIds(db, big, "F").sort()).toEqual(["p6", "p7", "p8", "s1", "s2", "s3", "s4"]);

    const f = playerIds(db, big, "F");
    await reportAll(big, "F", f.slice(0, 6), (i) => ({ points: (i + 1) * 10 }));
    expect(ev(db, big).status).toBe("running");
    expect(await ok(big, f[6], "F", { points: 70 })).toEqual({ success: true, status: "completed", eventStatus: "finished" });
    expect(ev(db, big)).toMatchObject({ status: "finished", championId: f[6], podium: { gold: f[6], silver: f[5], bronze: f[4] } });
  });
});

describe("B1. 追加勝負が2回目に進んだあと、古い画面（1回目）からの送信は 409 で、値も変わらない", () => {
  test.each([poker, darts])("$name", async (kit) => {
    const db = await start(kit);
    const { matchId, players: [a, b, c] } = kit.first;
    // 1位（ダーツは2位）と次点を同点にして、境目の追加勝負にする
    const pts = kit === poker ? [500, 500, 100] : [900, 500, 500];
    const [t1, t2] = kit === poker ? [a, b] : [b, c];
    await reportAll(kit, matchId, [a, b, c], (i) => ({ points: pts[i] }));
    expect(match(db, kit, matchId).status).toBe("tiebreak");
    // 回番号なしの送信は受け付けない
    expect((await send(kit, t1, matchId, { points: 5, expectedStatus: "tiebreak" })).status).toBe(409);
    // 1回目も同点 → 2回目へ
    await ok(kit, t1, matchId, { points: 5, expectedStatus: "tiebreak", tiebreakRound: 1 });
    await ok(kit, t2, matchId, { points: 5, expectedStatus: "tiebreak", tiebreakRound: 1 });
    expect(match(db, kit, matchId).status).toBe("tiebreak");
    const tbOf = (id: string) => match(db, kit, matchId).players.find((p) => p.lineUserId === id)?.tiebreakPoints;
    expect(tbOf(t1)).toEqual([5]);

    // t1 の古い画面（1回目の入力シートのまま）から、1回目と同じ値が再送される
    const res = await send(kit, t1, matchId, { points: 5, expectedStatus: "tiebreak", tiebreakRound: 1 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("画面が古くなっています。更新してください");
    expect(tbOf(t1)).toEqual([5]);
    // 今の回（2回目）を付ければ入る
    await ok(kit, t1, matchId, { points: 9, expectedStatus: "tiebreak", tiebreakRound: 2 });
    expect(tbOf(t1)).toEqual([5, 9]);
  });
});

describe("B2. 開催日より前の日でも申告できる（塞ぐと、開催日の登録ミスで当日止まるため意図的）", () => {
  test.each(KITS)("$name: 開催日の前日（JST）でも受け付ける", async (kit) => {
    await start(kit);
    jest.setSystemTime(new Date("2099-11-30T03:00:00Z")); // JST 11/30 12:00
    const { matchId, players, body } = kit.first;
    expect((await send(kit, players[0], matchId, body(0))).status).toBe(200);
  });
});

describe("B3. 卓の1人が申告しないと、ほかの全員が申告しても確定しない", () => {
  test.each(KITS)("$name", async (kit) => {
    const db = await start(kit);
    const { matchId, players, body, next, nextBefore } = kit.first;
    await reportAll(kit, matchId, players.slice(0, -1), body);
    expect(match(db, kit, matchId).status).toBe("reporting");
    expect(playerIds(db, kit, next)).toEqual(nextBefore);
    expect(ev(db, kit).status).toBe("running");
  });
});

describe("B4. 最後の申告が2人ほぼ同時でも、次の卓に勝者が二重に入らない", () => {
  // 注意: 仮DB（csDb）のトランザクションは衝突も再試行も起こさない（get〜update の間に await が無く、実質直列）。
  // ここで確かめられるのは「2つの申告が続けて処理されても二重に入らない」ことまで。
  test.each(KITS)("$name", async (kit) => {
    const db = await start(kit);
    const { matchId, players, body, next, nextBefore, advance } = kit.first;
    const n = players.length;
    await reportAll(kit, matchId, players.slice(0, n - 2), body);
    const results = await Promise.all([n - 2, n - 1].map((i) => send(kit, players[i], matchId, body(i))));
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(match(db, kit, matchId).status).toBe("completed");
    const ids = playerIds(db, kit, next);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(nextBefore.length + advance);
  });
});

test("LINE・Square などの外部送信（fetch）は一度も呼ばれない", () => {
  expect(fetchSpy).not.toHaveBeenCalled();
});
