/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from "@testing-library/react";
import CsBracketBuilder from "@/components/admin/mahjongCs/CsBracketBuilder";
import type { MahjongCsEvent } from "@/types";

// 「卓を追加」→「未配置の人を空席に入れる」: 決勝用に空けておきたい最後の卓にまで人が入らないこと
const event: MahjongCsEvent = {
  csEventId: "cs", seasonId: "season", name: "CS", eventDate: "2026-10-10", status: "closed",
  entrants: Array.from({ length: 16 }, (_, i) => ({ lineUserId: `p${i}`, displayName: `参加者${i + 1}`, tier: "M3", rank: i + 1, seed: false })),
  rounds: [], createdAt: "", updatedAt: "",
};
beforeEach(() => {
  let n = 0;
  Object.defineProperty(global.crypto, "randomUUID", { configurable: true, value: () => `table${n++}-0000` });
});
afterEach(() => jest.restoreAllMocks());

test("卓を5つ追加して16人を入れると、追加した順に4卓が埋まり、最後の卓は空のまま残る", () => {
  render(<CsBracketBuilder event={event} onChanged={jest.fn()} onError={jest.fn()} />);
  for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole("button", { name: "卓を追加" }));
  fireEvent.click(screen.getByRole("button", { name: "未配置の人を空席に入れる" }));
  const names = (i: number) => within(document.querySelector(`[data-table="t_table${i}-0"]`) as HTMLElement).queryAllByText(/^参加者\d+$/).length;
  expect([0, 1, 2, 3, 4].map(names)).toEqual([4, 4, 4, 4, 0]);
});

test("ボタンのそばに、矢印が入る卓には入らないことの案内が出る", () => {
  render(<CsBracketBuilder event={event} onChanged={jest.fn()} onError={jest.fn()} />);
  expect(screen.getByText("先に矢印を引いておくと、矢印が入る卓（決勝など）には入れません")).toBeTruthy();
});
