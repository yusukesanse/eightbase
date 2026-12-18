/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { backToBracket, unfold } from "./csTestHelpers";

// 利用者のCS画面（新しいデザイン）をポーカーで固定する。ネットワーク境界だけを fetch のモックにし、表示と操作は実コンポーネントを使う。
type P = { displayName: string; pictureUrl: string; points: number | null; rank: number | null; seed: boolean; isMe: boolean; [k: string]: unknown };
const p = (name: string, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}): P =>
  ({ playerKey: `sample-${name}`, displayName: name, pictureUrl: "", points, rank, seed: false, isMe: name === "自分", ...over });
const match = (matchId: string, label: string, players: P[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [] as string[], tiebreakMine: false, players, ...over });
const event = (rounds: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ポーカーチャンピオンシップ", eventDate: "2026-12-17", status: "running", capacity: 12,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 12, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds, ...over,
});
const FINAL_SEATS = ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位", "準決勝B卓 2位"];
const A = [p("自分"), p("田中"), p("鈴木"), p("佐藤"), p("高橋"), p("伊藤")];
const B = [p("渡辺"), p("中村"), p("小林"), p("加藤"), p("吉田"), p("山本")];
// 本番で確定している形: 6人卓が2つ（自動の卓名）→ 4人の決勝
const bracket = (a: unknown = match("a", "準決勝A卓", A), b: unknown = match("b", "準決勝B卓", B),
  f: unknown = match("f", "決勝卓", [], { advanceCount: 3, pendingSeats: FINAL_SEATS })) => [
  { type: "prelim", label: "準決勝", advanceCount: 2, matches: [a, b] },
  { type: "final", label: "決勝", advanceCount: 3, matches: [f] },
];
let current: unknown;
const mockGet = (ev: unknown) => {
  current = ev;
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/poker/cs" ? { event: current, entered: true } : { success: true } })) as jest.Mock;
};
const gets = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/poker/cs").length;
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const tile = (name: RegExp | string) => screen.getByRole("button", { name });
const matchScreen = () => screen.getByRole("region", { name: "試合" });
const sent = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/poker/cs/match").map(([, o]) => JSON.parse(o.body));

afterEach(() => jest.restoreAllMocks());

