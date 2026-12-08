/**
 * 管理画面「履歴」タブの API（ダーツ・ビリヤード・ポーカー）。
 * 終了した開催日の1試合を直すと、その日の dayState と全員ぶんの scores を計算し直す。
 * 当日進行の lib（finish*Day / confirmPokerGame）はモックせず、同じ結果になることを突き合わせる。
 */
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/adminAuth", () => ({ checkAdminAuth: jest.fn() }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/line", () => ({ sendGameForfeitNotice: jest.fn().mockResolvedValue(undefined) }));

import { getDb } from "@/lib/firebaseAdmin";
import { checkAdminAuth } from "@/lib/adminAuth";
import { writeAuditLog } from "@/lib/auditLog";
import { GET, PATCH } from "@/app/api/admin/games/history/route";
import { finishDartsDay } from "@/lib/dartsDay";
import { finishBilliardsDay } from "@/lib/billiardsDay";
import { confirmPokerGame } from "@/lib/pokerDay";
import type { NextRequest } from "next/server";

type Data = Record<string, unknown>;

function makeDb() {
  const store = new Map<string, Map<string, Data>>();
  const col = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name)!;
  };
  const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const docRef = (c: string, id: string) => ({
    __c: c,
    id,
    get: async () => ({ exists: col(c).has(id), id, data: () => clone(col(c).get(id)) }),
  });
  const query = (c: string, conditions: [string, unknown][]) => ({
    where: (field: string, _op: string, value: unknown) => query(c, [...conditions, [field, value]]),
    get: async () => {
      const docs = [...col(c).entries()]
        .filter(([, v]) => conditions.every(([f, expected]) => v[f] === expected))
        .map(([id, v]) => ({ id, data: () => clone(v) }));
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  type Ref = ReturnType<typeof docRef>;
  let wrote = false;
  return {
    collection: (c: string) => ({
      doc: (id: string) => docRef(c, id),
      where: (field: string, _op: string, value: unknown) => query(c, [[field, value]]),
    }),
    runTransaction: async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      wrote = false;
      const write = (ref: Ref, data: Data, merge: boolean) => {
        wrote = true;
        col(ref.__c).set(ref.id, clone({ ...(merge ? col(ref.__c).get(ref.id) ?? {} : {}), ...data }));
      };
      return fn({
        // Firestore のトランザクションは「読み取りを全部先に」。書いた後の読み取りは本物では例外になる。
        get: (target: { get: () => Promise<unknown> }) => {
          if (wrote) throw new Error("トランザクション内で書き込みの後に読み取りました");
          return target.get();
        },
        set: (ref: Ref, data: Data, o?: { merge?: boolean }) => write(ref, data, !!o?.merge),
        update: (ref: Ref, data: Data) => write(ref, data, true),
      });
    },
    __get: (c: string, id: string) => store.get(c)?.get(id),
    __set: (c: string, id: string, data: Data) => col(c).set(id, clone(data)),
    __all: (c: string) => Object.fromEntries(store.get(c) ?? []),
  };
}

let db: ReturnType<typeof makeDb>;
const use = (next: ReturnType<typeof makeDb>) => {
  db = next;
  (getDb as jest.Mock).mockReturnValue(next);
};

const SEASON = "s1";
const DATE = "2026-12-01";
const DAY_ID = `${SEASON}_${DATE}`;
const T = "2026-12-01T10:00:00.000Z";
const members = (ids: string[]) => ids.map((id) => ({ lineUserId: id, displayName: `選手${id}`, paid: true as boolean }));
const rep = (values: Record<string, number | null>) =>
  Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value, reportedAt: T }]));

const dartsDay = (countUp: Record<string, number | null> = { a: 400, b: 300, c: 200, d: 100 }) => ({
  seasonId: SEASON, eventDate: DATE, participants: members(["a", "b", "c", "d"]), entryClosedAt: T,
  cricketTeams: [{ teamId: "t1", memberIds: ["a", "b"] }, { teamId: "t2", memberIds: ["c", "d"] }],
  events: [
    { kind: "zeroOne", status: "confirmed", reports: rep({ a: 0, b: 50, c: 100, d: 150 }) },
    { kind: "countUp", status: "confirmed", reports: rep(countUp) },
    { kind: "cricket", status: "confirmed", reports: rep({ t1: 200, t2: 100 }) },
  ],
  updatedAt: T,
});
const billiardsDay = (m1 = { winnerId: "a", loserId: "b", loserBalls: 3 }) => ({
  seasonId: SEASON, eventDate: DATE, participants: members(["a", "b", "c"]), entryClosedAt: T,
  matches: [
    { matchId: "m1", ...m1, createdAt: T },
    { matchId: "m2", winnerId: "c", loserId: "a", loserBalls: 5, createdAt: T },
  ],
  updatedAt: T,
});
const pokerDay = (cChips = 5000) => ({
  seasonId: SEASON, eventDate: DATE, participants: members(["a", "b", "c"]), entryClosedAt: T,
  games: [{ gameIndex: 1, dealerId: "a", status: "reporting", startedAt: T, endedAt: T, reports: {
    a: { chips: 15000, reportedAt: T }, b: { chips: 10000, reportedAt: T }, c: { chips: cChips, reportedAt: T } } }],
  updatedAt: T,
});

