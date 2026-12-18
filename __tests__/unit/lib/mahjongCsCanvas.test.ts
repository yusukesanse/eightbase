import {
  renameTable, classifyWheel, keepEntrants, incomingCount, openSeats, canvasToRounds, tableLabels, unplacedIds, initialCanvasDraft,
  addTable, removeTable, moveTable, connect, disconnect, setTableAdvance,
  placePlayer, removePlayer, toggleSeed, setTierSeeds, fillEmptySeats, setTablePlace, tablePlaces,
  type CanvasDraft,
} from "@/lib/mahjongCsCanvas";
import { buildRunningRounds, ticketLabel, validateBracket } from "@/lib/mahjongCsBracket";
import { BILLIARDS_CS_RULES, DARTS_CS_RULES, POKER_CS_RULES } from "@/lib/gameCsRules";
import type { MahjongCsCanvasTable, MahjongCsEntrant, MahjongCsRound } from "@/types";

const table = (id: string, to: string | null = null, extra: Partial<MahjongCsCanvasTable> = {}): MahjongCsCanvasTable =>
  ({ id, to, x: 0, y: 0, advanceCount: 1, playerIds: [], ...extra });
const draft = (...tables: MahjongCsCanvasTable[]): CanvasDraft => ({ seedUserIds: [], tables });
const ticket = (fromMatchId: string, place: number) => ({ kind: "ticket", fromMatchId, place });

