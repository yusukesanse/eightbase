jest.mock("@/lib/firebaseAdmin", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/adminAuth", () => ({ checkAdminAuth: jest.fn().mockResolvedValue("admin@example.com") }));
jest.mock("@/lib/mahjong", () => ({ getActiveSeason: jest.fn(), computeStandings: jest.fn() }));
jest.mock("@/lib/auditLog", () => ({ writeAuditLog: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/env", () => ({ isProduction: jest.fn().mockReturnValue(false) }));
jest.mock("firebase-admin/firestore", () => {
  const deleteSentinel = Symbol("FieldValue.delete");
  return { FieldValue: { delete: jest.fn(() => deleteSentinel) } };
});

import { writeAuditLog } from "@/lib/auditLog";
import { getDb } from "@/lib/firebaseAdmin";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getActiveSeason, computeStandings } from "@/lib/mahjong";
import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import type { NextRequest } from "next/server";

type Data = Record<string, unknown>;

function makeDb() {
  const store = new Map<string, Map<string, Data>>();
  let nextId = 1;
  const transactionUpdates: Data[][] = [];
  const applyUpdate = (current: Data, update: Data): Data => {
    const result = { ...current };
    for (const [key, value] of Object.entries(update)) {
      if (value === FieldValue.delete()) delete result[key];
      else result[key] = value;
    }
    return result;
  };
  const col = (n: string) => {
    if (!store.has(n)) store.set(n, new Map());
    return store.get(n)!;
  };
  const docRef = (c: string, id: string) => ({
    __c: c,
    id,
    get: async () => ({ exists: col(c).has(id), id, data: () => col(c).get(id) }),
    set: async (d: Data) => { col(c).set(id, { ...d }); },
    update: async (d: Data) => {
      const cur = col(c).get(id) ?? {};
      col(c).set(id, applyUpdate(cur, d));
    },
    delete: async () => { col(c).delete(id); },
  });
  const query = (c: string, conds: [string, string, unknown][], lim?: number) => ({
    where: (f: string, op: string, v: unknown) => query(c, [...conds, [f, op, v]], lim),
    limit: (n: number) => query(c, conds, n),
    get: async () => {
      const rows = [...col(c).entries()]
        .filter(([, v]) => conds.every(([f, op, val]) => {
          if (op === "array-contains") return Array.isArray(v[f]) && (v[f] as unknown[]).includes(val);
          if (op === "==") return v[f] === val;
          throw new Error(`Unsupported operator: ${op}`);
        }))
        .map(([id, v]) => ({ id, data: () => v }));
      const docs = lim == null ? rows : rows.slice(0, lim);
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  return {
    runTransaction: async <T>(fn: (tx: {
      get: (ref: ReturnType<typeof docRef>) => ReturnType<ReturnType<typeof docRef>["get"]>;
      set: (ref: ReturnType<typeof docRef>, d: Data, opt?: { merge?: boolean }) => void;
      update: (ref: ReturnType<typeof docRef>, d: Data) => void;
    }) => Promise<T>) => {
      const updates: Data[] = [];
      transactionUpdates.push(updates);
      const tx = {
        get: (ref: ReturnType<typeof docRef>) => ref.get(),
        set: (ref: ReturnType<typeof docRef>, d: Data, opt?: { merge?: boolean }) => {
          const cur = opt?.merge ? (col(ref.__c).get(ref.id) ?? {}) : {};
          col(ref.__c).set(ref.id, { ...cur, ...d });
        },
        update: (ref: ReturnType<typeof docRef>, d: Data) => {
          updates.push(d);
          const cur = col(ref.__c).get(ref.id) ?? {};
          col(ref.__c).set(ref.id, applyUpdate(cur, d));
        },
      };
      return await fn(tx);
    },
    batch: () => {
      const ops: [string, string, Data, boolean][] = [];
      return {
        // merge:true は既存フィールドを残す（paymentTransactionId 等を消さない）。
        set: (ref: { __c: string; id: string }, d: Data, opt?: { merge?: boolean }) => {
          ops.push([ref.__c, ref.id, d, opt?.merge === true]);
        },
        commit: async () => {
          ops.forEach(([c, id, d, merge]) => {
            col(c).set(id, merge ? { ...(col(c).get(id) ?? {}), ...d } : { ...d });
          });
        },
      };
    },
    collection: (c: string) => ({
      doc: (id?: string) => {
        if (id === undefined) {
          do { id = `auto_${nextId++}`; } while (col(c).has(id));
        }
        return docRef(c, id);
      },
      add: async (d: Data) => {
        let id: string;
        do { id = `auto_${nextId++}`; } while (col(c).has(id));
        const ref = docRef(c, id);
        await ref.set(d);
        return ref;
      },
      where: (f: string, op: string, v: unknown) => query(c, [[f, op, v]]),
    }),
    __store: store,
    transactionUpdates,
    // Match Firestore data() typing so the brief's assertions remain verbatim.
    _get: (c: string, id: string): DocumentData => store.get(c)!.get(id)!,
    _set: (c: string, id: string, d: Data) => col(c).set(id, d),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  (checkAdminAuth as jest.Mock).mockResolvedValue("admin@example.com");
  (getActiveSeason as jest.Mock).mockResolvedValue({ seasonId: "s1" });
  // 応答の段は今のランキングで付け直す。既定は「誰もランキングに居ない」
  (computeStandings as jest.Mock).mockResolvedValue([]);
  (isProduction as jest.Mock).mockReturnValue(false);
});

import { GET as GET_LIST, POST } from "@/app/api/admin/mahjong/cs/route";
import { GET, PATCH, DELETE } from "@/app/api/admin/mahjong/cs/[csEventId]/route";
import { isProduction } from "@/lib/env";

const params = { params: Promise.resolve({ csEventId: "cs1" }) };
const body = (b: unknown) => ({ json: async () => b } as unknown as NextRequest);
const create = {
  name: "秋CS", eventDate: "2026-10-20", capacity: 6,
  entryOpensAt: "2026-10-01T00:00:00+09:00", entryClosesAt: "2026-10-08T00:00:00+09:00",
};

function withAssignment(db: ReturnType<typeof makeDb>) {
  db._set("mahjongLeagueAssignments", "as1", {
    seasonId: "s1", confirmedAt: "2026-09-30T00:00:00Z",
    entries: [
      { lineUserId: "m1", tier: "M1", rank: 1 }, { lineUserId: "m2", tier: "M2", rank: 5 },
      { lineUserId: "m3", tier: "M3", rank: 9 },
    ],
  });
}

it("作成: 優先枠は最新の確定編成の M1・M2 で固定し、status は entry", async () => {
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await POST(body(create));
  expect(res.status).toBe(201);
  const { event } = await res.json();
  expect(event.status).toBe("entry");
  expect(event.priorityUserIds.sort()).toEqual(["m1", "m2"]);
});

it.each([
  ["定員が整数でない", { capacity: 4.5 }],
  ["定員が3以下", { capacity: 3 }],
  ["締切が開始より前", { entryClosesAt: "2026-09-01T00:00:00+09:00" }],
  ["開催日の形式が不正", { eventDate: "2026/10/20" }],
])("作成: %s は 400", async (_, over) => {
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  expect((await POST(body({ ...create, ...over }))).status).toBe(400);
});

it("作成: 定員が優先枠より少ないと 400", async () => {
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  // 優先枠は2名。定員4は OK、ここでは優先枠を5名にして定員4を弾く
  db._set("mahjongLeagueAssignments", "as2", {
    seasonId: "s1", confirmedAt: "2026-10-01T00:00:00Z",
    entries: ["a", "b", "c", "d", "e"].map((id) => ({ lineUserId: id, tier: "M1", rank: 1 })),
  });
  expect((await POST(body({ ...create, capacity: 4 }))).status).toBe(400);
});

function closedEvent(db: ReturnType<typeof makeDb>) {
  const ids = ["a", "b", "c", "d"];
  db._set("mahjongCsEvents", "cs1", {
    csEventId: "cs1", seasonId: "s1", eventDate: create.eventDate, status: "closed", capacity: 4, priorityUserIds: [],
    entries: ids.map((id, i) => ({ lineUserId: id, displayName: id, tier: "M3", rank: 100000,
      enteredAt: `2026-10-01T00:0${i}:00Z`, state: "confirmed" })),
    entrants: ids.map((id) => ({ lineUserId: id, displayName: id, rank: 100000, seed: false })),
    rounds: [],
  });
}
const oneTable = (seats: unknown[]) => [{ type: "final", label: "決勝", advanceCount: 1,
  matches: [{ matchId: "F", label: "決勝卓", players: [], status: "reporting", seats }] }];
const P = (id: string) => ({ kind: "player", lineUserId: id });

it("確定: 検証 NG なら 400 と errors を返し、状態は変えない", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "confirmBracket", seedUserIds: [], canvas: canvas(["a", "b", "c"]) }), params);
  expect(res.status).toBe(400);
  expect((await res.json()).errors.length).toBeGreaterThan(0);
  expect(db._get("mahjongCsEvents", "cs1").status).toBe("closed");
  expect(db._get("mahjongCsEvents", "cs1")).not.toHaveProperty("bracket");
  expect(db._get("mahjongCsEvents", "cs1").rounds).toEqual([]);
  expect(writeAuditLog).not.toHaveBeenCalled();
});

it("確定: OK なら running になり、シードが entrants に反映される", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "confirmBracket", seedUserIds: ["a"], canvas: canvas(["a", "b", "c", "d"]) }), params);
  expect(res.status).toBe(200);
  const ev = db._get("mahjongCsEvents", "cs1");
  expect(ev.status).toBe("running");
  expect(ev.rounds[0].matches[0].players).toHaveLength(4);
  expect(ev.entrants.find((e: { lineUserId: string }) => e.lineUserId === "a").seed).toBe(true);
});

