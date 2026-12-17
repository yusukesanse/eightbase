/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { CsNewView } from "@/components/mahjong/cs/CsNewView";
import { CS_RULES, type CsGame } from "@/lib/gameCsRules";
import type { PubCsEvent, PubCsPlayer } from "@/components/mahjong/cs/types";

// 遊び心のある見た目（キャラクターと吹き出し・黄緑の帯）。CS_PLAYFUL_GAMES の種目に出ることを固定する。
// （ファイル名はポーカーで作ったときのまま）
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
const BUBBLES = ["終わったら入れてね", "あとはあなただけ！", "もう1回だけ勝負！", "着順を選んでね", "勝てば優勝！"];
const mascots = () => document.querySelectorAll("[data-cs-mascot]").length;
/** 遊び心のある見た目にした種目（csSchedule の CS_PLAYFUL_GAMES と同じ並び） */
// ビリヤードは点数が無く1対1なので、下の「勝った人を申告する種目」で別に確かめる（細かい状態は csNewViewBilliards.test.tsx）
const PLAYFUL = ["poker", "darts"] as const;
/** 一覧の札と試合の画面の呼び名（実物の卓がある麻雀は卓名のまま・「卓」） */
const names = (game: CsGame) => game === "mahjong"
  ? { a: /^準決勝A卓（/, b: /^準決勝B卓（/, f: /^決勝卓（/, region: "卓" }
  : { a: /^第1試合/, b: /^第2試合/, f: /^決勝/, region: "試合" };
/** 指定の種目で描いて、指定の試合をひらく */
const openMatch = async (game: CsGame, rounds: unknown[], tile: RegExp) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === `/api/${game}/cs` ? { event: event(rounds), entered: true } : { success: true } })) as jest.Mock;
  render(<MahjongCsView game={game} />);
  fireEvent.click(await screen.findByRole("button", { name: tile }));
  return screen.getByRole("region", { name: names(game).region });
};
const shown = () => BUBBLES.filter((text) => screen.queryByText(text));
/** 大会の画面をそのまま描く */
const view = (game: CsGame, rounds: unknown[], myMatchId: string | undefined, over: Record<string, unknown> = {}, props: Partial<React.ComponentProps<typeof CsNewView>> = {}) =>
  render(<CsNewView event={event(rounds, over) as unknown as PubCsEvent} game={game} rules={CS_RULES[game]} demo={false} busy={false} dateLabel="12月17日（木）"
    myMatchId={myMatchId} finished={false} podium={[]} places={3} myPlace={undefined} notices={null}
    onInput={() => {}} onAbsent={() => {}} onRedoRequest={() => {}} {...props} />);
const doneA = match("a", "準決勝A卓", [p("田中", 300, 1), p("自分", 200, 2), p("鈴木", 100, 3), p("佐藤", 50, 4)], { status: "completed" });

afterEach(() => jest.restoreAllMocks());

