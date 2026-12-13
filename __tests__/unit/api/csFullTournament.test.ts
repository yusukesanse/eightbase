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
import { handleAdminCsFix } from "@/lib/gameCs/fix";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { writeAuditLog } from "@/lib/auditLog";
import type { MahjongCsEvent } from "@/types";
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

describe("B1b. 同点の表示: 追加勝負の間は同点の人が全員に分かり、確定後は追加勝負の値が見える", () => {
  test.each([poker, darts])("$name", async (kit) => {
    const db = await start(kit);
    const { matchId, players: [a, b, c] } = kit.first;
    const pts = kit === poker ? [500, 500, 100] : [900, 500, 500];
    const [t1, t2] = kit === poker ? [a, b] : [b, c];
    await reportAll(kit, matchId, [a, b, c], (i) => ({ points: pts[i] }));
    type P = { displayName: string; tied?: boolean; tiebreakValues?: number[] };
    const rows = (uid: string) => (toPublicCs(ev(db, kit) as unknown as MahjongCsEvent, uid, kit.rules).rounds
      .flatMap((r) => r.matches).find((m) => m.matchId === matchId)!.players as P[]);
    // 同点でない人（卓の外の人の画面でも）にも、誰が同点かが分かる
    for (const viewer of [a, b, c, "outsider"]) {
      expect(rows(viewer).filter((p) => p.tied).map((p) => p.displayName).sort()).toEqual([t1, t2].sort());
    }
    // 追加勝負の途中は値を見せない
    await ok(kit, t1, matchId, { points: 60, expectedStatus: "tiebreak", tiebreakRound: 1 });
    expect(rows(c).some((p) => p.tiebreakValues)).toBe(false);
    await ok(kit, t2, matchId, { points: 40, expectedStatus: "tiebreak", tiebreakRound: 1 });
    // 確定後は同点の印が消え、追加勝負の値が全員に見える
    const done = rows("outsider");
    expect(done.some((p) => p.tied)).toBe(false);
    expect(done.find((p) => p.displayName === t1)?.tiebreakValues).toEqual([60]);
    expect(done.find((p) => p.displayName === t2)?.tiebreakValues).toEqual([40]);
    expect(done.filter((p) => p.tiebreakValues)).toHaveLength(2);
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

describe("C. 欠席: 同卓の人が「欠席」にでき、来ない人がいても卓が確定する", () => {
  type AbsentPlayer = Match["players"][number] & { absent?: boolean; absentBy?: string };
  const player = (db: Db, kit: Kit, matchId: string, id: string) =>
    match(db, kit, matchId).players.find((p) => p.lineUserId === id) as AbsentPlayer;
  const absent = (kit: Kit, uid: string, matchId: string, target: string | number, on = true) =>
    send(kit, uid, matchId, { action: "absent", absent: on, ...(typeof target === "number" ? { targetIndex: target } : { targetUserId: target }) });
  const absentOk = async (kit: Kit, uid: string, matchId: string, target: string | number, on = true) => {
    const res = await absent(kit, uid, matchId, target, on);
    const json = await res.json();
    if (res.status !== 200) throw new Error(`${uid} の欠席操作（${matchId}）が ${res.status}: ${JSON.stringify(json)}`);
    return json as { status: string; eventStatus?: string; completed?: boolean };
  };
  // 上位2名通過の3人卓×2（通過人数が出席者より多くなる形を作れる）
  const poker2: Kit = {
    name: "ポーカー", rules: POKER_CS_RULES, patch: POKER, seeds: [],
    ids: ["x1", "x2", "x3", "y1", "y2", "y3"], tables: darts.tables, first: darts.first,
  };
  // 確定済みの卓のやり直し＝申請と承認（redoRequest / redoWithdraw / redoApprove / redoReject）
  const redo = (kit: Kit, uid: string, matchId: string, action: string, extra: Body = {}) => send(kit, uid, matchId, { action, ...extra });
  const redoOk = async (kit: Kit, uid: string, matchId: string, action: string, extra: Body = {}) => {
    const res = await redo(kit, uid, matchId, action, extra);
    const json = await res.json();
    if (res.status !== 200) throw new Error(`${uid} の ${action}（${matchId}）が ${res.status}: ${JSON.stringify(json)}`);
    return json as { status: string; eventStatus?: string };
  };
  const requestedAt = (db: Db, kit: Kit, matchId: string) =>
    (match(db, kit, matchId) as unknown as { redoRequest?: { requestedAt: string } }).redoRequest?.requestedAt;
  const pubMatch = (db: Db, kit: Kit, uid: string, matchId: string) =>
    toPublicCs(ev(db, kit) as unknown as MahjongCsEvent, uid, kit.rules).rounds.flatMap((r) => r.matches)
      .find((m) => m.matchId === matchId) as unknown as Record<string, unknown>;
  beforeEach(() => (writeAuditLog as jest.Mock).mockClear());

  test.each(KITS)("$name: 1人欠席で確定する。欠席者は最下位で、勝ち上がらない。誰が押したかを残し、監査ログを書く", async (kit) => {
    const db = await start(kit);
    const { matchId, players, body, next, nextBefore, advance } = kit.first;
    const last = players[players.length - 1];
    await reportAll(kit, matchId, players.slice(0, -1), body);
    expect(match(db, kit, matchId).status).toBe("reporting");
    (writeAuditLog as jest.Mock).mockClear(); // 編成確定の監査ログを除く
    const res = await absent(kit, players[0], matchId, last);
    expect(res.status).toBe(200);
    expect(match(db, kit, matchId).status).toBe("completed");
    expect(player(db, kit, matchId, last)).toMatchObject({ absent: true, absentBy: players[0], rank: players.length });
    // 並びは席順（札の席が先のこともある）なので、顔ぶれだけ比べる
    expect(playerIds(db, kit, next).sort()).toEqual([...nextBefore, ...players.slice(0, advance)].sort());
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "cs.playerAbsent", actor: players[0], gameCategory: kit.rules.game,
      meta: { game: kit.rules.game, csEventId: "cs1", matchId, targetUserId: last },
    }));
  });

  test("麻雀: 欠席者がいる卓は合計10万点を確かめない。出席者は持ち点順、欠席者は持ち点なしの最下位", async () => {
    const db = await start(mahjong);
    await ok(mahjong, "a1", "A", { points: 12000 });
    await ok(mahjong, "a2", "A", { points: 50000 });
    await ok(mahjong, "a3", "A", { points: 30000 });
    expect((await absentOk(mahjong, "a2", "A", "a4")).completed).toBe(true);
    expect(match(db, mahjong, "A").players.map((p) => [p.lineUserId, p.points, p.rank])).toEqual(
      [["a2", 50000, 1], ["a3", 30000, 2], ["a1", 12000, 3], ["a4", null, 4]]);
    expect(playerIds(db, mahjong, "F")).toEqual(["a2", "a3"]);
  });

  test("麻雀: 欠席者がいても、出席者どうしの同点は着順を選ぶまで確定しない", async () => {
    const db = await start(mahjong);
    for (const id of ["a1", "a2", "a3"]) await ok(mahjong, id, "A", { points: 30000 });
    expect((await absentOk(mahjong, "a1", "A", "a4")).completed).toBe(false);
    expect(match(db, mahjong, "A").status).toBe("tiebreak");
    for (const [i, id] of ["a1", "a2", "a3"].entries()) await ok(mahjong, id, "A", { tieRank: 3 - i, tiebreakRound: 1 });
    expect(match(db, mahjong, "A").players.map((p) => [p.lineUserId, p.rank])).toEqual([["a3", 1], ["a2", 2], ["a1", 3], ["a4", 4]]);
  });

  test.each([mahjong, poker, darts])("$name: 申告済みの人は欠席にできない（409）。自分が未申告の人は押せない（409）。卓にいない人は 403", async (kit) => {
    const db = await start(kit);
    const { matchId, players: [a, b, c], body } = kit.first;
    (writeAuditLog as jest.Mock).mockClear(); // 編成確定の監査ログを除く
    // a は未申告なので押せない
    expect((await absent(kit, a, matchId, c)).status).toBe(409);
    await ok(kit, a, matchId, body(0));
    await ok(kit, b, matchId, body(1));
    // b は申告済みなので欠席にできない
    const res = await absent(kit, a, matchId, b);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("申告済みの人は欠席にできません");
    // 自分は欠席にできない・卓にいない人は操作できない・対象が卓にいない
    expect((await absent(kit, a, matchId, a)).status).toBe(400);
    expect((await absent(kit, "outsider", matchId, c)).status).toBe(403);
    expect((await absent(kit, a, matchId, "outsider")).status).toBe(400);
    expect(match(db, kit, matchId).players.every((p) => !(p as AbsentPlayer).absent)).toBe(true);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  test.each([mahjong, poker, darts])("$name: 欠席にされた本人が申告すると欠席は外れる。同卓の人は取り消せる（監査ログあり）", async (kit) => {
    const db = await start(kit);
    const { matchId, players, body } = kit.first;
    const [a, b] = players;
    const last = players[players.length - 1];
    await ok(kit, a, matchId, body(0));
    // 画面は相手の ID を持たないので、卓の中の並び位置で指す
    await absentOk(kit, a, matchId, players.length - 1);
    expect(player(db, kit, matchId, last)).toMatchObject({ absent: true, absentBy: a });
    // 欠席の人は他人を欠席にできない
    expect((await absent(kit, last, matchId, b)).status).toBe(409);

    // 取り消し（まだ申告していない b でもできる）
    (writeAuditLog as jest.Mock).mockClear();
    await absentOk(kit, b, matchId, last, false);
    expect(player(db, kit, matchId, last)).not.toHaveProperty("absent");
    expect(player(db, kit, matchId, last)).not.toHaveProperty("absentBy");
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "cs.playerAbsentCleared", actor: b, meta: { game: kit.rules.game, csEventId: "cs1", matchId, targetUserId: last },
    }));
    // 欠席でない人の取り消しは 409
    expect((await absent(kit, a, matchId, last, false)).status).toBe(409);

    // もう一度欠席にして、遅れて来た本人が申告する
    await absentOk(kit, a, matchId, last);
    await ok(kit, last, matchId, body(players.length - 1));
    expect(player(db, kit, matchId, last)).not.toHaveProperty("absent");
    expect(match(db, kit, matchId).status).toBe("reporting");
    for (const [i, id] of players.entries()) if (i > 0 && id !== last) await ok(kit, id, matchId, body(i));
    expect(match(db, kit, matchId).status).toBe("completed");
    expect(player(db, kit, matchId, last).rank).toBe(players.length);
  });

  test.each([mahjong, poker2, darts])("$name: 通過人数より出席者が少ないと、欠席者は欠席のまま次の卓へ進み、次の卓でも欠席。優勝・表彰台には入らない", async (kit) => {
    const db = await start(kit);
    const body = (i: number) => (kit === mahjong ? { points: [40000, 30000, 20000, 10000][i] } : { points: (4 - i) * 100 });
    const [A, B] = kit.tables.map((t) => t.playerIds);
    const [mA, mB] = kit.tables.map((t) => t.id);
    // 予選1: a だけ来た → 残りを欠席にすると確定し、2位通過の枠に欠席者（席順で先の人）が入る
    await ok(kit, A[0], mA, body(0));
    for (const id of A.slice(1)) await absentOk(kit, A[0], mA, id);
    expect(match(db, kit, mA).status).toBe("completed");
    expect(match(db, kit, mA).players.map((p) => [p.lineUserId, p.rank])).toEqual(A.map((id, i) => [id, i + 1]));
    expect(playerIds(db, kit, "F")).toEqual([A[0], A[1]]);
    expect(player(db, kit, "F", A[1])).toMatchObject({ absent: true, absentBy: "carried" });
    expect(player(db, kit, "F", A[0])).not.toHaveProperty("absent");

    // 予選2 が確定して決勝の席がそろっても、持ち越した欠席は消えない
    await reportAll(kit, mB, B, body);
    expect(playerIds(db, kit, "F")).toEqual([A[0], A[1], B[0], B[1]]);
    expect(player(db, kit, "F", A[1])).toMatchObject({ absent: true, absentBy: "carried" });
    expect(match(db, kit, "F").status).toBe("reporting");

    // 決勝: 出席の3人だけで確定する（麻雀は合計を見ない）。欠席者は最下位で、優勝にも表彰台にも入らない
    await ok(kit, B[1], "F", body(0));
    await ok(kit, A[0], "F", body(1));
    const last = await ok(kit, B[0], "F", body(2));
    expect(last.eventStatus ?? last.status).toBe("finished");
    expect(player(db, kit, "F", A[1])).toMatchObject({ absent: true, rank: 4, points: null });
    expect(ev(db, kit)).toMatchObject({ status: "finished", championId: B[1] });
    if (kit.rules.writesPodium) expect(ev(db, kit).podium).toEqual({ gold: B[1], silver: A[0], bronze: B[0] });
  });

  test("ダーツ: 決勝に出席者が2人しかいなければ、銅は null（欠席者を表彰しない）", async () => {
    const db = await start(darts);
    for (const [m, [a, b, c]] of [["X", ["x1", "x2", "x3"]], ["Y", ["y1", "y2", "y3"]]] as const) {
      await ok(darts, a, m, { points: 100 });
      await absentOk(darts, a, m, b);
      await absentOk(darts, a, m, c);
    }
    expect(playerIds(db, darts, "F")).toEqual(["x1", "x2", "y1", "y2"]);
    await ok(darts, "x1", "F", { points: 10 });
    expect((await ok(darts, "y1", "F", { points: 20 })).eventStatus).toBe("finished");
    expect(ev(db, darts)).toMatchObject({ status: "finished", championId: "y1", podium: { gold: "y1", silver: "x1", bronze: null } });
  });

  describe("ビリヤード", () => {
    const agree = (matchId: string, p1: string, p2: string, winnerId: string) => reportAll(billiards, matchId, [p1, p2], () => ({ winnerId }));
    const toSemis = async () => {
      const db = await start(billiards);
      await agree("A", "a1", "a2", "a1");
      await agree("B", "b1", "b2", "b1");
      await agree("C", "c1", "c2", "c1");
      await agree("D", "d1", "d2", "d1");
      (writeAuditLog as jest.Mock).mockClear();
      return db;
    };

    test("自分が申告していなくても相手を欠席にでき、その時点で押した人の勝ちで確定する", async () => {
      const db = await start(billiards);
      expect(await absentOk(billiards, "a2", "A", "a1")).toMatchObject({ status: "completed" });
      expect(match(db, billiards, "A").players.map((p) => [p.lineUserId, p.rank])).toEqual([["a1", 2], ["a2", 1]]);
      expect(player(db, billiards, "A", "a1")).toMatchObject({ absent: true, absentBy: "a2" });
      expect(match(db, billiards, "A").claims).toBeUndefined();
      expect(playerIds(db, billiards, "S1")).toEqual(["a2"]);
    });

    test("申告済みの相手は欠席にできない（409）", async () => {
      const db = await start(billiards);
      await ok(billiards, "a2", "A", { winner: "me" });
      expect((await absent(billiards, "a1", "A", "a2")).status).toBe(409);
      expect(match(db, billiards, "A").status).toBe("reporting");
    });

    test("準決勝の敗者が欠席なら、3位決定戦は相手1人の申告（自分の勝ち）だけで確定する", async () => {
      const db = await toSemis();
      await absentOk(billiards, "a1", "S1", "b1");
      await agree("S2", "c1", "d1", "c1");
      expect(playerIds(db, billiards, "T")).toEqual(["b1", "d1"]);
      expect(player(db, billiards, "T", "b1")).toMatchObject({ absent: true, absentBy: "carried" });
      expect(match(db, billiards, "T").status).toBe("reporting");
      // 欠席の相手の勝ちは選べない
      expect((await send(billiards, "d1", "T", { winner: "opponent" })).status).toBe(400);
      expect((await ok(billiards, "d1", "T", { winner: "me" })).status).toBe("completed");
      await agree("F", "a1", "c1", "c1");
      expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "c1", podium: { gold: "c1", silver: "a1", bronze: "d1" } });
    });

    test("持ち越しの欠席は、本人が申告すれば外れる。同卓の人も取り消せる", async () => {
      const db = await toSemis();
      await absentOk(billiards, "a1", "S1", "b1");
      await agree("S2", "c1", "d1", "c1");
      // 相手が取り消す → 2人の申告がそろうまで確定しない
      await absentOk(billiards, "d1", "T", "b1", false);
      expect(player(db, billiards, "T", "b1")).not.toHaveProperty("absent");
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cs.playerAbsentCleared", actor: "d1" }));
      expect((await ok(billiards, "d1", "T", { winner: "me" })).status).toBe("reporting");
      expect((await ok(billiards, "b1", "T", { winner: "opponent" })).status).toBe("completed");
    });

    test("持ち越しで欠席の本人が遅れて来て申告すると、欠席が外れて通常の2人申告に戻る", async () => {
      const db = await toSemis();
      await absentOk(billiards, "a1", "S1", "b1");
      await agree("S2", "c1", "d1", "c1");
      expect((await ok(billiards, "b1", "T", { winner: "me" })).status).toBe("reporting");
      expect(player(db, billiards, "T", "b1")).not.toHaveProperty("absent");
      expect((await ok(billiards, "d1", "T", { winner: "opponent" })).status).toBe("completed");
      expect(player(db, billiards, "T", "b1").rank).toBe(1);
    });

    test("3位決定戦が両者欠席なら自動で確定し、決勝が終わると銅 null で finished になる", async () => {
      const db = await toSemis();
      await absentOk(billiards, "a1", "S1", "b1");
      expect(match(db, billiards, "T").status).toBe("reporting");
      await absentOk(billiards, "c1", "S2", "d1");
      // 席がそろった時点で全員欠席 → 申告なしで確定（席順で順位を付ける）
      expect(match(db, billiards, "T")).toMatchObject({ status: "completed" });
      expect(match(db, billiards, "T").players.map((p) => [p.lineUserId, p.rank, (p as AbsentPlayer).absent])).toEqual([["b1", 1, true], ["d1", 2, true]]);
      expect(ev(db, billiards).status).toBe("running");
      expect(await agree("F", "a1", "c1", "a1")).toEqual({ success: true, status: "completed", eventStatus: "finished" });
      expect(ev(db, billiards)).toMatchObject({ status: "finished", championId: "a1", podium: { gold: "a1", silver: "c1", bronze: null } });
    });
  });

  describe("追加勝負の途中の欠席", () => {
    // ポーカー P 卓（3人・上位1名通過）で p1・p2 が同点、p3 が来ない
    const tied = async () => {
      const db = await start(poker);
      await ok(poker, "p1", "P", { points: 100 });
      await ok(poker, "p2", "P", { points: 100 });
      await absentOk(poker, "p1", "P", "p3");
      expect(match(db, poker, "P").status).toBe("tiebreak");
      return db;
    };

    test("I-2: 追加勝負の途中は、同卓の人が欠席を取り消せない（ロックを外して持ち点を書き直す手順が通らない）", async () => {
      const db = await tied();
      const res = await absent(poker, "p2", "P", "p3", false);
      expect(res.status).toBe(409);
      expect(match(db, poker, "P").status).toBe("tiebreak");
      // 持ち点の書き直しも通らない（追加勝負の値としてしか受け付けない）
      expect((await send(poker, "p2", "P", { points: 200 })).status).toBe(409);
      expect(player(db, poker, "P", "p2").points).toBe(100);
      expect(player(db, poker, "P", "p3")).toMatchObject({ absent: true });
    });

    test("I-2: 欠席の本人が持ち点を入れて復帰したら、出ていた追加勝負の値は全員ぶん捨てて同点からやり直す", async () => {
      const db = await tied();
      await ok(poker, "p1", "P", { points: 7, tiebreakRound: 1 });
      await ok(poker, "p3", "P", { points: 100 });
      expect(match(db, poker, "P").status).toBe("tiebreak");
      expect(match(db, poker, "P").players.map((p) => [p.lineUserId, p.points, p.tiebreakPoints])).toEqual(
        [["p1", 100, undefined], ["p2", 100, undefined], ["p3", 100, undefined]]);
      expect(player(db, poker, "P", "p3")).not.toHaveProperty("absent");
    });

    test("I-2: 申告待ちの卓で持ち点を書き直すと、その人の追加勝負の値は残らない", async () => {
      const db = await start(poker);
      db._set(poker.rules.collection, "cs1", { ...db._get(poker.rules.collection, "cs1"), rounds: ev(db, poker).rounds.map((r) => ({ ...r,
        matches: r.matches.map((m) => (m.matchId !== "P" ? m : { ...m, players: m.players.map((p) => (p.lineUserId === "p1" ? { ...p, points: 100, tiebreakPoints: [9] } : p)) })) })) });
      await ok(poker, "p1", "P", { points: 200 });
      expect(player(db, poker, "P", "p1")).toMatchObject({ points: 200 });
      expect(player(db, poker, "P", "p1")).not.toHaveProperty("tiebreakPoints");
    });

    test.each([poker, darts])("$name: 今の回の値を出していない人は、出し済みの人が欠席にできる。欠席者は同点の組の中で最下位", async (kit) => {
      const db = await start(kit);
      const { matchId, players: [a, b, c] } = kit.first;
      // a・b が同点で c が下。上位1名（ダーツは2名）通過の境目をまたぐよう c も同点にする
      for (const id of [a, b, c]) await ok(kit, id, matchId, { points: 100 });
      expect(match(db, kit, matchId).status).toBe("tiebreak");
      // 自分が今の回を出していない人は押せない
      expect((await absent(kit, a, matchId, c)).status).toBe(409);
      await ok(kit, a, matchId, { points: 5, tiebreakRound: 1 });
      // 出し済みの人は欠席にできない
      expect((await absent(kit, b, matchId, a)).status).toBe(409);
      await ok(kit, b, matchId, { points: 9, tiebreakRound: 1 });
      (writeAuditLog as jest.Mock).mockClear();
      expect((await absentOk(kit, a, matchId, c)).status).toBe("completed");
      // ポーカー（上位1名通過）は残った2人を追加勝負の値で分ける。ダーツ（上位2名通過）は残った2人とも通過なので分けない
      expect(match(db, kit, matchId).players.map((p) => [p.lineUserId, p.rank])).toEqual(
        kit === poker ? [[b, 1], [a, 2], [c, 3]] : [[a, 1], [b, 1], [c, 3]]);
      expect(player(db, kit, matchId, c)).toMatchObject({ absent: true, absentBy: a, points: 100 });
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cs.playerAbsent", actor: a }));
    });

    test("追加勝負の途中で欠席にされた本人は、今の回の値を出せば欠席が外れる（持ち点は書き直せない・自分の欠席の取り消しは無い）", async () => {
      const db = await start(poker);
      for (const id of ["p1", "p2", "p3"]) await ok(poker, id, "P", { points: 100 });
      await ok(poker, "p1", "P", { points: 5, tiebreakRound: 1 });
      await absentOk(poker, "p1", "P", "p3");
      expect(match(db, poker, "P").status).toBe("tiebreak");
      // 持ち点のある欠席者の「持ち点の申告」（回番号なし）は受け付けない（終了時の点数を壊さない）
      expect((await send(poker, "p3", "P", { points: 999 })).status).toBe(409);
      expect((await absent(poker, "p3", "P", "p3", false)).status).toBe(409);
      expect(player(db, poker, "P", "p3")).toMatchObject({ points: 100, absent: true });
      // 本人の画面には追加ハンドの対象として出る
      expect(pubMatch(db, poker, "p3", "P")).toMatchObject({ tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false });
      await ok(poker, "p3", "P", { points: 8, tiebreakRound: 1 });
      expect(player(db, poker, "P", "p3")).not.toHaveProperty("absent");
      expect(player(db, poker, "P", "p3").points).toBe(100);
      // 戻った人は、この卓でほかの人を欠席にできない
      expect((await absent(poker, "p3", "P", "p2")).status).toBe(409);
      await ok(poker, "p2", "P", { points: 1, tiebreakRound: 1 });
      expect(match(db, poker, "P").players.map((p) => [p.lineUserId, p.rank])).toEqual([["p3", 1], ["p1", 2], ["p2", 3]]);
    });

    test("麻雀: 着順を選んでいない人を、同じ同点の組で選び終えた人だけが欠席にできる。残りの人は詰まった着順から選び直す", async () => {
      const db = await start(mahjong);
      for (const [i, id] of ["a1", "a2", "a3", "a4"].entries()) await ok(mahjong, id, "A", { points: [40000, 20000, 20000, 20000][i] });
      expect(match(db, mahjong, "A").status).toBe("tiebreak");
      // 同点の組の外の a1 は押せない。a2 も選ぶ前は押せない
      expect((await absent(mahjong, "a1", "A", "a4")).status).toBe(409);
      expect((await absent(mahjong, "a2", "A", "a4")).status).toBe(409);
      await ok(mahjong, "a2", "A", { tieRank: 3, tiebreakRound: 1 });
      // 自分の画面には、同じ組でまだ選んでいない人にだけ印が付く（組の外の a1 には付かない）
      const pending = (uid: string) => (pubMatch(db, mahjong, uid, "A").players as { displayName: string; tiebreakPending?: boolean }[])
        .filter((p) => p.tiebreakPending).map((p) => p.displayName);
      expect(pending("a2")).toEqual(["a3", "a4"]);
      expect(pending("a1")).toEqual([]);
      await absentOk(mahjong, "a2", "A", "a4");
      // a2・a3 は 2・3 から選び直し（a2 の「3」は捨てずに残るが、a3 が 2 を選べばそろう）
      expect(match(db, mahjong, "A").status).toBe("tiebreak");
      // 着順を選ばずに欠席にされた a4 は、着順を選べば戻れる（選べるのは 2〜4）
      expect(pubMatch(db, mahjong, "a4", "A")).toMatchObject({ tiebreakMine: true, tieRankOptions: [2, 3, 4] });
      await ok(mahjong, "a3", "A", { tieRank: 2, tiebreakRound: 1 });
      expect(match(db, mahjong, "A").players.map((p) => [p.lineUserId, p.rank])).toEqual([["a1", 1], ["a3", 2], ["a2", 3], ["a4", 4]]);
      expect(player(db, mahjong, "A", "a4")).toMatchObject({ absent: true, points: 20000 });
    });

    test("ダーツ: 決勝で同点の相手を欠席にすると、欠席者は順位に残るが表彰はされない（銀 null・銅あり）", async () => {
      const db = await start(darts);
      await reportAll(darts, "X", ["x1", "x2", "x3"], (i) => ({ points: (3 - i) * 100 }));
      await reportAll(darts, "Y", ["y1", "y2", "y3"], (i) => ({ points: (3 - i) * 100 }));
      await ok(darts, "x1", "F", { points: 100 });
      await ok(darts, "x2", "F", { points: 100 });
      await ok(darts, "y1", "F", { points: 50 });
      await ok(darts, "y2", "F", { points: 10 });
      await ok(darts, "x1", "F", { points: 3, tiebreakRound: 1 });
      expect((await absentOk(darts, "x1", "F", "x2")).eventStatus).toBe("finished");
      expect(match(db, darts, "F").players.map((p) => [p.lineUserId, p.rank])).toEqual([["x1", 1], ["x2", 2], ["y1", 3], ["y2", 4]]);
      expect(ev(db, darts)).toMatchObject({ championId: "x1", podium: { gold: "x1", silver: null, bronze: "y1" } });
    });
  });

  describe("欠席で確定した卓のやり直し＝本人の申請と、同卓の人の承認（次の卓に申告が入るまで）", () => {
    const REDO_BLOCKED = "次の卓が始まっているため直せません。管理者に連絡してください";
    const REDO_TOO_LATE = "開催日を過ぎたため直せません。管理者に連絡してください";
    // 開催日の 23:59 JST と、翌日の 0:00 JST（本番は TZ=UTC。UTC ではどちらも開催日当日）
    const LAST_MINUTE_JST = "2099-12-01T14:59:00Z";
    const NEXT_DAY_JST = "2099-12-01T15:00:00Z";
    const canRedo = (db: Db, kit: Kit, uid: string, matchId: string) => pubMatch(db, kit, uid, matchId).canRedo === true;
    const snapshot = (db: Db, kit: Kit) => JSON.stringify({ ...ev(db, kit), updatedAt: "" });
    /** 申請して、approver が承認する。 */
    const redoBy = async (db: Db, kit: Kit, uid: string, matchId: string, value: Body, approver: string) => {
      await redoOk(kit, uid, matchId, "redoRequest", value);
      return redoOk(kit, approver, matchId, "redoApprove", { requestedAt: requestedAt(db, kit, matchId) });
    };
    // 低い順に入れておき、欠席にされた本人が一番高い値で戻ると通過者が入れ替わる
    const low = (kit: Kit, i: number): Body => (kit === mahjong ? { points: [10000, 20000, 30000][i] } : { points: (i + 1) * 100 });
    const top = (kit: Kit): Body => (kit === mahjong ? { points: 40000 } : { points: 999 });
    // 欠席にされた本人が top で戻ると通過から外れる人（承認できるのはこの人だけ）と、外れない人
    const loser = (kit: Kit) => (kit === mahjong ? kit.first.players[1] : kit.first.players[0]);
    const keeper = (kit: Kit) => (kit === mahjong ? kit.first.players[2] : kit.first.players[1]);
    const settleWithAbsent = async (kit: Kit) => {
      const db = await start(kit);
      const { matchId, players } = kit.first;
      const last = players[players.length - 1];
      for (const [i, id] of players.slice(0, -1).entries()) await ok(kit, id, matchId, low(kit, i));
      await absentOk(kit, players[0], matchId, last);
      expect(match(db, kit, matchId).status).toBe("completed");
      (writeAuditLog as jest.Mock).mockClear();
      return { db, matchId, players, last };
    };

    test.each([mahjong, poker2, darts])("$name: 申請だけでは何も動かない。同卓の人が承認すると欠席が外れ、卓を評価し直して勝ち上がりをやり直す", async (kit) => {
      const { db, matchId, players, last } = await settleWithAbsent(kit);
      const before = playerIds(db, kit, "F");
      expect(before).not.toContain(last);
      expect(canRedo(db, kit, last, matchId)).toBe(true);
      expect(canRedo(db, kit, players[0], matchId)).toBe(false);

      // 本人の入力だけ（持ち点の申告・自分の欠席の取り消し）では確定済みの卓は動かない
      const frozen = snapshot(db, kit);
      expect((await send(kit, last, matchId, { ...top(kit), expectedStatus: "completed" })).status).toBeGreaterThanOrEqual(400);
      expect((await absent(kit, last, matchId, last, false)).status).toBeGreaterThanOrEqual(400);
      expect(snapshot(db, kit)).toBe(frozen);

      // 申請: 卓・勝ち上がりは動かず、申請だけが残る。古い画面（確定前の状態を見ていた）からの申請は通さない
      expect((await redo(kit, last, matchId, "redoRequest", { ...top(kit), expectedStatus: "reporting" })).status).toBe(409);
      await redoOk(kit, last, matchId, "redoRequest", { ...top(kit), expectedStatus: "completed" });
      expect(match(db, kit, matchId)).toMatchObject({ status: "completed", redoRequest: { lineUserId: last, points: top(kit).points } });
      expect(player(db, kit, matchId, last)).toMatchObject({ absent: true });
      expect(playerIds(db, kit, "F")).toEqual(before);
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        eventType: "cs.absentRedoRequested", actor: last, target: { lineUserId: last },
        meta: { game: kit.rules.game, csEventId: "cs1", matchId, requestedBy: last, points: top(kit).points },
      }));
      // 申請中は、申請できる印を出さない（卓に1件）
      expect(canRedo(db, kit, last, matchId)).toBe(false);

      // 承認できるのは、この申請で通過から外れる人だけ（本人・卓の外の人・外れない同卓者は不可）
      const at = requestedAt(db, kit, matchId);
      expect((await redo(kit, last, matchId, "redoApprove", { requestedAt: at })).status).toBe(403);
      expect((await redo(kit, kit.tables[1].playerIds[0], matchId, "redoApprove", { requestedAt: at })).status).toBe(403);
      expect((await redo(kit, keeper(kit), matchId, "redoApprove", { requestedAt: at })).status).toBe(403);
      expect(match(db, kit, matchId).status).toBe("completed");
      await redoOk(kit, loser(kit), matchId, "redoApprove", { requestedAt: at });
      expect(match(db, kit, matchId).status).toBe("completed");
      expect(match(db, kit, matchId)).not.toHaveProperty("redoRequest");
      expect(player(db, kit, matchId, last)).toMatchObject({ rank: 1 });
      expect(player(db, kit, matchId, last)).not.toHaveProperty("absent");
      expect(playerIds(db, kit, "F")).toContain(last);
      expect(playerIds(db, kit, "F")).toHaveLength(before.length);
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        eventType: "cs.absentRedoApproved", actor: loser(kit), target: { lineUserId: last },
        meta: { game: kit.rules.game, csEventId: "cs1", matchId, requestedBy: last, points: top(kit).points, approvedBy: [loser(kit)] },
      }));
      expect(canRedo(db, kit, last, matchId)).toBe(false);
    });

    test("ポーカー: 却下・取り下げで申請は消え、卓は動かない。同じ卓の2件目の申請は 409。差し替えられた申請は承認できない", async () => {
      const db = await start(poker2);
      await ok(poker2, "x1", "X", { points: 100 });
      await absentOk(poker2, "x1", "X", "x2");
      await absentOk(poker2, "x1", "X", "x3");
      (writeAuditLog as jest.Mock).mockClear();
      const frozen = snapshot(db, poker2);
      await redoOk(poker2, "x2", "X", "redoRequest", { points: 50 });
      expect((await redo(poker2, "x3", "X", "redoRequest", { points: 70 })).status).toBe(409);
      // 欠席の同卓者（x3）は承認も却下もできない
      const first = requestedAt(db, poker2, "X");
      expect((await redo(poker2, "x3", "X", "redoApprove", { requestedAt: first })).status).toBe(403);
      expect((await redo(poker2, "x3", "X", "redoReject", { requestedAt: first })).status).toBe(403);

      // 承認者が確かめている間に値を差し替える → 古い requestedAt では承認できない
      jest.setSystemTime(new Date("2099-12-01T03:05:00Z"));
      await redoOk(poker2, "x2", "X", "redoRequest", { points: 999 });
      expect((await redo(poker2, "x1", "X", "redoApprove", { requestedAt: first })).status).toBe(409);
      expect(match(db, poker2, "X")).toMatchObject({ status: "completed", redoRequest: { points: 999 } });

      await redoOk(poker2, "x1", "X", "redoReject", { requestedAt: requestedAt(db, poker2, "X") });
      // 却下で変わるのは「却下された人」の記録だけ（卓・勝ち上がりは動かない）
      const rejected = (ids: string[]) => JSON.stringify({ ...JSON.parse(frozen), rounds: JSON.parse(frozen).rounds.map((r: { matches: Match[] }) =>
        ({ ...r, matches: r.matches.map((m) => (m.matchId === "X" ? { ...m, redoRejectedIds: ids } : m)) })) });
      expect(snapshot(db, poker2)).toBe(rejected(["x2"]));
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        eventType: "cs.absentRedoRejected", actor: "x1", target: { lineUserId: "x2" }, meta: expect.objectContaining({ points: 999 }) }));
      // 却下された人は、同じ卓にもう申請できない（申請と却下の繰り返しで次の卓を止め続けられないように）。画面にも申請の印を出さない
      const again = await redo(poker2, "x2", "X", "redoRequest", { points: 70 });
      expect(again.status).toBe(409);
      expect((await again.json()).error).toBe("この卓の申請は却下されました。管理者に連絡してください");
      expect(pubMatch(db, poker2, "x2", "X")).not.toHaveProperty("canRedo");
      // 却下された人の ID は公開しない
      expect(JSON.stringify(pubMatch(db, poker2, "x1", "X"))).not.toContain("redoRejectedIds");
      // 同じ卓のほかの欠席者（x3）は影響を受けない。本人は取り下げられ（他人は取り下げられない）、取り下げたらまた申請できる
      expect(pubMatch(db, poker2, "x3", "X").canRedo).toBe(true);
      await redoOk(poker2, "x3", "X", "redoRequest", { points: 70 });
      expect((await redo(poker2, "x1", "X", "redoWithdraw")).status).toBe(403);
      await redoOk(poker2, "x3", "X", "redoWithdraw");
      expect(snapshot(db, poker2)).toBe(rejected(["x2"]));
      await redoOk(poker2, "x3", "X", "redoRequest", { points: 70 });
      await redoOk(poker2, "x3", "X", "redoWithdraw");
      // 管理者が卓を直したら、却下の記録は残さない（管理者の入力を正とする）
      const fixed = await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "X", absentUserIds: ["x2", "x3"],
        results: [{ lineUserId: "x1", points: 100 }] }) } as unknown as NextRequest, { params: Promise.resolve({ csEventId: "cs1" }) }, poker2.rules);
      expect(fixed.status).toBe(200);
      expect(match(db, poker2, "X")).not.toHaveProperty("redoRejectedIds");
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        eventType: "cs.absentRedoRequested", actor: "x3", meta: expect.objectContaining({ withdrawn: true }) }));
    });

    test.each([mahjong, poker2, darts])("$name: 欠席でない人は確定済みの卓を直せない。申請もできない", async (kit) => {
      const { db, matchId, players, last } = await settleWithAbsent(kit);
      expect((await send(kit, players[0], matchId, top(kit))).status).toBeGreaterThanOrEqual(400);
      expect((await absent(kit, players[1], matchId, last, false)).status).toBeGreaterThanOrEqual(400);
      expect((await redo(kit, players[0], matchId, "redoRequest", top(kit))).status).toBe(409);
      expect(match(db, kit, matchId).status).toBe("completed");
      expect(match(db, kit, matchId)).not.toHaveProperty("redoRequest");
      expect(player(db, kit, matchId, last)).toMatchObject({ absent: true });
      expect(writeAuditLog).not.toHaveBeenCalled();
    });

    test.each([mahjong, poker2, darts])("$name: 次の卓に申告が入っていたら申請は 409。申請のあとに入ったら承認が 409 で、何も変えない", async (kit) => {
      const { db, matchId, last } = await settleWithAbsent(kit);
      const other = kit.tables[1];
      await reportAll(kit, other.id, other.playerIds, (i) => (kit === mahjong ? { points: MAHJONG_STD[i] } : { points: (4 - i) * 100 }));
      await redoOk(kit, last, matchId, "redoRequest", top(kit));
      const at = requestedAt(db, kit, matchId);
      // 申請中は次の卓の申告を API が止めるので、古いデータ・管理者の修正で結果が入った形を直接作る
      match(db, kit, "F").players[0].points = kit === mahjong ? 25000 : 1;
      expect(canRedo(db, kit, last, matchId)).toBe(false);
      // 承認できなくなった申請は、同卓の人の画面にも出さない
      expect(pubMatch(db, kit, loser(kit), matchId)).not.toHaveProperty("redoRequest");
      const before = JSON.stringify(ev(db, kit));
      const approve = await redo(kit, loser(kit), matchId, "redoApprove", { requestedAt: at });
      expect(approve.status).toBe(409);
      expect((await approve.json()).error).toBe(REDO_BLOCKED);
      expect(JSON.stringify(ev(db, kit))).toBe(before);
      await redoOk(kit, last, matchId, "redoWithdraw");
      const again = await redo(kit, last, matchId, "redoRequest", top(kit));
      expect(again.status).toBe(409);
      expect((await again.json()).error).toBe(REDO_BLOCKED);
    });

    describe("申請の承認待ちの間は、次の卓の申告を止める", () => {
      const WAITING = "前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。";
      const waiting = (db: Db, kit: Kit, uid: string, matchId: string) => pubMatch(db, kit, uid, matchId).waitingUpstreamRedo === true;

      test.each([mahjong, poker2, darts])("$name: 申請中は次の卓の申告が 409。却下されたら申告できる", async (kit) => {
        const { db, matchId, last } = await settleWithAbsent(kit);
        const other = kit.tables[1];
        await reportAll(kit, other.id, other.playerIds, (i) => (kit === mahjong ? { points: MAHJONG_STD[i] } : { points: (4 - i) * 100 }));
        const inFinal = playerIds(db, kit, "F")[0];
        const body = kit === mahjong ? { points: 25000 } : { points: 1 };
        expect(waiting(db, kit, inFinal, "F")).toBe(false);
        await redoOk(kit, last, matchId, "redoRequest", top(kit));
        // 卓の全員（申請を見られない人も）に、待っていることだけ伝える
        expect(waiting(db, kit, inFinal, "F")).toBe(true);
        expect(waiting(db, kit, inFinal, matchId)).toBe(false);
        const before = snapshot(db, kit);
        const res = await send(kit, inFinal, "F", body);
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe(WAITING);
        expect(snapshot(db, kit)).toBe(before);
        await redoOk(kit, loser(kit), matchId, "redoReject", { requestedAt: requestedAt(db, kit, matchId) });
        expect(waiting(db, kit, inFinal, "F")).toBe(false);
        await ok(kit, inFinal, "F", body);
      });

      test.each([mahjong, poker2, darts])("$name: 承認されたら待ちは解け、次の卓に申告できる", async (kit) => {
        const { db, matchId, last } = await settleWithAbsent(kit);
        const other = kit.tables[1];
        await reportAll(kit, other.id, other.playerIds, (i) => (kit === mahjong ? { points: MAHJONG_STD[i] } : { points: (4 - i) * 100 }));
        await redoOk(kit, last, matchId, "redoRequest", top(kit));
        expect(waiting(db, kit, playerIds(db, kit, "F")[0], "F")).toBe(true);
        await redoOk(kit, loser(kit), matchId, "redoApprove", { requestedAt: requestedAt(db, kit, matchId) });
        expect(match(db, kit, matchId).status).toBe("completed");
        // 勝ち上がりが入れ替わった決勝は、もう待たない
        expect(playerIds(db, kit, "F")).toContain(last);
        expect(waiting(db, kit, last, "F")).toBe(false);
        await ok(kit, last, "F", kit === mahjong ? { points: 25000 } : { points: 1 });
      });

      test("ダーツ: 全員の承認が要る申請は、1人が承認しただけではまだ待つ", async () => {
        const db = await start(darts);
        // x1・x2 が同点で通過（上位2名）。x3 が同じ値で戻ると3人で2枠を争うので、x1・x2 の両方の承認が要る
        await ok(darts, "x1", "X", { points: 100 });
        await ok(darts, "x2", "X", { points: 100 });
        await absentOk(darts, "x1", "X", "x3");
        await reportAll(darts, "Y", ["y1", "y2", "y3"], (i) => ({ points: (3 - i) * 100 }));
        await redoOk(darts, "x3", "X", "redoRequest", { points: 100 });
        const at = requestedAt(db, darts, "X");
        await redoOk(darts, "x1", "X", "redoApprove", { requestedAt: at });
        expect(match(db, darts, "X")).toMatchObject({ status: "completed", redoRequest: { approvedBy: ["x1"] } });
        expect(waiting(db, darts, "y1", "F")).toBe(true);
        const res = await send(darts, "y1", "F", { points: 1 });
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe(WAITING);
        expect((await redoOk(darts, "x2", "X", "redoApprove", { requestedAt: at })).status).toBe("tiebreak");
        expect(waiting(db, darts, "y1", "F")).toBe(false);
      });

      test("ビリヤード: 待っている間も、欠席の取り消しは止めない（却下されたら申告できる）", async () => {
        const db = await start(billiards);
        // B は両者欠席（管理者）→ 欠席のまま S1 へ持ち越し。A は a2 が a1 を欠席にして確定
        const fix = await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "B", absentUserIds: ["b1", "b2"] }) } as unknown as NextRequest,
          { params: Promise.resolve({ csEventId: "cs1" }) }, billiards.rules);
        expect(fix.status).toBe(200);
        await absentOk(billiards, "a2", "A", "a1");
        const carried = playerIds(db, billiards, "S1").find((id) => id !== "a2")!;
        expect(player(db, billiards, "S1", carried)).toMatchObject({ absent: true });
        await redoOk(billiards, "a1", "A", "redoRequest", { winner: "me" });
        expect(waiting(db, billiards, "a2", "S1")).toBe(true);
        const off = await absent(billiards, "a2", "S1", carried, false);
        expect((await off.json()).error).not.toBe(WAITING);
        expect(off.status).toBe(200);
        expect(player(db, billiards, "S1", carried)).not.toHaveProperty("absent");
        // 取り消しただけでは結果は入らないので、申請はまだ承認できる
        expect(pubMatch(db, billiards, "a2", "A")).toHaveProperty("redoRequest");
        await redoOk(billiards, "a2", "A", "redoReject", { requestedAt: requestedAt(db, billiards, "A") });
        expect(waiting(db, billiards, "a2", "S1")).toBe(false);
        // 却下された a1 はもう申請できない
        expect((await redo(billiards, "a1", "A", "redoRequest", { winner: "me" })).status).toBe(409);
        expect(canRedo(db, billiards, "a1", "A")).toBe(false);
        await ok(billiards, "a2", "S1", { winner: "me" });
      });

      test("ビリヤード: 申請中は次の試合の勝敗の申告も、相手を欠席にする（その場で確定する）操作も 409。取り下げたら申告できる", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        await reportAll(billiards, "B", ["b1", "b2"], () => ({ winnerId: "b1" }));
        await redoOk(billiards, "a1", "A", "redoRequest", { winner: "me" });
        expect(waiting(db, billiards, "b1", "S1")).toBe(true);
        const before = snapshot(db, billiards);
        for (const res of [await send(billiards, "a2", "S1", { winner: "me" }), await absent(billiards, "b1", "S1", "a2")]) {
          expect(res.status).toBe(409);
          expect((await res.json()).error).toBe(WAITING);
        }
        expect(snapshot(db, billiards)).toBe(before);
        // 申請はまだ承認できる
        expect(pubMatch(db, billiards, "a2", "A")).toHaveProperty("redoRequest");
        await redoOk(billiards, "a1", "A", "redoWithdraw");
        await ok(billiards, "a2", "S1", { winner: "me" });
      });
    });

    test("ポーカー: 承認した結果が同点なら卓は追加勝負に戻り、次の卓の席は空に戻る（前の通過者を残さない）", async () => {
      const db = await start(poker);
      await ok(poker, "p1", "P", { points: 100 });
      await ok(poker, "p2", "P", { points: 50 });
      await absentOk(poker, "p1", "P", "p3");
      expect(playerIds(db, poker, "F").sort()).toEqual(["p1", "s"]);
      expect((await redoBy(db, poker, "p3", "P", { points: 100 }, "p1")).status).toBe("tiebreak");
      expect(playerIds(db, poker, "F")).toEqual(["s"]);
      expect(JSON.stringify(match(db, poker, "F"))).not.toContain("p1");
      await ok(poker, "p1", "P", { points: 1, tiebreakRound: 1 });
      await ok(poker, "p3", "P", { points: 2, tiebreakRound: 1 });
      expect(playerIds(db, poker, "F").sort()).toEqual(["p3", "s"]);
    });

    test("ポーカー: 追加ハンドを出さずに欠席にされて確定した卓は、値なしで申請し、承認されると追加ハンド待ちに戻る（持ち点は書き直せない）", async () => {
      const db = await start(poker);
      for (const id of ["p1", "p2", "p3"]) await ok(poker, id, "P", { points: 100 });
      await ok(poker, "p1", "P", { points: 5, tiebreakRound: 1 });
      await ok(poker, "p2", "P", { points: 9, tiebreakRound: 1 });
      await absentOk(poker, "p2", "P", "p3");
      expect(match(db, poker, "P").status).toBe("completed");
      expect(playerIds(db, poker, "F").sort()).toEqual(["p2", "s"]);
      expect(canRedo(db, poker, "p3", "P")).toBe(true);
      // 値を付けて申請しても、持ち点のある人の値は保存しない
      await redoOk(poker, "p3", "P", "redoRequest", { points: 999 });
      expect(match(db, poker, "P")).toMatchObject({ redoRequest: { lineUserId: "p3" } });
      expect((match(db, poker, "P") as unknown as { redoRequest: object }).redoRequest).not.toHaveProperty("points");
      await redoOk(poker, "p3", "P", "redoWithdraw");
      // 追加ハンドのやり直しで通過を失いうるのは p2 だけ
      expect((await redoBy(db, poker, "p3", "P", {}, "p2")).status).toBe("tiebreak");
      expect(player(db, poker, "P", "p3")).toMatchObject({ points: 100 });
      expect(playerIds(db, poker, "F")).toEqual(["s"]);
      await ok(poker, "p3", "P", { points: 10, tiebreakRound: 1 });
      expect(playerIds(db, poker, "F").sort()).toEqual(["p3", "s"]);
    });

    test("ダーツ: 終了した大会の決勝でも申請できる。申請・却下では大会は動かず、承認で未確定に戻ったら進行中に戻して優勝・表彰を消す。行き先の無い卓は開催日の当日中まで", async () => {
      const db = await start(darts);
      for (const [m, [a, b, c]] of [["X", ["x1", "x2", "x3"]], ["Y", ["y1", "y2", "y3"]]] as const) {
        await ok(darts, a, m, { points: 100 });
        await absentOk(darts, a, m, b);
        await absentOk(darts, a, m, c);
      }
      await ok(darts, "x1", "F", { points: 10 });
      await ok(darts, "y1", "F", { points: 20 });
      const done = { status: "finished", championId: "y1", podium: { gold: "y1", silver: "x1", bronze: null } };
      expect(ev(db, darts)).toMatchObject(done);
      // 終了後でも、欠席でない人の申告は今までどおり通らない
      expect((await send(darts, "x1", "F", { points: 30 })).status).toBe(409);
      expect(canRedo(db, darts, "x2", "F")).toBe(true);

      // 翌日は申請できない
      jest.setSystemTime(new Date(NEXT_DAY_JST));
      expect(canRedo(db, darts, "x2", "F")).toBe(false);
      const late = await redo(darts, "x2", "F", "redoRequest", { points: 20 });
      expect(late.status).toBe(409);
      expect((await late.json()).error).toBe(REDO_TOO_LATE);
      jest.setSystemTime(new Date(LAST_MINUTE_JST));
      expect(canRedo(db, darts, "x2", "F")).toBe(true);

      // 申請・却下では大会の状態・優勝・表彰は変わらない
      await redoOk(darts, "x2", "F", "redoRequest", { points: 20 });
      expect(ev(db, darts)).toMatchObject(done);
      await redoOk(darts, "y1", "F", "redoReject", { requestedAt: requestedAt(db, darts, "F") });
      expect(ev(db, darts)).toMatchObject(done);
      // 却下された人は申請し直せない。この先（期限の確認）を続けるため、却下の記録だけ直接消す
      expect((await redo(darts, "x2", "F", "redoRequest", { points: 20 })).status).toBe(409);
      delete (match(db, darts, "F") as unknown as { redoRejectedIds?: string[] }).redoRejectedIds;

      // 当日に申請して、翌日に承認しようとしても 409
      await redoOk(darts, "x2", "F", "redoRequest", { points: 20 });
      jest.setSystemTime(new Date(NEXT_DAY_JST));
      const lateApprove = await redo(darts, "y1", "F", "redoApprove", { requestedAt: requestedAt(db, darts, "F") });
      expect(lateApprove.status).toBe(409);
      expect((await lateApprove.json()).error).toBe(REDO_TOO_LATE);
      expect(ev(db, darts)).toMatchObject(done);
      jest.setSystemTime(new Date(LAST_MINUTE_JST));

      // 持ち越しで欠席だった x2 が、優勝者と同点で戻る。順位が下がりうる y1・x1 の両方の承認が要る（1人目では大会は動かない）
      expect(await redoOk(darts, "y1", "F", "redoApprove", { requestedAt: requestedAt(db, darts, "F") }))
        .toMatchObject({ status: "completed", eventStatus: "finished" });
      expect(ev(db, darts)).toMatchObject(done);
      // そろったら追加スロー待ち＝大会は進行中に戻る
      expect(await redoOk(darts, "x1", "F", "redoApprove", { requestedAt: requestedAt(db, darts, "F") }))
        .toMatchObject({ status: "tiebreak", eventStatus: "running" });
      expect(ev(db, darts)).toMatchObject({ status: "running", championId: null, podium: null });
      await ok(darts, "x2", "F", { points: 9, tiebreakRound: 1 });
      expect((await ok(darts, "y1", "F", { points: 1, tiebreakRound: 1 })).eventStatus).toBe("finished");
      expect(ev(db, darts)).toMatchObject({ status: "finished", championId: "x2", podium: { gold: "x2", silver: "y1", bronze: "x1" } });
    });

    test("公開DTO: 申請は本人と承認できる人にだけ見える（表示名と値だけ。lineUserId は出さない）", async () => {
      const db = await start(poker2);
      await ok(poker2, "x1", "X", { points: 100 });
      await absentOk(poker2, "x1", "X", "x2");
      await absentOk(poker2, "x1", "X", "x3");
      await redoOk(poker2, "x2", "X", "redoRequest", { points: 50 });
      const at = requestedAt(db, poker2, "X");
      expect(pubMatch(db, poker2, "x2", "X").redoRequest).toEqual({ mine: true, displayName: "x2", requestedAt: at, points: 50 });
      expect(pubMatch(db, poker2, "x1", "X").redoRequest).toEqual({ mine: false, approved: false, displayName: "x2", requestedAt: at, points: 50 });
      // 欠席の同卓者・卓の外の人には出さない
      expect(pubMatch(db, poker2, "x3", "X")).not.toHaveProperty("redoRequest");
      expect(pubMatch(db, poker2, "y1", "X")).not.toHaveProperty("redoRequest");
      // 申請がある卓では、ほかの欠席者にも申請できる印を出さない
      expect(canRedo(db, poker2, "x3", "X")).toBe(false);
      const dto = JSON.stringify(toPublicCs(ev(db, poker2) as unknown as MahjongCsEvent, "x1", POKER_CS_RULES));
      expect(dto).not.toContain("lineUserId");
      expect(dto).not.toContain("returnedIds");
    });

    test("全員が欠席の卓（承認できる人がいない）は申請できない", async () => {
      const db = await start(billiards);
      const res = await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "C", absentUserIds: ["c1", "c2"] }) } as unknown as NextRequest,
        { params: Promise.resolve({ csEventId: "cs1" }) }, billiards.rules);
      expect(res.status).toBe(200);
      // 持ち越しで両者欠席になった S2 を作る
      await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "D", absentUserIds: ["d1", "d2"] }) } as unknown as NextRequest,
        { params: Promise.resolve({ csEventId: "cs1" }) }, billiards.rules);
      expect(match(db, billiards, "S2")).toMatchObject({ status: "completed" });
      expect(player(db, billiards, "S2", "c1")).toMatchObject({ absent: true, absentBy: "carried" });
      expect(canRedo(db, billiards, "c1", "S2")).toBe(false);
      expect((await redo(billiards, "c1", "S2", "redoRequest", { winner: "me" })).status).toBe(409);
    });

    describe("ビリヤード", () => {
      test("3位決定戦（行き先なし）の申請は開催日の当日中まで", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        for (const [m, w, l] of [["B", "b1", "b2"], ["C", "c1", "c2"], ["D", "d1", "d2"]] as const) {
          await ok(billiards, w, m, { winner: "me" });
          await ok(billiards, l, m, { winner: "opponent" });
        }
        await absentOk(billiards, "a2", "S1", "b1");
        await ok(billiards, "c1", "S2", { winner: "me" });
        await ok(billiards, "d1", "S2", { winner: "opponent" });
        expect((await ok(billiards, "d1", "T", { winner: "me" })).status).toBe("completed");
        expect(canRedo(db, billiards, "b1", "T")).toBe(true);
        jest.setSystemTime(new Date(NEXT_DAY_JST));
        expect(canRedo(db, billiards, "b1", "T")).toBe(false);
        const late = await redo(billiards, "b1", "T", "redoRequest", { winner: "me", expectedStatus: "completed" });
        expect(late.status).toBe(409);
        expect((await late.json()).error).toBe(REDO_TOO_LATE);
        expect(match(db, billiards, "T").status).toBe("completed");
        jest.setSystemTime(new Date(LAST_MINUTE_JST));
        expect((await redoBy(db, billiards, "b1", "T", { winner: "me", expectedStatus: "completed" }, "d1")).status).toBe("reporting");
      });

      test("行き先のある試合は、開催日を過ぎても次の試合に申告が無ければ申請・承認できる", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        jest.setSystemTime(new Date(NEXT_DAY_JST));
        expect(canRedo(db, billiards, "a1", "A")).toBe(true);
        expect((await redoBy(db, billiards, "a1", "A", { winner: "me" }, "a2")).status).toBe("reporting");
      });

      test("申請では動かない。相手が承認すると申請者の申告だけ入った申告待ちに戻り、次の試合の席は空に戻る。戻った人は相手を欠席にできない", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        expect(playerIds(db, billiards, "S1")).toEqual(["a2"]);
        expect(canRedo(db, billiards, "a1", "A")).toBe(true);
        (writeAuditLog as jest.Mock).mockClear();
        const frozen = snapshot(db, billiards);
        await redoOk(billiards, "a1", "A", "redoRequest", { winner: "me", expectedStatus: "completed" });
        expect(match(db, billiards, "A")).toMatchObject({ status: "completed", redoRequest: { lineUserId: "a1", claim: "a1" } });
        expect(playerIds(db, billiards, "S1")).toEqual(["a2"]);
        // 相手には「誰の勝ちと申請したか」が表示名で見える
        expect(pubMatch(db, billiards, "a2", "A").redoRequest).toMatchObject({ mine: false, displayName: "a1", winnerName: "a1" });
        await redoOk(billiards, "a1", "A", "redoWithdraw");
        expect(snapshot(db, billiards)).toBe(frozen);

        expect((await redoBy(db, billiards, "a1", "A", { winner: "me" }, "a2")).status).toBe("reporting");
        expect(match(db, billiards, "A")).toMatchObject({ status: "reporting", claims: { a1: "a1" } });
        expect(match(db, billiards, "A").players.map((p) => [p.lineUserId, p.points, p.rank, (p as AbsentPlayer).absent]))
          .toEqual([["a1", null, null, undefined], ["a2", null, null, undefined]]);
        expect(playerIds(db, billiards, "S1")).toEqual([]);
        expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
          eventType: "cs.absentRedoApproved", actor: "a2", meta: expect.objectContaining({ requestedBy: "a1", claim: "a1" }) }));
        // 承認は「来ていたこと」の承認。戻った a1 は相手を欠席にできず、勝敗は2人の申告で決まる
        expect((await absent(billiards, "a1", "A", "a2")).status).toBe(409);
        expect((await ok(billiards, "a2", "A", { winner: "me" })).status).toBe("disputed");
        expect((await ok(billiards, "a1", "A", { winner: "opponent" })).status).toBe("completed");
        expect(playerIds(db, billiards, "S1")).toEqual(["a2"]);
      });

      test("次の試合に申告が入っていたら申請は 409", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        await reportAll(billiards, "B", ["b1", "b2"], () => ({ winnerId: "b1" }));
        await ok(billiards, "a2", "S1", { winner: "me" });
        const res = await redo(billiards, "a1", "A", "redoRequest", { winner: "me" });
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe(REDO_BLOCKED);
        expect(match(db, billiards, "A").status).toBe("completed");
      });

      test("確定前に申告で戻った人（持ち越しの欠席）も、その卓で相手を欠席にできない", async () => {
        const db = await start(billiards);
        await absentOk(billiards, "a2", "A", "a1");
        await reportAll(billiards, "B", ["b1", "b2"], () => ({ winnerId: "b1" }));
        // a2 を欠席のまま S1 へ進めるため、A を両者欠席で確定し直す
        await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "A", absentUserIds: ["a1", "a2"] }) } as unknown as NextRequest,
          { params: Promise.resolve({ csEventId: "cs1" }) }, billiards.rules);
        expect(player(db, billiards, "S1", "a1")).toMatchObject({ absent: true, absentBy: "carried" });
        expect((await ok(billiards, "a1", "S1", { winner: "me" })).status).toBe("reporting");
        expect(player(db, billiards, "S1", "a1")).not.toHaveProperty("absent");
        expect((await absent(billiards, "a1", "S1", "b1")).status).toBe(409);
        expect(match(db, billiards, "S1").status).toBe("reporting");
      });
    });
  });

  describe("再レビューの抜け道（1人の入力だけで確定済みの結果を動かせない）", () => {
    const snapshot = (db: Db, kit: Kit) => JSON.stringify(ev(db, kit).rounds);

    test("C-1 ビリヤード: 欠席にされた側が「自分の欠席を取り消す → 相手を欠席にする」で勝敗を入れ替えられない", async () => {
      const db = await start(billiards);
      await absentOk(billiards, "a2", "A", "a1");
      const before = snapshot(db, billiards);
      expect((await absent(billiards, "a1", "A", "a1", false)).status).toBeGreaterThanOrEqual(400);
      expect((await absent(billiards, "a1", "A", "a2")).status).toBeGreaterThanOrEqual(400);
      expect((await send(billiards, "a1", "A", { winner: "me" })).status).toBeGreaterThanOrEqual(400);
      expect(snapshot(db, billiards)).toBe(before);
      expect(playerIds(db, billiards, "S1")).toEqual(["a2"]);
    });

    test("I-1 ダーツ: 欠席で確定した卓に、本人の入力だけでは戻れない。承認されて戻っても、その卓でほかの人を欠席にできない", async () => {
      const db = await start(darts);
      await ok(darts, "x1", "X", { points: 300 });
      await ok(darts, "x2", "X", { points: 100 });
      await absentOk(darts, "x1", "X", "x3");
      expect(playerIds(db, darts, "F").sort()).toEqual(["x1", "x2"]);
      const before = snapshot(db, darts);
      expect((await send(darts, "x3", "X", { points: 100 })).status).toBeGreaterThanOrEqual(400);
      expect((await absent(darts, "x3", "X", "x3", false)).status).toBeGreaterThanOrEqual(400);
      expect(snapshot(db, darts)).toBe(before);

      // 申請 → 同卓の人の承認で x2・x3 の追加スローになる。戻った x3 は x2 を欠席にできず、同点の組の外の x1 も押せない
      await redoOk(darts, "x3", "X", "redoRequest", { points: 100 });
      expect(snapshot(db, darts).replace(/,"redoRequest":\{[^}]*\}/, "")).toBe(before);
      await redoOk(darts, "x2", "X", "redoApprove", { requestedAt: requestedAt(db, darts, "X") });
      expect(match(db, darts, "X").status).toBe("tiebreak");
      await ok(darts, "x3", "X", { points: 9, tiebreakRound: 1 });
      expect((await absent(darts, "x3", "X", "x2")).status).toBe(409);
      expect((await absent(darts, "x1", "X", "x2")).status).toBe(409);
      expect(match(db, darts, "X").status).toBe("tiebreak");
      await ok(darts, "x2", "X", { points: 10, tiebreakRound: 1 });
      expect(playerIds(db, darts, "F").sort()).toEqual(["x1", "x2"]);
    });

    test("3回目 Important-1 麻雀: 承認で戻っても、決着済みの同点（選んだ着順）は開き直されない。承認した人はその卓でほかの人を欠席にできない", async () => {
      const db = await start(mahjong);
      for (const [i, id] of ["a1", "a2", "a3"].entries()) await ok(mahjong, id, "A", { points: [40000, 30000, 30000][i] });
      await absentOk(mahjong, "a1", "A", "a4");
      await ok(mahjong, "a2", "A", { tieRank: 2, tiebreakRound: 1 });
      await ok(mahjong, "a3", "A", { tieRank: 3, tiebreakRound: 1 });
      expect(playerIds(db, mahjong, "F").sort()).toEqual(["a1", "a2"]);
      // a4 が 0 点で戻る（順位は変わらない）→ a3 が承認しても a2・a3 の着順は残り、卓は確定のまま
      await redoOk(mahjong, "a4", "A", "redoRequest", { points: 0 });
      expect(await redoOk(mahjong, "a3", "A", "redoApprove", { requestedAt: requestedAt(db, mahjong, "A") })).toMatchObject({ matchStatus: "completed" });
      expect(match(db, mahjong, "A").players.map((p) => [p.lineUserId, p.rank])).toEqual([["a1", 1], ["a2", 2], ["a3", 3], ["a4", 4]]);
      expect(player(db, mahjong, "A", "a4")).not.toHaveProperty("absent");
      expect(playerIds(db, mahjong, "F").sort()).toEqual(["a1", "a2"]);
      expect((await absent(mahjong, "a3", "A", "a2")).status).toBeGreaterThanOrEqual(400);
    });

    test("4回目 Important-1 ポーカー8人卓: 承認でやり直した卓では、承認した人が戻った人を欠席にすることだけできる（承認していない同点の人は誰も欠席にできない）", async () => {
      const big: Kit = {
        name: "ポーカー（8人卓）", rules: POKER_CS_RULES, patch: POKER, seeds: ["s1", "s2", "s3", "s4"],
        ids: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "s1", "s2", "s3", "s4"],
        tables: [tb("P", ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"], "F", 3, 0), tb("F", ["s1", "s2", "s3", "s4"], null, 3, 0)],
        first: { matchId: "P", players: [], next: "F", nextBefore: [], advance: 3, body: () => ({}) },
      };
      const db = await start(big);
      for (const [i, pts] of [800, 700, 100, 100, 30, 20, 10].entries()) await ok(big, `p${i + 1}`, "P", { points: pts });
      await absentOk(big, "p1", "P", "p8");
      await ok(big, "p3", "P", { points: 9, tiebreakRound: 1 });
      await ok(big, "p4", "P", { points: 1, tiebreakRound: 1 });
      expect(playerIds(db, big, "F").sort()).toEqual(["p1", "p2", "p3", "s1", "s2", "s3", "s4"]);
      // p8 が p3・p4 と同点で戻る。通過を失いうる p3 が承認 → 3人の追加ハンドへ
      await redoOk(big, "p8", "P", "redoRequest", { points: 100 });
      await redoOk(big, "p3", "P", "redoApprove", { requestedAt: requestedAt(db, big, "P") });
      expect(match(db, big, "P").status).toBe("tiebreak");
      await ok(big, "p4", "P", { points: 5, tiebreakRound: 1 });
      // 公開DTO: 押しても 409 になる「欠席にする」の印は出さない（承認した人に、戻った人のぶんだけ）
      const pendingFor = (uid: string) => (pubMatch(db, big, uid, "P").players as { displayName: string; tiebreakPending?: boolean }[])
        .filter((x) => x.tiebreakPending).map((x) => x.displayName);
      expect(pendingFor("p4")).toEqual([]);
      expect(pendingFor("p8")).toEqual([]);
      expect(pendingFor("p3")).toEqual(["p8"]);
      // 承認していない p4・戻った p8 は誰も欠席にできない。承認した p3 も、戻った人以外は欠席にできない
      for (const [actor, target] of [["p4", "p3"], ["p4", "p8"], ["p8", "p3"], ["p3", "p4"], ["p1", "p8"]]) {
        const res = await absent(big, actor, "P", target);
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe("承認でやり直した卓では、承認した人が、戻った人を欠席にすることだけできます");
      }
      // 戻った人が値を出さずに帰ったら、承認した人が欠席に戻せる（利用者だけで詰みが解ける）
      await ok(big, "p3", "P", { points: 9, tiebreakRound: 1 });
      expect((await absentOk(big, "p3", "P", "p8")).status).toBe("completed");
      expect(playerIds(db, big, "F").sort()).toEqual(["p1", "p2", "p3", "s1", "s2", "s3", "s4"]);
      expect(JSON.stringify(pubMatch(db, big, "p4", "P"))).not.toContain("redoApproved");
    });

    test("3回目 Important-1(b) 麻雀: 承認で着順選びに戻った卓で、戻った人は相手を欠席にできない。承認した人は戻った人だけ欠席にできる", async () => {
      const db = await start(mahjong);
      for (const [i, id] of ["a1", "a2", "a3"].entries()) await ok(mahjong, id, "A", { points: [40000, 25000, 10000][i] });
      await absentOk(mahjong, "a1", "A", "a4");
      // a4 が a2 と同じ 25000 点で戻る（合計10万点）。通過を失いうる a2 が承認 → 着順選びへ
      await redoOk(mahjong, "a4", "A", "redoRequest", { points: 25000 });
      await redoOk(mahjong, "a2", "A", "redoApprove", { requestedAt: requestedAt(db, mahjong, "A") });
      expect(match(db, mahjong, "A").status).toBe("tiebreak");
      for (const [actor, target] of [["a4", "a2"], ["a1", "a4"]]) {
        const res = await absent(mahjong, actor, "A", target);
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe("承認でやり直した卓では、承認した人が、戻った人を欠席にすることだけできます");
      }
      await ok(mahjong, "a2", "A", { tieRank: 2, tiebreakRound: 1 });
      expect(await absentOk(mahjong, "a2", "A", "a4")).toMatchObject({ matchStatus: "completed" });
      expect(playerIds(db, mahjong, "F").sort()).toEqual(["a1", "a2"]);
    });

    test("3回目 Important-1(b) ポーカー: 承認で追加ハンドに戻った卓で、戻った人は相手を欠席にできない。承認した人は戻った人だけ欠席にできる", async () => {
      const db = await start(poker);
      await ok(poker, "p1", "P", { points: 100 });
      await ok(poker, "p2", "P", { points: 50 });
      await absentOk(poker, "p1", "P", "p3");
      await redoOk(poker, "p3", "P", "redoRequest", { points: 100 });
      await redoOk(poker, "p1", "P", "redoApprove", { requestedAt: requestedAt(db, poker, "P") });
      expect(match(db, poker, "P").status).toBe("tiebreak");
      await ok(poker, "p1", "P", { points: 9, tiebreakRound: 1 });
      expect((await absent(poker, "p3", "P", "p1")).status).toBe(409);
      await absentOk(poker, "p1", "P", "p3");
      expect(playerIds(db, poker, "F").sort()).toEqual(["p1", "s"]);
    });

    test("3回目 Important-2 麻雀: 申請の持ち点は、ほかの3人との合計が10万点のときだけ受け付ける（ほかにも欠席者がいる卓は合計を見ない）", async () => {
      const db = await start(mahjong);
      for (const [i, id] of ["a1", "a2", "a3"].entries()) await ok(mahjong, id, "A", { points: [50000, 30000, 15000][i] });
      await absentOk(mahjong, "a1", "A", "a4");
      const bad = await redo(mahjong, "a4", "A", "redoRequest", { points: 40000 });
      expect(bad.status).toBe(409);
      expect((await bad.json()).error).toBe("ほかの3人の持ち点と合わせて10万点になりません。持ち点を確かめてください");
      expect(match(db, mahjong, "A")).not.toHaveProperty("redoRequest");
      await redoOk(mahjong, "a4", "A", "redoRequest", { points: 5000 });
      // 欠席者が2人いる卓: 合計は確かめられないので見ない
      for (const [i, id] of ["b1", "b2"].entries()) await ok(mahjong, id, "B", { points: [50000, 30000][i] });
      await absentOk(mahjong, "b1", "B", "b3");
      await absentOk(mahjong, "b1", "B", "b4");
      await redoOk(mahjong, "b4", "B", "redoRequest", { points: 1000 });
    });

    describe("ユーザー決定: 結果で外れる人がいれば、その人たちだけが承認できる", () => {
      const settled = async () => {
        const db = await start(darts);
        await ok(darts, "x1", "X", { points: 300 });
        await ok(darts, "x2", "X", { points: 100 });
        await absentOk(darts, "x1", "X", "x3");
        return db;
      };

      test("通過から外れる人がいれば、その人だけが承認・却下できる。外れない人には申請を見せない", async () => {
        const db = await settled();
        await redoOk(darts, "x3", "X", "redoRequest", { points: 200 });
        const at = requestedAt(db, darts, "X");
        expect((await redo(darts, "x1", "X", "redoApprove", { requestedAt: at })).status).toBe(403);
        expect((await redo(darts, "x1", "X", "redoReject", { requestedAt: at })).status).toBe(403);
        expect(pubMatch(db, darts, "x1", "X")).not.toHaveProperty("redoRequest");
        expect(pubMatch(db, darts, "x2", "X").redoRequest).toMatchObject({ mine: false, displayName: "x3", points: 200 });
        await redoOk(darts, "x2", "X", "redoApprove", { requestedAt: at });
        expect(playerIds(db, darts, "F").sort()).toEqual(["x1", "x3"]);
      });

      test("通過の境目で同点になる人も「外れうる人」として承認が要る", async () => {
        const db = await settled();
        await redoOk(darts, "x3", "X", "redoRequest", { points: 100 });
        const at = requestedAt(db, darts, "X");
        expect((await redo(darts, "x1", "X", "redoApprove", { requestedAt: at })).status).toBe(403);
        await redoOk(darts, "x2", "X", "redoApprove", { requestedAt: at });
        expect(match(db, darts, "X").status).toBe("tiebreak");
      });

      test("外れる人がいなければ、欠席でない同卓者の誰でも承認できる", async () => {
        const db = await settled();
        await redoOk(darts, "x3", "X", "redoRequest", { points: 50 });
        expect(pubMatch(db, darts, "x1", "X")).toHaveProperty("redoRequest");
        expect(pubMatch(db, darts, "x2", "X")).toHaveProperty("redoRequest");
        await redoOk(darts, "x1", "X", "redoApprove", { requestedAt: requestedAt(db, darts, "X") });
        expect(match(db, darts, "X").players.map((p) => [p.lineUserId, p.rank])).toEqual([["x1", 1], ["x2", 2], ["x3", 3]]);
        expect(playerIds(db, darts, "F").sort()).toEqual(["x1", "x2"]);
      });

      test("外れる人が複数いれば全員の承認が要る（決勝は表彰の順位が下がる人）。1人目の承認では卓は動かない", async () => {
        const db = await start(darts);
        await reportAll(darts, "X", ["x1", "x2", "x3"], (i) => ({ points: (3 - i) * 100 }));
        await ok(darts, "y1", "Y", { points: 100 });
        await ok(darts, "y2", "Y", { points: 50 });
        await absentOk(darts, "y1", "Y", "y3");
        // 決勝: x1=30 / x2=20 / y1=10、y2 は来ない
        for (const [i, id] of ["x1", "x2", "y1"].entries()) await ok(darts, id, "F", { points: 30 - i * 10 });
        expect((await absentOk(darts, "x1", "F", "y2")).eventStatus).toBe("finished");
        const done = { status: "finished", championId: "x1", podium: { gold: "x1", silver: "x2", bronze: "y1" } };
        expect(ev(db, darts)).toMatchObject(done);
        // y2 が 25 で戻ると 2位。x2（2→3位）と y1（3→4位）が下がる。x1 は下がらないので承認できない
        await redoOk(darts, "y2", "F", "redoRequest", { points: 25 });
        const at = requestedAt(db, darts, "F");
        expect((await redo(darts, "x1", "F", "redoApprove", { requestedAt: at })).status).toBe(403);
        expect(await redoOk(darts, "x2", "F", "redoApprove", { requestedAt: at })).toMatchObject({ status: "completed", eventStatus: "finished" });
        expect(ev(db, darts)).toMatchObject(done);
        expect(player(db, darts, "F", "y2")).toMatchObject({ absent: true });
        expect(pubMatch(db, darts, "x2", "F").redoRequest).toMatchObject({ approved: true });
        expect(pubMatch(db, darts, "y1", "F").redoRequest).toMatchObject({ approved: false });
        await redoOk(darts, "y1", "F", "redoApprove", { requestedAt: at });
        expect(ev(db, darts)).toMatchObject({ status: "finished", championId: "x1", podium: { gold: "x1", silver: "y2", bronze: "x2" } });
      });

      test("決勝の欠席者は表彰に載らないので「下がる人」に数えない（欠席者が2人いる決勝でも申請できる）", async () => {
        const db = await start(darts);
        await reportAll(darts, "X", ["x1", "x2", "x3"], (i) => ({ points: (3 - i) * 100 }));
        await ok(darts, "y1", "Y", { points: 100 });
        await ok(darts, "y2", "Y", { points: 50 });
        await absentOk(darts, "y1", "Y", "y3");
        await ok(darts, "x1", "F", { points: 30 });
        await ok(darts, "x2", "F", { points: 20 });
        await absentOk(darts, "x1", "F", "y1");
        expect((await absentOk(darts, "x1", "F", "y2")).eventStatus).toBe("finished");
        // y2 が 5 で戻ると、欠席の y1 は 3位→4位に下がるが、y1 はもともと表彰に載っていない
        await redoOk(darts, "y2", "F", "redoRequest", { points: 5 });
        await redoOk(darts, "x2", "F", "redoApprove", { requestedAt: requestedAt(db, darts, "F") });
        expect(ev(db, darts)).toMatchObject({ status: "finished", podium: { gold: "x1", silver: "x2", bronze: "y2" } });
      });

      test("4回目 Minor-1: 予選でも、欠席のまま通過している人は「外れる人」に数えない（欠席でない同卓者が承認できる）", async () => {
        const db = await start(poker2);
        await ok(poker2, "x1", "X", { points: 100 });
        await absentOk(poker2, "x1", "X", "x2");
        await absentOk(poker2, "x1", "X", "x3");
        // x2 は欠席のまま通過している。x3 が戻ると x2 が外れるが、欠席の人の承認は求めない
        await redoOk(poker2, "x3", "X", "redoRequest", { points: 70 });
        await redoOk(poker2, "x1", "X", "redoApprove", { requestedAt: requestedAt(db, poker2, "X") });
        expect(playerIds(db, poker2, "F").sort()).toEqual(["x1", "x3"]);
      });
    });

    test("I-2: 管理者が欠席にした人は申請できない（公開DTOにも申請できる印を出さない）", async () => {
      const db = await start(poker);
      const res = await handleAdminCsFix({ json: async () => ({ action: "editMatch", matchId: "Q",
        results: [{ lineUserId: "q1", points: 10 }, { lineUserId: "q2", points: 20 }], absentUserIds: ["q3"] }) } as unknown as NextRequest,
        { params: Promise.resolve({ csEventId: "cs1" }) }, poker.rules);
      expect(res.status).toBe(200);
      const before = snapshot(db, poker);
      expect((await redo(poker, "q3", "Q", "redoRequest", { points: 999 })).status).toBe(409);
      expect((await send(poker, "q3", "Q", { points: 999 })).status).toBeGreaterThanOrEqual(400);
      expect(snapshot(db, poker)).toBe(before);
      expect(pubMatch(db, poker, "q3", "Q")).not.toHaveProperty("canRedo");
    });
  });

  describe("管理者の結果修正（editMatch）と欠席", () => {
    const fix = (kit: Kit, body: Body) => handleAdminCsFix(
      { json: async () => ({ action: "editMatch", ...body }) } as unknown as NextRequest, { params: Promise.resolve({ csEventId: "cs1" }) }, kit.rules);
    const fixOk = async (kit: Kit, body: Body) => {
      const res = await fix(kit, body);
      if (res.status !== 200) throw new Error(`結果修正が ${res.status}: ${JSON.stringify(await res.json())}`);
    };

    test("ポーカー: 管理者が全員の結果を入れたら欠席は外れる。absentUserIds を付ければ値なし・欠席のまま確定できる", async () => {
      const db = await start(poker);
      await ok(poker, "p1", "P", { points: 100 });
      await ok(poker, "p2", "P", { points: 50 });
      await absentOk(poker, "p1", "P", "p3");
      await fixOk(poker, { matchId: "P", results: [{ lineUserId: "p1", points: 100 }, { lineUserId: "p2", points: 50 }, { lineUserId: "p3", points: 300 }] });
      expect(player(db, poker, "P", "p3")).toMatchObject({ points: 300, rank: 1 });
      expect(player(db, poker, "P", "p3")).not.toHaveProperty("absent");
      expect(playerIds(db, poker, "F").sort()).toEqual(["p3", "s"]);

      // 欠席のまま確定（誰も申告していない卓でも）。欠席にした人は管理者として残る
      await fixOk(poker, { matchId: "Q", results: [{ lineUserId: "q1", points: 10 }, { lineUserId: "q2", points: 20 }], absentUserIds: ["q3"] });
      expect(match(db, poker, "Q").players.map((p) => [p.lineUserId, p.points, p.rank])).toEqual([["q2", 20, 1], ["q1", 10, 2], ["q3", null, 3]]);
      expect(player(db, poker, "Q", "q3")).toMatchObject({ absent: true, absentBy: "admin" });
      // 欠席でない人の値が足りない・卓にいない人を欠席に指定
      expect((await fix(poker, { matchId: "R", results: [{ lineUserId: "r1", points: 10 }], absentUserIds: ["r3"] })).status).toBe(400);
      expect((await fix(poker, { matchId: "R", results: [{ lineUserId: "r1", points: 10 }, { lineUserId: "r2", points: 5 }], absentUserIds: ["zzz"] })).status).toBe(400);
      expect(match(db, poker, "R").status).toBe("reporting");
    });

    test("麻雀: 管理者が全員の結果を入れたら欠席は外れる。absentUserIds を付ければ合計を見ずに欠席のまま確定できる", async () => {
      const db = await start(mahjong);
      for (const [i, id] of ["a1", "a2", "a3"].entries()) await ok(mahjong, id, "A", { points: [50000, 30000, 12000][i] });
      await absentOk(mahjong, "a1", "A", "a4");
      await fixOk(mahjong, { matchId: "A", results: ["a1", "a2", "a3", "a4"].map((id, i) => ({ lineUserId: id, points: MAHJONG_STD[i], rank: i + 1 })) });
      expect(player(db, mahjong, "A", "a4")).toMatchObject({ points: 10000, rank: 4 });
      expect(player(db, mahjong, "A", "a4")).not.toHaveProperty("absent");

      // 欠席のまま確定: 出席の3人だけ入れる（合計は10万点でなくてよい）。欠席者は持ち点なしの最下位
      const three = (ranks: number[]) => ["b1", "b2", "b3"].map((id, i) => ({ lineUserId: id, points: [50000, 30000, 12000][i], rank: ranks[i] }));
      // 持ち点と食い違う着順・着順の抜けは通さない
      expect((await fix(mahjong, { matchId: "B", results: three([2, 1, 3]), absentUserIds: ["b4"] })).status).toBe(400);
      expect((await fix(mahjong, { matchId: "B", results: three([1, 2, 4]), absentUserIds: ["b4"] })).status).toBe(400);
      await fixOk(mahjong, { matchId: "B", results: three([1, 2, 3]), absentUserIds: ["b4"] });
      expect(match(db, mahjong, "B").players.map((p) => [p.lineUserId, p.points, p.rank])).toEqual(
        [["b1", 50000, 1], ["b2", 30000, 2], ["b3", 12000, 3], ["b4", null, 4]]);
      expect(player(db, mahjong, "B", "b4")).toMatchObject({ absent: true, absentBy: "admin" });
      expect(playerIds(db, mahjong, "F").sort()).toEqual(["a1", "a2", "b1", "b2"]);
    });

    test("ビリヤード: 管理者が勝者を選んだら欠席は外れる。absentUserIds を付ければ欠席でない方の勝ちで、両者欠席でも確定できる", async () => {
      const db = await start(billiards);
      await absentOk(billiards, "a2", "A", "a1");
      await fixOk(billiards, { matchId: "A", winnerId: "a1" });
      expect(match(db, billiards, "A").players.map((p) => [p.lineUserId, p.rank, (p as AbsentPlayer).absent])).toEqual([["a1", 1, undefined], ["a2", 2, undefined]]);
      expect(playerIds(db, billiards, "S1")).toEqual(["a1"]);

      // 欠席でない方が勝者（勝者は選ばなくてよい）。欠席の人を勝者には選べない
      expect((await fix(billiards, { matchId: "B", winnerId: "b1", absentUserIds: ["b1"] })).status).toBe(400);
      await fixOk(billiards, { matchId: "B", absentUserIds: ["b1"] });
      expect(match(db, billiards, "B").players.map((p) => [p.lineUserId, p.rank])).toEqual([["b1", 2], ["b2", 1]]);
      expect(player(db, billiards, "B", "b1")).toMatchObject({ absent: true, absentBy: "admin" });
      expect(playerIds(db, billiards, "S1")).toEqual(["a1", "b2"]);

      // 両者欠席: 席順で順位を付けて確定し、欠席のまま次の試合へ進む
      await fixOk(billiards, { matchId: "C", absentUserIds: ["c1", "c2"] });
      expect(match(db, billiards, "C")).toMatchObject({ status: "completed" });
      expect(match(db, billiards, "C").players.map((p) => [p.lineUserId, p.rank, (p as AbsentPlayer).absent])).toEqual([["c1", 1, true], ["c2", 2, true]]);
      expect(player(db, billiards, "S2", "c1")).toMatchObject({ absent: true, absentBy: "carried" });
    });
  });

  test("公開DTOは、追加勝負の今の回を出していない人に印（真偽値）だけ付ける。持ち点の無い欠席者は欠席の取り消しだけでは戻れない", async () => {
    const db = await start(poker);
    for (const id of ["p1", "p2"]) await ok(poker, id, "P", { points: 100 });
    await absentOk(poker, "p1", "P", "p3");
    await ok(poker, "p1", "P", { points: 5, tiebreakRound: 1 });
    const dto = toPublicCs(ev(db, poker) as unknown as MahjongCsEvent, "p1", POKER_CS_RULES);
    const players = dto.rounds[0].matches[0].players as { displayName: string; tiebreakPending?: boolean }[];
    expect(players.map((p) => [p.displayName, p.tiebreakPending === true])).toEqual([["p1", false], ["p2", true], ["p3", false]]);
    // 取り消しだけで卓を申告待ちに戻せると、ほかの人が持ち点を書き直せる
    const res = await absent(poker, "p3", "P", "p3", false);
    expect(res.status).toBe(409);
    expect(match(db, poker, "P").status).toBe("tiebreak");
  });

  test("公開DTOは欠席かどうかだけ返す（誰が押したか・lineUserId は返さない）", async () => {
    const db = await start(poker);
    await ok(poker, "p1", "P", { points: 100 });
    await absentOk(poker, "p1", "P", "p3");
    const dto = toPublicCs(ev(db, poker) as unknown as MahjongCsEvent, "p2", POKER_CS_RULES);
    const players = dto.rounds[0].matches[0].players as { displayName: string; absent?: boolean }[];
    expect(players.map((p) => [p.displayName, p.absent === true])).toEqual([["p1", false], ["p2", false], ["p3", true]]);
    expect("absent" in players[0]).toBe(false);
    expect(JSON.stringify(dto)).not.toMatch(/absentBy|lineUserId/);
  });
});

test("LINE・Square などの外部送信（fetch）は一度も呼ばれない", () => {
  expect(fetchSpy).not.toHaveBeenCalled();
});