describe("canvasToRounds", () => {
  it.each([1e9, Infinity, NaN, 0, 4, 1.5])("勝ち抜け人数 %s は即座に範囲エラーを返し札を作らない", (advanceCount) => {
    const source = table("a", "f", { advanceCount });
    // 同期ループはJestのタイムアウトで止まらないため、読み取り回数でも制限する。
    let reads = 0;
    Object.defineProperty(source, "advanceCount", { get: () => {
      if (++reads > 100) throw new Error("勝ち抜け人数の巨大ループ");
      return advanceCount;
    } });
    const out = canvasToRounds([source, table("f")]);
    expect(out.errors).toEqual(["準決勝卓: 勝ち抜け人数は1〜3名にしてください"]);
    expect(out.rounds[1].matches[0].seats).toEqual([null, null, null, null]);
  });
  it("卓0件", () => {
    expect(canvasToRounds([])).toEqual({ rounds: [], errors: ["卓がありません"] });
  });
  it.each([
    [[table("a"), table("b")], "決勝（矢印が出ていない卓）は1つにしてください（今 2 卓）"],
    [[table("a", "b"), table("b", "a"), table("f")], "矢印が輪になっています"],
    [[table("a", "missing"), table("f")], "卓(a): 矢印の先の卓がありません"],
    [[table("a", "a"), table("f")], "卓(a): 矢印の先の卓がありません"],
  ])("グラフ不正ならラウンドを返さない: %j", (tables, error) => {
    const out = canvasToRounds(tables);
    expect(out.rounds).toEqual([]);
    expect(out.errors).toContain(error);
  });
  it("席超過でも計算したラウンドを返す", () => {
    const out = canvasToRounds([table("a", "f", { advanceCount: 2 }), table("b", "f", { advanceCount: 2 }), table("f", null, { playerIds: ["seed"] })]);
    expect(out.errors).toEqual(["決勝卓: 席が足りません（5名入ります）"]);
    expect(out.rounds[1].matches[0].seats).toHaveLength(5);
  });
  it.each([0, 4, 1.5])("勝ち抜け人数 %s は卓名付きで検証する", (advanceCount) => {
    const out = canvasToRounds([table("f", null, { advanceCount })]);
    expect(out.errors).toEqual(["決勝卓: 勝ち抜け人数は1〜3名にしてください"]);
    expect(out.rounds).toHaveLength(1);
  });
  it("12卓→3卓→決勝を深さ・左右順で編成する", () => {
    const tables = [table("f", null, { advanceCount: 3, playerIds: ["seed"] }),
      ...Array.from({ length: 3 }, (_, i) => table(`s${i}`, "f", { x: i })),
      ...Array.from({ length: 12 }, (_, i) => table(`p${i}`, `s${Math.floor(i / 4)}`, { x: i, playerIds: Array.from({ length: 4 }, (_, j) => `u${i}-${j}`) }))].reverse();
    const before = JSON.stringify(tables);
    const out = canvasToRounds(tables);
    expect(out.errors).toEqual([]);
    expect(out.rounds.map((r) => r.label)).toEqual(["予選", "準決勝", "決勝"]);
    expect(out.rounds[0].matches.map((m) => m.label)).toEqual(Array.from({ length: 12 }, (_, i) => `予選${"AB"[i % 2]}卓${Math.floor(i / 2) + 1}`));
    expect(out.rounds[1].matches[0].seats).toEqual([0, 1, 2, 3].map((i) => ticket(`p${i}`, 1)));
    expect(validateBracket(out.rounds, tables.flatMap((t) => t.playerIds))).toEqual([]);
    expect(JSON.stringify(tables)).toBe(before);
  });
  it.each([3, 4])("最大depth %s の予選名", (depth) => {
    const out = canvasToRounds(Array.from({ length: depth + 1 }, (_, i) => table(`${i}`, i === 0 ? null : `${i - 1}`)));
    expect(out.rounds.map((r) => r.label)).toEqual(depth === 3
      ? ["予選", "準々決勝", "準決勝", "決勝"]
      : ["予選1回戦", "予選2回戦", "準々決勝", "準決勝", "決勝"]);
    expect(out.rounds.map((r) => r.type)).toEqual([...Array(depth).fill("prelim"), "final"]);
  });
  it("同じxはid順で、Zの次はAA卓", () => {
    const tables = [table("f"), ...Array.from({ length: 27 }, (_, i) => table(`p${String(i).padStart(2, "0")}`, "f")).reverse()];
    // 左右順の文字（A…Z, AA）は実物の卓を持たない種目の命名。麻雀は A卓・B卓と回数になる
    const out = canvasToRounds(tables, DARTS_CS_RULES);
    expect(out.rounds[0].matches[26]).toMatchObject({ matchId: "p26", label: "準決勝AA卓" });
    expect(out.rounds[1].matches[0].seats![0]).toEqual(ticket("p00", 1));
    const mahjong = canvasToRounds(tables);
    expect(mahjong.rounds[0].matches[26]).toMatchObject({ matchId: "p26", label: "準決勝A卓14", place: { table: "A", turn: 14 } });
    expect(mahjong.rounds[1].matches[0].seats![0]).toEqual(ticket("p00", 1));
  });
  it("シード直置きは札の後に入り、足りない席はnull", () => {
    const tables = [table("a", "f", { advanceCount: 2, playerIds: ["a", "b", "c", "d"] }), table("f", null, { advanceCount: 3, playerIds: ["s1", "s2"] })];
    const out = canvasToRounds(tables);
    expect(out.errors).toEqual([]);
    expect(out.rounds[1].matches[0]).toEqual({ matchId: "f", label: "決勝卓", players: [], status: "reporting", advanceCount: 3,
      place: { table: "A", turn: 1 },
      seats: [ticket("a", 1), ticket("a", 2), { kind: "player", lineUserId: "s1" }, { kind: "player", lineUserId: "s2" }] });
    expect(validateBracket(out.rounds, ["a", "b", "c", "d", "s1", "s2"])).toEqual([]);
    expect(canvasToRounds([table("f")]).rounds[0].matches[0].seats).toEqual([null, null, null, null]);
  });
});

