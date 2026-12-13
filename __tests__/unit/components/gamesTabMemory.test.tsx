/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TextEncoder } from "util";
import { useSessionTab } from "@/hooks/useSessionTab";
import { GamesHub } from "@/components/games/GamesHub";
import { DartsLeagueView } from "@/components/darts/DartsLeagueView";

// ゲーム画面を再読み込みしても、選んでいた種目と下タブに戻る（sessionStorage に覚える）。
// 参加費の決済戻り（?dartspay= など）のときは、覚えた値より「その種目の参加タブ」を優先する。
// jest.mock は import より前に動くので、巻き上げられる function 宣言にして、出した画面の記録も関数に持たせる
function mockStub(name: string) {
  return () => { mockStub.mounted.push(name); return <p>{name}の画面</p>; };
}
mockStub.mounted = [] as string[];
const mounted = mockStub.mounted;
jest.mock("@/components/mahjong/MahjongLeagueView", () => ({ MahjongLeagueView: mockStub("麻雀") }));
jest.mock("@/components/billiards/BilliardsLeagueView", () => ({ BilliardsLeagueView: mockStub("ビリヤード") }));
jest.mock("@/components/poker/PokerLeagueView", () => ({ PokerLeagueView: mockStub("ポーカー") }));
jest.mock("@/components/darts/DartsLeagueBoard", () => ({ DartsLeagueBoard: mockStub("ダーツのリーグ") }));
jest.mock("@/components/darts/DartsJoinTab", () => ({ DartsJoinTab: mockStub("ダーツの参加") }));
jest.mock("@/components/darts/DartsReportTab", () => ({ DartsReportTab: () => null }));
jest.mock("@/components/darts/DartsRulesTab", () => ({ DartsRulesTab: mockStub("ダーツのルール") }));
jest.mock("@/components/mahjong/MahjongCsView", () => ({ MahjongCsView: mockStub("ダーツのCS") }));
jest.mock("@/hooks/useAutoRefresh", () => ({ useAutoRefresh: () => {} }));

const GAME_KEY = "swr:ui:games:game";
const DARTS_TAB_KEY = "swr:ui:games:tab:darts";
const selectedTab = () => screen.getAllByRole("tab", { selected: true }).map((t) => t.textContent);

beforeEach(() => {
  mounted.length = 0;
  sessionStorage.clear();
  window.history.replaceState({}, "", "/games");
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) })) as jest.Mock;
});
afterEach(() => jest.restoreAllMocks());

