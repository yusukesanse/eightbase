/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { unfold } from "./csTestHelpers";

// ビリヤードの新しいCS画面: 1対1・勝った人を申告・点数なし・台は1台（「第n試合」）。
// 準々決勝4試合 → 準決勝2試合 → 3位決定戦 → 決勝。公開データは今のまま（相手が誰を勝者にしたかは来ない）。
jest.mock("@/hooks/useAutoRefresh", () => ({ useAutoRefresh: () => {} }));

type P = Record<string, unknown>;
const p = (name: string, rank: number | null = null, over: P = {}): P =>
  ({ playerKey: `k-${name}`, displayName: name, pictureUrl: "", points: rank == null ? null : rank === 1 ? 1 : 0, rank, seed: false, isMe: name === "自分", claimed: false, ...over });
const m = (matchId: string, label: string, players: P[], over: P = {}): P =>
  ({ matchId, label, status: "reporting", advanceCount: 1, pendingSeats: [], tiebreakMine: false, myClaim: null, loserAdvances: false, players, ...over });
const done = (matchId: string, label: string, win: string, lose: string, over: P = {}) => m(matchId, label, [p(win, 1), p(lose, 2)], { status: "completed", ...over });
const QN = [["自分", "田中"], ["佐藤", "高橋"], ["渡辺", "中村"], ["加藤", "吉田"]];
const q = (i: number, over: P = {}, players = QN[i].map((n) => p(n))) => m(`q${i + 1}`, `準々決勝${"ABCD"[i]}卓`, players, over);
const qDone = QN.map(([a, b], i) => done(`q${i + 1}`, `準々決勝${"ABCD"[i]}卓`, a, b));
const win = (a: string, b: string) => [`${a} 勝者`, `${b} 勝者`];
const s5 = m("s5", "準決勝A卓", [], { loserAdvances: true, pendingSeats: win("準々決勝A卓", "準々決勝B卓") });
const s6 = m("s6", "準決勝B卓", [], { loserAdvances: true, pendingSeats: win("準々決勝C卓", "準々決勝D卓") });
const t7 = m("t", "3位決定戦", [], { pendingSeats: ["準決勝A卓 敗者", "準決勝B卓 敗者"] });
const f8 = m("f", "決勝卓", [], { pendingSeats: win("準決勝A卓", "準決勝B卓") });
const s5Done = (w: string, l: string) => done("s5", "準決勝A卓", w, l, { loserAdvances: true });
const s6Done = done("s6", "準決勝B卓", "渡辺", "加藤", { loserAdvances: true });
const rounds = (qs: P[], a: P, b: P, third: P | null, final: P) => [
  { type: "prelim", label: "準々決勝", advanceCount: 1, matches: qs },
  { type: "prelim", label: "準決勝", advanceCount: 1, matches: [a, b] },
  ...(third ? [{ type: "third", label: "3位決定戦", advanceCount: 1, matches: [third] }] : []),
  { type: "final", label: "決勝", advanceCount: 1, matches: [final] },
];
const event = (r: unknown[], over: P = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ビリヤードチャンピオンシップ", eventDate: "2026-12-18", status: "running", capacity: 8,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 8, waitlistCount: 0,
  myEntry: { state: "confirmed", waitlistPosition: null }, demoDummy: false, champion: null, podium: null, entrants: [], rounds: r, ...over,
});
const start = (first: P = q(0)) => rounds([first, q(1), q(2), q(3)], s5, s6, t7, f8);
const finishedOver = (gold: string, silver: string, bronze: string | null) => ({ status: "finished", champion: { displayName: gold, pictureUrl: "" },
  podium: { gold: { displayName: gold }, silver: { displayName: silver }, bronze: bronze ? { displayName: bronze } : null } });

const show = (r: unknown[], over: P = {}) => {
  global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () =>
    url === "/api/billiards/cs" ? { event: event(r, over), entered: true } : { success: true } })) as jest.Mock;
  return render(<MahjongCsView game="billiards" />);
};
const yours = () => screen.findByRole("region", { name: "あなたの卓" });
const openMine = async () => {
  fireEvent.click(within(await yours()).getByRole("button", { name: "試合をひらく" }));
  return screen.getByRole("region", { name: "試合" });
};
const openTile = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("region", { name: "試合" });
};
const mascots = () => document.querySelectorAll("[data-cs-mascot]").length;
/** 利用者に「卓」も、点数（数字＋点）も見せない */
const expectNoTableNoPoints = () => {
  expect(document.body.textContent).not.toMatch(/卓/);
  expect(document.body.textContent).not.toMatch(/\d\s*点/);
};
const sent = () => JSON.parse((fetch as jest.Mock).mock.calls.find(([u]) => u === "/api/billiards/cs/match")[1].body);

