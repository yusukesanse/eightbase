"use client";

import { useGameSubTab } from "@/hooks/useSessionTab";
import { useEffect, useState, useCallback } from "react";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { completePokerEntryPayment } from "@/lib/pokerPayment";
import { PokerLeagueBoard } from "@/components/poker/PokerLeagueBoard";
import { PokerJoinTab } from "@/components/poker/PokerJoinTab";
import { PokerGameTab } from "@/components/poker/PokerGameTab";
import { PokerRulesTab } from "@/components/poker/PokerRulesTab";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { GlassCard, SegmentedTabs } from "@/components/ui/eb";
import type { PokerPaymentStatus, PokerScheduleEntry } from "@/types/poker";

/**
 * ランキング > ポーカー のビュー（ダーツ/ビリヤードの LeagueView の読み替え）。
 * タブ: リーグ（通算チップ順）/ 参加（開催日カレンダー＋参加/決済）/ 当日（ディーラー進行）/ CS / ルール。
 */

const SUB_TABS = ["league", "join", "game", "cs", "rules"] as const;
type SubTab = (typeof SUB_TABS)[number];

export function PokerLeagueView() {
  // 下タブは sessionStorage に覚える（再読み込みで戻す）。決済戻りのときは「参加」が優先。
  const [subTab, setSubTab, tabReady] = useGameSubTab("poker", SUB_TABS);

  const [enteredDates, setEnteredDates] = useState<Set<string>>(new Set());
  const [paymentRequired, setPaymentRequired] = useState(false);
  // 管理者が個別に解除した「月1回制限」の免除（表示の出し分けのみ。可否の判定はサーバー）。
  const [monthlyExempt, setMonthlyExempt] = useState(false);
  const [paymentStatusByDate, setPaymentStatusByDate] = useState<Record<string, PokerPaymentStatus | null>>({});
  const [scheduleDates, setScheduleDates] = useState<Set<string>>(new Set());
  // 開催時刻は管理画面の設定（日程docの startTime/endTime）を表示に使う。ハードコードしない。
  const [scheduleTimes, setScheduleTimes] = useState<Record<string, { startTime?: string; endTime?: string }>>({});
  const [loading, setLoading] = useState(true);
  const [payBanner, setPayBanner] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/poker/schedule", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        const list: PokerScheduleEntry[] = d.schedule ?? [];
        setScheduleDates(new Set<string>(list.map((s) => s.date)));
        setScheduleTimes(Object.fromEntries(list.map((s) => [s.date, { startTime: s.startTime, endTime: s.endTime }])));
      })
      .catch(() => {});
  }, []);

  const loadCore = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/poker/entries?mine=1", { credentials: "include" });
      const data = await res.json();
      const entered = new Set<string>();
      const payByDate: Record<string, PokerPaymentStatus | null> = {};
      for (const e of data.entries ?? []) {
        entered.add(e.eventDate);
        payByDate[e.eventDate] = e.paymentStatus ?? null;
      }
      setEnteredDates(entered);
      setPaymentRequired(!!data.paymentRequired);
      setMonthlyExempt(!!data.monthlyExempt);
      setPaymentStatusByDate(payByDate);
    } catch {
      /* noop */
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { loadCore(); }, [loadCore]);
  useAutoRefresh(() => loadCore(true), 15000);

  // Square 参加費決済の戻り: ?pokerpay=<エントリーID> を確定処理する。
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const rid = url.searchParams.get("pokerpay");
    if (!rid) return;
    setSubTab("join");
    completePokerEntryPayment(rid)
      .then((r) => {
        setPayBanner({ ok: r.paid, text: r.paid ? "参加費のお支払いが完了しました。" : "決済の確認ができませんでした。" });
        if (r.paid) loadCore(true);
      })
      .catch((e) => setPayBanner({ ok: false, text: e instanceof Error ? e.message : "決済の確認に失敗しました" }))
      .finally(() => {
        url.searchParams.delete("pokerpay");
        window.history.replaceState({}, "", url.pathname + url.search);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      {payBanner && (
        <GlassCard tone={payBanner.ok ? "green" : "coral"} padding="md" className="mb-3">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[15px] font-bold ${
                payBanner.ok ? "text-[color:var(--eb-green-text)]" : "text-[color:var(--eb-coral-text)]"
              }`}
            >
              {payBanner.text}
            </span>
            <button
              onClick={() => setPayBanner(null)}
              aria-label="閉じる"
              className="shrink-0 text-[17px] font-bold text-[color:var(--eb-ink-muted)]"
            >
              ×
            </button>
          </div>
        </GlassCard>
      )}

      {/* 5つのタブは等幅だと「ルール/約款」が切れるので、幅を文字数なりにする（幅360pxでも収まる。この並びだけ） */}
      <SegmentedTabs
        className="mb-4 !gap-0.5 [&>button]:flex-auto [&>button]:px-0.5"
        size="md"
        value={subTab}
        onChange={(id) => setSubTab(id as SubTab)}
        items={[
          { id: "league", label: "リーグ" },
          { id: "join", label: "参加" },
          { id: "game", label: "対戦記録" },
          { id: "cs", label: "CS" },
          { id: "rules", label: "ルール/約款" },
        ]}
      />

      {loading || !tabReady ? (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 border-2 border-[color:var(--eb-green)] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : subTab === "league" ? (
        <PokerLeagueBoard />
      ) : subTab === "join" ? (
        <PokerJoinTab
          enteredDates={enteredDates}
          scheduleDates={scheduleDates}
          scheduleTimes={scheduleTimes}
          cancelledDates={new Set()}
          paymentRequired={paymentRequired}
          monthlyExempt={monthlyExempt}
          paymentStatusByDate={paymentStatusByDate}
          onChanged={() => loadCore(true)}
        />
      ) : subTab === "game" ? (
        <PokerGameTab onChanged={() => loadCore(true)} />
      ) : subTab === "cs" ? (
        <MahjongCsView game="poker" />
      ) : (
        <PokerRulesTab />
      )}
    </div>
  );
}
