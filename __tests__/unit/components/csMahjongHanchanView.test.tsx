/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import SeasonMahjongCsPage from "@/app/admin/games/seasons/[seasonId]/mahjong-cs/page";

jest.mock("next/navigation", () => ({ useParams: () => ({ seasonId: "s1" }) }));

// 麻雀CSの「半荘が複数の卓」: 利用者は半荘ごとの持ち点を回数ぶん入れて送る（閉じても残る）／各人の値・合計・連対数の表／管理画面で回数を選ぶ。
const p = (name: string, over: Record<string, unknown> = {}) =>
  ({ playerKey: `k-${name}`, displayName: name, pictureUrl: "", points: null, rank: null, seed: false, isMe: name === "自分", ...over });
const event = (players: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "麻雀CS", eventDate: "2026-12-19", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [
    { type: "prelim", label: "予選", advanceCount: 2, matches: [
      { matchId: "m1", label: "予選A卓", status: "reporting", advanceCount: 2, pendingSeats: [], tiebreakMine: false, place: { table: "A", turn: 1 }, hanchanCount: 2, players, ...over }] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [
      { matchId: "f", label: "決勝卓", status: "reporting", advanceCount: 1, pendingSeats: ["予選A卓 1位", "予選A卓 2位"], tiebreakMine: false, place: { table: "A", turn: 2 }, players: [p("王者"), p("挑戦者")] }] },
  ],
});
const mockGet = (ev: unknown) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    (url === "/api/mahjong/cs" ? { event: ev, entered: true } : { success: true }) })) as jest.Mock;
};
const sent = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/mahjong/cs/match").map(([, o]) => JSON.parse(o.body));
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const four = [p("自分"), p("田中"), p("鈴木"), p("佐藤")];

afterEach(() => { jest.restoreAllMocks(); sessionStorage.clear(); });

test("半荘2回の卓は、半荘ごとの持ち点の欄が2つ出て、まとめて送る（マイナスも送れる）", async () => {
  mockGet(event(four));
  render(<MahjongCsView />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "点数を入れる" }));
  expect(screen.getByText(/この卓は半荘2回です/)).toBeInTheDocument();
  expect(screen.getByText("画面を閉じても、入れた数字は残ります（「申告する」を押すまで送られません）。")).toBeInTheDocument();
  const first = screen.getByLabelText("第1半荘の最終持ち点");
  const second = screen.getByLabelText("第2半荘の最終持ち点");
  expect(screen.queryByLabelText("第3半荘の最終持ち点")).toBeNull();
  // キーボードは欄を押したときだけ出す
  expect(first).not.toHaveFocus();
  fireEvent.change(first, { target: { value: "32000" } });
  expect(screen.getByRole("button", { name: "申告する" })).toBeDisabled();
  fireEvent.change(second, { target: { value: "1500" } });
  fireEvent.click(screen.getAllByRole("button", { name: /−|マイナス/ })[1]);
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "m1", hanchanPoints: [32000, -1500], expectedStatus: "reporting" }]));
});

test("入れかけの数字は、シートを閉じて開き直しても残る", async () => {
  mockGet(event(four));
  render(<MahjongCsView />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "点数を入れる" }));
  fireEvent.change(screen.getByLabelText("第1半荘の最終持ち点"), { target: { value: "41000" } });
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  fireEvent.click(within(await yours()).getByRole("button", { name: "点数を入れる" }));
  expect(screen.getByLabelText("第1半荘の最終持ち点")).toHaveValue("41000");
  expect(screen.getByLabelText("第2半荘の最終持ち点")).toHaveValue("");
});

test("試合の画面に「半荘2回」と、各人の半荘ごとの持ち点・合計・連対数の表が出る", async () => {
  mockGet(event([
    p("自分", { points: 50000, rank: 3, hanchanPoints: [45000, 5000] }), p("田中", { points: 50000, rank: 2, hanchanPoints: [30000, 20000] }),
    p("鈴木", { points: 75000, rank: 1, hanchanPoints: [15000, 60000] }), p("佐藤", { points: 25000, rank: 4, hanchanPoints: [10000, 15000] }),
  ], { status: "completed" }));
  render(<MahjongCsView />);
  await yours();
  fireEvent.click(screen.getAllByRole("button", { name: /予選A卓/ })[0]);
  const table = within(screen.getByRole("region", { name: "半荘2回の結果" }));
  const row = (name: string) => within(table.getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent);
  expect(row("自分")).toEqual(["45,000", "5,000", "50,000", "1回"]);
  expect(row("田中")).toEqual(["30,000", "20,000", "50,000", "2回"]);
  expect(screen.getByText(/半荘2回・/)).toBeInTheDocument();
});