describe("大会の画面", () => {
  test("始まる前: 大会名・開催日・人数、自動の卓名は「第n試合」、決勝は「決勝」。自分の試合と順番、空席の札も読み替える", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="poker" />);
    expect(await screen.findByRole("heading", { name: "ポーカーチャンピオンシップ" })).toBeInTheDocument();
    expect(screen.getByText("12月17日（木）・12人")).toBeInTheDocument();
    const card = await yours();
    expect(within(card).getByText("あなたは第1試合")).toBeInTheDocument();
    expect(within(card).getByText("最初の試合です")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "チップを入れる" })).toBeInTheDocument();
    expect(tile("第1試合（次の試合）をひらく")).toBeInTheDocument();
    expect(tile("第2試合（→ 決勝へ）をひらく")).toBeInTheDocument();
    const final = tile("決勝（1位が優勝）をひらく");
    expect(within(final).getByText("第3試合・1位が優勝")).toBeInTheDocument();
    expect(within(final).getByText("第1試合 1位")).toBeInTheDocument();
    expect(within(final).getByText("第2試合 2位")).toBeInTheDocument();
    expect(screen.getByText("上位2名が決勝へ")).toBeInTheDocument();
    // 元の卓名は一覧に出さない
    expect(screen.queryByText("準決勝A卓")).toBeNull();
  });

  test("管理者が付けた卓名はそのまま出す。空席の札もその名前のまま", async () => {
    mockGet(event(bracket(match("a", "ひまわり卓", A), match("b", "準決勝B卓", B),
      match("f", "ファイナルテーブル", [], { advanceCount: 3, pendingSeats: ["ひまわり卓 1位", "準決勝B卓 1位"] }))));
    render(<MahjongCsView game="poker" />);
    expect(within(await yours()).getByText("あなたはひまわり卓")).toBeInTheDocument();
    expect(tile("ひまわり卓（次の試合）をひらく")).toBeInTheDocument();
    expect(tile("第2試合（→ ファイナルテーブルへ）をひらく")).toBeInTheDocument();
    const final = tile(/^ファイナルテーブル（/);
    expect(within(final).getByText("ひまわり卓 1位")).toBeInTheDocument();
    expect(within(final).getByText("第2試合 1位")).toBeInTheDocument();
  });

  test("途中: 1人以上が申告した試合は「対戦中 n/m」（欠席の人は数えない）。順番が後ろの試合でも申告できる", async () => {
    const a = match("a", "準決勝A卓", [p("田中", 100), p("鈴木", null, null, { absent: true }), p("佐藤"), p("高橋")]);
    const b = match("b", "準決勝B卓", [p("自分"), p("渡辺"), p("中村")]);
    mockGet(event(bracket(a, b)));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    expect(tile("第1試合（対戦中 1/3）をひらく")).toBeInTheDocument();
    expect(within(card).getByText("あなたは第2試合")).toBeInTheDocument();
    expect(within(card).getByText("前に1試合あります")).toBeInTheDocument();
    // 順番は目安。前の試合が終わっていなくても申告できる
    fireEvent.click(within(card).getByRole("button", { name: "チップを入れる" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "9000" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "b", points: 9000, expectedStatus: "reporting" }]));
  });

  test("確定した試合は順位と点数を出し、勝ち上がった人が決勝の席に入る。自分は「決勝に進みました」", async () => {
    const a = match("a", "準決勝A卓", [p("自分", 18500, 2), p("田中", 21000, 1), p("鈴木", 8200, 3)], { status: "completed" });
    const f = match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位", "準決勝B卓 2位"] });
    mockGet(event(bracket(a, match("b", "準決勝B卓", B), f)));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    expect(within(card).getByText("あなたは決勝")).toBeInTheDocument();
    expect(within(card).getByText("決勝に進みました。相手が決まるのを待っています")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /入れる|申告/ })).toBeNull();
    const done = tile("第1試合（確定）をひらく");
    expect(within(done).getByText("21,000")).toBeInTheDocument();
    expect(within(done).getByText("18,500")).toBeInTheDocument();
    expect(tile("第2試合（次の試合）をひらく")).toBeInTheDocument();
  });

  test("参加していない人には「あなたの卓」を出さない。表は見られる", async () => {
    mockGet(event(bracket(match("a", "準決勝A卓", B), match("b", "準決勝B卓", [p("他1"), p("他2")])), { myEntry: null }));
    render(<MahjongCsView game="poker" />);
    expect(await screen.findByRole("button", { name: /^第1試合/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "あなたの卓" })).toBeNull();
    expect(screen.queryByRole("button", { name: /入れる|申告|欠席/ })).toBeNull();
  });

  test("途中で負けた人には、どこで終わったかと順位を出す", async () => {
    const a = match("a", "準決勝A卓", [p("自分", 500, 3), p("田中", 21000, 1), p("鈴木", 8200, 2)], { status: "completed" });
    mockGet(event(bracket(a, match("b", "準決勝B卓", B), match("f", "決勝卓", [p("田中"), p("鈴木")], { pendingSeats: ["準決勝B卓 1位"] }))));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    expect(within(card).getByText("準決勝で終わりました（3位）")).toBeInTheDocument();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  test("「選手」: 勝ち残り／ここまで を、今いる試合と順位つきで出す", async () => {
    const a = match("a", "準決勝A卓", [p("自分", 18500, 2), p("田中", 21000, 1), p("鈴木", 8200, 3), p("佐藤", null, 4, { absent: true })], { status: "completed" });
    const f = match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位"] });
    mockGet(event(bracket(a, match("b", "準決勝B卓", [p("渡辺"), p("中村")]), f)));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("tab", { name: "選手 6" }));
    const alive = screen.getByRole("region", { name: "勝ち残り" });
    expect(within(alive).getByText("4人")).toBeInTheDocument();
    expect(within(alive).getByText("田中").closest("div")).toHaveTextContent("決勝");
    expect(within(alive).getByText("渡辺").closest("div")).toHaveTextContent("第2試合");
    const out = screen.getByRole("region", { name: "ここまで" });
    expect(within(out).getByText("鈴木").closest("div")).toHaveTextContent("第1試合 3位");
    expect(within(out).getByText("佐藤").closest("div")).toHaveTextContent("第1試合 欠席");
    expect(screen.queryByRole("button", { name: /^第1試合/ })).toBeNull();
  });
});