describe("キャンバス編集", () => {
  it.each([0, -1, 4, 1.5, 1e9, Infinity, NaN])("不正な勝ち抜け人数 %s は流入人数に数えない", (advanceCount) => {
    const tables = [table("a", "f", { advanceCount }), table("b", "f", { advanceCount: 3 }), table("f")];
    expect(incomingCount(tables, "f")).toBe(3);
    expect(openSeats(tables, "f")).toBe(1);
  });
  it("入ってくる人数と空席は負数も返す", () => {
    const tables = [table("a", "f", { advanceCount: 3 }), table("b", "f", { advanceCount: 2 }), table("f", null, { playerIds: ["u"] })];
    expect(incomingCount(tables, "f")).toBe(5);
    expect(openSeats(tables, "f")).toBe(-2);
  });
  it("初期値と未配置を取得し、返した配列は入力と共有しない", () => {
    expect(initialCanvasDraft({})).toEqual(draft());
    expect(initialCanvasDraft({ bracket: { seedUserIds: ["s"], rounds: [] } })).toEqual({ seedUserIds: ["s"], tables: [] });
    const d = { seedUserIds: ["s"], tables: [table("a", null, { playerIds: ["u"] })] };
    const out = initialCanvasDraft({ bracket: { ...d, rounds: [], canvas: { tables: d.tables } } });
    out.tables[0].playerIds.push("x");
    out.seedUserIds.push("x");
    expect(d.seedUserIds).toEqual(["s"]);
    expect(d.tables[0].playerIds).toEqual(["u"]);
    expect(unplacedIds(d, ["u", "s", "v"])).toEqual(["s", "v"]);
  });
  it("追加・移動・削除・切断と通過人数の変更", () => {
    const d = draft(table("a", "b"), table("b"));
    expect(addTable(d, "c", 10, 20, 2).tables[2]).toEqual(table("c", null, { x: 10, y: 20, advanceCount: 2 }));
    expect(addTable(d, "a", 10, 20, 2)).toEqual(d);
    expect(moveTable(d, "a", 10, 20).tables[0]).toMatchObject({ x: 10, y: 20 });
    expect(removeTable(d, "b").tables).toEqual([table("a")]);
    expect(disconnect(d, "a").tables[0].to).toBeNull();
    expect(setTableAdvance(d, "a", 3).tables[0].advanceCount).toBe(3);
    for (const n of [0, 4, 1.5]) expect(setTableAdvance(d, "a", n)).toEqual(d);
  });
  it("接続は置き換え、自己・存在しないid・輪は拒否し、席超過は許す", () => {
    const d = draft(table("a", "b"), table("b", "c"), table("c"));
    expect(connect(d, "a", "c").tables[0].to).toBe("c");
    for (const [from, to] of [["a", "a"], ["a", "x"], ["x", "a"], ["c", "a"]]) expect(connect(d, from, to)).toEqual(d);
    const full = draft(table("a"), table("b", null, { playerIds: ["1", "2", "3", "4"] }));
    expect(connect(full, "a", "b").tables[0].to).toBe("b");
  });
  it("人を他卓から末尾へ移動し満席・不存在は拒否する", () => {
    const d = draft(table("a", null, { playerIds: ["u"] }), table("b", null, { playerIds: ["v"] }));
    expect(placePlayer(d, "u", "b").tables.map((t) => t.playerIds)).toEqual([[], ["v", "u"]]);
    expect(placePlayer(d, "u", "missing")).toEqual(d);
    const full = draft(table("a", "b", { advanceCount: 3, playerIds: ["u"] }), table("b", null, { playerIds: ["v"] }));
    expect(placePlayer(full, "u", "b")).toEqual(full);
    expect(removePlayer(d, "u").tables[0].playerIds).toEqual([]);
  });
  it("シードの切替とリーグ別一括設定", () => {
    const d = { seedUserIds: ["other", "a"], tables: [] };
    const entrants: MahjongCsEntrant[] = ["a", "b", "c"].map((id, i) => ({ lineUserId: id, displayName: id, rank: i, seed: false, tier: i === 2 ? "M2" : "M1" }));
    expect(toggleSeed(d, "a").seedUserIds).toEqual(["other"]);
    expect(toggleSeed(d, "b").seedUserIds).toEqual(["other", "a", "b"]);
    expect(setTierSeeds(d, entrants, "M1", true).seedUserIds).toEqual(["other", "a", "b"]);
    expect(setTierSeeds(d, entrants, "M1", false).seedUserIds).toEqual(["other"]);
    expect(setTierSeeds(d, entrants, "M2", true).seedUserIds).toEqual(["other", "a", "c"]);
  });
  it("未配置の非シードだけを流入のない卓のy降順・x昇順へ入れる", () => {
    const d = { seedUserIds: ["seed"], tables: [table("top", "f", { y: 0 }), table("right", "f", { y: 10, x: 20 }), table("left", "f", { y: 10, x: 0, playerIds: ["placed"] }), table("f")] };
    const ids = ["seed", "placed", ...Array.from({ length: 12 }, (_, i) => `${i}`)];
    const out = fillEmptySeats(d, ids);
    expect(out.tables.map((t) => t.playerIds)).toEqual([["7", "8", "9", "10"], ["3", "4", "5", "6"], ["placed", "0", "1", "2"], []]);
    expect(unplacedIds(out, ids)).toEqual(["seed", "11"]);
  });
  it("編集関数はすべて入力を変更せず独立したコピーを返す", () => {
    const d = { seedUserIds: ["s"], tables: [table("a", "b", { playerIds: ["u"] }), table("b")] };
    const before = JSON.stringify(d);
    const outputs = [addTable(d, "c", 1, 2, 1), addTable(d, "a", 1, 2, 1), removeTable(d, "b"), moveTable(d, "a", 1, 2), connect(d, "a", "b"), connect(d, "b", "a"), disconnect(d, "a"), setTableAdvance(d, "a", 2), setTableAdvance(d, "a", 0), placePlayer(d, "u", "b"), removePlayer(d, "u"), toggleSeed(d, "s"), setTierSeeds(d, [], "M1", true), fillEmptySeats(d, ["u", "v"])];
    for (const out of outputs) {
      out.seedUserIds.push("changed");
      out.tables[0].playerIds.push("changed");
    }
    expect(JSON.stringify(d)).toBe(before);
  });
});


