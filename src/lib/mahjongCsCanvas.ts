/** CS編成キャンバスの純関数（4種目共通。席数はルール表から。省略時は麻雀） */
import { MAHJONG_CS_RULES, type GameCsRules } from "./gameCsRules";
import { validAdvance } from "./mahjongCsBracket";
import { HANCHAN_MAX } from "./gameCs/mahjongHanchan";
import type { MahjongCsCanvasTable, MahjongCsEntrant, MahjongCsEvent, MahjongCsPlace, MahjongCsRound, MahjongCsSeat } from "@/types";

export function classifyWheel(e: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean }): "zoom-pinch" | "pan" | "zoom-wheel" {
  if (e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY))) return "zoom-wheel";
  return e.ctrlKey || e.metaKey ? "zoom-pinch" : "pan";
}

export type CanvasDraft = { seedUserIds: string[]; tables: MahjongCsCanvasTable[] };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const leftOrder = (a: MahjongCsCanvasTable, b: MahjongCsCanvasTable): number =>
  a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);


/** 追加の矢印は2本まで（1本目と合わせて3本） */
export const MORE_TO_MAX = 2;

/**
 * 卓から出る矢印と、それぞれが受け持つ着順（from〜to 位）。1本目は to・advanceCount、続けて moreTo。
 * 着順は上から続けて受け持つ（1本目が2名なら1・2位、次の1本は3位）。矢印の無い卓（決勝）は空。
 */
export function arrowsOf(t: MahjongCsCanvasTable): { to: string; count: number; from: number }[] {
  if (t.to === null) return [];
  let from = 1;
  return [{ to: t.to, count: t.advanceCount }, ...(t.moreTo ?? [])].map((a) => {
    const arrow = { to: a.to, count: a.count, from };
    from += a.count;
    return arrow;
  });
}

/** 卓から勝ち抜ける合計人数（決勝は表彰人数） */
export const totalAdvance = (t: MahjongCsCanvasTable): number =>
  t.advanceCount + (t.to === null ? 0 : (t.moreTo ?? []).reduce((sum, a) => sum + a.count, 0));

/** その卓に矢印で入ってくる人数（勝者の矢印は通過人数ぶん、敗者の矢印は1人ぶん） */
export function incomingCount(tables: MahjongCsCanvasTable[], id: string): number {
  return tables.filter((t) => validAdvance(t.advanceCount)).flatMap(arrowsOf).filter((a) => a.to === id).reduce((sum, a) => sum + a.count, 0)
    + tables.filter((t) => t.loserTo === id).length;
}

/** 3位決定戦の卓: 矢印が出ておらず、敗者の矢印だけが入る卓（敗者の矢印を使う種目＝ビリヤードだけ） */
function thirdPlaceIds(tables: MahjongCsCanvasTable[], rules: GameCsRules): Set<string> {
  if (!rules.loserArrow) return new Set();
  return new Set(tables.filter((t) => t.to === null
    && tables.some((s) => s.loserTo === t.id) && !tables.some((s) => s.to === t.id)).map((t) => t.id));
}

export function openSeats(tables: MahjongCsCanvasTable[], id: string, maxSeats = MAHJONG_CS_RULES.maxSeats): number {
  return maxSeats - incomingCount(tables, id) - (tables.find((t) => t.id === id)?.playerIds.length ?? 0);
}

// Zの次はAAとして卓の左右順を表示する
function tableLetter(index: number): string {
  let result = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    result = String.fromCharCode(65 + (n - 1) % 26) + result;
  }
  return result;
}

/** 何回目かの上限。サーバーの下書きの検証（gameCs/admin.ts）と同じ値を使う。 */
export const MAX_TURN = 50;

/** 卓と順番の値として正しいか（実物の卓がある種目だけ・turn は 1〜MAX_TURN の整数）。以前の下書きに残った place の形の検証にだけ使う */
export function validPlace(value: unknown, rules: GameCsRules = MAHJONG_CS_RULES): value is MahjongCsPlace {
  if (typeof value !== "object" || value === null) return false;
  const { table, turn } = value as Record<string, unknown>;
  return !!rules.physicalTables?.some((t) => t === table)
    && typeof turn === "number" && Number.isInteger(turn) && turn >= 1 && turn <= MAX_TURN;
}

