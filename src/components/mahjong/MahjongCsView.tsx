"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Avatar } from "@/components/ui/LineContact";
import { BottomSheet } from "@/components/ui/Sheet";
import { isDevLoginEnabled } from "@/lib/env";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { PointsSignToggle } from "@/components/mahjong/leagueShared";
import { Button, GlassCard, StatusPill } from "@/components/ui/eb";
import { CS_RULES, type CsGame, type GameCsRules } from "@/lib/gameCsRules";
import { mahjongTotalMessage } from "@/lib/gameCsMatch";
import { dayOfWeek } from "@/lib/date";

/** 公開DTO（サーバーで lineUserId を除去し isMe/seed を付与）。 */
interface PubCsPlayer {
  displayName: string;
  pictureUrl?: string;
  points: number | null;
  rank: number | null;
  seed: boolean;
  isMe: boolean;
  /** 勝者を申告する種目（ビリヤード）だけ: 申告済みか */
  claimed?: boolean;
  /** 欠席（同卓の人が押した・欠席のまま勝ち上がった）。その卓で最下位になる */
  absent?: boolean;
  /** 追加勝負（麻雀は着順選び）で自分と同じ同点の組にいて、今の回をまだ出していない */
  tiebreakPending?: boolean;
  /** 追加勝負（麻雀は着順決め）の対象（卓の全員に見える） */
  tied?: boolean;
  /** 確定した卓の追加勝負の値（回の順） */
  tiebreakValues?: number[];
}
interface PubCsMatch {
  advanceCount?: number;
  matchId: string;
  label: string;
  status: "reporting" | "tiebreak" | "disputed" | "completed";
  players: PubCsPlayer[];
  /** 勝者を申告する種目（ビリヤード）だけ: 自分の申告。未申告は null */
  myClaim?: "me" | "opponent" | null;
  /** 勝者を申告する種目（ビリヤード）だけ: 敗者が3位決定戦へ進む卓か */
  loserAdvances?: boolean;
  pendingSeats: string[];
  /** 同点の追加勝負（ポーカーの追加ハンド）で自分が対象のとき true。麻雀は常に false */
  tiebreakMine?: boolean;
  /** 対象者だけ: 今の回の追加勝負の値を送ったか */
  tiebreakSubmitted?: boolean;
  /** 対象者だけ: 今の回（1始まり）。申告に付けて送る */
  tiebreakRound?: number;
  /** 対象者だけ: 今の回に自分が送った値（「申告を修正」でシートに入れる） */
  tiebreakValue?: number;
  /** 麻雀（新方式）の同点の人だけ: 選べる着順 */
  tieRankOptions?: number[];
  /** 麻雀（新方式）: 全員そろったのに合計が100,000点でない卓の合計 */
  totalMismatch?: number;
  /** 麻雀（新方式）: 選んだ着順が重なって選び直しになっている */
  rankConflict?: boolean;
  /** 欠席で確定した卓に、欠席にされた本人が「来ていた」と申請できる（次の卓に申告が入るまで）。本人にだけ返る */
  canRedo?: boolean;
  /** 前の卓の「来ていた」申請が承認待ちで、この卓の申告を止めている */
  waitingUpstreamRedo?: boolean;
  /** 「来ていた」申請。申請した本人（mine）と、承認できる同卓の人にだけ返る。requestedAt は承認・却下に付けて送る */
  redoRequest?: { mine: boolean; approved?: boolean; displayName: string; requestedAt: string; points?: number; winnerName?: string };
}
interface PubCsRound { type: string; label: string; advanceCount: number; matches: PubCsMatch[] }
interface PubCsEvent {
  csEventId: string;
  name: string;
  eventDate: string;
  status: "setup" | "entry" | "closed" | "running" | "finished";
  capacity: number | null;
  entryOpensAt: string | null;
  entryClosesAt: string | null;
  confirmedCount: number;
  waitlistCount: number;
  myEntry: { state: "confirmed" | "waitlisted"; waitlistPosition: number | null } | null;
  demoDummy: boolean;
  champion: { displayName: string; pictureUrl?: string } | null;
  /** 決勝の確定で金銀銅を書く種目（ポーカー）だけ入る。麻雀は null */
  podium?: { gold: PubCsEvent["champion"]; silver: PubCsEvent["champion"]; bronze: PubCsEvent["champion"] } | null;
  entrants: { displayName: string; seed: boolean; isMe: boolean }[];
  rounds: PubCsRound[];
}

/**
 * CS — ラウンドごとの縦一覧（麻雀・ポーカー・ダーツ・ビリヤードで共通。種目の差は game と CS_RULES で分ける）
 * - 表彰台（終了後）→ あなたの卓（未確定のとき）→ ラウンド切替タブ → 選んだラウンドの卓カード。
 * - 木構造・接続線は廃止（横にはみ出して読めなかった）。通過者は緑、自分は金で強調。
 * - デモ時のみ他卓に「この卓を進める（デモ）」。
 */

const MEDAL: Record<number, string> = { 1: "#d8a526", 2: "#b9c0c6", 3: "#c97b3c" };
const GREEN_TINT = "rgba(35,147,94,.12)";
const GOLD_TINT = "rgba(216,165,38,.12)";

const fmtPoints = (n: number) => n.toLocaleString("en-US");
/** 全員の申告がそろった瞬間に確定することの案内（点数を申告する種目・麻雀の申告シートで共通）。 */
const FINAL_NOTE = "卓の全員が入れた時点で確定し、そのあとは直せません。";
/** 開催日（YYYY-MM-DD・JST の暦日）を「12月20日（土）」に。曜日は端末のタイムゾーンに依らない dayOfWeek で出す。 */
function eventDateLabel(d: string): string {
  const [, m, day] = d.split("-").map(Number);
  if (!m || !day) return d;
  return `${m}月${day}日（${"日月火水木金土"[dayOfWeek(d)]}）`;
}
const isDone = (m: PubCsMatch) => m.status === "completed";
const byRank = (players: PubCsPlayer[]) => [...players].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));

/** 通過人数。旧方式と決勝は 1。 */
function passCountOf(match: PubCsMatch, round: PubCsRound, manual: boolean) {
  return manual && round.type !== "final" ? match.advanceCount ?? round.advanceCount : 1;
}
/** 次のラウンド。3位決定戦（ビリヤードだけ）は勝ち上がりの先ではないので飛ばす。 */
function nextRoundOf(rounds: PubCsRound[], index: number) {
  return rounds.slice(index + 1).find((r) => r.type !== "third");
}
/** 「1位が決勝へ」「上位2名が準決勝へ」「1位が優勝」。winner＝勝者を申告する種目は「勝者が決勝へ」「勝者が3位」「勝者が優勝」。 */
function advanceText(count: number, next: PubCsRound | undefined, final: boolean, winner = false, third = false) {
  if (winner) return third ? "勝者が3位" : final || !next ? "勝者が優勝" : `勝者が${next.label}へ`;
  if (final || !next) return "1位が優勝";
  return count > 1 ? `上位${count}名が${next.label}へ` : `1位が${next.label}へ`;
}
/** 最初に開くラウンド: 自分の未確定の卓 → 未確定の卓がある最初 → 最後。 */
function defaultRoundIndex(rounds: PubCsRound[]) {
  const mine = rounds.findIndex((r) => r.matches.some((m) => !isDone(m) && m.players.some((p) => p.isMe)));
  if (mine >= 0) return mine;
  const open = rounds.findIndex((r) => r.matches.some((m) => !isDone(m)));
  return open >= 0 ? open : rounds.length - 1;
}

type ReportBody = { points?: number; rank?: number; tieRank?: number; winner?: "me" | "opponent"; auto?: boolean; expectedStatus?: PubCsMatch["status"]; tiebreakRound?: number;
  /** 欠席: 同卓の人を卓の中の並び位置で指す（画面は相手の ID を持たない） */
  action?: "absent" | "redoRequest" | "redoWithdraw" | "redoApprove" | "redoReject"; targetIndex?: number; absent?: boolean;
  /** 承認・却下: 画面で見ていた申請の時刻（差し替えられた申請を承認しない） */
  requestedAt?: string };