afterEach(() => jest.restoreAllMocks());

describe("申告前", () => {
  test("大会の画面: 「第n試合」の縦並び。勝者と敗者の進む先を分けて出し、3位決定戦に「決勝へ」と出さない", async () => {
    show(start());
    const card = await yours();
    expect(within(card).getByText("あなたは第1試合")).toBeInTheDocument();
    expect(within(card).getByText("終わったら入れてね")).toBeInTheDocument();
    expect(mascots()).toBeGreaterThan(0);
    for (const name of [/^第1試合（次の試合）/, /^第2試合（→ 第5試合へ）/, /^第4試合（→ 第6試合へ）/, /^第5試合（→ 決勝へ）/, /^3位決定戦（3位を決める）/, /^決勝（勝者が優勝）/]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("勝者が準決勝へ")).toBeInTheDocument();
    expect(screen.getByText("勝者が決勝へ")).toBeInTheDocument();
    expect(screen.getByText("勝者が3位")).toBeInTheDocument();
    expect(screen.queryByText(/位が/)).toBeNull();
    // 空席の札は試合の名前で呼ぶ
    expect(screen.getByText("第5試合 敗者")).toBeInTheDocument();
    expect(screen.getByText("第6試合 勝者")).toBeInTheDocument();
    // 札の帯は布の青
    expect(screen.getByText("第2試合").parentElement).toHaveStyle({ background: "rgb(31, 95, 139)" });
    expectNoTableNoPoints();
  });

  test("申告はボタンで今の申告シートをひらく（枠の中では選ばせない）。送る中身は今のまま", async () => {
    show(start());
    const screenEl = await openMine();
    expect(within(screenEl).getByText("準々決勝・勝者が準決勝へ")).toBeInTheDocument();
    expect(within(screenEl).getByRole("heading", { name: "この試合の2人" })).toBeInTheDocument();
    expect(within(screenEl).getByText("まだ：田中・あなた")).toBeInTheDocument();
    expect(within(screenEl).getByText("終わったら入れてね")).toBeInTheDocument();
    expect(screenEl.querySelector("[data-cs-art='billiards']")).not.toBeNull();
    expect(screen.queryByText("勝ったのは？")).toBeNull();
    const button = within(screenEl).getByRole("button", { name: "勝った人を選ぶ" });
    expect(button.className).toContain("!bg-[#d9ff00]");
    fireEvent.click(button);
    expect(screen.getByRole("heading", { name: "第1試合 の結果" })).toBeInTheDocument();
    expect(screen.getByText("勝ったのは？")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expectNoTableNoPoints();
    fireEvent.click(screen.getByRole("button", { name: "自分（あなた）" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual({ csEventId: "cs1", matchId: "q1", winner: "me", expectedStatus: "reporting" }));
  });

  test("黄緑の帯の中の主ボタンは墨地に白文字", async () => {
    show(start());
    expect(within(await yours()).getByRole("button", { name: "勝った人を選ぶ" }).className).toContain("!bg-[#212121]");
  });
});

describe("片方だけ申告", () => {
  test("自分だけ申告: 相手待ちと自分の申告を出し、直せる。吹き出しの言葉は出さずキャラクターは残る", async () => {
    show(start(q(0, { myClaim: "me" }, [p("自分", null, { claimed: true }), p("田中")])));
    const screenEl = await openMine();
    expect(within(screenEl).getByText("申告済み・相手の申告待ち")).toBeInTheDocument();
    expect(within(screenEl).getByText("あなたの申告: 自分の勝ち")).toBeInTheDocument();
    expect(within(screenEl).getByRole("button", { name: "申告を修正" })).toBeInTheDocument();
    expect(within(screenEl).getByText("まだ：田中")).toBeInTheDocument();
    expect(screen.queryByText("終わったら入れてね")).toBeNull();
    expect(mascots()).toBeGreaterThan(0);
    expectNoTableNoPoints();
  });

  test("相手だけ申告: 「あとはあなただけ！」。相手が誰の勝ちにしたかは出さない", async () => {
    show(start(q(0, {}, [p("自分"), p("田中", null, { claimed: true })])));
    const screenEl = await openMine();
    expect(within(screenEl).getByText("あとはあなただけ！")).toBeInTheDocument();
    expect(within(screenEl).getByText("まだ：あなた")).toBeInTheDocument();
    const row = within(screenEl).getByText("田中").closest("[data-cs-row]") as HTMLElement;
    expect(within(row).getByText("申告済み")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/の勝ち|申告[:：]/);
  });
});

describe("食い違い", () => {
  const disputed = () => start(q(0, { status: "disputed", myClaim: "me" }, [p("自分", null, { claimed: true }), p("田中", null, { claimed: true })]));

  test("札「確認待ち」・「2人の申告が違います」・吹き出し「あれ？ちがうみたい」。出し直せる", async () => {
    show(disputed());
    const card = await yours();
    expect(within(card).getByText("2人の申告が違います")).toBeInTheDocument();
    expect(within(card).getByText("あれ？ちがうみたい")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^第1試合（確認待ち）/ })).toBeInTheDocument();
    const screenEl = await openMine();
    expect(within(screenEl).getByText("確認待ち")).toBeInTheDocument();
    expect(within(screenEl).getByText("2人の申告が違います")).toBeInTheDocument();
    expect(within(screenEl).getByText("あれ？ちがうみたい")).toBeInTheDocument();
    expect(within(screenEl).getByText("あなたの申告: 自分の勝ち")).toBeInTheDocument();
    // 相手の申告の中身は出さない
    expect(screenEl.textContent).not.toMatch(/田中の勝ち|相手の勝ち/);
    expectNoTableNoPoints();
    fireEvent.click(within(screenEl).getByRole("button", { name: "申告を出し直す" }));
    fireEvent.click(screen.getByRole("button", { name: "相手" }));
    fireEvent.click(screen.getByRole("button", { name: "申告する" }));
    await waitFor(() => expect(sent()).toEqual({ csEventId: "cs1", matchId: "q1", winner: "opponent", expectedStatus: "disputed" }));
  });
});

describe("確定", () => {
  test("確定した試合は「勝ち／負け」の文字で出し、内部の 1・0 や着順の数字を出さない", async () => {
    show(rounds(qDone, m("s5", "準決勝A卓", [p("自分"), p("佐藤")], { loserAdvances: true }), s6, t7, f8));
    const tile = await screen.findByRole("button", { name: /^第1試合（確定）/ });
    expect(within(tile).getByText("勝ち")).toBeInTheDocument();
    expect(within(tile).getByText("負け")).toBeInTheDocument();
    expect(tile.textContent!.replace("第1試合", "")).not.toMatch(/\d/);
    fireEvent.click(tile);
    const screenEl = screen.getByRole("region", { name: "試合" });
    expect(within(screenEl).getByText("結果が確定しました")).toBeInTheDocument();
    const row = within(screenEl).getByText("自分").closest("[data-cs-row]") as HTMLElement;
    expect(within(row).getByText("勝")).toBeInTheDocument();
    expect(within(screenEl).getByText("敗")).toBeInTheDocument();
    // 着順の数字（1・2）は出さない（勝／敗で伝える）
    expect(row.textContent).not.toMatch(/\d/);
    expectNoTableNoPoints();
  });

  test("準決勝の進む先は、勝者（決勝）と敗者（3位決定戦）の両方を出す", async () => {
    show(rounds(qDone, m("s5", "準決勝A卓", [p("自分"), p("佐藤")], { loserAdvances: true }), s6, t7, f8));
    const screenEl = await openMine();
    expect(within(screenEl).getByText("準決勝・勝者が決勝へ")).toBeInTheDocument();
    expect(within(screenEl).getByText("勝者が決勝へ")).toBeInTheDocument();
    expect(within(screenEl).getByText("負けた人は3位決定戦へ")).toBeInTheDocument();
  });

  test("準々決勝で負けた人には「終わりました（負け）」。選手の一覧も勝ち負けで出す", async () => {
    const lost = [done("q1", "準々決勝A卓", "田中", "自分"), ...qDone.slice(1)];
    show(rounds(lost, m("s5", "準決勝A卓", [p("田中"), p("佐藤")], { loserAdvances: true }), s6, t7, f8));
    expect(within(await yours()).getByText("準々決勝で終わりました（負け）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^選手/ }));
    const out = screen.getByRole("region", { name: "ここまで" });
    expect(within(out).getByText("第1試合 負け")).toBeInTheDocument();
    expect(out.textContent).not.toMatch(/\d位/);
    expectNoTableNoPoints();
  });
});

describe("3位決定戦", () => {
  const third = (players: P[], over: P = {}) => m("t", "3位決定戦", players, over);
  const lostSemi = (t: P) => rounds(qDone, s5Done("佐藤", "自分"), s6Done, t, m("f", "決勝卓", [p("佐藤"), p("渡辺")]));

  test("準決勝で負けた人は3位決定戦へ: 「終わりました」と出さず、次の試合への入口を出す", async () => {
    show(lostSemi(third([p("自分"), p("加藤")])));
    const card = await yours();
    expect(within(card).getByText("あなたは3位決定戦")).toBeInTheDocument();
    expect(screen.queryByText(/終わりました/)).toBeNull();
    const semi = await openTile(/^第5試合（確定）/);
    const row = within(semi).getByText("自分").closest("[data-cs-row]") as HTMLElement;
    expect(within(row).getByText("3位決定戦へ")).toBeInTheDocument();
    expect(within(semi).getByRole("button", { name: "あなたの次の試合（3位決定戦）をひらく" })).toBeInTheDocument();
    expect(within(semi).getByText("負けた人は3位決定戦へ")).toBeInTheDocument();
  });

  test("3位決定戦に「勝てば優勝！」を出さない（勝てば3位）。申告はできる", async () => {
    show(lostSemi(third([p("自分"), p("加藤")])));
    const card = await yours();
    expect(within(card).queryByText("勝てば優勝！")).toBeNull();
    const screenEl = await openMine();
    expect(within(screenEl).getByRole("heading", { name: "3位決定戦" })).toBeInTheDocument();
    expect(within(screenEl).getAllByText("勝者が3位").length).toBeGreaterThan(0);
    expect(screen.queryByText("勝てば優勝！")).toBeNull();
    expect(screen.queryByText(/優勝/)).toBeNull();
    expect(within(screenEl).getByText("終わったら入れてね")).toBeInTheDocument();
    expect(within(screenEl).getByRole("button", { name: "勝った人を選ぶ" })).toBeInTheDocument();
    expectNoTableNoPoints();
  });

  test("3位決定戦で負けた人は「3位決定戦で終わりました（4位）」", async () => {
    show(lostSemi(done("t", "3位決定戦", "加藤", "自分")));
    expect(within(await yours()).getByText("3位決定戦で終わりました（4位）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^選手/ }));
    expect(within(screen.getByRole("region", { name: "ここまで" })).getByText("4位")).toBeInTheDocument();
  });
});

describe("決勝と優勝", () => {
  test("決勝は「勝った人が優勝」・吹き出し「勝てば優勝！」", async () => {
    show(rounds(qDone, s5Done("自分", "佐藤"), s6Done, m("t", "3位決定戦", [p("佐藤"), p("加藤")]), m("f", "決勝卓", [p("自分"), p("渡辺")])));
    expect(within(await yours()).getByText("勝てば優勝！")).toBeInTheDocument();
    const screenEl = await openMine();
    expect(within(screenEl).getByRole("heading", { name: "決勝" })).toBeInTheDocument();
    expect(within(screenEl).getByText("勝った人が優勝")).toBeInTheDocument();
    expect(within(screenEl).getByText("勝てば優勝！")).toBeInTheDocument();
    expect(screenEl.textContent).not.toMatch(/1位/);
    expectNoTableNoPoints();
  });

  test("優勝画面は3位まで。点数（決勝 1・0）は出さない", async () => {
    show(rounds(qDone, s5Done("自分", "佐藤"), s6Done, done("t", "3位決定戦", "佐藤", "加藤"), done("f", "決勝卓", "自分", "渡辺")), finishedOver("自分", "渡辺", "佐藤"));
    const podium = await screen.findByRole("region", { name: "表彰台" });
    for (const text of ["優勝", "自分", "2位", "渡辺", "3位", "佐藤"]) expect(within(podium).getByText(text)).toBeInTheDocument();
    expect(within(podium).queryByText("4位")).toBeNull();
    expect(podium.textContent).not.toMatch(/決勝\s*\d|[01]$/);
    expect(within(podium).queryByText("0")).toBeNull();
    expect(within(screen.getByRole("region", { name: "あなたの結果" })).getByText("優勝おめでとうございます")).toBeInTheDocument();
    expect(podium.querySelector("[data-cs-art='ball']")).not.toBeNull();
    expectNoTableNoPoints();
  });

  test("決勝が先に確定しても、3位決定戦が確定するまで優勝画面は出さない", async () => {
    show(rounds(qDone, s5Done("自分", "佐藤"), s6Done, m("t", "3位決定戦", [p("佐藤"), p("加藤")]), done("f", "決勝卓", "自分", "渡辺")));
    expect(await screen.findByText("決勝で終わりました（優勝）")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "表彰台" })).toBeNull();
  });

  test("3位決定戦の無い大会でも描ける。敗者の進む先も空の3位も出さない", async () => {
    const semi = { loserAdvances: false };
    show(rounds(qDone, m("s5", "準決勝A卓", [p("自分"), p("佐藤")], semi), { ...s6, ...semi }, null, f8));
    const screenEl = await openMine();
    expect(within(screenEl).getByText("勝者が決勝へ")).toBeInTheDocument();
    expect(screen.queryByText(/3位/)).toBeNull();
    expect(screen.queryByText(/負けた人/)).toBeNull();
  });

  test("3位決定戦の無い大会の優勝画面は2位まで", async () => {
    const semi = { loserAdvances: false };
    show(rounds(qDone, done("s5", "準決勝A卓", "自分", "佐藤", semi), done("s6", "準決勝B卓", "渡辺", "加藤", semi), null, done("f", "決勝卓", "渡辺", "自分")), finishedOver("渡辺", "自分", null));
    const podium = await screen.findByRole("region", { name: "表彰台" });
    expect(within(podium).getByText("2位")).toBeInTheDocument();
    expect(within(podium).queryByText("3位")).toBeNull();
    expect(within(podium).queryByText("該当なし")).toBeNull();
    expect(within(screen.getByRole("region", { name: "あなたの結果" })).getByText("2位でした")).toBeInTheDocument();
  });
});

describe("欠席", () => {
  test("未申告の相手を欠席にできる（確認をはさむ）", async () => {
    show(start());
    const screenEl = await openMine();
    // 「欠席にする」は行に並べず、その人の行を押してから出す
    expect(within(screenEl).queryByRole("button", { name: "田中を欠席にする" })).toBeNull();
    unfold(screenEl);
    fireEvent.click(within(screenEl).getByRole("button", { name: "田中を欠席にする" }));
    expect(screen.getByText("田中さんを欠席にします。欠席の人はこの試合で最下位になります")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "欠席にする" }));
    await waitFor(() => expect(sent()).toEqual({ csEventId: "cs1", matchId: "q1", action: "absent", targetIndex: 1, absent: true, expectedStatus: "reporting" }));
  });

  test("欠席にされた本人には案内と「勝敗を申告」を出す。キャラクターは残る", async () => {
    show(start(q(0, {}, [p("自分", null, { absent: true }), p("田中")])));
    const screenEl = await openMine();
    expect(within(screenEl).getByText("あなたは欠席になっています。結果を申告すると欠席が外れます")).toBeInTheDocument();
    expect(within(screenEl).getByRole("button", { name: "勝敗を申告" })).toBeInTheDocument();
    expect(mascots()).toBeGreaterThan(0);
    expectNoTableNoPoints();
  });

  test("欠席で負けが確定した本人は「来ていた」と申請できる。文言は「卓」と呼ばない", async () => {
    show(rounds([done("q1", "準々決勝A卓", "田中", "自分", { canRedo: true, players: [p("田中", 1), p("自分", 2, { absent: true })] }), ...qDone.slice(1)],
      m("s5", "準決勝A卓", [p("田中"), p("佐藤")], { loserAdvances: true }), s6, t7, f8));
    fireEvent.click(within(await yours()).getByRole("button", { name: "来ていたことを申請する" }));
    fireEvent.click(screen.getByRole("button", { name: "自分（あなた）" }));
    expectNoTableNoPoints();
    fireEvent.click(screen.getByRole("button", { name: "申請する" }));
    await waitFor(() => expect(sent()).toEqual({ csEventId: "cs1", matchId: "q1", action: "redoRequest", winner: "me", expectedStatus: "completed" }));
  });
});