export function canvasToRounds(tables: MahjongCsCanvasTable[], rules: GameCsRules = MAHJONG_CS_RULES): { rounds: MahjongCsRound[]; errors: string[] } {
  if (tables.length === 0) return { rounds: [], errors: ["卓がありません"] };
  const errors: string[] = [];
  const byId = new Map(tables.map((t) => [t.id, t]));
  for (const t of tables) {
    if (t.to !== null && (t.to === t.id || !byId.has(t.to))) errors.push(`卓(${t.id}): 矢印の先の卓がありません`);
  }
  const thirds = thirdPlaceIds(tables, rules);
  for (const t of tables) {
    if (t.loserTo == null) continue;
    if (!rules.loserArrow) errors.push(`卓(${t.id}): 敗者の矢印は使えません`);
    else if (t.loserTo === t.id || !byId.has(t.loserTo)) errors.push(`卓(${t.id}): 敗者の矢印の先の卓がありません`);
    else if (t.loserTo === t.to) errors.push(`卓(${t.id}): 敗者の矢印は勝者の矢印と別の卓へ引いてください`);
    else if (t.to === null) errors.push(`卓(${t.id}): 矢印が出ていない卓から敗者の矢印は引けません`);
    // 敗者の矢印は準決勝（勝者の矢印が決勝＝矢印の出ていない卓へ入る卓）からだけ
    else if (byId.get(t.to)?.to !== null) errors.push(`卓(${t.id}): 敗者の矢印は準決勝（勝者が決勝へ進む卓）からだけ引けます`);
    else if (!thirds.has(t.loserTo)) errors.push(`卓(${t.id}): 敗者の矢印は3位決定戦（矢印が出ていない卓）へ引いてください`);
  }
  // 追加の矢印（着順ごとに行き先を分ける）。麻雀だけ
  for (const t of tables) {
    const more = t.moreTo ?? [];
    if (more.length === 0) continue;
    const who = `卓(${t.name ?? t.id})`;
    if (rules.game !== "mahjong") errors.push(`${who}: 追加の行き先は使えません`);
    else if (t.to === null) errors.push(`${who}: 矢印が出ていない卓に追加の行き先は付けられません`);
    else if (more.length > MORE_TO_MAX) errors.push(`${who}: 行き先は3つまでです`);
    else if (more.some((a) => a.to === t.id || !byId.has(a.to))) errors.push(`${who}: 追加の行き先の卓がありません`);
    else if (new Set([t.to, ...more.map((a) => a.to)]).size !== more.length + 1) errors.push(`${who}: 同じ卓へ2本の矢印は引けません`);
    else if (more.some((a) => !Number.isInteger(a.count) || a.count < 1)) errors.push(`${who}: 行き先ごとの人数は1名以上にしてください`);
  }
  // 輪の検出は追加の矢印も含めてたどる（0=未訪問, 1=たどっている途中, 2=済み）
  const state = new Map<string, number>();
  const loops = (t: MahjongCsCanvasTable): boolean => {
    if (state.get(t.id) === 1) return true;
    if (state.get(t.id) === 2) return false;
    state.set(t.id, 1);
    const hit = arrowsOf(t).some((a) => byId.has(a.to) && loops(byId.get(a.to)!));
    state.set(t.id, 2);
    return hit;
  };
  if (tables.map(loops).some(Boolean)) errors.push("矢印が輪になっています");
  const finals = tables.filter((t) => t.to === null && !thirds.has(t.id)).length;
  if (finals !== 1) errors.push(`決勝（矢印が出ていない卓）は1つにしてください（今 ${finals} 卓）`);
  if (thirds.size > 1) errors.push(`3位決定戦は1つにしてください（今 ${thirds.size} 卓）`);
  if (errors.length > 0) return { rounds: [], errors };

  // グラフが正常なときだけ決勝までの距離で段を決める
  // 段＝決勝までのいちばん長い道のり（追加の矢印も数える）。こうすると、どの矢印も必ず後ろの段の卓へ入る
  // （例: 1・2位→決勝、3位→準決勝B卓 の卓は、準決勝B卓より前の段になる）
  const depths = new Map<string, number>();
  const depthOf = (t: MahjongCsCanvasTable): number => {
    if (!depths.has(t.id)) depths.set(t.id, Math.max(0, ...arrowsOf(t).map((a) => 1 + depthOf(byId.get(a.to)!))));
    return depths.get(t.id)!;
  };
  const levels = new Map<number, MahjongCsCanvasTable[]>();
  for (const t of tables) {
    if (thirds.has(t.id)) continue;
    levels.set(depthOf(t), [...(levels.get(depthOf(t)) ?? []), t]);
  }
  const maxDepth = Math.max(...levels.keys());
  const toMatch = (t: MahjongCsCanvasTable, matchLabel: string) => {
    const seats: MahjongCsSeat[] = [];
    // 札は着順ごと。行き先が複数ある卓は、矢印が受け持つ着順の札だけがこの卓へ入る
    for (const source of [...tables].sort(leftOrder)) {
      if (!validAdvance(source.advanceCount)) continue;
      for (const arrow of arrowsOf(source)) {
        if (arrow.to !== t.id) continue;
        for (let place = arrow.from; place < arrow.from + arrow.count; place++) {
          seats.push({ kind: "ticket", fromMatchId: source.id, place });
        }
      }
    }
    // 敗者の矢印: 2人卓の2位（＝敗者）の札。勝ち上がりの処理は札のままで増やさない
    for (const source of tables.filter((s) => s.loserTo === t.id).sort(leftOrder)) {
      seats.push({ kind: "ticket", fromMatchId: source.id, place: 2 });
    }
    seats.push(...t.playerIds.map((lineUserId) => ({ kind: "player" as const, lineUserId })));
    if (seats.length > rules.maxSeats) errors.push(`${matchLabel}: 席が足りません（${seats.length}名入ります）`);
    while (seats.length < rules.minSeats) seats.push(null);
    // 行き先が複数ある卓は、合計人数が勝ち抜け人数（1〜3名）
    const advanceCount = totalAdvance(t);
    if (!validAdvance(t.advanceCount) || !validAdvance(advanceCount)) errors.push(`${matchLabel}: 勝ち抜け人数は${t.to !== null && t.moreTo?.length ? "行き先の合計で" : ""}1〜3名にしてください`);
    const cuts = arrowsOf(t).slice(1).map((a) => a.from - 1);
    return { matchId: t.id, label: matchLabel, players: [], status: "reporting" as const, seats, advanceCount,
      ...(cuts.length > 0 ? { advanceCuts: cuts } : {}),
      // 半荘の回数は麻雀だけ。1回（未指定）は書かない
      ...(rules.game === "mahjong" && validHanchan(t.hanchanCount) && t.hanchanCount > 1 ? { hanchanCount: t.hanchanCount } : {}) };
  };
  const rounds: MahjongCsRound[] = [...levels.keys()].sort((a, b) => b - a).map((depth) => {
    // 実物の卓がある種目（麻雀）で段が3つのときは、最初の段を「準々決勝」ではなく「予選」と呼ぶ
    const label = depth === 0 ? "決勝" : depth === 1 ? "準決勝"
      : depth === 2 ? (rules.physicalTables && maxDepth === 2 ? "予選" : "準々決勝")
      : maxDepth === 3 ? "予選" : `予選${maxDepth - depth + 1}回戦`;
    const group = levels.get(depth)!.sort(leftOrder);
    // 卓名は4種目とも「段の名前＋左からの英字」。どの台を使うかは当日に主催者が指示するので、台（place）は割り当てない
    const autoName = (index: number) => (group.length === 1 ? `${label}卓` : `${label}${tableLetter(index)}卓`);
    return {
      type: depth === 0 ? "final" : "prelim", label, advanceCount: group[0].advanceCount,
      matches: group.map((t, index) => toMatch(t, t.name ?? autoName(index))),
    };
  });
  // 3位決定戦は決勝の直前のラウンドに置く（最後のラウンド＝決勝のまま）
  for (const id of thirds) {
    const table = byId.get(id)!;
    rounds.splice(rounds.length - 1, 0, {
      type: "third", label: "3位決定戦", advanceCount: table.advanceCount, matches: [toMatch(table, table.name ?? "3位決定戦")],
    });
  }
  const labels = new Map<string, number>();
  for (const match of rounds.flatMap((round) => round.matches)) labels.set(match.label, (labels.get(match.label) ?? 0) + 1);
  for (const [label, count] of labels) if (count > 1) errors.push(`「${label}」という卓名が重複しています`);
  return { rounds, errors };
}