describe.each(PLAYFUL)("自分の枠の吹き出し（%s）", (game) => {
  const n = names(game);
  const tieText = "もう1回だけ勝負！";

  test("まだ申告していない: 「終わったら入れてね」", async () => {
    await openMatch(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木"), p("佐藤", 50)])), n.a);
    expect(shown()).toEqual(["終わったら入れてね"]);
    expect(mascots()).toBeGreaterThan(0);
    // 飾りは読み上げない・押せない
    const art = document.querySelector("[data-cs-mascot]")!;
    expect(art).toHaveAttribute("aria-hidden", "true");
    expect(art).toHaveStyle({ pointerEvents: "none" });
  });

  test("残りが自分だけ: 「あとはあなただけ！」（欠席の人は数えない）", async () => {
    await openMatch(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木", null, null, { absent: true }), p("佐藤", 50)])), n.a);
    expect(shown()).toEqual(["あとはあなただけ！"]);
  });

  test("同点で自分が対象: 同点の文。出し終えたら出さない", async () => {
    const tied = (over: Record<string, unknown>) => match("a", "準決勝A卓",
      [p("自分", 100, null, { tied: true, tiebreakPending: true }), p("田中", 100, null, { tied: true }), p("鈴木", 300), p("佐藤", 400)],
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tieRankOptions: [3, 4], ...over });
    await openMatch(game, bracket(tied({ tiebreakSubmitted: false })), n.a);
    expect(shown()).toEqual([tieText]);
    cleanup();
    await openMatch(game, bracket(tied({ tiebreakSubmitted: true })), n.a);
    expect(shown()).toEqual([]);
  });

  test("決勝で申告前: 残りが自分だけでも「勝てば優勝！」。決勝の同点は同点の文言。キャラクターは黄緑の丸にのる", async () => {
    const final = (players: P[], over: Record<string, unknown> = {}) => bracket(doneA, match("f", "決勝卓", players, { advanceCount: 3, ...over }));
    await openMatch(game, final([p("自分"), p("田中", 100), p("渡辺", 50), p("中村", 30)]), n.f);
    expect(shown()).toEqual(["勝てば優勝！"]);
    expect(document.querySelector("[data-cs-mascot]")!.parentElement).toHaveClass("bg-[#d9ff00]");
    cleanup();
    await openMatch(game, final([p("自分", 100, null, { tied: true, tiebreakPending: true }), p("田中", 100, null, { tied: true }), p("渡辺", 50), p("中村", 30)],
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tieRankOptions: [1, 2] }), n.f);
    expect(shown()).toEqual([tieText]);
  });

  test("申告ずみ・確定・自分がいない試合・席待ちでは出さない", async () => {
    await openMatch(game, bracket(match("a", "準決勝A卓", [p("自分", 100), p("田中"), p("鈴木"), p("佐藤")])), n.a);
    expect(shown()).toEqual([]);
    cleanup();
    const waitingFinal = match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位", "準決勝B卓 2位"] });
    await openMatch(game, bracket(doneA, waitingFinal), n.a);
    expect(shown()).toEqual([]);
    cleanup();
    // 席待ちの決勝（まだ申告できない）
    await openMatch(game, bracket(doneA, waitingFinal), n.f);
    expect(shown()).toEqual([]);
    cleanup();
    await openMatch(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中"), p("鈴木"), p("佐藤")])), n.b);
    expect(shown()).toEqual([]);
  });
});

describe.each(PLAYFUL)("大会の画面（%s）", (game) => {
  const n = names(game);
  const kickers = () => ["YOUR MATCH", "NEXT: FINAL"].filter((text) => screen.queryByText(text));

  test("始まる前・対戦中は YOUR MATCH。自分の札は墨の3px、自分の行は黄緑", () => {
    view(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 100), p("鈴木"), p("佐藤")])), "a");
    expect(kickers()).toEqual(["YOUR MATCH"]);
    // 試合をひらかなくても、帯の中に吹き出しとキャラクターが見える
    expect(within(screen.getByRole("region", { name: "あなたの卓" })).getByText("終わったら入れてね")).toBeInTheDocument();
    expect(mascots()).toBe(1);
    expect(screen.getByRole("region", { name: "あなたの卓" })).toHaveStyle({ background: "#d9ff00" });
    const tile = screen.getByRole("button", { name: n.a });
    expect(tile).toHaveStyle({ border: "3px solid #212121" });
    expect(screen.getByRole("button", { name: n.b })).toHaveStyle({ border: "2px solid #212121" });
    expect(within(tile).getByText("自分").parentElement).toHaveStyle({ background: "#d9ff00" });
    // 黄緑の帯の中の主ボタンは墨地に白文字
    expect(within(screen.getByRole("region", { name: "あなたの卓" })).getByRole("button", { name: /を入れる$/ })).toHaveClass("!bg-[#212121]", "!text-white");
  });

  test("確定した札でも、自分の行は黄緑（勝ち抜けの緑にしない）", () => {
    view(game, bracket(doneA, match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位", "準決勝B卓 2位"] })), "f");
    expect(within(screen.getByRole("button", { name: n.a })).getByText("自分").parentElement).toHaveStyle({ background: "#d9ff00" });
  });

  test("決勝の相手待ちは NEXT: FINAL とキャラクター", () => {
    view(game, bracket(doneA, match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位", "準決勝B卓 2位"] })), "f");
    expect(kickers()).toEqual(["NEXT: FINAL"]);
    expect(within(screen.getByRole("region", { name: "あなたの卓" })).getByText("NEXT: FINAL")).toBeInTheDocument();
    expect(mascots()).toBe(1);
  });

  test("申告したあとは言葉だけ消え、キャラクターは帯にも試合の画面にも残る", () => {
    view(game, bracket(match("a", "準決勝A卓", [p("自分", 100), p("田中"), p("鈴木"), p("佐藤")])), "a");
    expect(shown()).toEqual([]);
    expect(mascots()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: n.a }));
    expect(shown()).toEqual([]);
    expect(mascots()).toBe(1);
  });

  test("自分がいない試合の画面には出さない", () => {
    view(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中"), p("鈴木"), p("佐藤")])), "a");
    fireEvent.click(screen.getByRole("button", { name: n.b }));
    expect(mascots()).toBe(0);
  });

  test("同点・欠席で確定のときは英字を出さない（キャラクターは出す）", () => {
    view(game, bracket(match("a", "準決勝A卓", [p("自分", 100, null, { tied: true, tiebreakPending: true }), p("田中", 100, null, { tied: true }), p("鈴木", 300), p("佐藤", 400)],
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1 })), "a");
    expect(kickers()).toEqual([]);
    expect(mascots()).toBe(1);
  });

  test("優勝の画面: キャラクターは「優勝」の左右の2つ。飾りは上の2つだけ", () => {
    const f = match("f", "決勝卓", [p("田中", 900, 1), p("自分", 700, 2), p("渡辺", 500, 3), p("中村", 300, 4)], { status: "completed", advanceCount: 3 });
    view(game, bracket(doneA, f), undefined, { status: "finished", champion: { displayName: "田中", pictureUrl: "" } },
      { finished: true, podium: f.players as unknown as PubCsPlayer[], myPlace: 2 });
    const stage = screen.getByRole("region", { name: "表彰台" });
    expect(stage.querySelectorAll("[data-cs-mascot]")).toHaveLength(2);
    expect(mascots()).toBe(2);
    expect(stage.querySelectorAll("span.absolute.opacity-90")).toHaveLength(2);
    expect(screen.getByRole("region", { name: "あなたの結果" })).toHaveStyle({ borderColor: "#212121" });
  });
});

