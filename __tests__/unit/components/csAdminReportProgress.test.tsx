/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import SeasonMahjongCsPage from "@/app/admin/games/seasons/[seasonId]/mahjong-cs/page";
import SeasonBilliardsCsPage from "@/app/admin/games/seasons/[seasonId]/billiards-cs/page";

jest.mock("next/navigation", () => ({ useParams: () => ({ seasonId: "s1" }) }));

// 管理画面（GM）: 進行中の卓で、誰が申告済みかが見える（どの卓の誰で止まっているかを見て判断できるように）。
afterEach(() => jest.restoreAllMocks());

describe("管理画面の申告の状況", () => {
  const pl = (id: string, over: Record<string, unknown> = {}) => ({ lineUserId: id, displayName: `選手${id}`, points: null, rank: null, ...over });
  const seats = (ids: string[]) => ids.map((id) => ({ kind: "player", lineUserId: id }));
  const adminEvent = (matches: unknown[], status = "running") => ({
    csEventId: "cs1", seasonId: "s1", name: "秋CS", eventDate: "2099-10-20", status, capacity: 8, priorityUserIds: [], entries: [],
    entrants: ["a", "b", "c", "d"].map((id, i) => ({ lineUserId: id, displayName: `選手${id}`, rank: i + 1, seed: false })),
    rounds: [{ type: "final", label: "決勝", advanceCount: 1, matches }], createdAt: "", updatedAt: "",
  });
  const mockAdmin = (ev: unknown) => {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ events: [ev], activeSeasonId: "s1", priorityPreviewCount: 0 }) })) as jest.Mock;
  };
  const rowOf = (name: string) => screen.getByText(name).parentElement!;

  test("麻雀: 4人そろった申告待ちの卓は「申告 n/4」と、人ごとの「申告済み（持ち点の合計）／まだ」、欠席の人は「欠席」", async () => {
    mockAdmin(adminEvent([{ matchId: "F", label: "決勝卓", status: "reporting", hanchanCount: 2, seats: seats(["a", "b", "c", "d"]),
      players: [pl("a", { points: 73000, hanchanPoints: [40000, 33000] }), pl("b"), pl("c", { absent: true, absentBy: "a" }), pl("d", { points: 0 })] }]));
    render(<SeasonMahjongCsPage />);
    // 欠席の人は数えない（利用者の画面の「申告ずみ n/m」と同じ数え方）
    expect(await screen.findByText("申告 2/3")).toBeInTheDocument();
    expect(screen.queryByText("結果待ち")).toBeNull();
    expect(rowOf("選手a")).toHaveTextContent("申告済み 73,000");
    expect(rowOf("選手b")).toHaveTextContent("まだ");
    expect(rowOf("選手c")).toHaveTextContent("欠席（選手aが指定）");
    expect(rowOf("選手c")).not.toHaveTextContent(/まだ|申告済み/);
    expect(rowOf("選手d")).toHaveTextContent("申告済み 0");
  });

  test("麻雀: 欠席でない全員が申告済みなのに確定していない卓は「合計が合いません」（「申告 4/4」のまま止まって見えない）", async () => {
    mockAdmin(adminEvent([{ matchId: "F", label: "決勝卓", status: "reporting", seats: seats(["a", "b", "c", "d"]),
      players: [pl("a", { points: 40000 }), pl("b", { points: 30000 }), pl("c", { absent: true, absentBy: "a" }), pl("d", { points: 20000 })] }]));
    render(<SeasonMahjongCsPage />);
    expect(await screen.findByText("合計が合いません")).toBeInTheDocument();
    expect(screen.queryByText(/^申告 /)).toBeNull();
  });

  test("ビリヤード: 全員が申告済みでも今までどおり「申告 n/m」", async () => {
    mockAdmin(adminEvent([{ matchId: "F", label: "決勝", status: "reporting", seats: seats(["a", "b"]), claims: { a: "a", b: "b" },
      players: [pl("a"), pl("b")] }]));
    render(<SeasonBilliardsCsPage />);
    expect(await screen.findByText("申告 2/2")).toBeInTheDocument();
    expect(screen.queryByText("合計が合いません")).toBeNull();
  });

  test("「申告の状況を最新にする」を押すと取り直す（自動では取り直さない）", async () => {
    const before = { matchId: "F", label: "決勝卓", status: "reporting", seats: seats(["a", "b", "c", "d"]), players: [pl("a"), pl("b"), pl("c"), pl("d")] };
    mockAdmin(adminEvent([before]));
    render(<SeasonMahjongCsPage />);
    expect(await screen.findByText("申告 0/4")).toBeInTheDocument();
    mockAdmin(adminEvent([{ ...before, players: [pl("a", { points: 30000 }), pl("b"), pl("c"), pl("d")] }]));
    fireEvent.click(screen.getByRole("button", { name: "申告の状況を最新にする" }));
    expect(await screen.findByText("申告 1/4")).toBeInTheDocument();
  });

  test("席が埋まっていない卓・確定した卓・進行中でない大会は、今までどおりの表示", async () => {
    mockAdmin(adminEvent([
      { matchId: "A", label: "予選A卓", status: "completed", seats: seats(["a", "b"]), players: [pl("a", { points: 60000, rank: 1 }), pl("b", { points: 40000, rank: 2 })] },
      { matchId: "F", label: "決勝卓", status: "reporting", players: [pl("c")],
        seats: [...seats(["c"]), { kind: "ticket", fromMatchId: "A", place: 3 }] }]));
    render(<SeasonMahjongCsPage />);
    expect(await screen.findByText("結果待ち")).toBeInTheDocument();
    expect(screen.queryByText(/^申告 /)).toBeNull();
    expect(rowOf("選手a")).toHaveTextContent("1位 / 60,000");
    expect(rowOf("選手c")).toHaveTextContent("—");
  });

  test("ビリヤード（勝った人を申告する種目）: 申告したかどうかだけを出す（誰の勝ちと申告したかは「結果入力」の中）", async () => {
    mockAdmin(adminEvent([{ matchId: "F", label: "決勝", status: "reporting", seats: seats(["a", "b"]), claims: { a: "a" },
      players: [pl("a"), pl("b")] }]));
    render(<SeasonBilliardsCsPage />);
    expect(await screen.findByText("申告 1/2")).toBeInTheDocument();
    expect(rowOf("選手a")).toHaveTextContent("申告済み");
    expect(rowOf("選手a")).not.toHaveTextContent(/勝ち|\d/);
    expect(rowOf("選手b")).toHaveTextContent("まだ");
  });
});
