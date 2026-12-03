import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import AramView from "../src/views/AramView.vue";
import { __setAramggOverviewForTest } from "../src/composables/useAramgg";
import { clearAramggApiKey, clearAramggMemoryCache, setAramggApiKey } from "../src/api/aramgg";
import type { AramggOverview } from "../src/api/aramgg";
import katarina from "./fixtures/aramgg-katarina.json";
import descriptions from "./fixtures/aramgg-descriptions.json";

const overview: AramggOverview = {
  dataVersion: "16.21.2",
  gamePatch: "16.21",
  generatedAt: "2026-10-24T17:54:09.213Z",
  augments: [
    {
      id: 1002,
      name: "尖端发明家",
      rarity: 1,
      rarityName: "gold",
      rarityDisplayName: "黄金",
      iconUrl: null,
      description: "装备急速提高。",
      tooltip: "",
      stats: { tier: 2, wins: null, games: null, winRate: 0.5301, pickRate: 0.0901, gamePatch: "16.21", date: "2026-10-23", source: "tencent", region: "CN" },
      topChampions: []
    },
    {
      id: 1001,
      name: "泰坦的坚决",
      rarity: 2,
      rarityName: "prismatic",
      rarityDisplayName: "棱彩",
      iconUrl: null,
      description: "每 10 层获得适应之力。",
      tooltip: "",
      stats: { tier: 5, wins: null, games: null, winRate: 0.4826, pickRate: 0.1708, gamePatch: "16.21", date: "2026-10-23", source: "tencent", region: "CN" },
      topChampions: [{ id: 223, name: "塔姆", iconUrl: null }]
    }
  ],
  champions: [
    {
      id: 17,
      alias: "Teemo",
      name: "提莫",
      title: "迅捷斥候",
      roles: ["marksman", "mage"],
      iconUrl: "https://cdn.dtodo.cn/hextech/champion-icons/17.png",
      stats: { tier: 1, wins: null, games: null, winRate: 0.5445, pickRate: 0.1366, gamePatch: "16.21", date: "2026-10-23", source: "tencent", region: "CN" }
    },
    {
      id: 157,
      alias: "Yasuo",
      name: "亚索",
      title: "疾风剑豪",
      roles: ["fighter", "assassin"],
      iconUrl: "https://cdn.dtodo.cn/hextech/champion-icons/157.png",
      stats: { tier: 2, wins: null, games: null, winRate: 0.5101, pickRate: 0.113, gamePatch: "16.21", date: "2026-10-23", source: "tencent", region: "CN" }
    }
  ]
};

function jsonResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

beforeEach(() => {
  localStorage.clear();
  __setAramggOverviewForTest(overview);
});

afterEach(() => {
  __setAramggOverviewForTest(null);
  clearAramggApiKey();
  clearAramggMemoryCache();
  vi.unstubAllGlobals();
});