/** 本物の「本日終了」で終了済みの日を作る（scores の形を実装から借りる）。 */
async function seed(game: "darts" | "billiards" | "poker", day: Data) {
  use(makeDb());
  db.__set(`${game}DayState`, DAY_ID, day);
  const r =
    game === "darts" ? await finishDartsDay(SEASON, DATE, "gm1")
    : game === "billiards" ? await finishBilliardsDay(SEASON, DATE, "gm1")
    : await confirmPokerGame(SEASON, DATE, "a", { finishDay: true });
  expect(r.ok).toBe(true);
  return db;
}

const getReq = (params: Record<string, string>) =>
  ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as unknown as NextRequest;
const patch = (gameCategory: string, edit: unknown, over: Data = {}) =>
  PATCH({ json: async () => ({ gameCategory, seasonId: SEASON, eventDate: DATE, edit, ...over }) } as unknown as NextRequest);
const score = (game: string, id: string) => db.__get("scores", `${game}-${SEASON}-${DATE}-${id}`) as {
  totalScore: number; createdAt: string; updatedAt?: string; recordedBy: string;
  details: { dayRank: number; events: { points: number }[]; matches: unknown[] };
};
/** 書いた人・時刻以外の中身。 */
const core = (scores: Record<string, Data>) =>
  Object.fromEntries(Object.entries(scores).map(([id, s]) => {
    const { recordedBy: _r, createdAt: _c, updatedAt: _u, ...rest } = s;
    return [id, rest];
  }));

beforeEach(() => {
  jest.clearAllMocks();
  (checkAdminAuth as jest.Mock).mockResolvedValue("admin@example.com");
});

