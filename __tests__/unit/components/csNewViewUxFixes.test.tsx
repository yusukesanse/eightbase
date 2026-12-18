/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { backToBracket } from "./csTestHelpers";

// 麻雀CSの画面の点検（2026-12-19）で直したところを固定する:
// 卓の画面から戻る（履歴）・選手タブから卓をひらく・欠席は行を押してから・状態の表示・半荘の回数。
const p = (name: string, over: Record<string, unknown> = {}) =>
  ({ playerKey: `k-${name}`, displayName: name, pictureUrl: "", points: null, rank: null, seed: false, isMe: name === "自分", ...over });
const match = (matchId: string, label: string, players: unknown[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [] as string[], tiebreakMine: false, players, ...over });
const rounds = (a: unknown, b: unknown = match("b", "予選B卓", [p("高橋", { points: 40000, rank: 1 }), p("伊藤", { points: 30000, rank: 2 }), p("渡辺", { points: 20000, rank: 3 }), p("中村", { points: 10000, rank: 4 })],
  { place: { table: "B", turn: 1 }, status: "completed" })) => [
  { type: "prelim", label: "予選", advanceCount: 2, matches: [a, b] },
  { type: "final", label: "決勝", advanceCount: 1, matches: [match("f", "決勝卓", [p("高橋"), p("伊藤")], { place: { table: "A", turn: 2 }, pendingSeats: ["予選A卓 1位", "予選A卓 2位"] })] },
];
const A = (players: unknown[], over: Record<string, unknown> = {}) => match("a", "予選A卓", players, { place: { table: "A", turn: 1 }, ...over });
const four = [p("自分"), p("田中"), p("鈴木"), p("佐藤")];
const show = (r: unknown[], status = "running") => {
  const event = { csEventId: "cs1", seasonId: "s1", name: "麻雀CS", eventDate: "2026-12-19", status, capacity: 8,
    entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
    myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds: r };
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    (url === "/api/mahjong/cs" ? { event, entered: true } : { success: true }) })) as jest.Mock;
  render(<MahjongCsView />);
};
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const table = () => screen.queryByRole("region", { name: "卓" });
const openMine = async () => { fireEvent.click(within(await yours()).getByRole("button", { name: "卓をひらく" })); return table()!; };
/** スマホの戻る（LINE の戻る・端スワイプ・ブラウザの戻る） */
const deviceBack = async () => { act(() => window.history.back()); await waitFor(() => expect(table()).toBeNull()); };

afterEach(() => jest.restoreAllMocks());

describe("1: 卓の画面から戻る", () => {
  test("卓をひらくと履歴に1段だけ積み、スマホの戻るでトーナメント表に戻る（CSの画面ごと抜けない）", async () => {
    show(rounds(A(four)));
    const before = window.history.length;
    await openMine();
    expect(window.history.length).toBe(before + 1);
    expect(within(table()!).getByRole("button", { name: "トーナメント表" })).toHaveClass("sticky", "h-11");
    await deviceBack();
    expect(table()).toBeNull();
    expect(await yours()).toBeInTheDocument();
  });

  test("「‹ トーナメント表」で閉じると、積んだ1段を戻す（余らせない）。開き直しても二重に積まない", async () => {
    show(rounds(A(four)));
    await yours();
    const pushed = jest.spyOn(window.history, "pushState");
    const backed = jest.spyOn(window.history, "back");
    await openMine();
    await backToBracket();
    await openMine();
    await backToBracket();
    expect(pushed).toHaveBeenCalledTimes(2);
    expect(backed).toHaveBeenCalledTimes(2);
    // 閉じたあとの「戻る」は、もう卓の画面とは関係ない（開いていないので何も起きない）
    expect(table()).toBeNull();
  });

  test("卓の画面から次の卓へ移るときは積み足さない。戻るは1回でトーナメント表", async () => {
    const done = A([p("自分", { points: 40000, rank: 1 }), p("田中", { points: 30000, rank: 2 }), p("鈴木", { points: 20000, rank: 3 }), p("佐藤", { points: 10000, rank: 4 })], { status: "completed" });
    const r = rounds(done);
    r[1].matches = [match("f", "決勝卓", [p("自分"), p("田中"), p("高橋"), p("伊藤")], { place: { table: "A", turn: 2 } })];
    show(r);
    await yours();
    const pushed = jest.spyOn(window.history, "pushState");
    fireEvent.click(screen.getByRole("button", { name: /^予選A卓（確定）/ }));
    fireEvent.click(within(table()!).getByRole("button", { name: "あなたの次の卓（決勝卓）をひらく" }));
    expect(within(table()!).getByRole("heading", { name: "決勝" })).toBeInTheDocument();
    expect(pushed).toHaveBeenCalledTimes(1);
    await deviceBack();
    expect(table()).toBeNull();
  });
});

