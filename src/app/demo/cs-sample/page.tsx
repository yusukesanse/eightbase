"use client";
// 一時の見本ページ（確認が終わったら消す）。架空の名前のデータで CS 画面を出す。
import { useEffect, useState } from "react";
import { MahjongCsView } from "@/components/mahjong/MahjongCsView";
import { PageBg, PageHeading } from "@/components/ui/eb";
import { isProduction } from "@/lib/env";
import { notFound } from "next/navigation";

const samplePlayerKeys = new Map<string, string>();
const p = (name: string, points: number | null = null, rank: number | null = null, over: Record<string, unknown> = {}) =>
  {
    if (!samplePlayerKeys.has(name)) samplePlayerKeys.set(name, `sample-player-${samplePlayerKeys.size}`);
    return { playerKey: samplePlayerKeys.get(name)!, displayName: name, pictureUrl: "", points, rank, seed: false, isMe: name === "山田 太郎", ...over };
  };
const m = (matchId: string, label: string, players: unknown[], over: Record<string, unknown> = {}) =>
  ({ matchId, label, status: "reporting", advanceCount: 2, pendingSeats: [], tiebreakMine: false, players, ...over });
const SEATS = ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位", "準決勝B卓 2位"];
const A = ["山田 太郎", "田中", "鈴木", "佐藤", "高橋", "伊藤 健太郎左衛門"];
const B = ["渡辺", "中村", "小林", "加藤", "吉田", "山本"];
const ev = (a: unknown, b: unknown, f: unknown, over = {}) => ({
  csEventId: "cs1", seasonId: "s1", name: "ポーカーチャンピオンシップ", eventDate: "2026-12-17", status: "running", capacity: 12,
  entryOpensAt: null, entryClosesAt: null, confirmedCount: 12, waitlistCount: 0, myEntry: { state: "confirmed", waitlistPosition: null },
  demoDummy: false, champion: null, podium: null, entrants: [],
  rounds: [{ type: "prelim", label: "準決勝", advanceCount: 2, matches: [a, b] }, { type: "final", label: "決勝", advanceCount: 3, matches: [f] }], ...over });
