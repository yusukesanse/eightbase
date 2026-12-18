/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";

// ダーツCSの「1試合＝3ゲーム」の画面: 3ゲームそれぞれの自分の順位をボタンで選んで送る／同点は「勝ち上がる人を選ぶ」／各人の値と合計ptの表。
// 1つの数で始まっている卓（threeGames が無い）は今までのシートのまま。
const p = (name: string, over: Record<string, unknown> = {}) =>
  ({ playerKey: `k-${name}`, displayName: name, pictureUrl: "", points: null, rank: null, seed: false, isMe: name === "自分", ...over });
const g = (countUp: number, zeroOne: number, cricket: number) => ({ countUp, zeroOne, cricket });
const event = (players: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ダーツCS", eventDate: "2026-12-18", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 5, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [
    { type: "prelim", label: "準決勝", advanceCount: 1, matches: [
      { matchId: "m1", label: "準決勝卓", status: "reporting", advanceCount: 1, pendingSeats: [], tiebreakMine: false, threeGames: true, players, ...over }] },
    { type: "final", label: "決勝", advanceCount: 3, matches: [
      { matchId: "f", label: "決勝卓", status: "reporting", advanceCount: 3, pendingSeats: ["準決勝卓 1位"], tiebreakMine: false, players: [p("王者"), p("挑戦者")] }] },
  ],
});
const mockGet = (ev: unknown) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    (url === "/api/darts/cs" ? { event: ev, entered: true } : { success: true }) })) as jest.Mock;
};
const sent = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/darts/cs/match").map(([, o]) => JSON.parse(o.body));
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const rankBtn = (game: string, rank: string) => within(screen.getByRole("group", { name: game })).getByRole("button", { name: rank });

afterEach(() => jest.restoreAllMocks());

test("3ゲームそれぞれ1位〜3位のボタンで順位を選び、確認してから送る（選んだボタンが分かる）", async () => {
  sessionStorage.clear();
  mockGet(event([p("自分"), p("田中"), p("鈴木")]));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "順位を入れる" }));
  // 3人の卓: 4位のボタンは無い
  expect(within(screen.getByRole("group", { name: "カウントアップ" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["1位", "2位", "3位"]);
  fireEvent.click(rankBtn("カウントアップ", "2位"));
  expect(rankBtn("カウントアップ", "2位")).toHaveAttribute("aria-pressed", "true");
  expect(rankBtn("カウントアップ", "1位")).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "確認へ進む" })).toBeDisabled();
  fireEvent.click(rankBtn("01（ゼロワン）", "1位"));
  fireEvent.click(rankBtn("クリケット", "3位"));
  fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
  expect(screen.getByText("この順位で申告します。よろしいですか？")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "m1", games: g(2, 1, 3), expectedStatus: "reporting" }]));
});

test("選べる順位は欠席でない人数まで（4人の卓で1人欠席なら3位まで）", async () => {
  sessionStorage.clear();
  mockGet(event([p("自分"), p("田中"), p("鈴木"), p("佐藤", { absent: true })]));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "順位を入れる" }));
  expect(within(screen.getByRole("group", { name: "クリケット" })).getAllByRole("button")).toHaveLength(3);
});

test("入れたあとは「申告を修正」になり、前の順位が選ばれている。試合の画面に各人の順位の表が出る（合計はそろうまで空）", async () => {
  mockGet(event([p("自分", { games: g(1, 2, 1) }), p("田中"), p("鈴木", { games: g(2, 1, 3) })]));
  render(<MahjongCsView game="darts" />);
  const card = await yours();
  fireEvent.click(within(card).getByRole("button", { name: "試合をひらく" }));
  const table = screen.getByRole("region", { name: "3ゲームの結果" });
  expect(within(table).getByRole("row", { name: /自分 1位 2位 1位 —/ })).toBeInTheDocument();
  expect(within(table).getByRole("row", { name: /田中 まだ まだ まだ —/ })).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "申告を修正" })[0]);
  expect(rankBtn("カウントアップ", "1位")).toHaveAttribute("aria-pressed", "true");
  expect(rankBtn("01（ゼロワン）", "2位")).toHaveAttribute("aria-pressed", "true");
});

