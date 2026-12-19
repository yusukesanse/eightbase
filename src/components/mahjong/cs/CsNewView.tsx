"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/ui/LineContact";
import { Button } from "@/components/ui/eb";
import type { CsGame, GameCsRules } from "@/lib/gameCsRules";
import { CS_PLAYFUL_GAMES, buildCsSchedule, type CsSchedule, type CsScheduleItem } from "@/lib/csSchedule";
import { advanceText, byRank, isDone, matchOps, nextRoundOf, passCountOf, podiumSlots, type MatchOps } from "./matchOps";
import { AbsentConfirmSheet, MEDAL, MatchActions, PlayerRow, absentRowAction, fmtPoints, tiebreakLabelOf } from "./MatchParts";
import { DARTS_GAME_FIELDS } from "@/lib/gameCs/dartsGames";
import { hanchanRentai } from "@/lib/gameCs/mahjongHanchan";
import { BAND_FRAME, Ball, BilliardsArt, CsMascot, DART_TIP, Dart, FINAL_BG, FINAL_GOLD, GAME_COLOR, GOLD_ON_DARK, GameMark, Laurel, MahjongTableArt, MahjongTile, PLAY_INK, PLAY_LIME, Trophy, type BallNo, type TileFace } from "./CsArt";
import type { PubCsEvent, PubCsMatch, PubCsPlayer, PubCsRound } from "./types";

/**
 * 利用者のCS画面（新しいデザイン）。大会の画面（順番つきのトーナメント表・選手）と、試合の画面を同じページの中で切り替える。
 * - 取得・送信・申告シートは MahjongCsView のまま。ここは表示と、どの試合を開いているかだけを持つ。
 * - 操作の判定は matchOps、案内とボタンは MatchActions（今の卓カードと同じもの）。ここに条件を書き足さない。
 * - 順番（第n試合・A卓の何回目）は目安の表示だけで、申告できるかどうかには使わない。
 * - 勝った人を申告する種目（ビリヤード。rules.report === "winner"）は点数が無い。内部の points（1・0）と着順の数字は出さず、勝ち負けの文字で出す。
 *   決勝は round.type === "final"、3位決定戦は round.type === "third"（ops.third）。敗者に次の試合があるかは match.loserAdvances。
 * - 種目の差は絵・色・言葉・並べ方だけ。実物の卓がある種目（麻雀。rules.physicalTables）は「卓」と呼び、左右2列（A卓・B卓）に回の順で並べる。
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
/**
 * 遊び心のある見た目（墨と黄緑・キャラクター）にするか。対象の種目は CS_PLAYFUL_GAMES だけで決める（ここ以外に種目名を書かない）。
 * 変えるのは見た目だけ（操作・文言・申告シートは種目共通のまま）。
 */
const isPlayful = (game: CsGame) => CS_PLAYFUL_GAMES.includes(game);
/** 英字と数字（globals.css で英数字だけ読み込む） */
const unbounded = { fontFamily: "'Unbounded', sans-serif" };
/** 主ボタン: 黄緑地・墨の文字・墨2px・丸形（eb/Button の色を上書きする） */
const PLAY_BTN = "!rounded-full border-2 border-[#212121] !bg-[#d9ff00] !text-[#212121]";
/** 黄緑の帯の中の主ボタン: 地と同じ黄緑だと目立たないので、墨地に白文字 */
const PLAY_BTN_ON_LIME = "!rounded-full !bg-[#212121] !text-white";

/**
 * 黄緑の帯と、自分の枠の上の吹き出し（遊び心のある見た目だけ）。言葉は申告のボタンが出るときにだけ出す（キャラクターはいつも出す）。
 * 同点の文言を先に見る（決勝でも同点なら同点の文言）。決勝は残りが自分だけでも「勝てば優勝！」。
 * 同点の人が着順を選ぶ種目（麻雀。追加の勝負はしない）は「着順を選んでね」。
 * 2人の申告が違うとき（ビリヤード）は、申告ずみでも「あれ？ちがうみたい」（出し直しのボタンが出ている）。
 * 3位決定戦は final ではないので「勝てば優勝！」は出ない。
 */
function bubbleText(ops: MatchOps, match: PubCsMatch, waiting: PubCsPlayer[]) {
  const me = ops.me;
  if (!me || ops.done || me.absent || !ops.canReport) return null;
  if (ops.disputed) return "あれ？ちがうみたい";
  if (ops.tiebreak) return match.threeGames ? "同点！選んでね" : match.tiebreakMine && !match.tiebreakSubmitted ? (ops.pickRank ? "着順を選んでね" : "もう1回だけ勝負！") : null;
  if (ops.reported(me)) return null;
  if (ops.final) return "勝てば優勝！";
  return waiting.length === 1 && waiting[0].isMe ? "あとはあなただけ！" : "終わったら入れてね";
}

/** 吹き出しとキャラクターの1行。言葉がないときはキャラクターだけ。onDark＝地が濃い決勝（黄緑の丸にのせる） */
function MascotLine({ text, onDark = false, onLime = false }: { text: string | null; onDark?: boolean; onLime?: boolean }) {
  return (
    <div className="ml-auto flex min-w-0 items-center gap-1.5">
      {/* ボタンに見えないよう枠は付けない（地だけ。黄緑の帯の上は白、ほかは薄い灰緑） */}
      {text && <p className={`min-w-0 rounded-2xl px-3 py-1 text-[13px] font-bold text-[#212121] ${onLime || onDark ? "bg-white" : "bg-[#DEE7E2]"}`}>{text}</p>}
      <span aria-hidden="true" className={onDark ? "flex shrink-0 rounded-full bg-[#d9ff00] px-2.5 py-1.5" : "flex shrink-0"}><CsMascot size={onDark ? 34 : 40} /></span>
    </div>
  );
}

/** 種目の言葉。ポーカー・ダーツ・ビリヤードは「試合」、実物の卓がある種目（麻雀）は「卓」。 */
const WORDS = {
  match: { unit: "試合", playing: "対戦中", later: "このあとの試合" },
  table: { unit: "卓", playing: "対局中", later: "このあとの対局" },
};
type Words = (typeof WORDS)["match"];
/** 大きい見出し。自動の名前の決勝は「決勝」（麻雀の「決勝卓」も見出しだけ「決勝」。ボタンやシートでは卓名のまま呼ぶ）。 */
const bigTitle = (item: CsScheduleItem) => (item.final && item.auto ? "決勝" : item.title);

