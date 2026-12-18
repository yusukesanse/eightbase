/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";

// 利用者のCS画面（新しいデザイン）を麻雀で固定する。部品はポーカー・ダーツと共用（csNewViewPoker / csNewViewDarts）で、ここは麻雀の形と言葉を確かめる:
// 実物の卓は A卓・B卓の2つ（左右2列・上から回の順）、「卓」と呼び「試合」に読み替えない、持ち点の申告と着順選び、申告まわりの送り方は今の画面と同じ。
type P = { displayName: string; pictureUrl: string; points: number | null; rank: number | null; seed: boolean; isMe: boolean; [k: string]: unknown };
const p = (name: string, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}): P =>
  ({ playerKey: `k-${name}`, displayName: name, pictureUrl: "", points, rank, seed: false, isMe: name === "自分", ...over });
const match = (matchId: string, label: string, players: P[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [] as string[], tiebreakMine: false, players, ...over });
const at = (table: "A" | "B", turn: number) => ({ place: { table, turn } });
const event = (rounds: unknown[], over: Record<string, unknown> = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "麻雀チャンピオンシップ", eventDate: "2026-12-19", status: "running", capacity: 16,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 16, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds, ...over,
});
type M = ReturnType<typeof match>;
const seats = (a: string, b: string) => [`${a} 1位`, `${a} 2位`, `${b} 1位`, `${b} 2位`];
// 16人: 予選4卓（A卓・B卓で2回ずつ）→ 準決勝2卓 → 決勝卓。卓名と place は管理画面の確定が出す形
const base = () => ({
  a1: match("a1", "予選A卓1", [p("自分"), p("田中"), p("鈴木"), p("佐藤")], at("A", 1)),
  b1: match("b1", "予選B卓1", [p("高橋"), p("伊藤"), p("渡辺"), p("中村")], at("B", 1)),
  a2: match("a2", "予選A卓2", [p("小林"), p("加藤"), p("吉田"), p("山本")], at("A", 2)),
  b2: match("b2", "予選B卓2", [p("松本"), p("井上"), p("木村"), p("清水")], at("B", 2)),
  sa: match("sa", "準決勝A卓", [], { ...at("A", 1), pendingSeats: seats("予選A卓1", "予選B卓1") }),
  sb: match("sb", "準決勝B卓", [], { ...at("B", 1), pendingSeats: seats("予選A卓2", "予選B卓2") }),
  f: match("f", "決勝卓", [], { ...at("A", 1), pendingSeats: seats("準決勝A卓", "準決勝B卓") }),
});
const bracket = (over: Partial<Record<keyof ReturnType<typeof base>, M>> = {}) => {
  const m = { ...base(), ...over };
  return [
    // データの並びが左右の順でなくても、place で並べる
    { type: "prelim", label: "予選", advanceCount: 2, matches: [m.b2, m.a1, m.b1, m.a2] },
    { type: "prelim", label: "準決勝", advanceCount: 2, matches: [m.sa, m.sb] },
    { type: "final", label: "決勝", advanceCount: 1, matches: [m.f] },
  ];
};
const doneQ = (me = 38000) => ({
  a1: match("a1", "予選A卓1", [p("自分", me, 1), p("田中", 27000, 2), p("鈴木", 20000, 3), p("佐藤", 15000, 4)], { ...at("A", 1), status: "completed" }),
  b1: match("b1", "予選B卓1", [p("高橋", 41200, 1), p("渡辺", 26300, 2), p("中村", 19500, 3), p("伊藤", 13000, 4)], { ...at("B", 1), status: "completed" }),
  a2: match("a2", "予選A卓2", [p("小林", 36400, 1), p("加藤", 30100, 2), p("山本", 21000, 3), p("吉田", 12500, 4)], { ...at("A", 2), status: "completed" }),
  b2: match("b2", "予選B卓2", [p("松本", 42100, 1), p("木村", 29400, 2), p("井上", 17300, 3), p("清水", 11200, 4)], { ...at("B", 2), status: "completed" }),
});
const doneS = (second = "自分") => ({
  sa: match("sa", "準決勝A卓", [p("田中", 35000, 1), p(second, 34600, 2), p("高橋", 20400, 3), p("渡辺", 10000, 4)], { ...at("A", 1), status: "completed" }),
  sb: match("sb", "準決勝B卓", [p("小林", 40000, 1), p("加藤", 30000, 2), p("松本", 20000, 3), p("木村", 10000, 4)], { ...at("B", 1), status: "completed" }),
});

