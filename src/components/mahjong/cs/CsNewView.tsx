"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/ui/LineContact";
import { Button } from "@/components/ui/eb";
import type { CsGame, GameCsRules } from "@/lib/gameCsRules";
import { buildCsSchedule, type CsSchedule, type CsScheduleItem } from "@/lib/csSchedule";
import { advanceText, byRank, isDone, matchOps, nextRoundOf, passCountOf, podiumSlots, type MatchOps } from "./matchOps";
import { AbsentConfirmSheet, MEDAL, MatchActions, PlayerRow, absentRowAction, fmtPoints } from "./MatchParts";
import { BAND_FRAME, DART_TIP, Dart, FINAL_BG, FINAL_GOLD, GAME_COLOR, GOLD_ON_DARK, GameMark, Laurel, Trophy } from "./CsArt";
import type { PubCsEvent, PubCsMatch, PubCsPlayer, PubCsRound } from "./types";

/**
 * 利用者のCS画面（新しいデザイン）。大会の画面（順番つきのトーナメント表・選手）と、試合の画面を同じページの中で切り替える。
 * - 取得・送信・申告シートは MahjongCsView のまま。ここは表示と、どの試合を開いているかだけを持つ。
 * - 操作の判定は matchOps、案内とボタンは MatchActions（今の卓カードと同じもの）。ここに条件を書き足さない。
 * - 順番（第n試合）は目安の表示だけで、申告できるかどうかには使わない。
 */

export interface CsNewViewProps {
  event: PubCsEvent;
  game: CsGame;
  rules: GameCsRules;
  demo: boolean;
  busy: boolean;
  /** 開催日の表示（「12月20日（土）」） */
  dateLabel: string;
  /** 自分の未確定の卓（欠席で確定した卓も、やり直せる間は含む） */
  myMatchId: string | undefined;
  /** 決勝（と3位決定戦）が確定した */
  finished: boolean;
  podium: PubCsPlayer[];
  places: number;
  /** 表彰に入った本人の順位 */
  myPlace: number | undefined;
  /** 画面に残すエラー文と「来ていた」申請のお知らせ（大会・試合のどちらの画面にも出す） */
  notices: React.ReactNode;
  onInput: (match: PubCsMatch) => void;
  onAbsent: (match: PubCsMatch, targetIndex: number, absent: boolean) => void | Promise<void>;
  onRedoRequest: (match: PubCsMatch) => void | Promise<void>;
}

type Entry = { match: PubCsMatch; round: PubCsRound; next: PubCsRound | undefined; item: CsScheduleItem };

const INK = "#17231D";
const MUTED = "#54645C";
const serif = { fontFamily: "'Noto Serif JP', serif" };

