/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";

// 麻雀CS（新方式）の当日の申告: 着順は自動・同点の人だけ着順を選ぶ・合計の不一致を卓の全員に見せる。
// ネットワーク境界だけを fetch のモックで固定し、表示と操作は実コンポーネントを使う。
// 新方式の麻雀は新しいCS画面（CS_NEW_VIEW_GAMES）: まだ申告していない人のボタンは「点数を入れる」、案内とボタンは「あなたの卓」の枠に出る。
const player = (name: string, isMe = false, points: number | null = null, rank: number | null = null) =>
  ({ displayName: name, pictureUrl: "", points, rank, seed: false, isMe });
const match = (over: Record<string, unknown> = {}) => ({ matchId: "A", label: "予選A卓", status: "reporting", advanceCount: 2,
  pendingSeats: [], tiebreakMine: false, players: [player("自分", true), player("相手1"), player("相手2"), player("相手3")], ...over });
const event = (m: unknown, over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "麻雀CS", eventDate: "2099-12-01", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [{ type: "prelim", label: "予選", advanceCount: 2, matches: [m] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", pendingSeats: ["予選A卓 1位"], players: [] }] }],
  ...over,
});
const mockGet = (ev: unknown, game = "mahjong") => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === `/api/${game}/cs` ? { event: ev, entered: true } : { success: true } })) as jest.Mock;
};
const myTable = () => screen.findByRole("region", { name: "あなたの卓" });
const sentBody = () => JSON.parse((fetch as jest.Mock).mock.calls.find(([url]) => String(url).endsWith("/cs/match"))![1].body);

afterEach(() => jest.restoreAllMocks());

test("新方式の申告シートは持ち点だけ。着順のボタンは出さず、着順は送らない", async () => {
  mockGet(event(match()));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "点数を入れる" }));
  expect(screen.getByText("最終持ち点")).toBeInTheDocument();
  expect(screen.queryByText("卓内順位")).toBeNull();
  expect(screen.queryByRole("button", { name: /着$/ })).toBeNull();
  expect(screen.getByText(/着順は持ち点から自動で決まります/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "32000" } });
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 32000, expectedStatus: "reporting" }));
});

test("「申告を修正」を押すと前回の持ち点がシートに入っている（マイナスは符号つき）", async () => {
  mockGet(event(match({ players: [player("自分", true, -1200), player("相手1"), player("相手2"), player("相手3")] })));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "申告を修正" }));
  expect(screen.getByLabelText("最終持ち点")).toHaveValue("1200");
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sentBody().points).toBe(-1200));
});

test("同点の人には「着順を選ぶ」が出て、選べるのは同点の人の着順だけ。回番号を付けて送る", async () => {
  mockGet(event(match({ status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false, tieRankOptions: [2, 3], rankConflict: false,
    players: [player("相手1", false, 40000, 1), player("自分", true, 25000, 2), player("相手2", false, 25000, 2), player("相手3", false, 10000, 4)] })));
  render(<MahjongCsView />);
  const card = await myTable();
  // 状態の文字は「あなたの卓」の一言と、トーナメント表の卓の札に出る
  expect(within(card).getByText("同点のため着順を決めます")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "予選A卓（同点・着順決め）をひらく" })).toBeInTheDocument();
  expect(within(card).queryByText("着順が重なっています。同点の人は着順を選び直してください")).toBeNull();
  expect(within(card).queryByRole("button", { name: /入れる|申告/ })).toBeNull();
  fireEvent.click(within(card).getByRole("button", { name: "着順を選ぶ" }));
  expect(screen.getByText(/同点の人がいます/)).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /^\d着$/ }).map((b) => b.textContent)).toEqual(["2着", "3着"]);
  expect(screen.getByRole("button", { name: "申告する" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "3着" }));
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", tieRank: 3, tiebreakRound: 1, expectedStatus: "tiebreak" }));
});

test("着順を選んだあとは「相手待ち」。対象でない人には選ぶボタンを出さない", async () => {
  const tied = { status: "tiebreak", tiebreakRound: 1, tieRankOptions: [2, 3], rankConflict: false,
    players: [player("相手1", false, 40000, 1), player("自分", true, 25000, 2), player("相手2", false, 25000, 2), player("相手3", false, 10000, 4)] };
  mockGet(event(match({ ...tied, tiebreakMine: true, tiebreakSubmitted: true, tiebreakValue: 3 })));
  const { unmount } = render(<MahjongCsView />);
  let card = await myTable();
  expect(within(card).getByText("着順を選びました・同点の相手待ち")).toBeInTheDocument();
  fireEvent.click(within(card).getByRole("button", { name: "申告を修正" }));
  expect(screen.getByRole("button", { name: "3着" })).toHaveAttribute("aria-pressed", "true");
  unmount();

  mockGet(event(match({ status: "tiebreak", tiebreakMine: false, rankConflict: false,
    players: [player("自分", true, 40000, 1), player("相手1", false, 25000, 2), player("相手2", false, 25000, 2), player("相手3", false, 10000, 4)] })));
  render(<MahjongCsView />);
  card = await myTable();
  expect(within(card).getByText("同点の人が着順を選んでいます")).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: /着順|申告|入れる/ })).toBeNull();
});