describe("tableLabels", () => {
  it("uses match labels whenever rounds exist, including seat errors", () => {
    const tables = [table("a", "f", { advanceCount: 3 }), table("f", null, { playerIds: ["1", "2"] })];
    expect([...tableLabels(tables)]).toEqual([["a", "準決勝卓"], ["f", "決勝卓"]]);
    expect(tableLabels([]).size).toBe(0);
  });
  it("labels a second unconnected table distinctly", () => {
    const next = addTable(draft(table("a")), "b", 24, 24, 1);
    expect([...tableLabels(next.tables)]).toEqual([["a", "卓A"], ["b", "卓B"]]);
  });
  it("fallback uses x then id order without mutation and continues after Z", () => {
    const tables = Array.from({ length: 28 }, (_, i) => table(`t${String(i).padStart(2, "0")}`, null, { x: i === 27 ? -1 : 0 })).reverse();
    const before = JSON.stringify(tables);
    const labels = tableLabels(tables);
    expect(labels.get("t27")).toBe("卓A");
    expect(labels.get("t00")).toBe("卓B");
    expect(labels.get("t26")).toBe("卓AB");
    expect(new Set(labels.values()).size).toBe(28);
    expect(JSON.stringify(tables)).toBe(before);
  });
});


test("keepEntrants removes withdrawn players from every table and seeds without changing layout or input", () => {
  const d = { seedUserIds: ["gone", "s"], tables: [
    table("a", "b", { x: 123, playerIds: ["gone", "u"] }),
    table("b", null, { playerIds: ["s", "other-gone"] }),
  ] };
  const before = JSON.stringify(d);
  expect(keepEntrants(d, ["s", "u"])).toEqual({ seedUserIds: ["s"], tables: [
    table("a", "b", { x: 123, playerIds: ["u"] }), table("b", null, { playerIds: ["s"] }),
  ] });
  expect(keepEntrants(d, []).tables.map(t => t.playerIds)).toEqual([[], []]);
  expect(JSON.stringify(d)).toBe(before);
});