describe("13: 選手タブ", () => {
  test("行を押すと、その人が今いる卓（終わった人は最後の卓）の画面をひらく。戻ると選手タブのまま", async () => {
    show(rounds(A(four)));
    fireEvent.click(await screen.findByRole("tab", { name: /^選手/ }));
    fireEvent.click(within(screen.getByRole("region", { name: "勝ち残り" })).getByRole("button", { name: "田中の卓（予選A卓）をひらく" }));
    expect(within(table()!).getByRole("heading", { name: "予選A卓" })).toBeInTheDocument();
    await backToBracket();
    expect(screen.getByRole("tab", { name: /^選手/ })).toHaveAttribute("aria-selected", "true");
    // 予選で終わった人は、最後にいた卓
    fireEvent.click(within(screen.getByRole("region", { name: "ここまで" })).getByRole("button", { name: "中村の卓（予選B卓 4位）をひらく" }));
    expect(within(table()!).getByRole("heading", { name: "予選B卓" })).toBeInTheDocument();
  });
});

describe("7: 欠席にする", () => {
  test("自分が申告する前は、あとで欠席にできることだけ知らせる（操作は出さない）", async () => {
    show(rounds(A(four)));
    const view = await openMine();
    expect(within(view).getByText("来ていない人がいたら、自分の申告のあとで欠席にできます")).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: /欠席/ })).toBeNull();
    expect(view.querySelector("button[aria-expanded]")).toBeNull();
  });

  test("申告後は、行を押すとその行の下に「欠席にする」が開き、もう一度押すと閉じる。申告済みの人の行は押せない", async () => {
    show(rounds(A([p("自分", { points: 30000 }), p("田中", { points: 25000 }), p("鈴木"), p("佐藤")])));
    const view = await openMine();
    expect(within(view).queryByText(/自分の申告のあとで欠席にできます/)).toBeNull();
    expect(within(view).queryByRole("button", { name: /を欠席にする$/ })).toBeNull();
    const row = within(view).getByText("鈴木").closest("button")!;
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(within(view).getByText("田中").closest("button")).toBeNull();
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const mark = within(view).getByRole("button", { name: "鈴木を欠席にする" });
    expect(mark).toHaveClass("h-11");
    expect(within(view).queryByRole("button", { name: "佐藤を欠席にする" })).toBeNull();
    // 押したあとの確認は今までどおり
    fireEvent.click(mark);
    expect(screen.getByText("鈴木さんを欠席にします。欠席の人はこの卓で最下位になります")).toBeInTheDocument();
    // 操作を押したら行は閉じる（確認シートを戻ったあとに、開いたままの操作が残らない）
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(within(view).queryByRole("button", { name: "鈴木を欠席にする" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    // もう一度押せば開き、さらに押すと閉じる
    fireEvent.click(row);
    expect(within(view).getByRole("button", { name: "鈴木を欠席にする" })).toBeInTheDocument();
    fireEvent.click(row);
    expect(within(view).queryByRole("button", { name: "鈴木を欠席にする" })).toBeNull();
  });
});

describe("8・6: 卓の状態と半荘の回数", () => {
  test("4人そろって進行中なら、まだ誰も申告していなくても「対局中」。半荘1回のときは回数を出さない", async () => {
    show(rounds(A(four)));
    expect(within(await yours()).getByText("A卓で対局します")).toBeInTheDocument();
    expect(screen.queryByText(/半荘\d回/)).toBeNull();
    const view = await openMine();
    expect(within(view).getByText("対局中")).toBeInTheDocument();
    expect(within(view).queryByText("これから")).toBeNull();
  });

  test("席が埋まっていない卓は「勝ち上がり待ち」、始まっていない大会は「これから」", async () => {
    show(rounds(A(four)), "closed");
    const view = await openMine();
    expect(within(view).getByText("これから")).toBeInTheDocument();
  });

  test("半荘2回の卓は、自分の卓のカードとトーナメント表の札に「半荘2回」と出る", async () => {
    show(rounds(A(four, { hanchanCount: 2 })));
    expect(within(await yours()).getByText("A卓で対局します・半荘2回")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /^予選A卓（/ })).getByText("半荘2回")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /^予選B卓（/ })).queryByText(/半荘/)).toBeNull();
  });
});

describe("3: A卓・B卓の列の見出し", () => {
  test("押せるものに見えないよう、塗らない文字だけの見出しにする", async () => {
    show(rounds(A(four)));
    await yours();
    const heading = screen.getAllByText("A卓").find((el) => el.className.includes("text-center"))!;
    expect(heading.getAttribute("style") ?? "").not.toMatch(/background/);
    expect(heading.closest("button")).toBeNull();
  });
});
