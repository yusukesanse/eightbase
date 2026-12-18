/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { BilliardsLeagueView } from "@/components/billiards/BilliardsLeagueView";
import { backToBracket, unfold } from "./csTestHelpers";

// CS タブ以外の中身はこのテストの対象外（通信を増やさないよう空にする）
jest.mock("@/components/billiards/BilliardsLeagueBoard", () => ({ BilliardsLeagueBoard: () => null }));
jest.mock("@/components/billiards/BilliardsJoinTab", () => ({ BilliardsJoinTab: () => null }));
jest.mock("@/components/billiards/BilliardsMatchLogTab", () => ({ BilliardsMatchLogTab: () => null }));
jest.mock("@/components/billiards/BilliardsRulesTab", () => ({ BilliardsRulesTab: () => null }));

// ビリヤードのCSは新しい画面（大会の画面 → 試合の画面。台は1台なので「第n試合」と呼ぶ）。
// dartsCsView.test.tsx と同じく、ネットワーク境界だけを fetch のモックで固定し、表示と操作は実コンポーネントを使う。
const player = (name: string, isMe = false, rank: number | null = null, claimed = false) =>
  ({ displayName: name, pictureUrl: "", points: rank == null ? null : rank === 1 ? 1 : 0, rank, seed: false, isMe, claimed });
const match = (over: Record<string, unknown> = {}) => ({ matchId: "S1", label: "準決勝A卓", status: "reporting", advanceCount: 1,
  pendingSeats: [], tiebreakMine: false, myClaim: null, players: [player("自分", true), player("相手")], ...over });
const event = (matches: unknown[] = [match()], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ビリヤードCS", eventDate: "2099-12-01", status: "running", capacity: 4,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 4, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [
    // もう1つの準決勝（第2試合）。空席の札「準決勝B卓 勝者／敗者」の出どころ
    { type: "prelim", label: "準決勝", advanceCount: 1, matches: [...matches, match({ matchId: "S2", label: "準決勝B卓", players: [player("別の2人目"), player("別の3人目")] })] },
    { type: "third", label: "3位決定戦", advanceCount: 1, matches: [{ matchId: "T", label: "3位決定戦", status: "reporting", advanceCount: 1,
      pendingSeats: ["準決勝A卓 敗者", "準決勝B卓 敗者"], tiebreakMine: false, myClaim: null, players: [] }] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status: "reporting", advanceCount: 1,
      pendingSeats: ["準決勝A卓 勝者", "準決勝B卓 勝者"], tiebreakMine: false, myClaim: null, players: [] }] },
  ],
  ...over,
});
const mockGet = (ev: unknown) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/billiards/cs" ? { event: ev, entered: ev != null } : { success: true } })) as jest.Mock;
};
const myTable = () => screen.findByRole("region", { name: "あなたの卓" });
/** 選手の行は試合の画面にある。「あなたの卓」か一覧の札からひらいて、その画面を返す */
const openMine = async () => {
  fireEvent.click(within(await myTable()).getByRole("button", { name: "試合をひらく" }));
  return screen.getByRole("region", { name: "試合" });
};
const openTile = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("region", { name: "試合" });
};

afterEach(() => jest.restoreAllMocks());

test("ビリヤードのリーグ画面の CS タブは共通のCS画面で /api/billiards/cs を読む", async () => {
  mockGet(event());
  render(<BilliardsLeagueView />);
  fireEvent.click(await screen.findByRole("tab", { name: "CS" }));
  expect(await screen.findByText("ビリヤードCS")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith("/api/billiards/cs", expect.anything());
  expect(await screen.findByRole("button", { name: "勝った人を選ぶ" })).toBeInTheDocument();
});

test("受付中は「参加する」が出て、/api/billiards/cs/entry に送る", async () => {
  mockGet(event([], { status: "entry", myEntry: null, rounds: [],
    entryOpensAt: "2000-01-01T00:00:00+09:00", entryClosesAt: "2099-11-20T00:00:00+09:00" }));
  render(<MahjongCsView game="billiards" />);
  fireEvent.click(await screen.findByRole("button", { name: "参加する" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/billiards/cs/entry", expect.objectContaining({ method: "POST" })));
});

test("申告は「勝ったのは？」に自分か相手のボタンで答える。確認をはさんで /api/billiards/cs/match に送る（点数は入れない）", async () => {
  mockGet(event());
  render(<MahjongCsView game="billiards" />);
  fireEvent.click(await screen.findByRole("button", { name: "勝った人を選ぶ" }));
  expect(screen.getByText("勝ったのは？")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("button", { name: "自分（あなた）" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "相手" }));
  expect(screen.getByText("相手さんの勝ちで申告します。よろしいですか？")).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalledWith("/api/billiards/cs/match", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/billiards/cs/match", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ csEventId: "cs1", matchId: "S1", winner: "opponent", expectedStatus: "reporting" }),
  })));
});

test("自分だけ申告した間は「相手の申告待ち」と出て、出し直せる", async () => {
  mockGet(event([match({ myClaim: "me", players: [player("自分", true, null, true), player("相手")] })]));
  render(<MahjongCsView game="billiards" />);
  const card = await myTable();
  expect(within(card).getByText("申告済み・相手の申告待ち")).toBeInTheDocument();
  expect(within(card).getByText("あなたの申告: 自分の勝ち")).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
  expect(within(await openMine()).getByText("まだ申告していません")).toBeInTheDocument();
});

test("申告が食い違った卓は「確認待ち」と出し、2人で確かめて出し直すよう伝える。自分の申告も出す", async () => {
  mockGet(event([match({ status: "disputed", myClaim: "me", players: [player("自分", true, null, true), player("相手", false, null, true)] })]));
  render(<MahjongCsView game="billiards" />);
  const card = await openMine();
  expect(within(card).getByText("確認待ち")).toBeInTheDocument();
  expect(within(card).getByText("申告が食い違っています。2人で確かめて、どちらかが出し直してください")).toBeInTheDocument();
  expect(within(card).getByText("あなたの申告: 自分の勝ち")).toBeInTheDocument();
  fireEvent.click(within(card).getByRole("button", { name: "申告を出し直す" }));
  fireEvent.click(screen.getByRole("button", { name: "相手" }));
  fireEvent.click(screen.getByRole("button", { name: "申告する" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/billiards/cs/match", expect.objectContaining({
    body: JSON.stringify({ csEventId: "cs1", matchId: "S1", winner: "opponent", expectedStatus: "disputed" }),
  })));
});