describe("勝った人を申告する種目（ビリヤード）", () => {
  test("新しい画面にキャラクターと吹き出し・黄緑の帯が出る（対象外の種目は無くなった）", () => {
    const game = "billiards";
    view(game, bracket(match("a", "準決勝A卓", [p("自分"), p("田中")], { advanceCount: 1, myClaim: null })), "a");
    const card = screen.getByRole("region", { name: "あなたの卓" });
    expect(card).toHaveStyle({ background: "rgb(217, 255, 0)" });
    expect(within(card).getByText("YOUR MATCH")).toBeInTheDocument();
    expect(within(card).getByText("終わったら入れてね")).toBeInTheDocument();
    expect(card.querySelectorAll("[data-cs-mascot]").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: names(game).a }));
    expect(screen.getByRole("region", { name: names(game).region })).toBeInTheDocument();
    expect(mascots()).toBe(1);
    expect(shown()).toEqual(["終わったら入れてね"]);
  });
});

describe("麻雀（まだ今の画面）", () => {
  test("トーナメント表が公開されていても、新しい画面・キャラクター・吹き出しを出さない", async () => {
    global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
      url === "/api/mahjong/cs" ? { event: event(bracket(match("a", "準決勝A卓", [p("自分"), p("田中"), p("鈴木"), p("佐藤")]))), entered: true } : { success: true } })) as jest.Mock;
    render(<MahjongCsView game="mahjong" />);
    expect(await screen.findByRole("region", { name: "あなたの卓" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卓をひらく" })).toBeNull();
    expect(mascots()).toBe(0);
    expect(shown()).toEqual([]);
  });
});
