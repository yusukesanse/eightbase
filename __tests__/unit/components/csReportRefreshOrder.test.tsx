/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { unfold } from "./csTestHelpers";

// 申告・欠席の直後に、更新前の表示が見えないこと: シートは CS を取り直し終えてから閉じる。
// 2回目の GET /cs をテストから解決して、「取り直し中はシートが残る」「閉じた時点で新しい表示になっている」を確かめる。
const player = (name: string, isMe = false, points: number | null = null, over: Record<string, unknown> = {}) =>
  ({ displayName: name, pictureUrl: "", points, rank: null, seed: false, isMe, ...over });
const event = (players: unknown[]) => ({
  csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [{ type: "prelim", label: "予選", advanceCount: 1, matches: [
    { matchId: "A", label: "予選A卓", status: "reporting", advanceCount: 1, pendingSeats: [], tiebreakMine: false, players }] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", pendingSeats: ["予選A卓 1位"], players: [] }] }],
});
/** 1回目の GET は before、2回目以降の GET は release() を呼ぶまで返さず after を返す。PATCH は patch の応答を返す。 */
function mockCs(game: string, before: unknown, after: unknown, patch: { ok: boolean; status?: number; body?: unknown } = { ok: true }) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let gets = 0;
  global.fetch = jest.fn(async (url: string) => {
    if (url !== `/api/${game}/cs`) return { ok: patch.ok, status: patch.status ?? 200, json: async () => patch.body ?? { success: true } };
    if (gets++ === 0) return { ok: true, json: async () => ({ event: before }) };
    await gate;
    return { ok: true, json: async () => ({ event: after }) };
  }) as jest.Mock;
  return { release: () => act(async () => { release(); }), reloading: () => waitFor(() => expect(gets).toBe(2)) };
}
// 新しい画面の種目（CS_NEW_VIEW_GAMES）は、選手の行と欠席の操作が試合の画面（麻雀は卓の画面）にある。「あなたの卓」からひらいて、その画面を返す
const myTable = async () => {
  const opened = screen.queryByRole("region", { name: /^(試合|卓)$/ });
  if (opened) return unfold(opened);
  const card = await screen.findByRole("region", { name: "あなたの卓" });
  const open = within(card).queryByRole("button", { name: /^(試合|卓)をひらく$/ });
  if (!open) return card;
  fireEvent.click(open);
  return unfold(screen.getByRole("region", { name: /^(試合|卓)$/ }));
};

afterEach(() => jest.restoreAllMocks());

test("申告: 取り直しが終わるまでシートは開いたままで送信ボタンは押せず、閉じた時点で申告後の表示になっている", async () => {
  const others = [player("相手1"), player("相手2"), player("相手3")];
  const cs = mockCs("mahjong", event([player("自分", true), ...others]), event([player("自分", true, 32000), ...others]));
  render(<MahjongCsView />);
  // 新しいCS画面（CS_NEW_VIEW_GAMES）: まだ申告していない人のボタンは「点数を入れる」
  fireEvent.click(await screen.findByRole("button", { name: "点数を入れる" }));
  fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "32000" } });
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await cs.reloading();
  // 送信中のボタンは「…」になり、押せない
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "…" })).toBeDisabled();
  await cs.release();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
});

test("欠席: 確認シートも取り直しが終わってから閉じ、閉じた時点で「欠席」と出ている", async () => {
  const cs = mockCs("poker",
    event([player("自分", true, 100), player("来ない人"), player("もう一人")]),
    event([player("自分", true, 100), player("来ない人", false, null, { absent: true }), player("もう一人")]));
  render(<MahjongCsView game="poker" />);
  fireEvent.click(within(await myTable()).getByRole("button", { name: "来ない人を欠席にする" }));
  fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
  await cs.reloading();
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "欠席にする" })).toBeDisabled();
  expect(within(await myTable()).queryByText("欠席")).toBeNull();
  await cs.release();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(within(await myTable()).getByText("欠席")).toBeInTheDocument();
});

test("欠席が拒否されたとき: 確認シートは閉じ、エラー文が画面に出る（シートの裏に隠れない）", async () => {
  const before = event([player("自分", true, 100), player("来ない人"), player("もう一人")]);
  mockCs("poker", before, before, { ok: false, status: 400, body: { error: "欠席にできません" } });
  render(<MahjongCsView game="poker" />);
  fireEvent.click(within(await myTable()).getByRole("button", { name: "来ない人を欠席にする" }));
  fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
  expect(await screen.findByText("欠席にできません")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("卓の状態が変わっていた（409）ときも、取り直しが終わってから申告シートを閉じる", async () => {
  const before = event([player("自分", true), player("相手1"), player("相手2")]);
  const cs = mockCs("poker", before, event([player("自分", true, null, { absent: true }), player("相手1"), player("相手2")]),
    { ok: false, status: 409, body: { error: "卓の状態が変わりました" } });
  render(<MahjongCsView game="poker" />);
  fireEvent.click(await screen.findByRole("button", { name: "チップを入れる" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "100" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "確認へ進む" }));
  fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button").at(-1)!);
  await cs.reloading();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await cs.release();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("あなたは欠席になっています。結果を申告すると欠席が外れます")).toBeInTheDocument();
});