it("GET: 応答の段と順位は今のランキングで付け直し、Firestore には書かない", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  // 保存値は全員 M3（確定編成が無いシーズンで参加表明した・2026-12-14 本番）
  (computeStandings as jest.Mock).mockResolvedValue([
    { lineUserId: "a", tier: "M1", rank: 1 }, { lineUserId: "b", tier: "M2", rank: 5 }]);
  const res = await GET(body({}), params);
  expect(res.status).toBe(200);
  const { event } = await res.json();
  expect(event.entries.map((e: Data) => [e.lineUserId, e.tier, e.rank])).toEqual([
    ["a", "M1", 1], ["b", "M2", 5], ["c", "M3", 100000], ["d", "M3", 100000]]);
  expect(event.entrants.slice(0, 2)).toMatchObject([{ tier: "M1", rank: 1 }, { tier: "M2", rank: 5 }]);
  const stored = db._get("mahjongCsEvents", "cs1");
  expect(stored.entries.every((e: Data) => e.tier === "M3" && e.rank === 100000)).toBe(true);
  expect(stored.entrants.every((e: Data) => e.tier === undefined && e.rank === 100000)).toBe(true);

  // ランキングが読めなくても応答は止めず、保存値の段で返す
  (computeStandings as jest.Mock).mockRejectedValue(new Error("boom"));
  jest.spyOn(console, "error").mockImplementationOnce(() => {});
  const fallback = await GET(body({}), params);
  expect(fallback.status).toBe(200);
  expect((await fallback.json()).event.entries[0]).toMatchObject({ tier: "M3", rank: 100000 });
});