describe("試合の画面", () => {
  test("8人の試合: 帯に「申告ずみ n/m」と「まだ」の名前、一覧は自分が一番上。戻るボタンで大会へ", async () => {
    const eight = [p("田中", 100), p("鈴木"), p("自分", 300), p("佐藤", 50), p("高橋"), p("伊藤", 10), p("渡辺"), p("中村", 5)];
    mockGet(event(bracket(match("a", "準決勝A卓", eight))));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
    const view = matchScreen();
    expect(within(view).getByRole("heading", { name: "第1試合" })).toBeInTheDocument();
    expect(within(view).getByText("準決勝・上位2名が決勝へ")).toBeInTheDocument();
    expect(within(view).getByText("申告ずみ")).toBeInTheDocument();
    expect(within(view).getByText("まだ：鈴木・高橋・渡辺")).toBeInTheDocument();
    expect(within(view).getByText("この試合の8人")).toBeInTheDocument();
    const rows = [...view.querySelectorAll("[data-cs-row]")];
    expect(rows).toHaveLength(8);
    expect(rows[0]).toHaveTextContent("自分");
    expect(within(view).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
    // 「欠席にする」は行に並べない。未申告の3人の行を押すと、それぞれの下に出る
    expect(within(view).queryByRole("button", { name: /を欠席にする$/ })).toBeNull();
    expect(within(unfold(view)).getAllByRole("button", { name: /を欠席にする$/ })).toHaveLength(3);
    // 確定前はほかの人のチップを出さない
    expect(within(view).queryByText("100")).toBeNull();
    await backToBracket();
    expect(screen.queryByRole("region", { name: "試合" })).toBeNull();
    expect(await yours()).toBeInTheDocument();
  });

  test("同点（追加ハンド）: 対象の人は試合の画面から追加ハンドを申告でき、回番号を付けて送る", async () => {
    const tied = [p("自分", 100, null, { tied: true }), p("田中", 100, null, { tied: true, tiebreakPending: true }), p("鈴木", 10)];
    mockGet(event(bracket(match("a", "準決勝A卓", tied, { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1 }))));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    expect(within(card).getByText("同点のため追加ハンドです")).toBeInTheDocument();
    expect(tile("第1試合（同点・追加ハンド）をひらく")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "試合をひらく" }));
    const view = matchScreen();
    expect(within(view).getAllByText("同点・追加ハンド").length).toBeGreaterThan(0);
    // 公開DTOでは追加ハンド全体の進捗を知れない。
    expect(within(view).queryByText(/^\d+\/\d+$/)).toBeNull();
    expect(within(view).queryByText(/^まだ：/)).toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "追加ハンドを申告" }));
    fireEvent.change(screen.getByLabelText("追加ハンドのチップ"), { target: { value: "700" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a", points: 700, expectedStatus: "tiebreak", tiebreakRound: 1 }]));
  });

  test("欠席になっている本人: 大会の画面にも試合の画面にも案内と「結果を申告」が出る", async () => {
    mockGet(event(bracket(match("a", "準決勝A卓", [p("自分", null, null, { absent: true }), p("田中", 100), p("鈴木")]))));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    const TEXT = "あなたは欠席になっています。結果を申告すると欠席が外れます";
    expect(within(card).getByText(TEXT)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "試合をひらく" }));
    expect(within(matchScreen()).getByText(TEXT)).toBeInTheDocument();
    fireEvent.click(within(matchScreen()).getByRole("button", { name: "結果を申告" }));
    expect(screen.getByLabelText("終了時のチップ")).toBeInTheDocument();
  });

  test("「来ていた」申請のお知らせは、ほかの試合をひらいていても出て、そこから承認できる", async () => {
    const AT = "2026-12-17T10:00:00.000Z";
    const a = match("a", "準決勝A卓", [p("自分", 300, 1), p("田中", 100, 2), p("来た人", null, 3, { absent: true })],
      { status: "completed", redoRequest: { mine: false, displayName: "来た人", requestedAt: AT, points: 900 } });
    const f = match("f", "決勝卓", [p("自分"), p("田中")], { advanceCount: 3, pendingSeats: ["準決勝B卓 1位"], waitingUpstreamRedo: true });
    mockGet(event(bracket(a, match("b", "準決勝B卓", B), f)));
    render(<MahjongCsView game="poker" />);
    expect(within(await screen.findByRole("region", { name: "欠席の申請" })).getByText("来た人さんから「第1試合に来ていた」と申請がありました")).toBeInTheDocument();
    fireEvent.click(tile(/^第2試合/));
    const notice = within(matchScreen()).getByRole("region", { name: "欠席の申請" });
    expect(within(notice).getByText("申請のチップ: 900チップ")).toBeInTheDocument();
    fireEvent.click(within(notice).getByRole("button", { name: "承認" }));
    fireEvent.click(screen.getByRole("button", { name: "承認する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a", action: "redoApprove", requestedAt: AT }]));
  });

  test("欠席で確定した試合の本人は、大会の画面から「来ていたことを申請する」を押せる", async () => {
    const a = match("a", "準決勝A卓", [p("田中", 300, 1), p("鈴木", 100, 2), p("自分", null, 3, { absent: true })], { status: "completed", canRedo: true });
    mockGet(event(bracket(a, match("b", "準決勝B卓", B), match("f", "決勝卓", [p("田中"), p("鈴木")], { pendingSeats: ["準決勝B卓 1位"] }))));
    render(<MahjongCsView game="poker" />);
    const card = await yours();
    expect(within(card).getByText("欠席で確定しています")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "400" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a", action: "redoRequest", points: 400, expectedStatus: "completed" }]));
  });
});

