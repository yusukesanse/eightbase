/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