let current: unknown;
const mockGet = (ev: unknown) => {
  current = ev;
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/mahjong/cs" ? { event: current, entered: true } : { success: true } })) as jest.Mock;
};
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const tile = (name: RegExp | string) => screen.getByRole("button", { name });
const tableScreen = () => screen.getByRole("region", { name: "卓" });
const openMine = async () => { fireEvent.click(within(await yours()).getByRole("button", { name: "卓をひらく" })); return tableScreen(); };
const sent = () => (fetch as jest.Mock).mock.calls.filter(([url]) => url === "/api/mahjong/cs/match").map(([, o]) => JSON.parse(o.body));
/** トーナメント表の卓の札を、画面に出ている順に。 */
const tiles = () => screen.getAllByRole("button", { name: /）をひらく$/ }).map((b) => b.getAttribute("aria-label")!.replace(/（.*$/, ""));
/** 卓の札が左（A卓）・右（B卓）のどちらの列にあるか。 */
const columnOf = (name: RegExp | string) => (tile(name).closest("[data-cs-table]") as HTMLElement).dataset.csTable;
/** 麻雀は「卓」と呼ぶ。画面に出ている文字（シートも body の下に出る）に「試合」と、使わない絵の言葉が無い。 */
const expectTableWords = () => expect(document.body.textContent).not.toMatch(/試合|対戦中|東|南|西|北/);

afterEach(() => jest.restoreAllMocks());

