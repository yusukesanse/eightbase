"use client";

import { useContext, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Avatar } from "@/components/ui/LineContact";
import { BottomSheet } from "@/components/ui/Sheet";
import { isDevLoginEnabled } from "@/lib/env";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { Button, GlassCard, StatusPill } from "@/components/ui/eb";
import { CS_RULES, type CsGame, type GameCsRules } from "@/lib/gameCsRules";
import { advanceText, splitAdvanceText, byRank, isDone, matchOps, nextRoundOf, passCountOf, podiumPlayers, podiumSlots } from "@/components/mahjong/cs/matchOps";
import { AbsentConfirmSheet, CsWordsContext, DARTS_PICK_LABEL, GREEN_TINT, MEDAL, MatchActions, PlayerRow, absentRowAction, fmtPoints, toMatchWords } from "@/components/mahjong/cs/MatchParts";
import { DARTS_GAME_FIELDS } from "@/lib/gameCs/dartsGames";
import { CsNewView } from "@/components/mahjong/cs/CsNewView";
import { CS_NEW_VIEW_GAMES, buildCsSchedule } from "@/lib/csSchedule";
import type { PubCsEvent, PubCsMatch, PubCsPlayer, PubCsRound, ReportBody } from "@/components/mahjong/cs/types";
import { dayOfWeek } from "@/lib/date";

/**
 * CS — ラウンドごとの縦一覧（麻雀・ポーカー・ダーツ・ビリヤードで共通。種目の差は game と CS_RULES で分ける）
 * - 表彰台（終了後）→ あなたの卓（未確定のとき）→ ラウンド切替タブ → 選んだラウンドの卓カード。
 * - 木構造・接続線は廃止（横にはみ出して読めなかった）。通過者は緑、自分は金で強調。
 * - デモ時のみ他卓に「この卓を進める（デモ）」。
 */

