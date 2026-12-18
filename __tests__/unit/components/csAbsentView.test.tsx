/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { CS_NEW_VIEW_GAMES } from "@/lib/csSchedule";
import { unfold } from "./csTestHelpers";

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
let unit = "試合";
const mockGet = (ev: unknown, game: string) => {
  unit = game === "mahjong" ? "卓" : "試合";
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === `/api/${game}/cs` ? { event: ev, entered: true } : { success: true } })) as jest.Mock;
};
// 新しい画面の種目（CS_NEW_VIEW_GAMES）は、選手の行と欠席の操作が試合の画面（麻雀は卓の画面）にある。「あなたの卓」からひらいて、その画面を返す
const myTable = async () => {
  const opened = screen.queryByRole("region", { name: unit });
  if (opened) return unfold(opened);
  const card = await screen.findByRole("region", { name: "あなたの卓" });
  const open = within(card).queryByRole("button", { name: `${unit}をひらく` });
  if (!open) return card;
  fireEvent.click(open);
  return unfold(screen.getByRole("region", { name: unit }));
};
const sentBody = () => JSON.parse((fetch as jest.Mock).mock.calls.find(([url]) => String(url).endsWith("/cs/match"))![1].body);

afterEach(() => jest.restoreAllMocks());

test.each(["mahjong", "poker", "darts"] as const)("%s: 自分が申告済みなら、未申告の人にだけ「欠席にする」が出る。確認をはさんで並び位置で送る", async (game) => {
  mockGet(event([player("自分", true, 100), player("申告済み", false, 200), player("来ない人"), player("もう一人")]), game);
  render(<MahjongCsView game={game} />);
  const card = await myTable();
  expect(within(card).getAllByRole("button", { name: /を欠席にする$/ }).map((b) => b.getAttribute("aria-label")))
    .toEqual(["来ない人を欠席にする", "もう一人を欠席にする"]);
  fireEvent.click(within(card).getByRole("button", { name: "来ない人を欠席にする" }));
  // 新しい画面でも麻雀は「卓」と呼ぶ。ポーカー・ダーツは「卓」を「試合」と呼ぶ
  expect(CS_NEW_VIEW_GAMES).toContain(game);
  expect(screen.getByText(`来ない人さんを欠席にします。欠席の人はこの${game === "mahjong" ? "卓" : "試合"}で最下位になります`)).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalledWith(`/api/${game}/cs/match`, expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: true, expectedStatus: "reporting" }));
});

test("自分が未申告のあいだは「欠席にする」を出さない（点数を申告する種目）", async () => {
  mockGet(event([player("自分", true), player("相手1"), player("相手2")]), "poker");
  render(<MahjongCsView game="poker" />);
  const card = await myTable();
  expect(within(card).getByRole("button", { name: "チップを入れる" })).toBeInTheDocument();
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
  // 新しい画面の種目は、欠席の操作が試合の画面にある。試合をひらいてから無いことを確かめる
  fireEvent.click((await screen.findAllByRole("button", { name: /をひらく$/ }))[0]);
  const opened = screen.getByRole("region", { name: "試合" });
  expect(within(opened).getByText("欠席")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /欠席/ })).toBeNull();
});

test("新しい画面（ポーカー）: 試合の画面は自分を一番上に出すが、欠席にする相手は卓の元の並び位置で送り、確認にもその人の名前が出る", async () => {
  mockGet(event([player("一番目"), player("来ない人"), player("自分", true, 100), player("もう一人", false, 300)]), "poker");
  render(<MahjongCsView game="poker" />);
  const table = await myTable();
  expect([...table.querySelectorAll("[data-cs-row]")].map((row) => row.textContent)).toEqual([
    expect.stringContaining("自分"), expect.stringContaining("一番目"), expect.stringContaining("来ない人"), expect.stringContaining("もう一人")]);
  fireEvent.click(within(table).getByRole("button", { name: "来ない人を欠席にする" }));
  expect(screen.getByText("来ない人さんを欠席にします。欠席の人はこの試合で最下位になります")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 1, absent: true, expectedStatus: "reporting" }));
});