describe("大会の画面", () => {
  test("16人・始まる前: 左に A卓・右に B卓、上から1回目・2回目。卓名はそのまま、空席の札はどの卓の何位か分かる形", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView />);
    expect(await screen.findByRole("heading", { name: "麻雀チャンピオンシップ" })).toBeInTheDocument();
    expect(screen.getByText("12月19日（土）・16人")).toBeInTheDocument();
    const card = await yours();
    expect(within(card).getByText("あなたは予選A卓1")).toBeInTheDocument();
    expect(within(card).getByText("A卓の1回目に対局します")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "点数を入れる" })).toBeInTheDocument();
    expect(tiles()).toEqual(["予選A卓1", "予選B卓1", "予選A卓2", "予選B卓2", "準決勝A卓", "準決勝B卓", "決勝卓"]);
    expect(["予選A卓1", "予選B卓1", "予選A卓2", "予選B卓2", "準決勝A卓", "準決勝B卓"].map((n) => columnOf(new RegExp(`^${n}（`)))).toEqual(["A", "B", "A", "B", "A", "B"]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["予選 1回目最初に対局", "予選 2回目1回目のあと", "準決勝予選のあと"]);
    // 行き先は文字で必ず出す（同じ行の2卓が同じ卓へ進むときは1つにまとめる）
    expect(screen.getAllByText("上位2名が準決勝A卓へ")).toHaveLength(1);
    expect(screen.getAllByText("上位2名が準決勝B卓へ")).toHaveLength(1);
    expect(screen.getAllByText("上位2名が決勝卓へ")).toHaveLength(1);
    expect(tile("予選A卓1（→ 準決勝A卓へ）をひらく")).toBeInTheDocument();
    expect(within(tile("準決勝A卓（→ 決勝卓へ）をひらく")).getByText("予選B卓1の2位")).toBeInTheDocument();
    const final = tile("決勝卓（1位が優勝）をひらく");
    expect(within(final).getByText("決勝")).toBeInTheDocument();
    expect(within(final).getByText("準決勝B卓の2位")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/第\d/);
    expectTableWords();
  });

  test("途中: 確定した卓は着順と持ち点、いまの卓は「対局中 n/4」。確定して札が消えたあとも行き先の卓名が出る。「選手」には今いる卓と順位", async () => {
    const sa = match("sa", "準決勝A卓", [p("自分"), p("田中", 27000), p("高橋"), p("渡辺")], at("A", 1));
    const sb = match("sb", "準決勝B卓", [p("小林"), p("加藤"), p("松本"), p("木村")], at("B", 1));
    mockGet(event(bracket({ ...doneQ(), sa, sb })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByText("あなたは準決勝A卓")).toBeInTheDocument();
    expect(within(card).getByText("いま対局中です")).toBeInTheDocument();
    const done = tile("予選A卓1（確定）をひらく");
    expect(within(done).getByText("38,000")).toBeInTheDocument();
    expect(tile("準決勝A卓（対局中 1/4）をひらく")).toBeInTheDocument();
    expect(tile("準決勝B卓（→ 決勝卓へ）をひらく")).toBeInTheDocument();
    expect(screen.getAllByText("上位2名が準決勝A卓へ")).toHaveLength(1);
    expect(screen.getAllByText("上位2名が準決勝B卓へ")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["予選 1回目結果確定", "予選 2回目結果確定", "準決勝いま対局中"]);
    fireEvent.click(screen.getByRole("tab", { name: "選手 16" }));
    const alive = screen.getByRole("region", { name: "勝ち残り" });
    expect(within(alive).getByText("田中").closest("div")!.parentElement).toHaveTextContent("準決勝A卓");
    expect(within(screen.getByRole("region", { name: "ここまで" })).getByText("予選A卓1 3位")).toBeInTheDocument();
    expectTableWords();
  });

  test("place の無い確定ずみのCSは、段ごとに並び順で A1,B1,A2,B2 とみなして並べる。卓名は変えない", async () => {
    const q = (id: string, letter: string, names: string[]) => match(id, `準々決勝${letter}卓`, names.map((n) => p(n)));
    mockGet(event([
      { type: "prelim", label: "準々決勝", advanceCount: 2, matches: [q("q1", "A", ["自分", "田中", "鈴木", "佐藤"]), q("q2", "B", ["高橋", "伊藤", "渡辺", "中村"]),
        // 公開データは place が無いとき null を返す
        { ...q("q3", "C", ["小林", "加藤", "吉田", "山本"]), place: null }, q("q4", "D", ["松本", "井上", "木村", "清水"])] },
      { type: "prelim", label: "準決勝", advanceCount: 2, matches: [match("s1", "準決勝A卓", [], { pendingSeats: seats("準々決勝A卓", "準々決勝B卓") }),
        match("s2", "準決勝B卓", [], { pendingSeats: seats("準々決勝C卓", "準々決勝D卓") })] },
      { type: "final", label: "決勝", advanceCount: 1, matches: [match("f", "決勝卓", [], { pendingSeats: seats("準決勝A卓", "準決勝B卓") })] },
    ]));
    render(<MahjongCsView />);
    expect(within(await yours()).getByText("あなたは準々決勝A卓")).toBeInTheDocument();
    // 推測した卓を本人に言い切らない（違う卓に座らせない）
    expect(within(await yours()).getByText("どの卓で何回目かは、会場で確認してください")).toBeInTheDocument();
    expect(within(await yours()).queryByText(/回目に対局します/)).toBeNull();
    expect(within(await yours()).queryByText("A卓")).toBeNull();
    expect(tiles()).toEqual(["準々決勝A卓", "準々決勝B卓", "準々決勝C卓", "準々決勝D卓", "準決勝A卓", "準決勝B卓", "決勝卓"]);
    expect(["A", "B", "C", "D"].map((l) => columnOf(new RegExp(`^準々決勝${l}卓（`)))).toEqual(["A", "B", "A", "B"]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["準々決勝 1回目（目安）最初に対局", "準々決勝 2回目（目安）1回目のあと", "準決勝準々決勝のあと"]);
    expect(within(tile(/^準決勝B卓（/)).getByText("準々決勝C卓の1位")).toBeInTheDocument();
    expectTableWords();
  });

  test("端数の卓（3卓）: 2回目は A卓だけ。通過人数が違う行は卓ごとに行き先を出す。枠が重なったデータでも卓を1つも落とさない", async () => {
    const rounds = (extra: M[] = []) => [
      { type: "prelim", label: "予選", advanceCount: 2, matches: [
        match("a1", "予選A卓1", [p("自分"), p("田中"), p("鈴木"), p("佐藤")], { ...at("A", 1), advanceCount: 1 }),
        match("b1", "予選B卓1", [p("高橋"), p("伊藤"), p("渡辺"), p("中村")], at("B", 1)),
        match("a2", "予選A卓2", [p("小林"), p("加藤"), p("吉田"), p("山本")], { ...at("A", 2), advanceCount: 1 }), ...extra] },
      { type: "final", label: "決勝", advanceCount: 1, matches: [match("f", "決勝卓", [], { pendingSeats: ["予選A卓1 1位", "予選B卓1 1位", "予選B卓1 2位", "予選A卓2 1位"] })] },
    ];
    mockGet(event(rounds(), { confirmedCount: 12 }));
    const { unmount } = render(<MahjongCsView />);
    await yours();
    expect(tiles()).toEqual(["予選A卓1", "予選B卓1", "予選A卓2", "決勝卓"]);
    expect(columnOf(/^予選A卓2（/)).toBe("A");
    expect(screen.getAllByText("1位が決勝卓へ")).toHaveLength(2);
    expect(screen.getAllByText("上位2名が決勝卓へ")).toHaveLength(1);
    unmount();
    mockGet(event(rounds([match("x", "ひまわり卓", [p("松本"), p("井上"), p("木村"), p("清水")], at("A", 2))])));
    render(<MahjongCsView />);
    await yours();
    expect(tiles()).toEqual(["予選A卓1", "予選B卓1", "予選A卓2", "ひまわり卓", "決勝卓"]);
  });

  test("勝ち残れなかった人には、どこで終わったかと順位を出す。申告のボタンは出さない", async () => {
    mockGet(event(bracket({ ...doneQ(), a1: match("a1", "予選A卓1", [p("田中", 38000, 1), p("鈴木", 27000, 2), p("自分", 20000, 3), p("佐藤", 15000, 4)], { ...at("A", 1), status: "completed" }) })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByText("予選で終わりました（3位）")).toBeInTheDocument();
    expect(within(card).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: /入れる|申告|着順|欠席/ })).toBeNull();
    expectTableWords();
  });
});