describe("優勝が決まったあと", () => {
  const finished = (me: Record<string, unknown>) => {
    const a = match("a", "準決勝A卓", [p("田中", 21000, 1), p("自分", 18500, 2), p("鈴木", 8200, 3)], { status: "completed" });
    const b = match("b", "準決勝B卓", [p("渡辺", 9000, 1), p("中村", 100, 2)], { status: "completed" });
    const f = match("f", "決勝卓", [p("田中", 30000, 1), p("渡辺", 20000, 2), p("中村", 9000, 3), p("自分", 100, 4, me)], { status: "completed", advanceCount: 3 });
    return event(bracket(a, b, f), { status: "finished", champion: { displayName: "田中", pictureUrl: "" },
      podium: { gold: { displayName: "田中", pictureUrl: "" }, silver: { displayName: "渡辺", pictureUrl: "" }, bronze: { displayName: "中村", pictureUrl: "" } } });
  };

  test("優勝者・2位・3位は全員に見える。入賞していない本人に「おめでとうございます」は出さず、どこで終わったかを出す", async () => {
    mockGet(finished({}));
    render(<MahjongCsView game="poker" />);
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("優勝")).toBeInTheDocument();
    expect(within(podium).getByText("田中")).toBeInTheDocument();
    expect(within(podium).getByText("決勝 30,000チップ")).toBeInTheDocument();
    expect(within(podium).getByText("20,000チップ")).toBeInTheDocument();
    expect(screen.queryByText(/おめでとうございます/)).toBeNull();
    expect(within(await yours()).getByText("決勝で終わりました（4位）")).toBeInTheDocument();
    // 表彰台はトーナメント表より上
    expect(podium.compareDocumentPosition(screen.getByRole("tablist", { name: "見るもの" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("決勝を欠席した人は表彰せず、空いた順位は「該当なし」", async () => {
    const ev = finished({}) as { podium: unknown; rounds: { matches: { players: P[] }[] }[] };
    ev.podium = { gold: { displayName: "田中", pictureUrl: "" }, silver: { displayName: "渡辺", pictureUrl: "" }, bronze: null };
    ev.rounds[1].matches[0].players = [p("田中", 30000, 1), p("渡辺", 20000, 2), p("中村", null, 3, { absent: true }), p("自分", null, 4, { absent: true })];
    mockGet(ev);
    render(<MahjongCsView game="poker" />);
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("該当なし")).toBeInTheDocument();
    expect(within(podium).queryByText("中村")).toBeNull();
  });
});

describe("15秒ごとの自動更新", () => {
  test("ひらいている試合・選んでいるタブ・入力中のシートは変わらず、試合をひらいても読み込みは増えない", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("tab", { name: "選手 12" }));
    expect(gets()).toBe(1);
    fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
    fireEvent.click(within(matchScreen()).getByRole("button", { name: "チップを入れる" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "1234" } });
    expect(gets()).toBe(1);
    // ほかの人の申告が入った状態に変わる（画面復帰の取り直しは 15 秒のポーリングと同じ経路）
    current = event(bracket(match("a", "準決勝A卓", [p("自分"), p("田中", 500), ...A.slice(2)])));
    fireEvent.focus(window);
    await waitFor(() => expect(within(matchScreen()).getByText("まだ：鈴木・佐藤・高橋・伊藤・あなた")).toBeInTheDocument());
    expect(gets()).toBe(2);
    expect(screen.getByLabelText("終了時のチップ")).toHaveValue("1234");
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await backToBracket();
    expect(screen.getByRole("tab", { name: "選手 12" })).toHaveAttribute("aria-selected", "true");
  });

  test("見ていた試合が無くなったら大会の画面へ戻す", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("button", { name: /^第2試合/ }));
    expect(matchScreen()).toBeInTheDocument();
    current = event(bracket(match("a", "準決勝A卓", A), match("x", "準決勝B卓", B)));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole("region", { name: "試合" })).toBeNull());
    expect(await yours()).toBeInTheDocument();
  });
});


