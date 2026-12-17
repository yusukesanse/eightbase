/** CS編成キャンバスの純関数（4種目共通。席数はルール表から。省略時は麻雀） */
import { MAHJONG_CS_RULES, type GameCsRules } from "./gameCsRules";
import { validAdvance } from "./mahjongCsBracket";
import type { MahjongCsCanvasTable, MahjongCsEntrant, MahjongCsEvent, MahjongCsPlace, MahjongCsRound, MahjongCsSeat } from "@/types";

export function classifyWheel(e: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean }): "zoom-pinch" | "pan" | "zoom-wheel" {
  if (e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY))) return "zoom-wheel";
  return e.ctrlKey || e.metaKey ? "zoom-pinch" : "pan";
}

export type CanvasDraft = { seedUserIds: string[]; tables: MahjongCsCanvasTable[] };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const leftOrder = (a: MahjongCsCanvasTable, b: MahjongCsCanvasTable): number =>
  a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);


/** その卓に矢印で入ってくる人数（勝者の矢印は通過人数ぶん、敗者の矢印は1人ぶん） */
export function incomingCount(tables: MahjongCsCanvasTable[], id: string): number {
  return tables.filter((t) => t.to === id).reduce((sum, t) => sum + (validAdvance(t.advanceCount) ? t.advanceCount : 0), 0)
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

/** 卓と順番の値として正しいか（実物の卓がある種目だけ・turn は 1〜MAX_TURN の整数） */
export function validPlace(value: unknown, rules: GameCsRules = MAHJONG_CS_RULES): value is MahjongCsPlace {
  if (typeof value !== "object" || value === null) return false;
  const { table, turn } = value as Record<string, unknown>;
  return !!rules.physicalTables?.some((t) => t === table)
    && typeof turn === "number" && Number.isInteger(turn) && turn >= 1 && turn <= MAX_TURN;
}

/**
 * 同じ段の卓（左から順）に卓と順番を割り当てる。手で直した枠を先に取り、残りは左から空いている最小の枠（A1→B1→A2→B2…）へ。
 * 同じ枠を2卓に指定していたら errors に足す。
 */
function assignPlaces(roundLabel: string, group: MahjongCsCanvasTable[], rules: GameCsRules, errors: string[]): Map<string, MahjongCsPlace> {
  const physical = rules.physicalTables!;
  const key = (p: MahjongCsPlace) => `${p.table}${p.turn}`;
  const out = new Map<string, MahjongCsPlace>();
  const taken = new Set<string>();
  const duplicated = new Set<string>();
  for (const t of group) {
    if (!validPlace(t.place, rules)) continue;
    const place = { table: t.place.table, turn: t.place.turn };
    if (taken.has(key(place)) && !duplicated.has(key(place))) {
      duplicated.add(key(place));
      errors.push(`${roundLabel}: ${place.table}卓${place.turn}回目が重なっています`);
    }
    taken.add(key(place));
    out.set(t.id, place);
  }
  let slot = 0;
  for (const t of group) {
    if (out.has(t.id)) continue;
    let place: MahjongCsPlace;
    do {
      place = { table: physical[slot % physical.length], turn: Math.floor(slot / physical.length) + 1 };
      slot++;
    } while (taken.has(key(place)));
    out.set(t.id, place);
  }
  return out;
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
  let cycle = false;
  for (const t of tables) {
    const seen = new Set<string>();
    let current: MahjongCsCanvasTable | undefined = t;
    while (current) {
      if (seen.has(current.id)) { cycle = true; break; }
      seen.add(current.id);
      current = current.to === null ? undefined : byId.get(current.to);
    }
  }
  if (cycle) errors.push("矢印が輪になっています");
  const finals = tables.filter((t) => t.to === null && !thirds.has(t.id)).length;
  if (finals !== 1) errors.push(`決勝（矢印が出ていない卓）は1つにしてください（今 ${finals} 卓）`);
  if (thirds.size > 1) errors.push(`3位決定戦は1つにしてください（今 ${thirds.size} 卓）`);
  if (errors.length > 0) return { rounds: [], errors };

  // グラフが正常なときだけ決勝までの距離で段を決める
  const levels = new Map<number, MahjongCsCanvasTable[]>();
  for (const t of tables) {
    if (thirds.has(t.id)) continue;
    let depth = 0;
    let current = t;
    while (current.to !== null) { current = byId.get(current.to)!; depth++; }
    levels.set(depth, [...(levels.get(depth) ?? []), t]);
  }
  const maxDepth = Math.max(...levels.keys());
  const toMatch = (t: MahjongCsCanvasTable, matchLabel: string, place?: MahjongCsPlace) => {
    const seats: MahjongCsSeat[] = [];
    for (const source of tables.filter((s) => s.to === t.id).sort(leftOrder)) {
      if (!validAdvance(source.advanceCount)) continue;
      for (let place = 1; place <= source.advanceCount; place++) {
        seats.push({ kind: "ticket", fromMatchId: source.id, place });
      }
    }
    // 敗者の矢印: 2人卓の2位（＝敗者）の札。勝ち上がりの処理は札のままで増やさない
    for (const source of tables.filter((s) => s.loserTo === t.id).sort(leftOrder)) {
      seats.push({ kind: "ticket", fromMatchId: source.id, place: 2 });
    }
    seats.push(...t.playerIds.map((lineUserId) => ({ kind: "player" as const, lineUserId })));
    if (seats.length > rules.maxSeats) errors.push(`${matchLabel}: 席が足りません（${seats.length}名入ります）`);
    while (seats.length < rules.minSeats) seats.push(null);
    if (!validAdvance(t.advanceCount)) errors.push(`${matchLabel}: 勝ち抜け人数は1〜3名にしてください`);
    return { matchId: t.id, label: matchLabel, players: [], status: "reporting" as const, seats, advanceCount: t.advanceCount,
      ...(place ? { place } : {}) };
  };
  const rounds: MahjongCsRound[] = [...levels.keys()].sort((a, b) => b - a).map((depth) => {
    // 実物の卓がある種目（麻雀）で段が3つのときは、最初の段を「準々決勝」ではなく「予選」と呼ぶ
    const label = depth === 0 ? "決勝" : depth === 1 ? "準決勝"
      : depth === 2 ? (rules.physicalTables && maxDepth === 2 ? "予選" : "準々決勝")
      : maxDepth === 3 ? "予選" : `予選${maxDepth - depth + 1}回戦`;
    const group = levels.get(depth)!.sort(leftOrder);
    // 実物の卓がある種目は、卓名を左右順ではなく「どの卓で何回目か」から作る（全卓が1回目なら回数は付けない）
    const places = rules.physicalTables ? assignPlaces(label, group, rules, errors) : null;
    const firstTurnOnly = !!places && [...places.values()].every((p) => p.turn === 1);
    const autoName = (t: MahjongCsCanvasTable, index: number) => {
      if (group.length === 1) return `${label}卓`;
      const place = places?.get(t.id);
      return place ? `${label}${place.table}卓${firstTurnOnly ? "" : place.turn}` : `${label}${tableLetter(index)}卓`;
    };
    return {
      type: depth === 0 ? "final" : "prelim", label, advanceCount: group[0].advanceCount,
      matches: group.map((t, index) => toMatch(t, t.name ?? autoName(t, index), places?.get(t.id))),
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
  for (const round of rounds) {
    // 同じ枠に重なった卓どうしは自動名も同じになる。原因は枠の重なり（上でエラー済み）なので、自動名は1つとして数える
    const autoPlaces = new Set<string>();
    for (const match of round.matches) {
      if (match.place && byId.get(match.matchId)?.name === undefined) {
        const key = `${match.place.table}${match.place.turn}`;
        if (autoPlaces.has(key)) continue;
        autoPlaces.add(key);
      }
      labels.set(match.label, (labels.get(match.label) ?? 0) + 1);
    }
  }
  for (const [label, count] of labels) if (count > 1) errors.push(`「${label}」という卓名が重複しています`);
  return { rounds, errors };
}

export function tableLabels(tables: MahjongCsCanvasTable[], rules: GameCsRules = MAHJONG_CS_RULES): Map<string, string> {
  const { rounds } = canvasToRounds(tables, rules);
  return rounds.length > 0
    ? new Map(rounds.flatMap((round) => round.matches.map((match) => [match.matchId, match.label] as const)))
    : new Map([...tables].sort(leftOrder).map((table, index) => [table.id, table.name ?? `卓${tableLetter(index)}`]));
}

/**
 * 卓ごとの「どの卓で何回目か」（実物の卓がある種目だけ）。図が正しければ確定時と同じ計算、
 * 編集の途中（段が決まらない間）は手で直した卓だけを返す。
 */
export function tablePlaces(tables: MahjongCsCanvasTable[], rules: GameCsRules = MAHJONG_CS_RULES): Map<string, MahjongCsPlace> {
  if (!rules.physicalTables) return new Map();
  const { rounds } = canvasToRounds(tables, rules);
  return rounds.length > 0
    ? new Map(rounds.flatMap((round) => round.matches.flatMap((match) => (match.place ? [[match.matchId, match.place] as const] : []))))
    : new Map(tables.flatMap((table) => (validPlace(table.place, rules) ? [[table.id, table.place] as const] : [])));
}

/** 卓ごとの「同じ段の卓数」。図が途中で段が決まらない間は空。 */
export function roundSizes(tables: MahjongCsCanvasTable[], rules: GameCsRules = MAHJONG_CS_RULES): Map<string, number> {
  return new Map(canvasToRounds(tables, rules).rounds
    .flatMap((round) => round.matches.map((match) => [match.matchId, round.matches.length] as const)));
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

/** 卓と順番を手で直す。null は自動に戻す（フィールドごと消す）。不正な値は何もしない。 */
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
  // 付け替えで準決勝でなくなったら、敗者の矢印も外す（黙って残すと確定時にだけエラーになる）
  if (from.loserTo != null && (byId.get(toId)!.to !== null || from.loserTo === toId)) delete from.loserTo;
  return next;
}

export function disconnect(d: CanvasDraft, fromId: string): CanvasDraft {
  const next = clone(d);
  const table = next.tables.find((t) => t.id === fromId);
  if (table) {
    table.to = null;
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
  const targets = next.tables.filter((t) => !next.tables.some((source) => source.to === t.id || source.loserTo === t.id))
    .sort((a, b) => b.y - a.y || leftOrder(a, b));
  for (const t of targets) t.playerIds.push(...waiting.splice(0, Math.max(0, openSeats(next.tables, t.id, maxSeats))));
  return next;
}