describe("認可・入力", () => {
  test("管理者以外は GET も PATCH も 401", async () => {
    await seed("darts", dartsDay());
    (checkAdminAuth as jest.Mock).mockResolvedValue(null);
    expect((await GET(getReq({ gameCategory: "darts", seasonId: SEASON }))).status).toBe(401);
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } })).status).toBe(401);
    expect(score("darts", "d").recordedBy).toBe("gm:gm1");
  });

  test.each(["mahjong", "", "__proto__"])("3種目以外の gameCategory %p は 400", async (g) => {
    await seed("darts", dartsDay());
    expect((await patch(g, { kind: "countUp", values: { d: 500 } })).status).toBe(400);
    expect((await GET(getReq({ gameCategory: g, seasonId: SEASON }))).status).toBe(400);
  });

  test("seasonId・eventDate が不正なら 400", async () => {
    await seed("darts", dartsDay());
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } }, { seasonId: "a/b" })).status).toBe(400);
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } }, { eventDate: "2026-02-31" })).status).toBe(400);
  });

  test("その日の記録が無ければ 404", async () => {
    use(makeDb());
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } })).status).toBe(404);
  });

  test("終了前の日は 409 で何も書かない", async () => {
    use(makeDb());
    db.__set("dartsDayState", DAY_ID, dartsDay());
    const res = await patch("darts", { kind: "countUp", values: { d: 500 } });
    expect(res.status).toBe(409);
    expect(db.__all("scores")).toEqual({});
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  test("不正な修正は 400 で何も変えない", async () => {
    await seed("darts", dartsDay());
    const before = JSON.stringify([db.__all("scores"), db.__all("dartsDayState")]);
    expect((await patch("darts", { kind: "countUp", values: { z: 500 } })).status).toBe(400);
    expect((await patch("darts", { kind: "countUp", values: { d: -1 } })).status).toBe(400);
    expect(JSON.stringify([db.__all("scores"), db.__all("dartsDayState")])).toBe(before);
  });

  test("値が変わらない修正は 200 で、書き込みも監査ログも無い", async () => {
    await seed("darts", dartsDay());
    const before = JSON.stringify([db.__all("scores"), db.__all("dartsDayState")]);
    const res = await patch("darts", { kind: "countUp", values: { d: 100 } });
    expect(res.status).toBe(200);
    expect(JSON.stringify([db.__all("scores"), db.__all("dartsDayState")])).toBe(before);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

describe("ダーツ", () => {
  test("1人の値を直すと、他の人の pt と当日順位も動く", async () => {
    await seed("darts", dartsDay());
    const aBefore = score("darts", "a");
    expect(aBefore.details.events[1].points).toBe(8);
    const res = await patch("darts", { kind: "countUp", values: { d: 500 } });
    expect(res.status).toBe(200);
    expect((db.__get("dartsDayState", DAY_ID) as ReturnType<typeof dartsDay>).events[1].reports.d).toEqual({ value: 500, reportedAt: T });
    expect(score("darts", "d").details.events[1].points).toBe(8);
    expect(score("darts", "a").details.events[1].points).toBe(5.5);
    expect(score("darts", "a").totalScore).toBe(aBefore.totalScore - 2.5);
  });

  test("scores は決定的IDのまま増えず、createdAt を保ち、recordedBy は admin:<メール>", async () => {
    await seed("darts", dartsDay());
    const ids = Object.keys(db.__all("scores")).sort();
    const created = score("darts", "a").createdAt;
    await patch("darts", { kind: "countUp", values: { d: 500 } });
    expect(Object.keys(db.__all("scores")).sort()).toEqual(ids);
    expect(ids).toEqual(["a", "b", "c", "d"].map((u) => `darts-${SEASON}-${DATE}-${u}`));
    expect(score("darts", "a").createdAt).toBe(created);
    expect(score("darts", "a").recordedBy).toBe("admin:admin@example.com");
    expect(score("darts", "a").updatedAt).toEqual(expect.any(String));
    expect((db.__get("dartsDayState", DAY_ID) as Data).finishedAt).toEqual(expect.any(String));
  });

  test("直した後の scores は、同じ dayState に「本日終了」をかけた結果と同じ", async () => {
    await seed("darts", dartsDay());
    await patch("darts", { kind: "countUp", values: { d: 500, a: null } });
    const edited = db.__all("scores");
    const fresh = (await seed("darts", dartsDay({ a: null, b: 300, c: 200, d: 500 }))).__all("scores");
    expect(core(edited)).toEqual(core(fresh));
    expect(Object.keys(edited[`darts-${SEASON}-${DATE}-a`]).sort())
      .toEqual([...Object.keys(fresh[`darts-${SEASON}-${DATE}-a`]), "updatedAt"].sort());
  });

  test("監査ログ score.adminEdited に、直す前後の値と人ごとの合計の前後が残る（前は保存済みの値）", async () => {
    await seed("darts", dartsDay());
    db.__set("scores", `darts-${SEASON}-${DATE}-a`, { ...score("darts", "a"), gameId: `darts-${SEASON}-${DATE}`, totalScore: 99 });
    await patch("darts", { kind: "countUp", values: { d: 500 } });
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
    const log = (writeAuditLog as jest.Mock).mock.calls[0][0];
    expect(log).toMatchObject({
      eventType: "score.adminEdited", gameCategory: "darts", actor: "admin@example.com", target: { date: DATE },
      meta: { eventDate: DATE, record: "countUp", before: { d: 100 }, after: { d: 500 } },
    });
    expect(log.meta.totals.a).toEqual({ before: 99, after: score("darts", "a").totalScore });
  });
});

describe("ビリヤード", () => {
  test("勝敗を入れ替えると、相手の点と当日順位も動き、本日終了と同じ結果になる", async () => {
    await seed("billiards", billiardsDay());
    expect(score("billiards", "a").totalScore).toBe(19);
    expect(score("billiards", "a").details.dayRank).toBe(1);
    const res = await patch("billiards", { matchId: "m1", winnerId: "b", loserBalls: 2 });
    expect(res.status).toBe(200);
    expect(score("billiards", "a").totalScore).toBe(7);
    expect(score("billiards", "b").totalScore).toBe(14);
    expect(score("billiards", "a").details.dayRank).toBe(3);
    expect(score("billiards", "a").recordedBy).toBe("admin:admin@example.com");
    const edited = db.__all("scores");
    const fresh = (await seed("billiards", billiardsDay({ winnerId: "b", loserId: "a", loserBalls: 2 }))).__all("scores");
    expect(core(edited)).toEqual(core(fresh));
  });
});

describe("ポーカー", () => {
  test("チップを直すと当日順位が動き、確定して終了したときと同じ結果になる", async () => {
    await seed("poker", pokerDay());
    expect(score("poker", "c").details.dayRank).toBe(3);
    const res = await patch("poker", { gameIndex: 1, values: { c: 20000 } });
    expect(res.status).toBe(200);
    expect(score("poker", "c").totalScore).toBe(20000);
    expect(score("poker", "c").details.dayRank).toBe(1);
    expect(score("poker", "a").details.dayRank).toBe(2);
    const edited = db.__all("scores");
    const fresh = (await seed("poker", pokerDay(20000))).__all("scores");
    expect(core(edited)).toEqual(core(fresh));
  });

  test("上限（初期チップ×人数）を超えるチップは 400", async () => {
    await seed("poker", pokerDay());
    expect((await patch("poker", { gameIndex: 1, values: { c: 30001 } })).status).toBe(400);
  });
});

describe("終了後に名簿の支払い状況が変わった日", () => {
  /** 本日終了の時点では未払いだった人 e を、終了後に支払い済みにする（管理者の入金確認など）。 */
  const payLater = (game: string) => {
    const day = db.__get(`${game}DayState`, DAY_ID) as { participants: { lineUserId: string; paid: boolean }[] };
    day.participants.find((p) => p.lineUserId === "e")!.paid = true;
  };
  const withUnpaid = <D extends { participants: ReturnType<typeof members> }>(day: D): D =>
    ({ ...day, participants: [...day.participants, { lineUserId: "e", displayName: "選手e", paid: false }] });

  test("ダーツ: 直しても scores は増えず、本日終了のときと同じ母数で計算される", async () => {
    await seed("darts", withUnpaid(dartsDay()));
    expect(Object.keys(db.__all("scores"))).toHaveLength(4);
    payLater("darts");
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } })).status).toBe(200);
    const edited = db.__all("scores");
    expect(Object.keys(edited)).toHaveLength(4);
    const fresh = (await seed("darts", withUnpaid(dartsDay({ a: 400, b: 300, c: 200, d: 500 })))).__all("scores");
    expect(core(edited)).toEqual(core(fresh));
  });

  test("ビリヤード: 直しても scores は増えず、当日順位も本日終了のときと同じ母数", async () => {
    await seed("billiards", withUnpaid(billiardsDay()));
    expect(Object.keys(db.__all("scores"))).toHaveLength(3);
    payLater("billiards");
    expect((await patch("billiards", { matchId: "m1", winnerId: "b", loserBalls: 2 })).status).toBe(200);
    const edited = db.__all("scores");
    expect(Object.keys(edited)).toHaveLength(3);
    const fresh = (await seed("billiards", withUnpaid(billiardsDay({ winnerId: "b", loserId: "a", loserBalls: 2 })))).__all("scores");
    expect(core(edited)).toEqual(core(fresh));
  });

  test("表示（GET の詳細）も、終了時に scores のある人だけを母数にする", async () => {
    await seed("darts", withUnpaid(dartsDay()));
    payLater("darts");
    const { day } = await (await GET(getReq({ gameCategory: "darts", seasonId: SEASON, eventDate: DATE }))).json();
    expect(day.records[0].rows.map((r: { key: string }) => r.key)).toEqual(["a", "b", "c", "d"]);
  });

  test("保存済みの scores が1件も無い日は 409（直す元がない）で、何も書かない", async () => {
    use(makeDb());
    db.__set("dartsDayState", DAY_ID, { ...dartsDay(), finishedAt: T });
    const before = JSON.stringify(db.__all("dartsDayState"));
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } })).status).toBe(409);
    expect(db.__all("scores")).toEqual({});
    expect(JSON.stringify(db.__all("dartsDayState"))).toBe(before);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

