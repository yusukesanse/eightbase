/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { CS_NEW_VIEW_GAMES } from "@/lib/csSchedule";

// CS当日のお知らせ: 前の卓の「来ていた」申請を待つ間は申告できない／表彰に入った本人への一言／表彰台の空き位置は「該当なし」。
jest.mock("@/hooks/useAutoRefresh", () => ({ useAutoRefresh: () => {} }));

const player = (name: string, isMe = false, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}) =>
  ({ displayName: name, pictureUrl: "", points, rank, seed: false, isMe, ...over });
const match = (matchId: string, players: unknown[], over: Record<string, unknown> = {}) =>
  ({ matchId, label: `${matchId}卓`, status: "reporting", pendingSeats: [], tiebreakMine: false, players, ...over });
const event = (rounds: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds, ...over,
});
const mockGet = (ev: unknown, game: string) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    (url === `/api/${game}/cs` ? { event: ev, entered: true } : { success: true }) })) as jest.Mock;
};
afterEach(() => jest.restoreAllMocks());

const WAITING = "前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。";

describe("前の卓の申請を待っている卓", () => {
  const rounds = (waiting: boolean, players: unknown[]) => [
    { type: "final", label: "決勝", advanceCount: 1, matches: [match("決勝", players, waiting ? { waitingUpstreamRedo: true } : {})] }];

  test.each(["mahjong", "poker", "darts", "billiards"] as const)("%s: 申告のボタンを出さず、待っていることを伝える", async (game) => {
    const players = game === "billiards" ? [player("自分", true), player("相手")] : [player("自分", true), player("相手1"), player("相手2"), player("相手3")];
    mockGet(event(rounds(true, players)), game);
    render(<MahjongCsView game={game} />);
    const card = await screen.findByRole("region", { name: "あなたの卓" });
    // 新しい画面でも麻雀は「卓」と呼ぶ。ポーカー・ダーツは「前の卓」を「前の試合」と呼ぶ。ビリヤードは今の文言のまま
    expect(within(card).getByText(CS_NEW_VIEW_GAMES.includes(game) && game !== "mahjong" ? WAITING.replace("前の卓", "前の試合") : WAITING)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /申告|欠席|入れる/ })).toBeNull();
  });

  test("待っていなければ今までどおり申告できる", async () => {
    mockGet(event(rounds(false, [player("自分", true), player("相手1"), player("相手2")])), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await screen.findByRole("region", { name: "あなたの卓" });
    expect(within(card).getByRole("button", { name: "チップを入れる" })).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).toBeNull();
  });

  test("席がまだ埋まっていない卓では、席待ちの案内を優先する（申請の案内は重ねない）", async () => {
    mockGet(event([{ type: "final", label: "決勝", advanceCount: 1, matches: [
      match("決勝", [player("自分", true), player("相手1")], { waitingUpstreamRedo: true, pendingSeats: ["予選B卓 1位"] })] }]), "poker");
    render(<MahjongCsView game="poker" />);
    const card = await screen.findByRole("region", { name: "あなたの卓" });
    expect(within(card).getByText("決勝に進みました。相手が決まるのを待っています")).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(screen.queryByRole("button", { name: /申告|欠席|入れる/ })).toBeNull();
    // 誰を待っているかは試合の画面に出す
    fireEvent.click(within(card).getByRole("button", { name: "試合をひらく" }));
    expect(within(screen.getByRole("region", { name: "試合" })).getByText("予選B卓の1位を待っています")).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(screen.queryByRole("button", { name: /申告|欠席|入れる/ })).toBeNull();
  });

  test("自分の卓でなければ案内は出さない", async () => {
    mockGet(event(rounds(true, [player("他人1"), player("他人2"), player("他人3")])), "poker");
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("button", { name: /^決勝（.*）をひらく$/ }));
    expect(screen.getByRole("region", { name: "試合" })).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).toBeNull();
  });
});