export function CsNewView(props: CsNewViewProps) {
  const { event, game, rules, demo, busy, myMatchId } = props;
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<"bracket" | "players">("bracket");
  const rootRef = useRef<HTMLDivElement>(null);
  const backTo = useRef<string | null>(null);

  const schedule = useMemo(() => buildCsSchedule(event.rounds), [event.rounds]);
  const entries: Entry[] = event.rounds.flatMap((round, i) => round.matches.map((match) => (
    { match, round, next: nextRoundOf(event.rounds, i), item: schedule.byId.get(match.matchId)! })));
  const running = event.status === "running";
  const opsOf = (e: Entry) => matchOps({ match: e.match, round: e.round, next: e.next, manual: true, rules, running, own: e.match.matchId === myMatchId });
  const open = openId == null ? undefined : entries.find((e) => e.match.matchId === openId);

  // 見ていた試合が無くなったら（組み直し）大会へ戻す
  useEffect(() => { if (openId != null && !open) setOpenId(null); }, [openId, open]);
  // 試合をひらいたら先頭へ、大会へ戻ったら見ていた試合の位置へ（自動更新では動かさない。jsdom には scrollIntoView が無い）
  const shownId = useRef(openId);
  useEffect(() => {
    if (shownId.current === openId) return; // CSタブを開いただけのときは動かさない
    shownId.current = openId;
    const tile = openId == null && backTo.current ? document.getElementById(`cs-match-${backTo.current}`) : null;
    backTo.current = null;
    if (tile) tile.scrollIntoView?.({ block: "center" });
    else rootRef.current?.scrollIntoView?.({ block: "start" });
  }, [openId]);

  // 一覧の札からひらいたときだけ、戻ったときにその札の位置へ戻す（「あなたの卓」や「次の試合」のボタンからは先頭へ）
  const fromTile = useRef(false);
  const openMatch = (id: string, tile = false) => { fromTile.current = tile; setOpenId(id); };
  const reportLabel = `${rules.scoreLabel === "チップ" ? "チップ" : "点数"}を入れる`;
  const mine = entries.find((e) => e.match.matchId === myMatchId);
  // ひらいている試合が確定したあと、自分の次の試合への入口（自動では移動しない。席待ちの間も出す）
  const nextMine = open && mine && mine !== open && isDone(open.match) && !isDone(mine.match) ? mine : undefined;
  // 自分の次の試合があるときは、戻った先は先頭（「あなたの卓」が見える位置）
  const back = () => { backTo.current = fromTile.current && !nextMine ? openId : null; setOpenId(null); };
  const actions = (e: Entry, ops: MatchOps, gold = false) => (
    <MatchActions ops={ops} match={e.match} rules={rules} mine={e.match.matchId === myMatchId} demo={demo} busy={busy} reportLabel={reportLabel} gold={gold}
      onInput={() => props.onInput(e.match)} onRedoRequest={() => props.onRedoRequest(e.match)} />
  );

  return (
    <div ref={rootRef} className="flex min-w-0 max-w-full scroll-mt-4 flex-col gap-4">
      {open ? (
        <MatchScreen key={open.match.matchId} entry={open} ops={opsOf(open)} schedule={schedule} game={game} rules={rules} busy={busy}
          notices={props.notices} actions={actions(open, opsOf(open), open.item.final)} onBack={back}
          nextMine={nextMine && { title: nextMine.item.title, onOpen: () => openMatch(nextMine.match.matchId) }}
          onAbsent={(index, absent) => props.onAbsent(open.match, index, absent)} />
      ) : (
        <>
          {props.finished && <Champion {...props} />}
          <header className="flex items-center gap-3">
            <GameMark game={game} />
            <div className="min-w-0">
              <h2 className="break-words text-[22px] font-bold leading-tight max-[360px]:text-[20px]" style={{ color: INK }}>{event.name}</h2>
              <p className="text-[15px]" style={{ color: MUTED }}>{props.dateLabel}・{event.confirmedCount}人</p>
            </div>
          </header>
          {entries.some((e) => e.match.players.some((p) => p.seed)) && (
            <p className="-mt-2 text-[15px]" style={{ color: MUTED }}>S＝シード（予選免除）</p>
          )}
          {props.notices}
          <div role="tablist" aria-label="見るもの" className="flex gap-1 rounded-2xl bg-[#DEE7E2] p-1">
            {([["bracket", "トーナメント表"], ["players", `選手 ${countPlayers(entries)}`]] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className="h-12 min-w-0 flex-1 rounded-xl text-[16px] font-bold max-[360px]:text-[15px]"
                style={tab === key ? { background: "#fff", color: INK } : { color: MUTED }}>
                {label}
              </button>
            ))}
          </div>
          <YourCard entries={entries} mine={mine} ops={mine ? opsOf(mine) : undefined} schedule={schedule} rules={rules} finished={props.finished}
            hasPlace={props.myPlace != null} actions={mine ? actions(mine, opsOf(mine)) : null} onOpen={(id) => openMatch(id)} />
          {tab === "bracket"
            ? <Bracket entries={entries} event={event} schedule={schedule} game={game} rules={rules} opsOf={opsOf} onOpen={(id) => openMatch(id, true)} />
            : <Players entries={entries} />}
        </>
      )}
    </div>
  );
}

/** 匿名キーでのみ集約する。旧DTOは同名別人を消さないよう集約しない。 */
const playerKey = (p: PubCsPlayer) => p.playerKey ?? p;
const countPlayers = (entries: Entry[]) => new Set(entries.flatMap((e) => e.match.players.map(playerKey))).size;

/** 申告ずみの人数（欠席の人は数えない）。追加勝負の途中は、見ている人と同じ組の人のぶんしか分からない。 */
function progress(match: PubCsMatch, ops: MatchOps) {
  // 追加勝負は他組の申告状態を公開しないため、全体進捗を数えない。
  const present = ops.tiebreak ? [] : match.players.filter((p) => !p.absent);
  const waiting = present.filter((p) => !ops.reported(p));
  return { total: present.length, reported: present.length - waiting.length, waiting };
}

/** 一覧に出す状態の文字（色だけで伝えない）。 */
function statusText(e: Entry, ops: MatchOps, rules: GameCsRules, schedule: CsSchedule, nextId: string | undefined) {
  if (ops.done) return "確定";
  if (ops.tiebreak) return `同点・${rules.tiebreakLabel}`;
  const { reported, total } = progress(e.match, ops);
  if (ops.pendingSeats.length === 0 && reported > 0) return `対戦中 ${reported}/${total}`;
  if (e.match.matchId === nextId) return "次の試合";
  if (ops.final) return ops.advance;
  const dest = schedule.destOf(e.match.matchId);
  return `→ ${dest ?? e.next?.label ?? ""}へ`;
}

