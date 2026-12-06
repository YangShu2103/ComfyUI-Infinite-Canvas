import { createApp } from "vue";
import "@vue-flow/core/dist/style.css";
import "@vue-flow/core/dist/theme-default.css";
import "./styles/base.css";
import App from "./App.vue";
import { useTheme } from "./composables/useTheme.js";
import { hydrateKeymap } from "./keymap.js";

// 挂载前先应用主题，避免刷新时闪一下默认暗色
useTheme();

createApp(App).mount("#app");

// 键位配置存在后端（canvas_settings.json），启动时对齐一次：
// 后端更新就用后端的，否则把本地这份推上去。拿不到后端就安静地用本地
hydrateKeymap();
