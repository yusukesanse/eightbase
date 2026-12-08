/**
 * 管理画面「履歴」タブ: 1試合ぶんの修正を dayState に当てる純関数。
 * 直せるのは値だけ。キー（人・チーム・対戦の2人）の増減はできない。
 */
jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));

import { applyDartsEdit, applyBilliardsEdit, applyPokerEdit } from "@/lib/adminGameHistory";
import { computeDartsDayScores } from "@/lib/dartsDay";
import type { DartsDayState } from "@/types/darts";
import type { BilliardsDayState } from "@/types/billiards";
import type { PokerDayState } from "@/types/poker";

/** 通ったことを確かめて、直した後の day を取り出す。 */
function dayOf<D>(r: { ok: true; day: D } | { ok: false; error: string }): D {
  if (!r.ok) throw new Error(`拒否された: ${r.error}`);
  return r.day;
}

const T = "2026-12-01T10:00:00.000Z";
const members = (ids: string[]) => ids.map((id) => ({ lineUserId: id, displayName: `選手${id}`, paid: true }));
const rep = (values: Record<string, number | null>) =>
  Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value, reportedAt: T }]));

const dartsDay = (): DartsDayState => ({
  seasonId: "s1", eventDate: "2026-12-01", participants: members(["a", "b", "c", "d"]),
  cricketTeams: [{ teamId: "t1", memberIds: ["a", "b"] }, { teamId: "t2", memberIds: ["c", "d"] }],
  events: [
    { kind: "zeroOne", status: "confirmed", reports: rep({ a: 0, b: 50, c: 100, d: 150 }) },
    { kind: "countUp", status: "confirmed", reports: rep({ a: 400, b: 300, c: 200, d: 100 }) },
    { kind: "cricket", status: "confirmed", reports: rep({ t1: 200, t2: 100 }) },
  ],
  finishedAt: T, updatedAt: T,
});

const billiardsDay = (): BilliardsDayState => ({
  seasonId: "s1", eventDate: "2026-12-01", participants: members(["a", "b", "c"]),
  matches: [
    { matchId: "m1", winnerId: "a", loserId: "b", loserBalls: 3, createdAt: T },
    { matchId: "m2", winnerId: "c", loserId: "a", loserBalls: 5, createdAt: T },
  ],
  finishedAt: T, updatedAt: T,
});

const pokerDay = (): PokerDayState => ({
  seasonId: "s1", eventDate: "2026-12-01", participants: members(["a", "b", "c"]),
  games: [{ gameIndex: 1, dealerId: "a", status: "confirmed", reports: {
    a: { chips: 15000, reportedAt: T }, b: { chips: 10000, reportedAt: T }, c: { chips: 5000, reportedAt: T } } }],
  finishedAt: T, updatedAt: T,
});

describe("ダーツ", () => {
  test("値を直すと reports だけが変わり、reportedAt と元の day は保たれる", () => {
    const day = dartsDay();
    const r = applyDartsEdit(day, { kind: "countUp", values: { d: 500 } });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(dayOf(r).events[1].reports.d).toEqual({ value: 500, reportedAt: T });
    expect(dayOf(r).events[1].reports.a).toEqual({ value: 400, reportedAt: T });
    expect(day.events[1].reports.d.value).toBe(100);
  });

  test("ゼロワンは小さいほど上位: 最下位の人を 0 に直すと1位タイになる", () => {
    const r = applyDartsEdit(dartsDay(), { kind: "zeroOne", values: { d: 0 } });
    const d = computeDartsDayScores(dayOf(r)).find((s) => s.lineUserId === "d")!;
    expect(d.details.events[0].rank).toBe(1);
  });

  test("クリケットはチームのキーで直す。人のキーは拒否", () => {
    const ok = applyDartsEdit(dartsDay(), { kind: "cricket", values: { t2: 300 } });
    expect(dayOf(ok).events[2].reports.t2.value).toBe(300);
    expect(applyDartsEdit(dartsDay(), { kind: "cricket", values: { a: 300 } }).ok).toBe(false);
  });

  test("棄権（null）に直せる", () => {
    const r = applyDartsEdit(dartsDay(), { kind: "countUp", values: { a: null } });
    expect(dayOf(r).events[1].reports.a.value).toBeNull();
  });

  test.each([-1, 1.5, 1_000_001, "10", undefined])("範囲外の値 %p は拒否", (v) => {
    expect(applyDartsEdit(dartsDay(), { kind: "countUp", values: { a: v } }).ok).toBe(false);
  });

  test.each(["z", "constructor", "__proto__"])("元に無いキー %p は拒否（増やせない）", (key) => {
    const edit = JSON.parse(`{"kind":"countUp","values":{"${key}":10}}`);
    expect(applyDartsEdit(dartsDay(), edit).ok).toBe(false);
  });

  test.each([null, {}, { kind: "x", values: { a: 1 } }, { kind: "countUp" }, { kind: "countUp", values: [1] }, { kind: "countUp", values: {} }])(
    "形が不正な edit %p は拒否", (edit) => {
      expect(applyDartsEdit(dartsDay(), edit).ok).toBe(false);
    });

  test("同じ値なら changed=false", () => {
    expect(applyDartsEdit(dartsDay(), { kind: "countUp", values: { a: 400 } })).toMatchObject({ ok: true, changed: false });
  });
});

