jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
import { getDb } from "@/lib/firebaseAdmin";
import { makeCsDb } from "../../helpers/csDb";
import { fetchPriorityUserIds, hasPlayedLeague, leagueStanding, withLiveTiers, NON_LEAGUE_RANK } from "@/lib/gameCsLeague";
import { CS_RULES } from "@/lib/gameCsRules";

function seedScores(db: ReturnType<typeof makeCsDb>) {
  // 10人ぶん。u1 が最上位、u10 が最下位
  for (let i = 1; i <= 10; i++) {
    db._set("scores", `g-s1-${i}`, { seasonId: "s1", gameCategory: "poker", lineUserId: `u${i}`, totalScore: 1000 - i, displayName: `u${i}` });
  }
  db._set("scores", "other", { seasonId: "s0", gameCategory: "poker", lineUserId: "old", totalScore: 5000 });
}

test("ポーカー: そのシーズンの scores があれば参加資格あり。読むのは1件だけ", async () => {
  const db = makeCsDb(); seedScores(db); (getDb as jest.Mock).mockReturnValue(db);
  expect(await hasPlayedLeague("poker", "s1", "u3")).toBe(true);
  expect(await hasPlayedLeague("poker", "s1", "old")).toBe(false);
  expect(await hasPlayedLeague("poker", "s1", "nobody")).toBe(false);
});

test("ポーカー: 段と順位は通算順位から（1〜4=P1・5〜8=P2・9〜=P3）", async () => {
  const db = makeCsDb(); seedScores(db); (getDb as jest.Mock).mockReturnValue(db);
  expect(await leagueStanding("poker", "s1", "u2")).toEqual({ tier: "P1", rank: 2 });
  expect(await leagueStanding("poker", "s1", "u8")).toEqual({ tier: "P2", rank: 8 });
  expect(await leagueStanding("poker", "s1", "u9")).toEqual({ tier: "P3", rank: 9 });
  expect(await leagueStanding("poker", "s1", "nobody")).toEqual({ tier: "P3", rank: NON_LEAGUE_RANK });
});

test("ポーカー: 優先枠は通算1〜8位", async () => {
  const db = makeCsDb(); seedScores(db); (getDb as jest.Mock).mockReturnValue(db);
  expect(await fetchPriorityUserIds("poker", "s1")).toEqual(["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"]);
});

test("麻雀: 優先枠は最新の確定編成の M1・M2（今の挙動のまま）", async () => {
  const db = makeCsDb(); (getDb as jest.Mock).mockReturnValue(db);
  db._set("mahjongLeagueAssignments", "old", { seasonId: "s1", confirmedAt: "2026-01-01", entries: [{ lineUserId: "x", tier: "M1", rank: 1 }] });
  db._set("mahjongLeagueAssignments", "new", { seasonId: "s1", confirmedAt: "2026-02-01", entries: [
    { lineUserId: "a", tier: "M1", rank: 1 }, { lineUserId: "b", tier: "M2", rank: 5 }, { lineUserId: "c", tier: "M3", rank: 9 }] });
  expect(await fetchPriorityUserIds("mahjong", "s1")).toEqual(["a", "b"]);
});

/** 10人ぶんの卓の結果。u1 が最上位（アベレージ順）。申告待ちの卓・別シーズンの卓は数えない */
function seedTables(db: ReturnType<typeof makeCsDb>) {
  for (let i = 1; i <= 10; i++) {
    db._set("mahjongTables", `t${i}`, { seasonId: "s1", status: "completed",
      members: [{ lineUserId: `u${i}`, displayName: `u${i}`, points: 60000 - i * 1000, rank: 1 }] });
  }
  db._set("mahjongTables", "reporting", { seasonId: "s1", status: "reporting",
    members: [{ lineUserId: "pending", displayName: "pending", points: 99999, rank: 1 }] });
  db._set("mahjongTables", "other", { seasonId: "s0", status: "completed",
    members: [{ lineUserId: "old", displayName: "old", points: 99999, rank: 1 }] });
}

