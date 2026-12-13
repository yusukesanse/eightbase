"use client";

import { Fragment, useEffect, useState } from "react";
import { GAME_CATEGORIES, type ScoreboardGameId } from "@/types";
import { rememberGameSubTab, useGameCategoryTab } from "@/hooks/useSessionTab";
import { readCache, writeCache } from "@/lib/swrCache";
import { todayJst } from "@/lib/date";
import { findPaymentReturn } from "@/lib/gamePaymentReturn";
import { MahjongLeagueView } from "@/components/mahjong/MahjongLeagueView";
import { DartsLeagueView } from "@/components/darts/DartsLeagueView";
import { BilliardsLeagueView } from "@/components/billiards/BilliardsLeagueView";
import { PokerLeagueView } from "@/components/poker/PokerLeagueView";
import { Button, GlassCard, SegmentedTabs } from "@/components/ui/eb";

/**
 * ゲームハブ（麻雀/ダーツ/ビリヤード/ポーカーのリーグ・参加・当日・ルール）。
 * 以前は Info の「ゲーム」タブだったが、E-1 でボトムバーの独立導線 `/games` に移設した。
 * 参加費 Square 決済の戻り（?mjpay= / ?dartspay= / ?billiardspay= / ?pokerpay=）では、
 * 対象のゲームを初期選択して該当 LeagueView をマウントし、決済確定を確実に走らせる。
 */

/** 自分が確定参加者で、まだ終わっていない CS（種目と開催日だけ。他人の名前の入った応答そのものは保存しない）。 */
type MyCsDay = { game: ScoreboardGameId; eventDate: string };
const CS_TODAY_KEY = "cs-today"; // 保存先は swr:cs-today（ログアウト・ユーザー切替の clearAllCache で消える）
const CS_TODAY_TTL = 10 * 60_000;

/**
 * 4種目の GET /api/{game}/cs から、自分が出る CS を集める。読み取りを増やさないよう10分は取り直さない。
 * 失敗した種目は出さないだけ（黙る）。1つでも失敗したら覚えない（次に開いたとき取り直す）。
 */
async function loadMyCsDays(): Promise<MyCsDay[]> {
  const cached = readCache<MyCsDay[]>(CS_TODAY_KEY, { ttl: CS_TODAY_TTL });
  if (cached && !cached.isStale) return cached.data;
  const results = await Promise.allSettled(GAME_CATEGORIES.map(async ({ id }): Promise<MyCsDay[]> => {
    const res = await fetch(`/api/${id}/cs`, { credentials: "include", cache: "no-store" });
    if (!res.ok) throw new Error(`cs ${res.status}`);
    const event = (await res.json())?.event;
    // キャンセル待ち（waitlisted）・未参加（null）・終了した大会は出さない
    return event?.myEntry?.state === "confirmed" && event.status !== "finished" && typeof event.eventDate === "string"
      ? [{ game: id, eventDate: event.eventDate }] : [];
  }));
  const days = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  if (results.every((r) => r.status === "fulfilled")) writeCache(CS_TODAY_KEY, days);
  return days;
}

export function GamesHub() {
  // 選んだ種目は sessionStorage に覚える（再読み込みで戻す）。決済戻りのときは決済した種目が優先。
  // 読み込みが済むまで種目の画面は出さない（既定の麻雀を一瞬出すと、通算順位などの取得が無駄に走る）。
  const [gameCategory, setGameCategory, ready] = useGameCategoryTab();
  const [csDays, setCsDays] = useState<MyCsDay[]>([]);
  // 「開く」を押すたびに種目の画面を作り直す（下タブは最初に1回しか読まれないため）
  const [jump, setJump] = useState(0);

  useEffect(() => {
    let alive = true;
    loadMyCsDays().then((days) => { if (alive) setCsDays(days); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // 「今日」は JST の暦日（本番は TZ=UTC）
  const today = todayJst();
  const openCs = (game: ScoreboardGameId) => {
    // 表示中の種目で下タブが変わるときだけ作り直す（もう CS タブなら何もしない。別の種目なら切り替えで新しく作られる）
    if (rememberGameSubTab(game, "cs") && game === gameCategory) setJump((n) => n + 1);
    if (game !== gameCategory) setGameCategory(game);
  };

  return (
    <div>
      {/* 決済戻りのクエリが URL にある間は出さない（種目の画面が決済を確定している途中。押して作り直すと「参加」タブが優先される）。
          csDays は読み込み後（ブラウザ）にしか入らないので、ここで window を見ても hydration はずれない */}
      {csDays.filter((d) => d.eventDate === today && !findPaymentReturn(window.location.search)).map(({ game }) => {
        const label = GAME_CATEGORIES.find((c) => c.id === game)?.label ?? "";
        return (
          <GlassCard key={game} tone="gold" padding="md" className="mb-3 flex items-center justify-between gap-3">
            <p className="min-w-0 text-[17px] font-bold text-[color:var(--eb-ink)]">今日は{label}CSです</p>
            <Button variant="secondary" fullWidth={false} className="shrink-0" aria-label={`${label}CSを開く`} onClick={() => openCs(game)}>開く</Button>
          </GlassCard>
        );
      })}

      {/* 種目タブ（新デザイン: 背景なし・選択タブだけ白＋影・高さ48） */}
      <SegmentedTabs
        className="mb-4"
        size="lg"
        items={GAME_CATEGORIES.map((cat) => ({ id: cat.id, label: cat.label }))}
        value={gameCategory}
        onChange={(id) => setGameCategory(id as ScoreboardGameId)}
      />

      <Fragment key={jump}>
        {!ready ? null : gameCategory === "mahjong" ? (
          <MahjongLeagueView />
        ) : gameCategory === "darts" ? (
          <DartsLeagueView />
        ) : gameCategory === "billiards" ? (
          <BilliardsLeagueView />
        ) : (
          <PokerLeagueView />
        )}
      </Fragment>
    </div>
  );
}
