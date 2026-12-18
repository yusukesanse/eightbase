/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { backToBracket, unfold } from "./csTestHelpers";

// 利用者のCS画面（新しいデザイン）をダーツで固定する。部品はポーカーと共用（csNewViewPoker.test.tsx）で、ここはダーツの形と言葉を確かめる:
// 1試合 2〜4人・試合ごとに違う通過人数・シード・3回戦・管理者が付けた試合名、「試合／点数を入れる／点／追加スロー」、「卓」「席」を出さない。
type P = { displayName: string; pictureUrl: string; points: number | null; rank: number | null; seed: boolean; isMe: boolean; [k: string]: unknown };
const p = (name: string, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}): P =>
  ({ playerKey: `sample-${name}`, displayName: name, pictureUrl: "", points, rank, seed: false, isMe: name === "自分", ...over });
const match = (matchId: string, label: string, players: P[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [] as string[], tiebreakMine: false, players, ...over });
const event = (rounds: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ダーツチャンピオンシップ", eventDate: "2026-12-18", status: "running", capacity: 13,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 13, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds, ...over,
});
type M = ReturnType<typeof match>;
const SEED = p("王者", null, null, { seed: true });
// 本番で組みうる形: 準々決勝4試合（3人・2人・4人・3人。通過人数は試合ごと）→ 準決勝2試合（片方にシード）→ 決勝。4つ目は管理者が名前を付けた試合
const base = () => ({
  q1: match("q1", "準々決勝A卓", [p("自分"), p("田中"), p("鈴木")]),
  q2: match("q2", "準々決勝B卓", [p("佐藤"), p("高橋")], { advanceCount: 1 }),
  q3: match("q3", "準々決勝C卓", [p("渡辺"), p("中村"), p("小林"), p("加藤")]),
  q4: match("q4", "ナイトマッチ", [p("吉田"), p("山本"), p("森")], { advanceCount: 1 }),
  s1: match("s1", "準決勝A卓", [SEED], { pendingSeats: ["準々決勝A卓 1位", "準々決勝A卓 2位", "準々決勝B卓 1位"] }),
  s2: match("s2", "準決勝B卓", [], { pendingSeats: ["準々決勝C卓 1位", "準々決勝C卓 2位", "ナイトマッチ 1位"] }),
  f: match("f", "決勝卓", [], { advanceCount: 3, pendingSeats: ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位", "準決勝B卓 2位"] }),
});
const bracket = (over: Partial<Record<keyof ReturnType<typeof base>, M>> = {}) => {
  const m = { ...base(), ...over };
  return [
    { type: "prelim", label: "準々決勝", advanceCount: 2, matches: [m.q1, m.q2, m.q3, m.q4] },
    { type: "prelim", label: "準決勝", advanceCount: 2, matches: [m.s1, m.s2] },
    { type: "final", label: "決勝", advanceCount: 3, matches: [m.f] },
  ];
};
const doneQ1 = () => match("q1", "準々決勝A卓", [p("田中", 612, 1), p("自分", 540, 2), p("鈴木", 486, 3)], { status: "completed" });
const doneQ = () => ({
  q1: doneQ1(),
  q2: match("q2", "準々決勝B卓", [p("佐藤", 588, 1), p("高橋", 524, 2)], { status: "completed", advanceCount: 1 }),
  q3: match("q3", "準々決勝C卓", [p("渡辺", 603, 1), p("中村", 557, 2), p("小林", 472, 3), p("加藤", null, 4, { absent: true })], { status: "completed" }),
  q4: match("q4", "ナイトマッチ", [p("吉田", 566, 1), p("山本", 548, 2), p("森", 495, 3)], { status: "completed", advanceCount: 1 }),
});
const doneS = (first = "自分") => ({
  s1: match("s1", "準決勝A卓", [p(first, 571, 1), SEED_DONE, p("田中", 502, 3), p("佐藤", 480, 4)], { status: "completed" }),
  s2: match("s2", "準決勝B卓", [p("渡辺", 590, 1), p("吉田", 561, 2), p("中村", 520, 3)], { status: "completed" }),
});
const SEED_DONE = p("王者", 566, 2, { seed: true });

let current: unknown;
const mockGet = (ev: unknown) => {
  current = ev;
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/darts/cs" ? { event: current, entered: true } : { success: true } })) as jest.Mock;
};
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const tile = (name: RegExp | string) => screen.getByRole("button", { name });
const matchScreen = () => screen.getByRole("region", { name: "試合" });
const openMine = async () => { fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" })); return matchScreen(); };
const sent = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/darts/cs/match").map(([, o]) => JSON.parse(o.body));
/** 画面に出ている文字に「卓」「席」が無い（「欠席」は別の言葉なので除く。シートも body の下に出る）。 */
const expectMatchWords = () => expect(document.body.textContent).not.toMatch(/卓|(?<!欠)席/);

afterEach(() => jest.restoreAllMocks());

describe("大会の画面", () => {
  test("始まる前: 自動の名前は通し番号の「第n試合」、管理者が付けた名前はそのまま。行き先・シード・通過人数が違う段でも崩れない", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="darts" />);
    expect(await screen.findByRole("heading", { name: "ダーツチャンピオンシップ" })).toBeInTheDocument();
    expect(screen.getByText("12月18日（金）・13人")).toBeInTheDocument();
    expect(screen.getByText("S＝シード（予選免除）")).toBeInTheDocument();
    const card = await yours();
    expect(within(card).getByText("あなたは第1試合")).toBeInTheDocument();
    expect(within(card).getByText("最初の試合です")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "点数を入れる" })).toBeInTheDocument();
    expect(tile("第1試合（次の試合）をひらく")).toBeInTheDocument();
    expect(tile("第2試合（→ 第5試合へ）をひらく")).toBeInTheDocument();
    expect(tile("第3試合（→ 第6試合へ）をひらく")).toBeInTheDocument();
    expect(tile("ナイトマッチ（→ 第6試合へ）をひらく")).toBeInTheDocument();
    const semi = tile("第5試合（→ 決勝へ）をひらく");
    expect(within(semi).getByText("王者（S）")).toBeInTheDocument();
    expect(within(semi).getByText("第1試合 2位")).toBeInTheDocument();
    expect(within(semi).getByText("第2試合 1位")).toBeInTheDocument();
    expect(within(tile("第6試合（→ 決勝へ）をひらく")).getByText("ナイトマッチ 1位")).toBeInTheDocument();
    const final = tile("決勝（1位が優勝）をひらく");
    expect(within(final).getByText("第7試合・1位が優勝")).toBeInTheDocument();
    expect(within(final).getByText("第6試合 2位")).toBeInTheDocument();
    // 通過人数がそろっている段だけ見出しに出す（準々決勝は試合ごとに違う）
    expect(screen.getByText("上位2名が決勝へ")).toBeInTheDocument();
    expect(screen.queryByText(/名が準決勝へ|1位が準決勝へ/)).toBeNull();
    expectMatchWords();
  });

  test("準決勝の途中: 確定した試合は順位と点、いまの試合は「対戦中 n/m」。「選手」には今いる試合と順位", async () => {
    const s1 = match("s1", "準決勝A卓", [p("自分"), SEED, p("田中", 502), p("佐藤")]);
    const s2 = match("s2", "準決勝B卓", [p("渡辺"), p("中村"), p("吉田")]);
    mockGet(event(bracket({ ...doneQ(), s1, s2 })));
    render(<MahjongCsView game="darts" />);
    const card = await yours();
    expect(within(card).getByText("あなたは第5試合")).toBeInTheDocument();
    expect(within(card).getByText("いま対戦中です")).toBeInTheDocument();
    const done = tile("第1試合（確定）をひらく");
    expect(within(done).getByText("612")).toBeInTheDocument();
    expect(within(tile("第3試合（確定）をひらく")).getByText("欠席")).toBeInTheDocument();
    expect(tile("第5試合（対戦中 1/4）をひらく")).toBeInTheDocument();
    expect(tile("第6試合（→ 決勝へ）をひらく")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "選手 13" }));
    const alive = screen.getByRole("region", { name: "勝ち残り" });
    expect(within(alive).getByText("王者").closest("div")!.parentElement).toHaveTextContent("第5試合");
    const out = screen.getByRole("region", { name: "ここまで" });
    expect(within(out).getByText("ナイトマッチ 2位")).toBeInTheDocument();
    expect(within(out).getByText("第3試合 欠席")).toBeInTheDocument();
    expectMatchWords();
  });

  test("勝ち残れなかった人には、どこで終わったかと順位を出す。申告のボタンは出さない", async () => {
    const q1 = match("q1", "準々決勝A卓", [p("田中", 612, 1), p("鈴木", 540, 2), p("自分", 486, 3)], { status: "completed" });
    mockGet(event(bracket({ q1, s1: match("s1", "準決勝A卓", [SEED, p("田中"), p("鈴木")], { pendingSeats: ["準々決勝B卓 1位"] }) })));
    render(<MahjongCsView game="darts" />);
    const card = await yours();
    expect(within(card).getByText("準々決勝で終わりました（3位）")).toBeInTheDocument();
    expect(within(card).queryByRole("button")).toBeNull();
    expectMatchWords();
  });
});

