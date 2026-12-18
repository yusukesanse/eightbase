/**
 * PATCH /api/darts/cs/match の「1試合＝3ゲーム」（カウントアップ・01・クリケット）。
 * 各自が3ゲームの自分の順位を送る。全員そろうまで points は空、そろうと順位ポイント（リーグと同じ配点）の合計で確定。同点は卓の誰かが上になる人を選ぶ。
 * 1つの数で申告が始まっている卓（旧形式）は今までどおり（dartsCsMatchRoute.test.ts がその回帰）。
 */
jest.mock("@/lib/auth", () => ({ requireGameUser: jest.fn() }));
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(false) }));

import { PATCH } from "@/app/api/darts/cs/match/route";
import { PATCH as POKER_PATCH } from "@/app/api/poker/cs/match/route";
import { requireGameUser } from "@/lib/auth";
import { getDb } from "@/lib/firebaseAdmin";
import { toPublicCs } from "@/lib/gameCs/publicCs";
import { DARTS_CS_RULES } from "@/lib/gameCsRules";
import { downstreamReported } from "@/lib/mahjongCsBracket";
import { makeCsDb } from "../../helpers/csDb";
import type { NextRequest } from "next/server";
import type { MahjongCsEvent } from "@/types";

const send = (uid: string, b: Record<string, unknown>, patch = PATCH) => {
  (requireGameUser as jest.Mock).mockResolvedValue(uid);
  return patch({ json: async () => ({ csEventId: "cs1", matchId: "P", ...b }) } as unknown as NextRequest);
};
const g = (countUp: number, zeroOne: number, cricket: number) => ({ countUp, zeroOne, cricket });
const pl = (id: string) => ({ lineUserId: id, displayName: id, points: null, rank: null });
type Stored = { lineUserId: string; points: number | null; rank: number | null; absent?: boolean; tiebreakPoints?: number[]; dartsGames?: unknown };

function setup(ids: string[], advance: number, collection = "dartsCsEvents") {
  const db = makeCsDb(); (getDb as jest.Mock).mockReturnValue(db);
  db._set(collection, "cs1", {
    seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 8, priorityUserIds: [], entries: [],
    entrants: [...ids, "x", "y"].map((id, i) => ({ lineUserId: id, displayName: id, rank: i + 1, seed: false })),
    rounds: [
      { type: "prelim", label: "準決勝", advanceCount: advance, matches: [{ matchId: "P", label: "準決勝卓", status: "reporting", advanceCount: advance,
        players: ids.map(pl), seats: ids.map((id) => ({ kind: "player", lineUserId: id })) }] },
      { type: "final", label: "決勝", advanceCount: 3, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", advanceCount: 3,
        players: ["x", "y"].map(pl), seats: [...Array.from({ length: advance }, (_, i) => ({ kind: "ticket", fromMatchId: "P", place: i + 1 })),
          ...["x", "y"].map((id) => ({ kind: "player", lineUserId: id }))] }] },
    ],
    createdAt: "", updatedAt: "",
  });
  const match = (i = 0) => (db._get(collection, "cs1").rounds as { matches: { status: string; players: Stored[] }[] }[])[i].matches[0];
  const by = (id: string) => match().players.find((p) => p.lineUserId === id)!;
  const index = (id: string) => match().players.findIndex((p) => p.lineUserId === id);
  return { db, match, by, index };
}

test("全員そろうまで points は入らない。そろうと順位ポイントの合計で確定し、上位が次へ進む", async () => {
  const t = setup(["a", "b", "c"], 1);
  expect((await send("a", { games: g(1, 1, 1) })).status).toBe(200);
  await send("b", { games: g(2, 2, 2) });
  expect(t.match().status).toBe("reporting");
  expect(t.match().players.map((p) => p.points)).toEqual([null, null, null]);
  expect(t.by("a").dartsGames).toEqual(g(1, 1, 1));
  const res = await send("c", { games: g(3, 3, 3) });
  expect((await res.json()).status).toBe("completed");
  // 3人の表は 8・4.5・1（合計は小数になる）
  expect(["a", "b", "c"].map((id) => [t.by(id).points, t.by(id).rank])).toEqual([[24, 1], [13.5, 2], [3, 3]]);
  expect(t.match(1).players.map((p) => p.lineUserId).sort()).toEqual(["a", "x", "y"]);
});

