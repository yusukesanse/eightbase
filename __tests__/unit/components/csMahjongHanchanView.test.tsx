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
  // 説明は1文だけ先に出し、残りは「くわしく」の中
  expect(screen.getByText("半荘ごとの自分の最終持ち点を入れてください（半荘2回）。")).toBeInTheDocument();
  expect(screen.getByText("画面を閉じても、入れた数字は残ります（「申告する」を押すまで送られません）。").closest("details")).not.toBeNull();
  const first = screen.getByLabelText("第1半荘の最終持ち点");
  const second = screen.getByLabelText("第2半荘の最終持ち点");
  expect(screen.queryByLabelText("第3半荘の最終持ち点")).toBeNull();
  // キーボードは欄を押したときだけ出す
  expect(first).not.toHaveFocus();
  // 空欄に薄い数字は出さない（入力済みに見える）。例は欄の上に書く
  expect(first).not.toHaveAttribute("placeholder");
  expect(screen.getAllByText("例：25,000")).toHaveLength(2);
  fireEvent.change(first, { target: { value: "32000" } });
  // 足りない欄があっても「申告する」は押せる。押したら送らずに、足りない欄を書いて赤くし、そこへフォーカスする
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  expect(screen.getByRole("alert")).toHaveTextContent("第2半荘の持ち点を入れてください");
  expect(sent()).toEqual([]);
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-invalid", "true");
  expect(first).toHaveAttribute("aria-invalid", "false");
  fireEvent.change(second, { target: { value: "1550" } });
  expect(screen.getByRole("alert")).toHaveTextContent("第2半荘の持ち点は100点単位で入れてください");
  fireEvent.change(second, { target: { value: "1500" } });
  expect(screen.queryByRole("alert")).toBeNull();
  // 符号は文字の2択。押しても数字は変わらず、マイナスのときは数字の前に「−」が出る
  expect(screen.getAllByRole("button", { name: "プラス" })[1]).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getAllByRole("button", { name: "マイナス" })[1]);
  expect(screen.getAllByRole("button", { name: "マイナス" })[1]).toHaveAttribute("aria-pressed", "true");
  expect(second).toHaveValue("1500");
  expect(second.previousElementSibling).toHaveTextContent("−");
  expect(first.previousElementSibling).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "m1", hanchanPoints: [32000, -1500], expectedStatus: "reporting" }]));
  // 送れたら、その試合の下書きは消す
  await waitFor(() => expect(sessionStorage.getItem("csHanchanDraft:m1")).toBeNull());
});

test("半荘が複数の卓の「来ていた」申請は、数を入れずに確認だけで送る", async () => {
  mockGet(event([p("自分", { absent: true, rank: 4 }), p("田中", { points: 60000, rank: 1, hanchanPoints: [30000, 30000] }),
    p("鈴木", { points: 50000, rank: 2, hanchanPoints: [25000, 25000] }), p("佐藤", { points: 40000, rank: 3, hanchanPoints: [20000, 20000] })],
  { status: "completed", canRedo: true }));
  render(<MahjongCsView />);
  fireEvent.click(await screen.findByRole("button", { name: "来ていたことを申請する" }));
  expect(screen.queryByLabelText(/最終持ち点/)).toBeNull();
  expect(screen.getByText(/半荘ごとの持ち点を申告してください/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "申請する" }));
  await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "m1", action: "redoRequest", expectedStatus: "completed" }]));
});

test("管理者が合計だけ入れた卓（半荘ごとの値が無い）は、全部「—」の表を出さずに一言で伝える（合計は選手の行に出ている）", async () => {
  mockGet(event([p("自分", { points: 90000, rank: 1 }), p("田中", { points: 60000, rank: 2 }), p("鈴木", { points: 30000, rank: 3 }), p("佐藤", { points: 20000, rank: 4 })],
    { status: "completed" }));
  render(<MahjongCsView />);
  await yours();
  fireEvent.click(screen.getAllByRole("button", { name: /予選A卓/ })[0]);
  expect(screen.queryByRole("region", { name: "半荘2回の結果" })).toBeNull();
  expect(screen.getByText("この卓は管理者が持ち点の合計で入力しました")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "卓" })).getByText("90,000")).toBeInTheDocument();
});

