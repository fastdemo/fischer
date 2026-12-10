const DEFAULTS = {
  extensionEnabled: true,
  analysisEnabled: true,
  depth: 15,
  autoplayEnabled: false,
  autoplayDelay: 1000,
  autoplayDelayMin: 500,
  autoplayDelayMax: 2000,
  autoplayVariationEnabled: true,
  autoplayTimeSensitive: false,
  autoplayThinking: false,
  humanizerEnabled: true,
  blunderRate: 5,
  openingVariety: true,
  antidetectEnabled: false,
  antidetectIntervalMin: 5,
  antidetectIntervalMax: 6,
  theme: "auto"
};

let currentTheme = "auto";

function resolvedTheme(theme) {
  if (theme === "light" || theme === "dark") return theme;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.dataset.theme = resolvedTheme(theme);
  document.querySelectorAll(".theme-seg").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.theme === theme);
  });
}

function eloFor(depth) {
  return Math.round(1320 + ((depth - 1) / 17) * (3190 - 1320));
}

const $ = (id) => document.getElementById(id);
const el = {};
let saveTimer = null;

function cache() {
  for (const id of [
    "enabled", "depth", "depth-value", "depth-hint",
    "autoplay", "autoplay-options", "delay-random", "delay-fixed",
    "delay-min", "delay-min-value", "delay-max", "delay-max-value",
    "delay-fixed-input", "delay-fixed-value", "variation", "time-sensitive", "thinking-time",
    "humanizer", "humanizer-options", "blunder-rate", "blunder-value", "opening-variety",
    "antidetect", "antidetect-options", "antidetect-min", "antidetect-max", "antidetect-value",
    "status-dot", "status-text", "version"
  ]) el[id] = $(id);
}

function render(settings) {
  el.enabled.checked = settings.extensionEnabled;
  document.body.classList.toggle("is-off", !settings.extensionEnabled);

  el.depth.value = settings.depth;
  el["depth-value"].textContent = "~" + eloFor(settings.depth);
  el["depth-hint"].textContent = `Depth ${settings.depth}`;

  el.autoplay.checked = settings.autoplayEnabled;
  el["autoplay-options"].hidden = !settings.autoplayEnabled;
  el["delay-min"].value = settings.autoplayDelayMin;
  el["delay-min-value"].textContent = settings.autoplayDelayMin + " ms";
  el["delay-max"].value = settings.autoplayDelayMax;
  el["delay-max-value"].textContent = settings.autoplayDelayMax + " ms";
  el["delay-fixed-input"].value = settings.autoplayDelay;
  el["delay-fixed-value"].textContent = settings.autoplayDelay + " ms";
  el.variation.checked = settings.autoplayVariationEnabled;
  el["time-sensitive"].checked = settings.autoplayTimeSensitive;
  el["thinking-time"].checked = settings.autoplayThinking;
  renderDelayMode(settings.autoplayVariationEnabled);

  el.humanizer.checked = settings.humanizerEnabled;
  el["humanizer-options"].hidden = !settings.humanizerEnabled;
  el["blunder-rate"].value = settings.blunderRate;
  el["blunder-value"].textContent = settings.blunderRate + "%";
  el["opening-variety"].checked = settings.openingVariety;

  applyTheme(settings.theme || "auto");

  el.antidetect.checked = settings.antidetectEnabled;
  el["antidetect-options"].hidden = !settings.antidetectEnabled;
  el["antidetect-min"].value = settings.antidetectIntervalMin;
  el["antidetect-max"].value = settings.antidetectIntervalMax;
  el["antidetect-value"].textContent = settings.antidetectIntervalMin + "–" + settings.antidetectIntervalMax;
}

function renderDelayMode(random) {
  el["delay-random"].hidden = !random;
  el["delay-fixed"].hidden = random;
}

function queueSave(patch) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.local.set(patch), 120);
}

async function load() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const settings = {};
  for (const key of Object.keys(DEFAULTS)) {
    settings[key] = stored[key] === undefined ? DEFAULTS[key] : stored[key];
  }
  render(settings);
}

