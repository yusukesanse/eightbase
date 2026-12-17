/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { CsNewView } from "@/components/mahjong/cs/CsNewView";
import { CS_RULES } from "@/lib/gameCsRules";
import type { PubCsEvent } from "@/components/mahjong/cs/types";

// ポーカーのCSだけに付ける見た目（キャラクターと吹き出し）。出し分けと、ほかの種目に出ないことを固定する。
type P = { displayName: string; pictureUrl: string; points: number | null; rank: number | null; seed: boolean; isMe: boolean; [k: string]: unknown };
const p = (name: string, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}): P =>
  ({ playerKey: `sample-${name}`, displayName: name, pictureUrl: "", points, rank, seed: false, isMe: name === "自分", ...over });
const match = (matchId: string, label: string, players: P[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [] as string[], tiebreakMine: false, players, ...over });
const event = (rounds: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ポーカーチャンピオンシップ", eventDate: "2026-12-17", status: "running", capacity: 12,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 12, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds, ...over,
});
const B = [p("渡辺"), p("中村"), p("小林")];
const bracket = (a: unknown, f: unknown = match("f", "決勝卓", [], { advanceCount: 3, pendingSeats: ["準決勝A卓 1位", "準決勝B卓 1位"] })) => [
  { type: "prelim", label: "準決勝", advanceCount: 2, matches: [a, match("b", "準決勝B卓", B)] },
  { type: "final", label: "決勝", advanceCount: 3, matches: [f] },
];
const BUBBLES = ["終わったら入れてね", "あとはあなただけ！", "もう1回だけ勝負！", "勝てば優勝！"];
const mascots = () => document.querySelectorAll("[data-cs-mascot]").length;
/** ポーカーで描いて、指定の試合をひらく */
const openPoker = async (rounds: unknown[], tile: RegExp) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/poker/cs" ? { event: event(rounds), entered: true } : { success: true } })) as jest.Mock;
  render(<MahjongCsView game="poker" />);
  fireEvent.click(await screen.findByRole("button", { name: tile }));
  return screen.getByRole("region", { name: "試合" });
};
const shown = () => BUBBLES.filter((text) => screen.queryByText(text));

afterEach(() => jest.restoreAllMocks());

describe("自分の枠の吹き出し（ポーカー）", () => {
  test("まだ申告していない: 「終わったら入れてね」", async () => {
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木")])), /^第1試合/);
    expect(shown()).toEqual(["終わったら入れてね"]);
    expect(mascots()).toBeGreaterThan(0);
    // 飾りは読み上げない・押せない
    const art = document.querySelector("[data-cs-mascot]")!;
    expect(art).toHaveAttribute("aria-hidden", "true");
    expect(art).toHaveStyle({ pointerEvents: "none" });
  });

  test("残りが自分だけ: 「あとはあなただけ！」（欠席の人は数えない）", async () => {
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木", null, null, { absent: true })])), /^第1試合/);
    expect(shown()).toEqual(["あとはあなただけ！"]);
  });

  test("同点で自分が追加ハンド: 「もう1回だけ勝負！」。出し終えたら出さない", async () => {
    const tied = (over: Record<string, unknown>) => match("a", "準決勝A卓",
      [p("自分", 100, null, { tied: true, tiebreakPending: true }), p("田中", 100, null, { tied: true }), p("鈴木", 300)],
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, ...over });
    await openPoker(bracket(tied({ tiebreakSubmitted: false })), /^第1試合/);
    expect(shown()).toEqual(["もう1回だけ勝負！"]);
    cleanup();
    await openPoker(bracket(tied({ tiebreakSubmitted: true })), /^第1試合/);
    expect(shown()).toEqual([]);
  });

  test("決勝で申告前: 残りが自分だけでも「勝てば優勝！」。決勝の同点は同点の文言", async () => {
    const final = (players: P[], over: Record<string, unknown> = {}) => bracket(
      match("a", "準決勝A卓", [p("田中", 300, 1), p("自分", 200, 2)], { status: "completed" }),
      match("f", "決勝卓", players, { advanceCount: 3, ...over }));
    await openPoker(final([p("自分"), p("田中", 100), p("渡辺", 50)]), /^決勝/);
    expect(shown()).toEqual(["勝てば優勝！"]);
    cleanup();
    await openPoker(final([p("自分", 100, null, { tied: true, tiebreakPending: true }), p("田中", 100, null, { tied: true })],
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1 }), /^決勝/);
    expect(shown()).toEqual(["もう1回だけ勝負！"]);
  });

  test("申告ずみ・確定・自分がいない試合・席待ちでは出さない", async () => {
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分", 100), p("田中"), p("鈴木")])), /^第1試合/);
    expect(shown()).toEqual([]);
    cleanup();
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分", 100, 2), p("田中", 300, 1)], { status: "completed" }),
      match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位"] })), /^第1試合/);
    expect(shown()).toEqual([]);
    cleanup();
    // 席待ちの決勝（まだ申告できない）
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分", 100, 2), p("田中", 300, 1)], { status: "completed" }),
      match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位"] })), /^決勝/);
    expect(shown()).toEqual([]);
    cleanup();
    await openPoker(bracket(match("a", "準決勝A卓", [p("自分"), p("田中")])), /^第2試合/);
    expect(shown()).toEqual([]);
  });
});

describe("大会の画面の黄緑の帯（ポーカー）", () => {
  const openCs = (me: P) => render(<CsNewView event={event(bracket(match("a", "準決勝A卓", [me, p("田中", 100), p("鈴木")]))) as unknown as PubCsEvent}
    game="poker" rules={CS_RULES.poker} demo={false} busy={false} dateLabel="12月17日（木）"
    myMatchId="a" finished={false} podium={[]} places={3} myPlace={undefined} notices={null}
    onInput={() => {}} onAbsent={() => {}} onRedoRequest={() => {}} />);

  test("試合をひらかなくても、帯の中に吹き出しとキャラクターが見える", () => {
    openCs(p("自分"));
    expect(screen.getByRole("region", { name: "あなたの卓" })).toContainElement(screen.getByText("終わったら入れてね"));
    expect(mascots()).toBe(1);
  });

  test("申告したあとは言葉だけ消え、キャラクターは帯にも試合の画面にも残る。自分がいない試合には出さない", () => {
    openCs(p("自分", 200));
    expect(shown()).toEqual([]);
    expect(mascots()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /^第1試合/ }));
    expect(shown()).toEqual([]);
    expect(mascots()).toBe(1);
    cleanup();
    openCs(p("自分", 200));
    fireEvent.click(screen.getByRole("button", { name: /^第2試合/ }));
    expect(mascots()).toBe(0);
  });
});

describe("ほかの種目", () => {
  test.each(["mahjong", "darts", "billiards"] as const)("%s の新しい画面にはキャラクターも吹き出しも出ない", (game) => {
    const ev = event(bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木"), p("佐藤")]))) as unknown as PubCsEvent;
    render(<CsNewView event={ev} game={game} rules={CS_RULES[game]} demo={false} busy={false} dateLabel="12月17日（木）"
      myMatchId="a" finished={false} podium={[]} places={3} myPlace={undefined} notices={null}
      onInput={() => {}} onAbsent={() => {}} onRedoRequest={() => {}} />);
    expect(mascots()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /^第1試合/ }));
    expect(screen.getByRole("region", { name: "試合" })).toBeInTheDocument();
    expect(mascots()).toBe(0);
    expect(shown()).toEqual([]);
    expect(screen.queryByText("YOUR MATCH")).toBeNull();
  });
});
