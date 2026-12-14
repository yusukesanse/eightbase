/** CSの参加資格・本人の段と順位・優先枠を種目ごとに求める（サーバー専用）。 */
import { getDb } from "@/lib/firebaseAdmin";
import { hasPlayedMahjongLeague } from "@/lib/mahjongCsServer";
import { rankSeasonScores, type SeasonScoreLike } from "@/lib/seasonRanking";
import { pokerTierForRank } from "@/types/poker";
import { dartsTierForRank } from "@/types/darts";
import { billiardsTierForRank } from "@/types/billiards";
import { computeStandings } from "@/lib/mahjong";
import { CS_RULES, type CsGame, type GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent, MahjongLeagueAssignment } from "@/types";

/** リーグの順位が無い人の順位（並びの末尾） */
export const NON_LEAGUE_RANK = 100000;

const byIsoDesc = (a?: string, b?: string) => (b ?? "").localeCompare(a ?? "");

async function latestMahjongAssignment(seasonId: string): Promise<MahjongLeagueAssignment | undefined> {
  const snap = await getDb().collection("mahjongLeagueAssignments").where("seasonId", "==", seasonId).get();
  return snap.docs.map((d) => d.data() as MahjongLeagueAssignment).sort((a, b) => byIsoDesc(a.confirmedAt, b.confirmedAt))[0];
}

type ScoreGame = Exclude<CsGame, "mahjong">;
const TIER_FOR_RANK: Record<ScoreGame, (rank: number) => string> = {
  poker: pokerTierForRank, darts: dartsTierForRank, billiards: billiardsTierForRank,
};

// ponytail: シーズンの scores を全件読む。参加表明と作成のときだけ呼ぶ（ポーリングでは呼ばない）
async function seasonOrder(game: ScoreGame, seasonId: string): Promise<string[]> {
  const snap = await getDb().collection("scores").where("seasonId", "==", seasonId).get();
  return rankSeasonScores(snap.docs.map((d) => d.data() as SeasonScoreLike), game);
}

export async function hasPlayedLeague(game: CsGame, seasonId: string, lineUserId: string): Promise<boolean> {
  if (game === "mahjong") return hasPlayedMahjongLeague(seasonId, lineUserId);
  const snap = await getDb().collection("scores")
    .where("seasonId", "==", seasonId).where("lineUserId", "==", lineUserId).limit(1).get();
  return !snap.empty;
}

export type LeagueStandingMap = Map<string, { tier: string; rank: number }>;

/**
 * 今のランキング（利用者のリーグ画面と同じ計算）から全員の段と順位を求める。
 * ponytail: 麻雀は mahjongTables、他は scores をシーズン全件読む。参加表明と管理 API だけで呼ぶ（ポーリングでは呼ばない）
 */
export async function leagueStandingsMap(game: CsGame, seasonId: string): Promise<LeagueStandingMap> {
  if (game === "mahjong") {
    return new Map((await computeStandings(seasonId)).map((s) => [s.lineUserId, { tier: s.tier, rank: s.rank }]));
  }
  return new Map((await seasonOrder(game, seasonId)).map((id, i) => [id, { tier: TIER_FOR_RANK[game](i + 1), rank: i + 1 }]));
}

const liveStanding = (map: LeagueStandingMap, lineUserId: string, rules: Pick<GameCsRules, "tierLabels">) =>
  map.get(lineUserId) ?? { tier: rules.tierLabels[2], rank: NON_LEAGUE_RANK };

export async function leagueStanding(game: CsGame, seasonId: string, lineUserId: string): Promise<{ tier: string; rank: number }> {
  return liveStanding(await leagueStandingsMap(game, seasonId), lineUserId, CS_RULES[game]);
}

/**
 * 参加者の段と順位を今のランキングで付け直した写しを返す（表示用。Firestore には書かない）。
 * 保存値は参加表明した時点のものなので、ランキングが動くと古くなる。ダミー（demoDummy）は元の値のまま。
 */
export function withLiveTiers<T extends Pick<MahjongCsEvent, "entries" | "entrants">>(
  event: T, map: LeagueStandingMap, rules: Pick<GameCsRules, "tierLabels">,
): T {
  const dummies = new Set((event.entries ?? []).filter((e) => e.demoDummy).map((e) => e.lineUserId));
  const live = <P extends { lineUserId: string }>(p: P): P =>
    dummies.has(p.lineUserId) ? p : { ...p, ...liveStanding(map, p.lineUserId, rules) };
  return {
    ...event,
    ...(event.entries ? { entries: event.entries.map(live) } : {}),
    entrants: (event.entrants ?? []).map(live),
  };
}

export async function fetchPriorityUserIds(game: CsGame, seasonId: string): Promise<string[]> {
  if (game === "mahjong") {
    return ((await latestMahjongAssignment(seasonId))?.entries ?? [])
      .filter((e) => e.tier === "M1" || e.tier === "M2").map((e) => e.lineUserId);
  }
  return (await seasonOrder(game, seasonId)).slice(0, 8);
}