it("確定: 参加確定者でない人をシードにすると 400", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "confirmBracket", seedUserIds: ["zz"], canvas: canvas(["a", "b", "c", "d"]) }), params);
  expect(res.status).toBe(400);
});

it("受付中でない CS に closeNow は 409", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "closeNow" }), params)).status).toBe(409);
});

it("締切後に参加者を外すと、編成の下書きの席も空く", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  db._get("mahjongCsEvents", "cs1").bracket = { seedUserIds: ["a"], canvas: canvas(["a", "b", "c", "d"]),
    rounds: oneTable([P("a"), P("b"), P("c"), P("d")]) };
  await PATCH(body({ action: "removeEntry", lineUserId: "a" }), params);
  const ev = db._get("mahjongCsEvents", "cs1");
  expect(ev.bracket.rounds[0].matches[0].seats[0]).toBeNull();
  expect(ev.bracket.seedUserIds).toEqual([]);
  expect(ev.bracket.canvas).toEqual(canvas(["b", "c", "d"]));
  expect(ev.entrants.map((e: { lineUserId: string }) => e.lineUserId)).toEqual(["b", "c", "d"]);
});

it("fillDummies は本番では 404", async () => {
  (isProduction as jest.Mock).mockReturnValue(true);
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "fillDummies" }), params)).status).toBe(404);
});

function entryEvent(db: ReturnType<typeof makeDb>, over: Data = {}) {
  db._set("mahjongCsEvents", "cs1", {
    ...create, csEventId: "cs1", seasonId: "s1", status: "entry",
    entryClosesAt: "2099-01-01T00:00:00Z", priorityUserIds: [],
    entries: [], entrants: [], rounds: [],
    createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    ...over,
  });
}
const entry = (id: string, index: number, state = "confirmed") => ({
  lineUserId: id, displayName: id, tier: "M3", rank: 100000,
  enteredAt: `2026-10-01T00:0${index}:00Z`, state,
});

it.each([
  ["開始より前", "2026-09-30T00:00:00+09:00"],
  ["開始と同時", create.entryOpensAt],
])("updateEntry: 締切が%sなら 400", async (_, entryClosesAt) => {
  const db = makeDb(); entryEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const before = db._get("mahjongCsEvents", "cs1");
  const res = await PATCH(body({ action: "updateEntry", entryClosesAt }), params);
  expect(res.status).toBe(400);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
});

it("updateEntry: 定員を下げると先着順で確定・キャンセル待ちを再配分する", async () => {
  const db = makeDb();
  entryEvent(db, {
    eventDate: "2099-01-01",
    entries: ["a", "b", "c", "d", "e", "f"].map((id, i) => entry(id, i)),
  });
  (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "updateEntry", capacity: 4 }), params)).status).toBe(200);
  const ev = db._get("mahjongCsEvents", "cs1");
  expect(ev.capacity).toBe(4);
  expect(ev.entries.map((e: { lineUserId: string; state: string }) => [e.lineUserId, e.state]))
    .toEqual([["a", "confirmed"], ["b", "confirmed"], ["c", "confirmed"], ["d", "confirmed"],
      ["e", "waitlisted"], ["f", "waitlisted"]]);
});

