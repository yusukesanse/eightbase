import { buildCsSchedule, CS_NEW_VIEW_GAMES, CS_PLAYFUL_GAMES } from "@/lib/csSchedule";
import { DARTS_CS_RULES, MAHJONG_CS_RULES } from "@/lib/gameCsRules";
import { ticketLabel } from "@/lib/mahjongCsBracket";
import { canvasToRounds } from "@/lib/mahjongCsCanvas";

// 利用者のCS画面に出す「試合の順番」と卓名の読み替え。順番は目安の表示だけで、申告できるかどうかには使わない。
const m = (matchId: string, label: string, pendingSeats: string[] = []) => ({ matchId, label, pendingSeats });
const semiFinal = [
  { type: "prelim", label: "準決勝", matches: [m("a", "準決勝A卓"), m("b", "準決勝B卓")] },
  { type: "final", label: "決勝", matches: [m("f", "決勝卓", ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位", "準決勝B卓 2位"])] },
];

test("新しい画面にする種目は1か所で決める（4種目とも。遊び心のある見た目も同じ）", () => {
  expect([...CS_NEW_VIEW_GAMES]).toEqual(["poker", "darts", "mahjong", "billiards"]);
  expect([...CS_PLAYFUL_GAMES]).toEqual([...CS_NEW_VIEW_GAMES]);
});

test("ビリヤード: 勝者と敗者で行き先が分かれる試合は、どちらの札かで分けて引ける。3位決定戦は名前のまま", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "準決勝", matches: [m("a", "準決勝A卓"), m("b", "準決勝B卓")] },
    { type: "third", label: "3位決定戦", matches: [m("t", "3位決定戦", ["準決勝A卓 敗者", "準決勝B卓 敗者"])] },
    { type: "final", label: "決勝", matches: [m("f", "決勝卓", ["準決勝A卓 勝者", "準決勝B卓 勝者"])] },
  ]);
  expect(s.items.map((i) => [i.title, i.final])).toEqual([["第1試合", false], ["第2試合", false], ["3位決定戦", false], ["決勝", true]]);
  // 絞らなければ行き先が2つあるので null（今までどおり）
  expect(s.destOf("a")).toBeNull();
  expect(s.destOf("a", "勝者")).toBe("決勝");
  expect(s.destOf("a", "敗者")).toBe("3位決定戦");
  // 3位決定戦・決勝に先は無い。3位決定戦の無い大会の敗者にも無い
  expect(s.destOf("t", "勝者")).toBeNull();
  expect(s.destOf("f", "勝者")).toBeNull();
  expect(buildCsSchedule(semiFinal).destOf("a", "敗者")).toBeNull();
  expect(s.seatText("準決勝B卓 敗者")).toBe("第2試合 敗者");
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

// 麻雀（実物の卓が A卓・B卓の2つ）: 卓名は読み替えず、「どの卓の何回目か」を付ける
const AB = MAHJONG_CS_RULES.physicalTables;
const mp = (matchId: string, label: string, place?: { table: "A" | "B"; turn: number } | null, pendingSeats: string[] = []) => ({ matchId, label, pendingSeats, place });

test("麻雀: 卓名は「第n試合」に読み替えない（決勝卓もそのまま）。place があればそれを使い、回の数（of）を段ごとに付ける", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "予選", matches: [mp("a1", "予選A卓1", { table: "A", turn: 1 }), mp("b1", "予選B卓1", { table: "B", turn: 1 }),
      mp("b2", "予選B卓2", { table: "B", turn: 2 }), mp("a2", "予選A卓2", { table: "A", turn: 2 })] },
    { type: "prelim", label: "準決勝", matches: [mp("sa", "準決勝A卓", { table: "A", turn: 1 }), mp("sb", "準決勝B卓", { table: "B", turn: 1 })] },
    { type: "final", label: "決勝", matches: [mp("f", "決勝卓", { table: "A", turn: 1 })] },
  ], AB);
  expect(s.items.map((i) => [i.title, i.place])).toEqual([
    ["予選A卓1", { table: "A", turn: 1, of: 2 }], ["予選B卓1", { table: "B", turn: 1, of: 2 }],
    ["予選B卓2", { table: "B", turn: 2, of: 2 }], ["予選A卓2", { table: "A", turn: 2, of: 2 }],
    ["準決勝A卓", { table: "A", turn: 1, of: 1 }], ["準決勝B卓", { table: "B", turn: 1, of: 1 }],
    ["決勝卓", { table: "A", turn: 1, of: 1 }],
  ]);
  expect(s.items.at(-1)!.final).toBe(true);
});