test.each(["観客", "組外", "複数組"])("追加ハンド中の%sに全体の申告人数や未申告者を断定しない", async (viewer) => {
  const players = [p("田中", 100, null, { tied: true }), p("鈴木", 100, null, { tied: true }),
    p(viewer === "観客" ? "佐藤" : "自分", 200, null, { tied: viewer === "複数組" }),
    p("高橋", 200, null, { tied: viewer === "複数組" })];
  mockGet(event(bracket(match("a", "準決勝A卓", players, { status: "tiebreak", tiebreakMine: viewer === "複数組" }))));
  render(<MahjongCsView game="poker" />);
  const matchTile = await screen.findByRole("button", { name: "第1試合（同点・追加ハンド）をひらく" });
  expect(within(matchTile).queryByText("申告")).toBeNull();
  expect(within(matchTile).getAllByText("同点")).toHaveLength(viewer === "複数組" ? 4 : 2);
  fireEvent.click(matchTile);
  const view = matchScreen();
  expect(within(view).queryByText(/^\d+\/\d+$/)).toBeNull();
  expect(within(view).queryByText(/^まだ：/)).toBeNull();
  expect(within(view).queryByText(/・申告済み/)).toBeNull();
});


test.each([true, false])("同名・写真なしの別人を選手一覧に残す（匿名キーあり=%s）", async (withKeys) => {
  const first = p("同名", 100, 1, { playerKey: withKeys ? "player-0" : undefined });
  const second = p("同名", 200, 2, { playerKey: withKeys ? "player-1" : undefined });
  const a = match("a", "準決勝A卓", [first, second, p("自分")]);
  mockGet(event(bracket(a, match("b", "準決勝B卓", []))));
  render(<MahjongCsView game="poker" />);
  fireEvent.click(await screen.findByRole("tab", { name: "選手 3" }));
  expect(screen.getAllByText("同名")).toHaveLength(2);
});

describe("取得に失敗したとき", () => {
  test.each([401, 500])("自動更新が %i を返しても、見ていた試合と入力中のシートは消えない", async (status) => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
    fireEvent.click(within(matchScreen()).getByRole("button", { name: "チップを入れる" }));
    fireEvent.change(screen.getByLabelText("終了時のチップ"), { target: { value: "1234" } });
    global.fetch = jest.fn(async () => ({ ok: false, status, json: async () => ({ error: "ログインが必要です" }) })) as jest.Mock;
    fireEvent.focus(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(matchScreen()).toBeInTheDocument();
    expect(screen.getByLabelText("終了時のチップ")).toHaveValue("1234");
  });

  test("最初の読み込みが失敗しても、読み込み中のまま固まらない", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) })) as jest.Mock;
    render(<MahjongCsView game="poker" />);
    expect(await screen.findByText("チャンピオンシップはまだ開催されていません")).toBeInTheDocument();
  });
});