/** 全員の申告がそろった瞬間に確定することの案内（点数を申告する種目・麻雀の申告シートで共通）。 */
const FINAL_NOTE = "卓の全員が入れた時点で確定し、そのあとは直せません。";
/** 開催日（YYYY-MM-DD・JST の暦日）を「12月20日（土）」に。曜日は端末のタイムゾーンに依らない dayOfWeek で出す。 */
function eventDateLabel(d: string): string {
  const [, m, day] = d.split("-").map(Number);
  if (!m || !day) return d;
  return `${m}月${day}日（${"日月火水木金土"[dayOfWeek(d)]}）`;
}
/** 最初に開くラウンド: 自分の未確定の卓 → 未確定の卓がある最初 → 最後。 */
function defaultRoundIndex(rounds: PubCsRound[]) {
  const mine = rounds.findIndex((r) => r.matches.some((m) => !isDone(m) && m.players.some((p) => p.isMe)));
  if (mine >= 0) return mine;
  const open = rounds.findIndex((r) => r.matches.some((m) => !isDone(m)));
  return open >= 0 ? open : rounds.length - 1;
}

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
      // 401・500 などは失敗として扱う（本文に event が無いので、そのまま入れると見ていた画面と入力中のシートが消える）
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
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
  // 新しい画面は、申告シートやお知らせでも一覧と同じ試合名（第n試合・決勝）で呼ぶ。実物の卓がある種目（麻雀）は卓名のまま
  const schedule = useMemo(() => buildCsSchedule(event?.rounds ?? [], rules.physicalTables), [event?.rounds, rules.physicalTables]);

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
        // 半荘ごとの持ち点を送れたら、その試合の下書きは消す（申告済みの値はサーバーから出る）
        if (body.hanchanPoints) try { sessionStorage.removeItem(`csHanchanDraft:${matchId}`); } catch { /* 消せなくても困らない */ }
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
  const uniformPass = passCounts.every((c) => c === passCounts[0]) && !round?.matches.some((m) => m.advanceTo?.length);
  // 新しい画面にするのは、対象の種目（CS_NEW_VIEW_GAMES）の新方式で、トーナメント表が公開されているときだけ。それ以外は今の画面のまま
  const newView = manual && rounds.length > 0 && CS_NEW_VIEW_GAMES.includes(game);
  const named = (m: PubCsMatch): PubCsMatch => (newView ? { ...m, label: schedule.byId.get(m.matchId)?.title ?? m.label } : m);
  // 新しい画面だけ「卓」を「試合」と呼ぶ（今の画面の文言は変えない）。実物の卓がある種目（麻雀）は新しい画面でも「卓」のまま
  const words = newView && !rules.physicalTables ? toMatchWords : (text: string) => text;
  const errorNotice = inputError && !inputMatch && (
    <GlassCard>
      <p role="alert" className="text-[15px] font-bold text-[color:var(--eb-coral-text)]">{inputError}</p>
    </GlassCard>
  );
  const redoNotices = rounds.some((r) => r.matches.some((m) => m.redoRequest)) && (
    <section aria-label="欠席の申請" className="flex flex-col gap-2">
      {rounds.flatMap((r) => r.matches).filter((m) => m.redoRequest).map((m) => (
        // 申請が差し替わったら作り直す（開いていた確認を閉じる。見ていない値を承認させない）
        <RedoNotice key={`${m.matchId}:${m.redoRequest!.requestedAt}`} match={named(m)} rules={rules} busy={busy}
          onAct={(action) => reportMatch(event.csEventId, m.matchId,
            action === "redoWithdraw" ? { action } : { action, requestedAt: m.redoRequest!.requestedAt })} />
      ))}
    </section>
  );

  return (
    <CsWordsContext.Provider value={words}>
    <div className={manual ? "flex min-w-0 max-w-full flex-col gap-4" : "flex flex-col gap-4"}>
      {/* イベントヘッダー（新しい画面は自分の見出しを出す） */}
      {!newView && <GlassCard className="text-center">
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
      </GlassCard>}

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
      ) : newView ? (
        // key: 別のCSに変わったときだけ作り直す（自動更新では作り直さない＝開いている試合・タブ・スクロールを保つ）
        <CsNewView key={event.csEventId} event={event} game={game} rules={rules} demo={demo} busy={busy}
          dateLabel={eventDateLabel(event.eventDate)} myMatchId={myMatch?.m.matchId}
          finished={finished} podium={podium} myPlace={myPlace}
          places={finalMatch ? Math.max(finalMatch.players.length, rounds.some((r) => r.type === "third") ? 3 : 0) : 3}
          notices={<>{errorNotice}{redoNotices}</>}
          onInput={openInput}
          onAbsent={(m, targetIndex, absent) => reportMatch(event.csEventId, m.matchId, { action: "absent", targetIndex, absent, expectedStatus: m.status })}
          onRedoRequest={(m) => reportMatch(event.csEventId, m.matchId, { action: "redoRequest", expectedStatus: m.status })} />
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

          {errorNotice}

          {redoNotices}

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
            match={named(rejoin ? { ...inputMatch, status: "reporting" } : inputMatch)}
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
            持ち点 {(redoConfirm.body.points ?? 0).toLocaleString("en-US")}点 で、来ていたことを申請します。{words("同卓の人が承認すると結果を決め直します")}
          </p>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setRedoConfirm(null)}>戻る</Button>
            <Button variant="primary" disabled={busy}
              onClick={async () => { await reportMatch(event.csEventId, redoConfirm.matchId, redoConfirm.body); setRedoConfirm(null); }}>申請する</Button>
          </div>
        </BottomSheet>
      )}
    </div>
    </CsWordsContext.Provider>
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

