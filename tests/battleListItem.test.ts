import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import BattleListItem from "../src/components/BattleListItem.vue";
import type { BattleSummary } from "../src/api/types";

function makeBattle(patch: Partial<BattleSummary> = {}): BattleSummary {
  return {
    game_id: "g1",
    game_start_time: "1700000000000",
    game_time_played: 1855,
    game_queue_id: 420,
    champion_id: 17,
    win: "Win",
    kills: 8,
    deaths: 2,
    assists: 10,
    ...patch
  };
}

describe("BattleListItem", () => {
  it("胜利对局显示胜利并带 win 类名", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle(), index: 0 } });
    expect(wrapper.text()).toContain("胜利");
    expect(wrapper.text()).toContain("单双排");
    expect(wrapper.classes()).toContain("win");
  });

  it("失败对局显示失败", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ win: "Fail" }), index: 1 } });
    expect(wrapper.text()).toContain("失败");
    expect(wrapper.classes()).toContain("lose");
    expect(wrapper.text()).toContain("#2");
  });

  it("重开对局优先显示重开", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ was_early_surrender: 1 }), index: 2 } });
    expect(wrapper.text()).toContain("重开");
    expect(wrapper.classes()).toContain("remake");
  });

  it("game_level 快照显示对局时段位", () => {
    const wrapper = mount(BattleListItem, {
      props: {
        battle: makeBattle({ game_level: JSON.stringify({ tier: "1", league_points: "43", rank: "1" }) }),
        index: 3
      }
    });
    expect(wrapper.text()).toContain("钻石Ⅱ");
    expect(wrapper.text()).not.toContain("未定级");
  });

  it("对局评价标签（battle_type 位掩码）", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ battle_type: 256 }), index: 4 } });
    expect(wrapper.text()).toContain("碾压局");
  });

  it("LeaverWin 按统一口径显示胜利并带 win 类名", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ win: "LeaverWin" }), index: 5 } });
    expect(wrapper.text()).toContain("胜利");
    expect(wrapper.classes()).toContain("win");
  });

  it("LeaverFail 按统一口径显示失败并带 lose 类名", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ win: "LeaverFail" }), index: 6 } });
    expect(wrapper.text()).toContain("失败");
    expect(wrapper.classes()).toContain("lose");
  });

  it("was_early_surrender=1 时即使 win=Win 也优先判为重开", () => {
    const wrapper = mount(BattleListItem, { props: { battle: makeBattle({ win: "Win", was_early_surrender: 1 }), index: 7 } });
    expect(wrapper.text()).toContain("重开");
    expect(wrapper.classes()).toContain("remake");
  });

  it("KDA 子文案显示实际 KDA 比值、零死亡 Perfect 与 0/0/0 兜底", () => {
    const normal = mount(BattleListItem, { props: { battle: makeBattle({ kills: 8, deaths: 2, assists: 10 }), index: 0 } });
    expect(normal.get(".battle-kda-sub").text()).toBe("9.00 KDA");
    normal.unmount();

    const fractional = mount(BattleListItem, { props: { battle: makeBattle({ kills: 5, deaths: 3, assists: 2 }), index: 1 } });
    expect(fractional.get(".battle-kda-sub").text()).toBe("2.33 KDA");
    fractional.unmount();

    const perfect = mount(BattleListItem, { props: { battle: makeBattle({ kills: 0, deaths: 0, assists: 4 }), index: 2 } });
    expect(perfect.get(".battle-kda-sub").text()).toBe("Perfect");
    perfect.unmount();

    const zero = mount(BattleListItem, { props: { battle: makeBattle({ kills: 0, deaths: 0, assists: 0 }), index: 3 } });
    expect(zero.get(".battle-kda-sub").text()).toBe("0.00 KDA");
    zero.unmount();
  });
});
