/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CsParticipantList from "./CsParticipantList";
import type { MahjongCsEvent } from "@/types/mahjong";

const event = {
  csEventId: "test-event", status: "entry", capacity: 4,
  entries: ["太郎", "次郎"].map((displayName, i) => ({
    lineUserId: `user-${i}`, displayName, tier: "一般", rank: 0,
    enteredAt: "2026-12-01T00:00:00Z", state: "confirmed",
  })),
} as MahjongCsEvent;

function setup() {
  const onChanged = jest.fn();
  render(<CsParticipantList event={event} onChanged={onChanged} onError={jest.fn()} />);
  return { onChanged };
}

afterEach(() => jest.restoreAllMocks());

test("行の操作から対象名を確認し、キャンセルとEscapeで元の操作へ戻れる", () => {
  setup();
  const trigger = screen.getByRole("button", { name: "太郎さんを外す" });
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog").textContent).toContain("太郎さん");
  const cancel = within(screen.getByRole("dialog")).getByRole("button", { name: "キャンセル" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test("対象切替と外クリックで閉じ、確定時だけ現在対象のAPIを呼ぶ", async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  global.fetch = fetchMock;
  const { onChanged } = setup();
  fireEvent.click(screen.getByRole("button", { name: "太郎さんを外す" }));
  fireEvent.click(screen.getByRole("button", { name: "次郎さんを外す" }));
  expect(screen.getByRole("dialog").textContent).toContain("次郎さん");
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "次郎さんを外す" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "外す" }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: "removeEntry", lineUserId: "user-1" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("フィルターで対象行が変わると確認を閉じる", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "太郎さんを外す" }));
  fireEvent.click(screen.getByRole("button", { name: "キャンセル待ち" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("対象ボタン右端に合わせ、画面下端では上に反転しスクロールにも追従する", () => {
  let bottom = 150;
  jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "dialog"
      ? { width: 320, height: 120 } as DOMRect
      : { top: bottom - 30, bottom, right: 500 } as DOMRect;
  });
  setup();
  fireEvent.click(screen.getByRole("button", { name: "太郎さんを外す" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.style.left).toBe("180px");
  expect(dialog.style.top).toBe("158px");
  bottom = window.innerHeight - 10;
  fireEvent.scroll(window);
  expect(dialog.style.top).toBe(`${bottom - 30 - 120 - 8}px`);
});

test("削除失敗で対象行が残る場合、処理終了後にフォーカスを戻す", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "failure" }) });
  setup();
  const trigger = screen.getByRole("button", { name: "太郎さんを外す" });
  fireEvent.click(trigger);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "外す" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});