describe("試合の画面", () => {
  test("申告前: 帯に盤と矢の絵・「申告ずみ 0/3」・「まだ」の名前。「点数を入れる」から今の申告シートで送る（単位は点）", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView game="darts" />);
    const view = await openMine();
    expect(within(view).getByRole("heading", { name: "第1試合" })).toBeInTheDocument();
    expect(within(view).getByText("準々決勝・上位2名が準決勝へ")).toBeInTheDocument();
    expect(within(view).getByRole("heading", { name: "この試合の3人" })).toBeInTheDocument();
    expect(within(view).getByText("0/3")).toBeInTheDocument();
    expect(within(view).getByText("まだ：田中・鈴木・あなた")).toBeInTheDocument();
    expect(view.querySelector('[data-cs-art="darts"]')).not.toBeNull();
    expect(within(view).getByText("上位2名が準決勝へ（第5試合）")).toBeInTheDocument();
    fireEvent.click(within(view).getByRole("button", { name: "点数を入れる" }));
    expect(screen.getByText("第1試合 の結果")).toBeInTheDocument();
    const input = screen.getByLabelText("3ゲームの合計点");
    expect(input.parentElement).toHaveTextContent(/^点$/);
    expectMatchWords();
    fireEvent.change(input, { target: { value: "540" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    expect(screen.getByText("540点で申告します。よろしいですか？")).toBeInTheDocument();
    expectMatchWords();
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "q1", points: 540, expectedStatus: "reporting" }]));
  });

  test("申告ずみ: 「申告を修正」になり、未申告の人を欠席にできる（確認つき・元の並び位置で送る）。欠席は取り消せる", async () => {
    mockGet(event(bracket({ q1: match("q1", "準々決勝A卓", [p("田中", 612), p("来ない人"), p("自分", 540), p("休んだ人", null, null, { absent: true })]) })));
    render(<MahjongCsView game="darts" />);
    const view = unfold(await openMine());
    expect(within(view).getByRole("heading", { name: "この試合の4人" })).toBeInTheDocument();
    expect(within(view).getByText("2/3")).toBeInTheDocument();
    expect(within(view).getByText("まだ：来ない人")).toBeInTheDocument();
    expect(within(view).getByText("あなた・申告済み")).toBeInTheDocument();
    expect(within(view).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
    fireEvent.click(within(view).getByRole("button", { name: "来ない人を欠席にする" }));
    expect(screen.getByText("来ない人さんを欠席にします。欠席の人はこの試合で最下位になります")).toBeInTheDocument();
    expectMatchWords();
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "q1", action: "absent", targetIndex: 1, absent: true, expectedStatus: "reporting" }]));
    // 送信が終わるまでは押せない
    await waitFor(() => expect(within(matchScreen()).getByRole("button", { name: "休んだ人の欠席を取り消す" })).toBeEnabled());
    fireEvent.click(within(matchScreen()).getByRole("button", { name: "休んだ人の欠席を取り消す" }));
    await waitFor(() => expect(sent()[1]).toEqual({ csEventId: "cs1", matchId: "q1", action: "absent", targetIndex: 3, absent: false, expectedStatus: "reporting" }));
  });

  test("同点: 「同点・追加スロー」と出て、対象の人は追加スローの点を回番号つきで送る", async () => {
    const tied = [p("自分", 540, null, { tied: true }), p("田中", 612), p("鈴木", 540, null, { tied: true })];
    mockGet(event(bracket({ q1: match("q1", "準々決勝A卓", tied, { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1 }) })));
    render(<MahjongCsView game="darts" />);
    expect(await screen.findByRole("button", { name: "第1試合（同点・追加スロー）をひらく" })).toBeInTheDocument();
    expect(within(await yours()).getByText("同点のため追加スローです")).toBeInTheDocument();
    const view = await openMine();
    expect(within(view).getAllByText("同点・追加スロー").length).toBeGreaterThan(0);
    fireEvent.click(within(view).getByRole("button", { name: "追加スローを申告" }));
    fireEvent.change(screen.getByLabelText("追加スローの点数"), { target: { value: "48" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    expect(screen.getByText("追加スローの48点で申告します。よろしいですか？")).toBeInTheDocument();
    expectMatchWords();
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "q1", points: 48, expectedStatus: "tiebreak", tiebreakRound: 1 }]));
  });

  test("ひらいたまま確定したら、自分の次の試合への入口が出る（自動では移動しない）。2人の試合は1位だけが進む", async () => {
    mockGet(event(bracket({ q1: match("q1", "準々決勝A卓", [p("自分", 540), p("田中"), p("鈴木")]) })));
    render(<MahjongCsView game="darts" />);
    await openMine();
    expect(screen.queryByRole("button", { name: /あなたの次の試合/ })).toBeNull();
    current = event(bracket({ ...doneQ(), s1: match("s1", "準決勝A卓", [SEED, p("田中"), p("自分"), p("佐藤")]) }));
    fireEvent.focus(window);
    const next = await within(matchScreen()).findByRole("button", { name: "あなたの次の試合（第5試合）をひらく" });
    expect(within(matchScreen()).getByRole("heading", { name: "第1試合" })).toBeInTheDocument();
    expect(within(matchScreen()).getAllByText("次のラウンドへ進出")).toHaveLength(2);
    fireEvent.click(next);
    expect(within(matchScreen()).getByRole("heading", { name: "第5試合" })).toBeInTheDocument();
    expect(within(matchScreen()).getByRole("heading", { name: "この試合の4人" })).toBeInTheDocument();
    expect(within(matchScreen()).getByRole("button", { name: "点数を入れる" })).toBeInTheDocument();
    await backToBracket();
    fireEvent.click(tile("第2試合（確定）をひらく"));
    expect(within(matchScreen()).getByRole("heading", { name: "この試合の2人" })).toBeInTheDocument();
    expect(within(matchScreen()).getAllByText("次のラウンドへ進出")).toHaveLength(1);
    expectMatchWords();
  });

  test("決勝: 「この試合の1位が優勝」。帯は決勝でも盤と矢。4人の点数を今の申告シートで送る", async () => {
    const f = match("f", "決勝卓", [p("自分"), p("王者", 574, null, { seed: true }), p("渡辺"), p("吉田", 561)], { advanceCount: 3 });
    mockGet(event(bracket({ ...doneQ(), ...doneS(), f })));
    render(<MahjongCsView game="darts" />);
    expect(within(await yours()).getByText("あなたは決勝")).toBeInTheDocument();
    const view = await openMine();
    expect(within(view).getByRole("heading", { name: "決勝" })).toBeInTheDocument();
    expect(within(view).getByText("この試合の1位が優勝")).toBeInTheDocument();
    expect(within(view).getByText("2/4")).toBeInTheDocument();
    expect(within(view).getByText("まだ：渡辺・あなた")).toBeInTheDocument();
    expect(view.querySelector('[data-cs-art="darts"]')).not.toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "点数を入れる" }));
    expect(screen.getByText("決勝 の結果")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("3ゲームの合計点"), { target: { value: "648" } });
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "f", points: 648, expectedStatus: "reporting" }]));
    expectMatchWords();
  });
});