describe("試合をひらいたまま、その試合が確定したとき", () => {
  const doneA = () => match("a", "準決勝A卓", [p("田中", 900, 1), p("自分", 500, 2), ...A.slice(2).map((x, i) => ({ ...x, points: 100 - i, rank: i + 3 }))], { status: "completed" });
  const finalWith = (over: Record<string, unknown> = {}) => match("f", "決勝卓", [p("田中"), p("自分")], { advanceCount: 3, pendingSeats: FINAL_SEATS.slice(2), ...over });

  test("自分の次の試合への入口が出る（自動では移動しない）。押すとその試合がひらき、申告シートの見出しもその試合の名前", async () => {
    mockGet(event(bracket(match("a", "準決勝A卓", [p("自分", 500), ...A.slice(1)]))));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
    // 確定前は出さない
    expect(screen.queryByRole("button", { name: /あなたの次の試合/ })).toBeNull();
    current = event(bracket(doneA(), match("b", "準決勝B卓", B.map((x, i) => ({ ...x, points: 100 - i, rank: i + 1 })), { status: "completed" }),
      finalWith({ players: [p("田中"), p("自分"), p("渡辺"), p("中村")], pendingSeats: [] })));
    fireEvent.focus(window);
    const next = await within(matchScreen()).findByRole("button", { name: "あなたの次の試合（決勝）をひらく" });
    // まだ第1試合のまま
    expect(within(matchScreen()).getByRole("heading", { name: "第1試合" })).toBeInTheDocument();
    fireEvent.click(next);
    expect(within(matchScreen()).getByRole("heading", { name: "決勝" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /あなたの次の試合/ })).toBeNull();
    fireEvent.click(within(matchScreen()).getByRole("button", { name: "チップを入れる" }));
    expect(screen.getByText("決勝 の結果")).toBeInTheDocument();
    expect(screen.queryByText("決勝卓 の結果")).toBeNull();
  });

  test("画面の位置: 開いただけでは動かさない。試合をひらくと先頭へ、戻ると開く前の位置へ", async () => {
    const scrolled: (string | number)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id || "先頭"); };
    const scrollTo = jest.spyOn(window, "scrollTo").mockImplementation(((_x: number, y: number) => { scrolled.push(y); }) as typeof window.scrollTo);
    const setY = (value: number) => Object.defineProperty(window, "scrollY", { value, configurable: true });
    try {
      mockGet(event(bracket()));
      render(<MahjongCsView game="poker" />);
      const tile = await screen.findByRole("button", { name: /^第2試合/ });
      setY(640);
      fireEvent.click(tile);
      // 最初の表示では動かない（上の種目タブを隠さない）。動くのはひらいた1回だけ
      expect(scrolled).toEqual(["先頭"]);
      setY(0);
      await backToBracket();
      expect(scrolled).toEqual(["先頭", 640]);
      setY(120);
      fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
      await backToBracket();
      expect(scrolled.slice(2)).toEqual(["先頭", 120]);
    } finally {
      scrollTo.mockRestore();
      setY(0);
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  test("次の試合が席待ちの間も入口は出る。自分が出ていない確定ずみの試合を見ているときも出る", async () => {
    mockGet(event(bracket(doneA(), match("b", "準決勝B卓", B), finalWith())));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("button", { name: /^第1試合/ }));
    expect(within(matchScreen()).getByRole("button", { name: "あなたの次の試合（決勝）をひらく" })).toBeInTheDocument();
  });

  test("欠席で確定した自分の試合は「次の試合」と呼ばない", async () => {
    const absentA = match("a", "準決勝A卓", [p("田中", 900, 1), p("鈴木", 500, 2), p("自分", null, 3, { absent: true })], { status: "completed", canRedo: true });
    const doneB = match("b", "準決勝B卓", B.map((x, i) => ({ ...x, points: 100 - i, rank: i + 1 })), { status: "completed" });
    mockGet(event(bracket(absentA, doneB, match("f", "決勝卓", [p("田中"), p("鈴木"), p("渡辺"), p("中村")]))));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("button", { name: /^第2試合/ }));
    expect(matchScreen()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /あなたの次の試合/ })).toBeNull();
  });

  test("負けて次の試合が無い人には出さない", async () => {
    const lost = match("a", "準決勝A卓", [p("田中", 900, 1), p("鈴木", 500, 2), p("自分", 100, 3)], { status: "completed" });
    mockGet(event(bracket(lost, match("b", "準決勝B卓", B), match("f", "決勝卓", [p("田中"), p("鈴木")], { pendingSeats: FINAL_SEATS.slice(2) }))));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(await screen.findByRole("button", { name: /^第1試合/ }));
    expect(matchScreen()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /あなたの次の試合/ })).toBeNull();
  });
});