describe("卓名", () => {
  const named = () => draft({ ...table("a", "f"), name: "東風卓" }, table("f"));
  it("名前をtrimし、空なら削除し、長すぎる名前を拒否して入力を変更しない", () => {
    const d = named();
    const before = JSON.stringify(d);
    expect(renameTable(d, "a", "  新しい卓  ").tables[0]).toHaveProperty("name", "新しい卓");
    expect(renameTable(d, "a", "あ".repeat(20)).tables[0]).toHaveProperty("name", "あ".repeat(20));
    expect(renameTable(d, "a", "  ").tables[0]).not.toHaveProperty("name");
    expect(renameTable(d, "a", "あ".repeat(21))).toEqual(d);
    expect(renameTable(d, "missing", "新卓")).toEqual(d);
    expect(JSON.stringify(d)).toBe(before);
  });
  it("卓と札にカスタム名を表示し、ラウンド名は自動のまま", () => {
    const { rounds, errors } = canvasToRounds(named().tables);
    expect(errors).toEqual([]);
    expect(rounds[0].label).toBe("準決勝");
    expect(rounds[0].matches[0].label).toBe("東風卓");
    expect(ticketLabel(rounds, "a", 1)).toBe("東風卓 1位");
    expect(tableLabels(named().tables).get("a")).toBe("東風卓");
  });
  it.each(["東風卓", "決勝卓"])("自動名も含め重複名 %s を検出してroundsも返す", label => {
    const tables = [{ ...table("a", "f"), name: label },
      { ...table("f"), ...(label === "東風卓" ? { name: label } : {}) }];
    const out = canvasToRounds(tables);
    expect(out.errors).toEqual([`「${label}」という卓名が重複しています`]);
    expect(out.rounds).toHaveLength(2);
  });
  it("グラフ不正時も名前を優先する", () => {
    expect(tableLabels([{ ...table("a"), name: "東風卓" }, table("b")]).get("a")).toBe("東風卓");
  });
  it("初期化と参加者整理で名前を保持する", () => {
    const d = named();
    expect(initialCanvasDraft({ bracket: { seedUserIds: [], rounds: [], canvas: { tables: d.tables } } })).toEqual(d);
    expect(keepEntrants(d, [])).toEqual(d);
  });
});

describe("classifyWheel", () => {
  it.each([
    [{ ctrlKey: true, deltaY: -10 }, "zoom-pinch"],
    [{ metaKey: true, deltaY: 100, deltaMode: 1 }, "zoom-wheel"],
    [{ deltaY: 2.5 }, "pan"], [{ deltaY: 10 }, "pan"],
    [{ deltaX: 1, deltaY: 100 }, "pan"], [{ deltaY: 100.5 }, "pan"],
    [{ deltaY: 100 }, "zoom-wheel"], [{ deltaY: -50 }, "zoom-wheel"],
    [{ deltaY: 1, deltaMode: 1 }, "zoom-wheel"], [{ deltaMode: 2 }, "zoom-wheel"],
  ])("%j → %s", (event, expected) => {
    expect(classifyWheel({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...event })).toBe(expected);
  });
});


test.each([
  { ctrlKey: true, deltaY: 100, deltaMode: 0 },
  { metaKey: true, deltaY: -100, deltaMode: 0 },
  { ctrlKey: true, deltaY: 1, deltaMode: 1 },
  { metaKey: true, deltaY: 1, deltaMode: 2 },
])("修飾キー付きマウスホイールはzoom-wheel: %o", event => {
  expect(classifyWheel({ deltaX: 0, ctrlKey: false, metaKey: false, ...event })).toBe("zoom-wheel");
});