const doneA = m("a", "準決勝A卓", [p("田中", 21000, 1), p("山田 太郎", 18500, 2), p("鈴木", 8200, 3), p("佐藤", 5300, 4), p("高橋", 4500, 5), p("伊藤 健太郎左衛門", null, 6, { absent: true })], { status: "completed" });
const doneB = m("b", "準決勝B卓", [p("渡辺", 19000, 1), p("中村", 12000, 2), p("小林", 9000, 3), p("加藤", 8000, 4), p("吉田", 7000, 5), p("山本", 5000, 6)], { status: "completed" });
const AT = "2026-12-17T10:00:00.000Z";
const S: Record<string, unknown> = {
  start: ev(m("a", "準決勝A卓", A.map((n) => p(n))), m("b", "準決勝B卓", B.map((n) => p(n))), m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: SEATS })),
  mid: ev(m("a", "準決勝A卓", [p("山田 太郎", 18500), p("田中", 21000), p("鈴木"), p("佐藤", 5300), p("高橋"), p("伊藤 健太郎左衛門", null, null, { absent: true })]),
    m("b", "準決勝B卓", B.map((n) => p(n))), m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: SEATS })),
  eight: ev(m("a", "準決勝A卓", [...A, "松本", "井上"].map((n, i) => p(n, i % 2 === 0 ? 1000 * (i + 1) : null))), m("b", "準決勝B卓", [...B, "木村", "林"].map((n) => p(n))),
    m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: SEATS })),
  tie: ev(m("a", "準決勝A卓", [p("山田 太郎", 9000, null, { tied: true }), p("田中", 21000), p("鈴木", 9000, null, { tied: true, tiebreakPending: true }), p("佐藤", 5300), p("高橋", 4500), p("伊藤 健太郎左衛門", 2500)],
    { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1, tiebreakSubmitted: true, tiebreakValue: 300 }), m("b", "準決勝B卓", B.map((n) => p(n))), m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: SEATS })),
  final: ev(doneA, m("b", "準決勝B卓", B.map((n, i) => p(n, i < 4 ? 1000 : null))), m("f", "決勝卓", [p("田中"), p("山田 太郎")], { advanceCount: 3, pendingSeats: SEATS.slice(2) })),
  finalgo: ev(doneA, doneB, m("f", "決勝卓", [p("田中", 10200), p("山田 太郎"), p("渡辺"), p("中村", 4000)], { advanceCount: 3 })),
  finalabs: ev(doneA, doneB, m("f", "決勝卓", [p("渡辺", 31000, 1), p("田中", 22000, 2), p("中村", 9000, 3), p("山田 太郎", null, 4, { absent: true })], { status: "completed", advanceCount: 3, canRedo: true }),
    { status: "finished", champion: { displayName: "渡辺", pictureUrl: "" }, podium: { gold: { displayName: "渡辺" }, silver: { displayName: "田中" }, bronze: { displayName: "中村" } } }),
  finalreq: ev(doneA, doneB, m("f", "決勝卓", [p("渡辺", 31000, 1), p("田中", 22000, 2), p("中村", 9000, 3), p("山田 太郎", null, 4, { absent: true })], { status: "completed", advanceCount: 3, redoRequest: { mine: true, displayName: "山田 太郎", requestedAt: AT, points: 15000 } }),
    { status: "finished", champion: { displayName: "渡辺", pictureUrl: "" }, podium: { gold: { displayName: "渡辺" }, silver: { displayName: "田中" }, bronze: { displayName: "中村" } } }),
  absent: ev(m("a", "準決勝A卓", [p("山田 太郎", null, null, { absent: true }), p("田中", 21000), p("鈴木"), p("佐藤", 5300)]), m("b", "準決勝B卓", B.map((n) => p(n))), m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: SEATS })),
  redo: ev({ ...doneA, redoRequest: { mine: false, displayName: "伊藤 健太郎左衛門", requestedAt: AT, points: 30000 } }, m("b", "準決勝B卓", B.map((n) => p(n))),
    m("f", "決勝卓", [p("田中"), p("山田 太郎")], { advanceCount: 3, pendingSeats: SEATS.slice(2), waitingUpstreamRedo: true })),
  done: ev(doneA, doneB, m("f", "決勝卓", [p("山田 太郎", 31000, 1), p("渡辺", 22000, 2), p("田中", 9000, 3), p("中村", 500, 4)], { status: "completed", advanceCount: 3 }),
    { status: "finished", champion: { displayName: "山田 太郎", pictureUrl: "" }, podium: { gold: { displayName: "山田 太郎" }, silver: { displayName: "渡辺" }, bronze: { displayName: "田中" } } }),
  lost: ev({ ...doneA, players: [p("田中", 21000, 1), p("鈴木", 18500, 2), p("山田 太郎", 8200, 3), p("佐藤", 5300, 4)] }, doneB,
    m("f", "決勝卓", [p("渡辺", 31000, 1), p("田中", 22000, 2), p("鈴木", 9000, 3), p("中村", null, 4, { absent: true })], { status: "completed", advanceCount: 3 }),
    { status: "finished", champion: { displayName: "渡辺", pictureUrl: "" }, podium: { gold: { displayName: "渡辺" }, silver: { displayName: "田中" }, bronze: { displayName: "鈴木" } } }),
};
// 2回目の取得から返す状態（試合をひらいたまま確定する流れの確認用）。s=advance: 第1試合に申告ずみ → 確定して決勝へ
S.advance = S.mid;
const NEXT: Record<string, unknown> = {
  advance: ev(doneA, doneB, m("f", "決勝卓", [p("田中"), p("山田 太郎"), p("渡辺"), p("中村")], { advanceCount: 3 })),
};

// ダーツ（&game=darts）: 準々決勝4試合 → 準決勝2試合 → 決勝。1試合 2〜4人、通過人数は試合ごと
const dq = (a: unknown, b: unknown, c: unknown, d: unknown) => ({ type: "prelim", label: "準々決勝", advanceCount: 2, matches: [a, b, c, d] });
const dev = (q: unknown[], s5: unknown, s6: unknown, f: unknown, over = {}) => ({ ...ev(null, null, null), name: "ダーツチャンピオンシップ", eventDate: "2026-12-18",
  rounds: [dq(q[0], q[1], q[2], q[3]), { type: "prelim", label: "準決勝", advanceCount: 2, matches: [s5, s6] }, { type: "final", label: "決勝", advanceCount: 3, matches: [f] }], ...over });