test("そろう前なら書き直せる（最後の値で計算する）", async () => {
  const t = setup(["a", "b"], 1);
  await send("a", { games: g(2, 2, 2) });
  await send("a", { games: g(1, 1, 1) });
  await send("b", { games: g(2, 2, 2) });
  expect(t.match().status).toBe("completed");
  expect(t.by("a").rank).toBe(1);
});

test("順位は3つとも1〜卓の席の数の整数（不正は400で保存しない。古い画面からの点数も400）", async () => {
  const t = setup(["a", "b"], 1);
  // g(1, 1, 3): 2人の卓に3位は無い
  for (const games of [g(0, 1, 1), g(1.5, 1, 1), g(1, 1, 9), g(1, 1, 3), g(612, 0, 240), { countUp: 1, zeroOne: 2 }, "x", null]) {
    expect((await send("a", { games })).status).toBe(400);
  }
  expect(t.by("a").dartsGames).toBeUndefined();
});

test("同卓でない人は申告も、選ぶこともできない", async () => {
  setup(["a", "b"], 1);
  expect((await send("x", { games: g(1, 1, 1) })).status).toBe(403);
  expect((await send("x", { action: "pick", targetIndex: 0 })).status).toBe(403);
});

describe("同点は卓の誰かが上になる人を選ぶ", () => {
  // a・b が合計 18.75pt で同点（c は 3pt）。通過は1人
  const tie = async () => {
    const t = setup(["a", "b", "c"], 1);
    await send("a", { games: g(1, 2, 1) }); // 8 + 4.5 + 6.25（CR は a・b が同じ1位＝(8+4.5)/2）
    await send("b", { games: g(2, 1, 1) });
    await send("c", { games: g(3, 3, 3) });
    return t;
  };

  test("境目の同点は tiebreak になり、追加スローの値は受け付けない", async () => {
    const t = await tie();
    expect(t.match().status).toBe("tiebreak");
    expect([t.by("a").points, t.by("b").points, t.by("c").points]).toEqual([18.75, 18.75, 3]);
    expect((await send("a", { points: 50, tiebreakRound: 1 })).status).toBe(409);
    expect(t.by("a").tiebreakPoints).toBeUndefined();
  });

  test("同点でない同卓者（c）が選んでも確定する。選ばれた人が勝ち上がる", async () => {
    const t = await tie();
    const res = await send("c", { action: "pick", targetIndex: t.index("b"), targetName: "b", tiebreakRound: 1, expectedStatus: "tiebreak" });
    expect((await res.json()).status).toBe("completed");
    expect([t.by("b").rank, t.by("a").rank, t.by("c").rank]).toEqual([1, 2, 3]);
    expect(t.by("b").tiebreakPoints).toEqual([1]);
    expect(t.by("a").tiebreakPoints).toEqual([0]);
    expect(t.match(1).players.map((p) => p.lineUserId).sort()).toEqual(["b", "x", "y"]);
  });

  test("同点でない人は選べない・欠席の人は選べない・古い画面（名前や回が違う）は409", async () => {
    const t = await tie();
    expect((await send("a", { action: "pick", targetIndex: t.index("c") })).status).toBe(409);
    expect((await send("a", { action: "pick", targetIndex: 9 })).status).toBe(409);
    expect((await send("a", { action: "pick", targetIndex: t.index("b"), targetName: "a" })).status).toBe(409);
    expect((await send("a", { action: "pick", targetIndex: t.index("b"), tiebreakRound: 2 })).status).toBe(409);
    expect(t.match().status).toBe("tiebreak");
    const u = setup(["a", "b", "c", "d"], 1);
    for (const id of ["a", "b", "c"]) await send(id, { games: g(1, 1, 1) });
    await send("a", { action: "absent", targetUserId: "d", absent: true });
    expect(u.match().status).toBe("tiebreak");
    expect((await send("d", { action: "pick", targetIndex: u.index("a") })).status).toBe(409);
  });

  test("同点のあとに値を直すと、合計を計算し直す", async () => {
    const t = await tie();
    const res = await send("a", { games: g(1, 1, 1), expectedStatus: "tiebreak" });
    expect((await res.json()).status).toBe("completed");
    expect([t.by("a").points, t.by("b").points]).toEqual([20.5, 17]);
  });

  test("3人の同点（決勝）: 1人選ぶと残りの2人でもう一度選ぶ", async () => {
    const t = setup(["a", "b", "c"], 1);
    const db = t.db._get("dartsCsEvents", "cs1");
    t.db._set("dartsCsEvents", "cs1", { ...db, rounds: [{ ...(db.rounds as object[])[0], type: "final", label: "決勝" }] });
    for (const id of ["a", "b", "c"]) await send(id, { games: g(1, 1, 1) });
    expect(t.match().status).toBe("tiebreak");
    await send("a", { action: "pick", targetIndex: t.index("c"), tiebreakRound: 1 });
    expect(t.match().status).toBe("tiebreak");
    expect(t.by("c").rank).toBe(1);
    // 古い画面からの2回目（回が1のまま）は受け付けない
    expect((await send("b", { action: "pick", targetIndex: t.index("a"), tiebreakRound: 1 })).status).toBe(409);
    await send("b", { action: "pick", targetIndex: t.index("a"), tiebreakRound: 2 });
    expect(t.db._get("dartsCsEvents", "cs1")).toMatchObject({ status: "finished", championId: "c", podium: { gold: "c", silver: "a", bronze: "b" } });
  });
});