export function tableLabels(tables: MahjongCsCanvasTable[], rules: GameCsRules = MAHJONG_CS_RULES): Map<string, string> {
  const { rounds } = canvasToRounds(tables, rules);
  return rounds.length > 0
    ? new Map(rounds.flatMap((round) => round.matches.map((match) => [match.matchId, match.label] as const)))
    : new Map([...tables].sort(leftOrder).map((table, index) => [table.id, table.name ?? `卓${tableLetter(index)}`]));
}

export function unplacedIds(draft: CanvasDraft, entrantIds: string[]): string[] {
  const placed = new Set(draft.tables.flatMap((t) => t.playerIds));
  return entrantIds.filter((id) => !placed.has(id));
}

export function initialCanvasDraft(event: Pick<MahjongCsEvent, "bracket">): CanvasDraft {
  return clone({ seedUserIds: event.bracket?.seedUserIds ?? [], tables: event.bracket?.canvas?.tables ?? [] });
}

export function keepEntrants(draft: CanvasDraft, entrantIds: string[]): CanvasDraft {
  const entrants = new Set(entrantIds);
  return {
    seedUserIds: draft.seedUserIds.filter(id => entrants.has(id)),
    tables: draft.tables.map(table => ({ ...table, playerIds: table.playerIds.filter(id => entrants.has(id)) })),
  };
}