/** 表彰台（大会終了後）。1位は champion を優先し、点数は決勝卓の持ち点（ポーカーはチップ）。 */
/** places: その大会にある順位の数（決勝卓の人数。3位決定戦があれば3）。ある順位が欠席で空いたときだけ「該当なし」を出す。 */
function Podium({ champ, players, unit, showPoints = true, places = 3 }: { champ: PubCsEvent["champion"]; players: PubCsPlayer[]; unit: string; showPoints?: boolean; places?: number }) {
  const slots = podiumSlots(champ, players, places);
  if (!slots) return null;
  const { winner, minor, firstPoints } = slots;
  return (
    <section aria-label="表彰台" className="flex flex-col gap-3">
      <GlassCard tone="gold" className="flex flex-col items-center text-center">
        <StatusPill tone="gold">優勝</StatusPill>
        <Avatar src={winner.pictureUrl} name={winner.displayName} size={72} className="mt-3" style={{ boxShadow: `0 0 0 3px ${MEDAL[1]}` }} />
        <div className="mt-2 text-[20px] font-bold text-[color:var(--eb-ink)]">{winner.displayName}</div>
        {showPoints && firstPoints != null && (
          <div className="text-[14px] text-[color:var(--eb-ink-muted)] tabular-nums">決勝 {fmtPoints(firstPoints)}{unit}</div>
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
  const ops = matchOps({ match, round, next, manual, rules, running, own: onAbsent != null, hideReport });
  const { done, pendingSeats, iAmIn, tiebreak, winner, disputed, third, final, passCount, advance } = ops;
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
            action={absentRowAction(ops, p, i, busy, (index) => onAbsent?.(index, false), setAbsentAsk)} />
        ))}
        {pendingSeats.map((label, i) => (
          <div key={i} className="flex h-10 items-center rounded-xl border border-dashed border-[color:var(--eb-line)] px-3 text-[13px] text-[color:var(--eb-ink-muted)]">
            {label.replace(/\s+(\d+位|勝者|敗者)$/, "の$1")}を待っています
          </div>
        ))}
      </div>
      <AbsentConfirmSheet target={absentAsk == null ? undefined : players[absentAsk]} busy={busy}
        onClose={() => setAbsentAsk(null)} onConfirm={() => onAbsent?.(absentAsk!, true)} />
      <MatchActions ops={ops} match={match} rules={rules} mine={mine} hideReport={hideReport} demo={demo} busy={busy}
        onInput={onInput} onRedoRequest={onRedoRequest} />
    </GlassCard>
  );
}