describe("欠席", () => {
  test("3ゲームを入れた人が、まだの人を欠席にできる。最後の未申告者を欠席にすると確定する", async () => {
    const t = setup(["a", "b", "c"], 1);
    await send("a", { games: g(1, 1, 1) });
    // まだ入れていない人は押せない
    expect((await send("b", { action: "absent", targetUserId: "c", absent: true })).status).toBe(409);
    await send("b", { games: g(2, 2, 2) });
    // 入れ終えた人は欠席にできない
    expect((await send("a", { action: "absent", targetUserId: "b", absent: true })).status).toBe(409);
    const res = await send("a", { action: "absent", targetUserId: "c", absent: true });
    expect((await res.json()).status).toBe("completed");
    expect([t.by("a").points, t.by("b").points, t.by("c").points]).toEqual([24, 3, null]); // 欠席を除いた2人の表（8・1）
    expect(t.by("c").rank).toBe(3);
  });

  test("欠席を取り消すと申告待ちに戻り、本人が3ゲームを入れると欠席が外れて計算し直す", async () => {
    const t = setup(["a", "b", "c", "d"], 1);
    await send("a", { games: g(2, 2, 2) });
    await send("a", { action: "absent", targetUserId: "c", absent: true });
    await send("a", { action: "absent", targetUserId: "d", absent: true });
    expect((await send("b", { action: "absent", targetUserId: "d", absent: false })).status).toBe(200);
    expect(t.match().status).toBe("reporting");
    await send("c", { games: g(1, 1, 1) });
    expect(t.by("c").absent).toBeUndefined();
    await send("b", { games: g(3, 3, 3) });
    expect(t.match().status).toBe("reporting"); // d がまだ
    await send("d", { games: g(4, 4, 4) });
    expect(t.match().status).toBe("completed");
    expect(t.by("c").rank).toBe(1);
  });
});

test("欠席で確定した3ゲームの卓の「来ていた」が承認されたら、申請の数は使わず申告待ちに戻り、本人が3ゲームを入れて決め直す", async () => {
  const t = setup(["a", "b", "c"], 1);
  await send("a", { games: g(1, 1, 1) });
  await send("b", { games: g(2, 2, 2) });
  await send("a", { action: "absent", targetUserId: "c", absent: true });
  expect(t.match().status).toBe("completed");
  expect((await send("c", { action: "redoRequest", points: 800 })).status).toBe(200);
  // 結果で外れる a の承認が要る
  const at = (t.match() as unknown as { redoRequest: { requestedAt: string } }).redoRequest.requestedAt;
  expect((await send("a", { action: "redoApprove", requestedAt: at })).status).toBe(200);
  expect(t.match().status).toBe("reporting");
  expect(t.match().players.map((p) => p.points)).toEqual([null, null, null]);
  expect(t.by("c").absent).toBeUndefined();
  expect(t.match(1).players.map((p) => p.lineUserId).sort()).toEqual(["x", "y"]);
  // 3人でやり直した順位を各自が入れ直す
  await send("a", { games: g(2, 2, 2) });
  await send("b", { games: g(3, 3, 3) });
  const res = await send("c", { games: g(1, 1, 1) });
  expect((await res.json()).status).toBe("completed");
  expect([t.by("c").rank, t.by("a").rank, t.by("b").rank]).toEqual([1, 2, 3]);
  expect(t.match(1).players.map((p) => p.lineUserId).sort()).toEqual(["c", "x", "y"]);
});

