import { CANVAS_COORD_LIMIT, TABLE_GAP, addTable, fillEmptySeats, nextTablePosition, type CanvasDraft } from "@/lib/mahjongCsCanvas";
import type { MahjongCsCanvasTable } from "@/types";

// 「卓を追加」の置き場所: 重ねず、最後に追加した卓の右隣へ並べる
const W = 200;
const H = 420;
const table = (id: string, x: number, y: number): MahjongCsCanvasTable => ({ id, x, y, advanceCount: 1, to: null, playerIds: [] });
const center = { x: 300, y: 90 };
const next = (tables: MahjongCsCanvasTable[]) => nextTablePosition(tables, center, W, H);

describe("nextTablePosition", () => {
  it("卓が無ければ画面の中央に置く", () => {
    expect(next([])).toEqual(center);
  });
  it("卓があれば、最後に追加した卓の右隣（同じ高さ）に置く", () => {
    expect(next([table("a", 0, 0), table("b", 1000, 500)])).toEqual({ x: 1000 + W + TABLE_GAP, y: 500 });
  });
  it("右隣にすでに卓があれば（半分かぶるだけでも）、その卓のさらに右へずらす", () => {
    const tables = [table("blockA", 250, 100), table("blockB", 250 + W + TABLE_GAP + 10, -200), table("last", 0, 0)];
    expect(next(tables)).toEqual({ x: tables[1].x + W + TABLE_GAP, y: 0 });
  });
  it("上下に離れた卓は邪魔にならない", () => {
    expect(next([table("far", W + TABLE_GAP, H), table("last", 0, 0)])).toEqual({ x: W + TABLE_GAP, y: 0 });
  });
  it("座標の上限を超えるときは、次の行（いちばん下の卓の下）の左端へ折り返す", () => {
    const tables = [table("left", -500, 0), table("low", 0, 800), table("last", CANVAS_COORD_LIMIT - 100, 0)];
    expect(next(tables)).toEqual({ x: -500, y: 800 + H + TABLE_GAP });
  });
  it("続けて追加しても重ならず、上限も超えない", () => {
    const tables: MahjongCsCanvasTable[] = [table("last", CANVAS_COORD_LIMIT - 3 * (W + TABLE_GAP), 0)];
    for (let i = 0; i < 8; i++) {
      const p = next(tables);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(CANVAS_COORD_LIMIT);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(CANVAS_COORD_LIMIT);
      expect(tables.some((t) => Math.abs(t.x - p.x) < W && Math.abs(t.y - p.y) < H)).toBe(false);
      tables.push(table(`t${i}`, p.x, p.y));
    }
  });
});

describe("fillEmptySeats（「卓を追加」で並べた卓）", () => {
  it("横一列の5卓・16人・4席なら、左の4卓が埋まり、右端の卓は空のまま残る", () => {
    let d: CanvasDraft = { seedUserIds: [], tables: [] };
    for (const id of ["t1", "t2", "t3", "t4", "t5"]) {
      const p = next(d.tables);
      d = addTable(d, id, p.x, p.y, 1);
    }
    const ids = Array.from({ length: 16 }, (_, i) => `p${i}`);
    const out = fillEmptySeats(d, ids, 4);
    expect(out.tables.map((t) => t.playerIds)).toEqual([ids.slice(0, 4), ids.slice(4, 8), ids.slice(8, 12), ids.slice(12, 16), []]);
  });
});
