import { buildCsSchedule, CS_NEW_VIEW_GAMES } from "@/lib/csSchedule";
import { DARTS_CS_RULES } from "@/lib/gameCsRules";
import { ticketLabel } from "@/lib/mahjongCsBracket";
import { canvasToRounds } from "@/lib/mahjongCsCanvas";

// 利用者のCS画面に出す「試合の順番」と卓名の読み替え。順番は目安の表示だけで、申告できるかどうかには使わない。
const m = (matchId: string, label: string, pendingSeats: string[] = []) => ({ matchId, label, pendingSeats });
const semiFinal = [
  { type: "prelim", label: "準決勝", matches: [m("a", "準決勝A卓"), m("b", "準決勝B卓")] },
  { type: "final", label: "決勝", matches: [m("f", "決勝卓", ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位", "準決勝B卓 2位"])] },
];

test("新しい画面にする種目は1か所で決める（いまはポーカーとダーツ）", () => {
  expect([...CS_NEW_VIEW_GAMES]).toEqual(["poker", "darts"]);
});

test("全ラウンドの卓を順に通し番号にし、自動の卓名は「第n試合」に読み替える。決勝は「決勝」", () => {
  const s = buildCsSchedule(semiFinal);
  expect(s.items.map((i) => [i.matchId, i.no, i.title, i.final])).toEqual([
    ["a", 1, "第1試合", false], ["b", 2, "第2試合", false], ["f", 3, "決勝", true],
  ]);
  expect(s.byId.get("b")?.title).toBe("第2試合");
});

test("1卓だけの段の自動名（段名＋卓）も読み替える。卓が27以上の英字2文字も自動名", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "予選1回戦", matches: [m("x", "予選1回戦AA卓")] },
    { type: "prelim", label: "準決勝", matches: [m("y", "準決勝卓")] },
    { type: "final", label: "決勝", matches: [m("f", "決勝卓")] },
  ]);
  expect(s.items.map((i) => i.title)).toEqual(["第1試合", "第2試合", "決勝"]);
});

test("管理者が付けた卓名はそのまま出す（番号は数える）。決勝に付けた名前もそのまま", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "準決勝", matches: [m("a", "ひまわり卓"), m("b", "準決勝B卓")] },
    { type: "final", label: "決勝", matches: [m("f", "ファイナルテーブル")] },
  ]);
  expect(s.items.map((i) => [i.no, i.title, i.auto])).toEqual([[1, "ひまわり卓", false], [2, "第2試合", true], [3, "ファイナルテーブル", false]]);
  // ほかの段の名前を付けた卓は自動名ではない
  expect(buildCsSchedule([{ type: "prelim", label: "準決勝", matches: [m("a", "予選A卓")] }]).items[0].title).toBe("予選A卓");
});

test("席の札は同じ読み替えで出す。引き当てられない札は元の文字のまま", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "準々決勝", matches: [m("a", "準々決勝A卓"), m("b", "準々決勝B卓"), m("c", "ひまわり卓")] },
    { type: "final", label: "決勝", matches: [m("f", "決勝卓")] },
  ]);
  expect(s.seatText("準々決勝B卓 1位")).toBe("第2試合 1位");
  expect(s.seatText("ひまわり卓 2位")).toBe("ひまわり卓 2位");
  expect(s.seatText("消えた卓 1位")).toBe("消えた卓 1位");
  expect(s.seatText("？")).toBe("？");
});

test("行き先は、後ろの卓の空席の札から引く。1つに決まるときだけ返す", () => {
  const s = buildCsSchedule(semiFinal);
  expect(s.destOf("a")).toBe("決勝");
  // 1位と2位で行き先が分かれる・札がもう埋まっている卓は null（画面は段の名前で出す）
  const split = buildCsSchedule([
    { type: "prelim", label: "準々決勝", matches: [m("a", "準々決勝A卓"), m("b", "準々決勝B卓")] },
    { type: "prelim", label: "準決勝", matches: [m("c", "準決勝A卓", ["準々決勝A卓 1位", "準々決勝B卓 1位"]), m("d", "準決勝B卓", ["準々決勝A卓 2位"])] },
    { type: "final", label: "決勝", matches: [m("f", "決勝卓")] },
  ]);
  expect(split.destOf("a")).toBeNull();
  expect(split.destOf("b")).toBe("第3試合");
  expect(split.destOf("c")).toBeNull();
  expect(split.destOf("f")).toBeNull();
});

// 手で書いた卓名ではなく、管理画面の確定（canvasToRounds）と公開データの札（ticketLabel）が出す本物の形で確かめる
test("ダーツ: 本物の編成（2人・3人・4人の準々決勝 → シード入りの準決勝 → 決勝）でも、名前・札・行き先がすべて「第n試合」に読み替わる", () => {
  const t = (id: string, x: number, playerIds: string[], to: string | null, advanceCount = 2) => ({ id, x, y: 0, advanceCount, to, playerIds });
  const { rounds, errors } = canvasToRounds([
    t("q1", 0, ["a", "b", "c"], "s1"), t("q2", 1, ["d", "e"], "s1", 1), t("q3", 2, ["f", "g", "h", "i"], "s2"), t("q4", 3, ["j", "k"], "s2", 1),
    t("s1", 0, ["seed"], "f"), t("s2", 1, [], "f"), t("f", 0, [], null, 3),
  ], DARTS_CS_RULES);
  expect(errors).toEqual([]);
  const s = buildCsSchedule(rounds.map((r) => ({ ...r, matches: r.matches.map((match) => ({ ...match,
    pendingSeats: (match.seats ?? []).flatMap((seat) => (seat?.kind === "ticket" ? [ticketLabel(rounds, seat.fromMatchId, seat.place)] : [])) })) })));
  expect(s.items.map((i) => i.title)).toEqual(["第1試合", "第2試合", "第3試合", "第4試合", "第5試合", "第6試合", "決勝"]);
  expect(s.items.every((i) => i.auto)).toBe(true);
  expect(["q1", "q2", "q3", "q4", "s1", "s2"].map((id) => s.destOf(id))).toEqual(["第5試合", "第5試合", "第6試合", "第6試合", "決勝", "決勝"]);
  const seats = rounds.flatMap((r) => r.matches).flatMap((match) => (match.seats ?? []).flatMap((seat) => (seat?.kind === "ticket" ? [s.seatText(ticketLabel(rounds, seat.fromMatchId, seat.place))] : [])));
  expect(seats).toEqual(["第1試合 1位", "第1試合 2位", "第2試合 1位", "第3試合 1位", "第3試合 2位", "第4試合 1位", "第5試合 1位", "第5試合 2位", "第6試合 1位", "第6試合 2位"]);
});