describe("卓の画面", () => {
  test("申告前: 帯に牌と点棒の絵・「申告ずみ 0/4」・「まだ」の名前・「席はサイコロで決めます」。「点数を入れる」から今の申告シートで持ち点だけを送る", async () => {
    mockGet(event(bracket()));
    render(<MahjongCsView />);
    const view = await openMine();
    expect(within(view).getByRole("heading", { name: "予選A卓1" })).toBeInTheDocument();
    expect(within(view).getByText("1回目・上位2名が準決勝へ")).toBeInTheDocument();
    expect(within(view).getByRole("heading", { name: "この卓の4人" })).toBeInTheDocument();
    expect(within(view).getByText("0/4")).toBeInTheDocument();
    expect(within(view).getByText("まだ：田中・鈴木・佐藤・あなた")).toBeInTheDocument();
    expect(within(view).getByText("席はサイコロで決めます。")).toBeInTheDocument();
    expect(view.querySelector('[data-cs-art="mahjong"]')).not.toBeNull();
    expect(view.querySelector('[data-cs-art="darts"]')).toBeNull();
    expect(within(view).getByText("上位2名が準決勝へ（準決勝A卓）")).toBeInTheDocument();
    // 自分が申告するまでは、ほかの人を欠席にできない
    expect(within(view).queryByRole("button", { name: /欠席/ })).toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "点数を入れる" }));
    expect(screen.getByText("予選A卓1 の結果")).toBeInTheDocument();
    expect(screen.getByText("最終持ち点")).toBeInTheDocument();
    expect(screen.queryByText("卓内順位")).toBeNull();
    expect(screen.getByText(/着順は持ち点から自動で決まります/)).toBeInTheDocument();
    expect(screen.getByText("卓の全員が入れた時点で確定し、そのあとは直せません。")).toBeInTheDocument();
    expectTableWords();
    fireEvent.change(screen.getByPlaceholderText("25000"), { target: { value: "32000" } });
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", points: 32000, expectedStatus: "reporting" }]));
  });

  test("申告ずみ: 「申告を修正」に前の持ち点が入っている。未申告の人を欠席にでき（確認つき・元の並び位置で送る）、欠席は取り消せる", async () => {
    mockGet(event(bracket({ a1: match("a1", "予選A卓1", [p("田中", 27000), p("来ない人"), p("自分", -1200), p("休んだ人", null, null, { absent: true })], at("A", 1)) })));
    render(<MahjongCsView />);
    const view = await openMine();
    expect(within(view).getByText("2/3")).toBeInTheDocument();
    expect(within(view).getByText("まだ：来ない人")).toBeInTheDocument();
    expect(within(view).getByText("あなた・申告済み")).toBeInTheDocument();
    expect(within(view).queryByText("席はサイコロで決めます。")).toBeNull();
    expect(within(view).queryByRole("button", { name: "点数を入れる" })).toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "申告を修正" }));
    expect(screen.getByPlaceholderText("25000")).toHaveValue("1200");
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", points: -1200, expectedStatus: "reporting" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(tableScreen()).getByRole("button", { name: "来ない人を欠席にする" }));
    expect(screen.getByText("来ない人さんを欠席にします。欠席の人はこの卓で最下位になります")).toBeInTheDocument();
    expectTableWords();
    expect(sent()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sent()[1]).toEqual({ csEventId: "cs1", matchId: "a1", action: "absent", targetIndex: 1, absent: true, expectedStatus: "reporting" }));
    await waitFor(() => expect(within(tableScreen()).getByRole("button", { name: "休んだ人の欠席を取り消す" })).toBeEnabled());
    fireEvent.click(within(tableScreen()).getByRole("button", { name: "休んだ人の欠席を取り消す" }));
    await waitFor(() => expect(sent()[2]).toEqual({ csEventId: "cs1", matchId: "a1", action: "absent", targetIndex: 3, absent: false, expectedStatus: "reporting" }));
  });

  test("合計が合わない: 大会の画面と卓の画面の両方で、合計と入れ直しを伝える。「申告を修正」で直せる", async () => {
    mockGet(event(bracket({ a1: match("a1", "予選A卓1", [p("自分", 40000), p("田中", 30000), p("鈴木", 20000), p("佐藤", 9000)], { ...at("A", 1), totalMismatch: 99000 }) })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByRole("alert")).toHaveTextContent("合計が 99,000 点です。10万点になるよう入れ直してください");
    expect(within(card).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
    const view = await openMine();
    expect(within(view).getByRole("alert")).toHaveTextContent("合計が 99,000 点です。10万点になるよう入れ直してください");
    fireEvent.click(within(view).getByRole("button", { name: "申告を修正" }));
    expect(screen.getByPlaceholderText("25000")).toHaveValue("40000");
    expectTableWords();
  });

  test("同点: 対象の人には「着順を選ぶ」。選べるのは同点の人の着順だけで、回番号を付けて送る", async () => {
    const tied = [p("田中", 40000, 1), p("自分", 25000, 2, { tied: true }), p("鈴木", 25000, 2, { tied: true, tiebreakPending: true }), p("佐藤", 10000, 4)];
    mockGet(event(bracket({ a1: match("a1", "予選A卓1", tied, { ...at("A", 1), status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: false, tieRankOptions: [2, 3], rankConflict: false }) })));
    render(<MahjongCsView />);
    expect(await screen.findByRole("button", { name: "予選A卓1（同点・着順決め）をひらく" })).toBeInTheDocument();
    expect(within(await yours()).getByText("同点のため着順を決めます")).toBeInTheDocument();
    const view = await openMine();
    expect(within(view).getAllByText("同点・着順決め").length).toBeGreaterThan(0);
    expect(within(view).queryByText("着順が重なっています。同点の人は着順を選び直してください")).toBeNull();
    expect(within(view).queryByRole("button", { name: /入れる|申告を修正/ })).toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "着順を選ぶ" }));
    expect(screen.getByText("予選A卓1 の着順")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^\d着$/ }).map((b) => b.textContent)).toEqual(["2着", "3着"]);
    expect(screen.getByRole("button", { name: "申告する" })).toBeDisabled();
    expectTableWords();
    fireEvent.click(screen.getByRole("button", { name: "3着" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", tieRank: 3, tiebreakRound: 1, expectedStatus: "tiebreak" }]));
  });

  test("同点: 選んだあとは「相手待ち」で修正できる。対象でない人には選ぶボタンを出さず、重なったら全員に伝える", async () => {
    const tied = (me: number, over: Record<string, unknown>) => match("a1", "予選A卓1",
      me === 2 ? [p("田中", 40000, 1), p("自分", 25000, 2), p("鈴木", 25000, 2), p("佐藤", 10000, 4)] : [p("自分", 40000, 1), p("田中", 25000, 2), p("鈴木", 25000, 2), p("佐藤", 10000, 4)],
      { ...at("A", 1), status: "tiebreak", tiebreakRound: 1, ...over });
    mockGet(event(bracket({ a1: tied(2, { tiebreakMine: true, tiebreakSubmitted: true, tiebreakValue: 3, tieRankOptions: [2, 3], rankConflict: false }) })));
    const { unmount } = render(<MahjongCsView />);
    let view = await openMine();
    expect(within(view).getByText("着順を選びました・同点の相手待ち")).toBeInTheDocument();
    fireEvent.click(within(view).getByRole("button", { name: "申告を修正" }));
    expect(screen.getByRole("button", { name: "3着" })).toHaveAttribute("aria-pressed", "true");
    unmount();

    mockGet(event(bracket({ a1: tied(1, { tiebreakMine: false, rankConflict: true }) })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByText("同点の人が着順を選んでいます")).toBeInTheDocument();
    expect(within(card).getByText("着順が重なっています。同点の人は着順を選び直してください")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /着順|申告|入れる/ })).toBeNull();
    view = await openMine();
    expect(within(view).getByText("同点の人が着順を選んでいます")).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: /着順|申告|入れる|欠席/ })).toBeNull();
    expectTableWords();
  });

  test("席がそろっていない卓・3人しかいない卓では申告できない（どの卓の何位を待っているかを出す）", async () => {
    mockGet(event(bracket({ ...doneQ(), b1: base().b1, sa: match("sa", "準決勝A卓", [p("自分"), p("田中")], { ...at("A", 1), pendingSeats: ["予選B卓1 1位", "予選B卓1 2位"] }) })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByText("相手が決まるのを待っています")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /入れる|申告|欠席/ })).toBeNull();
    const view = await openMine();
    expect(within(view).getByRole("heading", { name: "この卓の4人" })).toBeInTheDocument();
    expect(within(view).getByText("予選B卓1の1位を待っています")).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: /入れる|申告|欠席/ })).toBeNull();
  });

  test("ひらいたまま確定したら、自分の次の卓への入口が出る（自動では移動しない）", async () => {
    mockGet(event(bracket({ a1: match("a1", "予選A卓1", [p("自分", 38000), p("田中"), p("鈴木"), p("佐藤")], at("A", 1)) })));
    render(<MahjongCsView />);
    await openMine();
    expect(screen.queryByRole("button", { name: /あなたの次の卓/ })).toBeNull();
    current = event(bracket({ ...doneQ(), sa: match("sa", "準決勝A卓", [p("自分"), p("田中"), p("高橋"), p("渡辺")], at("A", 1)) }));
    fireEvent.focus(window);
    const next = await within(tableScreen()).findByRole("button", { name: "あなたの次の卓（準決勝A卓）をひらく" });
    expect(within(tableScreen()).getByRole("heading", { name: "予選A卓1" })).toBeInTheDocument();
    expect(within(tableScreen()).getAllByText("次のラウンドへ進出")).toHaveLength(2);
    expect(within(tableScreen()).getByText("38,000")).toBeInTheDocument();
    fireEvent.click(next);
    expect(within(tableScreen()).getByRole("heading", { name: "準決勝A卓" })).toBeInTheDocument();
    expect(within(tableScreen()).getByText("上位2名が決勝へ")).toBeInTheDocument();
    expect(within(tableScreen()).getByRole("button", { name: "点数を入れる" })).toBeInTheDocument();
    fireEvent.click(within(tableScreen()).getByRole("button", { name: "大会" }));
    expect(within(await yours()).getByText("あなたは準決勝A卓")).toBeInTheDocument();
    expectTableWords();
  });

  test("決勝: 見出しは「決勝」、「この卓の1位が優勝」。帯は決勝でも牌の絵。持ち点を今の申告シートで送る", async () => {
    const f = match("f", "決勝卓", [p("自分"), p("小林", 18300), p("加藤"), p("田中", 30500)], at("A", 1));
    mockGet(event(bracket({ ...doneQ(), ...doneS(), f })));
    render(<MahjongCsView />);
    expect(within(await yours()).getByText("あなたは決勝卓")).toBeInTheDocument();
    const view = await openMine();
    expect(within(view).getByRole("heading", { name: "決勝" })).toBeInTheDocument();
    expect(within(view).getByText("この卓の1位が優勝")).toBeInTheDocument();
    expect(within(view).getByText("2/4")).toBeInTheDocument();
    expect(within(view).getByText("まだ：加藤・あなた")).toBeInTheDocument();
    expect(view.querySelector('[data-cs-art="mahjong"]')).not.toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "点数を入れる" }));
    expect(screen.getByText("決勝卓 の結果")).toBeInTheDocument();
    expect(screen.getAllByText("決勝です。1位が優勝です。", { exact: false })).toHaveLength(2);
    fireEvent.change(screen.getByPlaceholderText("25000"), { target: { value: "41200" } });
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "f", points: 41200, expectedStatus: "reporting" }]));
    expectTableWords();
  });
});