const QN = [["山田 太郎", "田中", "鈴木"], ["佐藤", "高橋", "伊藤"], ["渡辺", "中村", "小林"], ["加藤", "吉田", "山本"]];
const q0 = QN.map((names, i) => m(`q${i + 1}`, `準々決勝${"ABCD"[i]}卓`, names.map((n) => p(n))));
const q1With = (players: unknown[], over = {}) => [m("q1", "準々決勝A卓", players, over), ...q0.slice(1)];
const QP = [[612, 540, 486], [588, 524, 431], [603, 557, 472], [566, 548, 495]];
const qDone = [["田中", "山田 太郎", "鈴木"], ...QN.slice(1)].map((names, i) => m(`q${i + 1}`, `準々決勝${"ABCD"[i]}卓`, names.map((n, j) => p(n, QP[i][j], j + 1)), { status: "completed" }));
const seats = (a: string, b: string) => [`${a} 1位`, `${a} 2位`, `${b} 1位`, `${b} 2位`];
const s5 = m("s5", "準決勝A卓", [], { pendingSeats: seats("準々決勝A卓", "準々決勝B卓") });
const s6 = m("s6", "準決勝B卓", [], { pendingSeats: seats("準々決勝C卓", "準々決勝D卓") });
const df = m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: seats("準決勝A卓", "準決勝B卓") });
const s5Done = m("s5", "準決勝A卓", [p("田中", 598, 1), p("山田 太郎", 571, 2), p("佐藤", 540, 3), p("高橋", 512, 4)], { status: "completed" });
const s6Done = m("s6", "準決勝B卓", [p("渡辺", 590, 1), p("加藤", 561, 2), p("中村", 533, 3), p("吉田", 470, 4)], { status: "completed" });
const dPodium = (g: string, s: string, b: string) => ({ status: "finished", champion: { displayName: g, pictureUrl: "" }, podium: { gold: { displayName: g }, silver: { displayName: s }, bronze: { displayName: b } } });
const D: Record<string, unknown> = {
  start: dev(q0, s5, s6, df),
  one: dev(q1With([p("山田 太郎"), p("田中", 612), p("鈴木")]), s5, s6, df),
  two: dev(q1With([p("山田 太郎"), p("田中", 612), p("鈴木", 486)]), s5, s6, df),
  tie: dev(q1With([p("山田 太郎", 540, null, { tied: true }), p("田中", 612), p("鈴木", 540, null, { tied: true })], { status: "tiebreak", tiebreakMine: true, tiebreakRound: 1 }), s5, s6, df),
  absent: dev(q1With([p("山田 太郎", 540), p("田中", null, null, { absent: true }), p("鈴木")]), s5, s6, df),
  mid: dev(qDone, m("s5", "準決勝A卓", [p("山田 太郎"), p("田中", 598), p("佐藤"), p("高橋")]), m("s6", "準決勝B卓", [p("渡辺"), p("中村"), p("加藤"), p("吉田")]), df),
  redo: dev([{ ...qDone[0], redoRequest: { mine: false, displayName: "鈴木", requestedAt: AT, points: 600 } }, ...qDone.slice(1)],
    m("s5", "準決勝A卓", [p("山田 太郎"), p("田中"), p("佐藤"), p("高橋")], { waitingUpstreamRedo: true }), m("s6", "準決勝B卓", [p("渡辺"), p("中村"), p("加藤"), p("吉田")]), df),
  final: dev(qDone, s5Done, s6Done, m("f", "決勝卓", [p("山田 太郎"), p("田中", 574), p("渡辺"), p("加藤", 561)], { advanceCount: 3 })),
  done: dev(qDone, s5Done, s6Done, m("f", "決勝卓", [p("山田 太郎", 648, 1), p("渡辺", 602, 2), p("田中", 574, 3), p("加藤", 561, 4)], { status: "completed", advanceCount: 3 }), dPodium("山田 太郎", "渡辺", "田中")),
  lost: dev([m("q1", "準々決勝A卓", [p("田中", 612, 1), p("鈴木", 540, 2), p("山田 太郎", 486, 3)], { status: "completed" }), ...qDone.slice(1)],
    { ...s5Done, players: [p("田中", 598, 1), p("鈴木", 571, 2), p("佐藤", 540, 3), p("高橋", 512, 4)] }, s6Done,
    m("f", "決勝卓", [p("渡辺", 648, 1), p("田中", 602, 2), p("鈴木", 574, 3), p("加藤", null, 4, { absent: true })], { status: "completed", advanceCount: 3 }), dPodium("渡辺", "田中", "鈴木")),
  // 崩れの確認: 2人・3人・4人、試合ごとに違う通過人数、シード、管理者が付けた長い試合名、長い名前
  mixed: dev([m("q1", "準々決勝A卓", [p("山田 太郎", 540), p("伊藤 健太郎左衛門")], { advanceCount: 1 }), m("q2", "準々決勝B卓", [p("佐藤"), p("高橋"), p("鈴木")]),
    m("q3", "クリスマス特別エキシビションマッチ", [p("渡辺"), p("中村"), p("小林"), p("加藤", null, null, { absent: true })]), m("q4", "準々決勝D卓", [p("吉田"), p("山本")], { advanceCount: 1 })],
    m("s5", "準決勝A卓", [p("田中", null, null, { seed: true })], { pendingSeats: ["準々決勝A卓 1位", "準々決勝B卓 1位", "準々決勝B卓 2位"] }),
    m("s6", "準決勝B卓", [p("松本 ジョナサン 翔太郎", null, null, { seed: true })], { advanceCount: 1, pendingSeats: ["クリスマス特別エキシビションマッチ 1位", "クリスマス特別エキシビションマッチ 2位", "準々決勝D卓 1位"] }),
    m("f", "決勝卓", [], { advanceCount: 3, pendingSeats: ["準決勝A卓 1位", "準決勝A卓 2位", "準決勝B卓 1位"] }), { confirmedCount: 13 }),
};
// s=advance: 第1試合に申告ずみ → 確定して第5試合へ
D.advance = dev(q1With([p("山田 太郎", 540), p("田中", 612), p("鈴木")]), s5, s6, df);
const D_NEXT: Record<string, unknown> = {
  advance: dev(qDone, m("s5", "準決勝A卓", [p("田中"), p("山田 太郎"), p("佐藤"), p("高橋")]), m("s6", "準決勝B卓", [p("渡辺"), p("中村"), p("加藤"), p("吉田")]), df),
};

