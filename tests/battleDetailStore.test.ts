// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BattleDetail } from "../src/api/types";
import {
  __resetBattleDetailStoreForTest,
  clearPersistedBattleDetails,
  getPersistedBattleDetailStats,
  PERSISTED_DETAIL_MAX_ITEMS,
  PERSISTED_DETAIL_TTL_MS,
  readPersistedBattleDetail,
  writePersistedBattleDetail,
  type PersistedBattleDetailValue
} from "../src/utils/battleDetailStore";

function createFakeIndexedDb() {
  const tables = new Map<string, Map<string, unknown>>();
  const req = <T>(run: () => T) => {
    const target: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
    queueMicrotask(() => {
      try {
        target.result = run();
        target.onsuccess?.();
      } catch {
        target.onerror?.();
      }
    });
    return target;
  };
  const db = {
    objectStoreNames: { contains: (name: string) => tables.has(name) },
    createObjectStore: (name: string) => {
      if (!tables.has(name)) tables.set(name, new Map());
    },
    close: () => undefined,
    transaction: (storeName: string) => {
      if (!tables.has(storeName)) tables.set(storeName, new Map());
      const table = tables.get(storeName)!;
      const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: (name: string) => unknown } = {
        objectStore: () => ({
          get: (key: string) => req(() => table.get(key)),
          getAll: () => req(() => Array.from(table.values())),
          put: (value: { key: string }) => {
            table.set(value.key, structuredClone(value));
            return req(() => value.key);
          },
          delete: (key: string) => {
            table.delete(key);
            return req(() => undefined);
          },
          clear: () => {
            table.clear();
            return req(() => undefined);
          }
        })
      };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    }
  };
  const factory = {
    open: () => {
      const target: { result?: typeof db; onupgradeneeded?: () => void; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        target.result = db;
        target.onupgradeneeded?.();
        target.onsuccess?.();
      });
      return target;
    }
  };
  return { factory, tables };
}

function sampleDetail(gameId: string, pad = ""): PersistedBattleDetailValue {
  const battleDetail: BattleDetail = {
    area_id: "1",
    map_id: 11,
    game_id: gameId,
    game_start_time: "1700000000000",
    game_time_played: 1500,
    game_queue_id: 420,
    team_details: [],
    player_details: pad ? [{ openid: "p1", name: pad, teamId: "100", battleHonour: {}, championId: 1, level: 18, championsKilled: 1, numDeaths: 0, assists: 2, minionsKilled: 100, goldEarned: 10000, totalDamageToChampions: 10000, magicDamageToChampions: 5000, physicalDamageToChampions: 5000, trueDemageToChampions: 0, totalDamageTaken: 5000, summonSpell1Id: 4, summonSpell2Id: 14, gameScore: 80000 }] : []
  };
  return { battle_detail: battleDetail, openid: "self-openid", source: "wegame" };
}

beforeEach(() => {
  __resetBattleDetailStoreForTest();
});

afterEach(() => {
  __resetBattleDetailStoreForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("battleDetailStore IndexedDB 持久化缓存", () => {
  it("无 indexedDB 时安全降级为空且不抛错", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(writePersistedBattleDetail("1|2|u1|g1", sampleDetail("g1"))).resolves.toBeUndefined();
    await expect(readPersistedBattleDetail("1|2|u1|g1")).resolves.toBeNull();
    await expect(getPersistedBattleDetailStats()).resolves.toEqual({ count: 0, bytes: 0 });
  });

  it("跨连接读写命中、按区服与玩家键隔离，并在到期后自动失效清理", async () => {
    const { factory } = createFakeIndexedDb();
    vi.stubGlobal("indexedDB", factory);

    let now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    await writePersistedBattleDetail("1|2|u1|g100", sampleDetail("g100"));
    __resetBattleDetailStoreForTest();

    const hit = await readPersistedBattleDetail("1|2|u1|g100");
    expect(hit?.battle_detail.game_id).toBe("g100");
    expect(hit?.source).toBe("wegame");
    expect(await readPersistedBattleDetail("2|2|u1|g100")).toBeNull();
    expect(await readPersistedBattleDetail("1|2|u2|g100")).toBeNull();

    const stats = await getPersistedBattleDetailStats();
    expect(stats.count).toBe(1);
    expect(stats.bytes).toBeGreaterThan(0);

    // 超过 7 天 TTL 后读取返回 null 并清理
    now += PERSISTED_DETAIL_TTL_MS + 1;
    expect(await readPersistedBattleDetail("1|2|u1|g100")).toBeNull();
    expect((await getPersistedBattleDetailStats()).count).toBe(0);
  });

  it("超出条数上限时按最近访问时间 LRU 淘汰，且清理后归零", async () => {
    const { factory } = createFakeIndexedDb();
    vi.stubGlobal("indexedDB", factory);

    let now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    // 写入上限 + 2 条，先访问最早写入的 g0 让其保持活跃，g1 成为最久未访问项
    for (let i = 0; i < PERSISTED_DETAIL_MAX_ITEMS; i += 1) {
      now += 10;
      await writePersistedBattleDetail(`1|2|u1|g${i}`, sampleDetail(`g${i}`));
    }
    now += 10;
    expect((await readPersistedBattleDetail("1|2|u1|g0"))?.battle_detail.game_id).toBe("g0");

    now += 10;
    await writePersistedBattleDetail("1|2|u1|g_new", sampleDetail("g_new"));

    const stats = await getPersistedBattleDetailStats();
    expect(stats.count).toBe(PERSISTED_DETAIL_MAX_ITEMS);
    expect(await readPersistedBattleDetail("1|2|u1|g0")).not.toBeNull();
    expect(await readPersistedBattleDetail("1|2|u1|g1")).toBeNull();

    await clearPersistedBattleDetails();
    expect(await getPersistedBattleDetailStats()).toEqual({ count: 0, bytes: 0 });
  });
});