/** 参加受付と公開トーナメントを表示する。game の既定は麻雀（呼び出し元を変えなくてよいように）。 */
export function MahjongCsView({ game = "mahjong" }: { game?: CsGame } = {}) {
  const rules = CS_RULES[game];
  const unit = rules.unit;
  const winner = rules.report === "winner";
  const [event, setEvent] = useState<PubCsEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [inputMatch, setInputMatch] = useState<PubCsMatch | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  // 麻雀の「来ていた」申請: 持ち点のシートに確認の段が無いので、送る前にここで確認する
  const [redoConfirm, setRedoConfirm] = useState<{ matchId: string; body: ReportBody } | null>(null);
  const [busy, setBusy] = useState(false);
  // null = 自動選択。利用者が切り替えたら自動更新後もその選択を保つ（CSが変わる・組み直されて見つからなければ自動へ戻す）。
  const [pickedRound, setPickedRound] = useState<{ csEventId: string; label: string } | null>(null);
  const tabListRef = useRef<HTMLDivElement>(null);

  const load = useCallback((): Promise<boolean> => {
    return fetch(`/api/${game}/cs`, { credentials: "include" })
      .then((r) => r.json())
      .then((cs) => { setEvent(cs.event ?? null); return true; })
      .catch(() => false)
      .finally(() => setLoading(false));
  }, [game]);

  useEffect(() => {
    load();
  }, [load]);
  // 他の参加者の申告・ラウンド進行を追従（load は loading を上げないのでちらつかない）。
  // シートを閉じたあとに残る 409 のエラー文（卓の状態が変わった）は、取り直しが成功したら消す。
  useAutoRefresh(() => { load().then((ok) => { if (ok && !inputMatch) setInputError(null); }); }, 15000);

  const openInput = (m: PubCsMatch) => {
    setInputError(null);
    setInputMatch(m);
  };

  // 選んだタブが横スクロールの外に出ないよう寄せる（jsdom には scrollTo が無い）。
  const selectedLabel = (() => {
    if (!event?.rounds.length) return null;
    const picked = pickedRound?.csEventId === event.csEventId
      ? event.rounds.find((r) => r.label === pickedRound.label) : undefined;
    return (picked ?? event.rounds[defaultRoundIndex(event.rounds)]).label;
  })();
  useEffect(() => {
    // scrollIntoView はページ全体も縦に動かすので使わない。タブ列の横位置だけを動かす。
    const list = tabListRef.current;
    const tab = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (list && tab) list.scrollTo?.({ left: tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2 });
  }, [selectedLabel]);

  // DEV-ONLY（develop 専用 / main へ入れない）: デモCSのみ結果入力UIを出す。本番は false。
  const demo = isDevLoginEnabled() && !!event?.demoDummy;

  const reportMatch = useCallback(
    async (csEventId: string, matchId: string, body: ReportBody) => {
      setBusy(true);
      setInputError(null);
      try {
        const res = await fetch(`/api/${game}/cs/match`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ csEventId, matchId, ...body }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setInputError(data?.error ?? "反映に失敗しました");
          // 画面で見ていた卓の状態が古かった（ポーカーだけ expectedStatus を送る）: その場でやり直しても同じ 409 が続くので
          // シートを閉じて CS を取り直す。エラー文は閉じたあとの画面に出す（麻雀は expectedStatus を送らないので従来どおり）。
          // 申請・承認・却下の 409（申請が変わった・次の卓が始まった）も同じ: 取り直してお知らせを今の状態にする
          if (res.status === 409 && (body.expectedStatus || body.action?.startsWith("redo"))) {
            await load();
            setInputMatch(null);
          }
          return;
        }
        // 全員入力済みだが合計が合わない（未確定）→ 再入力を促す。
        if (data.mismatch) {
          setInputError(data.error ?? "同卓の合計点が合っていません。各自の点数を見直してください。");
          await load();
          return;
        }
        // シートを閉じるのは取り直しのあと（先に閉じると、更新前の表示が1〜2秒見える）。その間は busy で送信できない
        await load();
        setInputMatch(null);
      } catch {
        // 通信そのものの失敗。確認シートは呼び出し側で閉じるので、エラー文を画面に残す
        setInputError("通信に失敗しました。もう一度お試しください");
      } finally {
        setBusy(false);
      }
    },
    [load, game]
  );

  // WP6: CS 自己エントリー（受付は status="setup" の間のみ）。
  const [entryError, setEntryError] = useState<string | null>(null);
  const toggleEntry = useCallback(
    async (join: boolean) => {
      setBusy(true);
      setEntryError(null);
      try {
        const res = await fetch(`/api/${game}/cs/entry`, {
          method: join ? "POST" : "DELETE",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setEntryError(data?.error ?? (join ? "エントリーに失敗しました" : "取消に失敗しました"));
        }
        await load();
      } catch {
        setEntryError("通信に失敗しました。もう一度お試しください");
      } finally {
        setBusy(false);
      }
    },
    [load, game]
  );

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <div className="w-6 h-6 rounded-full animate-spin border-2 border-t-transparent" style={{ borderColor: "rgba(35,147,94,.3)", borderTopColor: "transparent" }} />
      </div>
    );
  }
  if (!event) {
    return (
      <GlassCard className="text-center py-10">
        <p className="text-[15px] text-[color:var(--eb-ink-muted)]">チャンピオンシップはまだ開催されていません</p>
      </GlassCard>
    );
  }

  const manual = event.capacity != null;
  const champ = event.champion;
  const hasSeed = event.entrants.some((player) => player.seed)
    || event.rounds.some((round) => round.matches.some((match) => match.players.some((player) => player.seed)));
  const rounds = event.rounds;
  const roundIdx = Math.max(0, rounds.findIndex((r) => r.label === selectedLabel));
  const round = rounds[roundIdx];
  const nextRound = nextRoundOf(rounds, roundIdx);
  const finalRound = rounds.find((r) => r.type === "final") ?? rounds[rounds.length - 1];
  const finalMatch = finalRound?.matches[0];
  // 表彰台は決勝卓の確定だけで出す（status だけでは仮の着順が出てしまう）。
  // 3位決定戦（ビリヤードだけ）があれば、それも確定してから出す（銅が決まる前に表彰しない）。
  const finished = finalMatch != null && isDone(finalMatch)
    && rounds.every((r) => r.type !== "third" || r.matches.every(isDone));
  const podium = finished && finalMatch ? podiumPlayers(event.podium, finalMatch.players) : [];
  // 表彰に入った本人への一言。ビリヤードの3位は3位決定戦の勝者（決勝卓にいないので podium からは自分と分からない）。欠席者は表彰しない
  const myPlace = !finished ? undefined
    : podium.find((p) => p.isMe && p.rank != null && p.rank <= 3)?.rank
      ?? (rounds.some((r) => r.type === "third" && r.matches.some((m) => m.players.some((p) => p.isMe && p.rank === 1 && !p.absent))) ? 3 : undefined);
  const myMatch = rounds.flatMap((r, i) => r.matches.map((m) => ({ m, r, next: nextRoundOf(rounds, i) })))
    // 欠席で確定した卓も、本人がやり直せる間は「あなたの卓」に出す
    .find(({ m }) => (!isDone(m) || m.canRedo) && m.players.some((p) => p.isMe));
  const passCounts = round ? round.matches.map((m) => passCountOf(m, round, manual)) : [];
  const uniformPass = passCounts.every((c) => c === passCounts[0]);

  return (
    <div className={manual ? "flex min-w-0 max-w-full flex-col gap-4" : "flex flex-col gap-4"}>
      {/* イベントヘッダー */}
      <GlassCard className="text-center">
        <div className="truncate text-[20px] font-bold text-[color:var(--eb-ink)]">{event.name}</div>
        <div className="whitespace-nowrap text-[14px] text-[color:var(--eb-ink-muted)] mt-0.5">開催日 {eventDateLabel(event.eventDate)}</div>
        <p
          className={`${manual ? "text-[15px]" : "text-[14px]"} text-[color:var(--eb-ink-muted)] leading-relaxed mt-3`}
        >
          {winner ? (
            "各卓の勝者が勝ち上がり、決勝の勝者が優勝。"
          ) : manual || game !== "mahjong" ? (
            "各卓の上位が勝ち上がり、決勝1位が優勝。"
          ) : (
            <>
              M1リーグ所属者は<b className="text-[color:var(--eb-ink)]">準決勝シード</b>
              {"（S）。各卓の上位が勝ち上がり、決勝1位が優勝。"}
            </>
          )}
        </p>
        {manual && hasSeed && (
          <p className="mt-1 text-[15px] text-[color:var(--eb-ink-muted)]">S＝シード（予選免除）</p>
        )}
      </GlassCard>

      {!manual && event.status === "setup" && (
        <GlassCard>このCSは旧形式のため参加受付をしていません</GlassCard>
      )}

      {manual && (event.status === "entry" || event.status === "closed" || event.status === "setup"
        || event.myEntry?.state === "waitlisted") && (
        <CapacityEntryPanel event={event} busy={busy} error={entryError} onToggle={toggleEntry} />
      )}

      {rounds.length === 0 ? (
        <GlassCard className="text-center py-10">
          <p className="text-[15px] text-[color:var(--eb-ink-muted)]">トーナメント表はまだ公開されていません</p>
        </GlassCard>
      ) : (
        <>
          {myPlace != null && (
            <section aria-label="あなたの結果">
              <GlassCard tone="gold" className="text-center">
                <p className="text-[20px] font-bold text-[color:var(--eb-ink)]">{myPlace === 1 ? "優勝おめでとうございます" : `${myPlace}位でした`}</p>
                <p className="mt-1 text-[15px] text-[color:var(--eb-ink-muted)]">{myPlace === 1 ? "あなたが優勝です。" : "入賞おめでとうございます。"}</p>
              </GlassCard>
            </section>
          )}
          {finished && finalMatch && (
            <Podium champ={champ} players={podium} unit={unit} showPoints={!winner}
              places={Math.max(finalMatch.players.length, rounds.some((r) => r.type === "third") ? 3 : 0)} />
          )}

          {inputError && !inputMatch && (
            <GlassCard>
              <p role="alert" className="text-[15px] font-bold text-[color:var(--eb-coral-text)]">{inputError}</p>
            </GlassCard>
          )}

          {rounds.some((r) => r.matches.some((m) => m.redoRequest)) && (
            <section aria-label="欠席の申請" className="flex flex-col gap-2">
              {rounds.flatMap((r) => r.matches).filter((m) => m.redoRequest).map((m) => (
                // 申請が差し替わったら作り直す（開いていた確認を閉じる。見ていない値を承認させない）
                <RedoNotice key={`${m.matchId}:${m.redoRequest!.requestedAt}`} match={m} rules={rules} busy={busy}
                  onAct={(action) => reportMatch(event.csEventId, m.matchId,
                    action === "redoWithdraw" ? { action } : { action, requestedAt: m.redoRequest!.requestedAt })} />
              ))}
            </section>
          )}

          {myMatch && (
            <section aria-label="あなたの卓">
              <MatchCard
                match={myMatch.m}
                round={myMatch.r}
                next={myMatch.next}
                mine
                demo={demo}
                manual={manual}
                rules={rules}
                running={event.status === "running"}
                busy={busy}
                onInput={() => openInput(myMatch.m)}
                onAbsent={(targetIndex, absent) => reportMatch(event.csEventId, myMatch.m.matchId,
                  { action: "absent", targetIndex, absent, expectedStatus: myMatch.m.status })}
                onRedoRequest={() => reportMatch(event.csEventId, myMatch.m.matchId, { action: "redoRequest", expectedStatus: myMatch.m.status })}
              />
            </section>
          )}

          <div ref={tabListRef} role="tablist" aria-label="ラウンド" className="relative -mx-4 flex gap-2 overflow-x-auto px-4">
            {rounds.map((r, i) => {
              const done = r.matches.length > 0 && r.matches.every(isDone);
              const selected = i === roundIdx;
              return (
                <button
                  key={i}
                  id={`cs-round-tab-${i}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="cs-round-panel"
                  onClick={() => setPickedRound({ csEventId: event.csEventId, label: r.label })}
                  className="h-11 min-w-fit flex-1 whitespace-nowrap rounded-xl px-3 text-[14px] max-[360px]:text-[13px] font-bold transition-colors"
                  style={selected
                    ? { background: "var(--eb-ink)", color: "#fff" }
                    : done
                      ? { background: GREEN_TINT, color: "var(--eb-green-text)" }
                      : { background: "var(--eb-tint)", color: "var(--eb-ink-muted)" }}
                >
                  {done ? "✓ " : ""}{r.label}
                </button>
              );
            })}
          </div>

          <div id="cs-round-panel" role="tabpanel" aria-labelledby={`cs-round-tab-${roundIdx}`} className="flex flex-col gap-3">
            <div>
              <div className="text-[22px] font-bold text-[color:var(--eb-ink)]">{round.label}</div>
              <div className="text-[14px] text-[color:var(--eb-ink-muted)]">
                {round.matches.length}卓
                {uniformPass && passCounts.length > 0
                  && `・${passCounts.length > 1 ? "各卓" : ""}${advanceText(passCounts[0], nextRound, round.type === "final", winner, round.type === "third")}`}
              </div>
            </div>
            {round.matches.map((m) => (
              <MatchCard
                key={m.matchId}
                match={m}
                round={round}
                next={nextRound}
                hideReport={m.matchId === myMatch?.m.matchId}
                demo={demo}
                manual={manual}
                rules={rules}
                running={event.status === "running"}
                onInput={() => openInput(m)}
              />
            ))}
          </div>
        </>
      )}

      {inputMatch && event && (() => {
        // 来なかった本人（持ち点なしの欠席）は、卓が追加勝負中でも「自分の結果」の申告シートを出す（サーバーは持ち点・勝敗として受ける）。
        // 確定済みの卓では、同じシートの値を「来ていた」申請として送る（承認されるまで卓は動かない）。
        // 画面で見ていた実際の状態は expectedStatus で送る（古い画面からの操作をサーバーが弾けるように）
        const rejoin = inputMatch.players.some((p) => p.isMe && p.absent) && (inputMatch.canRedo === true || inputMatch.status !== "tiebreak"
          || inputMatch.players.some((p) => p.isMe && p.points == null));
        return (
          <CsInputSheet
            match={rejoin ? { ...inputMatch, status: "reporting" } : inputMatch}
            manual={manual}
            rules={rules}
            round={event.rounds.find((round) => round.matches.some((match) => match.matchId === inputMatch.matchId))}
            busy={busy}
            error={inputError}
            request={rejoin && inputMatch.canRedo === true}
            onClose={() => {
              setInputMatch(null);
              setInputError(null);
            }}
            onReport={(body) => {
              if (!rejoin || body.auto) return reportMatch(event.csEventId, inputMatch.matchId, body);
              const sent: ReportBody = { ...(inputMatch.canRedo ? { action: "redoRequest" } : {}), ...body, expectedStatus: inputMatch.status };
              if (inputMatch.canRedo && game === "mahjong") {
                setInputMatch(null);
                return setRedoConfirm({ matchId: inputMatch.matchId, body: sent });
              }
              return reportMatch(event.csEventId, inputMatch.matchId, sent);
            }}
          />
        );
      })()}
      {redoConfirm && event && (
        <BottomSheet open title="来ていたことを申請する" onClose={() => setRedoConfirm(null)}>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">
            持ち点 {(redoConfirm.body.points ?? 0).toLocaleString("en-US")}点 で、来ていたことを申請します。同卓の人が承認すると結果を決め直します
          </p>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setRedoConfirm(null)}>戻る</Button>
            <Button variant="primary" disabled={busy}
              onClick={async () => { await reportMatch(event.csEventId, redoConfirm.matchId, redoConfirm.body); setRedoConfirm(null); }}>申請する</Button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

/** 定員ありの受付状態とページ内の取消確認を表示する。 */
function CapacityEntryPanel({ event, busy, error, onToggle }: {
  event: PubCsEvent;
  busy: boolean;
  error: string | null;
  onToggle: (join: boolean) => Promise<void>;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const mine = event.myEntry;
  useEffect(() => {
    setConfirmCancel(false);
  }, [mine?.state]);
  const waiting = mine?.state === "waitlisted";
  const now = Date.now();
  const closed = ["closed", "running", "finished"].includes(event.status)
    || (event.entryClosesAt != null && now >= Date.parse(event.entryClosesAt));
  const beforeOpen = event.entryOpensAt != null && now < Date.parse(event.entryOpensAt);
  const formatTime = (value: string) => new Date(value).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  });

  if (closed) {
    return (
      <GlassCard className="text-[15px] text-[color:var(--eb-ink)]">
        {mine?.state === "confirmed"
          ? "参加確定。対戦表を準備中です"
          : waiting ? "キャンセル待ちのまま締め切られました" : "参加受付は終了しました"}
      </GlassCard>
    );
  }
  if (beforeOpen || event.status === "setup") {
    return (
      <GlassCard className="text-[15px] text-[color:var(--eb-ink-muted)]">
        {event.entryOpensAt
          ? `参加受付は ${formatTime(event.entryOpensAt)} から` : "参加受付は準備中です"}
      </GlassCard>
    );
  }

  return (
    <GlassCard className="flex min-w-0 flex-col gap-3 text-[15px] text-[color:var(--eb-ink)]">
      <p className="font-bold">定員 {event.capacity}名 / 参加確定 {event.confirmedCount}名</p>
      {event.entryClosesAt && <p>締切：{formatTime(event.entryClosesAt)}</p>}
      <p>参加できるのはリーグ戦に1回以上出た人です</p>
      {mine && (
        <div>
          <StatusPill tone={waiting ? "gold" : "green"}>
            {waiting
              ? `キャンセル待ち${mine.waitlistPosition == null ? "" : ` ${mine.waitlistPosition}番目`}`
              : "参加確定"}
          </StatusPill>
        </div>
      )}
      {waiting && <p>繰り上がるとここが『参加確定』に変わります（通知は届きません）</p>}
      {error && <p role="alert" className="text-[color:var(--eb-coral-text)]">{error}</p>}
      {mine ? (
        confirmCancel ? (
          <div className="flex flex-col gap-3">
            <p>{waiting ? "キャンセル待ちを取り消しますか？" : "参加を取り消しますか？"}</p>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirmCancel(false)}>戻る</Button>
            <Button variant="danger" disabled={busy} onClick={async () => {
              try {
                await onToggle(false);
              } finally {
                setConfirmCancel(false);
              }
            }}>取り消す</Button>
          </div>
        ) : (
          <Button variant="secondary" disabled={busy} onClick={() => setConfirmCancel(true)}>参加をやめる</Button>
        )
      ) : (
        <Button disabled={busy} onClick={() => onToggle(true)}>参加する</Button>
      )}
    </GlassCard>
  );
}

/** CS 自己エントリーパネル（受付中のみ表示）。参加/取消と現在の参加者数。 */
function CsEntryPanel({
  entered,
  count,
  busy,
  error,
  onToggle,
}: {
  entered: boolean;
  count: number;
  busy: boolean;
  error: string | null;
  onToggle: (join: boolean) => void;
}) {
  return (
    <GlassCard className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="whitespace-nowrap text-[18px] max-[400px]:text-[17px] max-[360px]:text-[16px] font-bold text-[color:var(--eb-ink)]">チャンピオンシップに参加</div>
          <div className="text-[15px] text-[color:var(--eb-ink-muted)] mt-0.5">
            どなたでも参加できます（現在 {count} 名エントリー中）
          </div>
        </div>
        {entered && <StatusPill tone="green" className="shrink-0">参加中</StatusPill>}
      </div>
      {error && <div className="text-[13px] font-bold text-[color:var(--eb-coral-text)]">{error}</div>}
      {entered ? (
        <Button variant="secondary" onClick={() => onToggle(false)} disabled={busy}>
          エントリーを取り消す
        </Button>
      ) : (
        <Button variant="primary" onClick={() => onToggle(true)} disabled={busy}>
          CSに参加する
        </Button>
      )}
    </GlassCard>
  );
}

/** podium（ポーカー）があればその金銀銅を1〜3位の選手として並べ、点数は決勝卓から着順で引く（決勝の1〜3位は必ず別順位）。無ければ決勝卓の着順のまま。 */
function podiumPlayers(podium: PubCsEvent["podium"], finalPlayers: PubCsPlayer[]): PubCsPlayer[] {
  // 欠席者は表彰しない（欠席者は必ず出席者の後ろの順位なので、除いても順位は詰まらない）
  if (!podium) return byRank(finalPlayers.filter((p) => !p.absent));
  return [podium.gold, podium.silver, podium.bronze].flatMap((p, i) => {
    if (!p) return [];
    const onTable = finalPlayers.find((x) => x.rank === i + 1);
    return [{ displayName: p.displayName, pictureUrl: p.pictureUrl ?? onTable?.pictureUrl, points: onTable?.points ?? null,
      rank: i + 1, seed: onTable?.seed ?? false, isMe: onTable?.isMe ?? false }];
  });
}

/** 表彰台（大会終了後）。1位は champion を優先し、点数は決勝卓の持ち点（ポーカーはチップ）。 */
/** places: その大会にある順位の数（決勝卓の人数。3位決定戦があれば3）。ある順位が欠席で空いたときだけ「該当なし」を出す。 */
function Podium({ champ, players, unit, showPoints = true, places = 3 }: { champ: PubCsEvent["champion"]; players: PubCsPlayer[]; unit: string; showPoints?: boolean; places?: number }) {
  const first = players.find((p) => p.rank === 1);
  const winner = champ ?? first;
  if (!winner) return null;
  const minor = [2, 3].filter((rank) => rank <= places || players.some((p) => p.rank === rank))
    .map((rank) => players.find((p) => p.rank === rank));
  return (
    <section aria-label="表彰台" className="flex flex-col gap-3">
      <GlassCard tone="gold" className="flex flex-col items-center text-center">
        <StatusPill tone="gold">優勝</StatusPill>
        <Avatar src={winner.pictureUrl} name={winner.displayName} size={72} className="mt-3" style={{ boxShadow: `0 0 0 3px ${MEDAL[1]}` }} />
        <div className="mt-2 text-[20px] font-bold text-[color:var(--eb-ink)]">{winner.displayName}</div>
        {showPoints && first?.points != null && first.displayName === winner.displayName && (
          <div className="text-[14px] text-[color:var(--eb-ink-muted)] tabular-nums">決勝 {fmtPoints(first.points)}{unit}</div>
        )}
      </GlassCard>
      {/* 欠席などで2位・3位が空いたときも枠は残し、「該当なし」と出す（2人の決勝で3位の枠は作らない） */}
      {minor.length > 0 && <div className="grid grid-cols-2 gap-3">
        {minor.map((p, i) => (
          <div key={i} className="eb-glass flex flex-col items-center rounded-[20px] p-4 text-center" style={{ borderColor: MEDAL[i + 2], borderWidth: 2 }}>
            <div className="text-[13px] font-bold" style={{ color: MEDAL[i + 2] }}>{i + 2}位</div>
            {p ? (
              <>
                <Avatar src={p.pictureUrl} name={p.displayName} size={44} className="mt-1" />
                <div className="mt-1 w-full truncate text-[15px] font-bold text-[color:var(--eb-ink)]">{p.displayName}</div>
                {showPoints && p.points != null && <div className="text-[13px] text-[color:var(--eb-ink-muted)] tabular-nums">{fmtPoints(p.points)}{unit}</div>}
              </>
            ) : (
              <div className="mt-1 flex flex-1 items-center text-[15px] text-[color:var(--eb-ink-muted)]">該当なし</div>
            )}
          </div>
        ))}
      </div>}
    </section>
  );
}

/** 1卓カード。mine＝「あなたの卓」セクション（金枠）。hideReport＝同じ卓が「あなたの卓」に出ているので一覧側のボタンを省く。 */
function MatchCard({
  match,
  round,
  next,
  mine = false,
  hideReport = false,
  demo,
  manual,
  rules,
  running,
  busy = false,
  onInput,
  onAbsent,
  onRedoRequest,
}: {
  match: PubCsMatch;
  round: PubCsRound;
  next: PubCsRound | undefined;
  mine?: boolean;
  hideReport?: boolean;
  demo: boolean;
  manual: boolean;
  rules: GameCsRules;
  running: boolean;
  busy?: boolean;
  onInput: () => void;
  /** 「あなたの卓」だけ: 同卓の人を欠席にする／取り消す */
  onAbsent?: (targetIndex: number, absent: boolean) => void | Promise<void>;
  /** 「あなたの卓」だけ: 値を添えない「来ていた」申請（追加勝負の値を出さずに欠席にされた人） */
  onRedoRequest?: () => void | Promise<void>;
}) {
  const [absentAsk, setAbsentAsk] = useState<number | null>(null);
  const [redoAsk, setRedoAsk] = useState(false);
  const done = isDone(match);
  const pendingSeats = manual ? match.pendingSeats ?? [] : [];
  // 席が埋まった卓だけ申告できる（麻雀は4人固定、ポーカーは minSeats 以上）。旧形式は麻雀だけ申告できる。
  // 前の卓の「来ていた」申請が承認待ちの間は申告できない（サーバーも 409。欠席の操作も一緒に止める）
  const waitingRedo = manual && !done && match.waitingUpstreamRedo === true;
  const canReport = manual
    ? running && match.players.length >= rules.minSeats && pendingSeats.length === 0 && !waitingRedo
    : rules.game === "mahjong";
  const me = match.players.find((p) => p.isMe);
  const iAmIn = me != null;
  const tiebreak = match.status === "tiebreak";
  const winner = rules.report === "winner";
  // 追加勝負の途中は、今の回の値まで出して「申告済み」
  const reported = (p: PubCsPlayer) => (winner ? p.claimed === true : p.points != null && !p.tiebreakPending);
  // 欠席の操作は、申告できる自分の卓だけ。欠席にできるのは未申告の人で、点数の種目は自分が申告済みのとき（サーバーも同じ条件で確かめる）
  const canAbsent = onAbsent != null && !done && iAmIn && canReport && running;
  // 追加勝負の途中は、同じ同点の組で今の回を出し終えた人だけ（組の外の人は押せない）
  const canMark = canAbsent && !me.absent && (winner || reported(me)) && (!tiebreak || match.tiebreakMine === true);
  // 欠席にされた本人。確定済みの卓は「来ていた」と申請して、同卓の人に承認してもらう（canRedo）。
  // 未確定の卓は自分の結果を申告すれば欠席が外れる: 持ち点が無ければ持ち点、追加勝負の値を出さずに欠席にされた人（持ち点あり）は追加勝負の値
  const redo = onAbsent != null && done && match.canRedo === true;
  const absentPick = me?.absent === true && tiebreak && !winner && me.points != null;
  const meAbsent = me?.absent === true && !absentPick && (redo || (!hideReport && !done && canReport));
  // 確定済みの卓で持ち点が残っている人は、値を添えずに申請する（勝者を申告する種目は確定時に points が入るので見ない）
  const redoNoValue = redo && !winner && me?.points != null;
  // 麻雀の tiebreak は「同点の人が着順を選ぶ」（追加の勝負はしない）
  const pickRank = rules.game === "mahjong";
  const disputed = match.status === "disputed";
  const third = round.type === "third";
  const final = round.type === "final" || !next;
  const passCount = passCountOf(match, round, manual);
  const advance = advanceText(passCount, next, final, winner, third);
  const players = done ? byRank(match.players) : match.players;
  return (
    <GlassCard tone={mine ? "gold" : iAmIn ? "green" : "default"} padding="md">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[17px] font-bold text-[color:var(--eb-ink)]">{match.label}</div>
          <div className="text-[13px] text-[color:var(--eb-ink-muted)]">{mine ? `あなたの卓・${advance}` : advance}</div>
        </div>
        {done ? (
          <StatusPill tone="green">確定</StatusPill>
        ) : tiebreak ? (
          <StatusPill tone="gold">{rules.tiebreakLabel}</StatusPill>
        ) : disputed ? (
          <StatusPill tone="coral">確認待ち</StatusPill>
        ) : pendingSeats.length > 0 ? (
          <StatusPill tone="muted">勝ち上がり待ち</StatusPill>
        ) : (
          <StatusPill tone="gold">結果待ち</StatusPill>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {players.map((p, i) => (
          <PlayerRow key={i} p={p} tiebreakLabel={rules.tiebreakLabel} done={done} advanced={done && !p.absent && p.rank != null && p.rank <= passCount} final={final} winner={winner} third={third}
            toThird={done && match.loserAdvances === true && p.rank === 2}
            action={!canAbsent || p.isMe ? undefined
              // 追加勝負の途中は同卓の人は取り消せない（サーバーが 409）
              : p.absent && tiebreak ? undefined
              : p.absent ? { label: "取り消す", ariaLabel: `${p.displayName}の欠席を取り消す`, disabled: busy, onClick: () => onAbsent(i, false) }
              : canMark && !reported(p) ? { label: "欠席にする", ariaLabel: `${p.displayName}を欠席にする`, disabled: busy, onClick: () => setAbsentAsk(i) }
              : undefined} />
        ))}
        {pendingSeats.map((label, i) => (
          <div key={i} className="flex h-10 items-center rounded-xl border border-dashed border-[color:var(--eb-line)] px-3 text-[13px] text-[color:var(--eb-ink-muted)]">
            {label.replace(/\s+(\d+位|勝者|敗者)$/, "の$1")}を待っています
          </div>
        ))}
      </div>
      {meAbsent && (
        <>
          <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">
            {redo ? "あなたは欠席になっています。来ていた場合は申請してください。同卓の人が承認すると結果を決め直します"
              : "あなたは欠席になっています。結果を申告すると欠席が外れます"}
          </p>
          <Button variant="primary" className="mt-3" disabled={busy} onClick={redoNoValue ? () => setRedoAsk(true) : onInput}>
            {redo ? "来ていたことを申請する" : winner ? "勝敗を申告" : "結果を申告"}
          </Button>
        </>
      )}
      {absentPick && !hideReport && canReport && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">
          あなたは欠席になっています。{pickRank ? "着順を選ぶ" : `${rules.tiebreakLabel}を申告する`}と欠席が外れます
        </p>
      )}
      {redoAsk && (
        <BottomSheet open title="来ていたことを申請する" onClose={() => setRedoAsk(false)}>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">同卓の人が承認すると、{pickRank ? "着順選び" : rules.tiebreakLabel}からやり直します</p>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setRedoAsk(false)}>戻る</Button>
            <Button variant="primary" disabled={busy} onClick={async () => { await onRedoRequest?.(); setRedoAsk(false); }}>申請する</Button>
          </div>
        </BottomSheet>
      )}
      {absentAsk != null && players[absentAsk] && (
        <BottomSheet open title="欠席にする" onClose={() => setAbsentAsk(null)}>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">{players[absentAsk].displayName}さんを欠席にします。欠席の人はこの卓で最下位になります</p>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setAbsentAsk(null)}>戻る</Button>
            <Button variant="danger" disabled={busy} onClick={async () => { await onAbsent?.(absentAsk, true); setAbsentAsk(null); }}>欠席にする</Button>
          </div>
        </BottomSheet>
      )}
      {/* 席がまだ埋まっていない卓は、席待ちの案内（上の「〜を待っています」）を優先する */}
      {waitingRedo && iAmIn && !hideReport && pendingSeats.length === 0 && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-ink-muted)]">前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。</p>
      )}
      {/* 麻雀（新方式）: 確定を止めている理由は、対象でない人にも見せる */}
      {!done && match.totalMismatch != null && (
        <p role="alert" className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">{mahjongTotalMessage(match.totalMismatch)}</p>
      )}
      {!done && match.rankConflict && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">着順が重なっています。同点の人は着順を選び直してください</p>
      )}
      {/* 自分の卓は本番でも申告可。デモは他卓を自動で進められる。 */}
      {!hideReport && !done && iAmIn && canReport && !meAbsent && (
        winner ? (
          // 勝者を申告する種目（ビリヤード）: 2人の申告が一致するまで出し直せる
          <>
            {disputed ? (
              <p role="alert" className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">申告が食い違っています。2人で確かめて、どちらかが出し直してください</p>
            ) : match.myClaim != null && (
              <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-green-text)]">申告済み・相手の申告待ち</p>
            )}
            {match.myClaim != null && (
              <p className="mt-1 text-[15px] text-[color:var(--eb-ink)]">あなたの申告: {match.myClaim === "me" ? "自分の勝ち" : "相手の勝ち"}</p>
            )}
            <Button variant={match.myClaim != null ? "secondary" : "primary"} onClick={onInput} className="mt-3">
              {disputed ? "申告を出し直す" : match.myClaim != null ? "申告を修正" : "勝敗を申告"}
            </Button>
          </>
        ) : tiebreak && !match.tiebreakMine ? (
          <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-ink-muted)]">{pickRank ? "同点の人が着順を選んでいます" : `${rules.tiebreakLabel}待ち`}</p>
        ) : (
          <>
            {tiebreak && match.tiebreakSubmitted && (
              <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-green-text)]">
                {pickRank ? "着順を選びました・同点の相手待ち" : `${rules.tiebreakLabel}申告済み・相手待ち`}
              </p>
            )}
            <Button variant="primary" onClick={onInput} className="mt-3">
              {tiebreak
                ? match.tiebreakSubmitted ? "申告を修正" : pickRank ? "着順を選ぶ" : `${rules.tiebreakLabel}を申告`
                : match.players.find((p) => p.isMe)?.points != null ? "申告を修正" : "結果を申告"}
            </Button>
          </>
        )
      )}
      {!mine && !done && !iAmIn && demo && canReport && (
        <button type="button" onClick={onInput} className="mt-2 self-start text-[13px] text-[color:var(--eb-ink-muted)] underline">
          この卓を進める（デモ）
        </button>
      )}
    </GlassCard>
  );
}

/** 確定済みの卓の「来ていた」申請のお知らせ。申請した本人には取り下げ、承認できる同卓の人には承認・却下（確認つき）を出す。 */
function RedoNotice({ match, rules, busy, onAct }: {
  match: PubCsMatch; rules: GameCsRules; busy: boolean;
  onAct: (action: "redoWithdraw" | "redoApprove" | "redoReject") => void | Promise<void>;
}) {
  const [ask, setAsk] = useState<"redoApprove" | "redoReject" | null>(null);
  const request = match.redoRequest;
  if (!request) return null;
  if (request.mine) {
    return (
      <GlassCard tone="gold" padding="md">
        <p className="text-[15px] font-bold text-[color:var(--eb-ink)]">{match.label}に来ていたことを申請中です。同卓の人の承認を待っています</p>
        <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => onAct("redoWithdraw")}>申請を取り下げる</Button>
      </GlassCard>
    );
  }
  const approve = ask === "redoApprove";
  const value = request.points != null
    ? <p className="mt-1 text-[15px] text-[color:var(--eb-ink)]">申請の{rules.scoreLabel}: {request.points.toLocaleString("en-US")}{rules.unit}</p>
    : request.winnerName != null
      ? <p className="mt-1 text-[15px] text-[color:var(--eb-ink)]">申請の結果: {request.winnerName}さんの勝ち</p>
      : null;
  return (
    <GlassCard tone="gold" padding="md">
      <p className="text-[15px] font-bold text-[color:var(--eb-ink)]">{request.displayName}さんから「{match.label}に来ていた」と申請がありました</p>
      {value}
      {request.approved ? (
        <p className="mt-3 text-[15px] text-[color:var(--eb-ink)]">承認しました。結果が変わるほかの人の承認を待っています</p>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => setAsk("redoReject")}>却下</Button>
          <Button variant="primary" disabled={busy} onClick={() => setAsk("redoApprove")}>承認</Button>
        </div>
      )}
      {ask && (
        <BottomSheet open title={approve ? "申請を承認する" : "申請を却下する"} onClose={() => setAsk(null)}>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">
            {approve
              ? `${request.displayName}さんが来ていたと認めます。この卓の結果を決め直し、次の卓へ進んだ人が入れ替わることがあります`
              : `${request.displayName}さんの申請を却下します。この卓の結果は変わりません`}
          </p>
          {value}
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setAsk(null)}>戻る</Button>
            <Button variant={approve ? "primary" : "danger"} disabled={busy} onClick={async () => { await onAct(ask); setAsk(null); }}>
              {approve ? "承認する" : "却下する"}
            </Button>
          </div>
        </BottomSheet>
      )}
    </GlassCard>
  );
}

/** 選手の行: [着順] [アバター] [名前＋補足] [点数]。確定した卓だけ着順と点数を出す。 */
function PlayerRow({ p, tiebreakLabel = "", done, advanced, final, winner = false, third = false, toThird = false, action }: {
  p: PubCsPlayer; tiebreakLabel?: string; done: boolean; advanced: boolean; final: boolean; winner?: boolean; third?: boolean; toThird?: boolean;
  /** 欠席にする／取り消す（同卓の人だけに出す） */
  action?: { label: string; ariaLabel: string; disabled?: boolean; onClick: () => void };
}) {
  // 勝者を申告する種目は確定まで points が空なので、申告済みかは claimed で見る
  const reported = winner ? p.claimed === true : p.points != null;
  const sub = p.absent ? "欠席" : done
    ? advanced ? (third ? "3位" : final && p.rank === 1 ? "優勝" : "次のラウンドへ進出") : toThird ? "3位決定戦へ" : null
    : p.tied ? `同点・${tiebreakLabel}` : reported ? "申告済み" : "まだ申告していません";
  return (
    <div
      data-cs-row
      data-advanced={advanced ? "true" : "false"}
      className="flex h-12 items-center gap-3 rounded-xl px-2"
      style={{ background: advanced ? GREEN_TINT : p.isMe ? GOLD_TINT : "transparent" }}
    >
      {done && (
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold tabular-nums"
          style={advanced ? { background: "var(--eb-green)", color: "#fff" } : { background: "var(--eb-tint)", color: "var(--eb-ink)" }}
        >
          {p.rank ?? "—"}
        </span>
      )}
      <Avatar src={p.pictureUrl} name={p.displayName} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-bold text-[color:var(--eb-ink)]">{p.displayName}</span>
          {p.isMe && <span className="shrink-0 text-[11px] font-bold text-[color:var(--eb-gold-text)]">あなた</span>}
          {p.seed && <span className="shrink-0 text-[11px] font-bold text-[color:var(--eb-ink-muted)]">シード</span>}
        </div>
        {sub && (
          <div className={`text-[12px] ${!done && reported ? "text-[color:var(--eb-green-text)]" : "text-[color:var(--eb-ink-muted)]"}`}>{sub}</div>
        )}
      </div>
      {action && (
        <button type="button" aria-label={action.ariaLabel} onClick={action.onClick} disabled={action.disabled}
          className="h-11 shrink-0 rounded-xl px-2 text-[14px] font-bold text-[color:var(--eb-ink-muted)] underline disabled:opacity-40">
          {action.label}
        </button>
      )}
      {done && (
        <span className="shrink-0 text-[15px] font-bold tabular-nums text-[color:var(--eb-ink)]">
          {winner ? (p.rank == null ? "—" : p.rank === 1 ? "勝" : "敗") : p.points != null ? fmtPoints(p.points) : "—"}
          {p.tiebreakValues && (
            <span className="block text-right text-[11px] font-bold text-[color:var(--eb-ink-muted)]">
              {tiebreakLabel} {p.tiebreakValues.map(fmtPoints).join(" / ")}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

/**
 * 結果申告シート。リーグ申告と同じ「自己申告」: 自分の点数＋順位だけを送る。
 * 自分が居ない卓（全ダミー）はデモ用に自動で進める。
 */
function CsInputSheet({
  match,
  manual,
  rules,
  round,
  busy,
  error,
  request = false,
  onClose,
  onReport,
}: {
  match: PubCsMatch;
  manual: boolean;
  rules: GameCsRules;
  round: PubCsEvent["rounds"][number] | undefined;
  busy: boolean;
  error: string | null;
  /** 確定済みの卓の「来ていた」申請として開いた（送信ボタンの文言を申請にする。麻雀は呼ぶ側で確認をはさむ） */
  request?: boolean;
  onClose: () => void;
  onReport: (body: ReportBody) => void;
}) {
  const submitLabel = request ? "申請する" : "申告する";
  const advancement = manual
    ? round?.type === "final" ? "決勝です。1位が優勝です。" : `上位${match.advanceCount ?? round?.advanceCount ?? 1}名が次へ進出。`
    : null;
  const n = match.players.length;
  const me = match.players.find((p) => p.isMe);
  const iAmIn = me != null;
  // 「申告を修正」で開いたときは前回の値を入れておく
  const [points, setPoints] = useState(me?.points != null ? String(Math.abs(me.points)) : "");
  // 持ち点欄は絶対値だけを持ち、符号はトグルで持つ。既定は＋。0点は符号に関わらず0。
  const [sign, setSign] = useState<1 | -1>(me?.points != null && me.points < 0 ? -1 : 1);
  const [rank, setRank] = useState<number | null>(null);
  const absPoints = Number(points);
  const pointsValid = points !== "" && Number.isInteger(absPoints) && absPoints % 100 === 0;
  const signedPoints = absPoints === 0 ? 0 : sign * absPoints;
  // 新方式は持ち点だけ（着順は全員そろった時点で持ち点から自動）。旧方式は今までどおり着順も選ぶ
  const canSubmit = iAmIn && pointsValid && (manual || rank !== null) && !busy;

  // 勝者を申告する種目（ビリヤード）・点数を申告する種目（ポーカー・ダーツ）は別シート（hooks の後ろで分岐する）。
  if (iAmIn && rules.report === "winner") {
    return (
      <WinnerInputSheet match={match} rules={rules} busy={busy} error={error} submitLabel={submitLabel} request={request}
        onClose={onClose} onReport={(winner) => onReport({ winner, expectedStatus: match.status })} />
    );
  }
  if (iAmIn && manual && rules.game === "mahjong" && match.status === "tiebreak") {
    return (
      <TieRankSheet match={match} busy={busy} error={error} onClose={onClose}
        onReport={(tieRank) => onReport({ tieRank, tiebreakRound: match.tiebreakRound, expectedStatus: "tiebreak" })} />
    );
  }
  if (iAmIn && rules.game !== "mahjong") {
    return (
      <ChipsInputSheet match={match} rules={rules} advancement={advancement} busy={busy} error={error} submitLabel={submitLabel}
        onClose={onClose} onReport={(points) => onReport({ points, expectedStatus: match.status,
          ...(match.status === "tiebreak" ? { tiebreakRound: match.tiebreakRound } : {}) })} />
    );
  }

  return (
    <BottomSheet open title={`${match.label} の結果`} onClose={onClose}>
      {iAmIn ? (
        <>
          <p className="text-[14px] text-[color:var(--eb-ink-muted)] mb-3">
            {manual
              ? "自分の持ち点だけを申告します（他の人の分は各自が申告）。着順は持ち点から自動で決まります。"
              : "自分の点数と順位だけを申告します（他の人の分は各自が申告）。"}
            {advancement ?? "1着のみ次へ進出。"}
          </p>

          <label className="block text-[14px] font-bold text-[color:var(--eb-ink)] mb-2">最終持ち点</label>
          <div className="flex items-center gap-2.5">
            <PointsSignToggle sign={sign} onChange={setSign} />
            <div className="flex flex-1 items-center h-14 rounded-2xl bg-white px-4 border border-[color:var(--eb-line)]">
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={points}
                onChange={(e) => setPoints(e.target.value.replace(/[^\d]/g, ""))}
                placeholder="25000"
                className="flex-1 w-full min-w-0 border-0 outline-none bg-transparent font-bold text-right text-[color:var(--eb-ink)] tabular-nums text-[26px]"
              />
              <span className="ml-2 shrink-0 text-[14px] font-bold text-[color:var(--eb-ink-muted)]">点</span>
            </div>
          </div>
          {n === 4 && <div className="text-[12px] text-[color:var(--eb-ink-muted)] mt-1.5">100点単位（同卓4人の合計が100,000点）。マイナス（箱下）は左の「−」を選択。</div>}

          {!manual && (
            <>
            <label className="block text-[14px] font-bold text-[color:var(--eb-ink)] mt-5 mb-2">卓内順位</label>
            <div className="flex gap-2">
              {Array.from({ length: n }, (_, i) => i + 1).map((r) => (
                <button
                  key={r}
                  onClick={() => setRank(r)}
                  className="flex-1 h-14 rounded-2xl text-[16px] font-bold transition-all"
                  style={
                    rank === r
                      ? { background: "var(--eb-green)", color: "#fff" }
                      : { background: "var(--eb-tint)", color: "var(--eb-ink)" }
                  }
                >
                  {r}<span className="text-[12px]">着</span>
                </button>
              ))}
            </div>
            </>
          )}
          <p className="text-[12px] text-[color:var(--eb-ink-muted)] mt-2.5">
            {advancement ?? "1着のみ次のラウンドへ進出します。"}
          </p>
          <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">{FINAL_NOTE}</p>

          {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}

          <div className="mt-6 flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              キャンセル
            </Button>
            <Button
              variant="primary"
              onClick={() => onReport(manual ? { points: signedPoints, expectedStatus: match.status } : { points: signedPoints, rank: rank! })}
              disabled={!canSubmit}
              loading={busy}
            >
              {request ? "確認へ進む" : "申告する"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[14px] text-[color:var(--eb-ink-muted)] mb-3">この卓に自分は居ません。デモ検証のため自動で結果を入れて進めます（本番は各自が申告）。</p>
          <div className="flex flex-col gap-1.5 mb-4">
            {match.players.map((p, i) => (
              <div key={i} className="flex items-center gap-2 px-3 py-2 rounded-xl min-w-0" style={{ background: "var(--eb-tint)" }}>
                <Avatar src={p.pictureUrl} name={p.displayName} size={28} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-[color:var(--eb-ink)]">{p.displayName}</span>
              </div>
            ))}
          </div>
          {error && <p className="mb-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
          <Button variant="ghost" onClick={() => onReport({ auto: true })} loading={busy}>
            この卓を自動で進める（デモ）
          </Button>
        </>
      )}
    </BottomSheet>
  );
}

/**
 * 麻雀（新方式）の同点の人が、同点の人の中での着順を選ぶシート。選べるのは同点の人の位置だけ（サーバーが返す）。
 * 選んだ着順が重なったら、その人たちだけ選び直しになる。
 */
function TieRankSheet({ match, busy, error, onClose, onReport }: {
  match: PubCsMatch;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onReport: (tieRank: number) => void;
}) {
  const [picked, setPicked] = useState<number | null>(match.tiebreakValue ?? null);
  return (
    <BottomSheet open title={`${match.label} の着順`} onClose={onClose}>
      <p className="text-[14px] text-[color:var(--eb-ink-muted)] mb-3">
        持ち点が同点の人がいます。同点の人どうしで決めた自分の着順を選んでください。
      </p>
      <div className="flex gap-2">
        {(match.tieRankOptions ?? []).map((r) => (
          <button
            key={r}
            type="button"
            aria-label={`${r}着`}
            aria-pressed={picked === r}
            onClick={() => setPicked(r)}
            className="flex-1 h-14 rounded-2xl text-[16px] font-bold transition-all"
            style={picked === r ? { background: "var(--eb-green)", color: "#fff" } : { background: "var(--eb-tint)", color: "var(--eb-ink)" }}
          >
            {r}<span className="text-[12px]">着</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">同点の全員が選ぶと確定し、そのあとは直せません。</p>
      {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
      <div className="mt-6 flex gap-2">
        <Button variant="ghost" onClick={onClose}>キャンセル</Button>
        <Button variant="primary" onClick={() => onReport(picked!)} disabled={picked === null || busy} loading={busy}>申告する</Button>
      </div>
    </BottomSheet>
  );
}

const CHIPS_MAX = 1_000_000;

/**
 * 点数を申告する種目（ポーカー・ダーツ）の申告シート: 値1つだけ（着順は送らない）。追加勝負中の対象者は同じ欄で追加勝負の値を送る。
 * 見出し（終了時のチップ／カウントアップの点数）と単位はルール表から。
 * 全員の申告がそろった瞬間に確定し、次の卓に申告が入ると直せないので、送る前に画面内で1回確認する（confirm() は LINE で使わない）。
 */
function ChipsInputSheet({ match, rules, advancement, busy, error, submitLabel, onClose, onReport }: {
  match: PubCsMatch;
  rules: GameCsRules;
  advancement: string | null;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onClose: () => void;
  onReport: (points: number) => void;
}) {
  const tiebreak = match.status === "tiebreak";
  const label = tiebreak ? `${rules.tiebreakLabel}の${rules.scoreLabel}` : rules.reportLabel;
  // 「申告を修正」で開いたときは前回の値を入れておく（追加勝負中は今の回に送った値）
  const previous = tiebreak ? match.tiebreakValue : match.players.find((p) => p.isMe)?.points;
  const [chips, setChips] = useState(previous != null ? String(previous) : "");
  const [confirming, setConfirming] = useState(false);
  const value = Number(chips);
  const valid = chips !== "" && Number.isInteger(value) && value >= 0 && value <= CHIPS_MAX;

  return (
    <BottomSheet open title={`${match.label} の結果`} onClose={onClose}>
      {confirming ? (
        <>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">
            {tiebreak
              ? `${rules.tiebreakLabel}の${fmtPoints(value)}${rules.unit}で申告します。よろしいですか？`
              : `${fmtPoints(value)}${rules.unit}で申告します。よろしいですか？`}
          </p>
          <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">
            {FINAL_NOTE}
          </p>
          {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>戻る</Button>
            <Button variant="primary" onClick={() => onReport(value)} disabled={busy} loading={busy}>{submitLabel}</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[14px] text-[color:var(--eb-ink-muted)] mb-3">
            {tiebreak
              ? `同点のため${rules.tiebreakLabel}です。${rules.tiebreakLabel}の${rules.scoreLabel}を申告してください。`
              : `自分の${label}だけを申告します（他の人の分は各自が申告）。`}
            {advancement ?? ""}
          </p>
          <label htmlFor="cs-chips-input" className="block text-[14px] font-bold text-[color:var(--eb-ink)] mb-2">{label}</label>
          <div className="flex items-center h-14 rounded-2xl bg-white px-4 border border-[color:var(--eb-line)]">
            <input
              id="cs-chips-input"
              type="text"
              inputMode="numeric"
              autoFocus
              aria-label={label}
              value={chips}
              onChange={(e) => setChips(e.target.value.replace(/[^\d]/g, ""))}
              placeholder="0"
              className="flex-1 w-full min-w-0 border-0 outline-none bg-transparent font-bold text-right text-[color:var(--eb-ink)] tabular-nums text-[26px]"
            />
            <span className="ml-2 shrink-0 text-[14px] font-bold text-[color:var(--eb-ink-muted)]">{rules.unit}</span>
          </div>
          <div className="text-[12px] text-[color:var(--eb-ink-muted)] mt-1.5">0〜{fmtPoints(CHIPS_MAX)}の整数</div>
          {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button variant="ghost" onClick={onClose}>キャンセル</Button>
            <Button variant="primary" onClick={() => setConfirming(true)} disabled={!valid || busy}>確認へ進む</Button>
          </div>
        </>
      )}
    </BottomSheet>
  );
}

/**
 * 勝者を申告する種目（ビリヤード）の申告シート: 「勝ったのは？」に自分か相手のボタンで答える（点数は入れない）。
 * 2人の申告が一致した瞬間に確定するので、送る前に画面内で1回確認する（confirm() は LINE で使わない）。
 * 相手の lineUserId は画面に来ないので、me / opponent で送る。
 */
function WinnerInputSheet({ match, rules, busy, error, submitLabel, request = false, onClose, onReport }: {
  match: PubCsMatch;
  /** 確定済みの卓の「来ていた」申請として開いた（通常の申告と文言を分ける） */
  request?: boolean;
  rules: GameCsRules;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onClose: () => void;
  onReport: (winner: "me" | "opponent") => void;
}) {
  const [picked, setPicked] = useState<"me" | "opponent" | null>(null);
  const me = match.players.find((p) => p.isMe);
  const opponent = match.players.find((p) => !p.isMe);
  const pickedName = picked === "me" ? "あなた" : `${opponent?.displayName ?? "相手"}さん`;

  return (
    <BottomSheet open title={request ? "来ていたことを申請する" : `${match.label} の結果`} onClose={onClose}>
      {picked ? (
        <>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">
            {pickedName}の勝ちで{request ? "申請" : "申告"}します。よろしいですか？
          </p>
          <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">
            {request
              ? "相手が承認すると、この卓の結果を決め直します。"
              : "2人の申告が一致すると結果が確定します。確定後は変更できません。"}
          </p>
          {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setPicked(null)} disabled={busy}>戻る</Button>
            <Button variant="primary" onClick={() => onReport(picked)} disabled={busy} loading={busy}>{submitLabel}</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[14px] text-[color:var(--eb-ink-muted)] mb-3">
            {request
              ? "あなたは欠席になっています。実際の勝敗を選んで申請してください。"
              : opponent?.absent ? "相手は欠席です。自分の勝ちを申告すると確定します。" : "対戦した2人がそれぞれ申告します。2人の申告が一致すると確定します。"}
          </p>
          <div className="block text-[14px] font-bold text-[color:var(--eb-ink)] mb-2">{rules.reportLabel}</div>
          <div className="flex flex-col gap-2">
            <Button variant="secondary" aria-label="自分（あなた）" onClick={() => setPicked("me")} disabled={busy}>
              {me?.displayName ?? "自分"}（あなた）
            </Button>
            {!opponent?.absent && (
              <Button variant="secondary" aria-label="相手" onClick={() => setPicked("opponent")} disabled={busy}>
                {opponent?.displayName ?? "相手"}
              </Button>
            )}
          </div>
          {error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button variant="ghost" onClick={onClose}>キャンセル</Button>
          </div>
        </>
      )}
    </BottomSheet>
  );
}