test("麻雀: place がどの卓にも無い大会（台の指定をやめたあとの確定）は、place を付けない。卓名はそのままで、卓名の順（データの並び順）に通し番号", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "予選", matches: [mp("a", "予選A卓", null), mp("b", "予選B卓"), mp("c", "予選C卓", null), mp("d", "予選D卓")] },
    { type: "final", label: "決勝", matches: [mp("f", "決勝卓")] },
  ], AB);
  expect(s.items.map((i) => [i.no, i.title, i.place, i.final])).toEqual([
    [1, "予選A卓", undefined, false], [2, "予選B卓", undefined, false], [3, "予選C卓", undefined, false], [4, "予選D卓", undefined, false], [5, "決勝卓", undefined, true],
  ]);
});

test("麻雀: place のある卓が1つでもある大会で、place の欠けた卓は今までどおり並び順で A1,B1,A2,B2 とみなす（目安）", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "準々決勝", matches: [mp("a", "準々決勝A卓", null), mp("b", "準々決勝B卓"), mp("c", "準々決勝C卓", null)] },
    { type: "final", label: "決勝", matches: [mp("f", "ファイナル", { table: "A", turn: 1 })] },
  ], AB);
  expect(s.items.map((i) => [i.title, i.place])).toEqual([
    ["準々決勝A卓", { table: "A", turn: 1, of: 2, guessed: true }], ["準々決勝B卓", { table: "B", turn: 1, of: 2, guessed: true }], ["準々決勝C卓", { table: "A", turn: 2, of: 2, guessed: true }],
    ["ファイナル", { table: "A", turn: 1, of: 1 }],
  ]);
});

test("麻雀: 空席の札は「予選A卓1の1位」と、どの卓の何位かが分かる形。行き先も卓名のまま", () => {
  const s = buildCsSchedule([
    { type: "prelim", label: "予選", matches: [mp("a1", "予選A卓1"), mp("b1", "予選B卓1")] },
    { type: "final", label: "決勝", matches: [mp("f", "決勝卓", null, ["予選A卓1 1位", "予選B卓1 1位"])] },
  ], AB);
  expect(s.seatText("予選A卓1 1位")).toBe("予選A卓1の1位");
  expect(s.seatText("消えた卓 2位")).toBe("消えた卓の2位");
  expect(s.seatText("？")).toBe("？");
  expect(s.destOf("a1")).toBe("決勝卓");
});

test("ダーツ・ポーカーの順番には place を付けない", () => {
  expect(buildCsSchedule(semiFinal).items.every((i) => i.place === undefined)).toBe(true);
});

// 管理画面の確定（canvasToRounds）が出す本物の卓名・札で確かめる
test("麻雀: 16人の本物の編成（予選4卓 → 準決勝2卓 → 決勝）は place が付かず、名前・札・行き先がすべて卓名のまま", () => {
  const t = (id: string, x: number, to: string | null) => ({ id, x, y: 0, advanceCount: 2, to, playerIds: to && id.startsWith("q") ? [1, 2, 3, 4].map((n) => `${id}-${n}`) : [] });
  const { rounds, errors } = canvasToRounds([t("q1", 0, "s1"), t("q2", 1, "s1"), t("q3", 2, "s2"), t("q4", 3, "s2"), t("s1", 0, "f"), t("s2", 1, "f"), t("f", 0, null)], MAHJONG_CS_RULES);
  expect(errors).toEqual([]);
  const s = buildCsSchedule(rounds.map((r) => ({ ...r, matches: r.matches.map((match) => ({ ...match,
    pendingSeats: (match.seats ?? []).flatMap((seat) => (seat?.kind === "ticket" ? [ticketLabel(rounds, seat.fromMatchId, seat.place)] : [])) })) })), AB);
  expect(s.items.map((i) => i.title)).toEqual(["予選A卓", "予選B卓", "予選C卓", "予選D卓", "準決勝A卓", "準決勝B卓", "決勝卓"]);
  expect(s.items.every((i) => i.place === undefined)).toBe(true);
  expect(["q1", "q2", "q3", "q4", "s1", "s2"].map((id) => s.destOf(id))).toEqual(["準決勝A卓", "準決勝A卓", "準決勝B卓", "準決勝B卓", "決勝卓", "決勝卓"]);
  expect(s.seatText(ticketLabel(rounds, "q3", 2))).toBe("予選C卓の2位");
});