it.each([
  { closes: "2026-10-20T15:00:00Z", changeDeadline: true, status: 400 },
  { closes: "2026-10-20T15:00:00Z", changeDeadline: false, status: 400 },
  { closes: "2026-10-20T14:59:59Z", changeDeadline: true, status: 200 },
  { closes: "2026-10-20T14:59:59Z", changeDeadline: false, status: 200 },
])("updateEntry: JSTの締切日と開催日を比較する (%j)", async ({ closes, changeDeadline, status }) => {
  jest.useFakeTimers().setSystemTime(new Date("2026-10-05T00:00:00Z"));
  try {
    const db = makeDb();
    entryEvent(db, { entryClosesAt: changeDeadline ? create.entryClosesAt : closes });
    (getDb as jest.Mock).mockReturnValue(db);
    const before = structuredClone(db._get("mahjongCsEvents", "cs1"));
    const res = await PATCH(body({
      action: "updateEntry",
      capacity: 5,
      ...(changeDeadline ? { entryClosesAt: closes } : {}),
    }), params);
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(await res.json()).toEqual({ error: "開催日は参加受付の締切日以降にしてください" });
      expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
      expect(db.transactionUpdates.flat()).toHaveLength(0);
    } else {
      expect(db._get("mahjongCsEvents", "cs1")).toMatchObject({ capacity: 5, entryClosesAt: closes });
    }
    expect(writeAuditLog).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it("closeNow: 受付中なら締切を現在時刻にして参加者を確定し、未表明の優先枠を開放する", async () => {
  jest.useFakeTimers().setSystemTime(new Date("2026-10-05T00:00:00Z"));
  try {
    const db = makeDb();
    entryEvent(db, { capacity: 4, priorityUserIds: ["p1"], entries: [
      entry("a", 0), entry("b", 1), entry("c", 2), entry("d", 3, "waitlisted"),
      entry("e", 4, "waitlisted"),
    ] });
    (getDb as jest.Mock).mockReturnValue(db);
    expect((await PATCH(body({ action: "closeNow" }), params)).status).toBe(200);
    const ev = db._get("mahjongCsEvents", "cs1");
    expect(ev.status).toBe("closed");
    expect(ev.entryClosesAt).toBe("2026-10-05T00:00:00.000Z");
    expect(ev.entrants.map((e: { lineUserId: string }) => e.lineUserId)).toEqual(["a", "b", "c", "d"]);
    expect(ev.entries.find((e: { lineUserId: string }) => e.lineUserId === "d").state).toBe("confirmed");
    expect(ev.entries.find((e: { lineUserId: string }) => e.lineUserId === "e").state).toBe("waitlisted");
  } finally { jest.useRealTimers(); }
});


it("fillDummies: 非本番では既存参加者を残し、demoユーザーと demo_cs_1 から定員まで埋める", async () => {
  const db = makeDb(); entryEvent(db, { capacity: 4, entries: [entry("a", 0)] });
  (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "fillDummies" }), params)).status).toBe(200);
  const ev = db._get("mahjongCsEvents", "cs1");
  expect(ev.demoDummy).toBe(true);
  expect(ev.entries).toHaveLength(4);
  expect(ev.entries).toContainEqual(entry("a", 0));
  expect(ev.entries).toContainEqual(expect.objectContaining({
    lineUserId: "dev-member-01", displayName: "demoユーザー", state: "confirmed",
  }));
  for (let i = 1; i <= 2; i++) {
    expect(ev.entries).toContainEqual(expect.objectContaining({
      lineUserId: `demo_cs_${i}`, displayName: `ダミー${i}`, tier: "M3", state: "confirmed",
    }));
  }
});

it("作成: entrants と rounds は空配列で永続化する", async () => {
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await POST(body(create));
  expect(res.status).toBe(201);
  const { event } = await res.json();
  expect(typeof event.csEventId).toBe("string");
  expect(event.csEventId.length).toBeGreaterThan(0);
  const stored = db._get("mahjongCsEvents", event.csEventId);
  expect(stored.entrants).toEqual([]);
  expect(stored.rounds).toEqual([]);
});

it.each(["updateEntry", "closeNow", "removeEntry", "saveBracket", "confirmBracket", "fillDummies"])(
  "旧方式: capacity のない doc への %s は 409", async (action) => {
    const db = makeDb();
    const legacy = { csEventId: "cs1", seasonId: "s1", status: "setup", entrants: [], rounds: [] };
    db._set("mahjongCsEvents", "cs1", legacy); (getDb as jest.Mock).mockReturnValue(db);
    const res = await PATCH(body({ action, capacity: 4, lineUserId: "a", seedUserIds: [],
      canvas: canvas(["a", "b", "c", "d"]) }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("旧形式のCSは変更できません");
    expect(db._get("mahjongCsEvents", "cs1")).toEqual(legacy);
  },
);

it.each([3, 5])("saveBracket: seats が %i 席なら 400", async (length) => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "saveBracket", seedUserIds: [],
    rounds: oneTable(Array.from({ length }, () => null)) }), params);
  expect(res.status).toBe(400);
  expect(db._get("mahjongCsEvents", "cs1")).not.toHaveProperty("bracket");
});

it.each(["2026-10-08T00:00:00", "2026-10-08", "2026-13-08T00:00:00Z"])(
  "POST: offset 必須かつ解釈可能な日時のみ許す (%s)", async (entryClosesAt) => {
    const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
    expect((await POST(body({ ...create, entryClosesAt }))).status).toBe(400);
    expect(db.__store.get("mahjongCsEvents")?.size ?? 0).toBe(0);
    expect(writeAuditLog).not.toHaveBeenCalled();
  },
);

it.each(["2026-10-01T00:00:00", "2026-10-01", "2026-13-01T00:00:00Z"])(
  "POST: 開始日時も offset 必須 (%s)", async (entryOpensAt) => {
    const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
    expect((await POST(body({ ...create, entryOpensAt }))).status).toBe(400);
  },
);

it.each([
  { entryClosesAt: "2026-10-08T00:00:00" },
  { entryOpensAt: "2026-10-01T00:00:00" },
  { entryClosesAt: "2026-13-08T00:00:00Z" },
])("updateEntry: 不正な日時は 400 (%j)", async (over) => {
  const db = makeDb(); entryEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const before = db._get("mahjongCsEvents", "cs1");
  expect((await PATCH(body({ action: "updateEntry", ...over }), params)).status).toBe(400);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
});