describe("A卓・B卓と何回目か（麻雀）", () => {
  // 4卓 → 2卓 → 1卓。x の順に p0..p3 / s0,s1
  const bracket = (extra: Record<string, Partial<MahjongCsCanvasTable>> = {}) => [
    table("f", null, extra.f),
    ...[0, 1].map((i) => table(`s${i}`, "f", { x: i, ...extra[`s${i}`] })),
    ...[0, 1, 2, 3].map((i) => table(`p${i}`, `s${Math.floor(i / 2)}`, { x: i, ...extra[`p${i}`] })),
  ];
  const places = (rounds: MahjongCsRound[]) => rounds.map((r) => r.matches.map((m) => `${m.place?.table}${m.place?.turn}`));
  const names = (rounds: MahjongCsRound[]) => rounds.map((r) => r.matches.map((m) => m.label));

  it("4卓→2卓→1卓: 左から A1,B1,A2,B2 / A1,B1 / A1。最初の段は「予選」", () => {
    const out = canvasToRounds(bracket());
    expect(out.errors).toEqual([]);
    expect(out.rounds.map((r) => r.label)).toEqual(["予選", "準決勝", "決勝"]);
    expect(places(out.rounds)).toEqual([["A1", "B1", "A2", "B2"], ["A1", "B1"], ["A1"]]);
    expect(names(out.rounds)).toEqual([["予選A卓1", "予選B卓1", "予選A卓2", "予選B卓2"], ["準決勝A卓", "準決勝B卓"], ["決勝卓"]]);
    expect(out.rounds[1].matches[0].seats).toEqual([ticket("p0", 1), ticket("p1", 1), null, null]);
  });
  it("3卓（端数）は A1,B1,A2", () => {
    const out = canvasToRounds([table("f"), ...[0, 1, 2].map((i) => table(`p${i}`, "f", { x: i }))]);
    expect(places(out.rounds)[0]).toEqual(["A1", "B1", "A2"]);
    expect(names(out.rounds)[0]).toEqual(["準決勝A卓1", "準決勝B卓1", "準決勝A卓2"]);
  });
  it("手で直した枠を先に取り、残りは左から空いている最小の枠へ詰める", () => {
    const out = canvasToRounds(bracket({ p0: { place: { table: "B", turn: 2 } } }));
    expect(out.errors).toEqual([]);
    expect(places(out.rounds)[0]).toEqual(["B2", "A1", "B1", "A2"]);
    expect(names(out.rounds)[0]).toEqual(["予選B卓2", "予選A卓1", "予選B卓1", "予選A卓2"]);
    // 3卓で1卓が B2 → 残りの2卓は A1,B1
    const three = canvasToRounds([table("f"), table("p0", "f", { x: 0 }), table("p1", "f", { x: 1, place: { table: "B", turn: 2 } }), table("p2", "f", { x: 2 })]);
    expect(places(three.rounds)[0]).toEqual(["A1", "B2", "B1"]);
  });
  it("同じ段で同じ枠を2卓に指定したらエラー（ラウンドは返す）", () => {
    const place = { table: "A" as const, turn: 1 };
    const out = canvasToRounds(bracket({ p0: { place }, p1: { place } }));
    // 重なりが原因でできる同じ自動名（予選A卓1 が2つ）の「卓名が重複」は出さない
    expect(out.errors).toEqual(["予選: A卓1回目が重なっています"]);
    expect(out.rounds).toHaveLength(3);
    // 手で付けた名前の重複は、枠が重なっていても今までどおり出す
    const named = canvasToRounds(bracket({ p0: { place, name: "東風卓" }, p1: { place, name: "東風卓" } }));
    expect(named.errors).toEqual(["予選: A卓1回目が重なっています", "「東風卓」という卓名が重複しています"]);
    // 自動名と同じ名前を手で付けた卓との重複も出す
    const mixed = canvasToRounds(bracket({ p0: { place }, p1: { place }, p2: { name: "予選A卓1" } }));
    expect(mixed.errors).toEqual(["予選: A卓1回目が重なっています", "「予選A卓1」という卓名が重複しています"]);
    // 段が違えば同じ枠でよい
    expect(canvasToRounds(bracket({ p0: { place }, s0: { place } })).errors).toEqual([]);
  });
  it("手で付けた name が最優先で、place は変わらない", () => {
    const out = canvasToRounds(bracket({ p1: { name: "東風卓" } }));
    expect(names(out.rounds)[0]).toEqual(["予選A卓1", "東風卓", "予選A卓2", "予選B卓2"]);
    expect(places(out.rounds)[0]).toEqual(["A1", "B1", "A2", "B2"]);
    expect(tableLabels(bracket({ p1: { name: "東風卓" } }).map((t) => ({ ...t, name: undefined }))).get("p1")).toBe("予選B卓1");
  });
  it("段に1卓だけなら、手で直しても名前は「決勝卓」のまま", () => {
    const out = canvasToRounds([table("f", null, { place: { table: "B", turn: 3 } })]);
    expect(out.rounds[0].matches[0]).toMatchObject({ label: "決勝卓", place: { table: "B", turn: 3 } });
  });
  it("段が4つ以上は今までどおり（予選・準々決勝・準決勝・決勝）", () => {
    const out = canvasToRounds([table("f"), table("s", "f"), table("q", "s"), table("p0", "q", { x: 0 }), table("p1", "q", { x: 1 })]);
    expect(out.rounds.map((r) => r.label)).toEqual(["予選", "準々決勝", "準決勝", "決勝"]);
    expect(names(out.rounds)[0]).toEqual(["予選A卓", "予選B卓"]);
  });
  it("tablePlaces: 図が正しければ計算した枠、途中なら手で直した枠だけ", () => {
    expect(tablePlaces(bracket()).get("p3")).toEqual({ table: "B", turn: 2 });
    const broken = [table("a", null, { place: { table: "B", turn: 1 } }), table("b")];
    expect([...tablePlaces(broken)]).toEqual([["a", { table: "B", turn: 1 }]]);
    expect(tablePlaces(bracket(), POKER_CS_RULES).size).toBe(0);
  });
  it("setTablePlace: 指定・自動に戻す（フィールドごと消す）・不正な値は無視。入力は変えない", () => {
    const d = draft(table("a"));
    const before = JSON.stringify(d);
    const set = setTablePlace(d, "a", { table: "B", turn: 2 });
    expect(set.tables[0].place).toEqual({ table: "B", turn: 2 });
    expect(setTablePlace(set, "a", null).tables[0]).not.toHaveProperty("place");
    for (const bad of [{ table: "C", turn: 1 }, { table: "A", turn: 0 }, { table: "A", turn: 1.5 }, { table: "A", turn: 51 }]) {
      expect(setTablePlace(d, "a", bad as never)).toEqual(d);
    }
    expect(setTablePlace(d, "missing", { table: "A", turn: 1 })).toEqual(d);
    expect(JSON.stringify(d)).toBe(before);
    // 改名・移動・参加者整理・初期化で place は残る
    expect(renameTable(set, "a", "東風卓").tables[0].place).toEqual({ table: "B", turn: 2 });
    expect(moveTable(set, "a", 5, 5).tables[0].place).toEqual({ table: "B", turn: 2 });
    expect(keepEntrants(set, []).tables[0].place).toEqual({ table: "B", turn: 2 });
    expect(initialCanvasDraft({ bracket: { seedUserIds: [], rounds: [], canvas: { tables: set.tables } } })).toEqual(set);
  });
  it("確定後の対局（buildRunningRounds）に place が引き継がれる", () => {
    const tables = [table("f", null, { place: { table: "B", turn: 1 }, playerIds: ["a", "b", "c", "d"] })];
    const running = buildRunningRounds(canvasToRounds(tables).rounds, []);
    expect(running[0].matches[0].place).toEqual({ table: "B", turn: 1 });
  });
  it.each([POKER_CS_RULES, DARTS_CS_RULES, BILLIARDS_CS_RULES])("他の種目（$game）は命名も出力も今までどおりで、place を持たない", (rules) => {
    // place が紛れ込んでも無視する
    const out = canvasToRounds(bracket({ p0: { place: { table: "B", turn: 2 } } }), rules);
    expect(out.rounds.map((r) => r.label)).toEqual(["準々決勝", "準決勝", "決勝"]);
    expect(names(out.rounds)).toEqual([["準々決勝A卓", "準々決勝B卓", "準々決勝C卓", "準々決勝D卓"], ["準決勝A卓", "準決勝B卓"], ["決勝卓"]]);
    for (const m of out.rounds.flatMap((r) => r.matches)) expect(m).not.toHaveProperty("place");
  });
});