/** 卓の座標の上限（絶対値）。サーバーの下書きの検証（gameCs/admin.ts）と同じ値を使う。 */
export const CANVAS_COORD_LIMIT = 1e6;
/** 「卓を追加」で並べるときの卓どうしの間隔 */
export const TABLE_GAP = 40;

/**
 * 「卓を追加」の置き場所。卓が無ければ画面の中央、あれば最後に追加した卓の右隣（同じ高さ）。
 * そこに卓があればさらに右へ。座標の上限を超えるなら、いちばん下の卓の下の行の左端へ折り返す。
 */
export function nextTablePosition(
  tables: MahjongCsCanvasTable[], center: { x: number; y: number }, cardW: number, cardH: number,
): { x: number; y: number } {
  const last = tables[tables.length - 1];
  if (!last) return center;
  let x = last.x + cardW + TABLE_GAP;
  const y = last.y;
  // 重なる卓があるたびにその右へ進むので、卓の数だけ回れば必ず空きに着く
  for (let i = 0; i <= tables.length; i++) {
    if (x > CANVAS_COORD_LIMIT) {
      // 折り返し先はどの卓よりも下なので、重なりを調べ直す必要はない
      return { x: Math.min(...tables.map((t) => t.x)), y: Math.min(CANVAS_COORD_LIMIT, Math.max(...tables.map((t) => t.y)) + cardH + TABLE_GAP) };
    }
    const hit = tables.find((t) => Math.abs(t.x - x) < cardW && Math.abs(t.y - y) < cardH);
    if (!hit) break;
    x = hit.x + cardW + TABLE_GAP;
  }
  return { x, y };
}

