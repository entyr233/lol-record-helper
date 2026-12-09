import { mountLolTft } from "./mount";
import { installDevLoginMock } from "../dev/loginMock";
import DevDataBar from "./components/DevDataBar.vue";
import devDataBarCss from "./styles/devDataBar.css?inline";

installDevLoginMock();

const host = document.getElementById("lol-tft-dev-root");
const mounted = mountLolTft({
  host: host || undefined,
  shadow: true,
  devOverlay: import.meta.env.DEV ? DevDataBar : undefined,
  extraCss: import.meta.env.DEV ? devDataBarCss : undefined
});

// 方便在控制台调试
(window as unknown as { __LOL_TFT__?: unknown }).__LOL_TFT__ = mounted;