describe("useSessionTab", () => {
  const TABS = ["a", "b", "c"] as const;
  function Probe({ override }: { override?: () => "a" | "b" | "c" | null }) {
    const [value, setValue, ready] = useSessionTab("swr:ui:test", TABS, "a", override);
    return <button onClick={() => setValue("c")}>{`${value}:${ready ? "ready" : "wait"}`}</button>;
  }
  test("サーバーと最初の描画は既定値で、まだ読み込み済みにしない（hydration がずれない）", () => {
    sessionStorage.setItem("swr:ui:test", "b");
    // jsdom には TextEncoder が無いので、足してからサーバー描画を読み込む
    Object.assign(globalThis, { TextEncoder });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { renderToString } = require("react-dom/server") as typeof import("react-dom/server");
    expect(renderToString(<Probe />)).toContain("a:wait");
  });
  test("覚えた値があれば戻す。無ければ既定値", () => {
    render(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("a:ready");
    sessionStorage.setItem("swr:ui:test", "b");
    render(<Probe />);
    expect(screen.getAllByRole("button")[1]).toHaveTextContent("b:ready");
  });
  test("知らない値は既定値に戻す", () => {
    sessionStorage.setItem("swr:ui:test", "zzz");
    render(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("a:ready");
  });
  test("選ぶと覚える", () => {
    render(<Probe />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("c:ready");
    expect(sessionStorage.getItem("swr:ui:test")).toBe("c");
  });
  test("優先する値（決済戻り）があれば、覚えた値より優先して覚え直す", () => {
    sessionStorage.setItem("swr:ui:test", "b");
    render(<Probe override={() => "c"} />);
    expect(screen.getByRole("button")).toHaveTextContent("c:ready");
    expect(sessionStorage.getItem("swr:ui:test")).toBe("c");
  });
  test("sessionStorage が使えなくても落ちず、既定値で動く", () => {
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    render(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("a:ready");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("c:ready");
  });
});

describe("GamesHub（種目）", () => {
  test("何も覚えていなければ麻雀", () => {
    render(<GamesHub />);
    expect(screen.getByText("麻雀の画面")).toBeInTheDocument();
  });
  test("覚えた種目に戻す。既定の麻雀の画面は一度も出さない（無駄な取得をしない）", () => {
    sessionStorage.setItem(GAME_KEY, "poker");
    render(<GamesHub />);
    expect(screen.getByText("ポーカーの画面")).toBeInTheDocument();
    expect(selectedTab()).toEqual(["ポーカー"]);
    expect(mounted).not.toContain("麻雀");
  });
  test("種目を選ぶと覚える", () => {
    render(<GamesHub />);
    fireEvent.click(screen.getByRole("tab", { name: "ビリヤード" }));
    expect(screen.getByText("ビリヤードの画面")).toBeInTheDocument();
    expect(sessionStorage.getItem(GAME_KEY)).toBe("billiards");
  });
  test("知らない種目を覚えていたら麻雀に戻す", () => {
    sessionStorage.setItem(GAME_KEY, "chess");
    render(<GamesHub />);
    expect(screen.getByText("麻雀の画面")).toBeInTheDocument();
  });
  test("決済戻りのときは、覚えた種目より決済した種目を優先する", () => {
    sessionStorage.setItem(GAME_KEY, "poker");
    window.history.replaceState({}, "", "/games?billiardspay=e1");
    render(<GamesHub />);
    expect(screen.getByText("ビリヤードの画面")).toBeInTheDocument();
    expect(mounted).toEqual(expect.not.arrayContaining(["ポーカー", "麻雀"]));
  });
});

describe("種目の下タブ（ダーツで代表）", () => {
  test("覚えた下タブに戻す。既定のリーグの中身は一度も出さない", async () => {
    sessionStorage.setItem(DARTS_TAB_KEY, "cs");
    render(<DartsLeagueView />);
    expect(await screen.findByText("ダーツのCSの画面")).toBeInTheDocument();
    expect(selectedTab()).toEqual(["CS"]);
    expect(mounted).not.toContain("ダーツのリーグ");
  });
  test("下タブを選ぶと覚える。種目ごとに別々に覚える", async () => {
    render(<DartsLeagueView />);
    fireEvent.click(await screen.findByRole("tab", { name: "ルール/約款" }));
    expect(sessionStorage.getItem(DARTS_TAB_KEY)).toBe("rules");
    expect(sessionStorage.getItem("swr:ui:games:tab:mahjong")).toBeNull();
  });
  test("知らない下タブを覚えていたらリーグに戻す", async () => {
    sessionStorage.setItem(DARTS_TAB_KEY, "match");
    render(<DartsLeagueView />);
    expect(await screen.findByText("ダーツのリーグの画面")).toBeInTheDocument();
  });
  test("決済戻り（?dartspay=）のときは、CS を覚えていても参加タブを開いて決済を確定する", async () => {
    sessionStorage.setItem(DARTS_TAB_KEY, "cs");
    window.history.replaceState({}, "", "/games?dartspay=e1");
    render(<DartsLeagueView />);
    expect(await screen.findByText("ダーツの参加の画面")).toBeInTheDocument();
    expect(selectedTab()).toEqual(["参加"]);
    expect(mounted).not.toContain("ダーツのCS");
    await waitFor(() => expect((fetch as jest.Mock).mock.calls.some(([url]) => String(url).includes("/api/darts/entries/complete"))).toBe(true));
  });
  test("別の種目の決済戻りでは、覚えた下タブのまま", async () => {
    sessionStorage.setItem(DARTS_TAB_KEY, "cs");
    window.history.replaceState({}, "", "/games?mjpay=e1");
    render(<DartsLeagueView />);
    expect(await screen.findByText("ダーツのCSの画面")).toBeInTheDocument();
  });
});

describe("今日はCS（ゲーム画面の一番上）", () => {
  // 2026-12-20 12:00 JST。本番は TZ=UTC なので、JST の暦日で比べること
  const NOON_JST = new Date("2026-12-20T03:00:00Z");
  const cs = (over: Record<string, unknown> = {}) => ({ event: { eventDate: "2026-12-20", status: "running", myEntry: { state: "confirmed", waitlistPosition: null }, ...over } });
  const mockCs = (byGame: Record<string, unknown>) => {
    global.fetch = jest.fn(async (url: string) => {
      const game = /^\/api\/(\w+)\/cs$/.exec(String(url))?.[1];
      const body = game ? byGame[game] ?? { event: null } : {};
      if (body instanceof Error) throw body;
      return { ok: true, json: async () => body };
    }) as jest.Mock;
  };
  const csCalls = () => (fetch as jest.Mock).mock.calls.filter(([url]) => /\/cs$/.test(String(url))).length;
  const openButton = (label: string) => screen.findByRole("button", { name: `${label}CSを開く` });
  beforeEach(() => { jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }).setSystemTime(NOON_JST); });
  afterEach(() => jest.useRealTimers());

  test("今日が開催日で、自分が確定参加者なら出す。複数種目なら種目ごとに出す", async () => {
    mockCs({ darts: cs(), poker: cs({ status: "closed" }) });
    render(<GamesHub />);
    expect(await screen.findByText("今日はダーツCSです")).toBeInTheDocument();
    expect(screen.getByText("今日はポーカーCSです")).toBeInTheDocument();
    expect(screen.queryByText("今日は麻雀CSです")).toBeNull();
  });

  test.each([
    ["別の日", cs({ eventDate: "2026-12-21" })],
    ["参加していない", cs({ myEntry: null })],
    ["キャンセル待ち", cs({ myEntry: { state: "waitlisted", waitlistPosition: 1 } })],
    ["終了した", cs({ status: "finished" })],
    ["取得に失敗した", new Error("network")],
  ])("%s CS は出さない", async (_name, darts) => {
    mockCs({ darts, poker: cs() });
    render(<GamesHub />);
    await screen.findByText("今日はポーカーCSです");
    expect(screen.queryByText("今日はダーツCSです")).toBeNull();
  });

  test("JST の暦日で比べる（UTC ではまだ前日の朝でも、JST の開催日なら出す）", async () => {
    jest.setSystemTime(new Date("2026-12-19T15:30:00Z"));
    mockCs({ darts: cs() });
    render(<GamesHub />);
    expect(await screen.findByText("今日はダーツCSです")).toBeInTheDocument();
  });

  test("別の種目を表示中に押すと、その種目の CS タブを開く", async () => {
    mockCs({ darts: cs() });
    render(<GamesHub />);
    expect(screen.getByText("麻雀の画面")).toBeInTheDocument();
    fireEvent.click(await openButton("ダーツ"));
    expect(await screen.findByText("ダーツのCSの画面")).toBeInTheDocument();
    expect(selectedTab()).toEqual(["ダーツ", "CS"]);
    expect(sessionStorage.getItem(GAME_KEY)).toBe("darts");
    expect(sessionStorage.getItem(DARTS_TAB_KEY)).toBe("cs");
  });

  test("その種目の別のタブを表示中に押しても、CS タブへ切り替わる", async () => {
    sessionStorage.setItem(GAME_KEY, "darts");
    sessionStorage.setItem(DARTS_TAB_KEY, "rules");
    mockCs({ darts: cs() });
    render(<GamesHub />);
    expect(await screen.findByText("ダーツのルールの画面")).toBeInTheDocument();
    fireEvent.click(await openButton("ダーツ"));
    expect(await screen.findByText("ダーツのCSの画面")).toBeInTheDocument();
    expect(selectedTab()).toEqual(["ダーツ", "CS"]);
  });

  test("もうその種目の CS タブを開いていれば、押しても画面を作り直さない（取得をやり直さない）", async () => {
    sessionStorage.setItem(GAME_KEY, "darts");
    sessionStorage.setItem(DARTS_TAB_KEY, "cs");
    mockCs({ darts: cs() });
    render(<GamesHub />);
    expect(await screen.findByText("ダーツのCSの画面")).toBeInTheDocument();
    const button = await openButton("ダーツ");
    const before = mounted.filter((name) => name === "ダーツのCS").length;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(screen.getByText("ダーツのCSの画面")).toBeInTheDocument();
    expect(mounted.filter((name) => name === "ダーツのCS")).toHaveLength(before);
  });

  test("決済戻りのクエリが URL にある間は出さない（押すと決済の確定が走る「参加」タブを作り直してしまう）", async () => {
    window.history.replaceState({}, "", "/games?mjpay=e1");
    mockCs({ darts: cs() });
    render(<GamesHub />);
    await waitFor(() => expect(sessionStorage.getItem("swr:cs-today")).not.toBeNull());
    await act(async () => {});
    expect(screen.queryByText("今日はダーツCSです")).toBeNull();
  });

  test("10分以内に開き直しても取り直さない。10分を過ぎたら取り直す。保存先は swr: で始まるキー", async () => {
    mockCs({ darts: cs() });
    const first = render(<GamesHub />);
    await screen.findByText("今日はダーツCSです");
    expect(csCalls()).toBe(4);
    expect(sessionStorage.getItem("swr:cs-today")).not.toBeNull();
    // 他人の名前などは保存しない（種目と開催日だけ）
    expect(JSON.parse(sessionStorage.getItem("swr:cs-today")!).data).toEqual([{ game: "darts", eventDate: "2026-12-20" }]);
    first.unmount();
    jest.setSystemTime(new Date(NOON_JST.getTime() + 9 * 60_000));
    const second = render(<GamesHub />);
    await screen.findByText("今日はダーツCSです");
    expect(csCalls()).toBe(4);
    second.unmount();
    jest.setSystemTime(new Date(NOON_JST.getTime() + 11 * 60_000));
    render(<GamesHub />);
    await screen.findByText("今日はダーツCSです");
    expect(csCalls()).toBe(8);
  });

  test("取得に失敗した種目があるときは覚えない（次に開いたとき取り直す）", async () => {
    mockCs({ darts: new Error("network"), poker: cs() });
    render(<GamesHub />);
    await screen.findByText("今日はポーカーCSです");
    expect(sessionStorage.getItem("swr:cs-today")).toBeNull();
  });
});