export function addTable(d: CanvasDraft, id: string, x: number, y: number, advanceCount: number): CanvasDraft {
  const next = clone(d);
  if (!next.tables.some((t) => t.id === id)) next.tables.push({ id, x, y, advanceCount, to: null, playerIds: [] });
  return next;
}

export function removeTable(d: CanvasDraft, id: string): CanvasDraft {
  const next = clone(d);
  next.tables = next.tables.filter((t) => t.id !== id);
  for (const t of next.tables) {
    if (t.to === id) t.to = null;
    if (t.loserTo === id) delete t.loserTo;
  }
  for (const t of next.tables) tidyMoreTo(t, new Set(next.tables.map((x) => x.id)));
  return next;
}

export function renameTable(d: CanvasDraft, id: string, name: string): CanvasDraft {
  const next = clone(d);
  const trimmed = name.trim();
  if (trimmed.length > 20) return next;
  const table = next.tables.find(t => t.id === id);
  if (table) {
    if (trimmed) table.name = trimmed;
    else delete table.name;
  }
  return next;
}

/** 半荘の回数として正しいか（1〜HANCHAN_MAX の整数） */
export function validHanchan(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= HANCHAN_MAX;
}

/** 卓の半荘の回数を決める（麻雀）。1回は既定なのでフィールドごと消す。不正な値は何もしない。 */
export function setTableHanchan(d: CanvasDraft, id: string, count: number): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === id);
  if (!table || !validHanchan(count)) return next;
  if (count === 1) delete table.hanchanCount; else table.hanchanCount = count;
  return next;
}

/** 以前の「卓と順番」の手直し。画面からは使わない（台の指定はやめた。保存時にサーバーが place を落とす）。null はフィールドごと消す。 */
export function setTablePlace(d: CanvasDraft, id: string, place: MahjongCsPlace | null, rules: GameCsRules = MAHJONG_CS_RULES): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === id);
  if (!table) return next;
  if (place === null) delete table.place;
  else if (validPlace(place, rules)) table.place = { table: place.table, turn: place.turn };
  return next;
}

export function moveTable(d: CanvasDraft, id: string, x: number, y: number): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === id);
  if (table) { table.x = x; table.y = y; }
  return next;
}

export function connect(d: CanvasDraft, fromId: string, toId: string): CanvasDraft {
  const next = clone(d);
  const byId = new Map(next.tables.map((t) => [t.id, t]));
  const from = byId.get(fromId);
  if (!from || !byId.has(toId) || fromId === toId) return next;
  const seen = new Set([fromId]);
  let current = byId.get(toId);
  while (current) {
    if (seen.has(current.id)) return next;
    seen.add(current.id);
    current = current.to === null ? undefined : byId.get(current.to);
  }
  from.to = toId;
  for (const t of next.tables) tidyMoreTo(t, new Set(next.tables.map((x) => x.id)));
  // 付け替えで準決勝でなくなったら、敗者の矢印も外す（黙って残すと確定時にだけエラーになる）
  if (from.loserTo != null && (byId.get(toId)!.to !== null || from.loserTo === toId)) delete from.loserTo;
  return next;
}

export function disconnect(d: CanvasDraft, fromId: string): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === fromId);
  if (table) {
    table.to = null;
    delete table.moreTo; // 1本目の矢印が無い卓に追加の行き先は付けられない
    delete table.loserTo; // 勝者の矢印が無い卓から敗者の矢印は引けない
  }
  return next;
}

/**
 * 敗者の矢印を引く（3位決定戦用）。引けるのは準決勝（勝者の矢印が、矢印の出ていない卓＝決勝へ入る卓）からだけ。
 * 行き先が3位決定戦になっているかは確定時に canvasToRounds が検証する。
 */
export function connectLoser(d: CanvasDraft, fromId: string, toId: string): CanvasDraft {
  const next = clone(d);
  const from = next.tables.find((t) => t.id === fromId);
  if (!from || fromId === toId || from.to === toId || !next.tables.some((t) => t.id === toId)) return next;
  if (next.tables.find((t) => t.id === from.to)?.to !== null) return next;
  from.loserTo = toId;
  return next;
}

