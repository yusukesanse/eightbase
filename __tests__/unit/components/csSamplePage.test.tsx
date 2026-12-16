/** @jest-environment jsdom */
import { render } from "@testing-library/react";
import Page from "@/app/demo/cs-sample/page";

jest.mock("@/components/mahjong/MahjongCsView", () => ({ MahjongCsView: () => null }));
jest.mock("@/lib/env", () => ({ isProduction: () => false }));
jest.mock("next/navigation", () => ({ notFound: jest.fn() }));

beforeEach(() => {
  // jsdomにはResponseが無いため、利用するJSON境界のみを補う。
  global.Response = jest.fn((body: string) => ({ ok: true, status: 200, json: async () => JSON.parse(body) })) as unknown as typeof Response;
});
afterEach(() => jest.useRealTimers());

test("見本APIのみ差し替え、対象外は元fetchへ渡しアンマウントで復元する", async () => {
  const original = jest.fn().mockResolvedValue({ passthrough: true });
  window.fetch = original;
  const { unmount } = render(<Page />);
  expect((await (await fetch("/api/poker/cs")).json()).event.csEventId).toBe("cs1");
  await fetch("/api/poker/cs/match", { method: "PATCH", body: JSON.stringify({ csEventId: "cs1", matchId: "a" }) });
  await fetch("/api/poker/cs/entry", { method: "POST" });
  expect(original).not.toHaveBeenCalled();
  const args = ["/api/poker/cs/match", { method: "PATCH", body: JSON.stringify({ csEventId: "other" }) }] as const;
  await fetch(...args);
  expect(original).toHaveBeenLastCalledWith(...args);
  await fetch("/api/other");
  expect(original).toHaveBeenLastCalledWith("/api/other", undefined);
  await fetch("https://elsewhere.example/api/poker/cs");
  expect(original).toHaveBeenLastCalledWith("https://elsewhere.example/api/poker/cs", undefined);
  unmount();
  expect(window.fetch).toBe(original);
});

test("自動オープンタイマーをアンマウントで解除する", () => {
  jest.useFakeTimers();
  window.history.replaceState({}, "", "?open=players");
  window.fetch = jest.fn();
  const { unmount } = render(<Page />);
  expect(jest.getTimerCount()).toBe(1);
  unmount();
  expect(jest.getTimerCount()).toBe(0);
  window.history.replaceState({}, "", "/");
});
