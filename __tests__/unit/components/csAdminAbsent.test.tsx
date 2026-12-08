/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import SeasonPokerCsPage from "@/app/admin/games/seasons/[seasonId]/poker-cs/page";
import SeasonBilliardsCsPage from "@/app/admin/games/seasons/[seasonId]/billiards-cs/page";
import SeasonMahjongCsPage from "@/app/admin/games/seasons/[seasonId]/mahjong-cs/page";
import type { MahjongCsEvent, MahjongCsMatchPlayer } from "@/types";

jest.mock("next/navigation", () => ({ useParams: () => ({ seasonId: "s1" }) }));

// 管理画面: 欠席の人に「誰が欠席にしたか」を出し、結果入力で人ごとに「欠席」を選んで欠席のまま確定できる。
const ev = (ids: string[], players: Partial<MahjongCsMatchPlayer>[] = [], status: "reporting" | "completed" = "reporting"): MahjongCsEvent => ({
  csEventId: "cs1", seasonId: "s1", name: "CS", eventDate: "2099-12-01", status: "running", capacity: 8,
  priorityUserIds: [], entries: [], entrants: ids.map((id, i) => ({ lineUserId: id, displayName: `選手${id}`, tier: "P1", rank: i + 1, seed: false })),
  rounds: [{ type: "final", label: "決勝", advanceCount: 1, matches: [{ matchId: "F", label: "決勝卓", status, advanceCount: 1,
    players: ids.map((id, i) => ({ lineUserId: id, displayName: `選手${id}`, points: null, rank: null, ...players[i] })),
    seats: ids.map((id) => ({ kind: "player" as const, lineUserId: id })) }] }],
  createdAt: "2099-11-01T00:00:00Z", updatedAt: "",
});
const mockList = (event: MahjongCsEvent) => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ events: [event], activeSeasonId: "s1", priorityPreviewCount: 8 }) })) as jest.Mock;
};
const fixBody = () => JSON.parse((fetch as jest.Mock).mock.calls.find(([url]) => String(url).endsWith("/fix"))![1].body);
const dialog = () => screen.getByRole("heading", { name: /決勝卓 の結果/ }).parentElement as HTMLElement;

test("欠席の人には、誰が欠席にしたか（同卓の人の名前・前の卓から・管理者）を出す", async () => {
  mockList(ev(["a", "b", "c", "d"], [{ points: 10, rank: 1 }, { rank: 2, absent: true, absentBy: "a" },
    { rank: 3, absent: true, absentBy: "carried" }, { rank: 4, absent: true, absentBy: "admin" }], "completed"));
  render(<SeasonPokerCsPage />);
  expect(await screen.findByText(/欠席（選手aが指定）/)).toBeInTheDocument();
  expect(screen.getByText(/欠席（前の卓から持ち越し）/)).toBeInTheDocument();
  expect(screen.getByText(/欠席（管理者が指定）/)).toBeInTheDocument();
});

test("ポーカー: 結果入力で「欠席」にした人は値を入れずに確定でき、absentUserIds で送る。すでに欠席の人は最初からチェックが入る", async () => {
  mockList(ev(["a", "b", "c"], [{ points: 30 }, {}, { absent: true, absentBy: "a" }]));
  render(<SeasonPokerCsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "結果入力" }));
  expect(within(dialog()).getByRole("checkbox", { name: "選手cを欠席にする" })).toBeChecked();
  expect(within(dialog()).getByRole("checkbox", { name: "選手bを欠席にする" })).not.toBeChecked();
  expect(within(dialog()).getByLabelText("選手cのチップ")).toBeDisabled();
  fireEvent.change(within(dialog()).getByLabelText("選手bのチップ"), { target: { value: "20" } });
  fireEvent.click(within(dialog()).getByRole("button", { name: "確定" }));
  await waitFor(() => expect(fixBody()).toEqual({ action: "editMatch", matchId: "F",
    results: [{ lineUserId: "a", points: 30 }, { lineUserId: "b", points: 20 }], absentUserIds: ["c"] }));
});

test("ポーカー: 欠席のチェックを外して値を入れると、欠席を付けずに送る（管理者が結果を入れたら欠席は外れる）", async () => {
  mockList(ev(["a", "b", "c"], [{ points: 30 }, { points: 20 }, { absent: true, absentBy: "a" }]));
  render(<SeasonPokerCsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "結果入力" }));
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "選手cを欠席にする" }));
  fireEvent.change(within(dialog()).getByLabelText("選手cのチップ"), { target: { value: "10" } });
  fireEvent.click(within(dialog()).getByRole("button", { name: "確定" }));
  await waitFor(() => expect(fixBody()).toEqual({ action: "editMatch", matchId: "F",
    results: [{ lineUserId: "a", points: 30 }, { lineUserId: "b", points: 20 }, { lineUserId: "c", points: 10 }] }));
});

test("麻雀: 欠席の人がいれば合計10万点を求めず、出席者の点数と順位だけ送る", async () => {
  mockList(ev(["a", "b", "c", "d"]));
  render(<SeasonMahjongCsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "結果入力" }));
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "選手dを欠席にする" }));
  const points = within(dialog()).getAllByPlaceholderText("点数");
  const ranks = within(dialog()).getAllByRole("combobox");
  for (const [i, v] of [50000, 30000, 12000].entries()) {
    fireEvent.change(points[i], { target: { value: String(v) } });
    fireEvent.change(ranks[i], { target: { value: String(i + 1) } });
  }
  fireEvent.click(within(dialog()).getByRole("button", { name: "確定" }));
  await waitFor(() => expect(fixBody()).toEqual({ action: "editMatch", matchId: "F", absentUserIds: ["d"],
    results: [{ lineUserId: "a", points: 50000, rank: 1 }, { lineUserId: "b", points: 30000, rank: 2 }, { lineUserId: "c", points: 12000, rank: 3 }] }));
});

test("ビリヤード: 片方を欠席にすると勝者を選ばずに確定でき、欠席の人は勝者に選べない", async () => {
  mockList(ev(["a", "b"]));
  render(<SeasonBilliardsCsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "結果入力" }));
  const save = within(dialog()).getByRole("button", { name: "確定" });
  expect(save).toBeDisabled();
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "選手aを欠席にする" }));
  expect(within(dialog()).getByRole("radio", { name: "選手a の勝ち" })).toBeDisabled();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(fixBody()).toEqual({ action: "editMatch", matchId: "F", absentUserIds: ["a"] }));
});

test("「来ていた」申請が出ている卓には、誰が申請中かを出す", async () => {
  const event = ev(["a", "b", "c"], [{ points: 30, rank: 1 }, { points: 20, rank: 2 }, { rank: 3, absent: true, absentBy: "a" }], "completed");
  event.rounds[0].matches[0].redoRequest = { lineUserId: "c", points: 99, requestedAt: "2099-12-01T03:00:00.000Z" };
  mockList(event);
  render(<SeasonPokerCsPage />);
  expect(await screen.findByText("欠席の申請中（選手c）")).toBeInTheDocument();
});
