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

describe("追加勝負の途中", () => {
  const pending = { tiebreakPending: true };

  test("ポーカー: 自分が今の回を出し終えていれば、まだ出していない同点の人を欠席にできる（状態 tiebreak を付けて送る）", async () => {
    mockGet(event([player("自分", true, 100), player("出した人", false, 100), player("出していない人", false, 100, pending), player("対象外", false, 50)],
      {}, { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: true, tiebreakValue: 5 }), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    expect(within(card).getAllByRole("button", { name: /を欠席にする$/ })).toHaveLength(1);
    fireEvent.click(within(card).getByRole("button", { name: "出していない人を欠席にする" }));
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: true, expectedStatus: "tiebreak" }));
  });

  test("麻雀: 着順選びの対象でない人は、まだ選んでいない人を欠席にできる", async () => {
    mockGet(event([player("自分", true, 40000), player("選んだ人", false, 20000), player("選んでいない人", false, 20000, pending), player("もう一人", false, 20000, pending)],
      {}, { status: "tiebreak", tiebreakMine: false, rankConflict: false }), "mahjong");
    render(<MahjongCsView />);
    const card = await myTable();
    expect(within(card).queryByRole("button", { name: "選んだ人を欠席にする" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "選んでいない人を欠席にする" }));
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: true, expectedStatus: "tiebreak" }));
  });

  test("自分が今の回をまだ出していなければ「欠席にする」は出ない。追加勝負の途中は、他の人の欠席の「取り消す」も出ない", async () => {
    mockGet(event([player("自分", true, 100, pending), player("出していない人", false, 100, pending), player("欠席の人", false, null, { absent: true })],
      {}, { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false }), "darts");
    render(<MahjongCsView game="darts" />);
    const card = await myTable();
    expect(within(card).getByRole("button", { name: "追加スローを申告" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /欠席/ })).toBeNull();
  });
});

describe("欠席にされた本人の画面", () => {
  const done = (me: Record<string, unknown>, matchOver: Record<string, unknown> = {}) =>
    event([player("勝った人", false, 100, { rank: 1 }), player("自分", true, null, { rank: 2, absent: true, ...me })], {}, { status: "completed", ...matchOver });

  test("欠席で確定した卓は、やり直せる間だけ「あなたの卓」に出て「自分の結果を入れる」を押せる。実際の状態（completed）を付けて送る", async () => {
    mockGet(done({}, { canRedo: true }), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    expect(within(card).getByText("あなたは欠席になっています。次の卓が始まるまでは、自分の結果を入れられます")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "自分の結果を入れる" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 300, expectedStatus: "completed" }));
  });

  test("やり直せない（次の卓が始まった）確定済みの卓にはボタンを出さない", async () => {
    mockGet(done({}), "poker");
    render(<MahjongCsView game="poker" />);
    await screen.findByText("CS");
    expect(screen.queryByRole("button", { name: "自分の結果を入れる" })).toBeNull();
  });

  test("M-3: 追加勝負の途中でも、来なかった本人は持ち点のシートで申告できる（取り消してもらう案内は出さない）", async () => {
    mockGet(event([player("相手1", false, 100), player("相手2", false, 100), player("自分", true, null, { absent: true })], {}, { status: "tiebreak" }), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    expect(within(card).queryByText(/取り消してもらってください/)).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "結果を申告" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 300, expectedStatus: "tiebreak" }));
  });

  test("麻雀: 着順選びの途中でも、来なかった本人には持ち点のシートを出す", async () => {
    mockGet(event([player("相手1", false, 40000), player("相手2", false, 30000), player("相手3", false, 30000), player("自分", true, null, { absent: true })],
      {}, { status: "tiebreak" }), "mahjong");
    render(<MahjongCsView />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "結果を申告" }));
    expect(screen.getByText("最終持ち点")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("25000"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 0, expectedStatus: "tiebreak" }));
  });

  test("追加勝負の値を出さずに欠席にされた本人（持ち点あり）は、自分の欠席を取り消して戻る", async () => {
    mockGet(event([player("相手1", false, 100), player("相手2", false, 100), player("自分", true, 100, { absent: true })], {}, { status: "tiebreak" }), "darts");
    render(<MahjongCsView game="darts" />);
    const card = await myTable();
    expect(within(card).queryByRole("button", { name: "結果を申告" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "自分の欠席を取り消す" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: false, expectedStatus: "tiebreak" }));
  });

  test("追加勝負の値を出さずに欠席にされたまま確定した卓は、やり直せる間「自分の欠席を取り消す」で戻る（持ち点のシートは出さない）", async () => {
    mockGet(event([player("勝った人", false, 100, { rank: 1 }), player("自分", true, 100, { rank: 2, absent: true })], {}, { status: "completed", canRedo: true }), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    expect(within(card).queryByRole("button", { name: "自分の結果を入れる" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "自分の欠席を取り消す" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 1, absent: false, expectedStatus: "completed" }));
  });

  test("ビリヤード: 欠席で負けになった本人は「自分の結果を入れる」から勝敗を申告できる", async () => {
    mockGet(event([player("相手", false, 1, { rank: 1 }), player("自分", true, 0, { rank: 2, absent: true })], {}, { status: "completed", canRedo: true }), "billiards");
    render(<MahjongCsView game="billiards" />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "自分の結果を入れる" }));
    fireEvent.click(screen.getByRole("button", { name: "自分（あなた）" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", winner: "me", expectedStatus: "completed" }));
  });

  test("M-2: 送信中は欠席のボタンを押せない", async () => {
    let release = () => {};
    global.fetch = jest.fn((url: string) => (String(url).endsWith("/cs/match")
      ? new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => ({ success: true }) }); })
      : Promise.resolve({ ok: true, json: async () => ({ event: event([player("自分", true, 100), player("来ない人"), player("欠席の人", false, null, { absent: true })]), entered: true }) }))) as jest.Mock;
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    fireEvent.click(within(card).getByRole("button", { name: "欠席の人の欠席を取り消す" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "来ない人を欠席にする" })).toBeDisabled());
    release();
    await waitFor(() => expect(within(card).getByRole("button", { name: "来ない人を欠席にする" })).toBeEnabled());
  });
});