describe("呼び方は「試合」にそろえる", () => {
  test("申告シートの見出しは一覧と同じ名前（第n試合）。手で付けた卓名はそのまま", async () => {
    mockGet(event(bracket()));
    const { unmount } = render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await yours()).getByRole("button", { name: "チップを入れる" }));
    expect(screen.getByText("第1試合 の結果")).toBeInTheDocument();
    unmount();
    mockGet(event(bracket(match("a", "桜の間", A))));
    render(<MahjongCsView game="poker" />);
    fireEvent.click(within(await yours()).getByRole("button", { name: "チップを入れる" }));
    expect(screen.getByText("桜の間 の結果")).toBeInTheDocument();
  });

  test("「来ていた」申請のお知らせと確認、欠席の確認は「試合」で言う", async () => {
    const AT = "2026-12-17T10:00:00.000Z";
    const a = match("a", "準決勝A卓", [p("自分", 300, 1), p("田中", 100, 2), p("来た人", null, 3, { absent: true })],
      { status: "completed", redoRequest: { mine: false, displayName: "来た人", requestedAt: AT, points: 900 } });
    mockGet(event(bracket(a, match("b", "準決勝B卓", B), match("f", "決勝卓", [p("自分"), p("田中")], { pendingSeats: ["準決勝B卓 1位"], waitingUpstreamRedo: true }))));
    render(<MahjongCsView game="poker" />);
    const notice = await screen.findByRole("region", { name: "欠席の申請" });
    expect(within(notice).getByText("来た人さんから「第1試合に来ていた」と申請がありました")).toBeInTheDocument();
    fireEvent.click(within(notice).getByRole("button", { name: "承認" }));
    expect(screen.getByText("来た人さんが来ていたと認めます。この試合の結果を決め直し、次の試合へ進んだ人が入れ替わることがあります")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/この卓|同卓の人|前の卓|次の卓|準決勝A卓/);
  });

  test("申請中の本人のお知らせ、欠席になった本人への案内も「試合」で言う", async () => {
    const a = match("a", "準決勝A卓", [p("田中", 300, 1), p("鈴木", 100, 2), p("自分", null, 3, { absent: true })],
      { status: "completed", redoRequest: { mine: true, displayName: "自分", requestedAt: "2026-12-17T10:00:00.000Z", points: 5 } });
    mockGet(event(bracket(a)));
    const { unmount } = render(<MahjongCsView game="poker" />);
    expect(await screen.findByText("第1試合に来ていたことを申請中です。同じ試合の人の承認を待っています")).toBeInTheDocument();
    unmount();
    mockGet(event(bracket({ ...a, redoRequest: undefined, canRedo: true })));
    render(<MahjongCsView game="poker" />);
    expect(within(await yours()).getByText("あなたは欠席になっています。来ていた場合は申請してください。同じ試合の人が承認すると結果を決め直します")).toBeInTheDocument();
  });
});

describe("「欠席にできます」の案内", () => {
  const withAbsent = (others: P[]) => event(bracket(match("a", "準決勝A卓", [p("自分", 500), p("来ない人", null, null, { absent: true }), ...others])));
  const HINT = "来ていない人がいるときは、「試合をひらく」から欠席にできます。";
  test("欠席にできる相手（未申告の人）がいるときだけ出す。取り消せる相手しかいないときは出さない", async () => {
    mockGet(withAbsent([p("田中", 100), p("鈴木", 200)]));
    const { unmount } = render(<MahjongCsView game="poker" />);
    await yours();
    expect(screen.queryByText(HINT)).toBeNull();
    unmount();
    mockGet(withAbsent([p("田中", 100), p("鈴木")]));
    render(<MahjongCsView game="poker" />);
    expect(within(await yours()).getByText(HINT)).toBeInTheDocument();
  });
});