/** 最初の未確定で、席が全部決まっている試合。 */
function nextMatchId(entries: Entry[], rules: GameCsRules) {
  return entries.find((e) => !isDone(e.match) && (e.match.pendingSeats ?? []).length === 0 && e.match.players.length >= rules.minSeats)?.match.matchId;
}

function YourCard({ entries, mine, ops, schedule, rules, finished, hasPlace, actions, onOpen }: {
  entries: Entry[]; mine: Entry | undefined; ops: MatchOps | undefined; schedule: CsSchedule; rules: GameCsRules;
  finished: boolean; hasPlace: boolean; actions: React.ReactNode; onOpen: (id: string) => void;
}) {
  if (!mine || !ops) {
    // 参加していない人には出さない。表彰に入った人は上の「あなたの結果」に出ている
    const last = [...entries].reverse().find((e) => e.match.players.some((p) => p.isMe));
    const me = last?.match.players.find((p) => p.isMe);
    if (!last || !me || !isDone(last.match) || hasPlace) return null;
    return (
      <section aria-label="あなたの卓" className="rounded-[18px] border-2 border-[color:var(--eb-line)] bg-white px-4 py-3">
        <p className="text-[18px] font-bold" style={{ color: INK }}>{last.round.label}で終わりました（{me.absent ? "欠席" : `${me.rank ?? "—"}位`}）</p>
        <p className="text-[15px]" style={{ color: MUTED }}>{finished ? "おつかれさまでした。" : "おつかれさまでした。このあとの試合は下の表で見られます。"}</p>
      </section>
    );
  }
  const { item, match } = mine;
  const before = entries.filter((e) => e.item.no < item.no && !isDone(e.match)).length;
  const { reported } = progress(match, ops);
  const sub = ops.done ? "欠席で確定しています"
    : ops.pendingSeats.length > 0 ? (item.final ? "決勝に進みました。相手が決まるのを待っています" : "相手が決まるのを待っています")
    : ops.tiebreak ? `同点のため${rules.game === "mahjong" ? "着順を決めます" : `${rules.tiebreakLabel}です`}`
    : reported > 0 ? "いま対戦中です"
    : before === 0 ? (item.no === 1 ? "最初の試合です" : "次の試合です") : `前に${before}試合あります`;
  // 来ていない人がいて自分が欠席にできるときは、試合の画面でできることを知らせる（欠席の操作は選手の行にある）
  const canMarkSomeone = match.players.some((p) => ops.absentAction(p) === "mark");
  return (
    <section aria-label="あなたの卓" className="rounded-[18px] border-2 px-[14px] py-3" style={{ background: "#FBF0D2", borderColor: FINAL_GOLD }}>
      <div className="flex items-center gap-3">
        <span className="flex h-14 min-w-[64px] shrink-0 items-center justify-center rounded-[14px] px-2 text-[20px] font-bold"
          style={item.final ? { background: FINAL_BG, color: GOLD_ON_DARK, border: `3px solid ${FINAL_GOLD}` } : { background: GAME_COLOR[rules.game], color: "#fff" }}>
          {item.final ? "決勝" : `第${item.no}`}
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-[18px] font-bold leading-snug" style={{ color: INK }}>あなたは{item.title}</p>
          <p className="text-[15px]" style={{ color: "#5E4A14" }}>{sub}</p>
        </div>
      </div>
      {actions}
      {canMarkSomeone && <p className="mt-3 text-[15px]" style={{ color: "#5E4A14" }}>来ていない人がいるときは、「試合をひらく」から欠席にできます。</p>}
      <Button variant="ghost" className="mt-3" onClick={() => onOpen(match.matchId)}>試合をひらく</Button>
    </section>
  );
}

