"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import {
  addTable, nextTablePosition, tableLabels, connect, disconnect, incomingCount, moveTable, openSeats,
  removeTable, removePlayer, setTableAdvance, renameTable, classifyWheel, connectLoser, disconnectLoser,
  setTableHanchan, setMoreTo, arrowsOf, totalAdvance, MORE_TO_MAX,
} from "@/lib/mahjongCsCanvas";
import type { CanvasDraft } from "@/lib/mahjongCsCanvas";
import type { MahjongCsEntrant } from "@/types/mahjong";
import { HANCHAN_MAX } from "@/lib/gameCs/mahjongHanchan";
import { MAHJONG_CS_RULES, maxAdvanceFor, type GameCsRules } from "@/lib/gameCsRules";

type Point = { x: number; y: number };
type View = Point & { z: number };
type Props = {
  draft: CanvasDraft;
  entrantsById: Map<string, MahjongCsEntrant>;
  editable: boolean;
  onChange(next: CanvasDraft): void;
  renderPlayer?: (id: string, tableId: string) => ReactNode;
  onZoneClick?: (zone: string) => void;
  rules?: GameCsRules;
};
type Gesture = {
  kind: "pan" | "card" | "connect" | "connectLoser";
  id?: string;
  pointerId: number;
  start: Point;
  point: Point;
  view: View;
  moved: boolean;
};
const CARD_W = 200;
const CARD_H = 420;
const SEAT_LIST_H = 208;
/** 席の一覧の高さ（これを超えると卓の中でスクロール）。6席までは今までどおり、7席以上の種目（ポーカーの8席）は全席が収まる高さ（行 44px ＋ 間 4px）。 */
const seatListHeight = (maxSeats: number) => (maxSeats > 6 ? maxSeats * 48 - 4 : SEAT_LIST_H);
/** 卓カードの高さ。席の一覧を伸ばしたぶんだけ伸ばす（6席までは 420px のまま）。 */
export const cardHeight = (maxSeats: number) => CARD_H + seatListHeight(maxSeats) - SEAT_LIST_H;
const moreKey = (id: string, index: number) => `more:${id}:${index}`;
/** 追加の矢印の付け根（1本目＝中央の左へ、順にずらす） */
const moreX = (index: number) => CARD_W / 2 - 36 * (index + 1);
const clampZoom = (z: number) => Math.min(1.6, Math.max(0.2, z));
const translate = (p: Point) => `translate(${p.x}px, ${p.y}px)`;
function curve(from: Point, to: Point): string {
  const bend = Math.max(40, Math.abs(to.y - from.y) / 2);
  return `M ${from.x} ${from.y} C ${from.x} ${from.y - bend}, ${to.x} ${to.y + bend}, ${to.x} ${to.y}`;
}
// 敗者の矢印（ビリヤードの3位決定戦用）は、勝者の矢印と重ならないよう卓の右寄りから出す。選択のキーは "loser:卓id"。
const LOSER_X = CARD_W * 0.75;
const loserKey = (id: string) => `loser:${id}`;
export function arrowPath(from: Point, to: Point, startX = CARD_W / 2, cardH = CARD_H): string {
  return curve({ x: from.x + startX, y: from.y }, { x: to.x + CARD_W / 2, y: to.y + cardH });
}