test("準決勝は「勝者が決勝へ」（3位決定戦を飛ばす）、3位決定戦は「勝者が3位」、決勝は「勝者が優勝」", async () => {
  mockGet(event([match({ players: [player("別の人"), player("相手")] })]));
  render(<MahjongCsView game="billiards" />);
  // 段の見出し（準決勝・3位決定戦）と、決勝の札
  expect(await screen.findByText("勝者が決勝へ")).toBeInTheDocument();
  expect(screen.getByText("勝者が3位")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^決勝（勝者が優勝）/ })).toBeInTheDocument();
  expect(screen.queryByText(/位が/)).toBeNull();
  // 空席の札は試合の名前で呼ぶ（「卓」と呼ばない）
  const third = await openTile(/^3位決定戦（3位を決める）/);
  // 見出しの下と「進む先」の両方に出る
  expect(within(third).getAllByText("勝者が3位")).toHaveLength(2);
  expect(within(third).getByText("第1試合の敗者を待っています")).toBeInTheDocument();
  await backToBracket();
  const final = await openTile(/^決勝（勝者が優勝）/);
  expect(within(final).getByText("勝った人が優勝")).toBeInTheDocument();
  expect(within(final).getByText("第2試合の勝者を待っています")).toBeInTheDocument();
  expect(screen.queryByText(/位が/)).toBeNull();
});

test("確定した卓は 勝・敗 で出し、内部の点数（1・0）は出さない", async () => {
  mockGet(event([match({ status: "completed", players: [player("別の人", false, 2), player("相手", false, 1)] })]));
  render(<MahjongCsView game="billiards" />);
  // 一覧の札は「勝ち／負け」、ひらいた試合の行は 勝・敗
  const tile = await screen.findByRole("button", { name: /^第1試合（確定）/ });
  expect(within(tile).getByText("勝ち")).toBeInTheDocument();
  expect(within(tile).getByText("負け")).toBeInTheDocument();
  expect(tile.textContent!.replace("第1試合", "")).not.toMatch(/\d/);
  fireEvent.click(tile);
  const opened = screen.getByRole("region", { name: "試合" });
  const rows = within(opened).getByText("相手").closest("[data-cs-row]") as HTMLElement;
  expect(within(rows).getByText("勝")).toBeInTheDocument();
  expect(within(rows).getByText("次のラウンドへ進出")).toBeInTheDocument();
  expect(within(opened).getByText("敗")).toBeInTheDocument();
  expect(opened.textContent).not.toMatch(/\d\s*点/);
});

test("終了後の表彰台は金銀銅を出し、点数は出さない（銅は3位決定戦の勝者）", async () => {
  const done = event([match({ status: "completed", players: [player("自分", true, 1), player("相手", false, 2)] })], { status: "finished",
    champion: { displayName: "自分", pictureUrl: "" },
    podium: { gold: { displayName: "自分", pictureUrl: "" }, silver: { displayName: "決勝の相手", pictureUrl: "" }, bronze: { displayName: "銅の人", pictureUrl: "" } } });
  const rounds = done.rounds as { matches: Record<string, unknown>[] }[];
  rounds[2].matches[0] = { ...rounds[2].matches[0], status: "completed", pendingSeats: [], players: [player("自分", true, 1), player("決勝の相手", false, 2)] };
  rounds[1].matches[0] = { ...rounds[1].matches[0], status: "completed", pendingSeats: [], players: [player("銅の人", false, 1), player("相手", false, 2)] };
  mockGet(done);
  render(<MahjongCsView game="billiards" />);
  const podium = await screen.findByRole("region", { name: "表彰台" });
  expect(within(podium).getByText("自分")).toBeInTheDocument();
  expect(within(podium).getByText("決勝の相手")).toBeInTheDocument();
  expect(within(podium).getByText("銅の人")).toBeInTheDocument();
  expect(within(podium).queryByText(/決勝 \d/)).toBeNull();
});