describe("優勝が決まったあと", () => {
  const finished = (first = "自分", q: Partial<ReturnType<typeof base>> = {}) => event(bracket({ ...doneQ(), ...q, ...doneS(first),
    f: match("f", "決勝卓", [p(first, 648, 1), p("渡辺", 590, 2), p("王者", 574, 3, { seed: true }), p("吉田", 561, 4)], { status: "completed", advanceCount: 3 }) }),
  { status: "finished", champion: { displayName: first, pictureUrl: "" }, podium: { gold: { displayName: first }, silver: { displayName: "渡辺" }, bronze: { displayName: "王者" } } });

  test("優勝した本人: 一番上に優勝の絵と名前・決勝の点、2位・3位。本人にだけ「優勝おめでとうございます」", async () => {
    mockGet(finished());
    render(<MahjongCsView game="darts" />);
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("優勝")).toBeInTheDocument();
    expect(within(podium).getByText("決勝 648点")).toBeInTheDocument();
    expect(within(podium).getByText("590点")).toBeInTheDocument();
    expect(within(podium).getByText("574点")).toBeInTheDocument();
    expect(podium.querySelector('[data-cs-art="dart"]')).not.toBeNull();
    expect(within(screen.getByRole("region", { name: "あなたの結果" })).getByText("優勝おめでとうございます")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "あなたの卓" })).toBeNull();
    expectMatchWords();
  });

  test("入賞していない人: 優勝者は見えるが「おめでとうございます」は出さず、どこで終わったかを出す", async () => {
    mockGet(finished("別の人", { q1: match("q1", "準々決勝A卓", [p("田中", 612, 1), p("別の人", 540, 2), p("自分", 486, 3)], { status: "completed" }) }));
    render(<MahjongCsView game="darts" />);
    expect(within(await screen.findByRole("region", { name: "表彰台" })).getByText("別の人")).toBeInTheDocument();
    expect(screen.queryByText(/おめでとうございます/)).toBeNull();
    expect(within(await yours()).getByText("準々決勝で終わりました（3位）")).toBeInTheDocument();
  });
});