it("POST: Firestore の自動 ID と認証結果の actor で作成を監査する", async () => {
  const actor = "creator@example.com";
  (checkAdminAuth as jest.Mock).mockResolvedValue(actor);
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await POST(body(create));
  expect(res.status).toBe(201);
  const { event } = await res.json();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cs.created", actor }));
  expect(event.csEventId).toBe("auto_1");
  expect(db._get("mahjongCsEvents", event.csEventId)).toMatchObject({ name: create.name });
});

it.each([
  ["closeNow", "cs.entryClosed"],
  ["confirmBracket", "cs.bracketConfirmed"],
  ["removeEntry", "cs.entryRemoved"],
])("%s: 認証結果の actor で %s を監査する", async (action, eventType) => {
  const actor = "operator@example.com";
  (checkAdminAuth as jest.Mock).mockResolvedValue(actor);
  const db = makeDb(); closedEvent(db);
  if (action === "closeNow") entryEvent(db);

  (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action, lineUserId: "a", seedUserIds: [],
    canvas: canvas(["a", "b", "c", "d"]) }), params)).status).toBe(200);
  expect(writeAuditLog).toHaveBeenCalledTimes(1);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ eventType, actor }));
  if (action === "removeEntry") {
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      target: { date: create.eventDate, lineUserId: "a" },
      meta: { csEventId: "cs1", lineUserId: "a", phase: "closed" },
    }));
  }
});

it.each(["updateEntry", "saveBracket", "GET"])(
  "%s: 期限切れ entry を closed として永続化する", async (action) => {
    const db = makeDb();
    entryEvent(db, { entryClosesAt: "2000-01-01T00:00:00Z",
      entries: ["a", "b", "c", "d"].map((id, i) => entry(id, i)) });
    (getDb as jest.Mock).mockReturnValue(db);
    const res = action === "GET" ? await GET(body({}), params) : await PATCH(body({
      action, capacity: 5, seedUserIds: [], canvas: canvas(["a", "b", "c", "d"]),
    }), params);
    expect(res.status).toBe(action === "updateEntry" ? 409 : 200);
    const stored = db._get("mahjongCsEvents", "cs1");
    expect(stored.status).toBe("closed");
    expect(stored.entrants).toHaveLength(4);
    if (action === "updateEntry") expect(stored.capacity).toBe(create.capacity);
    else expect((await res.json()).event.status).toBe("closed");
    if (action === "saveBracket") expect(stored.bracket.rounds).toEqual([]);
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "cs.entryClosed", actor: "system", beforeStatus: "entry", afterStatus: "closed",
      meta: { csEventId: "cs1", entrants: 4 },
    }));
    expect(db.transactionUpdates.map((updates) => updates.length)).toEqual([1]);
  },
);

it("closeNow: 開始前なら開始日時も現在時刻にする", async () => {
  jest.useFakeTimers().setSystemTime(new Date("2026-09-01T00:00:00Z"));
  try {
    const db = makeDb(); entryEvent(db); (getDb as jest.Mock).mockReturnValue(db);
    expect((await PATCH(body({ action: "closeNow" }), params)).status).toBe(200);
    expect(db._get("mahjongCsEvents", "cs1")).toMatchObject({
      status: "closed", entryOpensAt: "2026-09-01T00:00:00.000Z", entryClosesAt: "2026-09-01T00:00:00.000Z",
    });
  } finally { jest.useRealTimers(); }
});

it.each(["saveBracket", "confirmBracket"])("%s: 重複シードを一意にして保存する", async (action) => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action, seedUserIds: ["a", "a"],
    canvas: canvas(["a", "b", "c", "d"]) }), params)).status).toBe(200);
  expect(db._get("mahjongCsEvents", "cs1").bracket.seedUserIds).toEqual(["a"]);
});

it("removeEntry: 受付中はキャンセル待ち1番を繰り上げ監査に対象を残す", async () => {
  const db = makeDb();
  entryEvent(db, { capacity: 4, entries: [
    ...["a", "b", "c", "d"].map((id, i) => entry(id, i)),
    entry("e", 4, "waitlisted"), entry("f", 5, "waitlisted"),
  ] });
  (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "removeEntry", lineUserId: "b" }), params)).status).toBe(200);
  expect(db._get("mahjongCsEvents", "cs1").entries.map((e: { lineUserId: string; state: string }) =>
    [e.lineUserId, e.state])).toEqual([
    ["a", "confirmed"], ["c", "confirmed"], ["d", "confirmed"], ["e", "confirmed"], ["f", "waitlisted"],
  ]);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: "cs.entryRemoved", actor: "admin@example.com",
    target: { date: create.eventDate, lineUserId: "b" },
    meta: { csEventId: "cs1", lineUserId: "b", phase: "entry" },
  }));
});

it("saveBracket: running では 409 で変更しない", async () => {
  const db = makeDb(); closedEvent(db);
  db._set("mahjongCsEvents", "cs1", { ...db._get("mahjongCsEvents", "cs1"), status: "running" });
  (getDb as jest.Mock).mockReturnValue(db);
  const before = db._get("mahjongCsEvents", "cs1");
  expect((await PATCH(body({ action: "saveBracket", seedUserIds: [],
    canvas: canvas(["a", "b", "c", "d"]) }), params)).status).toBe(409);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
});

it("未知の action は 400", async () => {
  const db = makeDb(); entryEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const before = db._get("mahjongCsEvents", "cs1");
  expect((await PATCH(body({ action: "unknown" }), params)).status).toBe(400);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
});