export function disconnectLoser(d: CanvasDraft, fromId: string): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === fromId);
  if (table) delete table.loserTo;
  return next;
}

/** 追加の矢印を整える: 1本目が無い・相手の卓が無い・自分自身・1本目や他の矢印と同じ卓・人数が不正なものを外し、2本までにする。 */
function tidyMoreTo(table: MahjongCsCanvasTable, ids: Set<string>): void {
  if (!table.moreTo) return;
  const seen = new Set([table.id, table.to ?? ""]);
  const kept = table.to === null ? [] : table.moreTo.filter((a) => {
    if (seen.has(a.to) || !ids.has(a.to) || !Number.isInteger(a.count) || a.count < 1 || a.count > 2) return false;
    seen.add(a.to);
    return true;
  }).slice(0, MORE_TO_MAX).map((a) => ({ to: a.to, count: a.count }));
  if (kept.length > 0) table.moreTo = kept; else delete table.moreTo;
}

/** 追加の矢印（着順ごとの行き先）をまとめて入れ替える。不正なものは外す。合計人数と段の向きは確定時に canvasToRounds が検証する。 */
export function setMoreTo(d: CanvasDraft, id: string, moreTo: { to: string; count: number }[]): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === id);
  if (!table) return next;
  table.moreTo = moreTo;
  tidyMoreTo(table, new Set(next.tables.map((t) => t.id)));
  return next;
}

export function setTableAdvance(d: CanvasDraft, id: string, n: number): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === id);
  if (table && validAdvance(n)) table.advanceCount = n;
  return next;
}

export function placePlayer(d: CanvasDraft, lineUserId: string, tableId: string, maxSeats = MAHJONG_CS_RULES.maxSeats): CanvasDraft {
  const next = clone(d);
  const target = next.tables.find((t) => t.id === tableId);
  if (!target || openSeats(next.tables, tableId, maxSeats) <= 0) return next;
  for (const t of next.tables) t.playerIds = t.playerIds.filter((id) => id !== lineUserId);
  target.playerIds.push(lineUserId);
  return next;
}

export function removePlayer(d: CanvasDraft, lineUserId: string): CanvasDraft {
  const next = clone(d);
  for (const t of next.tables) t.playerIds = t.playerIds.filter((id) => id !== lineUserId);
  return next;
}

export function toggleSeed(d: CanvasDraft, lineUserId: string): CanvasDraft {
  const next = clone(d);
  next.seedUserIds = next.seedUserIds.includes(lineUserId)
    ? next.seedUserIds.filter((id) => id !== lineUserId) : [...next.seedUserIds, lineUserId];
  return next;
}

export function setTierSeeds(d: CanvasDraft, entrants: MahjongCsEntrant[], tier: string, on: boolean): CanvasDraft {
  const next = clone(d);
  const ids = entrants.filter((e) => e.tier === tier).map((e) => e.lineUserId);
  next.seedUserIds = on ? [...new Set([...next.seedUserIds, ...ids])]
    : next.seedUserIds.filter((id) => !ids.includes(id));
  return next;
}

export function fillEmptySeats(d: CanvasDraft, entrantIds: string[], maxSeats = MAHJONG_CS_RULES.maxSeats): CanvasDraft {
  const next = clone(d);
  const waiting = [...new Set(unplacedIds(next, entrantIds).filter((id) => !next.seedUserIds.includes(id)))];
  // 矢印が1本も入らない卓（最初の段）へ詰める。追加の矢印が入る卓も除く
  const targets = next.tables.filter((t) => !next.tables.some((source) => source.loserTo === t.id || arrowsOf(source).some((a) => a.to === t.id)))
    .sort((a, b) => b.y - a.y || leftOrder(a, b));
  for (const t of targets) t.playerIds.push(...waiting.splice(0, Math.max(0, openSeats(next.tables, t.id, maxSeats))));
  return next;
}