export default function Page() {
  // 本番では出さない（develop 専用の検証ツールと同じガード）
  if (isProduction()) notFound();
  const [game, setGame] = useState<"poker" | "darts" | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const key = q.get("s") ?? "start";
    const game = q.get("game") === "darts" ? "darts" : "poker";
    const [first, next] = game === "darts" ? [D, D_NEXT] : [S, NEXT];
    const api = `/api/${game}/cs`;
    let gets = 0;
    const originalFetch = window.fetch;
    const sampleFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
      const method = (init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
      const sameOrigin = url.origin === location.origin;
      if (sameOrigin && url.pathname === api && method === "GET") {
        const data = gets++ > 0 && next[key] ? next[key] : first[key];
        return new Response(JSON.stringify({ event: data, entered: true }), { status: 200 });
      }
      if (sameOrigin && url.pathname === `${api}/entry` && ["POST", "DELETE"].includes(method)) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (sameOrigin && url.pathname === `${api}/match` && method === "PATCH") {
        try {
          const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
          if (body.csEventId === "cs1") return new Response(JSON.stringify({ success: true }), { status: 200 });
        } catch { /* 対象外のリクエストは元の fetch に渡す */ }
      }
      return originalFetch.call(window, input, init);
    };
    window.fetch = sampleFetch;
    setGame(game);
    const open = q.get("open");
    const timer = open ? setTimeout(() => {
      const buttons = [...document.querySelectorAll("button")];
      (buttons.find((b) => (open === "players" ? b.textContent?.startsWith("選手") : open === "me" ? b.textContent === "試合をひらく" : b.getAttribute("aria-label")?.startsWith(open))) as HTMLButtonElement | undefined)?.click();
    }, 1200) : undefined;
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      if (window.fetch === sampleFetch) window.fetch = originalFetch;
    };
  }, []);
  return (
    <PageBg>
      <header className="px-5 pt-[52px] pb-3"><PageHeading title="GAME" /></header>
      <div className="px-4 pb-4">{game && <MahjongCsView game={game} />}</div>
    </PageBg>
  );
}