/** 確定済みの卓の「来ていた」申請のお知らせ。申請した本人には取り下げ、承認できる同卓の人には承認・却下（確認つき）を出す。 */
function RedoNotice({ match, rules, busy, onAct }: {
  match: PubCsMatch; rules: GameCsRules; busy: boolean;
  onAct: (action: "redoWithdraw" | "redoApprove" | "redoReject") => void | Promise<void>;
}) {
  const [ask, setAsk] = useState<"redoApprove" | "redoReject" | null>(null);
  const w = useContext(CsWordsContext);
  const request = match.redoRequest;
  if (!request) return null;
  if (request.mine) {
    return (
      <GlassCard tone="gold" padding="md">
        <p className="text-[15px] font-bold text-[color:var(--eb-ink)]">{match.label}{w("に来ていたことを申請中です。同卓の人の承認を待っています")}</p>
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
              ? w(`${request.displayName}さんが来ていたと認めます。この卓の結果を決め直し、次の卓へ進んだ人が入れ替わることがあります`)
              : w(`${request.displayName}さんの申請を却下します。この卓の結果は変わりません`)}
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

/**
 * 麻雀の持ち点の符号の2択（CS の入力シート用）。「＋」「−」だと点数を増やす・減らすボタンに見えるので文字で書く。押しても点数は変わらない。
 * リーグの申告タブ・管理画面の PointsSignToggle は変えない。
 */
function SignChoice({ sign, onChange }: { sign: 1 | -1; onChange: (s: 1 | -1) => void }) {
  return (
    <div role="group" aria-label="持ち点の符号" className="inline-flex shrink-0 gap-1 rounded-2xl p-1" style={{ background: "var(--eb-tint)" }}>
      {([1, -1] as const).map((s) => (
        <button key={s} type="button" aria-pressed={sign === s} aria-label={s === 1 ? "プラス" : "マイナス"} onClick={() => onChange(s)}
          className={`h-12 rounded-xl px-2.5 text-[14px] font-bold ${sign === s ? "bg-[color:var(--eb-ink)] text-white" : "text-[color:var(--eb-ink-muted)]"}`}>
          {s === 1 ? "プラス" : "マイナス"}
        </button>
      ))}
    </div>
  );
}

/** 持ち点の欄に足りないところ（無ければ null）。label は「持ち点」「第2半荘の持ち点」。 */
function pointsProblem(label: string, abs: string, max?: number) {
  if (abs === "") return `${label}を入れてください`;
  if (!Number.isInteger(Number(abs)) || Number(abs) % 100 !== 0) return `${label}は100点単位で入れてください`;
  if (max != null && Number(abs) > max) return `${label}は${max.toLocaleString("en-US")}点までにしてください`;
  return null;
}

/**
 * 麻雀の持ち点の欄（符号の2択＋数字）。数字は絶対値だけを持ち、マイナスのときは数字のすぐ前に「−」を出す（value には入れない）。
 * 空欄に薄い数字（placeholder）は出さない（入力済みに見える）。例はラベルの横に書く（label の外。読み上げ名を変えない）。
 */
function PointsField({ id, label, abs, sign, invalid, onAbs, onSign }: {
  id: string; label: string; abs: string; sign: 1 | -1; invalid: boolean; onAbs: (abs: string) => void; onSign: (sign: 1 | -1) => void;
}) {
  return (
    <div className="mb-3">
      <div className="mb-1 flex items-baseline gap-2">
        <label htmlFor={id} className="text-[15px] font-bold text-[color:var(--eb-ink)]">{label}</label>
        <span className="text-[13px] text-[color:var(--eb-ink-muted)]">例：25,000</span>
      </div>
      <div className="flex items-center gap-2">
        <SignChoice sign={sign} onChange={onSign} />
        {/* 欄のどこを押しても入力できる（数字の幅は桁数ぶんだけなので） */}
        <div onClick={(e) => e.currentTarget.querySelector("input")?.focus()}
          className={`flex h-14 min-w-0 flex-1 items-center justify-end rounded-2xl bg-white px-3 ${invalid ? "border-2 border-[color:var(--eb-coral)]" : "border border-[color:var(--eb-line)]"}`}>
          {sign === -1 && <span aria-hidden="true" className="text-[24px] font-bold text-[color:var(--eb-ink)]">−</span>}
          <input id={id} type="text" inputMode="numeric" value={abs} aria-invalid={invalid}
            onChange={(e) => onAbs(e.target.value.replace(/[^\d]/g, ""))}
            style={{ width: `${Math.max(abs.length, 1) + 0.2}ch` }}
            className="min-w-0 border-0 bg-transparent p-0 text-right text-[24px] font-bold tabular-nums text-[color:var(--eb-ink)] outline-none" />
          <span className="ml-2 shrink-0 text-[14px] font-bold text-[color:var(--eb-ink-muted)]">点</span>
        </div>
      </div>
    </div>
  );
}

/** 入力シートの下に固定する行: 足りない所（押したあとだけ）・サーバーのエラー・キャンセルと申告。ボタンは送信中だけ押せなくする。 */
function SheetFooter({ problem, error, busy, submitLabel, onClose, onSubmit }: {
  problem: string | null; error: string | null; busy: boolean; submitLabel: string; onClose: () => void; onSubmit: () => void;
}) {
  return (
    <div className="flex w-full flex-col gap-2">
      {problem && <p role="alert" className="text-[14px] font-bold text-[color:var(--eb-coral-text)]">{problem}</p>}
      {error && <p className="text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onClose}>キャンセル</Button>
        <Button variant="primary" onClick={onSubmit} disabled={busy} loading={busy}>{submitLabel}</Button>
      </div>
    </div>
  );
}

/** 入力シートの「くわしく」（説明は1文だけ先に出し、残りはここにたたむ）。 */
function SheetDetails({ items }: { items: (string | null)[] }) {
  return (
    <details className="mb-3 text-[14px] text-[color:var(--eb-ink-muted)]">
      <summary className="flex h-11 w-fit cursor-pointer items-center font-bold underline">くわしく</summary>
      <ul className="list-disc space-y-1 pl-5">
        {items.filter(Boolean).map((text, i) => <li key={i}>{text}</li>)}
      </ul>
    </details>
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
    ? round?.type === "final" ? "決勝です。1位が優勝です。"
      // 行き先が着順で分かれる卓は、合計人数で「上位3名が次へ」と言わない
      : match.advanceTo?.length ? `${splitAdvanceText(match.advanceTo)}。` : `上位${match.advanceCount ?? round?.advanceCount ?? 1}名が次へ進出。`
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
  const signedPoints = absPoints === 0 ? 0 : sign * absPoints;
  // 足りない所があるまま「申告する」を押したら、送らずに足りない所を示す（押したあとだけ出す）
  const [tried, setTried] = useState(false);
  const pointsMissing = pointsProblem("持ち点", points);
  // 新方式は持ち点だけ（着順は全員そろった時点で持ち点から自動）。旧方式は今までどおり着順も選ぶ
  const problem = pointsMissing ?? (!manual && rank === null ? "卓内順位を選んでください" : null);
  const submit = () => {
    if (problem) {
      setTried(true);
      if (pointsMissing) document.getElementById("cs-points-input")?.focus();
      return;
    }
    onReport(manual ? { points: signedPoints, expectedStatus: match.status } : { points: signedPoints, rank: rank! });
  };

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
  // 麻雀の半荘が複数の卓（「来ていた」申請は今までどおり1つの数。承認されたらここから半荘ごとの持ち点を入れる）
  if (iAmIn && manual && rules.game === "mahjong" && (match.hanchanCount ?? 1) > 1 && !request) {
    return <HanchanSheet match={match} count={match.hanchanCount!} advancement={advancement} busy={busy} error={error} onClose={onClose} onReport={onReport} />;
  }
  // ダーツの3ゲームの卓（「来ていた」申請は今までどおり1つの数）
  if (iAmIn && match.threeGames && !request) {
    return <DartsGamesSheet match={match} final={round?.type === "final"} advancement={advancement} busy={busy} error={error} onClose={onClose} onReport={onReport} />;
  }
  if (iAmIn && rules.game !== "mahjong") {
    return (
      <ChipsInputSheet match={match} rules={rules} advancement={advancement} busy={busy} error={error} submitLabel={submitLabel}
        onClose={onClose} onReport={(points) => onReport({ points, expectedStatus: match.status,
          ...(match.status === "tiebreak" ? { tiebreakRound: match.tiebreakRound } : {}) })} />
    );
  }

  return (
    <BottomSheet open keyboardAware title={`${match.label} の結果`} onClose={onClose}
      footer={iAmIn ? <SheetFooter problem={tried ? problem : null} error={error} busy={busy} submitLabel={request ? "確認へ進む" : "申告する"} onClose={onClose} onSubmit={submit} /> : undefined}>
      {iAmIn ? (
        <>
          <p className="text-[15px] text-[color:var(--eb-ink)]">{manual ? "自分の最終持ち点を入れてください。" : "自分の点数と卓内順位を入れてください。"}</p>
          <SheetDetails items={[
            "他の人の分は各自が申告します。",
            manual ? "着順は持ち点から自動で決まります。" : null,
            n === 4 ? "100点単位（同卓4人の合計が100,000点）。" : "100点単位。",
            "マイナス（箱下）のときは「マイナス」を選びます。",
            advancement ?? "1着のみ次のラウンドへ進出します。",
            FINAL_NOTE,
          ]} />
          <PointsField id="cs-points-input" label="最終持ち点" abs={points} sign={sign} invalid={tried && pointsMissing != null} onAbs={setPoints} onSign={setSign} />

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

/**
 * 麻雀の半荘が複数の卓のシート: 半荘ごとの最終持ち点を回数ぶん入れて、まとめて送る（着順は全員そろった時点で合計 → 連対数から自動）。
 * 申告前の入力はシートを閉じても残す（同じ端末のこのタブの間だけ。申告済みなら申告した値を出す）。キーボードは欄を押したときだけ出す。
 */
function HanchanSheet({ match, count, advancement, busy, error, onClose, onReport }: {
  match: PubCsMatch; count: number; advancement: string | null; busy: boolean; error: string | null;
  onClose: () => void; onReport: (body: ReportBody) => void;
}) {
  type Row = { abs: string; sign: 1 | -1 };
  const me = match.players.find((p) => p.isMe);
  const draftKey = `csHanchanDraft:${match.matchId}`;
  const [rows, setRowsState] = useState<Row[]>(() => {
    let draft: unknown = [];
    if (me?.hanchanPoints) draft = me.hanchanPoints.map((v) => ({ abs: String(Math.abs(v)), sign: v < 0 ? -1 : 1 }));
    else try { draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "[]"); } catch { /* 読めなければ空から */ }
    const list = Array.isArray(draft) ? draft as Partial<Row>[] : [];
    return Array.from({ length: count }, (_, i) => ({ abs: /^\d+$/.test(String(list[i]?.abs ?? "")) ? String(list[i]!.abs) : "", sign: list[i]?.sign === -1 ? -1 : 1 }));
  });
  const setRow = (i: number, patch: Partial<Row>) => {
    const next = rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
    setRowsState(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* 保存できなくても入力は続けられる */ }
  };
  const values = rows.map((r) => (Number(r.abs) === 0 ? 0 : r.sign * Number(r.abs)));
  const problems = rows.map((r, i) => pointsProblem(`第${i + 1}半荘の持ち点`, r.abs, 200000));
  const firstBad = problems.findIndex((p) => p != null);
  const valid = firstBad < 0;
  // 足りない欄があるまま「申告する」を押したら、送らずに足りない欄を示す（押したあとだけ出す）
  const [tried, setTried] = useState(false);
  const submit = () => {
    if (!valid) {
      setTried(true);
      document.getElementById(`hanchan-${firstBad}`)?.focus();
      return;
    }
    onReport({ hanchanPoints: values, expectedStatus: match.status });
  };
  return (
    <BottomSheet open keyboardAware title={`${match.label} の結果`} onClose={onClose}
      footer={<SheetFooter problem={tried && !valid ? problems[firstBad] : null} error={error} busy={busy} submitLabel="申告する" onClose={onClose} onSubmit={submit} />}>
      <p className="text-[15px] text-[color:var(--eb-ink)]">半荘ごとの自分の最終持ち点を入れてください（半荘{count}回）。</p>
      <SheetDetails items={[
        "他の人の分は各自が申告します。",
        "着順は持ち点の合計から自動で決まります。",
        "画面を閉じても、入れた数字は残ります（「申告する」を押すまで送られません）。",
        "100点単位（半荘ごとに同卓4人の合計が100,000点）。",
        "マイナス（箱下）のときは「マイナス」を選びます。",
        advancement,
        FINAL_NOTE,
      ]} />
      {rows.map((r, i) => (
        <PointsField key={i} id={`hanchan-${i}`} label={`第${i + 1}半荘の最終持ち点`} abs={r.abs} sign={r.sign} invalid={tried && problems[i] != null}
          onAbs={(abs) => setRow(i, { abs })} onSign={(sign) => setRow(i, { sign })} />
      ))}
      <p className="text-[15px] font-bold text-[color:var(--eb-ink)]">
        合計 <span className="tabular-nums">{valid ? values.reduce((s, v) => s + v, 0).toLocaleString("en-US") : "—"}</span> 点
      </p>
    </BottomSheet>
  );
}

/**
 * ダーツの3ゲームの卓のシート。
 * - 申告: カウントアップ・01・クリケットそれぞれの自分の順位を、1位〜n位のボタンで選び、確認してから送る（n＝卓の欠席でない人数）。
 * - 同点（status が tiebreak）: 同点の人の中から、上になる（勝ち上がる）人を1人選ぶ。選べるのは卓の欠席でない人なら誰でも。
 *   1人の操作で決まるので確認を1段はさむ。順位の入れ間違いは「自分の順位を直す」から直せる（直すと合計を計算し直す）。
 */
function DartsGamesSheet({ match, final, advancement, busy, error, onClose, onReport }: {
  match: PubCsMatch; final: boolean; advancement: string | null; busy: boolean; error: string | null;
  onClose: () => void; onReport: (body: ReportBody) => void;
}) {
  const w = useContext(CsWordsContext);
  const me = match.players.find((p) => p.isMe);
  const [edit, setEdit] = useState(match.status !== "tiebreak");
  // 申告前の入力はシートを閉じても残す（同じ端末のこのタブの間だけ。申告済みなら申告した値を出す）
  const draftKey = `csDartsDraft:${match.matchId}`;
  // 選べる順位は 1位〜n位（n＝欠席でない人数。欠席にされた本人が戻って入れるときは自分も数える）
  const ranks = Array.from({ length: match.players.filter((p) => !p.absent || p.isMe).length }, (_, i) => String(i + 1));
  const [text, setTextState] = useState<Record<string, string>>(() => {
    let draft: Record<string, unknown> = {};
    if (me?.games) draft = Object.fromEntries(DARTS_GAME_FIELDS.map((f) => [f.key, String(me.games![f.key])]));
    else try { draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "{}") ?? {}; } catch { /* 読めなければ空から */ }
    // 1位〜n位でない値（点数を入れていた頃の下書き・人数が減る前の順位）は未選択に戻す
    return Object.fromEntries(DARTS_GAME_FIELDS.map((f) => [f.key, ranks.includes(draft[f.key] as string) ? (draft[f.key] as string) : ""]));
  });
  const setText = (next: Record<string, string>) => {
    setTextState(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* 保存できなくても入力は続けられる */ }
  };
  const [confirming, setConfirming] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const valid = DARTS_GAME_FIELDS.every((f) => ranks.includes(text[f.key]));
  const errorLine = error && <p className="mt-3 text-[13px] text-[color:var(--eb-coral-text)]">{error}</p>;

  if (!edit) {
    // 同点の組は順位（組の先頭の位置）ごと。決勝は組が2つあることがある
    const tied = match.players.map((p, index) => ({ p, index })).filter((x) => x.p.tied);
    const tiedRanks = [...new Set(tied.map((x) => x.p.rank))];
    const target = picked == null ? undefined : match.players[picked];
    return (
      <BottomSheet open title={`${match.label} の同点`} onClose={onClose}>
        {target ? (
          <>
            <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">{target.displayName}さんを{final ? "上の順位" : "勝ち上がり"}にします。よろしいですか？</p>
            <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">決めたあとは直せません。</p>
            {errorLine}
            <div className="mt-6 flex gap-2">
              <Button variant="secondary" onClick={() => setPicked(null)} disabled={busy}>戻る</Button>
              <Button variant="primary" disabled={busy} loading={busy}
                onClick={() => onReport({ action: "pick", targetIndex: picked!, targetName: target.displayName, tiebreakRound: target.tieRound, expectedStatus: "tiebreak" })}>決定する</Button>
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 text-[15px] text-[color:var(--eb-ink)]">{w("合計ptが同点です。同卓の人と話して、")}{DARTS_PICK_LABEL(final).replace("を選ぶ", "")}を1人選んでください。</p>
            {tiedRanks.map((rank) => (
              <div key={String(rank)} className="mb-3 flex flex-col gap-2">
                {tiedRanks.length > 1 && <div className="text-[14px] font-bold text-[color:var(--eb-ink-muted)]">{rank}位の同点</div>}
                {tied.filter((x) => x.p.rank === rank).map(({ p, index }) => (
                  <Button key={index} variant="secondary" aria-label={`${p.displayName}を選ぶ`} disabled={busy} onClick={() => setPicked(index)}>
                    {p.displayName}{p.isMe ? "（あなた）" : ""}{p.points != null ? `　${p.points}pt` : ""}
                  </Button>
                ))}
              </div>
            ))}
            {errorLine}
            <div className="mt-4 flex gap-2">
              <Button variant="ghost" onClick={onClose}>キャンセル</Button>
              {me?.games && !me.absent && <Button variant="ghost" onClick={() => setEdit(true)}>自分の順位を直す</Button>}
            </div>
          </>
        )}
      </BottomSheet>
    );
  }

  return (
    <BottomSheet open title={`${match.label} の結果`} onClose={onClose}>
      {confirming ? (
        <>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">この順位で申告します。よろしいですか？</p>
          <ul className="mt-2 text-[16px] text-[color:var(--eb-ink)]">
            {DARTS_GAME_FIELDS.map((f) => <li key={f.key} className="flex justify-between gap-3 py-0.5"><span>{f.label}</span><span className="font-bold tabular-nums">{text[f.key]}位</span></li>)}
          </ul>
          <p className="mt-2 text-[14px] text-[color:var(--eb-ink-muted)]">{w(FINAL_NOTE)}</p>
          {errorLine}
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>戻る</Button>
            <Button variant="primary" disabled={busy} loading={busy}
              onClick={() => onReport({ games: { countUp: Number(text.countUp), zeroOne: Number(text.zeroOne), cricket: Number(text.cricket) }, expectedStatus: match.status })}>申告する</Button>
          </div>
        </>
      ) : (
        <>
          <p className="mb-3 text-[14px] text-[color:var(--eb-ink-muted)]">
            3ゲームそれぞれの自分の順位を選びます（他の人の分は各自が申告）。{w("卓の全員が入れると、順位から合計ptが自動で出ます。")}{advancement ?? ""}
          </p>
          <p className="mb-3 text-[14px] font-bold text-[color:var(--eb-ink)]">画面を閉じても、選んだ順位は残ります（「申告する」を押すまで送られません）。</p>
          {DARTS_GAME_FIELDS.map((f) => (
            <div key={f.key} role="group" aria-label={f.label} className="mb-3">
              <div className="mb-1 text-[15px] font-bold text-[color:var(--eb-ink)]">
                {f.label} <span className="text-[13px] font-normal text-[color:var(--eb-ink-muted)]">{f.hint}</span>
              </div>
              <div className="flex gap-2">
                {ranks.map((r) => {
                  const on = text[f.key] === r;
                  return (
                    <button key={r} type="button" aria-pressed={on} onClick={() => setText({ ...text, [f.key]: r })}
                      className={`h-14 min-w-0 flex-1 rounded-2xl border text-[18px] font-bold tabular-nums ${on
                        ? "border-[color:var(--eb-ink)] bg-[color:var(--eb-ink)] text-white"
                        : "border-[color:var(--eb-line)] bg-white text-[color:var(--eb-ink)]"}`}>
                      {on && <span aria-hidden="true">✓ </span>}{r}位
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {errorLine}
          <div className="mt-6 flex gap-2">
            <Button variant="ghost" onClick={onClose}>キャンセル</Button>
            <Button variant="primary" onClick={() => setConfirming(true)} disabled={!valid || busy}>確認へ進む</Button>
          </div>
        </>
      )}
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
  const w = useContext(CsWordsContext);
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
            {w(FINAL_NOTE)}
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
  const w = useContext(CsWordsContext);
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
              ? w("相手が承認すると、この卓の結果を決め直します。")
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