export function CsNewView(props: CsNewViewProps) {
  const { event, game, rules, demo, busy, myMatchId } = props;
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<"bracket" | "players">("bracket");
  const rootRef = useRef<HTMLDivElement>(null);
  // 卓の画面を開いている間だけ、履歴に1段積む（LINE の戻る・端スワイプ・ブラウザの戻るでトーナメント表に戻れるように）。
  // none＝積んでいない／pushed＝積んである／closing＝history.back() を呼んで popstate を待っている（二重に戻さない）
  const hist = useRef<"none" | "pushed" | "closing">("none");
  /** 卓を開く前のスクロール位置（戻ったらここへ） */
  const scrollBack = useRef(0);

  const schedule = useMemo(() => buildCsSchedule(event.rounds, rules.physicalTables), [event.rounds, rules.physicalTables]);
  const w = rules.physicalTables ? WORDS.table : WORDS.match;
  const entries: Entry[] = event.rounds.flatMap((round, i) => round.matches.map((match) => (
    { match, round, next: nextRoundOf(event.rounds, i), item: schedule.byId.get(match.matchId)! })));
  const running = event.status === "running";
  const opsOf = (e: Entry) => matchOps({ match: e.match, round: e.round, next: e.next, manual: true, rules, running, own: e.match.matchId === myMatchId });
  const open = openId == null ? undefined : entries.find((e) => e.match.matchId === openId);
  const playful = isPlayful(game);

  // 卓の画面を閉じる道は1つ（ボタン・組み直し）。積んだ履歴があればそれを戻し、画面を切り替えるのは popstate の側（二重に積まない・余らせない）。
  // アンマウント時は戻さない（ページ移動の途中で呼ぶと、移動先から戻ってしまう。残った1段は「戻る」が1回空振りするだけ）
  const back = useCallback(() => {
    if (hist.current === "closing") return;
    if (hist.current === "pushed") { hist.current = "closing"; window.history.back(); } else setOpenId(null);
  }, []);
  useEffect(() => {
    const onPop = () => { if (hist.current === "none") return; hist.current = "none"; setOpenId(null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // 見ていた試合が無くなったら（組み直し）大会へ戻す
  useEffect(() => { if (openId != null && !open) back(); }, [openId, open, back]);
  // 試合をひらいたら先頭へ、大会へ戻ったら開く前の位置へ（自動更新では動かさない。jsdom には scrollIntoView が無い）
  const shownId = useRef(openId);
  useEffect(() => {
    if (shownId.current === openId) return; // CSタブを開いただけのときは動かさない
    shownId.current = openId;
    if (openId == null) window.scrollTo(0, scrollBack.current);
    else rootRef.current?.scrollIntoView?.({ block: "start" });
  }, [openId]);

  // 大会の画面から開くときだけ、位置を覚えて履歴に1段積む（卓の画面から次の卓へ移るときは積み足さない）
  const openMatch = (id: string) => {
    if (hist.current === "closing") return;
    if (openId == null) {
      scrollBack.current = window.scrollY;
      // state は null にしない（Next が自分の履歴として扱えるよう、今の state に重ねて積まれる）。URL は変えない
      if (hist.current === "none") { window.history.pushState({ csMatch: id }, ""); hist.current = "pushed"; }
    }
    setOpenId(id);
  };
  const winnerGame = rules.report === "winner";
  const reportLabel = winnerGame ? "勝った人を選ぶ" : `${rules.scoreLabel === "チップ" ? "チップ" : "点数"}を入れる`;
  // 敗者が進む先（3位決定戦）。札が埋まったあとは3位決定戦の名前で補う
  const loserDestOf = (e: Entry) => (e.match.loserAdvances
    ? schedule.destOf(e.match.matchId, "敗者") ?? entries.find((x) => x.round.type === "third")?.item.title ?? null : null);
  const mine = entries.find((e) => e.match.matchId === myMatchId);
  // ひらいている試合が確定したあと、自分の次の試合への入口（自動では移動しない。席待ちの間も出す）
  const nextMine = open && mine && mine !== open && isDone(open.match) && !isDone(mine.match) ? mine : undefined;
  const actions = (e: Entry, ops: MatchOps, gold = false, onLime = false) => (
    <MatchActions ops={ops} match={e.match} rules={rules} mine={e.match.matchId === myMatchId} demo={demo} busy={busy} reportLabel={e.match.threeGames ? "順位を入れる" : reportLabel} gold={gold} mainClass={playful ? (onLime ? PLAY_BTN_ON_LIME : PLAY_BTN) : undefined}
      onInput={() => props.onInput(e.match)} onRedoRequest={() => props.onRedoRequest(e.match)} />
  );

  return (
    <div ref={rootRef} className="flex min-w-0 max-w-full scroll-mt-4 flex-col gap-4">
      {open ? (
        <MatchScreen key={open.match.matchId} entry={open} ops={opsOf(open)} schedule={schedule} game={game} rules={rules} busy={busy} w={w}
          notices={props.notices} actions={actions(open, opsOf(open), open.item.final)} onBack={back} loserDest={loserDestOf(open)}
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
          <div role="tablist" aria-label="見るもの" className={playful ? "flex gap-1 rounded-full border-2 border-[#212121] bg-white p-1" : "flex gap-1 rounded-2xl bg-[#DEE7E2] p-1"}>
            {([["bracket", "トーナメント表"], ["players", `選手 ${countPlayers(entries)}`]] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`h-12 min-w-0 flex-1 text-[16px] font-bold max-[360px]:text-[15px] ${playful ? "rounded-full" : "rounded-xl"}`}
                style={tab === key ? (playful ? { background: PLAY_INK, color: "#fff" } : { background: "#fff", color: INK }) : { color: MUTED }}>
                {label}
              </button>
            ))}
          </div>
          <YourCard entries={entries} mine={mine} ops={mine ? opsOf(mine) : undefined} rules={rules} finished={props.finished} w={w}
            hasPlace={props.myPlace != null} actions={mine ? actions(mine, opsOf(mine), false, true) : null} onOpen={openMatch} />
          {tab !== "bracket" ? <Players entries={entries} playful={playful} winner={winnerGame} w={w} onOpen={openMatch} />
            // 台の指定が無い大会（どの卓にも place が無い）は、A卓・B卓の2列に分けず一覧で出す
            : rules.physicalTables && schedule.items.some((i) => i.place)
              ? <TableBracket entries={entries} event={event} schedule={schedule} game={game} rules={rules} tables={rules.physicalTables} opsOf={opsOf} onOpen={openMatch} />
              : <Bracket entries={entries} event={event} schedule={schedule} game={game} rules={rules} opsOf={opsOf} onOpen={openMatch} />}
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
  if (ops.disputed) return "確認待ち";
  if (ops.tiebreak) return `同点・${tiebreakLabelOf(e.match, rules)}`;
  const { reported, total } = progress(e.match, ops);
  if (ops.pendingSeats.length === 0 && reported > 0) return `${(rules.physicalTables ? WORDS.table : WORDS.match).playing} ${reported}/${total}`;
  if (e.match.matchId === nextId) return "次の試合";
  if (ops.final) return ops.advance;
  // 行き先が着順で分かれる卓: 全文（1・2位→決勝卓／3位→準決勝B卓）は札の中に出す
  if (ops.split) return "行き先は着順ごと";
  // 3位決定戦の先は無い（next は決勝のラウンドを指すので「→ 決勝へ」と出さない）
  if (ops.third) return "3位を決める";
  const dest = schedule.destOf(e.match.matchId, ops.winner ? "勝者" : undefined);
  return `→ ${dest ?? e.next?.label ?? ""}へ`;
}

/** 最初の未確定で、席が全部決まっている試合。 */
function nextMatchId(entries: Entry[], rules: GameCsRules) {
  return entries.find((e) => !isDone(e.match) && (e.match.pendingSeats ?? []).length === 0 && e.match.players.length >= rules.minSeats)?.match.matchId;
}

function YourCard({ entries, mine, ops, rules, finished, hasPlace, actions, w, onOpen }: {
  entries: Entry[]; mine: Entry | undefined; ops: MatchOps | undefined; rules: GameCsRules;
  finished: boolean; hasPlace: boolean; actions: React.ReactNode; w: Words; onOpen: (id: string) => void;
}) {
  if (!mine || !ops) {
    // 参加していない人には出さない。表彰に入った人は上の「あなたの結果」に出ている
    const last = [...entries].reverse().find((e) => e.match.players.some((p) => p.isMe));
    const me = last?.match.players.find((p) => p.isMe);
    if (!last || !me || !isDone(last.match) || hasPlace) return null;
    // 負けても次の試合（3位決定戦）がある人に「終わりました」と出さない
    if (last.match.loserAdvances && me.rank === 2 && !me.absent) return null;
    // 勝った人を申告する種目は着順の数字（1・2）を順位として出さない: 決勝は優勝／2位、3位決定戦は3位／4位、ほかは勝ち／負け
    const won = me.rank === 1;
    const result = me.absent ? "欠席" : rules.report !== "winner" ? `${me.rank ?? "—"}位`
      : last.round.type === "final" ? (won ? "優勝" : "2位") : last.round.type === "third" ? (won ? "3位" : "4位") : won ? "勝ち" : "負け";
    return (
      <section aria-label="あなたの卓" className="rounded-[18px] border-2 border-[color:var(--eb-line)] bg-white px-4 py-3">
        <p className="text-[18px] font-bold" style={{ color: INK }}>{last.round.label}で終わりました（{result}）</p>
        <p className="text-[15px]" style={{ color: MUTED }}>{finished ? "おつかれさまでした。" : `おつかれさまでした。${w.later}は下の表で見られます。`}</p>
      </section>
    );
  }
  const { item, match } = mine;
  const before = entries.filter((e) => e.item.no < item.no && !isDone(e.match)).length;
  const { reported, waiting } = progress(match, ops);
  const sub = ops.done ? "欠席で確定しています"
    : ops.pendingSeats.length > 0 ? (item.final ? "決勝に進みました。相手が決まるのを待っています" : "相手が決まるのを待っています")
    : ops.tiebreak ? (match.threeGames ? "同点です。上になる人を選んで決めます" : `同点のため${rules.game === "mahjong" ? "着順を決めます" : `${rules.tiebreakLabel}です`}`)
    : ops.disputed ? "2人の申告が違います"
    : reported > 0 ? `いま${w.playing}です`
    // 実物の卓がある種目は、どの卓の何回目かを伝える（A卓・B卓は同時に進むので「前に何試合」とは数えない）
    // 台の指定が無い大会: どの台で打つかは当日に主催者が指示する（卓は並行で進むので「前に何試合」とも数えない）
    : rules.physicalTables && !item.place ? "どの台で対局するかは、会場の案内に従ってください"
    : item.place?.guessed ? "どの卓で何回目かは、会場で確認してください"
    : item.place ? (item.place.of > 1 ? `${item.place.table}卓の${item.place.turn}回目に対局します` : `${item.place.table}卓で対局します`)
    : before === 0 ? (item.no === 1 ? "最初の試合です" : "次の試合です") : `前に${before}試合あります`;
  // 半荘が2回以上の卓だけ、回数を添える（1回のときは出さない）
  const hanchan = !ops.done && (match.hanchanCount ?? 1) > 1 ? `・半荘${match.hanchanCount}回` : "";
  // 来ていない人がいて自分が欠席にできるときは、試合の画面でできることを知らせる（欠席の操作は選手の行にある）
  const canMarkSomeone = match.players.some((p) => ops.absentAction(p) === "mark");
  const playful = isPlayful(rules.game);
  const bubble = playful ? bubbleText(ops, match, waiting) : null;
  const subColor = playful ? PLAY_INK : "#5E4A14";
  // 帯の上の小さな英字（遊び心のある見た目だけ）: 始まる前・対戦中／決勝待ち。それ以外の状態では出さない
  const waitingFinal = !ops.done && item.final && ops.pendingSeats.length > 0;
  const kicker = !playful || ops.done || ops.tiebreak ? null : ops.pendingSeats.length > 0 ? (waitingFinal ? "NEXT: FINAL" : null) : `あなたの${w.unit}`;
  return (
    <section aria-label="あなたの卓" className="rounded-[18px] border-2 px-[14px] py-3"
      style={playful ? { background: PLAY_LIME, borderColor: PLAY_INK } : { background: "#FBF0D2", borderColor: FINAL_GOLD }}>
      <div className="flex items-center gap-3">
        <span className="flex h-14 min-w-[64px] shrink-0 items-center justify-center rounded-[14px] px-2 text-[20px] font-bold"
          style={item.final ? { background: FINAL_BG, color: GOLD_ON_DARK, border: `3px solid ${FINAL_GOLD}` } : { background: GAME_COLOR[rules.game], color: "#fff" }}>
          {item.final ? "決勝" : item.place ? (item.place.guessed ? "卓" : `${item.place.table}卓`) : rules.physicalTables ? "卓" : `第${item.no}`}
        </span>
        <div className="min-w-0 flex-1">
          {kicker && <p className={`font-bold leading-tight ${waitingFinal ? "text-[10px]" : "text-[12px]"}`} style={waitingFinal ? { ...unbounded, color: PLAY_INK } : { color: PLAY_INK }}>{kicker}</p>}
          <p className="break-words text-[18px] font-bold leading-snug" style={{ color: INK }}>あなたは{item.title}</p>
          <p className="text-[15px]" style={{ color: subColor }}>{sub}{hanchan}</p>
        </div>
        {playful && !bubble && <CsMascot size={56} />}
      </div>
      {/* 言葉があるときは、ボタンのすぐ上の行に出す（見出しの幅をせまくしない） */}
      {bubble && <div className="mt-2 flex"><MascotLine text={bubble} onLime /></div>}
      {/* 黄緑の帯の上では、案内文（緑・灰・珊瑚）が読みにくいので墨にそろえる */}
      {playful ? <div className="[&_p]:!text-[#212121]">{actions}</div> : actions}
      {canMarkSomeone && <p className="mt-3 text-[15px]" style={{ color: subColor }}>来ていない人がいるときは、「{w.unit}をひらく」から欠席にできます。</p>}
      <Button variant="ghost" className={playful ? "mt-3 !rounded-full !border-2 !border-[#212121] !bg-white !text-[#212121]" : "mt-3"} onClick={() => onOpen(match.matchId)}>{w.unit}をひらく</Button>
    </section>
  );
}

function Bracket({ entries, event, schedule, game, rules, opsOf, onOpen }: {
  entries: Entry[]; event: PubCsEvent; schedule: CsSchedule; game: CsGame; rules: GameCsRules;
  opsOf: (e: Entry) => MatchOps; onOpen: (id: string) => void;
}) {
  // 実物の卓がある種目（麻雀）は卓が並行で進むので「次の試合」を決めない
  const nextId = rules.physicalTables ? undefined : nextMatchId(entries, rules);
  const playful = isPlayful(game);
  return (
    <div className="relative flex flex-col gap-3">
      <div aria-hidden="true" className="absolute bottom-8 left-[14.5px] top-12 w-[3px] bg-[#C3D0CA]" />
      {event.rounds.map((round, ri) => {
        const inRound = entries.filter((e) => e.round === round);
        const counts = inRound.map((e) => passCountOf(e.match, round, true));
        // 行き先が着順で分かれる卓がある段は、見出しにまとめず卓ごとに出す
        const uniform = counts.length > 0 && counts.every((c) => c === counts[0]) && !inRound.some((e) => e.match.advanceTo?.length);
        return (
          <div key={ri} className="flex flex-col gap-3">
            {round.type !== "final" && (
              <h3 className="flex flex-wrap items-baseline gap-x-2 pl-11 pt-1">
                <span className="text-[18px] font-bold" style={{ color: INK }}>{round.label}</span>
                {uniform && <span className="text-[14px]" style={{ color: MUTED }}>{advanceText(counts[0], nextRoundOf(event.rounds, ri), false, rules.report === "winner", round.type === "third")}</span>}
              </h3>
            )}
            {inRound.map((e) => {
              const ops = opsOf(e);
              const status = statusText(e, ops, rules, schedule, nextId);
              const current = !ops.done && (e.match.matchId === nextId || status.startsWith("対戦中") || ops.tiebreak || ops.disputed);
              return (
                <div key={e.match.matchId} id={`cs-match-${e.match.matchId}`} className="relative flex items-start gap-3">
                  <span aria-hidden="true" className="relative mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-[16px] font-bold"
                    style={ops.done ? { background: "#1F7A4D", borderColor: "#1F7A4D", color: "#fff" }
                      : current ? (playful ? { background: PLAY_LIME, borderColor: PLAY_INK, color: PLAY_INK } : { background: "#F0C75E", borderColor: "#B8891F", color: INK }) : { background: "#fff", borderColor: "#9DB3A8", color: MUTED }}>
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

/**
 * 実物の卓がある種目（麻雀）のトーナメント表: 左に A卓・右に B卓、上から回の順（4卓が同時に進むようには見せない）。決勝は全幅で1つ。
 * 並べる位置は schedule の place（表示だけ。申告の可否には使わない）。同じ枠に2卓あるデータでも、どの卓も落とさず同じ列に続けて出す。
 * 行き先は文字で必ず出す（同じ行の2卓が同じ行き先なら1つにまとめる）。
 */
function TableBracket({ entries, event, schedule, game, rules, tables, opsOf, onOpen }: {
  entries: Entry[]; event: PubCsEvent; schedule: CsSchedule; game: CsGame; rules: GameCsRules; tables: readonly string[];
  opsOf: (e: Entry) => MatchOps; onOpen: (id: string) => void;
}) {
  const tileOf = (e: Entry, compact: boolean) => {
    const ops = opsOf(e);
    return <MatchTile entry={e} ops={ops} status={statusText(e, ops, rules, schedule, undefined)} schedule={schedule} game={game} compact={compact} onOpen={() => onOpen(e.match.matchId)} />;
  };
  /** 「上位2名が準決勝A卓へ」。行き先の卓は空席の札から引き、札が埋まったあとは勝ち上がった人のいる卓から引く。分からなければ段の名前。 */
  const goText = (e: Entry) => {
    const ops = opsOf(e);
    if (ops.final) return null;
    if (ops.split) return ops.advance;
    const keys = new Set(e.match.players.filter((p) => p.playerKey && p.rank != null && p.rank <= ops.passCount).map((p) => p.playerKey));
    const later = ops.done ? entries.filter((x) => x.item.roundIndex > e.item.roundIndex && x.match.players.some((p) => p.playerKey && keys.has(p.playerKey))) : [];
    const nearest = later.filter((x) => x.item.roundIndex === later[0].item.roundIndex);
    const dest = schedule.destOf(e.match.matchId) ?? (nearest.length === 1 ? nearest[0].item.title : e.next?.label ?? "");
    return `${ops.passCount > 1 ? `上位${ops.passCount}名` : "1位"}が${dest}へ`;
  };
  // 自分が進む先: 遊び心のある見た目は黄緑の札に墨の太い線、ほかの線は薄い灰色（今の見た目は金）
  const playful = isPlayful(game);
  const pill = (text: string, mine: boolean) => (
    <span className={`relative max-w-full break-words rounded-full bg-white px-3 py-1 text-center text-[14px] font-bold leading-snug ${playful && mine ? "border-2" : "border-[1.5px]"}`}
      style={!mine ? { borderColor: "#9DB3A8", color: INK } : playful ? { background: PLAY_LIME, borderColor: PLAY_INK, color: PLAY_INK } : { background: "#FBF0D2", borderColor: FINAL_GOLD, color: "#5E4A14" }}>{text}</span>
  );
  let rowNo = 0;
  return (
    <div className="flex flex-col gap-3">
      {/* 列の見出し（押せないので、塗らずに文字だけ） */}
      <div className="-mb-2 grid grid-cols-2 gap-2">
        {tables.map((t) => (
          <span key={t} className="text-center text-[14px] font-bold" style={{ color: MUTED }}>{t}卓</span>
        ))}
      </div>
      {event.rounds.map((round, ri) => {
        const inRound = entries.filter((e) => e.round === round);
        if (round.type === "final" && inRound.length === 1) {
          return <div key={ri} id={`cs-match-${inRound[0].match.matchId}`} className="mt-1 flex">{tileOf(inRound[0], false)}</div>;
        }
        const turns = [...new Set(inRound.map((e) => e.item.place?.turn ?? 1))].sort((a, b) => a - b);
        return turns.map((turn, ti) => {
          const row = inRound.filter((e) => (e.item.place?.turn ?? 1) === turn)
            .sort((a, b) => tables.indexOf(a.item.place?.table ?? "") - tables.indexOf(b.item.place?.table ?? ""));
          const first = rowNo++ === 0;
          const opses = row.map(opsOf);
          const hint = opses.every((ops) => ops.done) ? "結果確定"
            : row.some((e, i) => !opses[i].done && (opses[i].tiebreak || (opses[i].pendingSeats.length === 0 && progress(e.match, opses[i]).reported > 0))) ? `いま${WORDS.table.playing}`
            : first ? "最初に対局" : ti > 0 ? `${turns[ti - 1]}回目のあと` : `${event.rounds[ri - 1]?.label ?? "前の段"}のあと`;
          const goes = row.map(goText);
          const mineInRow = opses.some((ops) => ops.iAmIn);
          // 2卓が別の列にいて行き先が同じときだけ、線でつないで1つの札にまとめる
          const joined = row.length === 2 && goes[0] != null && goes[0] === goes[1] && row[0].item.place?.table !== row[1].item.place?.table;
          const column = (e: Entry) => ({ gridColumnStart: Math.max(0, tables.indexOf(e.item.place?.table ?? "")) + 1 });
          return (
            <div key={`${ri}-${turn}`} className="flex flex-col gap-2">
              <h3 className="flex flex-wrap items-baseline gap-x-2 pl-1 pt-1">
                <span className="text-[18px] font-bold" style={{ color: INK }}>{round.label}{turns.length > 1 ? ` ${turn}回目${row.some((e) => e.item.place?.guessed) ? "（目安）" : ""}` : ""}</span>
                <span className="text-[14px] font-normal" style={{ color: MUTED }}>{hint}</span>
              </h3>
              <div className="grid grid-flow-dense grid-cols-2 items-start gap-2">
                {row.map((e) => (
                  <div key={e.match.matchId} id={`cs-match-${e.match.matchId}`} data-cs-table={e.item.place?.table} className="flex min-w-0" style={column(e)}>
                    {tileOf(e, true)}
                  </div>
                ))}
              </div>
              {joined ? (
                <div className="relative -mt-2 flex justify-center pt-3">
                  <span aria-hidden="true" className={`absolute left-1/4 right-1/4 top-0 h-[calc(50%+6px)] rounded-b-xl ${playful && mineInRow ? "border-x-[3px] border-b-[3px]" : "border-x-2 border-b-2"}`}
                    style={{ borderColor: !playful ? (mineInRow ? FINAL_GOLD : "#9DB3A8") : mineInRow ? PLAY_INK : "#C3D0CA" }} />
                  {pill(goes[0]!, mineInRow)}
                </div>
              ) : goes.some((text) => text != null) && (
                <div className="-mt-1 grid grid-flow-dense grid-cols-2 items-start gap-2">
                  {row.map((e, i) => goes[i] != null && (
                    <div key={e.match.matchId} className="flex min-w-0 justify-center" style={column(e)}>{pill(goes[i]!, opses[i].iAmIn)}</div>
                  ))}
                </div>
              )}
            </div>
          );
        });
      })}
    </div>
  );
}

/** トーナメント表の1試合。押すと試合の画面へ。名前は一覧だけ（卓の絵のまわりには並べない）。compact＝左右2列に並べる幅の狭い札。 */
function MatchTile({ entry, ops, status, schedule, game, compact = false, onOpen }: {
  entry: Entry; ops: MatchOps; status: string; schedule: CsSchedule; game: CsGame; compact?: boolean; onOpen: () => void;
}) {
  const { match, item } = entry;
  const final = item.final;
  const players = ops.done ? byRank(match.players) : match.players;
  const dark = final;
  const shown = progress(match, ops);
  const playful = isPlayful(game);
  const hanchan = (match.hanchanCount ?? 1) > 1 ? `半荘${match.hanchanCount}回` : "";
  // 幅の狭い札の確定後: 名前は2行まで折り返し、点数は右で縦の中央（名前を1行で切らない）
  const wrapName = compact && ops.done;
  return (
    <button type="button" onClick={onOpen} aria-label={`${item.title}（${status}）をひらく`}
      className="min-w-0 flex-1 self-start overflow-hidden rounded-[18px] pb-2 text-left shadow-[0_4px_10px_rgba(11,35,24,.14)]"
      style={{ background: dark ? FINAL_BG : "#fff", border: final || (ops.iAmIn && !playful) ? `3px solid ${FINAL_GOLD}` : playful ? `${ops.iAmIn ? 3 : 2}px solid ${PLAY_INK}` : "1.5px solid #14181A" }}>
      {final ? (
        <span className="flex items-center gap-3 px-3 pb-2 pt-3">
          <Laurel size={60}><Trophy size={26} /></Laurel>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[28px] font-black leading-tight" style={{ ...serif, color: "#F0C75E" }}>{bigTitle(item)}</span>
            <span className="block text-[15px]" style={{ color: "#E9E4D8" }}>{item.place || game === "mahjong" ? "" : `第${item.no}試合・`}{hanchan && `${hanchan}・`}{ops.done ? "確定" : status}</span>
          </span>
        </span>
      ) : compact ? (
        // 幅の狭い札: 卓名は折り返し、状態は短く出す（全文は読み上げ名にある）
        <span className="flex flex-wrap items-center justify-between gap-x-2 px-3 py-2" style={{ background: GAME_COLOR[game] }}>
          <span className="min-w-0 break-words text-[16px] font-bold leading-snug text-white">{item.title}</span>
          <span className="shrink-0 text-[14px] font-bold" style={{ color: GOLD_ON_DARK }}>
            {ops.done ? "確定" : ops.tiebreak ? "同点" : ops.pendingSeats.length > 0 ? "" : shown.reported > 0 ? `${shown.reported}/${shown.total}` : `${match.players.length}人`}
          </span>
          {hanchan && <span className="w-full text-[13px] font-bold text-white">{hanchan}</span>}
        </span>
      ) : (
        <span className="flex items-center justify-between gap-2 py-[9px] pl-[14px] pr-3" style={{ background: GAME_COLOR[game] }}>
          <span className="min-w-0 truncate text-[17px] font-bold text-white">{item.title}</span>
          <span className="shrink-0 text-[14px] font-bold" style={{ color: GOLD_ON_DARK }}>{status}</span>
        </span>
      )}
      {ops.split && !final && <span className="block break-words px-3 pt-1.5 text-[14px] font-bold leading-snug" style={{ color: INK }}>{ops.advance}</span>}
      <span className={`grid gap-x-1 gap-y-0.5 px-1.5 pt-1.5 ${ops.done || compact ? "grid-cols-1" : "grid-cols-1 min-[360px]:grid-cols-2"}`}>
        {players.map((p, i) => {
          const advanced = ops.done && !p.absent && p.rank != null && p.rank <= ops.passCount;
          const tint = playful && p.isMe ? PLAY_LIME : advanced ? "#DDEFE5" : p.isMe ? "#FBF0D2" : undefined;
          const color = tint ? INK : dark ? "#E9E4D8" : INK;
          return (
            // 幅の狭い札は、確定前は名前と状態が1行に入らないときに状態を次の行へ送る（名前を削らない）
            <span key={i} className={`flex min-w-0 items-center gap-1.5 rounded-[10px] px-1.5 ${wrapName ? "min-h-9 py-1" : compact ? "min-h-9 flex-wrap py-1" : "h-9"}`} style={{ background: tint }}>
              {ops.done && !ops.winner && <span className="w-4 shrink-0 text-center text-[14px] font-bold tabular-nums" style={{ color }}>{p.absent ? "—" : p.rank ?? "—"}</span>}
              {/* 決勝の黒い札は、写真の無い人の印が沈むので白い地にのせる。幅の狭い札の確定後は、着順と持ち点を優先して写真を省く */}
              {!(compact && ops.done) && <Avatar src={p.pictureUrl} name={p.displayName} size={26} style={dark && !tint ? { background: "#fff" } : undefined} />}
              <span className={`flex-1 text-[15px] font-bold ${wrapName ? "line-clamp-2 min-w-0 break-all leading-tight" : compact ? "min-w-[3em] truncate" : "min-w-0 truncate"}`} style={{ color }}>{p.displayName}{p.seed ? "（S）" : ""}</span>
              <span className={`shrink-0 text-[14px] font-bold tabular-nums ${compact ? "ml-auto" : ""}`} style={{ color }}>
                {p.absent ? "欠席" : ops.done ? (ops.winner ? (p.rank === 1 ? "勝ち" : p.rank != null ? "負け" : "") : p.points != null ? fmtPoints(p.points) : "") : ops.tiebreak ? (p.tied ? "同点" : "") : ops.reported(p) ? "申告" : ""}
              </span>
            </span>
          );
        })}
        {ops.pendingSeats.map((seat, i) => (
          <span key={`s${i}`} className={`flex min-w-0 items-center gap-1.5 px-1.5 ${item.place ? "min-h-9 py-1" : "h-9"}`}>
            <span aria-hidden="true" className="h-[26px] w-[26px] shrink-0 rounded-full border-[1.5px] border-dashed" style={{ borderColor: dark ? "#8D897F" : "#9DB3A8" }} />
            {/* 麻雀の札（「予選A卓1の1位」）は、どの卓の何位かが切れないよう折り返す */}
            <span className={`min-w-0 flex-1 text-[14px] ${item.place ? "break-words leading-tight" : "truncate"}`} style={{ color: dark ? "#E9E4D8" : MUTED }}>{schedule.seatText(seat)}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** 選手の一覧: 勝ち残り／ここまで。名前・今いる試合・順位。行を押すと、その人が今いる試合（終わった人は最後の試合）の画面をひらく。 */
function Players({ entries, playful, winner, w, onOpen }: { entries: Entry[]; playful: boolean; winner: boolean; w: Words; onOpen: (id: string) => void }) {
  // 同じ人は最後に出てくる試合で見る（勝ち上がると次の試合の席に入る）
  const last = new Map<string | PubCsPlayer, { p: PubCsPlayer; e: Entry }>();
  for (const e of entries) for (const p of e.match.players) last.set(playerKey(p), { p, e });
  const all = [...last.values()];
  const alive = all.filter(({ e }) => !isDone(e.match));
  const out = all.filter(({ e }) => isDone(e.match)).sort((a, b) => b.e.item.no - a.e.item.no || (a.p.rank ?? 99) - (b.p.rank ?? 99));
  const place = ({ p, e }: { p: PubCsPlayer; e: Entry }) => (p.absent ? `${e.item.title} 欠席`
    // 勝った人を申告する種目: 3位決定戦は3位／4位、決勝は優勝／2位、ほかは勝ち／負け（着順の 1・2 を順位として出さない）
    : winner && e.round.type === "third" ? (p.rank === 1 ? "3位" : "4位")
    : winner && !e.item.final ? `${e.item.title} ${p.rank === 1 ? "勝ち" : "負け"}`
    : e.item.final ? (p.rank === 1 ? "優勝" : `${p.rank ?? "—"}位`) : `${e.item.title} ${p.rank ?? "—"}位`);
  const list = (label: string, rows: typeof all, text: (row: (typeof all)[number]) => string) => rows.length > 0 && (
    <section aria-label={label} className="flex flex-col gap-2">
      <h3 className="text-[18px] font-bold" style={{ color: INK }}>{label} <span className="text-[14px] font-normal" style={{ color: MUTED }}>{rows.length}人</span></h3>
      {rows.map((row, i) => (
        <button key={i} type="button" onClick={() => onOpen(row.e.match.matchId)} aria-label={`${row.p.displayName}の${w.unit}（${text(row)}）をひらく`}
          className={`flex min-h-[56px] items-center gap-3 rounded-2xl px-3 py-2 text-left ${playful ? "border-2 border-[#212121]" : "border border-[color:var(--eb-line)]"}`}
          style={{ background: row.p.isMe ? (playful ? PLAY_LIME : "#FBF0D2") : "#fff" }}>
          <Avatar src={row.p.pictureUrl} name={row.p.displayName} size={36} />
          <span className="min-w-0 flex-1 truncate text-[16px] font-bold" style={{ color: INK }}>
            {row.p.displayName}{row.p.isMe && <span className={`ml-1.5 text-[13px] ${playful ? "text-[#212121]" : "text-[color:var(--eb-gold-text)]"}`}>あなた</span>}
          </span>
          <span className="shrink-0 text-[15px]" style={{ color: MUTED }}>{text(row)}</span>
          <span aria-hidden="true" className="shrink-0 text-[20px] leading-none" style={{ color: MUTED }}>›</span>
        </button>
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
  const playful = isPlayful(rules.game);
  // 勝った人を申告する種目（ビリヤード）は点数が無い（内部の 1・0 を出さない）
  const showPoints = rules.report !== "winner";
  return (
    <>
      {myPlace != null && (
        <section aria-label="あなたの結果" className="rounded-[18px] border-2 px-4 py-3 text-center"
          style={playful ? { background: "#fff", borderColor: PLAY_INK } : { background: "#FBF0D2", borderColor: FINAL_GOLD }}>
          <p className="text-[20px] font-bold" style={{ color: INK }}>{myPlace === 1 ? "優勝おめでとうございます" : `${myPlace}位でした`}</p>
          <p className="mt-1 text-[15px]" style={{ color: playful ? PLAY_INK : "#5E4A14" }}>{myPlace === 1 ? "あなたが優勝です。" : "入賞おめでとうございます。"}</p>
        </section>
      )}
      <section aria-label="表彰台" className="flex flex-col gap-3">
        <div className="relative flex flex-col items-center overflow-hidden rounded-[22px] px-4 pb-6 pt-6 text-center" style={{ background: playful ? "#F4F4F4" : `radial-gradient(circle at 50% 30%, #3A332A 0%, ${FINAL_BG} 70%)` }}>
          {/* 飾り（種目の印を散らす。読み上げない） */}
          {[["8%", "10%", 30, -18], ["84%", "14%", 26, 14], ["12%", "46%", 24, 10], ["86%", "50%", 32, -8]].slice(0, playful ? 2 : 4).map(([left, top, size, deg], i) => (
            // 遊び心のある見た目では、下の2つはキャラクターと重なるので出さない
            // ダーツは上の2つを矢にする（針が優勝者のほうを向く。下の2つは盤）
            <span key={i} aria-hidden="true" className="absolute opacity-90"
              style={{ left, top, transform: `translate(-50%, 0) rotate(${rules.game === "darts" && i < 2 ? [80, 190][i] : deg}deg)` }}>
              {rules.game === "darts" && i < 2 ? <Dart size={48} />
                : rules.game === "mahjong" ? <MahjongTile face={(["back", "發", "中", "白"] as TileFace[])[i]} size={(size as number) * 0.9} />
                : rules.game === "billiards" ? <Ball n={([1, 8, 3, 1] as BallNo[])[i]} size={(size as number) * 1.4} />
                : <GameMark game={rules.game} size={size as number} />}
            </span>
          ))}
          <Laurel size={132}>
            <Avatar src={winner.pictureUrl} name={winner.displayName} size={76} style={{ boxShadow: `0 0 0 3px ${MEDAL[1]}`, background: "#fff" }} />
          </Laurel>
          {playful ? (
            // 遊び心のある見た目: 墨の文字に黄緑のマーカー、左右に傾いたキャラクター（カップと月桂冠は金のまま）
            <div className="mt-1 flex items-end justify-center gap-3">
              <CsMascot size={64} smile rotate={-18} />
              <span className="px-2 text-[44px] font-black leading-tight" style={{ ...serif, color: PLAY_INK, background: `linear-gradient(transparent 62%, ${PLAY_LIME} 62%, ${PLAY_LIME} 92%, transparent 92%)` }}>優勝</span>
              <CsMascot size={64} rotate={14} />
            </div>
          ) : (
            <div className="mt-1 text-[44px] font-black leading-tight" style={{ ...serif, color: "#F0C75E" }}>優勝</div>
          )}
          <div className={`mt-1 max-w-full break-words text-[22px] font-bold ${playful ? "" : "text-white"}`} style={playful ? { color: PLAY_INK } : undefined}>{winner.displayName}</div>
          {showPoints && firstPoints != null && (
            <div className="text-[15px] tabular-nums" style={{ color: playful ? PLAY_INK : GOLD_ON_DARK }}>決勝 {fmtPoints(firstPoints)}{rules.unit}</div>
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
                    {showPoints && p.points != null && <div className="text-[14px] tabular-nums" style={{ color: MUTED }}>{fmtPoints(p.points)}{rules.unit}</div>}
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

/** 帯の絵（ポーカーはカードとチップ、ダーツは盤と矢、麻雀は牌と点棒、ビリヤードは玉）。 */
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
  // 麻雀は決勝も同じ絵（枠が金になる）
  if (game === "mahjong") return <MahjongTableArt />;
  if (game === "billiards") return <BilliardsArt />;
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

/**
 * ダーツの3ゲームの結果（各自が入れた順位と、全員そろったあとの順位ポイントの合計）。順位がどう出たかを見せるための表。
 * 合計ptは全員そろうまで空（サーバーが points を入れない）。
 */
function DartsGamesTable({ players }: { players: PubCsPlayer[] }) {
  const cell = "px-1 py-2 text-right tabular-nums";
  return (
    <section aria-label="3ゲームの結果" className="rounded-2xl bg-white px-3 py-3">
      <h3 className="text-[15px] font-bold" style={{ color: MUTED }}>3ゲームの結果</h3>
      <table className="mt-1 w-full text-[15px]" style={{ color: INK }}>
        <thead>
          <tr className="text-[13px]" style={{ color: MUTED }}>
            <th className="py-1 text-left font-bold">名前</th>
            {DARTS_GAME_FIELDS.map((f) => <th key={f.key} className="px-1 py-1 text-right font-bold"><abbr title={f.label} className="no-underline">{f.short}</abbr></th>)}
            <th className="py-1 pl-1 text-right font-bold">合計</th>
          </tr>
        </thead>
        <tbody>
          {players.map((p, i) => (
            <tr key={i} className="border-t border-[color:var(--eb-line)]">
              <th scope="row" className="max-w-[7em] truncate py-2 text-left font-bold">{p.displayName}</th>
              {DARTS_GAME_FIELDS.map((f) => <td key={f.key} className={cell}>{p.absent ? "—" : p.games ? `${p.games[f.key]}位` : "まだ"}</td>)}
              <td className="py-2 pl-1 text-right font-bold tabular-nums">{p.absent ? "欠席" : p.points != null ? `${p.points}pt` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[13px]" style={{ color: MUTED }}>CU＝カウントアップ、01＝ゼロワン、CR＝クリケット。各ゲームの順位をリーグと同じ配点でptにして足します（同じ順位の人は平均）。</p>
    </section>
  );
}

/**
 * 麻雀の半荘が複数の卓の結果（各自が入れた半荘ごとの持ち点・合計・連対数）。順位がどう出たかを見せるための表。
 * 連対数＝半荘ごとに1着か2着だった回数（合計が同じときに多い人が上）。全員そろうまでは出さない（途中の値で数えると変わるため）。
 * 管理者が結果を入れた卓は半荘ごとの値が無い（合計だけ）。その人の半荘ごとの欄と連対は「—」。
 */
function HanchanTable({ players, count, done }: { players: PubCsPlayer[]; count: number; done: boolean }) {
  // 名前の列を広く取るため、点数の列は詰める（桁区切りは残す・折り返さない）
  const cell = "whitespace-nowrap px-0.5 py-2 text-right text-[13px] tabular-nums";
  const rentai = hanchanRentai(players.map((p) => p.hanchanPoints));
  const ready = done || players.every((p) => p.absent || p.hanchanPoints);
  const n = (v: number) => v.toLocaleString("en-US");
  // 管理者が持ち点の合計で入れた卓は半荘ごとの値が無い。全部「—」の表は結果が消えたように見えるので、表を出さずに一言で伝える
  // （全員欠席で確定した卓は管理者の入力ではないので、持ち点のある人がいるときだけ）
  if (done && players.every((p) => !p.hanchanPoints) && players.some((p) => !p.absent && p.points != null)) {
    return <p className="rounded-2xl bg-white px-3 py-3 text-[15px]" style={{ color: INK }}>この卓は管理者が持ち点の合計で入力しました</p>;
  }
  return (
    <section aria-label={`半荘${count}回の結果`} className="rounded-2xl bg-white px-3 py-3">
      <h3 className="text-[15px] font-bold" style={{ color: MUTED }}>半荘{count}回の結果</h3>
      <div className="overflow-x-auto">
        <table className="mt-1 w-full text-[15px]" style={{ color: INK }}>
          <thead>
            <tr className="text-[13px]" style={{ color: MUTED }}>
              {/* 回数が多いと表が画面より広くなり横に送る。名前の列がつぶれないよう最小幅を持たせる */}
              <th className="min-w-[5.5em] py-1 text-left font-bold">名前</th>
              {Array.from({ length: count }, (_, k) => <th key={k} className="whitespace-nowrap px-0.5 py-1 text-right font-bold">第{k + 1}</th>)}
              <th className="whitespace-nowrap px-0.5 py-1 text-right font-bold">合計</th>
              <th className="whitespace-nowrap py-1 pl-0.5 text-right font-bold">連対</th>
            </tr>
          </thead>
          <tbody>
            {players.map((p, i) => (
              <tr key={i} className="border-t border-[color:var(--eb-line)]">
                {/* th（表のセル）には行数の制限が効かないので、中の span で2行までにする */}
                <th scope="row" className="py-2 pr-1 text-left font-bold"><span className="line-clamp-2 break-all leading-tight">{p.displayName}</span></th>
                {Array.from({ length: count }, (_, k) => <td key={k} className={cell}>{p.hanchanPoints ? n(p.hanchanPoints[k]) : p.absent || done || p.points != null ? "—" : "まだ"}</td>)}
                <td className={`${cell} font-bold`}>{p.points != null ? n(p.points) : p.absent ? "欠席" : "—"}</td>
                <td className="whitespace-nowrap py-2 pl-0.5 text-right text-[13px] tabular-nums">{p.hanchanPoints && ready ? `${rentai[i]}回` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px]" style={{ color: MUTED }}>持ち点の合計が多い順に着順が決まります。合計が同じときは、連対（半荘ごとの1着・2着）の回数が多い人が上です。</p>
    </section>
  );
}

/** 試合の画面: 戻る・見出し・状態 → 帯 → この試合の○人（自分が一番上。申告のボタンは自分の枠の中）→ 進む先。 */
function MatchScreen({ entry, ops, schedule, game, rules, busy, w, notices, actions, nextMine, loserDest, onBack, onAbsent }: {
  entry: Entry; ops: MatchOps; schedule: CsSchedule; game: CsGame; rules: GameCsRules; busy: boolean; w: Words;
  notices: React.ReactNode; actions: React.ReactNode; onBack: () => void;
  /** この試合が確定したあとの、自分の次の試合 */
  nextMine?: { title: string; onOpen: () => void };
  /** 敗者が進む先（ビリヤードの準決勝 → 3位決定戦）。無ければ null */
  loserDest: string | null;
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
  const status = ops.done ? "確定" : ops.disputed ? "確認待ち" : ops.tiebreak ? "同点" : ops.pendingSeats.length > 0 ? "勝ち上がり待ち"
    // 席がそろって申告できる卓は、まだ誰も申告していなくても対局中（「これから」は始められない卓だけ）
    : ops.canReport || reported > 0 ? w.playing : "これから";
  const dest = ops.final || ops.third ? null : schedule.destOf(match.matchId, ops.winner ? "勝者" : undefined);
  const final = item.final;
  const ink = final ? "#fff" : INK;
  const muted = final ? "#E9E4D8" : MUTED;
  // 「まだ」の名前は、自分を最後に「あなた」と出す
  const waitingNames = [...waiting.filter((p) => !p.isMe).map((p) => p.displayName), ...(waiting.some((p) => p.isMe) ? ["あなた"] : [])];
  const row = ({ p, index }: (typeof indexed)[number]) => (
    <PlayerRow key={index} roomy p={p} tiebreakLabel={tiebreakLabelOf(match, rules)} done={ops.done}
      advanced={ops.done && !p.absent && p.rank != null && p.rank <= ops.passCount} final={ops.final} winner={ops.winner} third={ops.third}
      toThird={ops.done && match.loserAdvances === true && p.rank === 2}
      action={absentRowAction(ops, p, index, busy, (i) => onAbsent(i, false), setAbsentAsk)} fold />
  );
  // 確定前は、自分の行を金の枠にして、案内と申告のボタンをその中に出す
  const mine = !ops.done ? rows.find((x) => x.p.isMe) : undefined;
  const playful = isPlayful(game);
  const bubble = playful && mine ? bubbleText(ops, match, waiting) : null;
  const heading = <h3 className="text-[18px] font-bold" style={{ color: ink }}>この{w.unit}の{seats}人</h3>;
  const others = rows.filter((x) => x !== mine).map(row);
  return (
    <section aria-label={w.unit} className={`flex min-w-0 flex-col gap-4 ${final ? "-mx-4 px-4 pb-6 pt-2" : ""}`}
      style={final ? { background: `linear-gradient(180deg, #2A251E 0%, ${FINAL_BG} 100%)` } : undefined}>
      {/* 下へ送っても届くよう上に固定する。決勝の濃い地でも読めるよう白い面にのせる */}
      <button type="button" onClick={onBack}
        className="sticky top-2 z-10 -mb-2 flex h-11 items-center gap-1 self-start rounded-full border border-[color:var(--eb-line)] bg-white pl-3 pr-4 text-[16px] font-bold" style={{ color: INK }}>
        <span aria-hidden="true" className="text-[22px] leading-none">‹</span>トーナメント表
      </button>
      <header className="flex items-center gap-3">
        {final ? <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full" style={{ background: FINAL_GOLD }}><Trophy size={28} /></span> : <GameMark game={game} />}
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-[22px] font-bold leading-tight" style={final ? { ...serif, color: "#F0C75E", fontSize: 28, fontWeight: 900 } : { color: INK }}>{bigTitle(item)}</h2>
          <p className="text-[15px]" style={{ color: muted }}>
            {final ? (ops.winner ? "勝った人が優勝" : `${(match.hanchanCount ?? 1) > 1 ? `半荘${match.hanchanCount}回・` : ""}この${w.unit}の1位が優勝`)
              : `${item.place ? (item.place.of > 1 && !item.place.guessed ? `${item.place.turn}回目・` : "") : item.title === match.label ? "" : `${round.label}・`}${(match.hanchanCount ?? 1) > 1 ? `半荘${match.hanchanCount}回・` : ""}${ops.advance}`}
          </p>
        </div>
        <span className="shrink-0 rounded-full px-3 py-1.5 text-[14px] font-bold"
          style={ops.done ? { background: "#DDEFE5", color: "#1F7A4D" } : ops.tiebreak || ops.disputed ? (playful ? { background: PLAY_LIME, color: PLAY_INK } : { background: "#FBF0D2", color: "#5E4A14" }) : { background: "#DEE7E2", color: INK }}>{status}</span>
      </header>
      {nextMine && <Button variant="primary" className={playful ? `!whitespace-normal ${PLAY_BTN}` : "!whitespace-normal"} onClick={nextMine.onOpen}>あなたの次の{w.unit}（{nextMine.title}）をひらく</Button>}
      {final ? <div className="overflow-hidden rounded-[24px] bg-white empty:hidden">{notices}</div> : notices}
      <div className="rounded-[26px] p-2 shadow-[0_6px_14px_rgba(11,35,24,.2)]" style={{ background: final ? "#8A6A12" : playful ? PLAY_INK : BAND_FRAME[game] }}>
        <div className="rounded-[19px] border border-white/25 px-4 py-4 text-white" style={{ background: final ? FINAL_BG : GAME_COLOR[game] }}>
          <div className="flex items-center gap-3">
            <BandArt game={game} final={final} />
            <div className="min-w-0 flex-1">
              {ops.done ? (
                <p className="text-[20px] font-bold">結果が確定しました</p>
              ) : ops.pendingSeats.length > 0 ? (
                <p className="text-[18px] font-bold">相手が決まるのを待っています</p>
              ) : ops.tiebreak ? (
                <p className="text-[18px] font-bold">同点・{tiebreakLabelOf(match, rules)}</p>
              ) : (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[16px] font-bold">{ops.tiebreak ? rules.tiebreakLabel : "申告ずみ"}</span>
                    <span className={`font-bold leading-none tabular-nums ${playful ? "text-[26px]" : "text-[34px]"}`} style={playful ? unbounded : undefined}>{reported}/{total}</span>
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
          {ops.disputed && <p className="mt-3 break-words rounded-xl bg-black/40 px-3 py-2 text-[15px] font-bold">2人の申告が違います</p>}
        </div>
      </div>
      {rules.game === "mahjong" && !ops.done && ops.me?.points == null && (
        <p className="text-[15px]" style={{ color: muted }}>席はサイコロで決めます。</p>
      )}
      <div className="flex flex-col gap-2">
        {playful && ops.me ? (
          // 吹き出しとキャラクターは見出しの行に流し込む（狭い幅では下の行へ逃げる。文字やボタンに重ねない）
          <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
            {heading}
            <MascotLine text={bubble} onDark={final} />
          </div>
        ) : heading}
        {mine && (
          <div className="rounded-[20px] border-2 px-4 pb-4 pt-3" style={playful ? { background: "#fff", borderColor: PLAY_INK, borderWidth: 3 } : { background: "#FBF0D2", borderColor: FINAL_GOLD }}>
            <div data-cs-row data-advanced="false" className="flex items-center gap-3">
              <Avatar src={mine.p.pictureUrl} name={mine.p.displayName} size={44} style={{ boxShadow: `0 0 0 2px ${playful ? PLAY_INK : FINAL_GOLD}`, background: "#fff" }} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[17px] font-bold" style={{ color: INK }}>{mine.p.displayName}</div>
                <div className="text-[14px]" style={{ color: playful ? MUTED : "#5E4A14" }}>あなた{mine.p.seed ? "・シード" : ""}{mine.p.absent ? "・欠席" : !ops.tiebreak && ops.reported(mine.p) ? "・申告済み" : ""}</div>
              </div>
              {mine.p.points != null && !ops.winner && (
                <span className="shrink-0 text-[20px] font-bold tabular-nums" style={{ color: INK }}>{fmtPoints(mine.p.points)}</span>
              )}
            </div>
            <div className="flex flex-col">{actions}</div>
          </div>
        )}
        {/* 決勝は地が濃いので、行は白い面の上に並べる（行の色が透けて読めなくなるのを防ぐ） */}
        {final ? <div className="flex flex-col gap-2 rounded-[22px] bg-white p-2 empty:hidden">{others}</div>
          // 遊び心のある見た目: ほかの人の枠は墨の2px（共有の行の部品は変えず、ここで枠だけ上書きする）
          : playful ? <div className="flex flex-col gap-2 empty:hidden [&_[data-cs-row]]:border-2 [&_[data-cs-row]]:border-[#212121]">{others}</div> : others}
        {/* 欠席にできるのは自分の申告のあと（点数の種目）。申告前にも、できることだけ知らせておく */}
        {ops.canAbsent && !ops.winner && !ops.tiebreak && ops.me && !ops.me.absent && !ops.reported(ops.me) && (
          <p className="text-[15px]" style={{ color: muted }}>来ていない人がいたら、自分の申告のあとで欠席にできます</p>
        )}
        {ops.pendingSeats.map((seat, i) => (
          <div key={`s${i}`} className="flex min-h-[48px] items-center rounded-2xl border border-dashed border-[#9DB3A8] px-3 text-[15px]" style={{ color: muted }}>
            {schedule.seatText(seat).replace(/\s+(\d+位|勝者|敗者)$/, "の$1")}を待っています
          </div>
        ))}
      </div>
      {match.threeGames && match.players.some((p) => p.games) && <DartsGamesTable players={rows.map((x) => x.p)} />}
      {(match.hanchanCount ?? 1) > 1 && <HanchanTable players={rows.map((x) => x.p)} count={match.hanchanCount!} done={ops.done} />}
      <AbsentConfirmSheet target={absentAsk == null ? undefined : match.players[absentAsk]} busy={busy}
        onClose={() => setAbsentAsk(null)} onConfirm={() => onAbsent(absentAsk!, true)} />
      {/* 決勝は地が濃いので、案内と操作は白い面にのせる */}
      {!mine && <div className={`flex flex-col empty:hidden ${final ? "rounded-[20px] bg-white px-4 pb-4 pt-1" : "-mt-3"}`}>{actions}</div>}
      <div className={`rounded-2xl px-4 py-3 ${final ? "bg-white" : "bg-white/80"}`}>
        <h3 className="text-[15px] font-bold" style={{ color: MUTED }}>進む先</h3>
        <p className="text-[16px] font-bold" style={{ color: INK }}>{ops.advance}{!ops.split && dest && dest !== entry.next?.label ? `（${dest}）` : ""}</p>
        {loserDest && <p className="text-[16px] font-bold" style={{ color: INK }}>負けた人は{loserDest}へ</p>}
      </div>
    </section>
  );
}