describe("ポーカー: 終了の印が無い昔の日（2026-11-26 より前は finishedAt を書いていなかった）", () => {
  const OLD = "2026-11-01";
  const game = (gameIndex: number, dealerId: string, status: string, chips: Record<string, number>) => ({
    gameIndex, dealerId, status, startedAt: T, endedAt: T,
    reports: Object.fromEntries(Object.entries(chips).map(([id, c]) => [id, { chips: c, reportedAt: T }])),
  });
  /** 昔の形: ディーラーは reports にいない。finishedAt なし。scores は確定のたびに書かれていた。 */
  function seedLegacy(eventDate: string, games: ReturnType<typeof game>[]) {
    db.__set("pokerDayState", `${SEASON}_${eventDate}`, {
      seasonId: SEASON, eventDate, participants: members(["a", "b", "c"]), entryClosedAt: T, games, updatedAt: T,
    });
    const gameId = `poker-${SEASON}-${eventDate}`;
    for (const id of ["a", "b", "c"]) {
      const total = games.filter((g) => g.status === "confirmed").reduce((s, g) => s + (g.reports[id]?.chips ?? 0), 0);
      if (!games.some((g) => g.status === "confirmed" && g.reports[id])) continue;
      db.__set("scores", `${gameId}-${id}`, { gameId, gameCategory: "poker", lineUserId: id, seasonId: SEASON, totalScore: total, details: { dayRank: 0 }, createdAt: T, recordedBy: "dealer:a" });
    }
  }
  const legacyScore = (eventDate: string, id: string) =>
    db.__get("scores", `poker-${SEASON}-${eventDate}-${id}`) as { totalScore: number; createdAt: string; details: { dayRank: number; gamesPlayed: number } } | undefined;

  test("過ぎた日で確定済みの試合があれば、一覧に出て、ディーラー抜きの記録も直せる", async () => {
    use(makeDb());
    seedLegacy(OLD, [game(1, "a", "confirmed", { b: 12000, c: 8000 })]);
    const list = await (await GET(getReq({ gameCategory: "poker", seasonId: SEASON }))).json();
    expect(list.days).toEqual([{ eventDate: OLD, participantCount: 3 }]);
    expect((await GET(getReq({ gameCategory: "poker", seasonId: SEASON, eventDate: OLD }))).status).toBe(200);

    // 上限は 初期チップ10000 × チップを入れた2人 = 20000。
    expect((await patch("poker", { gameIndex: 1, values: { c: 20001 } }, { eventDate: OLD })).status).toBe(400);
    expect((await patch("poker", { gameIndex: 1, values: { a: 100 } }, { eventDate: OLD })).status).toBe(400);
    expect((await patch("poker", { gameIndex: 1, values: { c: 15000 } }, { eventDate: OLD })).status).toBe(200);
    expect(legacyScore(OLD, "c")).toMatchObject({ totalScore: 15000, createdAt: T, details: { dayRank: 1 } });
    expect(legacyScore(OLD, "b")).toMatchObject({ totalScore: 12000, details: { dayRank: 2 } });
    expect(legacyScore(OLD, "a")).toBeUndefined();
    expect((db.__get("pokerDayState", `${SEASON}_${OLD}`) as Data).finishedAt).toBeUndefined();
  });

  // ディーラーがずっと同じ人だと、その人には scores が無い。名前は絞る前の名簿から引く。
  test("全試合のディーラーが同じ人でも、詳細に「ディーラー: 名前」が出る", async () => {
    use(makeDb());
    seedLegacy(OLD, [game(1, "a", "confirmed", { b: 12000, c: 8000 })]);
    const { day } = await (await GET(getReq({ gameCategory: "poker", seasonId: SEASON, eventDate: OLD }))).json();
    expect(day.records[0].note).toBe("ディーラー: 選手a");
    expect(day.records[0].rows.map((r: { name: string }) => r.name)).toEqual(["選手b", "選手c"]);
  });

  test("複数試合ある日は、直した試合と直していない試合を合わせて計算し直す", async () => {
    use(makeDb());
    seedLegacy(OLD, [game(1, "a", "confirmed", { b: 12000, c: 8000 }), game(2, "b", "confirmed", { a: 5000, c: 15000 })]);
    expect((await patch("poker", { gameIndex: 1, values: { b: 20000 } }, { eventDate: OLD })).status).toBe(200);
    expect(legacyScore(OLD, "b")).toMatchObject({ totalScore: 20000, details: { dayRank: 2, gamesPlayed: 1 } });
    expect(legacyScore(OLD, "c")).toMatchObject({ totalScore: 23000, details: { dayRank: 1, gamesPlayed: 2 } });
    expect(legacyScore(OLD, "a")).toMatchObject({ totalScore: 5000, details: { dayRank: 3, gamesPlayed: 1 } });
  });

  test("今日以降の日・確定済みの試合が無い日は、終了の印が無ければ出さず 409", async () => {
    use(makeDb());
    seedLegacy("2099-01-01", [game(1, "a", "confirmed", { b: 12000, c: 8000 })]);
    seedLegacy("2026-10-01", [game(1, "a", "reporting", { b: 12000, c: 8000 })]);
    expect((await (await GET(getReq({ gameCategory: "poker", seasonId: SEASON }))).json()).days).toEqual([]);
    expect((await patch("poker", { gameIndex: 1, values: { c: 15000 } }, { eventDate: "2099-01-01" })).status).toBe(409);
    expect((await GET(getReq({ gameCategory: "poker", seasonId: SEASON, eventDate: "2026-10-01" }))).status).toBe(404);
  });

  test("ダーツ・ビリヤードは、過ぎた日でも終了の印が無ければ 409 のまま", async () => {
    use(makeDb());
    db.__set("dartsDayState", `${SEASON}_${OLD}`, { ...dartsDay(), eventDate: OLD });
    expect((await patch("darts", { kind: "countUp", values: { d: 500 } }, { eventDate: OLD })).status).toBe(409);
  });
});