test("旧形式（capacity なし）のビリヤードは申告ボタンを出さず、参加受付をしていないと伝える", async () => {
  mockGet(event([match()], { capacity: null, status: "setup" }));
  render(<MahjongCsView game="billiards" />);
  expect(await screen.findByText("このCSは旧形式のため参加受付をしていません")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /申告/ })).toBeNull();
});

// ---- レビュー指摘 ----

const withFinal = (thirdDone: boolean) => {
  const ev = event([match({ status: "completed", loserAdvances: true, players: [player("自分", true, 1), player("相手", false, 2)] })]);
  const rounds = ev.rounds as { matches: Record<string, unknown>[] }[];
  rounds[2].matches[0] = { ...rounds[2].matches[0], status: "completed", pendingSeats: [], players: [player("自分", true, 1), player("決勝の相手", false, 2)] };
  rounds[1].matches[0] = { ...rounds[1].matches[0], pendingSeats: [],
    ...(thirdDone ? { status: "completed", players: [player("銅の人", false, 1), player("相手", false, 2)] }
      : { players: [player("銅の人"), player("相手")] }) };
  // 終了すると（両方確定）サーバーが podium を返す
  if (thirdDone) Object.assign(ev, { status: "finished", podium: {
    gold: { displayName: "自分", pictureUrl: "" }, silver: { displayName: "決勝の相手", pictureUrl: "" }, bronze: { displayName: "銅の人", pictureUrl: "" } } });
  return ev;
};

test("決勝が先に確定しても、3位決定戦が確定するまで表彰台は出さない", async () => {
  mockGet(withFinal(false));
  render(<MahjongCsView game="billiards" />);
  expect(await screen.findByText("ビリヤードCS")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "表彰台" })).toBeNull();
});

test("決勝と3位決定戦の両方が確定すると、表彰台に金銀銅が出る", async () => {
  mockGet(withFinal(true));
  render(<MahjongCsView game="billiards" />);
  const podium = await screen.findByRole("region", { name: "表彰台" });
  for (const name of ["自分", "決勝の相手", "銅の人"]) expect(within(podium).getByText(name)).toBeInTheDocument();
});

test("準決勝の敗者は、3位決定戦へ進む卓なら確定後の行に「3位決定戦へ」と出る", async () => {
  mockGet(withFinal(false));
  render(<MahjongCsView game="billiards" />);
  const panel = await openTile(/^第1試合（確定）/);
  const loser = within(panel).getByText("相手").closest("[data-cs-row]") as HTMLElement;
  expect(within(loser).getByText("3位決定戦へ")).toBeInTheDocument();
  const winnerRow = within(panel).getByText("自分").closest("[data-cs-row]") as HTMLElement;
  expect(within(winnerRow).queryByText("3位決定戦へ")).toBeNull();
});

test("相手の勝ちで申告した間は「あなたの申告: 相手の勝ち」。未申告のときは出さない", async () => {
  mockGet(event([match({ myClaim: "opponent", players: [player("自分", true, null, true), player("相手")] })]));
  const { unmount } = render(<MahjongCsView game="billiards" />);
  expect(within(await myTable()).getByText("あなたの申告: 相手の勝ち")).toBeInTheDocument();
  unmount();
  mockGet(event());
  render(<MahjongCsView game="billiards" />);
  expect(within(await myTable()).queryByText(/あなたの申告/)).toBeNull();
});

test("開催日を「12月1日（火）」の形で出す（新しい画面は人数と並べる）", async () => {
  mockGet(event());
  render(<MahjongCsView game="billiards" />);
  expect(await screen.findByText("12月1日（火）・4人")).toBeInTheDocument();
});

test("欠席にされた人の「来ていた」申請は申請用の文言で出し、redoRequest として送る（通常の申告の「確定後は変更できません」を出さない）", async () => {
  mockGet(event([match({ status: "completed", canRedo: true,
    players: [{ ...player("自分", true, 2), absent: true }, player("相手", false, 1)] })]));
  render(<MahjongCsView game="billiards" />);
  fireEvent.click(await within(await myTable()).findByRole("button", { name: "来ていたことを申請する" }));
  expect(screen.getByRole("heading", { name: "来ていたことを申請する" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "自分（あなた）" }));
  expect(screen.getByText("あなたの勝ちで申請します。よろしいですか？")).toBeInTheDocument();
  expect(screen.queryByText(/確定後は変更できません/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "申請する" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/billiards/cs/match", expect.objectContaining({ method: "PATCH" })));
  const call = (fetch as jest.Mock).mock.calls.find(([u]) => u === "/api/billiards/cs/match");
  expect(JSON.parse(call[1].body)).toMatchObject({ action: "redoRequest", winner: "me" });
});