test("同点: 同点でない同じ試合の人にも「勝ち上がる人を選ぶ」が出て、同点の人だけ選べる。確認してから送る", async () => {
  mockGet(event([p("田中", { points: 18.75, rank: 1, tied: true, tieRound: 1, games: g(1, 2, 1) }),
    p("鈴木", { points: 18.75, rank: 1, tied: true, tieRound: 1, games: g(2, 1, 1) }),
    p("自分", { points: 3, rank: 3, games: g(3, 3, 3) })], { status: "tiebreak" }));
  render(<MahjongCsView game="darts" />);
  const card = await yours();
  expect(card.textContent).not.toMatch(/追加スロー/);
  fireEvent.click(within(card).getByRole("button", { name: "勝ち上がる人を選ぶ" }));
  expect(screen.queryByRole("button", { name: "自分を選ぶ" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "鈴木を選ぶ" }));
  expect(screen.getByText("鈴木さんを勝ち上がりにします。よろしいですか？")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "決定する" }));
  await waitFor(() => expect(sent()).toEqual([
    { csEventId: "cs1", matchId: "m1", action: "pick", targetIndex: 1, targetName: "鈴木", tiebreakRound: 1, expectedStatus: "tiebreak" }]));
});

test("確定後: 表に各ゲームの順位と合計pt（小数も）が出る", async () => {
  mockGet(event([p("田中", { points: 20.5, rank: 1, games: g(1, 1, 1) }), p("自分", { points: 6.5, rank: 2, games: g(2, 1, 2) }),
    p("鈴木", { points: null, rank: 3, absent: true })], { status: "completed" }));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(await screen.findByRole("button", { name: /第1試合（確定）をひらく/ }));
  const table = screen.getByRole("region", { name: "3ゲームの結果" });
  expect(within(table).getByRole("row", { name: /田中 1位 1位 1位 20\.5pt/ })).toBeInTheDocument();
  expect(within(table).getByRole("row", { name: /鈴木 — — — 欠席/ })).toBeInTheDocument();
});

test("1つの数で始まっている卓（threeGames なし）は今までの入力欄のまま", async () => {
  mockGet(event([p("自分"), p("田中", { points: 540 })], { threeGames: undefined }));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "点数を入れる" }));
  expect(screen.getByLabelText("3ゲームの合計点")).toBeInTheDocument();
  expect(screen.queryByLabelText("カウントアップ")).toBeNull();
});

test("申告前に閉じても、選んだ順位は残る（注意書きも出る）", async () => {
  sessionStorage.clear();
  mockGet(event([p("自分"), p("田中"), p("鈴木")]));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "順位を入れる" }));
  expect(screen.getByText(/画面を閉じても、選んだ順位は残ります/)).toBeInTheDocument();
  fireEvent.click(rankBtn("カウントアップ", "1位"));
  fireEvent.click(rankBtn("01（ゼロワン）", "3位"));
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await waitFor(() => expect(screen.queryByRole("group", { name: "カウントアップ" })).toBeNull());
  fireEvent.click(within(await yours()).getByRole("button", { name: "順位を入れる" }));
  expect(rankBtn("カウントアップ", "1位")).toHaveAttribute("aria-pressed", "true");
  expect(rankBtn("01（ゼロワン）", "3位")).toHaveAttribute("aria-pressed", "true");
  expect(within(screen.getByRole("group", { name: "クリケット" })).queryByRole("button", { pressed: true })).toBeNull();
});

test("点数を入れていた頃の下書き（612 など）は未選択に戻り、選ぶまで確認へ進めない", async () => {
  sessionStorage.setItem("csDartsDraft:m1", JSON.stringify({ countUp: "612", zeroOne: "0", cricket: "240" }));
  mockGet(event([p("自分"), p("田中"), p("鈴木")]));
  render(<MahjongCsView game="darts" />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "順位を入れる" }));
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  expect(screen.getByRole("button", { name: "確認へ進む" })).toBeDisabled();
});