describe("表彰に入った本人への一言", () => {
  // 決勝卓が確定した大会。me は自分の着順（0 は卓にいない）
  const finishedEvent = (me: number, over: Record<string, unknown> = {}) => event([{ type: "final", label: "決勝", advanceCount: 1, matches: [
    match("決勝", [1, 2, 3, 4].map((rank) => player(`選手${rank}`, rank === me, 50000 - rank * 10000, rank)), { status: "completed" })] }],
  { status: "finished", champion: { displayName: "選手1", pictureUrl: "" }, ...over });
  const mine = () => screen.queryByRole("region", { name: "あなたの結果" });

  test.each([[1, "優勝おめでとうございます"], [2, "2位でした"], [3, "3位でした"]] as const)("%i位の人には「%s」", async (rank, text) => {
    mockGet(finishedEvent(rank), "mahjong");
    render(<MahjongCsView />);
    await screen.findByRole("region", { name: "表彰台" });
    expect(within(mine()!).getByText(text)).toBeInTheDocument();
  });

  test.each([4, 0])("表彰の外の人（%i）には出さない", async (rank) => {
    mockGet(finishedEvent(rank), "mahjong");
    render(<MahjongCsView />);
    await screen.findByRole("region", { name: "表彰台" });
    expect(mine()).toBeNull();
  });

  test("決勝が未確定の間は出さない", async () => {
    const ev = finishedEvent(1, { status: "running", champion: null });
    (ev.rounds as { matches: { status: string }[] }[])[0].matches[0].status = "reporting";
    mockGet(ev, "mahjong");
    render(<MahjongCsView />);
    await screen.findByRole("tablist");
    expect(mine()).toBeNull();
  });

  test("欠席の人は表彰に入らないので出さない", async () => {
    const ev = event([{ type: "final", label: "決勝", advanceCount: 1, matches: [
      match("決勝", [player("選手1", false, 100, 1), player("自分", true, null, 2, { absent: true })], { status: "completed" })] }],
    { status: "finished", champion: { displayName: "選手1", pictureUrl: "" }, podium: { gold: { displayName: "選手1", pictureUrl: "" }, silver: null, bronze: null } });
    mockGet(ev, "poker");
    render(<MahjongCsView game="poker" />);
    await screen.findByRole("region", { name: "表彰台" });
    expect(mine()).toBeNull();
  });

  // ビリヤードの銅は3位決定戦の勝者（決勝卓にはいない）
  const billiards = (thirdDone: boolean, meWins = true) => event([
    { type: "third", label: "3位決定戦", advanceCount: 1, matches: [match("3位決定戦", thirdDone
      ? [player("自分", true, null, meWins ? 1 : 2), player("相手", false, null, meWins ? 2 : 1)] : [player("自分", true), player("相手")],
    thirdDone ? { status: "completed" } : {})] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [match("決勝", [player("金の人", false, null, 1), player("銀の人", false, null, 2)], { status: "completed" })] },
  ], thirdDone ? { status: "finished", champion: { displayName: "金の人", pictureUrl: "" }, podium: {
    gold: { displayName: "金の人", pictureUrl: "" }, silver: { displayName: "銀の人", pictureUrl: "" },
    bronze: { displayName: meWins ? "自分" : "相手", pictureUrl: "" } } } : {});

  test("ビリヤード: 3位決定戦の勝者には「3位でした」。敗者には出さない", async () => {
    mockGet(billiards(true), "billiards");
    const first = render(<MahjongCsView game="billiards" />);
    await screen.findByRole("region", { name: "表彰台" });
    expect(within(mine()!).getByText("3位でした")).toBeInTheDocument();
    first.unmount();
    mockGet(billiards(true, false), "billiards");
    render(<MahjongCsView game="billiards" />);
    await screen.findByRole("region", { name: "表彰台" });
    expect(mine()).toBeNull();
  });

  test("ビリヤード: 3位決定戦が確定するまでは出さない", async () => {
    mockGet(billiards(false), "billiards");
    render(<MahjongCsView game="billiards" />);
    await screen.findByRole("tablist");
    expect(mine()).toBeNull();
  });
});

test("表彰台: 2位・3位が欠席などでいないときは、その位置に「該当なし」と出す（枠を消さない）", async () => {
  const ev = event([{ type: "final", label: "決勝", advanceCount: 1, matches: [
    match("決勝", [player("選手1", false, 100, 1), player("選手3", false, 50, 3), player("来ない人", false, null, 4, { absent: true })], { status: "completed" })] }],
  { status: "finished", champion: { displayName: "選手1", pictureUrl: "" },
    podium: { gold: { displayName: "選手1", pictureUrl: "" }, silver: null, bronze: { displayName: "選手3", pictureUrl: "" } } });
  mockGet(ev, "poker");
  render(<MahjongCsView game="poker" />);
  const podium = await screen.findByRole("region", { name: "表彰台" });
  expect(within(podium).getByText("2位")).toBeInTheDocument();
  expect(within(podium).getAllByText("該当なし")).toHaveLength(1);
  expect(within(podium).getByText("選手3")).toBeInTheDocument();
});

test("表彰台: 決勝の2位・3位が欠席なら、両方の位置に「該当なし」と出す（サーバーの表彰は金だけ）", async () => {
  const ev = event([{ type: "final", label: "決勝", advanceCount: 1, matches: [
    match("決勝", [player("選手1", false, 100, 1), player("来ない人A", false, null, 2, { absent: true }), player("来ない人B", false, null, 3, { absent: true })],
      { status: "completed" })] }],
  { status: "finished", champion: { displayName: "選手1", pictureUrl: "" }, podium: { gold: { displayName: "選手1", pictureUrl: "" }, silver: null, bronze: null } });
  mockGet(ev, "poker");
  render(<MahjongCsView game="poker" />);
  const podium = await screen.findByRole("region", { name: "表彰台" });
  expect(within(podium).getByText("選手1")).toBeInTheDocument();
  expect(within(podium).getByText("2位")).toBeInTheDocument();
  expect(within(podium).getByText("3位")).toBeInTheDocument();
  expect(within(podium).getAllByText("該当なし")).toHaveLength(2);
  expect(within(podium).queryByText(/来ない人/)).toBeNull();
});