function bind() {
  el.enabled.addEventListener("change", (event) => {
    document.body.classList.toggle("is-off", !event.target.checked);
    chrome.storage.local.set({ extensionEnabled: event.target.checked });
  });

  el.depth.addEventListener("input", (event) => {
    const depth = Number(event.target.value);
    el["depth-value"].textContent = "~" + eloFor(depth);
    el["depth-hint"].textContent = `Depth ${depth}`;
  });
  el.depth.addEventListener("change", (event) => {
    chrome.storage.local.set({ depth: Number(event.target.value) });
  });

  el.autoplay.addEventListener("change", (event) => {
    el["autoplay-options"].hidden = !event.target.checked;
    chrome.storage.local.set({ autoplayEnabled: event.target.checked });
  });

  el["delay-min"].addEventListener("input", (event) => {
    const value = Number(event.target.value);
    el["delay-min-value"].textContent = value + " ms";
    if (value >= Number(el["delay-max"].value)) {
      const next = Math.min(10000, value + 100);
      el["delay-max"].value = next;
      el["delay-max-value"].textContent = next + " ms";
    }
  });
  el["delay-min"].addEventListener("change", () => {
    queueSave({
      autoplayDelayMin: Number(el["delay-min"].value),
      autoplayDelayMax: Number(el["delay-max"].value)
    });
  });

  el["delay-max"].addEventListener("input", (event) => {
    const value = Number(event.target.value);
    el["delay-max-value"].textContent = value + " ms";
    if (value <= Number(el["delay-min"].value)) {
      const next = Math.max(100, value - 100);
      el["delay-min"].value = next;
      el["delay-min-value"].textContent = next + " ms";
    }
  });
  el["delay-max"].addEventListener("change", () => {
    queueSave({
      autoplayDelayMin: Number(el["delay-min"].value),
      autoplayDelayMax: Number(el["delay-max"].value)
    });
  });

  el["delay-fixed-input"].addEventListener("input", (event) => {
    el["delay-fixed-value"].textContent = Number(event.target.value) + " ms";
  });
  el["delay-fixed-input"].addEventListener("change", (event) => {
    chrome.storage.local.set({ autoplayDelay: Number(event.target.value) });
  });

  el["time-sensitive"].addEventListener("change", (event) => {
    chrome.storage.local.set({ autoplayTimeSensitive: event.target.checked });
  });

  el["thinking-time"].addEventListener("change", (event) => {
    chrome.storage.local.set({ autoplayThinking: event.target.checked });
  });

  el.variation.addEventListener("change", (event) => {
    renderDelayMode(event.target.checked);
    chrome.storage.local.set({ autoplayVariationEnabled: event.target.checked });
  });

  el.humanizer.addEventListener("change", (event) => {
    el["humanizer-options"].hidden = !event.target.checked;
    chrome.storage.local.set({ humanizerEnabled: event.target.checked });
  });

  el["blunder-rate"].addEventListener("input", (event) => {
    el["blunder-value"].textContent = event.target.value + "%";
  });
  el["blunder-rate"].addEventListener("change", (event) => {
    chrome.storage.local.set({ blunderRate: Number(event.target.value) });
  });

  el["opening-variety"].addEventListener("change", (event) => {
    chrome.storage.local.set({ openingVariety: event.target.checked });
  });

  document.querySelectorAll(".theme-seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyTheme(btn.dataset.theme);
      chrome.storage.local.set({ theme: btn.dataset.theme });
    });
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (currentTheme === "auto") applyTheme("auto");
  });

  el.antidetect.addEventListener("change", (event) => {
    el["antidetect-options"].hidden = !event.target.checked;
    chrome.storage.local.set({ antidetectEnabled: event.target.checked });
  });

  const adChanged = () => {
    const min = Number(el["antidetect-min"].value);
    let max = Number(el["antidetect-max"].value);
    if (max <= min) {
      max = Math.min(20, min + 1);
      el["antidetect-max"].value = max;
    }
    el["antidetect-value"].textContent = min + "–" + max;
    queueSave({ antidetectIntervalMin: min, antidetectIntervalMax: max });
  };
  el["antidetect-min"].addEventListener("input", adChanged);
  el["antidetect-max"].addEventListener("input", adChanged);
}

async function status() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
    if (res?.connected) {
      el["status-dot"].className = "dot live";
      el["status-text"].textContent = "Board detected · " + (res.platform === "lichess" ? "lichess" : "chess.com");
    } else {
      el["status-dot"].className = "dot";
      el["status-text"].textContent = "Open a game on chess.com or lichess";
    }
  } catch {
    el["status-dot"].className = "dot warn";
    el["status-text"].textContent = "Extension reloaded";
  }
}

function version() {
  try {
    el.version.textContent = "v" + chrome.runtime.getManifest().version;
  } catch {}
}

async function init() {
  cache();
  version();
  await load();
  bind();
  await status();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (Object.keys(changes).some((key) => key in DEFAULTS)) load();
  });
}

document.readyState === "loading"
  ? document.addEventListener("DOMContentLoaded", init)
  : init();