test("新しい画面（ポーカー）: 「取り消す」も卓の元の並び位置で送る", async () => {
  mockGet(event([player("一番目", false, 200), player("来ない人", false, null, { absent: true }), player("自分", true, 100)]), "poker");
  render(<MahjongCsView game="poker" />);
  fireEvent.click(within(await myTable()).getByRole("button", { name: "来ない人の欠席を取り消す" }));
  await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 1, absent: false, expectedStatus: "reporting" }));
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
    fireEvent.click(within(await myTable()).getByRole("button", { name: "勝った人を選ぶ" }));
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

  test("麻雀: 着順を選び終えた人は、同じ同点の組でまだ選んでいない人を欠席にできる", async () => {
    mockGet(event([player("一位", false, 40000), player("自分", true, 20000), player("選んでいない人", false, 20000, pending), player("もう一人", false, 20000, pending)],
      {}, { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: true, tiebreakValue: 2, tieRankOptions: [2, 3, 4], rankConflict: false }), "mahjong");
    render(<MahjongCsView />);
    const card = await myTable();
    expect(within(card).queryByRole("button", { name: "一位を欠席にする" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "選んでいない人を欠席にする" }));
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "absent", targetIndex: 2, absent: true, expectedStatus: "tiebreak" }));
  });

  test("同点の組の外の人（追加勝負の対象でない人）には「欠席にする」を出さない", async () => {
    mockGet(event([player("自分", true, 40000), player("選んだ人", false, 20000), player("選んでいない人", false, 20000), player("もう一人", false, 20000)],
      {}, { status: "tiebreak", tiebreakMine: false, rankConflict: false }), "mahjong");
    render(<MahjongCsView />);
    const card = await myTable();
    expect(within(card).queryByRole("button", { name: /欠席/ })).toBeNull();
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

  test("欠席で確定した卓は、申請できる間だけ「あなたの卓」に出て「来ていたことを申請する」を押せる。値を入れて申請として送る", async () => {
    mockGet(done({}, { canRedo: true }), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await myTable();
    expect(within(card).getByText("あなたは欠席になっています。来ていた場合は申請してください。同じ試合の人が承認すると結果を決め直します")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /結果を入れる|欠席を取り消す/ })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    // 申告ではなく申請だと分かる文言にする
    expect(screen.queryByRole("button", { name: "申告する" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoRequest", points: 300, expectedStatus: "completed" }));
  });

  test("麻雀: 持ち点を入れ、確認をはさんで申請する", async () => {
    mockGet(event([player("一位", false, 50000, { rank: 1 }), player("二位", false, 30000, { rank: 2 }), player("三位", false, 20000, { rank: 3 }),
      player("自分", true, null, { rank: 4, absent: true })], {}, { status: "completed", canRedo: true }), "mahjong");
    render(<MahjongCsView />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "40000" } });
    expect(screen.queryByRole("button", { name: "申告する" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    expect(fetch).not.toHaveBeenCalledWith("/api/mahjong/cs/match", expect.anything());
    expect(screen.getByText("持ち点 40,000点 で、来ていたことを申請します。同卓の人が承認すると結果を決め直します")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoRequest", points: 40000, expectedStatus: "completed" }));
  });

  test("申請できない（次の卓が始まった・管理者が欠席にした）確定済みの卓にはボタンを出さない", async () => {
    mockGet(done({}), "poker");
    render(<MahjongCsView game="poker" />);
    await screen.findByText("CS");
    expect(screen.queryByRole("button", { name: "来ていたことを申請する" })).toBeNull();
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
    fireEvent.change(screen.getByLabelText("最終持ち点"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", points: 0, expectedStatus: "tiebreak" }));
  });

  test("追加勝負の値を出さずに欠席にされた本人（持ち点あり）は、追加勝負の値を出せば戻れる（自分の欠席の取り消しは無い）", async () => {
    mockGet(event([player("相手1", false, 100), player("相手2", false, 100), player("自分", true, 100, { absent: true })], {},
      { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false }), "darts");
    render(<MahjongCsView game="darts" />);
    const card = await myTable();
    expect(within(card).getByText("あなたは欠席になっています。追加スローを申告すると欠席が外れます")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /結果を申告|欠席を取り消す/ })).toBeNull();
    expect(within(card).getByRole("button", { name: "追加スローを申告" })).toBeInTheDocument();
  });

  test("追加勝負の値を出さずに欠席にされたまま確定した卓は、値を入れずに確認だけで申請する（持ち点のシートは出さない）", async () => {
    mockGet(event([player("勝った人", false, 100, { rank: 1 }), player("自分", true, 100, { rank: 2, absent: true })], {}, { status: "completed", canRedo: true }), "poker");
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "来ていたことを申請する" }));
    expect(screen.queryByLabelText("終了時のチップ")).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith("/api/poker/cs/match", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoRequest", expectedStatus: "completed" }));
  });

  test("ビリヤード: 欠席で負けになった本人は、勝敗を添えて申請する", async () => {
    mockGet(event([player("相手", false, 1, { rank: 1 }), player("自分", true, 0, { rank: 2, absent: true })], {}, { status: "completed", canRedo: true }), "billiards");
    render(<MahjongCsView game="billiards" />);
    fireEvent.click(within(await myTable()).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.click(screen.getByRole("button", { name: "自分（あなた）" }));
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoRequest", winner: "me", expectedStatus: "completed" }));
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

describe("確定済みの卓の「来ていた」申請と承認", () => {
  const AT = "2099-12-01T03:00:00.000Z";
  // 申請は確定済みの卓に付く。承認する人の「あなたの卓」は次の卓になっているので、卓カードとは別にお知らせとして出す
  const withRequest = (redoRequest: Record<string, unknown>, mePlayer = player("自分", true, 100, { rank: 1 })) =>
    event([mePlayer, player("申請した人", false, null, { rank: 2, absent: true })], {}, { status: "completed", redoRequest });
  const notice = () => screen.findByRole("region", { name: "欠席の申請" });

  test("同卓の人には申請のお知らせ（誰が・どの卓・申請の値）が出て、確認をはさんで承認できる。見ていた申請の時刻を付けて送る", async () => {
    mockGet(withRequest({ mine: false, displayName: "申請した人", requestedAt: AT, points: 300 }), "poker");
    render(<MahjongCsView game="poker" />);
    const box = await notice();
    expect(within(box).getByText("申請した人さんから「第1試合に来ていた」と申請がありました")).toBeInTheDocument();
    expect(within(box).getByText("申請のチップ: 300チップ")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "承認" }));
    expect(fetch).not.toHaveBeenCalledWith("/api/poker/cs/match", expect.anything());
    // 確認にも申請の値を出す
    expect(screen.getByRole("dialog")).toHaveTextContent("申請のチップ: 300チップ");
    fireEvent.click(screen.getByRole("button", { name: "承認する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoApprove", requestedAt: AT }));
  });

  test("全員の承認が要る申請で自分が承認し終えたら、ほかの人を待っていると出して、承認・却下のボタンは出さない", async () => {
    mockGet(withRequest({ mine: false, approved: true, displayName: "申請した人", requestedAt: AT, points: 300 }), "poker");
    render(<MahjongCsView game="poker" />);
    const box = await notice();
    expect(within(box).getByText("承認しました。結果が変わるほかの人の承認を待っています")).toBeInTheDocument();
    expect(within(box).queryByRole("button", { name: "承認" })).toBeNull();
    expect(within(box).queryByRole("button", { name: "却下" })).toBeNull();
  });

  test("却下も確認をはさんで送る。ビリヤードは誰の勝ちと申請したかが出る", async () => {
    mockGet(withRequest({ mine: false, displayName: "申請した人", requestedAt: AT, winnerName: "申請した人" }, player("自分", true, 1, { rank: 1 })), "billiards");
    render(<MahjongCsView game="billiards" />);
    const box = await notice();
    expect(within(box).getByText("申請の結果: 申請した人さんの勝ち")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "却下" }));
    fireEvent.click(screen.getByRole("button", { name: "却下する" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoReject", requestedAt: AT }));
  });

  test("ビリヤードも新しい画面なので、お知らせと確認の文言は「試合」と呼ぶ（「第1試合」「この試合」「次の試合」「同じ試合の人」）", async () => {
    mockGet(withRequest({ mine: false, displayName: "申請した人", requestedAt: AT, winnerName: "申請した人" }, player("自分", true, 1, { rank: 1 })), "billiards");
    const { unmount } = render(<MahjongCsView game="billiards" />);
    const box = await notice();
    expect(within(box).getByText("申請した人さんから「第1試合に来ていた」と申請がありました")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "承認" }));
    expect(screen.getByText("申請した人さんが来ていたと認めます。この試合の結果を決め直し、次の試合へ進んだ人が入れ替わることがあります")).toBeInTheDocument();
    unmount();
    mockGet(event([player("勝った人", false, 1, { rank: 1 }), player("自分", true, 0, { rank: 2, absent: true })], {},
      { status: "completed", redoRequest: { mine: true, displayName: "自分", requestedAt: AT, winnerName: "自分" } }), "billiards");
    render(<MahjongCsView game="billiards" />);
    expect(within(await notice()).getByText("第1試合に来ていたことを申請中です。同じ試合の人の承認を待っています")).toBeInTheDocument();
  });

  test("申請した本人には「申請中」と出て、取り下げられる（承認・却下は出ない）", async () => {
    mockGet(event([player("勝った人", false, 100, { rank: 1 }), player("自分", true, null, { rank: 2, absent: true })], {},
      { status: "completed", redoRequest: { mine: true, displayName: "自分", requestedAt: AT, points: 300 } }), "poker");
    render(<MahjongCsView game="poker" />);
    const box = await notice();
    expect(within(box).getByText("第1試合に来ていたことを申請中です。同じ試合の人の承認を待っています")).toBeInTheDocument();
    expect(within(box).queryByRole("button", { name: /承認|却下/ })).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "申請を取り下げる" }));
    await waitFor(() => expect(sentBody()).toEqual({ csEventId: "cs1", matchId: "A", action: "redoWithdraw" }));
  });

  test("承認が 409（申請が変わった）なら、理由を出して取り直す", async () => {
    let gets = 0;
    global.fetch = jest.fn(async (url: string) => (String(url).endsWith("/cs/match")
      ? { ok: false, status: 409, json: async () => ({ error: "申請の内容が変わりました。画面を更新してください" }) }
      : { ok: true, json: async () => { gets++; return { event: withRequest({ mine: false, displayName: "申請した人", requestedAt: AT, points: 300 }), entered: true }; } })) as jest.Mock;
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await notice()).getByRole("button", { name: "承認" }));
    fireEvent.click(screen.getByRole("button", { name: "承認する" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("申請の内容が変わりました。画面を更新してください");
    expect(gets).toBe(2);
  });

  test("承認の確認を開いている間に申請が差し替わったら、確認を閉じる（見ていない値を承認させない）", async () => {
    jest.useFakeTimers();
    try {
      let request = { mine: false, displayName: "申請した人", requestedAt: AT, points: 300 };
      global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ event: withRequest(request), entered: true }) })) as jest.Mock;
      render(<MahjongCsView game="poker" />);
      fireEvent.click(within(await notice()).getByRole("button", { name: "承認" }));
      expect(screen.getByRole("button", { name: "承認する" })).toBeInTheDocument();
      request = { ...request, requestedAt: "2099-12-01T03:05:00.000Z", points: 999 };
      await act(async () => { await jest.advanceTimersByTimeAsync(16000); });
      expect(within(await notice()).getByText("申請のチップ: 999チップ")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "承認する" })).toBeNull();
      expect(fetch).not.toHaveBeenCalledWith("/api/poker/cs/match", expect.anything());
    } finally {
      jest.useRealTimers();
    }
  });

  test("申請が無ければお知らせは出ない", async () => {
    mockGet(event([player("自分", true, 100), player("相手")]), "poker");
    render(<MahjongCsView game="poker" />);
    await myTable();
    expect(screen.queryByRole("region", { name: "欠席の申請" })).toBeNull();
  });
});