test("全員欠席で確定した卓は「管理者が入力」と出さない", async () => {
  mockGet(event(four.map((x, i) => ({ ...x, absent: true, rank: i + 1 })), { status: "completed" }));
  render(<MahjongCsView />);
  await screen.findByRole("heading", { name: "麻雀CS" });
  fireEvent.click(screen.getAllByRole("button", { name: /予選A卓/ })[0]);
  expect(screen.getByRole("region", { name: "卓" })).toBeInTheDocument();
  expect(screen.queryByText("この卓は管理者が持ち点の合計で入力しました")).toBeNull();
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

test("半荘8回の卓: 申告シートに欄が8つ出てまとめて送れる。結果の表は8列ぶん出て、名前の列がつぶれない幅を持つ（表は横に送れる）", async () => {
  const eight = (n: number) => Array.from({ length: 8 }, () => n);
  mockGet(event([p("自分"), p("田中", { points: 200000, hanchanPoints: eight(25000) }), p("鈴木"), p("佐藤")], { hanchanCount: 8 }));
  render(<MahjongCsView />);
  fireEvent.click(within(await yours()).getByRole("button", { name: "点数を入れる" }));
  expect(screen.getByText("半荘ごとの自分の最終持ち点を入れてください（半荘8回）。")).toBeInTheDocument();
  for (let i = 1; i <= 8; i++) fireEvent.change(screen.getByLabelText(`第${i}半荘の最終持ち点`), { target: { value: "25000" } });
  expect(screen.queryByLabelText("第9半荘の最終持ち点")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(sent()).toEqual([expect.objectContaining({ hanchanPoints: eight(25000) })]));
  fireEvent.click(screen.getAllByRole("button", { name: /予選A卓/ })[0]);
  const table = screen.getByRole("region", { name: "半荘8回の結果" });
  expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["名前", ...Array.from({ length: 8 }, (_, k) => `第${k + 1}`), "合計", "連対"]);
  expect(within(table).getByRole("columnheader", { name: "名前" }).className).toMatch(/min-w-/);
  expect(table.querySelector(".overflow-x-auto table")).not.toBeNull();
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

  test("進行中の試合ごとに半荘の回数を数字で入れられる（席が埋まっていない卓も・5回以上も）。入れただけでは送らず、Enter か「変更」で確認してから setHanchan を送る", async () => {
    mockAdmin(adminEvent());
    render(<SeasonMahjongCsPage />);
    const a = await screen.findByLabelText("予選A卓の半荘の回数");
    expect(a).toHaveAttribute("type", "number");
    expect(a).toHaveValue(1);
    expect(screen.getByLabelText("決勝卓の半荘の回数")).toHaveValue(2);
    const change = screen.getByRole("button", { name: "予選A卓の半荘の回数を変更" });
    // 今と同じ回数のままでは押せない
    expect(change).toBeDisabled();
    fireEvent.change(a, { target: { value: "8" } });
    expect(screen.queryByText("予選A卓を半荘8回に変えますか？")).toBeNull();
    expect(posts()).toEqual([]);
    fireEvent.keyDown(a, { key: "Enter" });
    expect(screen.getByText("予選A卓を半荘8回に変えますか？")).toBeInTheDocument();
    expect(posts()).toEqual([]);
    // やめられる（入れた数字は元に戻る）
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(screen.queryByText("予選A卓を半荘8回に変えますか？")).toBeNull();
    expect(a).toHaveValue(1);
    fireEvent.change(a, { target: { value: "8" } });
    fireEvent.click(change);
    fireEvent.click(screen.getByRole("button", { name: "変える" }));
    await waitFor(() => expect(posts()).toEqual([["/api/admin/mahjong/cs/cs1/fix", { action: "setHanchan", matchId: "A", count: 8 }]]));
  });

  test.each(["", "0", "-1", "1.5", "100", "1"])("半荘の回数に「%s」（空・1未満・小数・100以上・今と同じ）を入れても、確認は出ず送らない", async (value) => {
    mockAdmin(adminEvent());
    render(<SeasonMahjongCsPage />);
    const a = await screen.findByLabelText("予選A卓の半荘の回数");
    fireEvent.change(a, { target: { value } });
    expect(screen.getByRole("button", { name: "予選A卓の半荘の回数を変更" })).toBeDisabled();
    fireEvent.keyDown(a, { key: "Enter" });
    expect(screen.queryByText(/に変えますか？/)).toBeNull();
    expect(posts()).toEqual([]);
  });

  test("申告が入っている試合は「入っている申告が消えます」と確かめる。サーバーが断ったら理由を出す", async () => {
    mockAdmin(adminEvent(25000), { ok: false, body: { error: "次の卓に結果が入っているため変えられません" } });
    render(<SeasonMahjongCsPage />);
    fireEvent.change(await screen.findByLabelText("予選A卓の半荘の回数"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "予選A卓の半荘の回数を変更" }));
    expect(screen.getByText("入っている申告が消えます。予選A卓を半荘2回に変えますか？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "変える" }));
    expect(await screen.findByText("次の卓に結果が入っているため変えられません")).toBeInTheDocument();
    // 「申告が消えます」を確かめたことを付けて送る
    expect(posts()).toEqual([["/api/admin/mahjong/cs/cs1/fix", { action: "setHanchan", matchId: "A", count: 2, clear: true }]]);
  });

  test("確定済みの試合は回数を選べない", async () => {
    const ev = adminEvent(40000);
    ev.rounds[0].matches[0].status = "completed";
    mockAdmin(ev);
    render(<SeasonMahjongCsPage />);
    expect(await screen.findByLabelText("予選A卓の半荘の回数")).toBeDisabled();
    expect(screen.getByRole("button", { name: "予選A卓の半荘の回数を変更" })).toBeDisabled();
    expect(screen.getByText("確定済みの試合は変えられません")).toBeInTheDocument();
  });

  test("半荘が複数の試合の結果入力は「持ち点の合計（半荘N回）」を入れ、合計は 100,000 × 回数で確かめる", async () => {
    const ev = adminEvent();
    (ev.rounds[0].matches[0] as { hanchanCount?: number }).hanchanCount = 2;
    mockAdmin(ev);
    render(<SeasonMahjongCsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "結果入力" }));
    expect(screen.getByText(/持ち点の合計（半荘2回）を入力・合計200,000点/)).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox").filter((el) => within(el).queryByRole("option", { name: "順位" }));
    ["a", "b", "c", "d"].forEach((id, i) => {
      fireEvent.change(screen.getByLabelText(`選手${id}の持ち点の合計（半荘2回）`), { target: { value: String([40000, 30000, 20000, 10000][i]) } });
      fireEvent.change(selects[i], { target: { value: String(i + 1) } });
    });
    fireEvent.click(screen.getByRole("button", { name: /保存|確定/ }));
    expect(screen.getByText("合計が 100,000 点です（200,000点になる必要があります）")).toBeInTheDocument();
    expect(posts()).toEqual([]);
    fireEvent.change(screen.getByLabelText("選手aの持ち点の合計（半荘2回）"), { target: { value: "140000" } });
    fireEvent.click(screen.getByRole("button", { name: /保存|確定/ }));
    await waitFor(() => expect(posts()).toEqual([["/api/admin/mahjong/cs/cs1/fix", { action: "editMatch", matchId: "A",
      results: ["a", "b", "c", "d"].map((id, i) => ({ lineUserId: id, points: [140000, 30000, 20000, 10000][i], rank: i + 1 })) }]]));
  });
});