it("closeNow: 期限切れ entry も成功し、管理者の締切監査だけを記録する", async () => {
  const db = makeDb();
  entryEvent(db, { entryClosesAt: "2000-01-01T00:00:00Z", entries: [entry("a", 0)] });
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "closeNow" }), params);
  expect(res.status).toBe(200);
  expect((await res.json()).event.status).toBe("closed");
  expect(db._get("mahjongCsEvents", "cs1").entrants).toHaveLength(1);
  expect(db.transactionUpdates.map((updates) => updates.length)).toEqual([1]);
  expect(writeAuditLog).toHaveBeenCalledTimes(1);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: "cs.entryClosed", actor: "admin@example.com", beforeStatus: "entry", afterStatus: "closed",
  }));
});

it.each(["entry", "expired", "closed"])("removeEntry: 未登録の ID は %s でも書込・監査なしで 404", async (phase) => {
  const db = makeDb();
  if (phase === "closed") closedEvent(db);
  else entryEvent(db, { entries: [entry("a", 0)],
    ...(phase === "expired" ? { entryClosesAt: "2000-01-01T00:00:00Z" } : {}) });
  (getDb as jest.Mock).mockReturnValue(db);
  const before = structuredClone(db._get("mahjongCsEvents", "cs1"));
  const res = await PATCH(body({ action: "removeEntry", lineUserId: "missing" }), params);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "参加者が見つかりません" });
  expect(db.transactionUpdates.flat()).toHaveLength(0);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
  expect(writeAuditLog).not.toHaveBeenCalled();
});

it.each(["confirmBracket", "removeEntry"])("%s: 遅延締切後も操作監査は元の entry 状態を記録し、書込は1回", async (action) => {
  const db = makeDb();
  entryEvent(db, { entryClosesAt: "2000-01-01T00:00:00Z",
    entries: ["a", "b", "c", "d"].map((id, i) => entry(id, i)) });
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action, lineUserId: "a", seedUserIds: [],
    canvas: canvas(["a", "b", "c", "d"]) }), params);
  expect(res.status).toBe(200);
  expect(db.transactionUpdates.map((updates) => updates.length)).toEqual([1]);
  expect(writeAuditLog).toHaveBeenCalledTimes(2);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: "cs.entryClosed", actor: "system", beforeStatus: "entry", afterStatus: "closed",
    meta: { csEventId: "cs1", entrants: 4 },
  }));
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: action === "removeEntry" ? "cs.entryRemoved" : "cs.bracketConfirmed",
    actor: "admin@example.com", beforeStatus: "entry",
  }));
});

it.each([
  { action: "fillDummies", status: 409 },
  { action: "removeEntry", lineUserId: "", status: 400 },
  { action: "saveBracket", seedUserIds: [], rounds: [], invalid: true, status: 400 },
  { action: "saveBracket", seedUserIds: ["missing"], status: 400 },
  { action: "confirmBracket", seedUserIds: [], status: 400 },
])("遅延締切後の拒否は締切だけを1回書き込み監査する (%j)", async (input) => {
  const db = makeDb();
  entryEvent(db, { entryClosesAt: "2000-01-01T00:00:00Z", entries: [entry("a", 0)] });
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ ...input,
    canvas: input.invalid ? null : canvas(["a"]) }), params);
  expect(res.status).toBe(input.status);
  expect(db.transactionUpdates.map((updates) => updates.length)).toEqual([1]);
  expect(db._get("mahjongCsEvents", "cs1")).toMatchObject({ status: "closed" });
  expect(db._get("mahjongCsEvents", "cs1")).not.toHaveProperty("bracket");
  expect(writeAuditLog).toHaveBeenCalledTimes(1);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: "cs.entryClosed", actor: "system", beforeStatus: "entry", afterStatus: "closed",
    meta: { csEventId: "cs1", entrants: 1 },
  }));
});


it("一覧: 対象シーズンの最新編成のM1・M2人数を返し、編成・シーズンがなければ0", async () => {
  const db = makeDb(); withAssignment(db); (getDb as jest.Mock).mockReturnValue(db);
  db._set("mahjongLeagueAssignments", "latest", {
    seasonId: "s1", confirmedAt: "2026-10-02T00:00:00Z",
    entries: [{ lineUserId: "a", tier: "M1" }, { lineUserId: "b", tier: "M2" },
      { lineUserId: "c", tier: "M2" }, { lineUserId: "d", tier: "M3" }],
  });
  db._set("mahjongLeagueAssignments", "other", {
    seasonId: "s2", confirmedAt: "2026-10-03T00:00:00Z", entries: [],
  });
  const request = (query = "") => ({ nextUrl: new URL(`http://localhost/api/admin/mahjong/cs${query}`) } as NextRequest);
  expect(await (await GET_LIST(request("?seasonId=s1"))).json()).toEqual({
    events: [], seasonId: "s1", activeSeasonId: "s1", priorityPreviewCount: 3,
  });
  expect((await (await GET_LIST(request("?seasonId=s2"))).json()).activeSeasonId).toBe("s1");
  expect((await (await GET_LIST(request())).json()).priorityPreviewCount).toBe(3);
  expect((await (await GET_LIST(request("?seasonId=empty"))).json()).priorityPreviewCount).toBe(0);
  (getActiveSeason as jest.Mock).mockResolvedValue(null);
  expect(await (await GET_LIST(request())).json()).toEqual({
    events: [], seasonId: null, activeSeasonId: null, priorityPreviewCount: 0,
  });
  expect((await (await GET_LIST(request("?seasonId=s1"))).json()).activeSeasonId).toBeNull();
});


