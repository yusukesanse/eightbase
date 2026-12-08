/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import SeasonDetailLayout from "@/app/admin/games/seasons/[seasonId]/layout";
import SeasonRankingPage from "@/app/admin/games/seasons/[seasonId]/ranking/page";

jest.mock("next/navigation", () => ({
  useParams: () => ({ seasonId: "s1" }),
  usePathname: () => "/admin/games/seasons/s1/ranking",
}));

type Row = { key: string; name: string; value: number | null; rank: number | null; points: number | null };
const row = (key: string, value: number | null, rank: number, points: number | null): Row => ({ key, name: `選手${key}`, value, rank, points });

const DETAIL: Record<string, { id: string | number; label: string; note?: string; rows: Row[] }[]> = {
  darts: [
    { id: "countUp", label: "カウントアップ", rows: [row("a", 400, 1, 8), row("b", null, 2, 0)] },
  ],
  billiards: [{ id: "m1", label: "第1試合", rows: [row("a", null, 1, 14), row("b", 3, 2, 3)] }],
  poker: [{ id: 1, label: "第1試合", note: "ディーラー: 選手a", rows: [row("a", 15000, 1, null), row("b", 5000, 2, null)] }],
};

let game: "darts" | "billiards" | "poker" | "mahjong";
let patchResponse: { ok: boolean; body: object };
const calls = (pattern: RegExp) => (fetch as jest.Mock).mock.calls.filter(([url]) => pattern.test(String(url)));
const patchBody = () => {
  const call = (fetch as jest.Mock).mock.calls.find(([, o]) => o?.method === "PATCH");
  return call ? JSON.parse(call[1].body) : null;
};

beforeEach(() => {
  game = "darts";
  patchResponse = { ok: true, body: { success: true, changed: true } };
  window.confirm = jest.fn(() => true);
  global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
    const u = String(url);
    const json = (body: object, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });
    if (u.includes("/scoreboard/seasons")) return json({ seasons: [{ seasonId: "s1", name: "冬", gameCategory: game, active: true }] });
    if (u.includes("/games/standings")) return json({ standings: [] });
    if (options?.method === "PATCH") return json(patchResponse.body, patchResponse.ok);
    if (u.includes("eventDate=")) {
      return json({ day: { eventDate: "2026-12-01", finishedAt: "x", records: DETAIL[game],
        totals: [{ lineUserId: "a", displayName: "選手a", totalScore: 21.5, dayRank: 1 }] } });
    }
    if (u.includes("/games/history")) return json({ days: [{ eventDate: "2026-12-01", participantCount: 4 }, { eventDate: "2026-11-17", participantCount: 3 }] });
    return json({});
  }) as jest.Mock;
});

describe("タブ名", () => {
  test.each(["darts", "billiards", "poker"] as const)("%s は「履歴」（URL は /ranking のまま）", async (g) => {
    game = g;
    render(<SeasonDetailLayout><div /></SeasonDetailLayout>);
    expect(await screen.findByRole("link", { name: "履歴" })).toHaveAttribute("href", "/admin/games/seasons/s1/ranking");
    expect(screen.queryByRole("link", { name: "ランキング" })).toBeNull();
  });

  test("麻雀は「ランキング」のまま", async () => {
    game = "mahjong";
    render(<SeasonDetailLayout><div /></SeasonDetailLayout>);
    await screen.findByText("冬");
    expect(screen.getByRole("link", { name: "ランキング" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "履歴" })).toBeNull();
  });
});

/** 日付を選んで、その日の最初の試合のカードを返す。 */
async function openDay() {
  render(<SeasonRankingPage />);
  fireEvent.click(await screen.findByRole("button", { name: /2026-12-01/ }));
  return (await screen.findByText(DETAIL[game as "darts"][0].label)).closest("section")!;
}

