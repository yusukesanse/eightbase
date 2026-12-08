"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Season } from "@/types";
import GameRankingPanel from "@/components/admin/GameRankingPanel";
import GameHistoryPanel from "@/components/admin/GameHistoryPanel";

/**
 * 履歴タブ（ダーツ/ビリヤード/ポーカー。URL は /ranking のまま）。
 * 上: 通算順位を tier 別に表示。下: 終了した開催日ごとの対戦の記録（1試合ずつ点数を直せる）。
 * 麻雀はリーグ確定など専用UI（/mahjong）を使うため、このルートは3種目用。
 */
export default function SeasonRankingPage() {
  const { seasonId } = useParams<{ seasonId: string }>();
  const [category, setCategory] = useState<"darts" | "billiards" | "poker" | null>(null);
  const [ready, setReady] = useState(false);
  // 点数を直したら通算も変わる。通算パネルはマウント時にしか読まないので、作り直して取り直させる。
  const [version, setVersion] = useState(0);

  useEffect(() => {
    fetch("/api/admin/scoreboard/seasons", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        const found = (d.seasons ?? []).find((s: Season) => s.seasonId === seasonId);
        const c = found?.gameCategory;
        if (c === "darts" || c === "billiards" || c === "poker") setCategory(c);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, [seasonId]);

  if (!ready) {
    return <div className="p-8 flex justify-center"><div className="w-6 h-6 border-2 border-[#A5C1C8] border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (!category) {
    return <div className="p-8 text-sm text-[#231714]/70">このシーズンでは履歴タブは利用できません。</div>;
  }
  return (
    <>
      <GameRankingPanel key={version} gameCategory={category} />
      <GameHistoryPanel gameCategory={category} onSaved={() => setVersion((v) => v + 1)} />
    </>
  );
}