it.each([
  ["2026-10-07", 400],
  ["2026-10-08", 201],
])("POST: JSTの締切日と開催日を比較する (%s → %i)", async (eventDate, status) => {
  const db = makeDb();
  withAssignment(db);
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await POST(body({
    ...create,
    eventDate,
    entryClosesAt: "2026-10-07T15:00:00Z",
  }));
  expect(res.status).toBe(status);
  if (status === 400) {
    expect(await res.json()).toEqual({ error: "開催日は参加受付の締切日以降にしてください" });
    expect(db.__store.get("mahjongCsEvents")?.size ?? 0).toBe(0);
    expect(writeAuditLog).not.toHaveBeenCalled();
  } else {
    expect((await res.json()).event.eventDate).toBe(eventDate);
  }
});


it("廃止した編成再開PATCHは400で変更しない", async () => {
  const db = makeDb();
  entryEvent(db, { status: "running" });
  (getDb as jest.Mock).mockReturnValue(db);
  const before = structuredClone(db._get("mahjongCsEvents", "cs1"));
  const res = await PATCH(body({ action: "reopenBracket" }), params);
  expect(res.status).toBe(400);
  expect(db._get("mahjongCsEvents", "cs1")).toEqual(before);
  expect(writeAuditLog).not.toHaveBeenCalled();
});

it.each(["entry", "closed", "running", "finished"])("DELETE: %sの削除と管理者監査を記録する", async (status) => {
  const db = makeDb();
  entryEvent(db, { status });
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await DELETE(body({}), params);
  expect(res.status).toBe(200);
  expect(db.__store.get("mahjongCsEvents")?.has("cs1")).toBe(false);
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    eventType: "cs.deleted", actor: "admin@example.com", meta: { csEventId: "cs1", status },
  }));
});

it.each(["entry", "closed", "running", "setup"])("POST: 同シーズンの未終了%sを重複作成しない", async (status) => {
  const db = makeDb();
  entryEvent(db, { status });
  (getDb as jest.Mock).mockReturnValue(db);
  const res = await POST(body(create));
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "進行中のCSがあります。終了するか削除してから作成してください" });
  expect(db.__store.get("mahjongCsEvents")?.size).toBe(1);
  expect(writeAuditLog).not.toHaveBeenCalled();
});

it.each([
  { status: "finished" },
  { capacity: null, status: "setup" },
  { capacity: undefined, status: "running" },
  { seasonId: "other", status: "entry" },
])("POST: 終了済み・旧方式・別シーズンは作成を妨げない (%j)", async (over) => {
  const db = makeDb();
  entryEvent(db, over);
  (getDb as jest.Mock).mockReturnValue(db);
  expect((await POST(body(create))).status).toBe(201);
});

const canvas = (playerIds: string[]) => ({ tables: [
  { id: "F", x: 0, y: 0, advanceCount: 1, to: null, playerIds },
] });

it.each(["saveBracket", "confirmBracket"])("%s: rounds-onlyを拒否する", async (action) => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action, seedUserIds: [], rounds: oneTable([P("a"), P("b"), P("c"), P("d")]) }), params);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "編成の形式が不正です" });
});