describe("優勝が決まったあと", () => {
  // 麻雀は表彰台のデータが champion だけ（podium は null）。2位・3位は決勝卓の着順から出す
  const finished = (first = "自分", third: Record<string, unknown> = {}, q: Partial<ReturnType<typeof base>> = {}) => event(bracket({ ...doneQ(), ...doneS(first), ...q,
    f: match("f", "決勝卓", [p(first, 41200, 1), p("小林", 30500, 2), p("加藤", 18300, 3, third), p("田中", 10000, 4)], { ...at("A", 1), status: "completed" }) }),
  { status: "finished", champion: { displayName: first, pictureUrl: "" }, podium: null });

  test("優勝した本人: 一番上に優勝の絵と名前・決勝の持ち点、2位・3位。本人にだけ「優勝おめでとうございます」", async () => {
    mockGet(finished());
    render(<MahjongCsView />);
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("優勝")).toBeInTheDocument();
    expect(within(podium).getByText("決勝 41,200点")).toBeInTheDocument();
    expect(within(podium).getByText("30,500点")).toBeInTheDocument();
    expect(within(podium).getByText("18,300点")).toBeInTheDocument();
    expect(within(podium).queryByText("田中")).toBeNull();
    expect(podium.querySelector('[data-cs-art="dart"]')).toBeNull();
    expect(within(screen.getByRole("region", { name: "あなたの結果" })).getByText("優勝おめでとうございます")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "あなたの卓" })).toBeNull();
    expect(tile("決勝卓（確定）をひらく")).toBeInTheDocument();
    expectTableWords();
  });

  test("欠席の人は表彰しない（空いた順位は「該当なし」）。入賞していない人には「おめでとうございます」を出さず、どこで終わったかを出す", async () => {
    mockGet(finished("別の人", { absent: true, points: null }, { a1: match("a1", "予選A卓1", [p("別の人", 38000, 1), p("田中", 27000, 2), p("自分", 20000, 3), p("佐藤", 15000, 4)], { ...at("A", 1), status: "completed" }) }));
    render(<MahjongCsView />);
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("別の人")).toBeInTheDocument();
    expect(within(podium).getByText("該当なし")).toBeInTheDocument();
    expect(within(podium).queryByText("加藤")).toBeNull();
    expect(screen.queryByText(/おめでとうございます/)).toBeNull();
    expect(within(await yours()).getByText("予選で終わりました（3位）")).toBeInTheDocument();
  });
});