describe("「来ていた」申請", () => {
  const AT = "2026-12-18T10:00:00.000Z";
  test("お知らせと確認は「試合」で言い、申請の点を出す。申請を確認中は次の試合の申告を止める", async () => {
    const q1 = match("q1", "準々決勝A卓", [p("自分", 612, 1), p("田中", 540, 2), p("来た人", null, 3, { absent: true })],
      { status: "completed", redoRequest: { mine: false, displayName: "来た人", requestedAt: AT, points: 600 } });
    const s1 = match("s1", "準決勝A卓", [SEED, p("自分"), p("田中")], { pendingSeats: [], waitingUpstreamRedo: true });
    mockGet(event(bracket({ q1, s1 })));
    render(<MahjongCsView game="darts" />);
    const box = await screen.findByRole("region", { name: "欠席の申請" });
    expect(within(box).getByText("来た人さんから「第1試合に来ていた」と申請がありました")).toBeInTheDocument();
    expect(within(box).getByText("申請の点数: 600点")).toBeInTheDocument();
    const card = await yours();
    expect(within(card).getByText("前の試合で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /入れる|申告/ })).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "承認" }));
    expect(screen.getByText("来た人さんが来ていたと認めます。この試合の結果を決め直し、次の試合へ進んだ人が入れ替わることがあります")).toBeInTheDocument();
    expectMatchWords();
    fireEvent.click(screen.getByRole("button", { name: "承認する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "q1", action: "redoApprove", requestedAt: AT }]));
  });

  test("申請した本人には「第n試合に来ていたことを申請中」と出る", async () => {
    const q1 = match("q1", "準々決勝A卓", [p("田中", 612, 1), p("鈴木", 540, 2), p("自分", null, 3, { absent: true })],
      { status: "completed", redoRequest: { mine: true, displayName: "自分", requestedAt: AT, points: 600 } });
    mockGet(event(bracket({ q1 })));
    render(<MahjongCsView game="darts" />);
    const box = await screen.findByRole("region", { name: "欠席の申請" });
    expect(within(box).getByText("第1試合に来ていたことを申請中です。同じ試合の人の承認を待っています")).toBeInTheDocument();
    expectMatchWords();
  });
});