describe("履歴", () => {
  test("通算ランキングの下に、終了した開催日の一覧が出る", async () => {
    render(<SeasonRankingPage />);
    expect(await screen.findByRole("button", { name: /2026-12-01/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /2026-11-17/ })).toBeInTheDocument();
    expect(screen.getByText("ダーツ ランキング")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/admin/games/history?gameCategory=darts&seasonId=s1", expect.anything());
  });

  test("日付を選ぶと、その日の記録と人ごとの合計が出る", async () => {
    const card = await openDay();
    expect(fetch).toHaveBeenCalledWith("/api/admin/games/history?gameCategory=darts&seasonId=s1&eventDate=2026-12-01", expect.anything());
    expect(within(card).getByText("400")).toBeInTheDocument();
    expect(within(card).getByText("棄権")).toBeInTheDocument();
    expect(screen.getByText("21.5")).toBeInTheDocument();
  });

  test("ダーツ: 「直す」で値を入れて保存すると、変えた人の分だけ PATCH し、記録と通算を取り直す", async () => {
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "450" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchBody()).toEqual({
      gameCategory: "darts", seasonId: "s1", eventDate: "2026-12-01", edit: { kind: "countUp", values: { a: 450 } },
    }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("この日の全員の順位と通算ランキングが計算し直されます"));
    await waitFor(() => expect(calls(/eventDate=/)).toHaveLength(2));
    await waitFor(() => expect(calls(/games\/standings/)).toHaveLength(2));
  });

  test("ダーツ: 空欄は棄権（null）として送る", async () => {
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchBody()?.edit).toEqual({ kind: "countUp", values: { a: null } }));
  });

  test("確認で「キャンセル」を選んだら保存しない", async () => {
    (window.confirm as jest.Mock).mockReturnValue(false);
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "450" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    expect(window.confirm).toHaveBeenCalled();
    expect(patchBody()).toBeNull();
  });

  test("数字でない値は送らずに知らせる", async () => {
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "4x" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("整数");
    expect(patchBody()).toBeNull();
  });

  test("サーバーが拒否したら理由を出し、入力欄は開いたまま", async () => {
    patchResponse = { ok: false, body: { error: "値は0〜1,000,000の整数か、棄権で入力してください" } };
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "9999999" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("0〜1,000,000");
    expect(within(card).getByLabelText("選手aのスコア")).toBeInTheDocument();
  });

  // 日付を続けて押して応答が前後しても、最後に押した日の記録だけを出す（古い応答は捨てる）。
  test("先に押した日の応答が後から届いても捨てて、最後に押した日を出し、その日へ保存する", async () => {
    const inner = global.fetch as jest.Mock;
    const release: Record<string, () => void> = {};
    global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
      const eventDate = /eventDate=(.+)$/.exec(String(url))?.[1];
      if (options?.method || !eventDate) return inner(url, options);
      await new Promise<void>((resolve) => { release[eventDate] = resolve; });
      return { ok: true, status: 200, json: async () => ({ day: { eventDate, finishedAt: "x", records: DETAIL.darts, totals: [] } }) };
    }) as jest.Mock;
    render(<SeasonRankingPage />);
    fireEvent.click(await screen.findByRole("button", { name: /2026-12-01/ }));
    fireEvent.click(screen.getByRole("button", { name: /2026-11-17/ }));
    await waitFor(() => expect(Object.keys(release)).toHaveLength(2));

    release["2026-12-01"]();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("カウントアップ")).toBeNull();
    expect(screen.getByText("読み込み中…")).toBeInTheDocument();

    release["2026-11-17"]();
    const card = (await screen.findByText("カウントアップ")).closest("section")!;
    expect(screen.getByRole("heading", { name: "2026-11-17 の合計" })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "450" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchBody()?.eventDate).toBe("2026-11-17"));
  });

  test("一覧の読み込みに失敗したら、理由と「再読み込み」が出て、押すと取り直す", async () => {
    const inner = global.fetch as jest.Mock;
    let broken = true;
    global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
      if (broken && /games\/history\?[^&]+&seasonId=s1$/.test(String(url))) return { ok: false, status: 500, json: async () => ({ error: "取得に失敗しました" }) };
      return inner(url, options);
    }) as jest.Mock;
    render(<SeasonRankingPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("取得に失敗しました");
    expect(screen.queryByText("終了した開催日はまだありません")).toBeNull();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByRole("button", { name: /2026-12-01/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("その日の記録の読み込みに失敗したら、「読み込み中…」のままにせず、理由と「再読み込み」が出る", async () => {
    const inner = global.fetch as jest.Mock;
    let broken = true;
    global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
      if (broken && !options?.method && String(url).includes("eventDate=")) throw new Error("network");
      return inner(url, options);
    }) as jest.Mock;
    render(<SeasonRankingPage />);
    fireEvent.click(await screen.findByRole("button", { name: /2026-12-01/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("読み込めませんでした");
    expect(screen.queryByText("読み込み中…")).toBeNull();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByText("カウントアップ")).toBeInTheDocument();
  });

  test("保存後の取り直しだけ失敗したら、「保存はできました」と出し、古い記録は消す", async () => {
    const inner = global.fetch as jest.Mock;
    let saved = false;
    global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === "PATCH") saved = true;
      else if (saved && String(url).includes("eventDate=")) return { ok: false, status: 500, json: async () => ({ error: "取得に失敗しました" }) };
      return inner(url, options);
    }) as jest.Mock;
    const card = await openDay();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手aのスコア"), { target: { value: "450" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("保存はできました。表示の更新に失敗しました");
    expect(screen.queryByText("カウントアップ")).toBeNull();
    expect(screen.queryByText("21.5")).toBeNull();
    expect(screen.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();
  });

  test("ビリヤード: 勝者と敗者の玉数を直して送る", async () => {
    game = "billiards";
    const card = await openDay();
    expect(within(card).getByText("勝ち")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("勝者"), { target: { value: "b" } });
    fireEvent.change(within(card).getByLabelText("敗者の落とした玉数"), { target: { value: "5" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchBody()).toEqual({
      gameCategory: "billiards", seasonId: "s1", eventDate: "2026-12-01", edit: { matchId: "m1", winnerId: "b", loserBalls: 5 },
    }));
  });

  test("ポーカー: ディーラーが出て、チップを直して送る（空欄は送らない）", async () => {
    game = "poker";
    const card = await openDay();
    expect(within(card).getByText("ディーラー: 選手a")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "直す" }));
    fireEvent.change(within(card).getByLabelText("選手bのチップ"), { target: { value: "" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    expect(await within(card).findByRole("alert")).toBeInTheDocument();
    expect(patchBody()).toBeNull();
    fireEvent.change(within(card).getByLabelText("選手bのチップ"), { target: { value: "8000" } });
    fireEvent.click(within(card).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchBody()).toEqual({
      gameCategory: "poker", seasonId: "s1", eventDate: "2026-12-01", edit: { gameIndex: 1, values: { b: 8000 } },
    }));
  });
});