describe("ビリヤード", () => {
  test("勝者と敗者を入れ替え、玉数を直せる", () => {
    const r = applyBilliardsEdit(billiardsDay(), { matchId: "m1", winnerId: "b", loserBalls: 6 });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(dayOf(r).matches[0]).toMatchObject({ matchId: "m1", winnerId: "b", loserId: "a", loserBalls: 6, createdAt: T });
    expect(dayOf(r).matches[1]).toMatchObject({ winnerId: "c", loserId: "a", loserBalls: 5 });
  });

  test("対戦の2人以外を勝者にはできない", () => {
    expect(applyBilliardsEdit(billiardsDay(), { matchId: "m1", winnerId: "c", loserBalls: 3 }).ok).toBe(false);
  });

  test.each([-1, 8, 2.5, "3", null])("玉数 %p は拒否（0〜7の整数だけ）", (balls) => {
    expect(applyBilliardsEdit(billiardsDay(), { matchId: "m1", winnerId: "a", loserBalls: balls }).ok).toBe(false);
  });

  test("無い試合は拒否", () => {
    expect(applyBilliardsEdit(billiardsDay(), { matchId: "zz", winnerId: "a", loserBalls: 3 }).ok).toBe(false);
  });

  test("同じ内容なら changed=false", () => {
    expect(applyBilliardsEdit(billiardsDay(), { matchId: "m1", winnerId: "a", loserBalls: 3 })).toMatchObject({ ok: true, changed: false });
  });
});

describe("ポーカー", () => {
  test("チップを直すと reportedAt は保たれる", () => {
    const r = applyPokerEdit(pokerDay(), { gameIndex: 1, values: { c: 20000 } });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(dayOf(r).games[0].reports.c).toEqual({ chips: 20000, reportedAt: T });
    expect(dayOf(r).games[0].reports.a.chips).toBe(15000);
  });

  // 上限は当日と同じ「初期チップ10000 × その試合の人数」。3人なら 30000。
  test.each([-1, 30001, 0.5, null, "100"])("チップ %p は拒否", (chips) => {
    expect(applyPokerEdit(pokerDay(), { gameIndex: 1, values: { a: chips } }).ok).toBe(false);
  });

  test("上限ちょうど（30000）は通る", () => {
    expect(applyPokerEdit(pokerDay(), { gameIndex: 1, values: { a: 30000 } }).ok).toBe(true);
  });

  test.each(["z", "constructor"])("元に無い人 %p は拒否", (key) => {
    expect(applyPokerEdit(pokerDay(), { gameIndex: 1, values: { [key]: 100 } }).ok).toBe(false);
  });

  test("無い試合・確定していない試合は拒否", () => {
    expect(applyPokerEdit(pokerDay(), { gameIndex: 2, values: { a: 1 } }).ok).toBe(false);
    const day = pokerDay();
    day.games[0].status = "reporting";
    expect(applyPokerEdit(day, { gameIndex: 1, values: { a: 1 } }).ok).toBe(false);
  });

  test("同じ値なら changed=false", () => {
    expect(applyPokerEdit(pokerDay(), { gameIndex: 1, values: { a: 15000 } })).toMatchObject({ ok: true, changed: false });
  });
});

describe("レビュー指摘の再発防止", () => {
  // 旧データに matchId の無い試合があっても、edit が null や matchId なしなら例外にせず拒否する（以前は 500）。
  test.each([null, { winnerId: "a", loserBalls: 3 }, { matchId: 1, winnerId: "a", loserBalls: 3 }])(
    "ビリヤード: matchId の無い旧試合がある日に edit=%p を送っても、落ちずに拒否", (edit) => {
      const day = billiardsDay();
      delete (day.matches[0] as { matchId?: string }).matchId;
      expect(applyBilliardsEdit(day, edit).ok).toBe(false);
    });

  test("ダーツ: クリケットのチームを棄権に直すと、そのチームの全員が 0pt・順位なしになる", () => {
    const day = dayOf(applyDartsEdit(dartsDay(), { kind: "cricket", values: { t1: null } }));
    const scores = computeDartsDayScores(day);
    for (const id of ["a", "b"]) {
      expect(scores.find((s) => s.lineUserId === id)!.details.events[2]).toMatchObject({ value: null, rank: null, points: 0 });
    }
    expect(scores.find((s) => s.lineUserId === "c")!.details.events[2]).toMatchObject({ value: 100, rank: 1 });
  });
});