describe("海克斯数据视图", () => {
  it("中文输入法组合期间即可按输入框文本筛选，不必等待选字结束", async () => {
    const wrapper = mount(AramView);
    const input = wrapper.get<HTMLInputElement>(".aram-search");
    await input.trigger("compositionstart");
    input.element.value = "泰坦";
    await input.trigger("input", { isComposing: true });
    expect(wrapper.findAll(".aram-row")).toHaveLength(1);
    expect(wrapper.get(".aram-row").text()).toContain("泰坦的坚决");
    await input.trigger("compositionend");
    expect(input.element.value).toBe("泰坦");
    wrapper.unmount();
  });
  it("点击推荐英雄会清除强化搜索并展示对应英雄的海克斯", async () => {
    __setAramggOverviewForTest({ ...overview, augments: [{ ...overview.augments[1], topChampions: [{ id: 17, name: "提莫", iconUrl: null }] }] });
    setAramggApiKey("test-key");
    const fetchMock = vi.fn(async () => jsonResponse({ data: { champion: overview.champions[0], augments: [{ id: 2001, name: "提莫适配强化", stats: { rank: 1 } }] } }));
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mount(AramView);
    await wrapper.get(".aram-search").setValue("泰坦");
    await wrapper.get(".aram-row").trigger("click");
    await wrapper.get("button.aram-chip").trigger("click");
    await flushPromises();
    expect(wrapper.get(".aram-detail-title").text()).toBe("提莫");
    expect(wrapper.get(".aram-aug-name").text()).toBe("1. 提莫适配强化");
    expect((wrapper.get(".aram-search").element as HTMLInputElement).value).toBe("");
    expect(wrapper.get(".aram-row--cur").text()).toContain("提莫");
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/champions/17.json"), expect.anything());
    wrapper.unmount();
  });

  it("未配置 Key 时也能跳转并读取公开英雄推荐", async () => {
    __setAramggOverviewForTest({ ...overview, augments: [{ ...overview.augments[0], topChampions: [{ id: 157, name: "亚索", iconUrl: null }] }] });
    const fetchMock = vi.fn(async () => jsonResponse({ data: { champion: overview.champions[1], augments: [{ id: 3001, name: "亚索适配强化" }] } })); vi.stubGlobal("fetch", fetchMock);
    const wrapper = mount(AramView);
    await wrapper.get(".aram-row").trigger("click");
    await wrapper.get("button.aram-chip").trigger("click");
    await flushPromises();
    expect(wrapper.get(".aram-detail-title").text()).toBe("亚索");
    expect(wrapper.text()).toContain("亚索适配强化");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
  it("卡特琳娜先展示排名第一的虚幻武器，显示样本口径并排除普通大乱斗出装", async () => {
    __setAramggOverviewForTest({ ...overview, champions: [{ ...overview.champions[0], id: 55, name: "卡特琳娜" }] });
    setAramggApiKey("test-key");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(katarina)));
    const wrapper = mount(AramView);
    await wrapper.findAll("button").find(item => item.text() === "英雄榜")!.trigger("click");
    await wrapper.get(".aram-row").trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".aram-aug-name")[0].text()).toBe("1. 虚幻武器");
    expect(wrapper.text()).toContain("用户上报胜率 · 全球 · 16.21 · 34126 场");
    expect(wrapper.text()).toContain("数据源仅返回其他模式的出装");
    expect(wrapper.find(".aram-item").exists()).toBe(false);
    wrapper.unmount();
  });

  it("缺失的吸血数值明确显示未提供，不展示问号或虚构数字", async () => {
    const { parseAugment } = await import("../src/api/aramgg");
    const item = parseAugment(descriptions.data.find(item => item.id === 2132))!;
    __setAramggOverviewForTest({ ...overview, augments: [item] });
    const wrapper = mount(AramView);
    await wrapper.get(".aram-row").trigger("click");
    expect(wrapper.get(".aram-detail-text").text()).toBe("获得〔未提供〕全能吸血。");
    expect(wrapper.text()).toContain("数据源未提供部分具体数值");
    wrapper.unmount();
  });

  it("快速切换英雄时，迟到响应不会覆盖当前英雄的推荐", async () => {
    setAramggApiKey("test-key");
    const resolves: Array<(value: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => resolves.push(resolve))));
    const wrapper = mount(AramView);
    await wrapper.findAll("button").find(item => item.text() === "英雄榜")!.trigger("click");
    const rows = wrapper.findAll(".aram-row");
    await rows[0].trigger("click");
    await rows[1].trigger("click");
    resolves[1](jsonResponse({ data: { champion: overview.champions[1], augments: [{ id: 2, name: "当前英雄强化" }] } }));
    await flushPromises();
    resolves[0](jsonResponse({ data: { champion: overview.champions[0], augments: [{ id: 1, name: "迟到英雄强化" }] } }));
    await flushPromises();
    expect(wrapper.get(".aram-detail-title").text()).toBe("亚索");
    expect(wrapper.text()).toContain("当前英雄强化");
    expect(wrapper.text()).not.toContain("迟到英雄强化");
    wrapper.unmount();
  });
  it("展示强化榜并按胜率排序，显示数据来源与补丁", () => {
    const wrapper = mount(AramView);
    const text = wrapper.text();
    expect(text).toContain("海克斯数据");
    expect(text).toContain("16.21.2");
    expect(text).toContain("尖端发明家");
    expect(text).toContain("泰坦的坚决");
    expect(text).toContain("53.0%");
    const firstRow = wrapper.find(".aram-row");
    expect(firstRow.text()).toContain("尖端发明家");
  });

  it("品质筛选只保留对应品质", async () => {
    const wrapper = mount(AramView);
    await wrapper.find("select").setValue("prismatic");
    const text = wrapper.text();
    expect(text).toContain("泰坦的坚决");
    expect(text).not.toContain("尖端发明家");
  });

  it("切换到英雄榜并展示英雄胜率", async () => {
    const wrapper = mount(AramView);
    const tab = wrapper.findAll("button").find((item) => item.text() === "英雄榜");
    expect(tab).toBeTruthy();
    await tab!.trigger("click");
    const text = wrapper.text();
    expect(text).toContain("提莫");
    expect(text).toContain("亚索");
    expect(text).toContain("54.4%");
  });

  it("未配置 API Key 时点击英雄可使用公开版本数据", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ champion: overview.champions[0], augments: [{ id: 3002, name: "公开推荐" }] })));
    const wrapper = mount(AramView);
    const tab = wrapper.findAll("button").find((item) => item.text() === "英雄榜");
    await tab!.trigger("click");
    const row = wrapper.findAll(".aram-row").find((item) => item.text().includes("提莫"));
    await row!.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("公开推荐");
  });

  it("配置 API Key 后展示推荐海克斯与出装", async () => {
    setAramggApiKey("hx_live_test");
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: {
          champion: overview.champions[0],
          augments: [
            {
              id: 1002,
              name: "尖端发明家",
              rarity: 1,
              rarityDisplayName: "黄金",
              iconUrl: null,
              stats: { tier: 1, rank: 1, winRate: 0.56, pickRate: 0.2 }
            }
          ],
          builds: [
            {
              tags: ["AP"],
              games: 100,
              wins: 56,
              winRate: 0.56,
              pickRate: 0.12,
              coreItems: [{ id: 6655, name: "卢登的回声" }],
              startingItems: [{ id: 1056, name: "多兰之戒" }],
              summonerSpells: [{ spells: [{ id: 4 }, { id: 12 }], winRate: 0.6, pickRate: 0.3 }],
              skillOrders: [{ skillKeys: ["E", "Q", "W", "Q"], winRate: 0.58 }]
            }
          ]
        }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = mount(AramView);
    const tab = wrapper.findAll("button").find((item) => item.text() === "英雄榜");
    await tab!.trigger("click");
    const row = wrapper.findAll(".aram-row").find((item) => item.text().includes("提莫"));
    await row!.trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const text = wrapper.text();
    expect(text).toContain("推荐海克斯");
    expect(text).toContain("尖端发明家");
    expect(wrapper.html()).toContain("卢登的回声");
    expect(text).toContain("E Q W Q");
  });

  it("空态文案不依赖左右方向，选中行设置 aria-current 并在窄屏滚动到详情面板", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    const originalMatchMedia = window.matchMedia;
    try {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
      window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;

      const wrapper = mount(AramView);
      const detailPanel = wrapper.get(".aram-detail-panel");
      expect(detailPanel.text()).toContain("选择强化查看详情");
      expect(detailPanel.text()).not.toContain("左侧");

      const scrollIntoView = vi.fn();
      (detailPanel.element as HTMLElement).scrollIntoView = scrollIntoView;

      const rows = wrapper.findAll(".aram-row");
      expect(rows[0].attributes("aria-current")).toBeUndefined();
      expect(rows[1].attributes("aria-current")).toBeUndefined();

      await rows[0].trigger("click");
      await flushPromises();
      expect(rows[0].attributes("aria-current")).toBe("true");
      expect(rows[1].attributes("aria-current")).toBeUndefined();
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });

      // 开启减少动效时降级为 auto
      scrollIntoView.mockClear();
      window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as typeof window.matchMedia;
      await rows[1].trigger("click");
      await flushPromises();
      expect(rows[0].attributes("aria-current")).toBeUndefined();
      expect(rows[1].attributes("aria-current")).toBe("true");
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "nearest" });

      // 宽屏且详情面板已在视口内时不触发滚动
      scrollIntoView.mockClear();
      Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
      vi.spyOn(detailPanel.element, "getBoundingClientRect").mockReturnValue({
        top: 120,
        bottom: 500,
        left: 700,
        right: 1100,
        width: 400,
        height: 380,
        x: 700,
        y: 120,
        toJSON: () => ({})
      });
      await rows[0].trigger("click");
      await flushPromises();
      expect(scrollIntoView).not.toHaveBeenCalled();

      // 切换到英雄榜时检查方向中立的空态提示
      await wrapper.findAll("button").find((item) => item.text() === "英雄榜")!.trigger("click");
      expect(detailPanel.text()).toContain("选择英雄查看推荐搭配");
      expect(detailPanel.text()).not.toContain("左侧");

      wrapper.unmount();
    } finally {
      Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
      window.matchMedia = originalMatchMedia;
    }
  });
});