test("次の卓に3ゲームの値が入り始めたら、前の卓は結果ありとして直せない（次の卓の入力を消さない）", async () => {
  const t = setup(["a", "b"], 1);
  const ev = t.db._get("dartsCsEvents", "cs1") as unknown as MahjongCsEvent;
  expect(downstreamReported(ev.rounds, "P")).toBe(false);
  ev.rounds[1].matches[0].players[0].dartsGames = g(1, 1, 1);
  expect(downstreamReported(ev.rounds, "P")).toBe(true);
});

describe("互換", () => {
  test("1つの数で始まっている卓（旧形式）は今までどおり1つの数で申告でき、3ゲームの値は受け付けない", async () => {
    const t = setup(["a", "b", "c"], 1);
    await send("a", { points: 540 });
    expect((await send("b", { games: g(1, 1, 1) })).status).toBe(409);
    await send("b", { points: 500 });
    await send("c", { points: 500 });
    expect(t.match().status).toBe("completed");
    expect(t.by("a").points).toBe(540);
    expect((await send("a", { action: "pick", targetIndex: 0 })).status).toBe(409);
  });

  test("3ゲームで入れ始めた卓に、古い画面から1つの数が来たら409", async () => {
    const t = setup(["a", "b"], 1);
    await send("a", { games: g(1, 1, 1) });
    expect((await send("b", { points: 500 })).status).toBe(409);
    expect(t.by("b").points).toBeNull();
  });

  test("ポーカーは3ゲームの値も「選ぶ」も知らない（今までどおり points を求める）", async () => {
    const t = setup(["a", "b"], 1, "pokerCsEvents");
    expect((await send("a", { games: g(1, 1, 1) }, POKER_PATCH)).status).toBe(400);
    expect((await send("a", { action: "pick", targetIndex: 0 }, POKER_PATCH)).status).toBe(400);
    expect(t.by("a").dartsGames).toBeUndefined();
  });
});

describe("公開DTO", () => {
  const pub = (t: ReturnType<typeof setup>, uid: string) =>
    toPublicCs({ ...(t.db._get("dartsCsEvents", "cs1") as unknown as MahjongCsEvent), csEventId: "cs1" }, uid, DARTS_CS_RULES).rounds[0].matches[0];

  test("新しい卓は threeGames。各人の3ゲームの値を返し、同点は誰の番でもない（tieRound だけ付く）", async () => {
    const t = setup(["a", "b", "c"], 1);
    expect(pub(t, "a")).toMatchObject({ threeGames: true });
    await send("a", { games: g(1, 2, 1) });
    expect(pub(t, "b").players.find((p) => p.displayName === "a")).toMatchObject({ games: g(1, 2, 1), points: null });
    await send("b", { games: g(2, 1, 1) });
    await send("c", { games: g(3, 3, 3) });
    const m = pub(t, "a");
    expect(m).toMatchObject({ status: "tiebreak", tiebreakMine: false, threeGames: true });
    expect(m.players.filter((p) => "tied" in p).map((p) => [p.displayName, (p as { tieRound?: number }).tieRound])).toEqual([["a", 1], ["b", 1]]);
    expect(m.players.some((p) => "tiebreakPending" in p)).toBe(false);
  });

  test("旧形式の卓には threeGames を付けない", async () => {
    const t = setup(["a", "b"], 1);
    await send("a", { points: 500 });
    expect("threeGames" in pub(t, "b")).toBe(false);
  });
});
