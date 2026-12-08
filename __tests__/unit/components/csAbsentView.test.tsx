/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";

// CS当日の「欠席」: 同卓の人が、来ない人を欠席にする／取り消す。画面は相手の ID を持たないので卓の中の並び位置で送る。
const player = (name: string, isMe = false, points: number | null = null, over: Record<string, unknown> = {}) =>
  ({ displayName: name, pictureUrl: "", points, rank: null, seed: false, isMe, ...over });
const event = (players: unknown[], over: Record<string, unknown> = {}, matchOver: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [{ type: "prelim", label: "予選", advanceCount: 1, matches: [
    { matchId: "A", label: "予選A卓", status: "reporting", advanceCount: 1, pendingSeats: [], tiebreakMine: false, players, ...matchOver }] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", pendingSeats: ["予選A卓 1位"], players: [] }] }],
  ...over,
});
const mockGet = (ev: unknown, game: string) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === `/api/${game}/cs` ? { event: ev, entered: true } : { success: true } })) as jest.Mock;
};
const myTable = () => screen.findByRole("region", { name: "あなたの卓" });
const sentBody = () => JSON.parse((fetch as jest.Mock).mock.calls.find(([url]) => String(url).endsWith("/cs/match"))![1].body);

afterEach(() => jest.restoreAllMocks());

test.each(["mahjong", "poker", "darts"] as const)("%s: 自分が申告済みなら、未申告の人にだけ「欠席にする」が出る。確認をはさんで並び位置で送る", async (game) => {
  mockGet(event([player("自分", true, 100), player("申告済み", false, 200), player("来ない人"), player("もう一人")]), game);
  render(<MahjongCsView game={game} />);
  const card = await myTable();
  expect(within(card).getAllByRole("button", { name: /を欠席にする$/ }).map((b) => b.getAttribute("aria-label")))
    .toEqual(["来ない人を欠席にする", "もう一人を欠席にする"]);
  fireEvent.click(within(card).getByRole("button", { name: "来ない人を欠席にする" }));
  expect(screen.getByText("来ない人さんを欠席にします。欠席の人はこの卓で最下位になります")).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalledWith(`/api/${game}/cs/match`, expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: true, expectedStatus: "reporting" }));
});

test("自分が未申告のあいだは「欠席にする」を出さない（点数を申告する種目）", async () => {
  mockGet(event([player("自分", true), player("相手1"), player("相手2")]), "poker");
  render(<MahjongCsView game="poker" />);
  const card = await myTable();
  expect(within(card).getByRole("button", { name: "結果を申告" })).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: /欠席/ })).toBeNull();
});

test("欠席の人には「欠席」と出て、同卓の人は「取り消す」を押せる", async () => {
  mockGet(event([player("自分", true), player("相手1", false, 100), player("来ない人", false, null, { absent: true })]), "darts");
  render(<MahjongCsView game="darts" />);
  const card = await myTable();
  expect(within(card).getByText("欠席")).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: "来ない人を欠席にする" })).toBeNull();
  fireEvent.click(within(card).getByRole("button", { name: "来ない人の欠席を取り消す" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: false, expectedStatus: "reporting" }));
});

test("自分が欠席にされているときは、申告すれば外れると分かる。他の人を欠席にはできない", async () => {
  mockGet(event([player("自分", true, null, { absent: true }), player("相手1", false, 100), player("相手2")]), "poker");
  render(<MahjongCsView game="poker" />);
  const card = await myTable();
  expect(within(card).getByText("あなたは欠席になっています。結果を申告すると欠席が外れます")).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "結果を申告" })).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: /欠席/ })).toBeNull();
});

test("自分の卓でなければ欠席のボタンは出ない（欠席の表示だけ出る）", async () => {
  mockGet(event([player("他人1", false, 100), player("他人2", false, null, { absent: true }), player("他人3")]), "poker");
  render(<MahjongCsView game="poker" />);
  expect(await screen.findByText("欠席")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /欠席/ })).toBeNull();
});

describe("ビリヤード", () => {
  const two = (me: Record<string, unknown> = {}, opp: Record<string, unknown> = {}) =>
    event([player("自分", true, null, me), player("相手", false, null, opp)]);

  test("自分が申告していなくても、未申告の相手を欠席にできる", async () => {
    mockGet(two(), "billiards");
    render(<MahjongCsView game="billiards" />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "相手を欠席にする" }));
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 1, absent: true, expectedStatus: "reporting" }));
  });

  test("申告済みの相手には「欠席にする」を出さない", async () => {
    mockGet(two({}, { claimed: true }), "billiards");
    render(<MahjongCsView game="billiards" />);
    expect(within(await myTable()).queryByRole("button", { name: /欠席/ })).toBeNull();
  });

  test("相手が欠席（勝ち上がりで持ち越し）なら、申告シートは自分の勝ちだけ選べる", async () => {
    mockGet(two({}, { absent: true }), "billiards");
    render(<MahjongCsView game="billiards" />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "勝敗を申告" }));
    expect(screen.getByText("相手は欠席です。自分の勝ちを申告すると確定します。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "自分（あなた）" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "相手" })).toBeNull();
  });
});