function Bracket({ entries, event, schedule, game, rules, opsOf, onOpen }: {
  entries: Entry[]; event: PubCsEvent; schedule: CsSchedule; game: CsGame; rules: GameCsRules;
  opsOf: (e: Entry) => MatchOps; onOpen: (id: string) => void;
}) {
  const nextId = nextMatchId(entries, rules);
  return (
    <div className="relative flex flex-col gap-3">
      <div aria-hidden="true" className="absolute bottom-8 left-[14.5px] top-12 w-[3px] bg-[#C3D0CA]" />
      {event.rounds.map((round, ri) => {
        const inRound = entries.filter((e) => e.round === round);
        const counts = inRound.map((e) => passCountOf(e.match, round, true));
        const uniform = counts.length > 0 && counts.every((c) => c === counts[0]);
        return (
          <div key={ri} className="flex flex-col gap-3">
            {round.type !== "final" && (
              <h3 className="flex flex-wrap items-baseline gap-x-2 pl-11 pt-1">
                <span className="text-[18px] font-bold" style={{ color: INK }}>{round.label}</span>
                {uniform && <span className="text-[14px]" style={{ color: MUTED }}>{advanceText(counts[0], nextRoundOf(event.rounds, ri), false)}</span>}
              </h3>
            )}
            {inRound.map((e) => {
              const ops = opsOf(e);
              const status = statusText(e, ops, rules, schedule, nextId);
              const current = !ops.done && (e.match.matchId === nextId || status.startsWith("対戦中") || ops.tiebreak);
              return (
                <div key={e.match.matchId} id={`cs-match-${e.match.matchId}`} className="relative flex items-start gap-3">
                  <span aria-hidden="true" className="relative mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-[16px] font-bold"
                    style={ops.done ? { background: "#1F7A4D", borderColor: "#1F7A4D", color: "#fff" }
                      : current ? { background: "#F0C75E", borderColor: "#B8891F", color: INK } : { background: "#fff", borderColor: "#9DB3A8", color: MUTED }}>
                    {ops.done ? "✓" : e.item.no}
                  </span>
                  <MatchTile entry={e} ops={ops} status={status} schedule={schedule} game={game} onOpen={() => onOpen(e.match.matchId)} />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** トーナメント表の1試合。押すと試合の画面へ。名前は一覧だけ（卓の絵のまわりには並べない）。 */
function MatchTile({ entry, ops, status, schedule, game, onOpen }: {
  entry: Entry; ops: MatchOps; status: string; schedule: CsSchedule; game: CsGame; onOpen: () => void;
}) {
  const { match, item } = entry;
  const final = item.final;
  const players = ops.done ? byRank(match.players) : match.players;
  const dark = final;
  return (
    <button type="button" onClick={onOpen} aria-label={`${item.title}（${status}）をひらく`}
      className="min-w-0 flex-1 overflow-hidden rounded-[18px] pb-2 text-left shadow-[0_4px_10px_rgba(11,35,24,.14)]"
      style={{ background: dark ? FINAL_BG : "#fff", border: final || ops.iAmIn ? `3px solid ${FINAL_GOLD}` : "1.5px solid #14181A" }}>
      {final ? (
        <span className="flex items-center gap-3 px-3 pb-2 pt-3">
          <Laurel size={60}><Trophy size={26} /></Laurel>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[28px] font-black leading-tight" style={{ ...serif, color: "#F0C75E" }}>{item.title}</span>
            <span className="block text-[15px]" style={{ color: "#E9E4D8" }}>第{item.no}試合・{ops.done ? "確定" : status}</span>
          </span>
        </span>
      ) : (
        <span className="flex items-center justify-between gap-2 py-[9px] pl-[14px] pr-3" style={{ background: GAME_COLOR[game] }}>
          <span className="min-w-0 truncate text-[17px] font-bold text-white">{item.title}</span>
          <span className="shrink-0 text-[14px] font-bold" style={{ color: GOLD_ON_DARK }}>{status}</span>
        </span>
      )}
      <span className={`grid gap-x-1 gap-y-0.5 px-1.5 pt-1.5 ${ops.done ? "grid-cols-1" : "grid-cols-1 min-[360px]:grid-cols-2"}`}>
        {players.map((p, i) => {
          const advanced = ops.done && !p.absent && p.rank != null && p.rank <= ops.passCount;
          const tint = advanced ? "#DDEFE5" : p.isMe ? "#FBF0D2" : undefined;
          const color = tint ? INK : dark ? "#E9E4D8" : INK;
          return (
            <span key={i} className="flex h-9 min-w-0 items-center gap-1.5 rounded-[10px] px-1.5" style={{ background: tint }}>
              {ops.done && <span className="w-4 shrink-0 text-center text-[14px] font-bold tabular-nums" style={{ color }}>{p.absent ? "—" : p.rank ?? "—"}</span>}
              {/* 決勝の黒い札は、写真の無い人の印が沈むので白い地にのせる */}
              <Avatar src={p.pictureUrl} name={p.displayName} size={26} style={dark && !tint ? { background: "#fff" } : undefined} />
              <span className="min-w-0 flex-1 truncate text-[15px] font-bold" style={{ color }}>{p.displayName}{p.seed ? "（S）" : ""}</span>
              <span className="shrink-0 text-[14px] font-bold tabular-nums" style={{ color }}>
                {p.absent ? "欠席" : ops.done ? (p.points != null ? fmtPoints(p.points) : "") : ops.tiebreak ? (p.tied ? "同点" : "") : ops.reported(p) ? "申告" : ""}
              </span>
            </span>
          );
        })}
        {ops.pendingSeats.map((seat, i) => (
          <span key={`s${i}`} className="flex h-9 min-w-0 items-center gap-1.5 px-1.5">
            <span aria-hidden="true" className="h-[26px] w-[26px] shrink-0 rounded-full border-[1.5px] border-dashed" style={{ borderColor: dark ? "#8D897F" : "#9DB3A8" }} />
            <span className="min-w-0 flex-1 truncate text-[14px]" style={{ color: dark ? "#E9E4D8" : MUTED }}>{schedule.seatText(seat)}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** 選手の一覧: 勝ち残り／ここまで。名前・今いる試合・順位（選手ごとの詳細画面は作らない）。 */
function Players({ entries }: { entries: Entry[] }) {
  // 同じ人は最後に出てくる試合で見る（勝ち上がると次の試合の席に入る）
  const last = new Map<string | PubCsPlayer, { p: PubCsPlayer; e: Entry }>();
  for (const e of entries) for (const p of e.match.players) last.set(playerKey(p), { p, e });
  const all = [...last.values()];
  const alive = all.filter(({ e }) => !isDone(e.match));
  const out = all.filter(({ e }) => isDone(e.match)).sort((a, b) => b.e.item.no - a.e.item.no || (a.p.rank ?? 99) - (b.p.rank ?? 99));
  const place = ({ p, e }: { p: PubCsPlayer; e: Entry }) => (p.absent ? `${e.item.title} 欠席`
    : e.item.final ? (p.rank === 1 ? "優勝" : `${p.rank ?? "—"}位`) : `${e.item.title} ${p.rank ?? "—"}位`);
  const list = (label: string, rows: typeof all, text: (row: (typeof all)[number]) => string) => rows.length > 0 && (
    <section aria-label={label} className="flex flex-col gap-2">
      <h3 className="text-[18px] font-bold" style={{ color: INK }}>{label} <span className="text-[14px] font-normal" style={{ color: MUTED }}>{rows.length}人</span></h3>
      {rows.map((row, i) => (
        <div key={i} className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-[color:var(--eb-line)] px-3 py-2"
          style={{ background: row.p.isMe ? "#FBF0D2" : "#fff" }}>
          <Avatar src={row.p.pictureUrl} name={row.p.displayName} size={36} />
          <span className="min-w-0 flex-1 truncate text-[16px] font-bold" style={{ color: INK }}>
            {row.p.displayName}{row.p.isMe && <span className="ml-1.5 text-[13px] text-[color:var(--eb-gold-text)]">あなた</span>}
          </span>
          <span className="shrink-0 text-[15px]" style={{ color: MUTED }}>{text(row)}</span>
        </div>
      ))}
    </section>
  );
  return (
    <div className="flex flex-col gap-4">
      {list("勝ち残り", alive, ({ e }) => e.item.title)}
      {list("ここまで", out, place)}
    </div>
  );
}

/** 優勝が決まったあとの一番上。優勝者は全員に見せ、本人への一言は入賞した本人にだけ出す。 */
function Champion({ event, rules, podium, places, myPlace }: CsNewViewProps) {
  const slots = podiumSlots(event.champion, podium, places);
  if (!slots) return null;
  const { winner, minor, firstPoints } = slots;
  return (
    <>
      {myPlace != null && (
        <section aria-label="あなたの結果" className="rounded-[18px] border-2 px-4 py-3 text-center" style={{ background: "#FBF0D2", borderColor: FINAL_GOLD }}>
          <p className="text-[20px] font-bold" style={{ color: INK }}>{myPlace === 1 ? "優勝おめでとうございます" : `${myPlace}位でした`}</p>
          <p className="mt-1 text-[15px]" style={{ color: "#5E4A14" }}>{myPlace === 1 ? "あなたが優勝です。" : "入賞おめでとうございます。"}</p>
        </section>
      )}
      <section aria-label="表彰台" className="flex flex-col gap-3">
        <div className="relative flex flex-col items-center overflow-hidden rounded-[22px] px-4 pb-6 pt-6 text-center" style={{ background: `radial-gradient(circle at 50% 30%, #3A332A 0%, ${FINAL_BG} 70%)` }}>
          {/* 飾り（種目の印を散らす。読み上げない） */}
          {[["8%", "10%", 30, -18], ["84%", "14%", 26, 14], ["12%", "46%", 24, 10], ["86%", "50%", 32, -8]].map(([left, top, size, deg], i) => (
            // ダーツは上の2つを矢にする（針が優勝者のほうを向く。下の2つは盤）
            <span key={i} aria-hidden="true" className="absolute opacity-90"
              style={{ left, top, transform: `translate(-50%, 0) rotate(${rules.game === "darts" && i < 2 ? [80, 190][i] : deg}deg)` }}>
              {rules.game === "darts" && i < 2 ? <Dart size={48} /> : <GameMark game={rules.game} size={size as number} />}
            </span>
          ))}
          <Laurel size={132}>
            <Avatar src={winner.pictureUrl} name={winner.displayName} size={76} style={{ boxShadow: `0 0 0 3px ${MEDAL[1]}`, background: "#fff" }} />
          </Laurel>
          <div className="mt-1 text-[44px] font-black leading-tight" style={{ ...serif, color: "#F0C75E" }}>優勝</div>
          <div className="mt-1 max-w-full break-words text-[22px] font-bold text-white">{winner.displayName}</div>
          {firstPoints != null && (
            <div className="text-[15px] tabular-nums" style={{ color: GOLD_ON_DARK }}>決勝 {fmtPoints(firstPoints)}{rules.unit}</div>
          )}
        </div>
        {/* 欠席などで2位・3位が空いたときも枠は残し、「該当なし」と出す（2人の決勝で3位の枠は作らない） */}
        {minor.length > 0 && (
          <div className="grid grid-cols-2 gap-3">
            {minor.map((p, i) => (
              <div key={i} className="flex min-w-0 flex-col items-center rounded-[18px] bg-white p-3 text-center" style={{ border: `2px solid ${MEDAL[i + 2]}` }}>
                <div className="text-[15px] font-bold" style={{ color: INK }}>{i + 2}位</div>
                {p ? (
                  <>
                    <Avatar src={p.pictureUrl} name={p.displayName} size={44} className="mt-1" />
                    <div className="mt-1 w-full truncate text-[16px] font-bold" style={{ color: INK }}>{p.displayName}</div>
                    {p.points != null && <div className="text-[14px] tabular-nums" style={{ color: MUTED }}>{fmtPoints(p.points)}{rules.unit}</div>}
                  </>
                ) : (
                  <div className="mt-1 flex flex-1 items-center text-[15px]" style={{ color: MUTED }}>該当なし</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/** 帯の絵（ポーカーはカードとチップ、ダーツは盤と矢。ほかの種目は種目の印）。 */
function BandArt({ game, final }: { game: CsGame; final: boolean }) {
  if (game === "darts") {
    // 矢は左下から、針の先が盤の中心に刺さる向き（決勝も同じ絵。枠が金になる）
    const board = 64, left = 12, dart = 40;
    return (
      <span data-cs-art="darts" aria-hidden="true" className="relative block h-16 w-[84px] shrink-0">
        <span className="absolute top-0" style={{ left }}><GameMark game="darts" size={board} /></span>
        <span className="absolute" style={{ left: left + board / 2 - dart * DART_TIP.x, top: board / 2 - dart * DART_TIP.y }}><Dart size={dart} /></span>
      </span>
    );
  }
  if (game !== "poker") return final ? <Trophy size={56} /> : <GameMark game={game} size={56} />;
  return (
    <svg width="96" height="64" viewBox="0 0 96 64" aria-hidden="true" className="shrink-0">
      <g transform="rotate(-8 22 36)">
        <rect x="6" y="14" width="32" height="44" rx="5" fill="#fff" stroke="#14181A" strokeWidth="1.5" />
        <text x="11" y="29" fontSize="13" fontWeight="700" fill="#14181A">A</text>
        <path d="M22 34c-3 4-7 6-7 9.500a3.600 3.600 0 0 0 5.600 3c-.2 1.500-.7 2.700-1.600 3.800h6c-.9-1.100-1.400-2.300-1.600-3.800a3.600 3.600 0 0 0 5.600-3C29 40 25 38 22 34z" fill="#14181A" />
      </g>
      <g transform="rotate(7 46 28)">
        <rect x="30" y="4" width="32" height="44" rx="5" fill="#fff" stroke="#14181A" strokeWidth="1.500" />
        <text x="35" y="19" fontSize="13" fontWeight="700" fill="#C8372D">K</text>
        <path d="M46 40l-7.500-8a4.600 4.600 0 0 1 7.500-5.200 4.600 4.600 0 0 1 7.500 5.200z" fill="#C8372D" />
      </g>
      <g>
        <circle cx="70" cy="46" r="14" fill="#1F7A4D" stroke="#fff" strokeWidth="1.500" />
        <circle cx="70" cy="46" r="11" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="4.600 6.900" />
        <circle cx="80" cy="26" r="14" fill={final ? "#D8A526" : "#C8372D"} stroke="#fff" strokeWidth="1.500" />
        <circle cx="80" cy="26" r="11" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="4.600 6.900" />
        <circle cx="80" cy="26" r="6.500" fill="#fff" />
      </g>
    </svg>
  );
}

/** 試合の画面: 戻る・見出し・状態 → 帯 → この試合の○人（自分が一番上。申告のボタンは自分の枠の中）→ 進む先。 */
function MatchScreen({ entry, ops, schedule, game, rules, busy, notices, actions, nextMine, onBack, onAbsent }: {
  entry: Entry; ops: MatchOps; schedule: CsSchedule; game: CsGame; rules: GameCsRules; busy: boolean;
  notices: React.ReactNode; actions: React.ReactNode; onBack: () => void;
  /** この試合が確定したあとの、自分の次の試合 */
  nextMine?: { title: string; onOpen: () => void };
  onAbsent: (targetIndex: number, absent: boolean) => void | Promise<void>;
}) {
  // 欠席にする相手は match.players の元の並び位置で持つ（下で並べ替えても、送る番号と確認の名前はここから取る）
  const [absentAsk, setAbsentAsk] = useState<number | null>(null);
  const { match, round, item } = entry;
  const { reported, total, waiting } = progress(match, ops);
  const indexed = match.players.map((p, index) => ({ p, index }));
  const rows = ops.done ? [...indexed].sort((a, b) => (a.p.rank ?? 99) - (b.p.rank ?? 99))
    : [...indexed.filter((x) => x.p.isMe), ...indexed.filter((x) => !x.p.isMe)];
  const seats = match.players.length + ops.pendingSeats.length;
  const status = ops.done ? "確定" : ops.tiebreak ? "同点" : ops.pendingSeats.length > 0 ? "勝ち上がり待ち" : reported > 0 ? "対戦中" : "これから";
  const dest = ops.final ? null : schedule.destOf(match.matchId);
  const final = item.final;
  const ink = final ? "#fff" : INK;
  const muted = final ? "#E9E4D8" : MUTED;
  // 「まだ」の名前は、自分を最後に「あなた」と出す
  const waitingNames = [...waiting.filter((p) => !p.isMe).map((p) => p.displayName), ...(waiting.some((p) => p.isMe) ? ["あなた"] : [])];
  const row = ({ p, index }: (typeof indexed)[number]) => (
    <PlayerRow key={index} roomy p={p} tiebreakLabel={rules.tiebreakLabel} done={ops.done}
      advanced={ops.done && !p.absent && p.rank != null && p.rank <= ops.passCount} final={ops.final} winner={ops.winner} third={ops.third}
      toThird={ops.done && match.loserAdvances === true && p.rank === 2}
      action={absentRowAction(ops, p, index, busy, (i) => onAbsent(i, false), setAbsentAsk)} />
  );
  // 確定前は、自分の行を金の枠にして、案内と申告のボタンをその中に出す
  const mine = !ops.done ? rows.find((x) => x.p.isMe) : undefined;
  return (
    <section aria-label="試合" className={`flex min-w-0 flex-col gap-4 ${final ? "-mx-4 px-4 pb-6 pt-2" : ""}`}
      style={final ? { background: `linear-gradient(180deg, #2A251E 0%, ${FINAL_BG} 100%)` } : undefined}>
      <button type="button" onClick={onBack} className="-mb-2 flex h-11 items-center gap-1 self-start pr-3 text-[16px] font-bold" style={{ color: ink }}>
        <span aria-hidden="true" className="text-[22px] leading-none">‹</span>大会
      </button>
      <header className="flex items-center gap-3">
        {final ? <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full" style={{ background: FINAL_GOLD }}><Trophy size={28} /></span> : <GameMark game={game} />}
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-[22px] font-bold leading-tight" style={final ? { ...serif, color: "#F0C75E", fontSize: 28, fontWeight: 900 } : { color: INK }}>{item.title}</h2>
          <p className="text-[15px]" style={{ color: muted }}>
            {final ? "この試合の1位が優勝" : `${item.title === match.label ? "" : `${round.label}・`}${ops.advance}`}
          </p>
        </div>
        <span className="shrink-0 rounded-full px-3 py-1.5 text-[14px] font-bold"
          style={ops.done ? { background: "#DDEFE5", color: "#1F7A4D" } : ops.tiebreak ? { background: "#FBF0D2", color: "#5E4A14" } : { background: "#DEE7E2", color: INK }}>{status}</span>
      </header>
      {nextMine && <Button variant="primary" className="!whitespace-normal" onClick={nextMine.onOpen}>あなたの次の試合（{nextMine.title}）をひらく</Button>}
      {final ? <div className="overflow-hidden rounded-[24px] bg-white empty:hidden">{notices}</div> : notices}
      <div className="rounded-[26px] p-2 shadow-[0_6px_14px_rgba(11,35,24,.2)]" style={{ background: final ? "#8A6A12" : BAND_FRAME[game] }}>
        <div className="rounded-[19px] border border-white/25 px-4 py-4 text-white" style={{ background: final ? FINAL_BG : GAME_COLOR[game] }}>
          <div className="flex items-center gap-3">
            <BandArt game={game} final={final} />
            <div className="min-w-0 flex-1">
              {ops.done ? (
                <p className="text-[20px] font-bold">結果が確定しました</p>
              ) : ops.pendingSeats.length > 0 ? (
                <p className="text-[18px] font-bold">相手が決まるのを待っています</p>
              ) : ops.tiebreak ? (
                <p className="text-[18px] font-bold">同点・{rules.tiebreakLabel}</p>
              ) : (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[16px] font-bold">{ops.tiebreak ? rules.tiebreakLabel : "申告ずみ"}</span>
                    <span className="text-[34px] font-bold leading-none tabular-nums">{reported}/{total}</span>
                  </p>
                  <span aria-hidden="true" className="mt-2 flex gap-1">
                    {Array.from({ length: total }, (_, i) => (
                      <span key={i} className="h-2 min-w-0 flex-1 rounded-full" style={{ background: i < reported ? (final ? FINAL_GOLD : GOLD_ON_DARK) : "rgba(255,255,255,.28)" }} />
                    ))}
                  </span>
                </>
              )}
            </div>
          </div>
          {!ops.done && !ops.tiebreak && ops.pendingSeats.length === 0 && waitingNames.length > 0 && (
            <p className="mt-3 break-words rounded-xl bg-black/40 px-3 py-2 text-[15px] font-bold">まだ：{waitingNames.join("・")}</p>
          )}
        </div>
      </div>
      {rules.game === "mahjong" && !ops.done && ops.me?.points == null && (
        <p className="text-[15px]" style={{ color: muted }}>席はサイコロで決めます。</p>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="text-[18px] font-bold" style={{ color: ink }}>この試合の{seats}人</h3>
        {mine && (
          <div className="rounded-[20px] border-2 px-4 pb-4 pt-3" style={{ background: "#FBF0D2", borderColor: FINAL_GOLD }}>
            <div data-cs-row data-advanced="false" className="flex items-center gap-3">
              <Avatar src={mine.p.pictureUrl} name={mine.p.displayName} size={44} style={{ boxShadow: `0 0 0 2px ${FINAL_GOLD}`, background: "#fff" }} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[17px] font-bold" style={{ color: INK }}>{mine.p.displayName}</div>
                <div className="text-[14px]" style={{ color: "#5E4A14" }}>あなた{mine.p.seed ? "・シード" : ""}{mine.p.absent ? "・欠席" : !ops.tiebreak && ops.reported(mine.p) ? "・申告済み" : ""}</div>
              </div>
              {mine.p.points != null && !ops.winner && (
                <span className="shrink-0 text-[20px] font-bold tabular-nums" style={{ color: INK }}>{fmtPoints(mine.p.points)}</span>
              )}
            </div>
            <div className="flex flex-col">{actions}</div>
          </div>
        )}
        {/* 決勝は地が濃いので、行は白い面の上に並べる（行の色が透けて読めなくなるのを防ぐ） */}
        {final ? <div className="flex flex-col gap-2 rounded-[22px] bg-white p-2 empty:hidden">{rows.filter((x) => x !== mine).map(row)}</div> : rows.filter((x) => x !== mine).map(row)}
        {ops.pendingSeats.map((seat, i) => (
          <div key={`s${i}`} className="flex min-h-[48px] items-center rounded-2xl border border-dashed border-[#9DB3A8] px-3 text-[15px]" style={{ color: muted }}>
            {schedule.seatText(seat).replace(/\s+(\d+位|勝者|敗者)$/, "の$1")}を待っています
          </div>
        ))}
      </div>
      <AbsentConfirmSheet target={absentAsk == null ? undefined : match.players[absentAsk]} busy={busy}
        onClose={() => setAbsentAsk(null)} onConfirm={() => onAbsent(absentAsk!, true)} />
      {/* 決勝は地が濃いので、案内と操作は白い面にのせる */}
      {!mine && <div className={`flex flex-col empty:hidden ${final ? "rounded-[20px] bg-white px-4 pb-4 pt-1" : "-mt-3"}`}>{actions}</div>}
      <div className={`rounded-2xl px-4 py-3 ${final ? "bg-white" : "bg-white/80"}`}>
        <h3 className="text-[15px] font-bold" style={{ color: MUTED }}>進む先</h3>
        <p className="text-[16px] font-bold" style={{ color: INK }}>{ops.advance}{dest && dest !== entry.next?.label ? `（${dest}）` : ""}</p>
      </div>
    </section>
  );
}