describe("「来ていた」申請", () => {
  const AT = "2026-12-19T10:00:00.000Z";
  const requested = (mine: boolean) => match("a1", "予選A卓1", mine
    ? [p("田中", 50000, 1), p("鈴木", 30000, 2), p("佐藤", 20000, 3), p("自分", null, 4, { absent: true })]
    : [p("自分", 50000, 1), p("田中", 30000, 2), p("鈴木", 20000, 3), p("来た人", null, 4, { absent: true })],
  { ...at("A", 1), status: "completed", redoRequest: { mine, displayName: mine ? "自分" : "来た人", requestedAt: AT, points: 30000 } });
  const waiting = () => match("sa", "準決勝A卓", [p("自分"), p("田中"), p("高橋"), p("渡辺")], { ...at("A", 1), waitingUpstreamRedo: true });

  test.each([["承認", "承認する", "redoApprove", "来た人さんが来ていたと認めます。この卓の結果を決め直し、次の卓へ進んだ人が入れ替わることがあります"],
    ["却下", "却下する", "redoReject", "来た人さんの申請を却下します。この卓の結果は変わりません"]])(
    "同卓の人: お知らせと確認は「卓」のまま、申請の持ち点を出す。確認をはさんで%sを申請の時刻つきで送る。確認中は次の卓の申告を止める", async (button, confirm, action, text) => {
      mockGet(event(bracket({ ...doneQ(), a1: requested(false), sa: waiting() })));
      render(<MahjongCsView />);
      const box = await screen.findByRole("region", { name: "欠席の申請" });
      expect(within(box).getByText("来た人さんから「予選A卓1に来ていた」と申請がありました")).toBeInTheDocument();
      expect(within(box).getByText("申請の持ち点: 30,000点")).toBeInTheDocument();
      const card = await yours();
      expect(within(card).getByText("前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。")).toBeInTheDocument();
      expect(within(card).queryByRole("button", { name: /入れる|申告|着順/ })).toBeNull();
      // 卓の画面にもお知らせを出し、申告と欠席の操作は出さない
      const view = await openMine();
      expect(within(view).getByRole("region", { name: "欠席の申請" })).toBeInTheDocument();
      expect(within(view).queryByRole("button", { name: /入れる|申告|着順|欠席に/ })).toBeNull();
      fireEvent.click(within(view).getByRole("button", { name: button }));
      expect(screen.getByText(text)).toBeInTheDocument();
      expectTableWords();
      expect(sent()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: confirm }));
      await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", action, requestedAt: AT }]));
    });

  test("欠席にされた本人: 持ち点を入れ、確認をはさんで申請する", async () => {
    mockGet(event(bracket({ ...doneQ(), a1: { ...requested(true), redoRequest: undefined, canRedo: true } as M })));
    render(<MahjongCsView />);
    const card = await yours();
    expect(within(card).getByText("欠席で確定しています")).toBeInTheDocument();
    expect(within(card).getByText("あなたは欠席になっています。来ていた場合は申請してください。同卓の人が承認すると結果を決め直します")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /入れる|結果を申告|申告を修正/ })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.change(screen.getByPlaceholderText("25000"), { target: { value: "40000" } });
    expect(screen.queryByRole("button", { name: "申告する" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "確認へ進む" }));
    expect(sent()).toEqual([]);
    expect(screen.getByText("持ち点 40,000点 で、来ていたことを申請します。同卓の人が承認すると結果を決め直します")).toBeInTheDocument();
    expectTableWords();
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", action: "redoRequest", points: 40000, expectedStatus: "completed" }]));
  });

  test("申請した本人には「申請中」と出て、取り下げられる", async () => {
    mockGet(event(bracket({ ...doneQ(), a1: requested(true) })));
    render(<MahjongCsView />);
    const box = await screen.findByRole("region", { name: "欠席の申請" });
    expect(within(box).getByText("予選A卓1に来ていたことを申請中です。同卓の人の承認を待っています")).toBeInTheDocument();
    expectTableWords();
    fireEvent.click(within(box).getByRole("button", { name: "申請を取り下げる" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", action: "redoWithdraw" }]));
  });

  test("未確定の卓で欠席にされている本人は、持ち点を申告すれば欠席が外れる", async () => {
    mockGet(event(bracket({ a1: match("a1", "予選A卓1", [p("自分", null, null, { absent: true }), p("田中", 27000), p("鈴木"), p("佐藤")], at("A", 1)) })));
    render(<MahjongCsView />);
    const view = await openMine();
    expect(within(view).getByText("あなたは欠席になっています。結果を申告すると欠席が外れます")).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: /欠席にする|取り消す/ })).toBeNull();
    fireEvent.click(within(view).getByRole("button", { name: "結果を申告" }));
    fireEvent.change(screen.getByPlaceholderText("25000"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual([{ csEventId: "cs1", matchId: "a1", points: 0, expectedStatus: "reporting" }]));
  });
});