const malformed = [
  { tables: null }, { tables: Array.from({ length: 201 }, (_, i) => ({ ...canvas([]).tables[0], id: String(i) })) },
  ...[{ id: "" }, { id: "x".repeat(65) }, { id: 1 }, { x: Infinity }, { y: NaN }, { x: "0" },
    { advanceCount: 0 }, { advanceCount: 4 }, { advanceCount: 1.5 }, { advanceCount: "1" },
    { to: 1 }, { to: "x".repeat(65) }, { playerIds: ["a", "a"] }, { playerIds: [1] }, { playerIds: ["a", "b", "c", "d", "e"] }]
    .map(over => ({ tables: [{ ...canvas([]).tables[0], ...over }] })),
  { tables: [canvas([]).tables[0], canvas([]).tables[0]] },
  { tables: [canvas(["a"]).tables[0], { ...canvas(["a"]).tables[0], id: "B" }] },
];
it.each(["saveBracket", "confirmBracket"].flatMap(action => malformed.map(invalid => ({ action, invalid }))))("malformed canvas $action: $invalid", async ({ action, invalid }) => {
    const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
    const res = await PATCH(body({ action, seedUserIds: [], canvas: invalid }), params);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "編成の形式が不正です" });
    expect(db.transactionUpdates.flat()).toHaveLength(0);
});
it.each(["saveBracket", "confirmBracket"])("%s: 非参加者を拒否する", async (action) => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action, seedUserIds: [], canvas: canvas(["missing"]) }), params);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "参加確定者ではない人が入っています" });
});
it("saveBracket: 未完成の図を保存しroundsを空にする", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const draft = canvas(["a"]);
  expect((await PATCH(body({ action: "saveBracket", seedUserIds: ["a"], canvas: draft }), params)).status).toBe(200);
  expect(db._get("mahjongCsEvents", "cs1").bracket).toEqual({ seedUserIds: ["a"], canvas: draft, rounds: [] });
});
it("confirmBracket: 決勝2卓なら変換errorsを返しvalidateBracketに進まない", async () => {
  const bracketLib = await import("@/lib/mahjongCsBracket");
  const validate = jest.spyOn(bracketLib, "validateBracket");
  try {
    const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
    const res = await PATCH(body({ action: "confirmBracket", seedUserIds: [], canvas: {
      tables: [canvas(["a", "b"]).tables[0], { ...canvas(["c", "d"]).tables[0], id: "B" }],
    } }), params);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "編成に不備があります", errors: ["決勝（矢印が出ていない卓）は1つにしてください（今 2 卓）"] });
    expect(validate).not.toHaveBeenCalled();
    expect(db.transactionUpdates.flat()).toHaveLength(0);
  } finally { validate.mockRestore(); }
});
it("confirmBracket: 札と卓別通過人数を生成しrunningにする", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  db._get("mahjongCsEvents", "cs1").entrants = ids.map(lineUserId => ({ lineUserId, displayName: lineUserId, seed: false, rank: 1 }));
  const draft = { tables: [
    { id: "A", x: 0, y: 100, advanceCount: 1, to: "F", playerIds: ids.slice(0, 4) },
    { id: "B", x: 100, y: 100, advanceCount: 3, to: "F", playerIds: ids.slice(4) },
    { id: "F", x: 50, y: 0, advanceCount: 2, to: null, playerIds: [] },
  ] };
  expect((await PATCH(body({ action: "confirmBracket", seedUserIds: [], canvas: draft }), params)).status).toBe(200);
  const ev = db._get("mahjongCsEvents", "cs1");
  expect(ev.status).toBe("running");
  expect(ev.bracket.canvas).toEqual(draft);
  for (const rounds of [ev.bracket.rounds, ev.rounds]) {
    expect(rounds[0].matches.map((m: { advanceCount: number }) => m.advanceCount)).toEqual([1, 3]);
    expect(rounds[1].matches[0]).toMatchObject({ advanceCount: 2, seats: [
      { kind: "ticket", fromMatchId: "A", place: 1 },
      { kind: "ticket", fromMatchId: "B", place: 1 },
      { kind: "ticket", fromMatchId: "B", place: 2 },
      { kind: "ticket", fromMatchId: "B", place: 3 },
    ] });
  }
});

it.each(["saveBracket", "confirmBracket", "removeEntry"])("%s strips extra canvas and table keys", async action => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const dirty = { extra: "discard", tables: [{ ...canvas(["a", "b", "c", "d"]).tables[0], extra: "discard" }] };
  if (action === "removeEntry") db._get("mahjongCsEvents", "cs1").bracket = { seedUserIds: [], rounds: [], canvas: dirty };
  const res = await PATCH(body({ action, lineUserId: "a", seedUserIds: [], canvas: dirty }), params);
  expect(res.status).toBe(200);
  expect(db._get("mahjongCsEvents", "cs1").bracket.canvas).toEqual(canvas(action === "removeEntry" ? ["b", "c", "d"] : ["a", "b", "c", "d"]));
});
it("confirm rejects overflow even when conversion produces rounds", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action: "confirmBracket", seedUserIds: [], canvas: { tables: [
    { ...canvas(["a", "b"]).tables[0], id: "A", to: "F", advanceCount: 3 },
    canvas(["c", "d"]).tables[0],
  ] } }), params);
  expect(res.status).toBe(400);
  expect((await res.json()).errors).toContain("決勝卓: 席が足りません（5名入ります）");
  expect(db.transactionUpdates.flat()).toHaveLength(0);
});


it.each(["saveBracket", "confirmBracket"].flatMap(action =>
  ["あ".repeat(21), "  ", "", 123, null].map(name => ({ action, name }))))("$action: 不正な卓名 $name を拒否する", async ({ action, name }) => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const res = await PATCH(body({ action, seedUserIds: [], canvas: {
    tables: [{ ...canvas(["a", "b", "c", "d"]).tables[0], name }],
  } }), params);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "編成の形式が不正です" });
  expect(db.transactionUpdates.flat()).toHaveLength(0);
});
it.each(["saveBracket", "confirmBracket", "removeEntry"])("%s: 卓名をtrimして保持する", async action => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  const named = { tables: [{ ...canvas(["a", "b", "c", "d"]).tables[0], name: `  ${"あ".repeat(20)}  ` }] };
  if (action === "removeEntry") db._get("mahjongCsEvents", "cs1").bracket = { seedUserIds: [], rounds: [], canvas: named };
  const res = await PATCH(body({ action, lineUserId: "a", seedUserIds: [], canvas: named }), params);
  expect(res.status).toBe(200);
  const stored = db._get("mahjongCsEvents", "cs1");
  expect(stored.bracket.canvas.tables[0].name).toBe("あ".repeat(20));
  if (action === "confirmBracket") expect(stored.rounds[0].matches[0].label).toBe("あ".repeat(20));
});
it("名前未指定の卓にはnameキーを保存しない", async () => {
  const db = makeDb(); closedEvent(db); (getDb as jest.Mock).mockReturnValue(db);
  expect((await PATCH(body({ action: "saveBracket", seedUserIds: [], canvas: canvas(["a"]) }), params)).status).toBe(200);
  expect(db._get("mahjongCsEvents", "cs1").bracket.canvas.tables[0]).not.toHaveProperty("name");
});