export default function CsBracketCanvas({ draft, entrantsById, editable, onChange, renderPlayer, onZoneClick, rules }: Props) {
  const r = rules ?? MAHJONG_CS_RULES;
  const cardH = cardHeight(r.maxSeats);
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLDivElement>());
  const arrows = useRef(new Map<string, SVGPathElement>());
  const arrowHits = useRef(new Map<string, SVGPathElement>());
  const temporary = useRef<SVGPathElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastPanWheelAt = useRef(-Infinity);
  const safariStartZoom = useRef<number | null>(null);
  const suppressClickUntil = useRef(0);
  const raf = useRef<number | null>(null);
  const view = useRef<View>({ x: 0, y: 0, z: 1 });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const editingId = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const latest = useRef({ draft, editable, onChange, cardH });
  latest.current = { draft, editable, onChange, cardH };
  const markerId = `cs-arrow-${useId().replace(/:/g, "")}`;
  const names = useMemo(() => tableLabels(draft.tables, r), [draft.tables, r]);
  const automaticNames = useMemo(() => tableLabels(draft.tables.map(table => ({ ...table, name: undefined })), r), [draft.tables, r]);
  const name = (id: string) => names.get(id) ?? "卓";
  // 半荘の回数の欄は麻雀だけ（どの台を使うかは当日に主催者が指示するので、台の欄は無い）
  const hanchanRow = r.game === "mahjong";
  // 着順ごとに行き先を分ける欄も麻雀だけ
  const moreRow = r.game === "mahjong";
  // 通過人数の上限は「その卓に入る人数」（置いた人数＋矢印で入る人数）から。確定できる最少人数（minSeats）を下限にするので、
  // 人を置く前でも上限が0にならず、麻雀（4人卓・上限3）は人数に関係なく今までどおり3。
  const advanceLimit = (table: CanvasDraft["tables"][number]) =>
    maxAdvanceFor(r, Math.max(table.playerIds.length + incomingCount(draft.tables, table.id), r.minSeats), table.to === null);

  useEffect(() => {
    setConfirmDelete(current => current && draft.tables.some(table => table.id === current) ? current : null);
    setSelected(current => {
      if (!current) return null;
      const loser = current.startsWith("loser:");
      const source = draft.tables.find(table => table.id === (loser ? current.slice(6) : current));
      const target = loser ? source?.loserTo : source?.to;
      return target && draft.tables.some(table => table.id === target) ? current : null;
    });
  }, [draft.tables]);

  useEffect(() => {
    if (!editable) {
      editingId.current = null;
      setEditing(null);
    }
  }, [editable]);

  const paintView = (next: View) => {
    view.current = next;
    if (layer.current) layer.current.style.transform = `${translate(next)} scale(${next.z})`;
    if (frame.current) {
      frame.current.style.backgroundPosition = `${next.x}px ${next.y}px`;
      frame.current.style.backgroundSize = `${20 * next.z}px ${20 * next.z}px`;
    }
  };

  useEffect(() => {
    fitAll();
    const position = (id: string, active: Gesture | null): Point => {
      const table = latest.current.draft.tables.find((t) => t.id === id)!;
      if (active?.kind !== "card" || active.id !== id || !active.moved) return table;
      return { x: table.x + (active.point.x - active.start.x) / active.view.z,
        y: table.y + (active.point.y - active.start.y) / active.view.z };
    };
    const paintTables = (active: Gesture | null) => {
      const tables = latest.current.draft.tables;
      for (const table of tables) {
        const card = cards.current.get(table.id);
        if (card) card.style.transform = translate(position(table.id, active));
        if (table.to && tables.some((t) => t.id === table.to)) {
          const d = arrowPath(position(table.id, active), position(table.to, active), undefined, latest.current.cardH);
          arrows.current.get(table.id)?.setAttribute("d", d);
          arrowHits.current.get(table.id)?.setAttribute("d", d);
        }
        (table.to ? table.moreTo ?? [] : []).forEach((more, index) => {
          if (tables.some((t) => t.id === more.to)) arrows.current.get(moreKey(table.id, index))
            ?.setAttribute("d", arrowPath(position(table.id, active), position(more.to, active), moreX(index), latest.current.cardH));
        });
        if (table.loserTo && tables.some((t) => t.id === table.loserTo)) {
          const d = arrowPath(position(table.id, active), position(table.loserTo, active), LOSER_X, latest.current.cardH);
          arrows.current.get(loserKey(table.id))?.setAttribute("d", d);
          arrowHits.current.get(loserKey(table.id))?.setAttribute("d", d);
        }
      }
    };
    const tick = () => {
      raf.current = null;
      const active = gesture.current;
      if (!active?.moved) return;
      if (active.kind === "pan") {
        paintView({ ...active.view, x: active.view.x + active.point.x - active.start.x,
          y: active.view.y + active.point.y - active.start.y });
      } else if (active.kind === "card") paintTables(active);
      else {
        const rect = frame.current!.getBoundingClientRect();
        const source = latest.current.draft.tables.find((t) => t.id === active.id);
        if (!source || !temporary.current) return;
        temporary.current.setAttribute("d", curve({ x: source.x + (active.kind === "connectLoser" ? LOSER_X : CARD_W / 2), y: source.y }, {
          x: (active.point.x - rect.left - view.current.x) / view.current.z,
          y: (active.point.y - rect.top - view.current.y) / view.current.z,
        }));
      }
    };
    const cleanup = () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      gesture.current = null;
      safariStartZoom.current = null;
      for (const path of arrowHits.current.values()) path.style.pointerEvents = latest.current.editable ? "stroke" : "none";
      temporary.current?.setAttribute("d", "");
      paintTables(null);
    };
    const onMove = (event: PointerEvent) => {
      const active = gesture.current;
      if (!active || active.pointerId !== event.pointerId) return;
      if (event.pointerType === "mouse" && event.buttons === 0) return cleanup();
      if (active.kind !== "pan" && !latest.current.editable) return cleanup();
      active.point = { x: event.clientX, y: event.clientY };
      if (!active.moved && Math.hypot(active.point.x - active.start.x, active.point.y - active.start.y) < 6) return;
      active.moved = true;
      event.preventDefault();
      if (raf.current === null) raf.current = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      const active = gesture.current;
      if (!active || active.pointerId !== event.pointerId) return;
      active.point = { x: event.clientX, y: event.clientY };
      const { draft: current, editable: canEdit, onChange: change } = latest.current;
      if (active.moved && active.kind !== "pan") suppressClickUntil.current = Date.now() + 300;
      if (active.moved && (canEdit || active.kind === "pan")) {
        if (active.kind === "pan") tick();
        else if (active.kind === "card" && current.tables.some((t) => t.id === active.id)) {
          const point = position(active.id!, active);
          change(moveTable(current, active.id!, point.x, point.y));
        } else if (active.kind === "connect" || active.kind === "connectLoser") {
          const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-table]");
          const id = target?.getAttribute("data-table");
          if (id && id !== active.id && frame.current?.contains(target!)) {
            change((active.kind === "connect" ? connect : connectLoser)(current, active.id!, id));
          }
        }
      }
      cleanup();
    };
    const onCancel = (event: PointerEvent) => {
      if (gesture.current?.pointerId === event.pointerId) cleanup();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      // Safari のピンチ中は gesture イベント側だけで拡大縮小する（二重にかけない）。
      // Safari はピンチの ctrl+wheel より前に gesturestart を発火する前提。
      if (gesture.current || safariStartZoom.current !== null) return;
      const rect = frame.current!.getBoundingClientRect();
      const old = view.current;
      const now = performance.now();
      const kind = !event.ctrlKey && !event.metaKey && now - lastPanWheelAt.current <= 150
        ? "pan" : classifyWheel(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      if (kind === "pan") {
        lastPanWheelAt.current = now;
        const unitX = event.deltaMode === 2 ? rect.width : unit;
        paintView({ ...old, x: old.x - event.deltaX * unitX, y: old.y - event.deltaY * unit });
        return;
      }
      const rawDelta = event.deltaY * unit;
      const delta = kind === "zoom-pinch" ? Math.max(-25, Math.min(25, rawDelta)) : rawDelta;
      const z = clampZoom(old.z * Math.exp(-delta * (kind === "zoom-pinch" ? 0.01 : 0.001)));
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      paintView({ z, x: x - (x - old.x) * z / old.z, y: y - (y - old.y) * z / old.z });
    };
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      safariStartZoom.current = gesture.current ? null : view.current.z;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      if (gesture.current || safariStartZoom.current === null) return;
      const { scale, clientX, clientY } = event as Event & { scale: number; clientX: number; clientY: number };
      const rect = frame.current!.getBoundingClientRect();
      const old = view.current;
      const z = clampZoom(safariStartZoom.current * scale);
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      paintView({ z, x: x - (x - old.x) * z / old.z, y: y - (y - old.y) * z / old.z });
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      safariStartZoom.current = null;
    };
    const element = frame.current!;
    element.addEventListener("gesturestart", onGestureStart, { passive: false });
    element.addEventListener("gesturechange", onGestureChange, { passive: false });
    element.addEventListener("gestureend", onGestureEnd, { passive: false });
    element.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", cleanup);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("gesturestart", onGestureStart);
      element.removeEventListener("gesturechange", onGestureChange);
      element.removeEventListener("gestureend", onGestureEnd);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", cleanup);
      safariStartZoom.current = null;
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, []);

  function start(event: ReactPointerEvent, kind: Gesture["kind"], id?: string) {
    if (event.button !== 0 || event.isPrimary === false || gesture.current || (kind !== "pan" && !editable)) return;
    event.preventDefault();
    event.stopPropagation();
    frame.current?.focus({ preventScroll: true });
    setSelected(null);
    const point = { x: event.clientX, y: event.clientY };
    if (kind === "connect" || kind === "connectLoser") for (const path of arrowHits.current.values()) path.style.pointerEvents = "none";
    gesture.current = { kind, id, pointerId: event.pointerId, start: point, point, view: { ...view.current }, moved: false };
  }
  function finishName(value?: string) {
    const id = editingId.current;
    editingId.current = null;
    setEditing(null);
    if (id && value !== undefined && latest.current.editable) {
      const table = latest.current.draft.tables.find(table => table.id === id);
      if (table && value.trim() !== (table.name ?? "")) {
        latest.current.onChange(renameTable(latest.current.draft, id, value));
      }
    }
  }
  function deleteArrow() {
    if (!editable || !selected) return;
    if (selected.startsWith("loser:")) {
      const id = selected.slice(6);
      if (draft.tables.find((table) => table.id === id)?.loserTo) onChange(disconnectLoser(draft, id));
    } else if (draft.tables.find((table) => table.id === selected)?.to) onChange(disconnect(draft, selected));
    setSelected(null);
  }
  function fitAll() {
    const rect = frame.current!.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!draft.tables.length) return paintView({ x: 0, y: 0, z: 1 });
    const left = Math.min(...draft.tables.map((t) => t.x));
    const top = Math.min(...draft.tables.map((t) => t.y));
    const right = Math.max(...draft.tables.map((t) => t.x + CARD_W));
    const bottom = Math.max(...draft.tables.map((t) => t.y + cardH));
    const z = Math.min(1, clampZoom(Math.min((rect.width - 64) / (right - left), (rect.height - 64) / (bottom - top))));
    paintView({ z, x: rect.width / 2 - (left + right) * z / 2, y: rect.height / 2 - (top + bottom) * z / 2 });
  }
  function zoom(factor: number) {
    if (gesture.current) return;
    const rect = frame.current!.getBoundingClientRect();
    const old = view.current;
    const z = clampZoom(old.z * factor);
    paintView({ z, x: rect.width / 2 - (rect.width / 2 - old.x) * z / old.z,
      y: rect.height / 2 - (rect.height / 2 - old.y) * z / old.z });
  }
  function createTable() {
    const rect = frame.current!.getBoundingClientRect();
    const { x, y, z } = view.current;
    const suffix = globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10).padEnd(8, "0");
    const at = nextTablePosition(draft.tables, { x: (rect.width / 2 - x) / z - CARD_W / 2, y: (rect.height / 2 - y) / z - cardH / 2 }, CARD_W, cardH);
    onChange(addTable(draft, `t_${suffix}`, at.x, at.y, 1));
    // 右隣が画面の外なら、置いた卓が見えるように画面を寄せる（拡大率は変えない）
    const left = x + at.x * z;
    const top = y + at.y * z;
    if (left < 0 || top < 0 || left + CARD_W * z > rect.width || top + cardH * z > rect.height) {
      paintView({ z, x: rect.width / 2 - (at.x + CARD_W / 2) * z, y: rect.height / 2 - (at.y + cardH / 2) * z });
    }
  }
  const buttonClass = "rounded-lg border border-[color:var(--eb-line)] bg-white px-3 py-2 text-xs font-bold";
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {editable && <button type="button" className={buttonClass} onClick={createTable}>卓を追加</button>}
        <button type="button" className={buttonClass} onClick={fitAll}>全体を表示</button>
        <button type="button" className={buttonClass} aria-label="拡大" onClick={() => zoom(1.2)}>＋</button>
        <button type="button" className={buttonClass} aria-label="縮小" onClick={() => zoom(1 / 1.2)}>−</button>
      </div>
      {editable && confirmDelete && <div role="alert" className="space-y-2 rounded border bg-white p-3 text-sm">
        <p>配置済みの席があります。この卓を削除しますか？</p>
        <button type="button" className={buttonClass} onClick={() => { onChange(removeTable(draft, confirmDelete)); setConfirmDelete(null); }}>削除する</button>
        <button type="button" className={buttonClass} onClick={() => setConfirmDelete(null)}>キャンセル</button>
      </div>}
      <div ref={frame} role="region" aria-label="組み合わせキャンバス" tabIndex={0}
        className="relative overflow-hidden rounded-xl border border-[color:var(--eb-line)] bg-slate-50 outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        style={{ height: "max(560px, calc(100vh - 160px))", touchAction: "none", backgroundImage: "radial-gradient(#cbd5e1 1px, transparent 1px)", backgroundSize: "20px 20px" }}
        onPointerDown={(event) => {
          if ((event.target as Element).closest('[role="button"], button, input')
            || (editable && (event.target as Element).closest("[data-table]"))) return;
          start(event, "pan");
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || !editable) return;
          if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); deleteArrow(); }
        }}>
        <div ref={layer} className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `${translate(view.current)} scale(${view.current.z})` }}>
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
            <defs><marker id={markerId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--eb-green, #059669)" />
            </marker></defs>
            {draft.tables.map((table) => {
              const target = draft.tables.find((t) => t.id === table.to);
              return target && <g key={table.id}><path ref={(node) => { if (node) arrows.current.set(table.id, node); else arrows.current.delete(table.id); }}
                d={arrowPath(table, target, undefined, cardH)} fill="none" stroke="var(--eb-green, #059669)"
                strokeWidth={editable && selected === table.id ? 5 : 3} markerEnd={`url(#${markerId})`}
                style={{ pointerEvents: "none" }} />
                <path ref={(node) => { if (node) arrowHits.current.set(table.id, node); else arrowHits.current.delete(table.id); }}
                d={arrowPath(table, target, undefined, cardH)} fill="none" stroke="transparent" strokeWidth={16} vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: editable ? "stroke" : "none", cursor: editable ? "pointer" : undefined }}
                role={editable ? "button" : undefined} tabIndex={editable ? 0 : undefined}
                aria-label={`${name(table.id)}→${name(target.id)}の矢印`}
                onClick={() => { if (editable) { setSelected(table.id); frame.current?.focus({ preventScroll: true }); } }}
                onKeyDown={(event) => {
                  if (editable && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault(); setSelected(table.id); frame.current?.focus({ preventScroll: true });
                  }
                }} /></g>;
            })}
            {/* 追加の矢印（着順ごとの行き先）。付け外しは卓カードの「行き先」の欄で行う */}
            {draft.tables.flatMap((table) => (table.to ? table.moreTo ?? [] : []).map((more, index) => {
              const target = draft.tables.find((t) => t.id === more.to);
              const key = moreKey(table.id, index);
              return target && <path key={key} ref={(node) => { if (node) arrows.current.set(key, node); else arrows.current.delete(key); }}
                d={arrowPath(table, target, moreX(index), cardH)} fill="none" stroke="var(--eb-green, #059669)" strokeWidth={3}
                markerEnd={`url(#${markerId})`} style={{ pointerEvents: "none" }} />;
            }))}
            {r.loserArrow && <defs><marker id={`${markerId}-loser`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
            </marker></defs>}
            {r.loserArrow && draft.tables.map((table) => {
              const target = draft.tables.find((t) => t.id === table.loserTo);
              const key = loserKey(table.id);
              return target && <g key={key}><path ref={(node) => { if (node) arrows.current.set(key, node); else arrows.current.delete(key); }}
                d={arrowPath(table, target, LOSER_X, cardH)} fill="none" stroke="#64748b" strokeDasharray="8 6"
                strokeWidth={editable && selected === key ? 5 : 3} markerEnd={`url(#${markerId}-loser)`}
                style={{ pointerEvents: "none" }} />
                <path ref={(node) => { if (node) arrowHits.current.set(key, node); else arrowHits.current.delete(key); }}
                d={arrowPath(table, target, LOSER_X, cardH)} fill="none" stroke="transparent" strokeWidth={16} vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: editable ? "stroke" : "none", cursor: editable ? "pointer" : undefined }}
                role={editable ? "button" : undefined} tabIndex={editable ? 0 : undefined}
                aria-label={`${name(table.id)}→${name(target.id)}の敗者の矢印`}
                onClick={() => { if (editable) { setSelected(key); frame.current?.focus({ preventScroll: true }); } }}
                onKeyDown={(event) => {
                  if (editable && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault(); setSelected(key); frame.current?.focus({ preventScroll: true });
                  }
                }} /></g>;
            })}
            <path ref={temporary} fill="none" stroke="var(--eb-green, #059669)" strokeWidth="3" strokeDasharray="6 4" markerEnd={`url(#${markerId})`} />
          </svg>
          {draft.tables.map((table) => <div key={table.id} data-table={table.id}
            ref={(node) => { if (node) cards.current.set(table.id, node); else cards.current.delete(table.id); }}
            className="absolute left-0 top-0 rounded-xl border border-[color:var(--eb-line)] bg-white shadow-sm"
            style={{ width: CARD_W, height: cardH, overflow: "hidden", transform: translate(table), borderColor: openSeats(draft.tables, table.id, r.maxSeats) < 0 ? "#dc2626" : undefined }}
            onClick={(event) => {
              if (editable && Date.now() >= suppressClickUntil.current
                && !(event.target as Element).closest("h3, button")) onZoneClick?.(`seat:${table.id}`);
            }}>
            {editable && <button type="button" aria-label={`${name(table.id)}から矢印を引く`}
              className="absolute top-0 left-1/2 z-10 h-4 w-4 -translate-x-1/2 cursor-crosshair rounded-full border-2 border-white bg-emerald-600 ring-1 ring-emerald-700"
              onPointerDown={(event) => start(event, "connect", table.id)} />}
            {editable && r.loserArrow && <button type="button" aria-label={`${name(table.id)}から敗者の矢印を引く`} title="敗者の行き先（3位決定戦）"
              className="absolute top-0 left-3/4 z-10 h-4 w-4 -translate-x-1/2 cursor-crosshair rounded-full border-2 border-dashed border-white bg-slate-500 ring-1 ring-slate-600"
              onPointerDown={(event) => start(event, "connectLoser", table.id)} />}
            <h3 aria-label={editable && editing !== table.id ? `${name(table.id)}を移動` : undefined}
              className={`rounded-t-xl bg-emerald-50 px-3 ${hanchanRow ? "pt-3 pb-1" : "py-3"} text-sm font-bold ${editing !== table.id ? "select-none" : ""} ${editable ? "cursor-grab" : ""}`}
              onPointerDown={editable && editing !== table.id ? (event) => start(event, "card", table.id) : undefined}
              onDoubleClick={() => {
                if (!editable || editing === table.id) return;
                editingId.current = table.id;
                setEditing(table.id);
              }}>
              {editable && editing === table.id ? <input ref={node => node?.focus({ preventScroll: true })} type="text" maxLength={20} aria-label="卓名を編集"
                className="w-full select-text rounded border border-[color:var(--eb-line)] bg-white px-1 text-sm"
                defaultValue={table.name ?? ""}
                placeholder={automaticNames.get(table.id) ?? "卓"}
                onPointerDown={event => event.stopPropagation()}
                onBlur={event => finishName(event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.preventDefault();
                    finishName(event.key === "Enter" ? event.currentTarget.value : undefined);
                  }
                }} /> : name(table.id)}
            </h3>
            {hanchanRow && (
              // カードの高さ（420px）は変えない。見出しの下を 8px・本体の上を 4px 詰めて、この行（欄 24px＋下 4px＝28px）を足している
              <label className="flex items-center gap-1 bg-emerald-50 px-3 pb-1 text-xs" onClick={event => event.stopPropagation()}>
                <span>半荘</span>
                {editable ? <input key={table.hanchanCount ?? 1} type="number" inputMode="numeric" min={1} max={HANCHAN_MAX} step={1}
                  aria-label={`${name(table.id)}の半荘の回数`}
                  className="h-6 w-14 rounded border border-[color:var(--eb-line)] bg-white px-1"
                  defaultValue={table.hanchanCount ?? 1}
                  onPointerDown={event => event.stopPropagation()}
                  onDoubleClick={event => event.stopPropagation()}
                  onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={event => {
                    // 1〜HANCHAN_MAX の整数だけ受け付ける。それ以外は元の値に戻す
                    const text = event.currentTarget.value;
                    const count = /^\d+$/.test(text) ? Number(text) : NaN;
                    if (count >= 1 && count <= HANCHAN_MAX) { if (count !== (table.hanchanCount ?? 1)) onChange(setTableHanchan(draft, table.id, count)); }
                    else event.currentTarget.value = String(table.hanchanCount ?? 1);
                  }} /> : <span className="font-bold">{table.hanchanCount ?? 1}</span>}
                <span>回</span>
              </label>
            )}
            <div className={`space-y-3 text-xs ${hanchanRow ? "px-3 pb-3 pt-2" : "p-3"}`}>
              <div className="flex items-center justify-between gap-1">
                <span>{table.to === null ? `表彰 ${table.advanceCount}名` : `勝ち抜け ${table.advanceCount}名`}</span>
                {editable && <div className="flex gap-1">
                  <button type="button" className="h-7 w-7 rounded border disabled:opacity-30" aria-label="勝ち抜けを減らす" disabled={table.advanceCount <= 1}
                    onClick={() => onChange(setTableAdvance(draft, table.id, table.advanceCount - 1))}>−</button>
                  <button type="button" className="h-7 w-7 rounded border disabled:opacity-30" aria-label="勝ち抜けを増やす" disabled={table.advanceCount >= advanceLimit(table)}
                    onClick={() => onChange(setTableAdvance(draft, table.id, table.advanceCount + 1))}>＋</button>
                  <button type="button" className="h-7 w-7 rounded border text-red-700" aria-label={`${name(table.id)}を削除`}
                    onClick={() => {
                      if (table.playerIds.length || incomingCount(draft.tables, table.id)) setConfirmDelete(table.id);
                      else onChange(removeTable(draft, table.id));
                    }}>×</button>
                </div>}
              </div>
              <dl className="flex justify-between gap-1 text-center">
                {[["入ってくる人数", incomingCount(draft.tables, table.id)], ["直接", table.playerIds.length], ["空席", openSeats(draft.tables, table.id, r.maxSeats)]].map(([label, count]) =>
                  <div key={label}><dt className="text-[10px] text-slate-500">{label}</dt><dd aria-label={String(label)} className="mt-1 font-bold">{count}</dd></div>)}
              </dl>
              <div data-seat-list className="space-y-1 overflow-y-auto" style={{ maxHeight: seatListHeight(r.maxSeats) }}>
                {moreRow && table.to !== null && (() => {
                  // 着順ごとに行き先を分ける（麻雀だけ）。1本目は上の矢印、ここは2本目・3本目。席の一覧の中に置いてカードの高さを変えない
                  const arrows = arrowsOf(table);
                  const more = table.moreTo ?? [];
                  const rank = (a: { from: number; count: number }) => (a.count > 1 ? `${a.from}〜${a.from + a.count - 1}位` : `${a.from}位`);
                  const taken = new Set([table.id, table.to, ...more.map(a => a.to)]);
                  const free = draft.tables.filter(t => !taken.has(t.id));
                  if (!editable && more.length === 0) return null;
                  // 上流の卓（この卓へ矢印が届く卓）は行き先に選ぶと輪になるので、候補の後ろへ回す
                  const reaches = (from: string, seen = new Set<string>()): boolean => from === table.id || (!seen.has(from) && (seen.add(from),
                    arrowsOf(draft.tables.find(t => t.id === from) ?? table).some(a => a.to !== from && reaches(a.to, seen))));
                  free.sort((a, b) => Number(reaches(a.id)) - Number(reaches(b.id)));
                  // 追加の行き先が無い間は、追加のボタンだけを出す（席の一覧をできるだけ隠さない）
                  if (more.length === 0) return free.length > 0 && totalAdvance(table) < 3 ? <button type="button"
                    className="h-6 w-full rounded border border-dashed bg-white" onClick={event => { event.stopPropagation(); onChange(setMoreTo(draft, table.id, [{ to: free[0].id, count: 1 }])); }}>＋行き先を追加</button> : null;
                  return <div className="space-y-1 rounded border border-emerald-200 bg-emerald-50/60 p-1" onClick={event => event.stopPropagation()}>
                    <p>{rank(arrows[0])} → {name(table.to)}</p>
                    {more.map((a, index) => <div key={index} className="flex items-center gap-1">
                      <span className="shrink-0">{rank(arrows[index + 1])} →</span>
                      {editable ? <>
                        <select aria-label={`${name(table.id)}の行き先${index + 2}`} className="h-6 min-w-0 flex-1 rounded border bg-white"
                          value={a.to} onPointerDown={event => event.stopPropagation()}
                          onChange={event => onChange(setMoreTo(draft, table.id, more.map((m, i) => (i === index ? { ...m, to: event.currentTarget.value } : m))))}>
                          {[...draft.tables.filter(t => t.id === a.to), ...free].map(t => <option key={t.id} value={t.id}>{name(t.id)}</option>)}
                        </select>
                        <select aria-label={`${name(table.id)}の行き先${index + 2}の人数`} className="h-6 shrink-0 rounded border bg-white"
                          value={a.count} onPointerDown={event => event.stopPropagation()}
                          onChange={event => onChange(setMoreTo(draft, table.id, more.map((m, i) => (i === index ? { ...m, count: Number(event.currentTarget.value) } : m))))}>
                          {[1, 2].map(n => <option key={n} value={n}>{n}名</option>)}
                        </select>
                        <button type="button" className="h-6 w-5 shrink-0 text-red-700" aria-label={`${name(table.id)}の行き先${index + 2}を消す`}
                          onClick={() => onChange(setMoreTo(draft, table.id, more.filter((_, i) => i !== index)))}>×</button>
                      </> : <span>{name(a.to)}</span>}
                    </div>)}
                    {editable && more.length < MORE_TO_MAX && totalAdvance(table) < 3 && free.length > 0 && <button type="button"
                      className="h-6 w-full rounded border border-dashed bg-white"
                      onClick={() => onChange(setMoreTo(draft, table.id, [...more, { to: free[0].id, count: 1 }]))}>＋行き先を追加</button>}
                    {totalAdvance(table) > 3 && <p className="text-red-700">勝ち抜けは合計3名までです</p>}
                  </div>;
                })()}
                {draft.tables.slice().sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
                  .flatMap(source => arrowsOf(source).filter(arrow => arrow.to === table.id)
                    .flatMap(arrow => Array.from({ length: arrow.count }, (_, index) =>
                      <div data-seat-row key={`${source.id}:${arrow.from + index}`} className="flex h-11 items-center rounded border bg-emerald-50 px-2">
                        {names.get(source.id)} {r.report === "winner" ? "勝者" : `${arrow.from + index}位`}
                      </div>)))}
                {draft.tables.filter(source => source.loserTo === table.id)
                  .sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
                  .map(source => <div data-seat-row key={`loser:${source.id}`} className="flex h-11 items-center rounded border border-dashed bg-slate-50 px-2">
                    {names.get(source.id)} 敗者
                  </div>)}
                {table.playerIds.map(id => <div data-seat-row key={id} className="flex min-h-11 items-center gap-1">
                  <div className="min-w-0 flex-1">{editable && renderPlayer ? renderPlayer(id, table.id) : <span>
                    {entrantsById.get(id)?.displayName ?? id}{draft.seedUserIds.includes(id) && <span className="ml-1">S</span>}
                  </span>}</div>
                  {editable && <button type="button" className="h-11 w-6 shrink-0" aria-label={`${entrantsById.get(id)?.displayName ?? id}を外す`}
                    onClick={() => onChange(removePlayer(draft, id))}>×</button>}
                </div>)}
                {Array.from({ length: Math.max(0, openSeats(draft.tables, table.id, r.maxSeats)) }, (_, index) =>
                  <div data-seat-row key={`empty:${index}`} data-zone={`seat:${table.id}`} role={editable ? "button" : undefined}
                    tabIndex={editable ? 0 : undefined} aria-label={`${name(table.id)} 空席${index + 1}`}
                    onKeyDown={event => { if (editable && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault(); onZoneClick?.(`seat:${table.id}`);
                    } }} className="flex h-11 items-center rounded border border-dashed px-2 text-slate-500">空席</div>)}
              </div>
              {openSeats(draft.tables, table.id, r.maxSeats) < 0 && <p className="text-red-700">席が足りません</p>}

            </div>
            {editable && ((selected === table.id && table.to) || (selected === loserKey(table.id) && table.loserTo)) && <button type="button" aria-label="矢印を消す" onClick={deleteArrow}
              className="absolute right-1 top-1 h-8 w-8 rounded-full border bg-white text-red-700 shadow-sm">×</button>}
          </div>)}
        </div>
      </div>
    </div>
  );
}
