/**
 * 麻雀CS（新方式）の「1試合＝半荘を複数回」。純関数（Firestore 非依存・画面からも読む）。
 * 回数は卓ごと（MahjongCsMatch.hanchanCount。未設定＝1回＝今までどおり1つの持ち点）。
 * 2回以上の卓は、各自が半荘ごとの最終持ち点を回数ぶんまとめて送る（hanchanPoints）。本人の points には持ち点の合計が入る。
 * 順位はリーグと同じ考え方: 持ち点の合計が多い順 → 連対数（半荘ごとに1着か2着だった回数）が多い順 → それでも同じなら着順決め。
 */
import { MAHJONG_TABLE_TOTAL } from "@/types";

/** 回数の上限。運用上の上限は無い（ユーザー決定）。99 は打ち間違い（999 など）を止めるための安全弁。 */
export const HANCHAN_MAX = 99;
export const hanchanCountOf = (m: { hanchanCount?: number }) => m.hanchanCount ?? 1;
export const sumOf = (points: number[]) => points.reduce((s, v) => s + v, 0);

/** 送られた半荘ごとの持ち点。ちょうど n 個の、100点単位の整数でなければ null。 */
export function parseHanchanPoints(raw: unknown, n: number): number[] | null {
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v % 100 === 0 && v >= -200000 && v <= 200000;
  return Array.isArray(raw) && raw.length === n && raw.every(ok) ? raw : null;
}

/**
 * 連対数（入力と同じ並び）。半荘ごとの着順は持ち点から（自分より多い人の数＋1。同点は同じ着順）。
 * 着順は値を持つ人の中で数える（欠席で値の無い人は undefined で渡す。その人の連対数は 0）。
 */
export function hanchanRentai(lists: (number[] | undefined)[]): number[] {
  return lists.map((mine) => (mine ?? []).filter((v, k) => lists.filter((o) => o && o[k] > v).length < 2).length);
}

/** 4人の合計が100,000点でない最初の半荘（index は1始まり）。全部合っていれば null。 */
export function hanchanMismatch(lists: number[][]): { index: number; total: number } | null {
  for (let k = 0; k < (lists[0]?.length ?? 0); k++) {
    const total = lists.reduce((s, l) => s + l[k], 0);
    if (total !== MAHJONG_TABLE_TOTAL) return { index: k + 1, total };
  }
  return null;
}