test("麻雀: 確定編成が無くても、卓の結果の順位で段が付く（1〜4=M1・5〜8=M2・9〜=M3）", async () => {
  const db = makeCsDb(); seedTables(db); (getDb as jest.Mock).mockReturnValue(db);
  expect(await leagueStanding("mahjong", "s1", "u1")).toEqual({ tier: "M1", rank: 1 });
  expect(await leagueStanding("mahjong", "s1", "u4")).toEqual({ tier: "M1", rank: 4 });
  expect(await leagueStanding("mahjong", "s1", "u5")).toEqual({ tier: "M2", rank: 5 });
  expect(await leagueStanding("mahjong", "s1", "u8")).toEqual({ tier: "M2", rank: 8 });
  expect(await leagueStanding("mahjong", "s1", "u9")).toEqual({ tier: "M3", rank: 9 });
  for (const id of ["nobody", "pending", "old"]) {
    expect(await leagueStanding("mahjong", "s1", id)).toEqual({ tier: "M3", rank: NON_LEAGUE_RANK });
  }
});

test("麻雀: 段は確定編成ではなく今のランキングから（食い違う確定編成は見ない）", async () => {
  const db = makeCsDb(); seedTables(db); (getDb as jest.Mock).mockReturnValue(db);
  db._set("mahjongLeagueAssignments", "as", { seasonId: "s1", confirmedAt: "2026-02-01",
    entries: [{ lineUserId: "u9", tier: "M1", rank: 1 }, { lineUserId: "z", tier: "M2", rank: 5 }] });
  expect(await leagueStanding("mahjong", "s1", "u9")).toEqual({ tier: "M3", rank: 9 });
  expect(await leagueStanding("mahjong", "s1", "z")).toEqual({ tier: "M3", rank: NON_LEAGUE_RANK });
});

describe("withLiveTiers", () => {
  const map = new Map([["a", { tier: "M1", rank: 2 }], ["b", { tier: "M2", rank: 6 }], ["demo_cs_1", { tier: "M1", rank: 1 }]]);
  const saved = (id: string, extra = {}) => ({ lineUserId: id, displayName: id, tier: "M3", rank: NON_LEAGUE_RANK,
    enteredAt: "2026-12-01T00:00:00Z", state: "confirmed" as const, ...extra });
  const event = () => ({
    name: "CS",
    entries: [saved("a"), saved("b"), saved("c", { tier: "M1", rank: 3 }), saved("demo_cs_1", { demoDummy: true, tier: "M2", rank: 7 })],
    entrants: [
      { lineUserId: "a", displayName: "a", tier: "M3", rank: NON_LEAGUE_RANK, seed: true },
      { lineUserId: "demo_cs_1", displayName: "ダミー1", tier: "M2", rank: 7, seed: false },
    ],
  });

  test("保存値 M3 の参加者が今のランキングの札・順位に置き換わる。ランキングに居ない人は M3 / 末尾", () => {
    const live = withLiveTiers(event(), map, CS_RULES.mahjong);
    expect(live.entries.map((e) => [e.lineUserId, e.tier, e.rank])).toEqual([
      ["a", "M1", 2], ["b", "M2", 6], ["c", "M3", NON_LEAGUE_RANK], ["demo_cs_1", "M2", 7],
    ]);
    expect(live.entrants[0]).toEqual({ lineUserId: "a", displayName: "a", tier: "M1", rank: 2, seed: true });
    expect(live.entries[0]).toMatchObject({ displayName: "a", enteredAt: "2026-12-01T00:00:00Z", state: "confirmed" });
    expect(live.name).toBe("CS");
  });

  test("入力オブジェクトを変更しない", () => {
    const input = event();
    withLiveTiers(input, map, CS_RULES.mahjong);
    expect(input).toEqual(event());
  });

  test("ダミー（demoDummy）は entries も entrants も元の値のまま", () => {
    const input = event();
    const live = withLiveTiers(input, map, CS_RULES.mahjong);
    expect(live.entries[3]).toBe(input.entries[3]);
    expect(live.entrants[1]).toBe(input.entrants[1]);
  });

  test("ランキングに居ない人の段は種目の最下段（ポーカーは P3）", () => {
    expect(withLiveTiers(event(), new Map(), CS_RULES.poker).entries[0]).toMatchObject({ tier: "P3", rank: NON_LEAGUE_RANK });
  });
});