test("選んだ着順が重なったら、対象でない人にも「着順が重なっています」と出す", async () => {
  mockGet(event(match({ status: "tiebreak", tiebreakMine: false, rankConflict: true,
    players: [player("自分", true, 40000, 1), player("相手1", false, 25000, 2), player("相手2", false, 25000, 2), player("相手3", false, 10000, 4)] })));
  render(<MahjongCsView />);
  expect(within(await myTable()).getByText("着順が重なっています。同点の人は着順を選び直してください")).toBeInTheDocument();
});

test("合計が100,000点でない卓は、卓の全員に合計を出して入れ直しを促す", async () => {
  mockGet(event(match({ totalMismatch: 99000,
    players: [player("自分", true, 40000), player("相手1", false, 30000), player("相手2", false, 20000), player("相手3", false, 9000)] })));
  render(<MahjongCsView />);
  const card = await myTable();
  expect(within(card).getByRole("alert")).toHaveTextContent("合計が 99,000 点です。10万点になるよう入れ直してください");
  expect(within(card).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
});

test("「申告する」は空欄でも押せる。押したら送らずに、足りない所をボタンの上に書いて欄を赤くし、欄へフォーカスする", async () => {
  mockGet(event(match()));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "点数を入れる" }));
  const input = screen.getByLabelText("最終持ち点");
  // 薄い「25000」は出さない（入力済みに見える）。例は欄の上
  expect(input).not.toHaveAttribute("placeholder");
  expect(screen.getByText("例：25,000")).toBeInTheDocument();
  const submit = screen.getByRole("button", { name: "申告する" });
  expect(submit).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent("持ち点を入れてください");
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(fetch).not.toHaveBeenCalledWith("/api/mahjong/cs/match", expect.anything());
  fireEvent.change(input, { target: { value: "32050" } });
  expect(screen.getByRole("alert")).toHaveTextContent("持ち点は100点単位で入れてください");
  fireEvent.change(input, { target: { value: "32000" } });
  expect(screen.queryByRole("alert")).toBeNull();
  // 「キャンセル」「申告する」は、スクロールする中身の外（シートの下）にある
  expect(submit.closest(".overflow-y-auto")).toBeNull();
  expect(input.closest(".overflow-y-auto")).not.toBeNull();
  fireEvent.click(submit);
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 32000, expectedStatus: "reporting" }));
});

test("旧方式（定員なし）: 着順を選ばずに押したら、送らずに「卓内順位を選んでください」", async () => {
  mockGet(event(match(), { capacity: null }));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "結果を申告" }));
  fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "32000" } });
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  expect(screen.getByRole("alert")).toHaveTextContent("卓内順位を選んでください");
  expect(fetch).not.toHaveBeenCalledWith("/api/mahjong/cs/match", expect.anything());
});

test("旧方式（定員なし）の麻雀は今までどおり着順も選ぶ", async () => {
  mockGet(event(match(), { capacity: null }));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "結果を申告" }));
  expect(screen.getByText("卓内順位")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "32000" } });
  fireEvent.click(screen.getByRole("button", { name: "2 着" }));
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 32000, rank: 2 }));
});

test("ポーカー: 「申告を修正」で前回のチップが、追加ハンドの修正では前回の追加ハンドの値が入っている", async () => {
  const p3 = (pts: (number | null)[]) => [player("自分", true, pts[0]), player("相手1", false, pts[1]), player("相手2", false, pts[2])];
  mockGet(event(match({ players: p3([12000, null, null]) })), "poker");
  const { unmount } = render(<MahjongCsView game="poker" />);
  fireEvent.click(await screen.findByRole("button", { name: "申告を修正" }));
  expect(screen.getByLabelText("終了時のチップ")).toHaveValue("12000");
  unmount();

  mockGet(event(match({ status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: true, tiebreakValue: 300, players: p3([100, 100, 10]) })), "poker");
  render(<MahjongCsView game="poker" />);
  fireEvent.click(await screen.findByRole("button", { name: "申告を修正" }));
  expect(screen.getByLabelText("追加ハンドのチップ")).toHaveValue("300");
});

test("開催日は JST の日付と曜日で出す（新しい画面は「10月10日（土）・8人」、今の画面は「開催日 10月10日（土）」）", async () => {
  mockGet(event(match(), { eventDate: "2026-10-10" }));
  const { unmount } = render(<MahjongCsView />);
  expect(await screen.findByText("10月10日（土）・8人")).toBeInTheDocument();
  expect(screen.queryByText("2026-10-10")).toBeNull();
  unmount();
  // 今の画面（旧方式）の見出しは変えない
  mockGet(event(match(), { eventDate: "2026-10-10", capacity: null }));
  render(<MahjongCsView />);
  expect(await screen.findByText("開催日 10月10日（土）")).toBeInTheDocument();
  expect(screen.queryByText("2026-10-10")).toBeNull();
});

test("麻雀の申告シートにも「卓の全員が入れた時点で確定し、そのあとは直せません」と出す", async () => {
  mockGet(event(match()));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "点数を入れる" }));
  expect(screen.getByText("卓の全員が入れた時点で確定し、そのあとは直せません。")).toBeInTheDocument();
});