describe("GET", () => {
  test("一覧は終了した日だけを新しい順に返す", async () => {
    await seed("darts", dartsDay());
    db.__set("dartsDayState", `${SEASON}_2026-12-15`, { ...dartsDay(), eventDate: "2026-12-15", finishedAt: T });
    db.__set("dartsDayState", `${SEASON}_2026-12-08`, { ...dartsDay(), eventDate: "2026-12-08" });
    db.__set("dartsDayState", "s2_2026-12-01", { ...dartsDay(), seasonId: "s2", finishedAt: T });
    const res = await GET(getReq({ gameCategory: "darts", seasonId: SEASON }));
    expect(res.status).toBe(200);
    expect((await res.json()).days).toEqual([
      { eventDate: "2026-12-15", participantCount: 4 },
      { eventDate: DATE, participantCount: 4 },
    ]);
  });

  test("ダーツの詳細: 種目ごとの値・順位・pt（クリケットはチーム）と、その日の合計", async () => {
    await seed("darts", dartsDay());
    const { day } = await (await GET(getReq({ gameCategory: "darts", seasonId: SEASON, eventDate: DATE }))).json();
    expect(day.records.map((r: { id: string }) => r.id)).toEqual(["zeroOne", "countUp", "cricket"]);
    expect(day.records[0].rows[0]).toEqual({ key: "a", name: "選手a", value: 0, rank: 1, points: 8 });
    expect(day.records[2].rows).toEqual([
      // クリケットの pt はチームの順位帯の平均（4人なら 1・2位の 8 と 5.5 → 6.75、3・4位の 3.5 と 1 → 2.25）。
      { key: "t1", name: "選手a・選手b", value: 200, rank: 1, points: 6.75 },
      { key: "t2", name: "選手c・選手d", value: 100, rank: 2, points: 2.25 },
    ]);
    expect(day.totals[0]).toEqual({ lineUserId: "a", displayName: "選手a", totalScore: score("darts", "a").totalScore, dayRank: 1 });
  });

  test("ビリヤードの詳細: 試合ごとに勝者（14pt）・敗者（玉数）", async () => {
    await seed("billiards", billiardsDay());
    const { day } = await (await GET(getReq({ gameCategory: "billiards", seasonId: SEASON, eventDate: DATE }))).json();
    expect(day.records[0]).toEqual({ id: "m1", label: "第1試合", rows: [
      { key: "a", name: "選手a", value: null, rank: 1, points: 14 },
      { key: "b", name: "選手b", value: 3, rank: 2, points: 3 },
    ] });
  });

  test("ポーカーの詳細: 試合ごとにディーラーと各人のチップ・順位", async () => {
    await seed("poker", pokerDay());
    const { day } = await (await GET(getReq({ gameCategory: "poker", seasonId: SEASON, eventDate: DATE }))).json();
    expect(day.records[0]).toMatchObject({ id: 1, label: "第1試合", note: "ディーラー: 選手a" });
    expect(day.records[0].rows[2]).toEqual({ key: "c", name: "選手c", value: 5000, rank: 3, points: null });
    expect(day.totals.map((t: { lineUserId: string }) => t.lineUserId)).toEqual(["a", "b", "c"]);
  });

  test("終了していない日・無い日の詳細は 404", async () => {
    use(makeDb());
    db.__set("dartsDayState", DAY_ID, dartsDay());
    expect((await GET(getReq({ gameCategory: "darts", seasonId: SEASON, eventDate: DATE }))).status).toBe(404);
    expect((await GET(getReq({ gameCategory: "darts", seasonId: SEASON, eventDate: "2026-12-02" }))).status).toBe(404);
  });
});