test("合計が合わない半荘は、何番目の半荘かを出す", async () => {
  mockGet(event(four.map((x, i) => ({ ...x, points: 50000, hanchanPoints: [25000, i === 3 ? 26000 : 25000] })), { totalMismatch: 101000, totalMismatchHanchan: 2 }));
  render(<MahjongCsView />);
  expect(await screen.findByText("第2半荘の合計が 101,000 点です。10万点になるよう入れ直してください")).toBeInTheDocument();
});

describe("管理画面", () => {
  const pl = (id: string, points: number | null = null) => ({ lineUserId: id, displayName: `選手${id}`, points, rank: null });
  const adminEvent = (aPoints: number | null = null) => ({
    csEventId: "cs1", seasonId: "s1", name: "秋CS", eventDate: "2099-10-20", status: "running", capacity: 6, priorityUserIds: [],
    entries: [], entrants: ["a", "b", "c", "d"].map((id, i) => ({ lineUserId: id, displayName: `選手${id}`, rank: i + 1, seed: false })),
    rounds: [
      { type: "prelim", label: "予選", advanceCount: 2, matches: [{ matchId: "A", label: "予選A卓", status: "reporting",
        players: [pl("a", aPoints), pl("b"), pl("c"), pl("d")], seats: ["a", "b", "c", "d"].map((id) => ({ kind: "player", lineUserId: id })) }] },
      { type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", hanchanCount: 2, players: [],
        seats: [{ kind: "ticket", fromMatchId: "A", place: 1 }, { kind: "ticket", fromMatchId: "A", place: 2 }] }] },
    ],
    createdAt: "", updatedAt: "",
  });
  const mockAdmin = (ev: unknown, fixResponse: { ok: boolean; body: unknown } = { ok: true, body: { success: true } }) => {
    global.fetch = jest.fn(async (url: string, options?: { method?: string }) => (options?.method === "POST"
      ? { ok: fixResponse.ok, json: async () => fixResponse.body }
      : { ok: true, json: async () => ({ events: [ev], activeSeasonId: "s1", priorityPreviewCount: 0 }) })) as jest.Mock;
  };
  const posts = () => (fetch as jest.Mock).mock.calls.filter(([, o]) => o?.method === "POST").map(([url, o]) => [url, JSON.parse(o.body)]);

  test("進行中の試合ごとに半荘の回数を選べる（席が埋まっていない卓も）。選ぶと setHanchan を送る", async () => {
    mockAdmin(adminEvent());
    render(<SeasonMahjongCsPage />);
    const a = await screen.findByLabelText("予選A卓の半荘の回数");
    expect(a).toHaveValue("1");
    expect(screen.getByLabelText("決勝卓の半荘の回数")).toHaveValue("2");
    expect(within(a).getAllByRole("option").map((o) => o.textContent)).toEqual(["1回", "2回", "3回", "4回"]);
    fireEvent.change(a, { target: { value: "3" } });
    await waitFor(() => expect(posts()).toEqual([["/api/admin/mahjong/cs/cs1/fix", { action: "setHanchan", matchId: "A", count: 3 }]]));
  });

  test("申告が始まっている試合は選べない。サーバーが断ったら理由を出す", async () => {
    mockAdmin(adminEvent(25000), { ok: false, body: { error: "申告が始まっているので変えられません" } });
    render(<SeasonMahjongCsPage />);
    expect(await screen.findByLabelText("予選A卓の半荘の回数")).toBeDisabled();
    expect(screen.getByText("申告が始まっているので変えられません")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("決勝卓の半荘の回数"), { target: { value: "1" } });
    await waitFor(() => expect(screen.getAllByText("申告が始まっているので変えられません")).toHaveLength(2));
  });
});
