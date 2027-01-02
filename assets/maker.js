// Chart Maker（譜面ビューアの「譜面画像を作る」ページ）
//   譜面の録画（動画）から、譜面全体を1枚にした画像を作る。動画はこのブラウザの中だけで処理し、どこにも送信しない。
// ★ v118：再生位置バーのずれを小さくした
//   ・バーを、譜面メーカーの「今の位置」（1小節目の線が止まっている高さ）に合わせる（9-5b）。録画の音と絵のずれも測って直す（9-7b）
//   ・「バーのずれ」は「調整」を開かずに、譜面の画面で直せる
// ★ v117 作り直し（A案）：
//   ・画面を1つにして「動画」と「譜面」を切り替える。再生ボタン・再生の棒・〇倍は1本
//   ・動画の読み取りが途中で止まっても、止まった所から読み直す（最初の数秒しか作れないことがあった）
//   ・再生を軽くした（動画はそのまま表示し、譜面は見えている所だけを描く）
//   ・譜面画像に書き込める（ペン・文字）。保存する画像にも入る
//   並び：0 処理方式 ／ 1 画像の保存 ／ 2 黒背景 ／ 3 画面の部品・設定 ／ 4 ファイル ／ 5 画像の読み込み ／ 6 並べ方と描画 ／
//         7 動画の読み込み ／ 8 再生 ／ 9 動画から譜面を作る（本体） ／ 10 作成の操作 ／ 11 譜面の表示 ／ 12 書き込み ／ 13 保存 ／ 14 はじめ

// 明るい表示／暗い表示（譜面ビューアと同じ設定を使う）
(() => {
  const root = document.documentElement;
  try { const t = localStorage.getItem("cv-theme"); if (t === "light" || t === "dark") root.dataset.theme = t; } catch (e) {}
  const btn = document.getElementById("themeBtn");
  if (btn) btn.addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("cv-theme", root.dataset.theme); } catch (e) {}
  });
})();

// =========================================================
// 0. 処理方式（端末の速さに依存しない全フレーム解析）
//   旧方式は「シーク → 待機時間 → 切り出し」を繰り返していたため、端末が遅いと別のコマを切り出していた。
//   現在は MP4/MOV を WebCodecs で先頭から全フレーム順番にデコードし、各フレームの正確な時刻と
//   実際の移動量（画像照合）で合成するので、端末の速さは処理時間にしか影響しない。
// =========================================================
const WEBCODECS_AVAILABLE = typeof VideoDecoder !== "undefined" && typeof EncodedVideoChunk !== "undefined";

// =========================================================
// 1. 画像の保存
// =========================================================
function downloadBlob(blob, filename) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  // 大きなファイルは保存の開始に時間がかかるため、URLの破棄は十分に待ってから行う
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 30000);
}

function canvasToBlobSafe(canvas) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        try {
          const dataUrl = canvas.toDataURL("image/png");
          const binStr = atob(dataUrl.split(",")[1] || "");
          const u8 = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i);
          resolve(new Blob([u8], { type: "image/png" }));
        } catch (err2) {
          resolve(null);
        }
      }, "image/png");
    } catch (err) {
      resolve(null);
    }
  });
}

// ★ v60 追加: 作った画像（PNG）は 20MB 未満にする。大きい時は小さく描き直す
//   譜面画像の再生位置・列の情報は画素の下位ビットに埋め込んでいるので、JPEG・WebP にはせず PNG のまま縮小する。
//   縮小しても、埋め込む layout の s（倍率）で列の位置が分かる（サイト・Bot・このページで画像を開き直す時も同じ）
const MAX_CHART_PNG_BYTES = 20 * 1000 * 1000;
function nextShrinkScale(scale, bytes) {
  // PNG の大きさはおおよそ画素数に比例するので、9割に収まる倍率にする（1回で 0.95 倍以上は小さくする）
  return scale * Math.min(0.95, Math.sqrt((MAX_CHART_PNG_BYTES * 0.9) / Math.max(1, bytes)));
}
// draw(倍率の上限) で canvas に描いて、本当の倍率を返してもらう。20MB 以上なら、小さく描き直す
async function chartPngUnderLimit(canvas, draw) {
  let scale = draw(1);
  let blob = await canvasToBlobSafe(canvas);
  for (let tries = 0; blob && blob.size >= MAX_CHART_PNG_BYTES && tries < 8; tries++) {
    scale = draw(nextShrinkScale(scale, blob.size));
    blob = await canvasToBlobSafe(canvas);
  }
  return { blob, scale };
}

// =========================================================
// 2. 黒背景フィルター（動画全体から推定した静止背景との差で、動く譜面要素だけを残す）
//   旧方式は合成後の縦長画像に空間フィルターをかけていたため、毎フレーム同じ位置の背景が
//   縦に引き伸ばされて「ノコギリ状・縦筋状」の残りが出ていた。現在はフレームごとに静止背景を除いてから合成する。
// =========================================================
function getBlackFilterParams() {
  const thresh = 36;
  const gridBoost = 0.5;
  return {
    t0: Math.max(4, thresh * 0.3),   // 静止背景よりこれ以上明るい画素を譜面要素とみなす
    invTw: 1 / 10,                   // そこから10段階かけて滑らかに残す
    lineGain: 0.6 + 0.8 * gridBoost  // 0.5倍（初期値）で元の明るさのまま
  };
}

// 静止背景の中で「縦方向にずっと続く細い線」（レーンの縦線）だけを列ごとに取り出す
//   bg: 幅 bgW の静止背景（RGB）、x0〜x0+width の列を対象にする
function extractStaticVerticalLines(bg, bgW, x0, width, h, topSafeY, gain) {
  const lane = new Uint8Array(width * 3);
  const rows = [];
  for (let y = topSafeY; y < h - 2; y += 3) rows.push(y);
  if (rows.length < 8) return lane;
  const contrast = new Float32Array(rows.length);
  const chan = [new Uint8Array(rows.length), new Uint8Array(rows.length), new Uint8Array(rows.length)];
  const maxAt = (j) => {
    const r = bg[j], g = bg[j + 1], b = bg[j + 2];
    return r > g ? (r > b ? r : b) : (g > b ? g : b);
  };
  for (let lx = 0; lx < width; lx++) {
    const x = x0 + lx;
    if (x - 3 < 0 || x + 3 >= bgW) continue;
    for (let k = 0; k < rows.length; k++) {
      const j = (rows[k] * bgW + x) * 3;
      const m = maxAt(j);
      const ml = maxAt(j - 9);
      const mr = maxAt(j + 9);
      contrast[k] = m - (ml > mr ? ml : mr);
      chan[0][k] = bg[j];
      chan[1][k] = bg[j + 1];
      chan[2][k] = bg[j + 2];
    }
    // 高さの75%以上で両隣より明るい列だけをレーン線とみなす（イラストの縦の輪郭は除外される）
    const sorted = Array.from(contrast).sort((a, b) => a - b);
    if (sorted[Math.floor(sorted.length * 0.25)] < 6) continue;
    for (let c = 0; c < 3; c++) {
      const vals = Array.from(chan[c]).sort((a, b) => a - b);
      lane[lx * 3 + c] = Math.min(255, Math.round(vals[vals.length >> 1] * gain));
    }
  }
  return lane;
}

// 静止背景との差で動いている譜面要素だけを残す（1行分）。lane はレーン線（列ごとの色）
function maskRowAgainstBackground(src, srcOff, bg, bgOff, width, fp, lane, dst, dstOff) {
  const { t0, invTw, lineGain } = fp;
  for (let x = 0; x < width; x++) {
    const i = srcOff + x * 4;
    const j = bgOff + x * 3;
    const r = src[i], g = src[i + 1], b = src[i + 2];
    const dr = r - bg[j], dg = g - bg[j + 1], db = b - bg[j + 2];
    const dmax = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
    let a = (dmax - t0) * invTw;
    a = a < 0 ? 0 : (a > 1 ? 1 : a);
    let or = r * a, og = g * a, ob = b * a;
    if (lineGain !== 1 && a > 0) {
      const mx = or > og ? (or > ob ? or : ob) : (og > ob ? og : ob);
      const mn = or < og ? (or < ob ? or : ob) : (og < ob ? og : ob);
      if (mx - mn < 40) {
        or *= lineGain;
        og *= lineGain;
        ob *= lineGain;
      }
    }
    if (lane) {
      const l = x * 3;
      if (lane[l] > or) or = lane[l];
      if (lane[l + 1] > og) og = lane[l + 1];
      if (lane[l + 2] > ob) ob = lane[l + 2];
    }
    const o = dstOff + x * 4;
    dst[o] = or;
    dst[o + 1] = og;
    dst[o + 2] = ob;
    dst[o + 3] = 255;
  }
}

// =========================================================
// 3. 画面の部品と、今の状態・設定
// =========================================================
const byId = (id) => document.getElementById(id);
const mk = byId("mk");
const mkStage = byId("mkStage");
const video = byId("videoPreview");
const videoPane = byId("videoPane");
const videoBox = byId("videoBox");
const cropLeftGrip = byId("cropLeftGrip");
const cropRightGrip = byId("cropRightGrip");
const viewerViewport = byId("viewerViewport");
const chartCanvas = byId("chartCanvas");
const playheadBar = byId("playheadBar");
const playheadTimeBadge = byId("playheadTimeBadge");
const emptyPane = byId("emptyPane");
const emptyText = byId("emptyText");
const emptyBtn = byId("emptyBtn");
const EMPTY_TEXT_HTML = emptyText.innerHTML;

const tabVideo = byId("tabVideo");
const tabChart = byId("tabChart");
const filesInput = byId("filesInput");
const selectFilesBtn = byId("selectFilesBtn");
const filePick = byId("filePick");
const fileSelect = byId("fileSelect");
const fileChips = byId("fileChips");

const playPauseBtn = byId("playPauseBtn");
const seekBox = byId("seekBox");
const seekSlider = byId("seekSlider");
const seekFill = byId("seekFill");
const seekPart = byId("seekPart");
const seekKnob = byId("seekKnob");
const trimStartGrip = byId("trimStartGrip");
const trimEndGrip = byId("trimEndGrip");
const trimText = byId("trimText");
const timeNow = byId("timeNow");
const timeEnd = byId("timeEnd");
const playbackRateSelect = byId("playbackRateSelect");
const setStartBtn = byId("setStartBtn");
const setEndBtn = byId("setEndBtn");

const generateBtn = byId("generateBtn");
const batchGenerateBtn = byId("batchGenerateBtn");
const progressStopBtn = byId("progressStopBtn");
const progressText = byId("progressText");
const progressPercent = byId("progressPercent");
const progressBar = byId("progressBar");
const mkNote = byId("mkNote");
const mkNoteText = byId("mkNoteText");

const zoomInBtn = byId("zoomInBtn");
const zoomOutBtn = byId("zoomOutBtn");
const zoomLevelLabel = byId("zoomLevelLabel");
const fullscreenBtn = byId("fullscreenBtn");
const tuneSheet = byId("tuneSheet");
const savedSheet = byId("savedSheet");
const colHeightInput = byId("colHeightInput");
const colHeightRow = byId("colHeightRow");
const layoutBtns = Array.from(document.querySelectorAll("[data-layout]"));
const showPlayheadToggle = byId("showPlayheadToggle");
const followPlayheadToggle = byId("followPlayheadToggle");
const offsetDown = byId("offsetDown");
const offsetUp = byId("offsetUp");
const playheadOffsetText = byId("playheadOffsetText");
const resetOffsetBtn = byId("resetOffsetBtn");

const SETTINGS_FILE_NAME = "pjsekai_settings.json";
const LOCAL_STORAGE_SETTINGS_KEY = "PJSekaiChartMaker_Settings_AutoV16";
const SETTINGS_UI = 118;           // 設定を保存した版。117（画面の作り直し）より前の「バーを追いかける」と、118（バーが自動で合う）より前の「バーのずれ」は引き継がない
const CHART_IMAGE_SUFFIX = "_譜面";
const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const MIN_CROP_GAP = 8;            // 切り出す範囲の幅の下限（％）
const MIN_TRIM_SEC = 1;            // 作る時間の下限（秒）
const REDUCED_MOTION = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// 0:33.2 の形
function fmtTime(sec) {
  const tenths = Math.floor(Math.max(0, sec || 0) * 10 + 1e-6);
  const m = Math.floor(tenths / 600);
  const s = tenths - m * 600;
  return `${m}:${s < 100 ? "0" : ""}${(s / 10).toFixed(1)}`;
}

let isGenerating = false;
let activeGenerationJob = null;
let activeFolderName = "";
let activeVideoItem = null;
let shouldRestartFromBeginning = false;
let currentPlaybackRate = 1;
let savedTimestampsByFolder = {};
let layoutModeValue = "grid";
let playheadOffsetSec = 0;
const crop = { left: 18, right: 78.5 };          // 切り出す範囲（動画の幅に対する％）
const ui = { view: "video", write: false, full: false };

const activeSeekResolvers = new Set();
const folderGroups = new Map();                  // 組の名前 → { videos: [], images: [] }（同じ名前の動画と画像を1組にする）

// 組の名前（"親/子" の形もある）から、画像のファイル名を作る
function chartImageFileName(folderName) {
  const base = String(folderName || "").split("/").pop() || "Proseka_Chart";
  return `${base}${CHART_IMAGE_SUFFIX}.png`;
}

// フォルダに入っていない動画と静止画を同じ組にまとめる（「xxx_譜面.png」は「xxx.mp4」と同じ組）
function rootGroupNameForFile(fileName, isImage) {
  let base = String(fileName || "").replace(/\.[^.]+$/, "");
  if (isImage && base.endsWith(CHART_IMAGE_SUFFIX) && base.length > CHART_IMAGE_SUFFIX.length) {
    base = base.slice(0, -CHART_IMAGE_SUFFIX.length);
  }
  return base;
}

// ---- 出す物を状態に合わせる
function hasChart() {
  return Boolean(masterChartData.hasData && chartMeta.plan);
}
function syncUi() {
  const state = isGenerating ? "making" : folderGroups.size === 0 ? "empty" : hasChart() ? "made" : "before";
  mk.dataset.state = state;
  mk.dataset.view = ui.view;
  mk.classList.toggle("novideo", !activeVideoItem);
  mk.classList.toggle("write", ui.write);
  mk.classList.toggle("full", ui.full);

  const videoOn = ui.view === "video";
  tabVideo.setAttribute("aria-selected", String(videoOn));
  tabChart.setAttribute("aria-selected", String(!videoOn));
  tabVideo.tabIndex = videoOn ? 0 : -1;
  tabChart.tabIndex = videoOn ? -1 : 0;

  const showVideo = videoOn && Boolean(activeVideoItem) && state !== "making";
  const showChart = !videoOn && (state === "made" || state === "making");
  videoPane.hidden = !showVideo;
  viewerViewport.hidden = !showChart;
  emptyPane.hidden = showVideo || showChart;
  if (!emptyPane.hidden) {
    if (state === "empty") {
      emptyText.innerHTML = EMPTY_TEXT_HTML;
      emptyBtn.textContent = "ファイルを開く";
    } else if (videoOn) {
      emptyText.textContent = "この画像の動画は開いていません。動画も開くと、再生しながら見られます。";
      emptyBtn.textContent = "ファイルを開く";
    } else {
      emptyText.textContent = loadingImage ? "画像を読み込んでいます…" : "まだ譜面画像がありません";
      emptyBtn.textContent = "譜面画像を作成";
    }
  }
  emptyBtn.hidden = loadingImage && !videoOn && state !== "empty";

  const ready = Boolean(activeVideoItem && activeVideoItem.length > 0);
  generateBtn.disabled = isGenerating || !ready;
  generateBtn.textContent = state === "made" ? "譜面画像を作り直す" : "譜面画像を作成";
  emptyBtn.disabled = state !== "empty" && !videoOn && !ready;
  const waiting = getUnprocessedVideoEntries().length;
  batchGenerateBtn.hidden = waiting < 2;
  batchGenerateBtn.disabled = isGenerating;
  batchGenerateBtn.textContent = `未作成をまとめて作成（${waiting}本）`;
  for (const el of [tabVideo, tabChart, selectFilesBtn, fileSelect, ...fileChips.children]) el.disabled = isGenerating;
  layoutStage();
}

function setView(name) {
  if (ui.view !== name) {
    if (ui.write) endWriting();
    ui.view = name;
  }
  syncUi();
  if (name === "chart") {
    refreshPlayhead(true);
    requestTick();
  } else {
    updateTransport(true);
  }
}
tabVideo.addEventListener("click", () => setView("video"));
tabChart.addEventListener("click", () => setView("chart"));
for (const tab of [tabVideo, tabChart]) {
  tab.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const other = tab === tabVideo ? tabChart : tabVideo;
    if (other.disabled) return;
    e.preventDefault();
    other.click();
    other.focus();
  });
}

// ---- お知らせ（読み取れなかった時など）
let noteTimer = 0;
function showNote(text, kind = "") {
  clearTimeout(noteTimer);
  mkNoteText.textContent = text;
  mkNote.classList.toggle("info", kind === "info");
  mkNote.hidden = !text;
  if (text && kind === "info") noteTimer = setTimeout(() => showNote(""), 8000);
  layoutStage();
}
byId("mkNoteClose").addEventListener("click", () => showNote(""));

// ---- 設定（このブラウザに残す）
function collectCurrentSettings() {
  return {
    ui: SETTINGS_UI,
    cropLeft: crop.left,
    cropRight: crop.right,
    colHeight: currentColHeight(),
    layoutMode: layoutModeValue,
    showPlayhead: showPlayheadToggle.checked,
    followPlayhead: followPlayheadToggle.checked,
    playheadOffsetSec,
    playbackRate: currentPlaybackRate,
    savedTimestampsByFolder
  };
}

function applySettingsObject(s) {
  if (!s || typeof s !== "object") return;
  if (typeof s.cropLeft === "number" && typeof s.cropRight === "number" && !(s.cropLeft === 0 && s.cropRight === 100)
    && s.cropLeft >= 0 && s.cropRight <= 100 && s.cropRight - s.cropLeft >= 5) {
    crop.left = s.cropLeft;
    crop.right = s.cropRight;
  }
  if (typeof s.colHeight === "number" && s.colHeight >= 400) colHeightInput.value = clamp(Math.round(s.colHeight), 400, 16000);
  if (s.layoutMode === "grid" || s.layoutMode === "single") layoutModeValue = s.layoutMode;
  if (typeof s.showPlayhead === "boolean") showPlayheadToggle.checked = s.showPlayhead;
  if (s.ui >= 117 && typeof s.followPlayhead === "boolean") followPlayheadToggle.checked = s.followPlayhead;
  if (s.ui >= 118 && typeof s.playheadOffsetSec === "number" && isFinite(s.playheadOffsetSec)) playheadOffsetSec = clamp(s.playheadOffsetSec, -5, 5);
  if (typeof s.playbackRate === "number" && PLAYBACK_RATES.includes(s.playbackRate)) applyPlaybackRate(s.playbackRate, false);
  if (s.savedTimestampsByFolder && typeof s.savedTimestampsByFolder === "object") savedTimestampsByFolder = s.savedTimestampsByFolder;
  showCrop();
  showTuneValues();
}

// 動かすたびに大きな設定（時刻の情報つき）を書き込むと重くなるため、まとめて保存する
let saveSettingsTimer = null;
function scheduleSaveSettings() {
  clearTimeout(saveSettingsTimer);
  saveSettingsTimer = setTimeout(flushSettingsToLocalStorage, 300);
}
function flushSettingsToLocalStorage() {
  clearTimeout(saveSettingsTimer);
  saveSettingsTimer = null;
  const s = collectCurrentSettings();
  try {
    localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(s));
  } catch (e) {
    // 容量がいっぱいの時は、時刻の情報を除いて保存する（時刻の情報は画像の中にもある）
    try {
      localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(Object.assign({}, s, { savedTimestampsByFolder: {} })));
    } catch (e2) {}
  }
}

window.addEventListener("beforeunload", (e) => {
  if (saveSettingsTimer) flushSettingsToLocalStorage();
  // 保存していない書き込みがある時だけ、閉じる前に確かめる
  if (hasUnsavedInk()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// ---- 調整
function currentColHeight() {
  return clamp(parseInt(colHeightInput.value, 10) || 8000, 400, 16000);
}
function showTuneValues() {
  for (const b of layoutBtns) b.setAttribute("aria-pressed", String(b.dataset.layout === layoutModeValue));
  colHeightRow.classList.toggle("off", layoutModeValue === "single");
  showOffset();
}
function showOffset() {
  playheadOffsetText.textContent = `${playheadOffsetSec > 0 ? "+" : ""}${playheadOffsetSec.toFixed(2)}秒`;
  resetOffsetBtn.disabled = playheadOffsetSec === 0;
  mk.classList.toggle("nobar", !showPlayheadToggle.checked);
}
function changeLayout() {
  scheduleSaveSettings();
  showTuneValues();
  if (!isGenerating && masterChartData.hasData) rebuildLayoutFromMaster();
}
for (const b of layoutBtns) {
  b.addEventListener("click", () => {
    if (layoutModeValue === b.dataset.layout && !chartMeta.fromImage) return;
    layoutModeValue = b.dataset.layout;
    changeLayout();
  });
}
function setColHeight(v) {
  colHeightInput.value = clamp(Math.round(v), 400, 16000);
  changeLayout();
}
colHeightInput.addEventListener("change", () => setColHeight(currentColHeight()));
byId("colHeightDown").addEventListener("click", () => setColHeight(Math.ceil(currentColHeight() / 500) * 500 - 500));
byId("colHeightUp").addEventListener("click", () => setColHeight(Math.floor(currentColHeight() / 500) * 500 + 500));
showPlayheadToggle.addEventListener("change", () => {
  scheduleSaveSettings();
  showOffset();
  layoutStage();
  refreshPlayhead();
});
followPlayheadToggle.addEventListener("change", () => {
  scheduleSaveSettings();
  refreshPlayhead(followPlayheadToggle.checked);
});
// ---- バーのずれ ★ v118: 「調整」を開かずに、譜面の画面で直す。1回押すと 0.01秒、押し続けると続けて動く
//   押した時にバーが画面の外にあれば、見える所まで譜面を動かす
function setPlayheadOffset(v) {
  playheadOffsetSec = Math.round(clamp(v, -5, 5) * 100) / 100 || 0;
  showOffset();
  scheduleSaveSettings();
  refreshPlayhead(!playheadInView());
}
function makeOffsetButton(btn, dir) {
  let timer = 0, held = 0;
  const step = () => setPlayheadOffset(playheadOffsetSec + dir * (held > 24 ? 0.05 : 0.01));
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    stop();
    held = 0;
    try { btn.setPointerCapture(e.pointerId); } catch (err) {}
    const again = () => {
      held++;
      step();
      timer = setTimeout(again, 80);
    };
    timer = setTimeout(again, 420);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) btn.addEventListener(name, stop);
  // 軽く押した時と、キーボードで押した時（押し続けた後の click は、もう動かしてあるので数えない）
  btn.addEventListener("click", () => {
    stop();
    if (!held) step();
    held = 0;
  });
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
}
makeOffsetButton(offsetDown, -1);
makeOffsetButton(offsetUp, 1);
resetOffsetBtn.addEventListener("click", () => setPlayheadOffset(0));

// ---- 下から出る画面（調整・保存した後の案内）
function openSheet(sheet) {
  if (sheet.open) return;
  if (typeof sheet.showModal === "function") sheet.showModal();
  else sheet.setAttribute("open", "");
}
function closeSheet(sheet) {
  if (typeof sheet.close === "function") sheet.close();
  else sheet.removeAttribute("open");
}
for (const sheet of [tuneSheet, savedSheet]) {
  sheet.addEventListener("click", (e) => {
    // 外側（暗い所）か「閉じる」を押したら閉じる
    const r = sheet.getBoundingClientRect();
    const outside = e.target === sheet && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    if (outside || e.target.closest("[data-close]")) closeSheet(sheet);
  });
}
byId("tuneBtn").addEventListener("click", () => {
  showTuneValues();
  openSheet(tuneSheet);
});

// =========================================================
// 時刻→位置マップ（保存用の間引き・再生位置バー用の平滑化）
// =========================================================
// 誤差 tol(px) 以内で点数を減らす（録画の停止フレームによる段差は残る）
function simplifyTimeMap(map, tol = 2.0, maxPoints = 1500) {
  if (!map || map.length <= 2) return (map || []).map(p => ({ time: p.time, bottomY: p.bottomY }));
  let t = tol;
  for (let attempt = 0; attempt < 10; attempt++) {
    const keep = new Uint8Array(map.length);
    keep[0] = 1;
    keep[map.length - 1] = 1;
    const stack = [[0, map.length - 1]];
    while (stack.length > 0) {
      const [a, b] = stack.pop();
      if (b - a < 2) continue;
      const pa = map[a], pb = map[b];
      const dt = pb.time - pa.time;
      let maxErr = -1, idx = -1;
      for (let i = a + 1; i < b; i++) {
        const r = dt > 1e-9 ? (map[i].time - pa.time) / dt : 0;
        const e = Math.abs(map[i].bottomY - (pa.bottomY + r * (pb.bottomY - pa.bottomY)));
        if (e > maxErr) { maxErr = e; idx = i; }
      }
      if (maxErr > t) {
        keep[idx] = 1;
        stack.push([a, idx], [idx, b]);
      }
    }
    const out = [];
    for (let i = 0; i < map.length; i++) if (keep[i]) out.push({ time: map[i].time, bottomY: map[i].bottomY });
    if (out.length <= maxPoints) return out;
    t *= 1.8;
  }
  const step = Math.ceil(map.length / maxPoints);
  const out = [];
  for (let i = 0; i < map.length; i += step) out.push({ time: map[i].time, bottomY: map[i].bottomY });
  const last = map[map.length - 1];
  if (out[out.length - 1].time !== last.time) out.push({ time: last.time, bottomY: last.bottomY });
  return out;
}

function boxSmooth(src, r) {
  const n = src.length;
  const out = new Float64Array(n);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + src[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
    out[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1);
  }
  return out;
}

// ★ v118 追加: 流れている所だけをならす。流れ始める所・止まる所の角は残す
//   （全部をまとめてならすと、曲の頭でバーが 0.2秒ほど早く動き始め、初めのノーツに早く着いていた）
//   端の外側は、端を中心に点対称に折り返した物とみなす。まっすぐ流れている所は、端までまっすぐなまま残る
function smoothScroll(ys, r) {
  const n = ys.length;
  const steps = [];
  for (let i = 0; i + 1 < n; i++) if (ys[i + 1] > ys[i]) steps.push(ys[i + 1] - ys[i]);
  if (steps.length < 8) return ys;
  steps.sort((a, b) => a - b);
  const slow = steps[Math.floor(steps.length * 0.9)] * 0.08;
  const out = Float64Array.from(ys);
  const at = (x) => {
    const i = clamp(Math.floor(x), 0, n - 2), f = clamp(x - i, 0, 1);
    return ys[i] + (ys[i + 1] - ys[i]) * f;
  };
  // 本当の角の位置。流れ始めはコマとコマの間なので、流れている所の線をのばして、止まっている高さと交わる所を求める（dir：1 は始め、-1 は終わり）
  const corner = (p, dir, a, b) => {
    const q1 = p + dir * r, q2 = p + dir * r * 3;
    if (Math.min(q1, q2) < a || Math.max(q1, q2) > b) return p;
    const v = (ys[q2] - ys[q1]) / (q2 - q1);
    if (!(v > slow)) return p;
    const x = q1 - (ys[q1] - ys[p]) / v;
    return dir > 0 ? clamp(x, p, p + 3) : clamp(x, p - 3, p);
  };
  const smooth = (a, b) => {
    const len = b - a + 1;
    if (len < r * 6) return;
    const x0 = a > 0 ? corner(a, 1, a, b) : a, x1 = b < n - 1 ? corner(b, -1, a, b) : b;
    const pad = r * 2, ext = new Float64Array(len + pad * 2);
    for (let i = 0; i < ext.length; i++) {
      const x = a - pad + i;
      ext[i] = x < x0 ? 2 * ys[a] - at(2 * x0 - x) : x > x1 ? 2 * ys[b] - at(2 * x1 - x) : ys[x];
    }
    const res = boxSmooth(boxSmooth(ext, r), r);
    for (let i = 0; i < len; i++) out[a + i] = a + i < x0 ? ys[a] : a + i > x1 ? ys[b] : res[pad + i];
  };
  // 0.15秒より長く止まっている所で区切る（それより短い物は、録画のコマ落ちなので一緒にならす）
  const REST = 9;
  let start = -1, still = 0;
  for (let i = 0; i + 1 < n; i++) {
    if (ys[i + 1] - ys[i] > slow) {
      if (start < 0) start = i;
      still = 0;
    } else if (start >= 0 && ++still >= REST) {
      smooth(start, i + 1 - still);
      start = -1;
    }
  }
  if (start >= 0) smooth(start, n - 1 - still);
  return out;
}

// 再生位置バー用：1/60秒刻みに並べ直し、±0.1秒でならす
// （録画の停止フレームによる段差や、ゲーム側のフレームごとの揺らぎでバーがカクつかないようにする）
function buildDisplayTimeMap(map) {
  if (!map || map.length < 2) return null;
  const t0 = map[0].time;
  const t1 = map[map.length - 1].time;
  if (!(t1 > t0)) return null;
  const dt = 1 / 60;
  const n = Math.min(600000, Math.max(2, Math.ceil((t1 - t0) / dt) + 1));
  const ys = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i * dt;
    while (j < map.length - 2 && map[j + 1].time < t) j++;
    const a = map[j], b = map[j + 1];
    const span = b.time - a.time;
    const r = span > 1e-9 ? Math.max(0, Math.min(1, (t - a.time) / span)) : 1;
    ys[i] = a.bottomY + r * (b.bottomY - a.bottomY);
  }
  return { t0, dt, ys: smoothScroll(ys, 6) };
}

function displayMapY(dm, t) {
  const n = dm.ys.length;
  const f = (t - dm.t0) / dm.dt;
  if (!(f > 0)) return dm.ys[0];
  if (f >= n - 1) return dm.ys[n - 1];
  const i = Math.floor(f);
  return dm.ys[i] + (dm.ys[i + 1] - dm.ys[i]) * (f - i);
}

function displayMapTime(dm, Y) {
  const ys = dm.ys;
  const n = ys.length;
  if (Y <= ys[0]) return dm.t0;
  if (Y >= ys[n - 1]) return dm.t0 + (n - 1) * dm.dt;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ys[mid] < Y) lo = mid;
    else hi = mid;
  }
  const span = ys[hi] - ys[lo];
  const r = span > 1e-9 ? (Y - ys[lo]) / span : 0;
  return dm.t0 + (lo + r) * dm.dt;
}

// =========================================================
// 静止画へのタイムスタンプ埋め込み（ステガノグラフィ）＆ 抽出エンジン
//   画像の最下行から上へ、R/G の下位2ビットに書き込む（容量が足りなければ複数行を使う）
// =========================================================
const STEGO_MAGIC = "PJSK_TS1:";
const STEGO_MAX_ROWS = 32;

function stegoPixelIndex(k, W, rows) {
  // ストリームの k 番目の画素：最下行の左端から右へ、次は1つ上の行へ
  return (((rows - 1 - Math.floor(k / W)) * W) + (k % W)) * 4;
}

function embedTimestampsIntoCanvas(canvas, metaObj) {
  if (!canvas || canvas.width < 64 || canvas.height < 10) return false;
  try {
    // ★ v117: 画像から読んだ対応（もう点を減らしてある）は、そのまま入れる（保存し直すたびに少しずつずれないように）
    const map = metaObj.compactMap && metaObj.timeToYMap.length <= 1500 ? metaObj.timeToYMap : simplifyTimeMap(metaObj.timeToYMap || [], 2.0, 1500);
    const payload = JSON.stringify({
      v: 2,
      th: Math.round(metaObj.totalHeight || 0),
      bb: Math.round(metaObj.bottomBaseH || 0),
      tc: Math.round(metaObj.topCapH || 0),
      ts: Number((metaObj.tStart || 0).toFixed(3)),
      te: Number((metaObj.tEnd || 0).toFixed(3)),
      fh: Math.round(metaObj.frameH || 0),
      cy: Math.round(metaObj.captureY || 0),
      js: Math.round(metaObj.judgeShift || 0), // ★ v85: 切り出しラインから判定ラインまで（px）
      av: metaObj.soundLag === undefined ? undefined : Number(metaObj.soundLag.toFixed(4)), // ★ v118: 音に合わせてずらした秒数（m の時刻には、もう入っている。まだ合わせていなければ入れない）
      lay: metaObj.layout || undefined,
      m: map.map(p => [Number(p.time.toFixed(3)), Math.round(p.bottomY)])
    });
    const bytes = new TextEncoder().encode(STEGO_MAGIC + payload);
    const totalLen = bytes.length;
    const W = canvas.width;
    // 1バイトに2画素を使うので、必要な画素数は 16（長さ） + 2 × バイト数
    const rows = Math.ceil((16 + totalLen * 2) / W);
    if (rows > Math.min(STEGO_MAX_ROWS, Math.floor(canvas.height / 4))) return false;

    const ctx = canvas.getContext("2d");
    const y0 = canvas.height - rows;
    const img = ctx.getImageData(0, y0, W, rows);
    const data = img.data;
    for (let b = 0; b < 16; b++) {
      const i = stegoPixelIndex(b, W, rows);
      data[i] = (data[i] & 0xFC) | ((totalLen >>> (b * 2)) & 0x03);
      data[i + 3] = 255;
    }
    for (let i = 0; i < totalLen; i++) {
      const v = bytes[i];
      const i1 = stegoPixelIndex(16 + i * 2, W, rows);
      const i2 = stegoPixelIndex(17 + i * 2, W, rows);
      data[i1] = (data[i1] & 0xFC) | (v & 0x03);
      data[i1 + 1] = (data[i1 + 1] & 0xFC) | ((v >>> 2) & 0x03);
      data[i1 + 3] = 255;
      data[i2] = (data[i2] & 0xFC) | ((v >>> 4) & 0x03);
      data[i2 + 1] = (data[i2 + 1] & 0xFC) | ((v >>> 6) & 0x03);
      data[i2 + 3] = 255;
    }
    ctx.putImageData(img, 0, y0);
    return true;
  } catch (e) {
    return false;
  }
}

function extractTimestampsFromCanvas(ctx, width, height) {
  if (width < 64 || height < 10) return null;
  try {
    const lastRow = ctx.getImageData(0, height - 1, width, 1).data;
    let totalLen = 0;
    for (let b = 0; b < 16; b++) {
      totalLen = (totalLen | ((lastRow[b * 4] & 0x03) << (b * 2))) >>> 0;
    }
    if (totalLen <= STEGO_MAGIC.length) return null;
    const rows = Math.ceil((16 + totalLen * 2) / width);
    if (rows > Math.min(STEGO_MAX_ROWS, Math.floor(height / 4))) return null;
    const data = rows === 1 ? lastRow : ctx.getImageData(0, height - rows, width, rows).data;

    const bytes = new Uint8Array(totalLen);
    for (let i = 0; i < totalLen; i++) {
      const i1 = stegoPixelIndex(16 + i * 2, width, rows);
      const i2 = stegoPixelIndex(17 + i * 2, width, rows);
      bytes[i] = (data[i1] & 0x03) | ((data[i1 + 1] & 0x03) << 2) | ((data[i2] & 0x03) << 4) | ((data[i2 + 1] & 0x03) << 6);
    }

    const str = new TextDecoder().decode(bytes);
    if (!str.startsWith(STEGO_MAGIC)) return null;

    const parsed = JSON.parse(str.slice(STEGO_MAGIC.length));
    if (!parsed || !Array.isArray(parsed.m)) return null;

    return {
      version: parsed.v || 1,
      totalHeight: parsed.th,
      bottomBaseH: parsed.bb,
      topCapH: parsed.tc,
      tStart: parsed.ts,
      tEnd: parsed.te,
      frameH: parsed.fh || 0,
      captureY: parsed.cy || 0,
      judgeShift: parsed.js || 0, // ★ v85
      soundLag: typeof parsed.av === "number" ? parsed.av : undefined, // ★ v118
      layout: parsed.lay || null,
      compactMap: true,
      timeToYMap: parsed.m.map(pair => ({ time: pair[0], bottomY: pair[1] }))
    };
  } catch (e) {
    return null;
  }
}

function saveTimestampProfileForFolder(folderName, metaObj) {
  if (!folderName || !metaObj || !metaObj.timeToYMap || metaObj.timeToYMap.length < 2) return;
  const compact = simplifyTimeMap(metaObj.timeToYMap, 2.0, 1500).map(p => ({
    time: Number(p.time.toFixed(3)),
    bottomY: Math.round(p.bottomY)
  }));

  savedTimestampsByFolder[folderName] = {
    totalHeight: Math.round(metaObj.totalHeight || 0),
    bottomBaseH: Math.round(metaObj.bottomBaseH || 0),
    topCapH: Math.round(metaObj.topCapH || 0),
    tStart: Number((metaObj.tStart || 0).toFixed(3)),
    tEnd: Number((metaObj.tEnd || 0).toFixed(3)),
    frameH: Math.round(metaObj.frameH || 0),
    captureY: Math.round(metaObj.captureY || 0),
    judgeShift: Math.round(metaObj.judgeShift || 0), // ★ v85
    soundLag: metaObj.soundLag, // ★ v118
    layout: metaObj.layout || null,
    engine: 2,
    timeToYMap: compact
  };
  scheduleSaveSettings();
}

// =========================================================
// 4. ファイル（動画・作成済みの画像）を開く・切り替える
// =========================================================
// 前の版で登録したフォルダの記録は、もう使わないので消す
try { indexedDB.deleteDatabase("ProsekaChartMakerLocalDB"); } catch (e) {}

function pickFiles() {
  if (!isGenerating) filesInput.click();
}
selectFilesBtn.addEventListener("click", pickFiles);
emptyBtn.addEventListener("click", () => {
  if (mk.dataset.state !== "empty" && ui.view === "chart") generateChartImage();
  else pickFiles();
});
filesInput.addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length > 0) handleIncomingFiles(files);
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (!isGenerating) mkStage.classList.add("over");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) mkStage.classList.remove("over");
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  mkStage.classList.remove("over");
  if (isGenerating) return;
  const items = e.dataTransfer.items;
  if (items && items.length > 0 && items[0].webkitGetAsEntry) {
    // ドロップ情報はイベント中しか読めないため、先に全エントリを取り出してから中身を辿る
    const entries = [];
    for (let i = 0; i < items.length; i++) {
      const entry = items[i].webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    const collected = [];
    for (const entry of entries) await traverseFileTree(entry, "", collected);
    if (collected.length > 0) await handleIncomingFiles(collected);
  } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
    await handleIncomingFiles(Array.from(e.dataTransfer.files));
  }
});

async function traverseFileTree(item, path, collected) {
  if (item.isFile) {
    const file = await new Promise((res) => item.file(res, () => res(null)));
    if (!file) return;
    const isImg = /\.(png|jpe?g|webp|bmp)$/i.test(file.name);
    file._customFolder = path || rootGroupNameForFile(file.name, isImg);
    collected.push(file);
  } else if (item.isDirectory) {
    const dirReader = item.createReader();
    let entries = [];
    let batch;
    do {
      batch = await new Promise((res) => dirReader.readEntries(res, () => res([])));
      entries = entries.concat(batch);
    } while (batch.length > 0);
    const nextPath = path ? `${path}/${item.name}` : item.name;
    for (const entry of entries) {
      await traverseFileTree(entry, nextPath, collected);
    }
  }
}

async function handleIncomingFiles(files) {
  if (isGenerating) return;
  for (const f of files) {
    if (f.name.toLowerCase() !== SETTINGS_FILE_NAME) continue;
    try { applySettingsObject(JSON.parse(await f.text())); } catch (e) {}
  }

  let firstFolder = "";
  const addedFolders = new Set();
  for (const f of files) {
    const isVid = (f.type || "").startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name);
    const isImg = (f.type || "").startsWith("image/") || /\.(png|jpe?g|webp|bmp)$/i.test(f.name);
    if (!isVid && !isImg) continue;
    const folderName = f._customFolder || rootGroupNameForFile(f.name, isImg);
    if (!folderGroups.has(folderName)) folderGroups.set(folderName, { images: [], videos: [] });
    const group = folderGroups.get(folderName);
    const list = isVid ? group.videos : group.images;
    const entry = { name: f.name, file: f, folderName };
    const idx = list.findIndex((x) => x.name === f.name);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    if (!firstFolder) firstFolder = folderName;
    addedFolders.add(folderName);
  }
  if (!firstFolder) {
    if (files.some((f) => f.name.toLowerCase() !== SETTINGS_FILE_NAME)) showNote("動画か画像のファイルを選んでください。", "info");
    return;
  }

  for (const [, grp] of folderGroups) {
    grp.images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    grp.videos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  // 今追加したファイルの組を表示する（スマホで動画を1本ずつ選んだ時に、前の動画のまま作ってしまわないように）
  selectFolderSet(addedFolders.has(activeFolderName) ? activeFolderName : firstFolder);
}

function selectFolderSet(folderName) {
  const grp = folderGroups.get(folderName);
  if (isGenerating || !grp) return;
  if (ui.write) endWriting();
  activeFolderName = folderName;
  showNote("");
  renderFileList();
  if (grp.videos.length > 0) loadVideoItem(grp.videos[0]);
  else unloadVideo();
  // 静止画の無い組では、前の組の譜面を表示したままにしない（バーの位置が別の曲になってしまうため）
  clearViewerChart();
  ui.view = grp.images.length > 0 ? "chart" : "video";
  if (grp.images.length > 0) loadImageItemToViewer(grp.images[0]);
  syncUi();
}

function getUnprocessedVideoEntries() {
  const unprocessed = [];
  for (const [folderName, grp] of folderGroups) {
    if (grp.images.length > 0) continue;
    for (const v of grp.videos) unprocessed.push({ videoEntry: v, folderName });
  }
  return unprocessed;
}

// 開いたファイルの一覧（スマホは選ぶ欄、PC はボタン）
function fileLabel(folderName, grp) {
  const base = grp.videos.length === 1 ? grp.videos[0].name : grp.videos.length === 0 && grp.images.length === 1 ? grp.images[0].name : folderName;
  return grp.images.length === 0 && folderGroups.size > 1 ? `${base}（未作成）` : base;
}
function renderFileList() {
  fileSelect.textContent = "";
  fileChips.textContent = "";
  for (const [folderName, grp] of folderGroups) {
    const label = fileLabel(folderName, grp);
    const opt = document.createElement("option");
    opt.value = folderName;
    opt.textContent = label;
    fileSelect.appendChild(opt);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = label;
    chip.setAttribute("aria-pressed", String(folderName === activeFolderName));
    if (grp.images.length === 0) chip.classList.add("new");
    chip.addEventListener("click", () => {
      if (folderName !== activeFolderName) selectFolderSet(folderName);
    });
    fileChips.appendChild(chip);
    if (folderName === activeFolderName) requestAnimationFrame(() => {
      if (chip.isConnected && fileChips.scrollWidth > fileChips.clientWidth) fileChips.scrollLeft = chip.offsetLeft - fileChips.offsetLeft - 8;
    });
  }
  fileSelect.value = activeFolderName;
  filePick.hidden = folderGroups.size === 0;
  fileChips.hidden = folderGroups.size === 0;
}
fileSelect.addEventListener("change", () => selectFolderSet(fileSelect.value));

// =========================================================
// 5. 画像の読み込み（作成済みの画像を開く。列の位置は埋め込んだ情報から、無ければ絵から見つける）
// =========================================================
function detectColumnRectsFromCanvas(ctx, W, H) {
  const sampleYs = [
    Math.round(H * 0.20),
    Math.round(H * 0.35),
    Math.round(H * 0.50),
    Math.round(H * 0.65),
    Math.round(H * 0.80)
  ];

  const refPixel = ctx.getImageData(Math.min(2, W - 1), Math.round(H * 0.5), 1, 1).data;
  const refR = refPixel[0], refG = refPixel[1], refB = refPixel[2];

  function isGapBgColor(r, g, b) {
    const dRef = Math.abs(r - refR) + Math.abs(g - refG) + Math.abs(b - refB);
    const dDark = Math.abs(r - 5) + Math.abs(g - 7) + Math.abs(b - 11);
    const dNavy = Math.abs(r - 22) + Math.abs(g - 28) + Math.abs(b - 46);
    return dRef <= 18 || dDark <= 18 || dNavy <= 22;
  }

  const rowDatas = sampleYs.map(y => ctx.getImageData(0, y, W, 1).data);
  const isContentX = new Uint8Array(W);

  for (let x = 0; x < W; x++) {
    const idx = x * 4;
    let allGap = true;
    for (let s = 0; s < rowDatas.length; s++) {
      const rd = rowDatas[s];
      if (!isGapBgColor(rd[idx], rd[idx + 1], rd[idx + 2])) {
        allGap = false;
        break;
      }
    }
    if (!allGap) isContentX[x] = 1;
  }

  const rawSpans = [];
  let inSpan = false;
  let startX = 0;
  for (let x = 0; x < W; x++) {
    if (isContentX[x] && !inSpan) {
      inSpan = true;
      startX = x;
    } else if (!isContentX[x] && inSpan) {
      inSpan = false;
      rawSpans.push({ x1: startX, x2: x - 1 });
    }
  }
  if (inSpan) rawSpans.push({ x1: startX, x2: W - 1 });

  const mergedSpans = [];
  for (const sp of rawSpans) {
    if (mergedSpans.length === 0) {
      mergedSpans.push({ ...sp });
    } else {
      const prev = mergedSpans[mergedSpans.length - 1];
      const gapWidth = sp.x1 - prev.x2 - 1;
      if (gapWidth < 6) {
        prev.x2 = sp.x2;
      } else {
        mergedSpans.push({ ...sp });
      }
    }
  }

  const validSpans = mergedSpans.filter(sp => (sp.x2 - sp.x1 + 1) >= 60);

  if (validSpans.length >= 2) {
    const midX = Math.round((validSpans[0].x1 + validSpans[0].x2) * 0.5);
    const colLineData = ctx.getImageData(midX, 0, 1, H).data;

    let topY = 0;
    for (let y = 0; y < Math.min(80, Math.round(H * 0.15)); y++) {
      const idx = y * 4;
      if (!isGapBgColor(colLineData[idx], colLineData[idx + 1], colLineData[idx + 2])) {
        topY = y;
        break;
      }
    }

    let bottomY = H - 2;
    for (let y = H - 2; y >= H - Math.min(50, Math.round(H * 0.1)); y--) {
      const idx = y * 4;
      if (!isGapBgColor(colLineData[idx], colLineData[idx + 1], colLineData[idx + 2])) {
        bottomY = y;
        break;
      }
    }

    const colH = Math.max(100, bottomY - topY + 1);
    const rects = validSpans.map(sp => ({
      x: sp.x1,
      y: topY,
      w: sp.x2 - sp.x1 + 1,
      h: colH
    }));
    return { mode: "grid", rects };
  }

  if (validSpans.length === 1) {
    const sp = validSpans[0];
    return {
      mode: "single",
      rects: [{ x: sp.x1, y: 0, w: sp.x2 - sp.x1 + 1, h: H }]
    };
  }

  return {
    mode: "single",
    rects: [{ x: 0, y: 0, w: W, h: H }]
  };
}

// 新しい静止画は並べ方（列の位置・倍率）を埋め込んでいるので、枠線を誤検出せず正確な列位置を使う
function layoutRectsFromMeta(lay, W, H) {
  if (!lay || !lay.m) return null;
  if (lay.m === "single") return { mode: "single", rects: [{ x: 0, y: 0, w: W, h: H }] };
  const s = lay.s || 1;
  const g = lay.g || 0;
  const top = (lay.hh || 0) + g;
  const rects = [];
  for (let c = 0; c < (lay.n || 0); c++) {
    const x1 = Math.round((g + c * (lay.cw + g)) * s);
    const x2 = Math.round((g + c * (lay.cw + g) + lay.cw) * s);
    const y1 = Math.round(top * s);
    const y2 = Math.round((top + lay.ch) * s);
    if (x2 > W || y2 > H || x2 <= x1 || y2 <= y1) return null;
    rects.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
  }
  return rects.length > 0 ? { mode: "grid", rects } : null;
}

function loadImageAsDrawable(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image load failed")); };
    img.src = url;
  });
}

let imageLoadToken = 0;
let loadingImage = false;                        // 画像を読み込んでいる間（「まだ譜面画像がありません」を出さない）
// 作成済みの画像を開いて、譜面として表示する（埋め込んだ情報から、列の並べ方・時刻と位置の対応を戻す）
async function loadImageItemToViewer(imgItem) {
  const token = ++imageLoadToken;
  if (imgItem.masterData && imgItem.masterData.hasData) {
    replaceMasterChartData(imgItem.masterData);
    showChart(planFromSettings(imgItem.masterData), imgItem);
    return;
  }
  let drawable = null;
  loadingImage = true;
  syncUi();
  try {
    drawable = await decodeImageFile(imgItem.file);
  } catch (e) {
    if (token === imageLoadToken) {
      loadingImage = false;
      showNote(`画像を読み込めませんでした: ${imgItem.name}`);
      syncUi();
    }
    return;
  }
  if (token !== imageLoadToken) {
    if (drawable.close) drawable.close();
    return;
  }
  loadingImage = false;
  const work = document.createElement("canvas");
  try {
    work.width = drawable.width;
    work.height = drawable.height;
    const ctx = work.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(drawable, 0, 0);
    const plan = extractMasterFromExternalImage(drawable, ctx, imgItem.folderName);
    showChart(plan, imgItem);
    alignOpenedChart(imgItem);
  } catch (e) {
    showNote(`画像を読み込めませんでした: ${imgItem.name}`);
    syncUi();
  } finally {
    work.width = 0;
    work.height = 0;
    if (drawable.close) drawable.close();
  }
}

// 色変換をかけずに読み込む（埋め込んだ時刻の情報の下位ビットが崩れないように）
async function decodeImageFile(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    } catch (e) {}
  }
  return await loadImageAsDrawable(blob);
}

// ★ v118 追加: 前の版で作った画像には、今の位置の高さが入っていない。画像の一番下（録画の最初の画面がそのまま入っている所）から
//   1小節目の線を探す。見つからなければ、画面の形から決まる高さにする。返す物は、切り出しラインからの px（元の版と同じ数え方）
function findPlayShift(chunk, cropW, baseH, frameH, map) {
  const h = frameH > 0 ? frameH : Math.round(baseH / (1 - CAPTURE_LINE_RATIO));
  const capY = h - baseH, want = playLineRatio(0, 0) * h - capY;
  const rows = Math.round(h * 0.965) - capY;
  if (!chunk || baseH < 60 || baseH > MASTER_CHUNK_H || rows < 40) return 0;
  const W = 128, work = createWorkCanvas(W, rows);
  work.ctx.drawImage(chunk, 0, MASTER_CHUNK_H - baseH, cropW, rows, 0, 0, W, rows);
  const s = readChartHead(work.ctx.getImageData(0, 0, W, rows).data, W, rows, Math.max(3, Math.round(h * 0.0065)), h * 0.042);
  work.canvas.width = 0;
  if (s && !s.low) {
    const y = s.y + 0.5, gap = gridGap(s.lines);
    // 録画の初めに止まっていたか（流れている途中の画面なら、線は今の位置に無い）
    let k = 0;
    while (k < map.length - 1 && map[k + 1].time < map[0].time + 0.1) k++;
    const rest = map[Math.min(k + 1, map.length - 1)].bottomY - map[0].bottomY < h * 0.004;
    if (Math.abs(y - want) <= h * 0.015 || (rest && gap > 0 && rows - y > gap * 1.15 && y > h * 0.04 && y < h * 0.2)) return Math.round(y);
  }
  return Math.round(want);
}

// ★ v118 追加: 前の版の画像を動画と一緒に開いた時は、作った時と同じように、動画の音に合わせる（後ろで調べて、分かったらバーに使う）
async function alignOpenedChart(imgItem) {
  const mData = masterChartData, vid = activeVideoItem, token = imageLoadToken;
  if (!vid || mData.soundLag !== undefined || imgItem.soundTried || !(mData.timeToYMap.length >= 2) || !(mData.frameH > 0)) return;
  const gone = () => masterChartData !== mData || activeVideoItem !== vid || token !== imageLoadToken || isGenerating;
  try {
    if (!(await waitForVideoMetadata(video)) || !video.videoWidth || gone()) return;
    const sound = await measureSoundLag(mData, vid, video.videoWidth, video.videoHeight, gone);
    if (gone()) return;
    imgItem.soundTried = true;
    if (!sound.lag) return;
    shiftTimeMap(mData, sound.lag);
    const plan = chartMeta.plan;
    if (plan.meta) {
      plan.meta.timeToYMap = plan.meta.timeToYMap.map((p) => ({ time: p.time + sound.lag, bottomY: p.bottomY }));
      plan.meta.soundLag = sound.lag;
      plan.renewed = true;
    }
    setChartTimeMap(mData.timeToYMap);
    refreshPlayhead();
  } catch (e) {}
}

// 作成済みの画像 → マスター（縦に1本の譜面）と、画像の並べ方
function extractMasterFromExternalImage(img, ctx, labelName) {
  const W = img.width;
  const H = img.height;
  let tStart = 0;
  let tEnd = (activeVideoItem && activeVideoItem.length) || 120;

  const embeddedMeta = extractTimestampsFromCanvas(ctx, W, H);
  const detected = (embeddedMeta && layoutRectsFromMeta(embeddedMeta.layout, W, H)) || detectColumnRectsFromCanvas(ctx, W, H);
  const colRects = detected.rects;
  const mode = detected.mode;
  const numCols = colRects.length;
  const calcCropW = Math.round(colRects[0].w);
  const colMaxH = Math.round(colRects[0].h);
  const estColGap = numCols > 1 ? Math.max(0, colRects[1].x - (colRects[0].x + colRects[0].w)) : 0;

  // ★ v85: 列の上下を重ねた画像は、重ねた分だけ詰めて元の縦長の譜面に戻す（重ねていない古い画像は ov が無いので今まで通り）
  const layMeta = embeddedMeta && embeddedMeta.layout;
  const colOverlap = (mode === "grid" && layMeta && layMeta.m === "grid" && layMeta.ov > 0 && layMeta.ch > 0)
    ? Math.round(layMeta.ov * colMaxH / layMeta.ch) : 0;
  const colStep = colMaxH - colOverlap;
  const totalHeight = colMaxH + (numCols - 1) * colStep;

  const cropRatio = Math.max(0.2, (crop.right - crop.left) / 100);
  const estH = (calcCropW / cropRatio) * 0.68;
  let estBottomBaseH = Math.round(estH * 0.38);
  let estTopCapH = Math.round(estH * 0.55);
  let restoredTimeMap = [];
  let frameH = 0;
  let captureY = 0;
  let judgeShift = 0; // ★ v85
  let soundLag;       // ★ v118

  // マスター上の位置 → この画像上の位置の倍率。一覧画像は最後の列に空白があるため、
  // 全体の高さの比ではなく「1列の高さ」の比で求める（並べ方の情報が無い古い画像は従来どおり）
  const scaleFromLayout = (lay, fallbackTotal) => {
    if (lay && lay.m === "grid" && lay.ch > 0) return colMaxH / lay.ch;
    return fallbackTotal > 0 ? (totalHeight / fallbackTotal) : 1.0;
  };
  const restore = (src) => {
    const scaleY = scaleFromLayout(src.layout, src.totalHeight);
    estBottomBaseH = Math.round((src.bottomBaseH || estBottomBaseH) * scaleY);
    estTopCapH = Math.round((src.topCapH || estTopCapH) * scaleY);
    frameH = Math.round((src.frameH || 0) * scaleY);
    captureY = Math.round((src.captureY || 0) * scaleY);
    judgeShift = Math.round((src.judgeShift || 0) * scaleY);
    soundLag = src.soundLag;
    tStart = src.tStart ?? tStart;
    tEnd = src.tEnd ?? tEnd;
    restoredTimeMap = src.timeToYMap.map((pt) => ({ time: pt.time, bottomY: pt.bottomY * scaleY }));
  };
  if (embeddedMeta && embeddedMeta.timeToYMap && embeddedMeta.timeToYMap.length >= 2) restore(embeddedMeta);
  else if (savedTimestampsByFolder[labelName] && savedTimestampsByFolder[labelName].timeToYMap) restore(savedTimestampsByFolder[labelName]);

  const numChunks = Math.ceil(totalHeight / MASTER_CHUNK_H);
  const chunks = [];
  for (let k = 0; k < numChunks; k++) {
    const ch = document.createElement("canvas");
    ch.width = calcCropW;
    ch.height = MASTER_CHUNK_H;
    chunks.push(ch);
  }

  for (let c = 0; c < numCols; c++) {
    const rect = colRects[c];
    const sx = rect.x;
    const sy = rect.y;

    const colBottomStart = c * colStep; // ★ v85
    // ★ v86: 2列目からは、下の端の重ねた所（印を付けた所）は使わない（前の列の上の端から戻す）
    const skipBottom = c > 0 ? colOverlap : 0;
    const startChunk = Math.floor((colBottomStart + skipBottom) / MASTER_CHUNK_H);
    const endChunk = Math.floor((colBottomStart + colMaxH - 1) / MASTER_CHUNK_H);
    for (let k = startChunk; k <= endChunk; k++) {
      const chunkBottomStart = k * MASTER_CHUNK_H;
      const overlapBottom = Math.max(colBottomStart + skipBottom, chunkBottomStart);
      const overlapTop = Math.min(colBottomStart + colMaxH, chunkBottomStart + MASTER_CHUNK_H);
      const copyH = overlapTop - overlapBottom;
      if (copyH <= 0) continue;

      const srcY = sy + (colMaxH - (overlapBottom - colBottomStart) - copyH);
      const dstY = MASTER_CHUNK_H - (overlapBottom - chunkBottomStart) - copyH;
      chunks[k].getContext("2d").drawImage(img, sx, srcY, rect.w, copyH, 0, dstY, calcCropW, copyH);
    }
  }

  // ★ v118: 今の位置の高さが入っていない画像
  let renewed = false;
  if (restoredTimeMap.length >= 2 && !(judgeShift > 0)) {
    judgeShift = findPlayShift(chunks[0], calcCropW, estBottomBaseH, frameH, restoredTimeMap);
    if (embeddedMeta && judgeShift > 0) {
      embeddedMeta.judgeShift = Math.round(judgeShift / scaleFromLayout(embeddedMeta.layout, embeddedMeta.totalHeight));
      renewed = true;   // 保存し直した時に、画像にも入れる
    }
  }

  replaceMasterChartData({
    hasData: true,
    cropW: calcCropW,
    totalHeight,
    bottomBaseH: estBottomBaseH,
    topCapH: estTopCapH,
    chunks,
    tStart,
    tEnd,
    timeToYMap: restoredTimeMap,
    frameH,
    captureY,
    judgeShift,
    soundLag,
    compactMap: restoredTimeMap.length >= 2,
    // ★ v117: 縮小して保存した画像では、「1列の高さ」も同じ割合で縮めて並べる
    pxScale: layMeta && layMeta.m === "grid" && layMeta.ch > 0 ? colMaxH / layMeta.ch : 1
  });
  return {
    fromImage: true, mode, numCols, colMaxH, colStep, ov: colOverlap, gap: estColGap, W, H, rects: colRects,
    layoutMeta: layMeta || null, meta: embeddedMeta, renewed
  };
}

// =========================================================
// 6. マスター譜面データ・並べ方・描画
// =========================================================
// マスター譜面データ保持構造（下から上へ1本に繋がった譜面を、高さ2048pxごとのキャンバスに分けて持つ）
const MASTER_CHUNK_H = 2048;
const EMPTY_MASTER = { hasData: false, cropW: 0, totalHeight: 0, bottomBaseH: 0, topCapH: 0, chunks: [], tStart: 0, tEnd: 120, timeToYMap: [] };
let masterChartData = Object.assign({}, EMPTY_MASTER, { chunks: [] });

// 表示用に作った縮小の写しを手放す（必要になれば、また作られる）
function dropMips(mData) {
  for (const ch of mData.chunks) {
    for (const mip of ch._mips || []) if (mip) mip.width = mip.height = 0;
    ch._mips = null;
  }
}
function releaseMasterChunks(mData) {
  if (!mData || !mData.chunks) return;
  dropMips(mData);
  for (const ch of mData.chunks) {
    ch.width = 0;
    ch.height = 0;
  }
  mData.chunks = [];
  mData.hasData = false;
}

// ファイルから読み直せるならマスターを解放してメモリを空ける。作ったまま（ファイルになっていない）の結果は残す
function releaseMasterIfReloadable(mData) {
  if (!mData || !mData.hasData) return false;
  for (const [, grp] of folderGroups) {
    for (const img of grp.images) {
      if (img.masterData === mData && !img.file) {
        dropMips(mData); // 表示していない間は、縮小した写しだけ手放す
        return false;
      }
    }
  }
  for (const [, grp] of folderGroups) {
    for (const img of grp.images) {
      if (img.masterData === mData) img.masterData = null;
    }
  }
  releaseMasterChunks(mData);
  return true;
}

function replaceMasterChartData(newData) {
  const old = masterChartData;
  masterChartData = newData;
  if (old && old !== newData && old.hasData) releaseMasterIfReloadable(old);
}

// 表示中の譜面（並べ方 plan の座標はマスターの大きさのまま。左上が 0,0）
let chartMeta = { plan: null, totalHeight: 0, timeToYMap: [], displayMap: null };
let activeImageItem = null;

// 静止画の無い組を選んだ時などに、表示中の譜面と再生位置バーを片付ける
function clearViewerChart() {
  imageLoadToken++;
  loadingImage = false;
  replaceMasterChartData(Object.assign({}, EMPTY_MASTER, { chunks: [] }));
  chartMeta = { plan: null, totalHeight: 0, timeToYMap: [], displayMap: null };
  activeImageItem = null;
  playheadPos = null;
  refreshPlayhead();
  requestChartDraw();
}

// ★ v85 追加: 一覧の列の上下を少し重ねる（列の終わりで配置が途切れて次の列へ飛ぶと見づらいため）
//   列 c は下から c×step 〜 c×step＋colMaxH を写す（step = colMaxH − 重ねる高さ）。列 c の上の端は、列 c+1 の下の端にもう一度出る
const COL_OVERLAP_RATIO = 0.06;
const COL_GAP = 14;
function columnPlan(totalHeight, colMaxH, overlap = true) {
  const ov = overlap ? Math.round(colMaxH * COL_OVERLAP_RATIO) : 0;
  const step = colMaxH - ov;
  const numCols = Math.max(1, 1 + Math.ceil(Math.max(0, totalHeight - colMaxH) / step));
  return { ov, step, numCols };
}

// ★ v117: 並べ方だけを計算する（画面の表示と、保存する画像の両方で使う）
function planChartLayout(mData, mode, colMaxH) {
  const { cropW, totalHeight } = mData;
  if (mode === "single") {
    return {
      mode, numCols: 1, colMaxH: totalHeight, colStep: totalHeight, ov: 0, gap: 0, W: cropW, H: totalHeight,
      rects: [{ x: 0, y: 0, w: cropW, h: totalHeight }],
      layoutMeta: { m: "single", n: Math.max(1, Math.ceil(totalHeight / colMaxH)), ch: colMaxH, ov: 0, cw: cropW, g: COL_GAP, hh: 0, s: 1 }
    };
  }
  const p = columnPlan(totalHeight, colMaxH);
  const rects = [];
  for (let c = 0; c < p.numCols; c++) rects.push({ x: COL_GAP + c * (cropW + COL_GAP), y: COL_GAP, w: cropW, h: colMaxH });
  return {
    mode: "grid", numCols: p.numCols, colMaxH, colStep: p.step, ov: p.ov, gap: COL_GAP,
    W: p.numCols * cropW + (p.numCols + 1) * COL_GAP, H: colMaxH + COL_GAP * 2, rects,
    layoutMeta: { m: "grid", n: p.numCols, ch: colMaxH, ov: p.ov, cw: cropW, g: COL_GAP, hh: 0, s: 1 }
  };
}
function planFromSettings(mData) {
  return planChartLayout(mData, layoutModeValue, Math.max(400, Math.round(currentColHeight() * (mData.pxScale || 1))));
}

// masterChartData を plan の並べ方で表示する（keepView：見ている倍率を変えない）
function showChart(plan, imgItem, keepView = false) {
  const m = masterChartData;
  chartMeta = {
    plan,
    fromImage: Boolean(plan.fromImage),
    totalHeight: m.totalHeight,
    bottomBaseH: m.bottomBaseH || 0,
    topCapH: m.topCapH || 0,
    tStart: m.tStart,
    tEnd: m.tEnd,
    frameH: m.frameH || 0,
    captureY: m.captureY || 0,
    judgeShift: m.judgeShift || 0,
    timeToYMap: [],
    displayMap: null
  };
  setChartTimeMap(m.timeToYMap);
  activeImageItem = imgItem;
  if (!imgItem.ink) imgItem.ink = newInk();
  inkSel = -1;
  syncUi();
  if (!keepView) resetChartView();
  refreshPlayhead(true);
  requestChartDraw();
}

// 並べ方・1列の高さを変えた時：マスターから並べ直す（書き込みは譜面の位置で覚えているので、一緒に動く）
function rebuildLayoutFromMaster() {
  if (!masterChartData.hasData || !activeImageItem) return;
  const wasSingle = chartMeta.plan && chartMeta.plan.mode === "single";
  const plan = planFromSettings(masterChartData);
  showChart(plan, activeImageItem, wasSingle === (plan.mode === "single"));
}

function drawColumnFromMaster(targetCtx, mData, c, colMaxH, destX, destY, step = colMaxH) { // ★ v85: step（列の間隔）
  const { cropW, totalHeight, chunks } = mData;
  targetCtx.fillStyle = "#000000";
  targetCtx.fillRect(destX, destY, cropW, colMaxH);

  const colBottomStart = c * step;
  const colBottomEnd = Math.min(totalHeight, colBottomStart + colMaxH);
  if (colBottomEnd <= colBottomStart) return;

  const startChunk = Math.floor(colBottomStart / MASTER_CHUNK_H);
  const endChunk = Math.floor((colBottomEnd - 1) / MASTER_CHUNK_H);

  for (let k = startChunk; k <= endChunk; k++) {
    if (k < 0 || k >= chunks.length) continue;
    const chunkBottomStart = k * MASTER_CHUNK_H;
    const overlapBottom = Math.max(colBottomStart, chunkBottomStart);
    const overlapTop = Math.min(colBottomEnd, chunkBottomStart + MASTER_CHUNK_H);
    const copyH = overlapTop - overlapBottom;
    if (copyH <= 0) continue;

    const srcY = MASTER_CHUNK_H - (overlapBottom - chunkBottomStart) - copyH;
    const dstY = destY + (colMaxH - (overlapBottom - colBottomStart) - copyH);
    targetCtx.drawImage(chunks[k], 0, srcY, cropW, copyH, destX, dstY, cropW, copyH);
  }
}

// 一覧画像のキャンバスを確保して下地を塗る。iOS Safari などは上限を超えるサイズだと例外を出さずに真っ白のままになるため、
// 実際に塗れたことを確かめ、塗れなければ倍率を下げて取り直す
function allocateChartCanvas(canvas, rawW, rawH, fill, maxScale = 1) { // ★ v60: maxScale（20MB 未満にするための縮小）
  const MAX_DIM = 14000;
  const MAX_AREA = 60000000;
  let scale = Math.min(1, maxScale, MAX_DIM / Math.max(1, rawW), MAX_DIM / Math.max(1, rawH), Math.sqrt(MAX_AREA / Math.max(1, rawW * rawH)));
  for (let tries = 0; tries < 6; tries++) {
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (ctx.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data[3] === 255) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        return { ctx, scale };
      }
    }
    scale *= 0.7;
  }
  throw canvasMemoryError();
}

// マスターから、保存する画像（一覧か、1本の縦長）を描く。ink があれば書き込みも描く
function renderChartLayout(mData, targetCanvas, plan, maxScale = 1, ink = null) { // ★ v60: maxScale（20MB 未満にするための縮小）
  const { cropW, totalHeight } = mData;
  const { numCols, colMaxH, colStep, ov } = plan;
  const alloc = allocateChartCanvas(targetCanvas, plan.W, plan.H, plan.mode === "single" ? "#000000" : "#05070b", maxScale);
  const outCtx = alloc.ctx;
  outCtx.save();
  outCtx.scale(alloc.scale, alloc.scale);
  if (plan.mode === "single") {
    const piece = plan.layoutMeta.ch;
    for (let c = 0; c < plan.layoutMeta.n; c++) drawColumnFromMaster(outCtx, mData, c, piece, 0, totalHeight - (c + 1) * piece);
  } else {
    for (let c = 0; c < numCols; c++) {
      const { x, y } = plan.rects[c];
      drawColumnFromMaster(outCtx, mData, c, colMaxH, x, y, colStep);
      // 枠線は譜面の外側に描く（以前は譜面の端の1行を上書きしていた）
      outCtx.strokeStyle = "#2b3856";
      outCtx.lineWidth = 2;
      outCtx.strokeRect(x - 1, y - 1, cropW + 2, colMaxH + 2);
      // ★ v85: 重ねた所の印 ★ v86: 分かりやすくした
      //   ・列の左の隙間に、重ねた範囲の高さの青い帯（上の端＝次の列にも出る所／下の端＝前の列にも出た所）
      //   ・もう一度出ている方（列の下の端）は、うすい青を重ね、境目に点線を引く
      //     （開き直す時は、この部分は使わずに前の列の上の端から戻すので、印がマスターに残らない）
      if (ov > 0) {
        outCtx.fillStyle = "#6f9bff";
        const bar = (y0, hgt) => outCtx.fillRect(x - COL_GAP + 4, y0, COL_GAP - 8, hgt);
        if (c < numCols - 1) bar(y, ov);
        if (c > 0) {
          const oy = y + colMaxH - ov;
          bar(oy, ov);
          outCtx.fillStyle = "rgba(90, 140, 255, 0.14)";
          outCtx.fillRect(x, oy, cropW, ov);
          outCtx.save();
          outCtx.strokeStyle = "rgba(120, 165, 255, 0.95)";
          outCtx.lineWidth = Math.max(2, Math.round(colMaxH / 1500));
          outCtx.setLineDash([12, 8]);
          outCtx.beginPath();
          outCtx.moveTo(x, oy);
          outCtx.lineTo(x + cropW, oy);
          outCtx.stroke();
          outCtx.restore();
        }
      }
    }
  }
  if (ink && ink.items.length) paintInk(outCtx, ink.items, plan, cropW, 1, 0, 0);
  outCtx.restore();
  return { renderScale: alloc.scale, layoutMeta: Object.assign({}, plan.layoutMeta, { s: Number(alloc.scale.toFixed(6)) }) };
}

// =========================================================
// 7. 動画の読み込み・切り出す範囲・作る時間
// =========================================================
function getVideoObjectUrl(vidItem) {
  if (!vidItem || !vidItem.file) return "";
  // 同じ動画を何度選んでも URL を作り直さない（作るたびに解放されずに溜まっていたため）
  if (!vidItem.objectUrl) vidItem.objectUrl = URL.createObjectURL(vidItem.file);
  return vidItem.objectUrl;
}

function waitForVideoMetadata(vidElem, timeoutMs = 15000) {
  return new Promise((resolve) => {
    if (vidElem.readyState >= 1 && vidElem.videoWidth) {
      resolve(true);
      return;
    }
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      vidElem.removeEventListener("loadedmetadata", onOk);
      vidElem.removeEventListener("error", onErr);
      resolve(ok);
    };
    const onOk = () => finish(true);
    const onErr = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    vidElem.addEventListener("loadedmetadata", onOk);
    vidElem.addEventListener("error", onErr);
  });
}

// ★ v117 追加: 動画の長さ
//   ・長さの情報が無い動画（ブラウザで録画した webm など）は Infinity になるので、一度うしろの端へ移動して長さを確かめる
//   ・細かく区切って保存された動画（断片化 MP4）は、初めの区切りの長さ（2秒など）しか出ないブラウザがある。
//     そういう動画は、ファイルの中身から読んだ長さと比べて長い方を使う
const finiteLength = (v) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);
async function ensureFiniteDuration(vidElem, timeoutMs = 10000) {
  if (finiteLength(vidElem.duration)) return vidElem.duration;
  if (vidElem.duration !== Infinity) return 0;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      vidElem.removeEventListener("durationchange", check);
      vidElem.removeEventListener("seeked", check);
      resolve();
    };
    const check = () => { if (finiteLength(vidElem.duration)) finish(); };
    const timer = setTimeout(finish, timeoutMs);
    vidElem.addEventListener("durationchange", check);
    vidElem.addEventListener("seeked", check);
    try { vidElem.currentTime = 1e7; } catch (e) { finish(); }
  });
  await seekVideoElementTo(vidElem, 0);
  return finiteLength(vidElem.duration);
}
// ファイルの中身から読んだ映像の情報（MP4/MOV だけ。作る時にも使うので、表示中の動画の分は覚えておく）
function readVideoTrack(vidItem) {
  if (!vidItem || !vidItem.file) return Promise.resolve(null);
  if (!vidItem.trackPromise) vidItem.trackPromise = demuxMp4VideoTrack(vidItem.file).catch(() => null);
  return vidItem.trackPromise;
}
function forgetVideoTrack(vidItem) {
  if (vidItem) vidItem.trackPromise = null;
}

// 作る時間（秒）。端を動かしていなければ、長さが分かり直した時に合わせて直す
function setVideoLength(vidItem, length) {
  if (!(length > (vidItem.length || 0) + 0.02)) return;
  const old = vidItem.length || 0;
  vidItem.length = length;
  if (!vidItem.trim) vidItem.trim = { start: 0, end: length };
  else if (vidItem.trim.end >= old - 0.05) vidItem.trim.end = length;
  if (vidItem === activeVideoItem) showVideoLength();
}
function showVideoLength() {
  const length = (activeVideoItem && activeVideoItem.length) || 0;
  seekSlider.max = length.toFixed(2);
  if (chartMeta.plan && chartMeta.timeToYMap.length === 0 && length) chartMeta.tEnd = length;
  showTrim();
  updateTransport(true);
  syncUi();
}

function unloadVideo() {
  if (activeVideoItem) forgetVideoTrack(activeVideoItem);
  activeVideoItem = null;
  playbackClock.stop();
  video.onloadedmetadata = null;
  video.removeAttribute("src");
  video.load();
}

function loadVideoItem(vidItem) {
  if (isGenerating) return;
  if (activeVideoItem && activeVideoItem !== vidItem) forgetVideoTrack(activeVideoItem);
  activeVideoItem = vidItem;
  shouldRestartFromBeginning = false;
  playbackClock.stop();
  showVideoLength();

  video.onloadedmetadata = async () => {
    applyPlaybackRate(currentPlaybackRate, false);
    video.onloadedmetadata = null;
    if (!video.videoWidth) {
      showNote("この動画の映像を、このブラウザでは表示できません。別の形式で書き出した動画で試してください。");
      return;
    }
    layoutStage();
    const length = await ensureFiniteDuration(video);
    if (activeVideoItem !== vidItem) return;
    if (length) setVideoLength(vidItem, length);
    // iPhone では、一度動かさないと最初の画面が出ない
    if (video.paused && video.currentTime < 0.001) video.currentTime = 0.001;
    const track = await readVideoTrack(vidItem);
    if (activeVideoItem !== vidItem) return;
    if (track && (track.fragmented || !vidItem.length) && track.duration > (vidItem.length || 0) + 0.2) setVideoLength(vidItem, track.duration);
    if (!vidItem.length) showNote("動画の長さを読み取れませんでした。別の形式で書き出した動画で試してください。");
    updateTransport(true);
  };
  video.src = getVideoObjectUrl(vidItem);
  video.muted = false;
  video.volume = 1.0;
  video.load();
}
video.addEventListener("durationchange", () => {
  if (activeVideoItem && activeVideoItem.length && finiteLength(video.duration)) setVideoLength(activeVideoItem, video.duration);
});
video.addEventListener("error", () => {
  if (activeVideoItem && video.getAttribute("src") && !isGenerating) showNote("この動画を、このブラウザでは開けませんでした。別の形式（MP4 など）で書き出した動画で試してください。");
});

// ---- 切り出す範囲（動画の上の水色の枠。左右の端をつまんで動かす）
function showCrop() {
  videoBox.style.setProperty("--cl", `${crop.left}%`);
  videoBox.style.setProperty("--cr", `${crop.right}%`);
  for (const el of document.querySelectorAll("[data-crop]")) el.textContent = `${crop[el.dataset.crop].toFixed(1)}%`;
  cropLeftGrip.setAttribute("aria-valuenow", crop.left.toFixed(1));
  cropRightGrip.setAttribute("aria-valuenow", crop.right.toFixed(1));
  placeCropTip();
}
// 説明と％を出す所が無い時は出さない（PC は動画の左の暗い所、スマホは動画の上下）
let cropTipRoom = true;
function placeCropTip() {
  const pc = mkStage.offsetWidth > 700;
  const left = (mkStage.clientWidth - videoBox.offsetWidth) / 2 + (crop.left / 100) * videoBox.offsetWidth;
  videoPane.classList.toggle("tight", pc ? left < 160 : !cropTipRoom);
}
function moveCrop(side, pct) {
  const v = Math.round(pct * 10) / 10;
  if (side === "left") crop.left = clamp(v, 0, crop.right - MIN_CROP_GAP);
  else crop.right = clamp(v, crop.left + MIN_CROP_GAP, 100);
  showCrop();
  scheduleSaveSettings();
}

// つまみを動かす（指・マウス・ペン・矢印キー）。scale：1px あたりの値、step：矢印キー1回分
function makeGrip(el, { read, write, scale, step }) {
  let start = null;
  el.addEventListener("pointerdown", (e) => {
    if (isGenerating || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    el.focus({ preventScroll: true });
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    start = { id: e.pointerId, x: e.clientX, v: read() };
  });
  el.addEventListener("pointermove", (e) => {
    if (start && e.pointerId === start.id) write(start.v + (e.clientX - start.x) * scale());
  });
  const end = (e) => { if (start && e.pointerId === start.id) start = null; };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("keydown", (e) => {
    const dir = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : 0;
    if (!dir || isGenerating) return;
    e.preventDefault();
    write(read() + dir * step * (e.shiftKey ? 10 : 1));
  });
}
const pctPerPx = () => 100 / Math.max(1, videoBox.clientWidth);
makeGrip(cropLeftGrip, { read: () => crop.left, write: (v) => moveCrop("left", v), scale: pctPerPx, step: 0.1 });
makeGrip(cropRightGrip, { read: () => crop.right, write: (v) => moveCrop("right", v), scale: pctPerPx, step: 0.1 });

// ---- 作る時間（再生の棒の両端・ここから・ここまで）
function showTrim() {
  const item = activeVideoItem;
  const len = (item && item.length) || 0;
  const t = (item && item.trim) || { start: 0, end: len };
  const pct = (v) => (len > 0 ? clamp((v / len) * 100, 0, 100) : 0);
  const a = pct(t.start), b = len > 0 ? pct(t.end) : 100;
  trimStartGrip.style.left = `${a}%`;
  trimEndGrip.style.left = `${b}%`;
  seekPart.style.left = `${a}%`;
  seekPart.style.width = `${b - a}%`;
  trimText.textContent = `${fmtTime(t.start)} 〜 ${fmtTime(t.end)}`;
  for (const [el, v] of [[trimStartGrip, t.start], [trimEndGrip, t.end]]) {
    el.setAttribute("aria-valuemin", "0");
    el.setAttribute("aria-valuemax", len.toFixed(1));
    el.setAttribute("aria-valuenow", v.toFixed(1));
    el.setAttribute("aria-valuetext", fmtTime(v));
  }
}
function moveTrim(side, sec) {
  const item = activeVideoItem;
  if (!item || !item.trim || isGenerating) return;
  const gap = Math.min(MIN_TRIM_SEC, item.length / 2);
  const v = Math.round(sec * 100) / 100;
  if (side === "start") item.trim.start = clamp(v, 0, item.trim.end - gap);
  else item.trim.end = v >= item.length - 0.02 ? item.length : clamp(v, item.trim.start + gap, item.length);
  showTrim();
}
const secPerPx = () => ((activeVideoItem && activeVideoItem.length) || 0) / Math.max(1, seekBox.clientWidth);
makeGrip(trimStartGrip, { read: () => activeVideoItem.trim.start, write: (v) => moveTrim("start", v), scale: secPerPx, step: 0.1 });
makeGrip(trimEndGrip, { read: () => activeVideoItem.trim.end, write: (v) => moveTrim("end", v), scale: secPerPx, step: 0.1 });
setStartBtn.addEventListener("click", () => moveTrim("start", video.currentTime || 0));
setEndBtn.addEventListener("click", () => moveTrim("end", video.currentTime || 0));

// ---- 動画を画面いっぱいに（縦横の比はそのまま）
function layoutStage() {
  const W = mkStage.clientWidth, H = mkStage.clientHeight;
  if (!videoPane.hidden && video.videoWidth && W && H) {
    const pc = mkStage.offsetWidth > 700;
    const fit = (h) => Math.min(W / video.videoWidth, h / video.videoHeight);
    // スマホでは、上に説明・下に％を出す分をあける。そのために動画がかなり小さくなる時は、文を出さずに動画を大きくする
    const roomy = pc ? fit(H) : fit(H - 76);
    cropTipRoom = pc || roomy >= fit(H) * 0.8;
    const k = cropTipRoom ? roomy : fit(H);
    videoBox.style.width = `${Math.floor(video.videoWidth * k)}px`;
    videoBox.style.height = `${Math.floor(video.videoHeight * k)}px`;
    placeCropTip();
  }
  if (!viewerViewport.hidden) resizeChartCanvas();
}

// 画面上の動画を指定時刻へ動かす（生成後に先頭へ戻すときなど）
function seekVideoElementTo(vidElem, timeSec) {
  return new Promise((resolve) => {
    const maxSafeTime = vidElem.duration ? Math.max(0, vidElem.duration - 0.001) : timeSec;
    const target = Math.min(Math.max(0, timeSec), maxSafeTime);
    if (Math.abs(vidElem.currentTime - target) < 0.0005 && !vidElem.seeking) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      vidElem.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = setTimeout(finish, 3000);
    vidElem.addEventListener("seeked", finish);
    try {
      vidElem.currentTime = target;
    } catch (e) {
      finish();
    }
  });
}

// =========================================================
// 8. 再生（動画と譜面で共通の1本）と、再生位置バー
// =========================================================
function applyPlaybackRate(rateValue, save = true) {
  const rate = PLAYBACK_RATES.includes(parseFloat(rateValue)) ? parseFloat(rateValue) : 1;
  currentPlaybackRate = rate;
  if (playbackRateSelect.value !== String(rate)) playbackRateSelect.value = String(rate);
  if ("preservesPitch" in video) video.preservesPitch = true;
  else if ("webkitPreservesPitch" in video) video.webkitPreservesPitch = true;
  video.defaultPlaybackRate = rate;
  video.playbackRate = rate;
  if (save) scheduleSaveSettings();
}
playbackRateSelect.addEventListener("change", () => applyPlaybackRate(playbackRateSelect.value, true));

function setChartTimeMap(map) {
  chartMeta.timeToYMap = map || [];
  chartMeta.displayMap = buildDisplayTimeMap(chartMeta.timeToYMap);
  chartMeta.pxPerSec = estimateScrollPxPerSec(chartMeta.displayMap); // ★ v85
  chartMeta.speeds = localSpeeds(chartMeta.displayMap, chartMeta.pxPerSec); // ★ v118
}

// ★ v118 追加: その時の譜面の流れる速さ（px/秒）。「バーのずれ」の秒を px に直すのに使う
//   （前は曲全体で1つの速さを使っていたので、途中で速さの変わる曲では、直した秒数と違う分だけ動く所があった）
//   止まっている所は、次に流れる所の速さにする（曲の頭で止まっている間も、直した分だけ動いて見える）
function localSpeeds(dm, usual) {
  if (!dm || !(usual > 0)) return null;
  const n = dm.ys.length, w = 15;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n - 1, i + w);
    out[i] = b > a ? (dm.ys[b] - dm.ys[a]) / ((b - a) * dm.dt) : 0;
  }
  // 止まっている所と、流れ始め・止まり際の、実際より遅く出る所をうめる
  const fast = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const q = Math.min(n - 1, i + 1), p = q - 1;
    fast[i] = dm.ys[q] - dm.ys[p] > usual * dm.dt * 0.02 ? 1 : 0;
  }
  const solid = (i) => fast[Math.max(0, i - w)] && fast[i] && fast[Math.min(n - 1, i + w)];
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (!solid(i)) continue;
    // 前に流れていた所から、ここまでの間
    for (let q = last + 1; q < i; q++) out[q] = last >= 0 && fast[q] && q - last <= w ? out[last] : out[i];
    last = i;
  }
  if (last < 0) return null;
  for (let q = last + 1; q < n; q++) out[q] = out[last];
  return out;
}
function speedAt(t) {
  const dm = chartMeta.displayMap, sp = chartMeta.speeds;
  if (!dm || !sp) return chartMeta.pxPerSec || 0;
  return sp[clamp(Math.round((t - dm.t0) / dm.dt), 0, sp.length - 1)];
}

// ★ v85 追加: 譜面が流れている間の速さ（px/秒）。止まっている所は入れない
function estimateScrollPxPerSec(dm) {
  if (!dm || dm.ys.length < 3) return 0;
  const sl = [];
  for (let i = 0; i + 1 < dm.ys.length; i++) {
    const v = (dm.ys[i + 1] - dm.ys[i]) / dm.dt;
    if (v > 0) sl.push(v);
  }
  if (sl.length < 3) return 0;
  sl.sort((a, b) => a - b);
  const p90 = sl[Math.floor(sl.length * 0.9)];
  const moving = sl.filter(v => v >= p90 * 0.25);
  return moving.length ? moving[moving.length >> 1] : 0;
}

// ★ v85 追加: 再生位置バーの位置（マスター上・下から）。動画の時刻 t の「判定ライン」の所にする
//   以前は切り出しライン（画面の上から70%）の位置を指し、「バーのずれ」は秒で時刻をずらしていたため、
//   録画の最初の止まっている間（エディタの再生前）は、バーが判定ラインより上の位置で止まっていた。
//   今は判定ラインまでの距離（自動）と「バーのずれ」（秒 × 流れる速さ）を px で足すので、止まっている間も正しい所に出る
function playheadBottomYForTime(t) {
  const offsetSec = playheadOffsetSec;
  if (!(chartMeta.pxPerSec > 0)) return getNominalBottomYForTime(t + offsetSec) - (chartMeta.judgeShift || 0);
  return getNominalBottomYForTime(t) - (chartMeta.judgeShift || 0) + offsetSec * speedAt(t);
}
function timeForPlayheadBottomY(Y) {
  const offsetSec = playheadOffsetSec, aim = Y + (chartMeta.judgeShift || 0);
  if (!(chartMeta.pxPerSec > 0)) return getTimeForBottomY(aim) - offsetSec;
  let t = getTimeForBottomY(aim - offsetSec * chartMeta.pxPerSec);
  for (let i = 0; offsetSec && i < 4; i++) t = getTimeForBottomY(aim - offsetSec * speedAt(t)); // ★ v118
  return t;
}

function getNominalBottomYForTime(t) {
  if (chartMeta.displayMap) return displayMapY(chartMeta.displayMap, t);
  const { tStart, tEnd, totalHeight, bottomBaseH, topCapH } = chartMeta;
  const dur = Math.max(0.1, tEnd - tStart);
  const startY = bottomBaseH || 0;
  const endY = Math.max(startY + 100, totalHeight - (topCapH || 0));
  const ratio = Math.max(0, Math.min(1, (t - tStart) / dur));
  return startY + ratio * (endY - startY);
}

function getTimeForBottomY(targetBottomY) {
  if (chartMeta.displayMap) return displayMapTime(chartMeta.displayMap, targetBottomY);
  const { tStart, tEnd, totalHeight, bottomBaseH, topCapH } = chartMeta;
  const startY = bottomBaseH || 0;
  const endY = Math.max(startY + 100, totalHeight - (topCapH || 0));
  const ratio = Math.max(0, Math.min(1, (targetBottomY - startY) / Math.max(1, endY - startY)));
  return tStart + ratio * (tEnd - tStart);
}

// 再生時計：今鳴っている音の時刻（video.currentTime）に合わせて進む。currentTime は読むたびに数ms の揺らぎがあるので、
// 一定の速さで進む時計を少しずつ合わせ込んで使う（バーがカクつかない）
// ★ v118: 前は、動画のコマが画面に出る時刻に合わせていた。コマは音より 0.01〜0.02秒遅れて出るので、その分バーも遅れていた。
//   また、再生を押してから音が鳴り始めるまでの間（0.05〜0.1秒）に先へ進み、鳴り始めた時に戻っていた。今は鳴り始めるまで動かさない
const playbackClock = {
  running: false,
  synced: false,
  anchorMedia: 0,
  anchorPerf: 0,
  rate: 1,
  steady: 0,
  since: 0,
  seenMedia: 0,
  seenPerf: 0,
  shown: 0,
  reset(mediaTime, perfAt) {
    this.anchorMedia = mediaTime;
    this.anchorPerf = perfAt;
    this.rate = video.playbackRate || 1;
  },
  start() {
    this.running = true;
    this.synced = false;
    this.steady = 0;
    this.since = this.seenPerf = performance.now();
    this.seenMedia = video.currentTime || 0;
    this.shown = 0;
  },
  stop() {
    this.running = false;
  },
  predict(perfAt) {
    if (!this.running || !this.synced) {
      const now = video.currentTime || 0;
      return this.running && this.shown > now && this.shown - now < 0.1 ? this.shown : now;   // 少し先に出していた時は、戻さずに待つ
    }
    let t = this.anchorMedia + (perfAt - this.anchorPerf) * 0.001 * this.rate;
    if (video.duration && t > video.duration) t = video.duration;
    return t;
  },
  observe(mediaTime, perfAt) {
    if (!this.running || !(mediaTime >= 0)) return;
    if (!this.synced) {
      // 時刻がふつうの速さで進み始めたのを確かめてから、時計を動かす（それまでは currentTime をそのまま使う）
      const moved = mediaTime - this.seenMedia, passed = (perfAt - this.seenPerf) * 0.001 * (video.playbackRate || 1);
      if (passed < 0.004) return;
      this.steady = moved > passed * 0.6 && moved < passed * 1.6 ? this.steady + 1 : 0;
      this.seenMedia = mediaTime;
      this.seenPerf = perfAt;
      if (this.steady < 2 && !(perfAt - this.since > 500 && moved > 0)) return;
      this.synced = true;
      this.reset(mediaTime, perfAt);
      return;
    }
    const err = mediaTime - this.predict(perfAt);
    if (err < -0.012 * this.rate && perfAt - this.since < 1000) {
      // 進み始めた後で、また止まった（鳴り始めの待ち）：もう一度、進むのを待つ
      this.synced = false;
      this.steady = 0;
      this.seenMedia = mediaTime;
      this.seenPerf = perfAt;
    } else if (Math.abs(err) > 0.15 * Math.max(1, this.rate)) this.reset(mediaTime, perfAt);
    else this.anchorMedia += err * 0.06;
  }
};

// 再生時刻 t の時の、再生位置バーの場所（並べた譜面の上の座標）
let playheadPos = null;
function playheadAt(t) {
  const L = chartMeta.plan;
  if (!L || !(chartMeta.totalHeight > 0)) return null;
  const bottomY = clamp(playheadBottomYForTime(t), 0, chartMeta.totalHeight); // ★ v85
  if (L.mode === "single") {
    const r = L.rects[0];
    return { x: r.x, y: r.y + r.h * (1 - clamp(bottomY / Math.max(1, chartMeta.totalHeight), 0, 1)), w: r.w, col: 0 };
  }
  const col = clamp(Math.floor(bottomY / L.colStep), 0, L.numCols - 1);
  const r = L.rects[col] || L.rects[0];
  const rel = clamp(bottomY - col * L.colStep, 0, L.colMaxH);
  return { x: r.x, y: r.y + r.h * (1 - rel / Math.max(1, L.colMaxH)), w: r.w, col };
}

// 今の再生位置にバーを出す。jump：バーが見えるように譜面も動かす
function refreshPlayhead(jump = false) {
  if (viewerViewport.hidden || !hasChart()) {
    playheadBar.style.display = "none";
    return;
  }
  const t = playbackClock.predict(performance.now());
  playheadPos = activeVideoItem ? playheadAt(t) : null;
  badgeWall = 0;
  if (jump && playheadPos && !inkBusy()) followPlayhead(playheadPos, Infinity);
  placePlayheadBar(t);
}

// ★ v118: バーが、画面の見えている所にあるか
function playheadInView() {
  const p = playheadPos;
  if (!p) return true;
  const x = view.x + p.x * view.s, y = view.y + p.y * view.s;
  return y > 4 && y < view.h - 4 && x + p.w * view.s > 20 && x < view.w - 20;
}

let badgeWall = 0;
function placePlayheadBar(t) {
  const p = playheadPos;
  if (!p || !showPlayheadToggle.checked) {
    playheadBar.style.display = "none";
    return;
  }
  // 譜面は画面の点にそろえて描くので、バーも同じずれ方で置く
  const ox = Math.round(view.x * view.dpr) / view.dpr, oy = Math.round(view.y * view.dpr) / view.dpr;
  playheadBar.style.transform = `translate3d(${ox + p.x * view.s}px, ${oy + p.y * view.s}px, 0)`;
  const w = Math.max(1, Math.round(p.w * view.s));
  if (placePlayheadBar.w !== w) playheadBar.style.width = `${placePlayheadBar.w = w}px`;
  playheadBar.style.display = "block";
  // 時刻の文字は1秒に10回まで（毎コマ書き換えると、その分だけ重くなる）
  const now = performance.now();
  if (now - badgeWall >= 95) {
    badgeWall = now;
    const text = fmtTime(t);
    if (playheadTimeBadge.textContent !== text) playheadTimeBadge.textContent = text;
  }
}

// 再生の帯（時刻・棒）。再生中は1秒に10回まで
let transportWall = 0;
let seekingTo = null;        // 棒を動かしている間の位置
function updateTransport(force = false) {
  const now = performance.now();
  if (!force && now - transportWall < 95) return;
  transportWall = now;
  const len = (activeVideoItem && activeVideoItem.length) || 0;
  const t = clamp(seekingTo !== null ? seekingTo : video.currentTime || 0, 0, len || Infinity);
  const r = len > 0 ? t / len : 0;
  seekKnob.style.left = `${(r * 100).toFixed(3)}%`;
  seekFill.style.transform = `scaleX(${r.toFixed(5)})`;
  timeNow.textContent = fmtTime(t);
  timeEnd.textContent = fmtTime(len);
  if (document.activeElement !== seekSlider) seekSlider.value = t.toFixed(2);
  seekSlider.setAttribute("aria-valuetext", fmtTime(t));
}

// ---- 毎コマの処理（再生中と、譜面を描き直す時だけ動く）
let tickId = 0;
let lastTickTs = 0;
let lastMediaTime = 0;
let rafIntervalEstimate = 16.7;   // 画面が描き変わる間隔（120Hz の画面では 8.3）
let lastRafTs = 0;
let slowFrames = 0;
function requestTick() {
  if (!tickId) tickId = requestAnimationFrame(onTick);
}
function isPlaying() {
  return Boolean(activeVideoItem) && !video.paused && !video.ended && !isGenerating;
}
function onTick(ts) {
  tickId = 0;
  const playing = isPlaying();
  const beat = ts - lastRafTs;
  if (beat > 3 && beat < 40) rafIntervalEstimate = rafIntervalEstimate * 0.9 + beat * 0.1;
  lastRafTs = ts;
  const gap = lastTickTs ? ts - lastTickTs : 0;
  // 120Hz の画面でも、描くのは1秒に60回ほどにする
  if (playing && gap > 0 && gap < 11) {
    requestTick();
    return;
  }
  lastTickTs = playing ? ts : 0;

  if (playing) {
    playbackClock.observe(video.currentTime, performance.now());
    // この描画が画面に出るのは次の垂直同期なので、その時刻の再生位置を使う
    const t = playbackClock.predict(ts + rafIntervalEstimate);
    playbackClock.shown = t;
    updateTransport();
    if (ui.view === "video") {
      // 動画を見ている時は、作る時間の終わりで止める
      const end = activeVideoItem.trim ? activeVideoItem.trim.end : 0;
      if (end && end < activeVideoItem.length - 0.05 && lastMediaTime < end && video.currentTime >= end) video.pause();
      lastMediaTime = video.currentTime;
    } else if (hasChart()) {
      playheadPos = playheadAt(t);
      if (followPlayheadToggle.checked && playheadPos && !followHeld()) followPlayhead(playheadPos, gap || 16);
      placePlayheadBar(t);
      easeResolution(gap);
    }
  }
  if (view.dirty) drawChartCanvas();
  if (playing) requestTick();
}

// 譜面を追いかけて描くのが間に合わない端末では、描く細かさを少しずつ下げる（見た目はほとんど変わらない）
function easeResolution(gap) {
  if (gap > 27 && gap < 400) slowFrames++;
  else slowFrames = Math.max(0, slowFrames - 0.5);
  if (slowFrames > 40 && view.dprCap > 1) {
    slowFrames = 0;
    view.dprCap = Math.max(1, view.dprCap - 0.5);
    resizeChartCanvas();
  }
}

function showPlaying() {
  const on = isPlaying();
  playPauseBtn.classList.toggle("on", on);
  playPauseBtn.setAttribute("aria-label", on ? "停止" : "再生");
}
video.addEventListener("play", () => {
  if (isGenerating) return;
  applyPlaybackRate(currentPlaybackRate, false);
  lastMediaTime = video.currentTime;
  showPlaying();
  requestTick();
});
video.addEventListener("playing", () => {
  if (isGenerating) return;
  playbackClock.start();
  requestTick();
});
video.addEventListener("waiting", () => playbackClock.stop());
video.addEventListener("seeking", () => playbackClock.stop());
video.addEventListener("ratechange", () => {
  if (playbackClock.running) playbackClock.reset(playbackClock.predict(performance.now()), performance.now());
});
video.addEventListener("pause", () => {
  playbackClock.stop();
  showPlaying();
  if (isGenerating) return;
  updateTransport(true);
  refreshPlayhead();
});
video.addEventListener("ended", showPlaying);
video.addEventListener("seeked", () => {
  if (isGenerating) return;
  if (!video.paused) {
    playbackClock.start();
    requestTick();
    return;
  }
  if (seekingTo === null) updateTransport(true);
  refreshPlayhead(jumpOnSeek);
  jumpOnSeek = false;
});

// ---- 棒で移る（棒の上ならどこを押しても、そこへ移る）
let jumpOnSeek = false;
function seekTo(sec) {
  if (!activeVideoItem || !activeVideoItem.length || isGenerating) return;
  shouldRestartFromBeginning = false;
  jumpOnSeek = true;
  video.currentTime = clamp(sec, 0, Math.max(0, activeVideoItem.length - 0.001));
}
let seekPointer = null;
let seekWaiting = false;
function seekFromPointer(e) {
  const r = seekBox.getBoundingClientRect();
  seekingTo = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1) * ((activeVideoItem && activeVideoItem.length) || 0);
  updateTransport(true);
  // 指を動かすたびに移ると追いつかないので、前の移動が終わってから次へ移る
  if (!seekWaiting) runSeek();
}
function runSeek() {
  if (seekingTo === null) return;
  const target = seekingTo;
  seekWaiting = true;
  seekTo(target);
  const next = () => {
    video.removeEventListener("seeked", next);
    clearTimeout(timer);
    seekWaiting = false;
    if (seekingTo !== null && Math.abs(seekingTo - target) > 0.01) runSeek();
    else if (seekPointer === null) seekingTo = null;
  };
  const timer = setTimeout(next, 500);
  video.addEventListener("seeked", next);
}
seekBox.addEventListener("pointerdown", (e) => {
  if (!activeVideoItem || isGenerating || (e.pointerType === "mouse" && e.button !== 0)) return;
  e.preventDefault();
  try { seekBox.setPointerCapture(e.pointerId); } catch (err) {}
  seekPointer = e.pointerId;
  video.pause();
  seekFromPointer(e);
});
seekBox.addEventListener("pointermove", (e) => { if (e.pointerId === seekPointer) seekFromPointer(e); });
const endSeek = (e) => {
  if (e.pointerId !== seekPointer) return;
  seekPointer = null;
  if (!seekWaiting) seekingTo = null;
};
seekBox.addEventListener("pointerup", endSeek);
seekBox.addEventListener("pointercancel", endSeek);
// 矢印キー（キーボードで使う時）
seekSlider.addEventListener("input", () => {
  if (isGenerating) return;
  video.pause();
  seekTo(parseFloat(seekSlider.value) || 0);
});

function togglePlay() {
  if (!activeVideoItem || !activeVideoItem.length || isGenerating) return;
  video.muted = false;
  applyPlaybackRate(currentPlaybackRate, false);
  if (!video.paused) {
    video.pause();
    return;
  }
  const from = ui.view === "video" && activeVideoItem.trim ? activeVideoItem.trim.start : 0;
  if (shouldRestartFromBeginning || video.ended || video.currentTime >= (finiteLength(video.duration) || activeVideoItem.length) - 0.1) {
    video.currentTime = from;
    shouldRestartFromBeginning = false;
  }
  const p = video.play();
  if (p && typeof p.catch === "function") p.catch(() => showPlaying());
}
playPauseBtn.addEventListener("click", togglePlay);

// =========================================================
// 9. 動画から譜面を作る（全フレーム解析 ＋ 実移動量照合 ＋ 静止背景モデル除去 ＋ クロスフェード合成）
//   ・MP4/MOV は WebCodecs で全フレームを先頭から順番にデコードし、正確なフレーム時刻で処理する
//     （シーク待ちや待機時間に頼らないため、端末の速さで結果が変わらない）
//   ・それ以外の形式はシーク方式にフォールバックし、requestVideoFrameCallback で実フレーム時刻を取得する
//   ★ v117: 読み取りが途中で止まった時は、できた所までを残したまま、止まった所から読み直す（9-7）
//   ・各フレームの実際のスクロール量を前フレームとの画像照合で測る
//     （録画のカクつき・数フレームの停止・速度設定の誤差があっても継ぎ目がずれない）
//   ・動画全体から推定した静止背景（イラスト・固定UI）をフレーム単位で除去してから合成する
// =========================================================
const CAPTURE_LINE_RATIO = 0.70;   // 切り出し基準ライン（画面上端からの割合）
const TOP_SAFE_RATIO = 0.07;       // 最上部のUI表示（「16分音符」など）を避ける割合
const NO_SCROLL_MIN_SEC = 3;       // これより短い範囲では「譜面が動かなかった」判定をしない
const DECODER_STALL_MS = 10000;    // デコーダーがこの時間まったく反応しなければ止まったとみなす（★ v117: 続きから読み直せるので 15秒 → 10秒）
// iOS Safari はキャンバスの総メモリが端末メモリの1/4までに制限され、超えると例外も出さずに何も描かれなくなる
const IS_IOS_FAMILY = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MASTER_MEMORY_BUDGET = (IS_IOS_FAMILY ? 600 : 1400) * 1024 * 1024;

function canvasMemoryError() {
  const err = new Error("端末のメモリが足りず、画像を作れませんでした。他のタブやアプリを閉じてから、もう一度お試しください。");
  err.outOfMemory = true;
  return err;
}

function yieldToEventLoop() {
  if (window.scheduler && typeof window.scheduler.yield === "function") return window.scheduler.yield();
  // バックグラウンドタブでも間引かれない MessageChannel で制御を返す
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });
}

// gpu=true: 動画フレームの描画用（GPUで描いて必要な帯だけ読み出す方が、CPUキャンバスへ全面変換するより数倍速い）
function createWorkCanvas(w, h, gpu = false) {
  let canvas;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(w, h);
  } else {
    canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d", gpu ? { alpha: false } : { willReadFrequently: true });
  if (!ctx) throw canvasMemoryError();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function getDrawableSize(src) {
  if (typeof VideoFrame !== "undefined" && src instanceof VideoFrame) {
    return { w: src.displayWidth, h: src.displayHeight };
  }
  return { w: src.videoWidth || src.width || 0, h: src.videoHeight || src.height || 0 };
}

// フレームの切り抜き範囲を作業解像度で描画する（rowTop 行目がキャンバスの0行目になる）
function drawFrameRows(ctx, src, geo, rowTop) {
  const size = getDrawableSize(src);
  let rot = (geo.rotation && typeof VideoFrame !== "undefined" && src instanceof VideoFrame) ? geo.rotation : 0;
  // 90/270度の動画なのに最初から表示と同じ向きのフレームは、ブラウザ側で回転済みとみなす
  if (rot % 180 && size.w !== size.h && (size.w > size.h) === (geo.rawW > geo.rawH)) rot = 0;
  if (rot) {
    // デコーダの出力は保存時の向きのままなので、<video> の表示と同じ向きに回してから切り抜く
    const dispW = rot === 180 ? size.w : size.h;
    const dispH = rot === 180 ? size.h : size.w;
    const cs = geo.cropW / geo.srcCropW;
    ctx.save();
    ctx.setTransform((geo.rawW / dispW) * cs, 0, 0, geo.h / dispH, -geo.srcX1 * cs, -rowTop);
    if (rot === 90) ctx.transform(0, 1, -1, 0, size.h, 0);
    else if (rot === 180) ctx.transform(-1, 0, 0, -1, size.w, size.h);
    else ctx.transform(0, -1, 1, 0, 0, size.w);
    ctx.drawImage(src, 0, 0, size.w, size.h);
    ctx.restore();
    return;
  }
  const fx = size.w > 0 ? size.w / geo.rawW : 1;
  const fy = size.h > 0 ? size.h / geo.rawH : 1;
  ctx.drawImage(src, geo.srcX1 * fx, 0, geo.srcCropW * fx, geo.rawH * fy, 0, -rowTop, geo.cropW, geo.h);
}

function computeCaptureGeometry(rawW, rawH, leftPct, rightPct, workScale) {
  const srcX1 = Math.round(rawW * leftPct);
  const srcX2 = Math.round(rawW * rightPct);
  const srcCropW = Math.max(10, srcX2 - srcX1);
  const h = Math.max(160, Math.round(rawH * workScale));
  // 縦横同じ倍率で縮める（以前は縦横を別々に丸めていたため、小さい動画で縦横比がずれることがあった）
  const scale = h / rawH;
  const cropW = Math.max(60, Math.round(srcCropW * scale));
  return {
    rawW, rawH, srcX1, srcCropW, cropW, h,
    capY: Math.round(h * CAPTURE_LINE_RATIO),
    topSafeY: Math.round(h * TOP_SAFE_RATIO)
  };
}

let workMaxHeight = 0;             // 0 は元の動画のまま。メモリが足りない時だけ 1080 → 720 → 560 → 400 と下げる
function computeWorkScale(rawH) {
  return workMaxHeight > 0 && rawH > workMaxHeight ? workMaxHeight / rawH : 1.0;
}

// ---------------------------------------------------------
// 9-1. MP4/MOV コンテナ解析（外部ライブラリ不要・通常MP4と断片化MP4に対応）
// ---------------------------------------------------------
function mp4U32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
function mp4U16(b, o) { return (b[o] << 8) | b[o + 1]; }
function mp4U64(b, o) { return mp4U32(b, o) * 4294967296 + mp4U32(b, o + 4); }
function mp4Type(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }

function mp4ParseBoxes(b, start, end) {
  const out = [];
  let off = start;
  while (off + 8 <= end) {
    let size = mp4U32(b, off);
    const type = mp4Type(b, off + 4);
    let hdr = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      size = mp4U64(b, off + 8);
      hdr = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < hdr || off + size > end) break;
    out.push({ type, start: off, data: off + hdr, end: off + size });
    off += size;
  }
  return out;
}
function mp4Find(boxes, type) { return boxes.find(x => x.type === type) || null; }
function mp4Kids(b, box, skip = 0) { return mp4ParseBoxes(b, box.data + skip, box.end); }

async function mp4ReadRange(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

async function mp4ScanTopLevel(blob) {
  const tops = [];
  const size = blob.size;
  let off = 0;
  while (off + 8 <= size && tops.length < 500000) {
    const hd = await mp4ReadRange(blob, off, Math.min(size, off + 16));
    let bsize = mp4U32(hd, 0);
    const type = mp4Type(hd, 4);
    let hdr = 8;
    if (bsize === 1) {
      bsize = mp4U64(hd, 8);
      hdr = 16;
    } else if (bsize === 0) {
      bsize = size - off;
    }
    if (bsize < hdr || !/^[\x20-\x7e]{4}$/.test(type)) break;
    tops.push({ type, start: off, data: off + hdr, end: Math.min(size, off + bsize) });
    off += bsize;
  }
  return tops;
}

function mp4CodecString(entryType, cfgType, c) {
  const hex2 = (n) => n.toString(16).padStart(2, "0");
  if (cfgType === "avcC" && c.length >= 4) {
    return `${entryType}.${hex2(c[1])}${hex2(c[2])}${hex2(c[3])}`;
  }
  if (cfgType === "hvcC" && c.length >= 13) {
    const profileSpace = c[1] >> 6;
    const tier = (c[1] >> 5) & 1;
    const profileIdc = c[1] & 0x1f;
    let compat = mp4U32(c, 2);
    let rev = 0;
    for (let i = 0; i < 32; i++) {
      rev = (rev << 1) | (compat & 1);
      compat >>>= 1;
    }
    const cons = [];
    for (let i = 6; i < 12; i++) cons.push(c[i]);
    while (cons.length && cons[cons.length - 1] === 0) cons.pop();
    let s = `${entryType}.${["", "A", "B", "C"][profileSpace]}${profileIdc}.${(rev >>> 0).toString(16)}.${tier ? "H" : "L"}${c[12]}`;
    for (const x of cons) s += "." + x.toString(16);
    return s;
  }
  if (cfgType === "av1C" && c.length >= 4) {
    const profile = c[1] >> 5;
    const level = c[1] & 0x1f;
    const tier = c[2] >> 7;
    const highBit = (c[2] >> 6) & 1;
    const twelve = (c[2] >> 5) & 1;
    const depth = (profile === 2 && highBit) ? (twelve ? 12 : 10) : (highBit ? 10 : 8);
    return `av01.${profile}.${String(level).padStart(2, "0")}${tier ? "H" : "M"}.${String(depth).padStart(2, "0")}`;
  }
  if (cfgType === "vpcC" && c.length >= 7) {
    return `vp09.${String(c[4]).padStart(2, "0")}.${String(c[5]).padStart(2, "0")}.${String(c[6] >> 4).padStart(2, "0")}`;
  }
  return null;
}

// トラックの表示行列（tkhd の matrix）から、表示するときに時計回りに何度回すかを返す
// （0/90/180/270。鏡像など、ここで扱えない変換は null）
// 端末の画面録画では、縦向きのまま保存して「横向きに回して表示する」指定だけが付いていることがある
function mp4TrackRotation(b, tkhd) {
  const m = tkhd.data + (b[tkhd.data] === 1 ? 52 : 40);
  if (m + 36 > tkhd.end) return 0;
  const fixed = (o) => (mp4U32(b, m + o) | 0) / 65536;
  const m00 = fixed(0), m01 = fixed(4), m10 = fixed(12), m11 = fixed(16);
  const eps = 1e-3;
  if (Math.abs(m01) < eps && Math.abs(m10) < eps) {
    if (m00 >= 0 && m11 >= 0) return 0;
    if (m00 < 0 && m11 < 0) return 180;
    return null;
  }
  if (Math.abs(m00) < eps && Math.abs(m11) < eps) {
    if (m01 > 0 && m10 < 0) return 90;
    if (m01 < 0 && m10 > 0) return 270;
  }
  return null;
}

// 1つのトラックの、サンプルの場所と時刻の表（普通の MP4/MOV）
function mp4SampleTable(moov, sb) {
  const samples = [];
  const stsz = mp4Find(sb, "stsz");
  const stco = mp4Find(sb, "stco") || mp4Find(sb, "co64");
  const stsc = mp4Find(sb, "stsc");
  const stts = mp4Find(sb, "stts");
  if (stsz && stco && stsc && stts && mp4U32(moov, stsz.data + 8) > 0) {
    const fixedSize = mp4U32(moov, stsz.data + 4);
    const count = mp4U32(moov, stsz.data + 8);
    const isCo64 = stco.type === "co64";
    const nChunks = mp4U32(moov, stco.data + 4);
    const chunkOffsets = new Array(nChunks);
    for (let i = 0; i < nChunks; i++) {
      chunkOffsets[i] = isCo64 ? mp4U64(moov, stco.data + 8 + i * 8) : mp4U32(moov, stco.data + 8 + i * 4);
    }
    const nStsc = mp4U32(moov, stsc.data + 4);
    const stss = mp4Find(sb, "stss");
    let keySet = null;
    if (stss) {
      keySet = new Set();
      const n = mp4U32(moov, stss.data + 4);
      for (let i = 0; i < n; i++) keySet.add(mp4U32(moov, stss.data + 8 + i * 4) - 1);
    }
    let s = 0;
    for (let e = 0; e < nStsc && s < count; e++) {
      const p = stsc.data + 8 + e * 12;
      const firstChunk = mp4U32(moov, p) - 1;
      const perChunk = mp4U32(moov, p + 4);
      const lastChunk = (e + 1 < nStsc) ? mp4U32(moov, stsc.data + 8 + (e + 1) * 12) - 1 : nChunks;
      for (let ch = firstChunk; ch < lastChunk && s < count; ch++) {
        let off = chunkOffsets[ch];
        for (let k = 0; k < perChunk && s < count; k++) {
          const size = fixedSize || mp4U32(moov, stsz.data + 12 + s * 4);
          samples.push({ offset: off, size, dts: 0, cts: 0, dur: 0, key: keySet ? keySet.has(s) : true });
          off += size;
          s++;
        }
      }
    }
    const nStts = mp4U32(moov, stts.data + 4);
    let dts = 0;
    let idx = 0;
    for (let i = 0; i < nStts; i++) {
      const cnt = mp4U32(moov, stts.data + 8 + i * 8);
      const delta = mp4U32(moov, stts.data + 12 + i * 8);
      for (let k = 0; k < cnt && idx < samples.length; k++) {
        samples[idx].dts = dts;
        samples[idx].dur = delta;
        dts += delta;
        idx++;
      }
    }
    for (const sm of samples) sm.cts = sm.dts;
    const ctts = mp4Find(sb, "ctts");
    if (ctts) {
      const ver = moov[ctts.data];
      const n = mp4U32(moov, ctts.data + 4);
      let i2 = 0;
      for (let i = 0; i < n; i++) {
        const cnt = mp4U32(moov, ctts.data + 8 + i * 8);
        let off = mp4U32(moov, ctts.data + 12 + i * 8);
        if (ver === 1) off |= 0;
        for (let k = 0; k < cnt && i2 < samples.length; k++) {
          samples[i2].cts = samples[i2].dts + off;
          i2++;
        }
      }
    }
  }
  return samples;
}
// 断片化MP4（moof）の分を samples に足す。断片化されていれば true
async function mp4AddFragments(blob, tops, moov, mBoxes, trackId, samples) {
  const moofs = tops.filter(t => t.type === "moof");
  if (moofs.length > 0) {
    let trexDur = 0, trexSize = 0, trexFlags = 0;
    const mvex = mp4Find(mBoxes, "mvex");
    if (mvex) {
      for (const tr of mp4Kids(moov, mvex).filter(x => x.type === "trex")) {
        if (mp4U32(moov, tr.data + 4) === trackId) {
          trexDur = mp4U32(moov, tr.data + 12);
          trexSize = mp4U32(moov, tr.data + 16);
          trexFlags = mp4U32(moov, tr.data + 20);
        }
      }
    }
    let nextDts = samples.length ? samples[samples.length - 1].dts + samples[samples.length - 1].dur : 0;
    for (const mf of moofs) {
      const mb = await mp4ReadRange(blob, mf.start, mf.end);
      for (const traf of mp4ParseBoxes(mb, mf.data - mf.start, mb.length).filter(x => x.type === "traf")) {
        const tk = mp4Kids(mb, traf);
        const tfhd = mp4Find(tk, "tfhd");
        if (!tfhd || mp4U32(mb, tfhd.data + 4) !== trackId) continue;
        const flags = mp4U32(mb, tfhd.data) & 0xffffff;
        let p = tfhd.data + 8;
        let baseOffset = mf.start;
        if (flags & 0x1) { baseOffset = mp4U64(mb, p); p += 8; }
        if (flags & 0x2) p += 4;
        let defDur = trexDur, defSize = trexSize, defFlags = trexFlags;
        if (flags & 0x8) { defDur = mp4U32(mb, p); p += 4; }
        if (flags & 0x10) { defSize = mp4U32(mb, p); p += 4; }
        if (flags & 0x20) { defFlags = mp4U32(mb, p); p += 4; }
        const tfdt = mp4Find(tk, "tfdt");
        if (tfdt) nextDts = mb[tfdt.data] === 1 ? mp4U64(mb, tfdt.data + 4) : mp4U32(mb, tfdt.data + 4);
        for (const trun of tk.filter(x => x.type === "trun")) {
          const tflags = mp4U32(mb, trun.data) & 0xffffff;
          const ver = mb[trun.data];
          const n = mp4U32(mb, trun.data + 4);
          let q = trun.data + 8;
          let dataOff = baseOffset;
          if (tflags & 0x1) { dataOff = baseOffset + (mp4U32(mb, q) | 0); q += 4; }
          let firstFlags = null;
          if (tflags & 0x4) { firstFlags = mp4U32(mb, q); q += 4; }
          for (let i = 0; i < n; i++) {
            let dur = defDur, size = defSize, sflags = (i === 0 && firstFlags !== null) ? firstFlags : defFlags, cto = 0;
            if (tflags & 0x100) { dur = mp4U32(mb, q); q += 4; }
            if (tflags & 0x200) { size = mp4U32(mb, q); q += 4; }
            if (tflags & 0x400) { sflags = mp4U32(mb, q); q += 4; }
            if (tflags & 0x800) { cto = ver === 1 ? (mp4U32(mb, q) | 0) : mp4U32(mb, q); q += 4; }
            samples.push({ offset: dataOff, size, dts: nextDts, cts: nextDts + cto, dur, key: !((sflags >> 16) & 1) });
            dataOff += size;
            nextDts += dur;
          }
        }
      }
    }
  }
  return moofs.length > 0;
}

function mp4MovieScale(moov, mBoxes) {
  const mvhd = mp4Find(mBoxes, "mvhd");
  return mvhd ? (moov[mvhd.data] === 1 ? mp4U32(moov, mvhd.data + 20) : mp4U32(moov, mvhd.data + 12)) : 1000;
}
// 映像（"vide"）か音（"soun"）のトラックを選ぶ。音は、ブラウザが鳴らす1本目
function mp4PickTrack(moov, mBoxes, movieTs, kind) {
  // ★ v117: 映像が2本入っている動画（小さな見本の映像が先に入っている物など）では、サンプルの多い方を使う
  let track = null;
  let trackSamples = -1;
  for (const trak of mBoxes.filter(x => x.type === "trak")) {
    const tb = mp4Kids(moov, trak);
    const mdia = mp4Find(tb, "mdia");
    if (!mdia) continue;
    const mdb = mp4Kids(moov, mdia);
    const hdlr = mp4Find(mdb, "hdlr");
    if (!hdlr || mp4Type(moov, hdlr.data + 8) !== kind) continue;
    const tkhd = mp4Find(tb, "tkhd");
    const trackId = tkhd ? (moov[tkhd.data] === 1 ? mp4U32(moov, tkhd.data + 20) : mp4U32(moov, tkhd.data + 12)) : 0;
    const mdhd = mp4Find(mdb, "mdhd");
    const minf = mp4Find(mdb, "minf");
    const stbl = minf ? mp4Find(mp4Kids(moov, minf), "stbl") : null;
    if (!mdhd || !stbl) continue;
    const timescale = moov[mdhd.data] === 1 ? mp4U32(moov, mdhd.data + 20) : mp4U32(moov, mdhd.data + 12);
    if (!timescale) continue;

    // 編集リスト（先頭の空白区間・メディア開始位置）
    let editMediaTime = 0;
    let editEmptySec = 0;
    const edts = mp4Find(tb, "edts");
    const elst = edts ? mp4Find(mp4Kids(moov, edts), "elst") : null;
    if (elst) {
      const ver = moov[elst.data];
      const n = mp4U32(moov, elst.data + 4);
      let p = elst.data + 8;
      for (let i = 0; i < n && p + (ver === 1 ? 20 : 12) <= elst.end; i++) {
        const segDur = ver === 1 ? mp4U64(moov, p) : mp4U32(moov, p);
        const mediaTime = ver === 1 ? (mp4U32(moov, p + 8) | 0) * 4294967296 + mp4U32(moov, p + 12) : (mp4U32(moov, p + 4) | 0);
        p += ver === 1 ? 20 : 12;
        if (mediaTime === -1) {
          editEmptySec += segDur / (movieTs || 1000);
          continue;
        }
        editMediaTime = mediaTime;
        break;
      }
    }
    const rotation = tkhd ? mp4TrackRotation(moov, tkhd) : 0;
    const stblKids = mp4Kids(moov, stbl);
    const sizes = mp4Find(stblKids, "stsz");
    const count = sizes ? mp4U32(moov, sizes.data + 8) : 0;
    if (track && (kind !== "vide" || count <= trackSamples)) continue;
    trackSamples = count;
    track = { trackId, timescale, stblKids, editMediaTime, editEmptySec, rotation };
  }
  return track;
}

async function demuxMp4VideoTrack(blob) {
  const tops = await mp4ScanTopLevel(blob);
  const okFirst = ["ftyp", "moov", "free", "skip", "wide", "mdat", "styp", "sidx", "pnot", "uuid"];
  if (!tops.length || !okFirst.includes(tops[0].type)) return null;
  const moovTop = tops.find(t => t.type === "moov");
  if (!moovTop) return null;

  const moov = await mp4ReadRange(blob, moovTop.start, moovTop.end);
  const mBoxes = mp4ParseBoxes(moov, moovTop.data - moovTop.start, moov.length);
  const track = mp4PickTrack(moov, mBoxes, mp4MovieScale(moov, mBoxes), "vide");
  if (!track) return null;

  const sb = track.stblKids;
  const stsd = mp4Find(sb, "stsd");
  if (!stsd) return null;
  const entry = mp4ParseBoxes(moov, stsd.data + 8, stsd.end)[0];
  if (!entry || entry.end - entry.data < 78) return null;
  const codedWidth = mp4U16(moov, entry.data + 24);
  const codedHeight = mp4U16(moov, entry.data + 26);
  const cfg = mp4ParseBoxes(moov, entry.data + 78, entry.end).find(x => ["avcC", "hvcC", "av1C", "vpcC"].includes(x.type));
  if (!cfg) return null;
  const cfgBytes = moov.slice(cfg.data, cfg.end);
  const codec = mp4CodecString(entry.type, cfg.type, cfgBytes);
  if (!codec) return null;

  const samples = mp4SampleTable(moov, sb);
  const fragmented = await mp4AddFragments(blob, tops, moov, mBoxes, track.trackId, samples);
  if (samples.length === 0) return null;

  const durs = [];
  for (const sm of samples) {
    sm.time = (sm.cts - track.editMediaTime) / track.timescale + track.editEmptySec;
    if (sm.dur > 0 && durs.length < 4000) durs.push(sm.dur);
  }
  durs.sort((a, b) => a - b);
  const medianDur = durs.length ? durs[durs.length >> 1] : track.timescale / 30;
  const fps = track.timescale / medianDur;
  let duration = 0;
  for (const sm of samples) duration = Math.max(duration, sm.time + sm.dur / track.timescale);

  return {
    codec,
    entryType: entry.type,
    configType: cfg.type,
    description: cfgBytes,
    codedWidth,
    codedHeight,
    rotation: track.rotation,
    timescale: track.timescale,
    fps: (fps > 1 && fps < 1000) ? fps : 30,
    duration,
    fragmented,
    samples
  };
}

// ---------------------------------------------------------
// 9-2. フレーム供給源（WebCodecs 全フレーム順次デコード / シーク方式フォールバック）
// ---------------------------------------------------------
class WebCodecsFrameSource {
  constructor(blob, track, config) {
    this.kind = "webcodecs";
    this.blob = blob;
    this.track = track;
    this.config = config;
    this.fps = track.fps;
    this.duration = track.duration;
    this.rotation = track.rotation;
    this.label = `WebCodecs 全フレーム解析 (${track.codec.split(".")[0]} / ${Math.round(track.fps)}fps)`;
  }

  // dispW/dispH: <video> が表示するサイズ。回転を考慮しても向きが食い違う動画は、ここでは正しく描けないので null を返す（シーク方式に任せる）
  // trackPromise: 先に読んである映像の情報（無ければここで読む）
  static async open(blob, dispW = 0, dispH = 0, trackPromise = null) {
    if (!blob || !WEBCODECS_AVAILABLE) return null;
    let track = null;
    try {
      track = await (trackPromise || demuxMp4VideoTrack(blob));
    } catch (e) {
      track = null;
    }
    if (!track || track.rotation === null) return null;
    const quarterTurn = track.rotation % 180 !== 0;
    const expectW = quarterTurn ? track.codedHeight : track.codedWidth;
    const expectH = quarterTurn ? track.codedWidth : track.codedHeight;
    if (dispW && dispH && dispW !== dispH && expectW !== expectH && (dispW > dispH) !== (expectW > expectH)) return null;
    const codecs = [track.codec];
    if (track.entryType === "avc3") codecs.push(track.codec.replace(/^avc3/, "avc1"));
    if (track.entryType === "hev1") codecs.push(track.codec.replace(/^hev1/, "hvc1"));
    for (const codec of codecs) {
      const variants = [
        { codec, codedWidth: track.codedWidth, codedHeight: track.codedHeight, description: track.description },
        { codec, codedWidth: track.codedWidth, codedHeight: track.codedHeight }
      ];
      for (const cfg of variants) {
        if (track.configType === "vpcC" && cfg.description) continue;
        try {
          const res = await VideoDecoder.isConfigSupported(cfg);
          if (res && res.supported) return new WebCodecsFrameSource(blob, track, cfg);
        } catch (e) {}
      }
    }
    return null;
  }

  // ★ v117: ブラウザの中の計算だけでデコードする物（端末のデコード部品が途中で止まる時に使う。使えなければ null）
  async softwareVariant() {
    if (this.config.hardwareAcceleration === "prefer-software") return null;
    const cfg = Object.assign({}, this.config, { hardwareAcceleration: "prefer-software" });
    try {
      const res = await VideoDecoder.isConfigSupported(cfg);
      if (res && res.supported) return new WebCodecsFrameSource(this.blob, this.track, cfg);
    } catch (e) {}
    return null;
  }

  // ★ v117: tTo までにある最後のフレームの時刻（ここまで届いていなければ、途中で止まっている）
  lastFrameTime(tTo) {
    let last = -1;
    for (const s of this.track.samples) if (s.time <= tTo + 1e-4 && s.time > last) last = s.time;
    return last;
  }

  // 表示する向きでの、もとの大きさ
  displaySize() {
    const turn = this.rotation % 180 !== 0;
    return { w: turn ? this.track.codedHeight : this.track.codedWidth, h: turn ? this.track.codedWidth : this.track.codedHeight };
  }

  _makeState() {
    const state = {
      outQ: [],
      error: null,
      waiter: null,
      lastActive: performance.now(),
      wake() {
        if (state.waiter) {
          const w = state.waiter;
          state.waiter = null;
          w();
        }
      },
      wait(ms) {
        return new Promise((resolve) => {
          state.waiter = resolve;
          setTimeout(() => {
            if (state.waiter === resolve) state.waiter = null;
            resolve();
          }, ms);
        });
      },
      // デコーダーが反応した（入力を受け取った・フレームを出した）ことを記録する
      touch() {
        state.lastActive = performance.now();
      },
      // デコーダーを待っている間に呼ぶ。一定時間まったく反応が無ければ例外にする（呼び出し元がシーク方式に切り替える）
      // 画面が裏に回っている間はブラウザがデコードを止めることがあるので、その時間は数えない
      checkStall() {
        const now = performance.now();
        if (document.visibilityState === "hidden") {
          state.lastActive = now;
          return;
        }
        if (now - state.lastActive > DECODER_STALL_MS) {
          const err = new Error("動画のデコードが途中で止まりました");
          err.decoderStalled = true;
          throw err;
        }
      }
    };
    return state;
  }

  _createDecoder(state) {
    const decoder = new VideoDecoder({
      output: (frame) => {
        state.outQ.push(frame);
        state.touch();
        state.wake();
      },
      error: (err) => {
        state.error = err || new Error("VideoDecoder error");
        state.wake();
      }
    });
    decoder.configure(this.config);
    if (typeof decoder.addEventListener === "function") {
      decoder.addEventListener("dequeue", () => {
        state.touch();
        state.wake();
      });
    }
    return decoder;
  }

  // flush の完了を待つ間も、出てきたフレームを渡して閉じ続ける
  // （閉じずに溜めると、同時に持てるフレームの数に上限があるハードウェアデコーダー（スマホなど）では flush が終わらず、そこで止まってしまう）
  async _flushDelivering(decoder, state, deliver, shouldStop) {
    let done = false;
    let failure = null;
    decoder.flush().then(() => {
      done = true;
      state.wake();
    }, (e) => {
      failure = e;
      done = true;
      state.wake();
    });
    state.touch();
    while (!done && !state.error && !shouldStop()) {
      if (state.outQ.length > 0) {
        await deliver();
        state.touch();
        continue;
      }
      state.checkStall();
      await state.wait(40);
    }
    if (state.error) throw state.error;
    if (shouldStop()) return;
    if (failure) throw failure;
    await deliver();
  }

  _readSample(index, cache) {
    let p = cache.get(index);
    if (!p) {
      const s = this.track.samples[index];
      p = mp4ReadRange(this.blob, s.offset, s.offset + s.size);
      cache.set(index, p);
    }
    return p;
  }

  _chunkFor(index, data) {
    const s = this.track.samples[index];
    return new EncodedVideoChunk({
      type: s.key ? "key" : "delta",
      timestamp: Math.round(s.time * 1e6),
      duration: Math.max(0, Math.round((s.dur / this.track.timescale) * 1e6)),
      data
    });
  }

  _closeAll(state, decoder) {
    for (const f of state.outQ) {
      try { f.close(); } catch (e) {}
    }
    state.outQ.length = 0;
    try { if (decoder.state !== "closed") decoder.close(); } catch (e) {}
  }

  // [tFrom, tTo] のフレームを表示順に1枚ずつ onFrame(frame, timeSec) へ渡す（frame は呼び出し後に閉じる）
  forEachFrame(tFrom, tTo, onFrame, shouldStop) {
    return this.forEachFrameInRanges([[tFrom, tTo]], (frame, t) => onFrame(frame, t), shouldStop);
  }

  // ranges（時刻順の [from, to] の並び）の各区間のフレームを、表示順に onFrame(frame, timeSec, rangeIndex) へ渡す
  // デコーダーは1つを使い回す。次の区間のキーフレームがまだ先にあるときだけ flush してそこへ飛び、
  // 今デコードしている所より手前にあるときはそのまま続ける（キーフレームの少ない動画で、区間ごとに遠いキーフレームからデコードし直さない）
  async forEachFrameInRanges(ranges, onFrame, shouldStop) {
    const samples = this.track.samples;
    const state = this._makeState();
    const decoder = this._createDecoder(state);
    const cache = new Map();
    let next = -1;
    let stopped = false;

    const rangeOf = (t) => {
      for (let r = 0; r < ranges.length; r++) {
        if (t >= ranges[r][0] - 1e-4 && t <= ranges[r][1] + 1e-4) return r;
      }
      return -1;
    };
    const deliver = async () => {
      while (state.outQ.length > 0) {
        const frame = state.outQ.shift();
        const t = frame.timestamp / 1e6;
        try {
          const r = stopped ? -1 : rangeOf(t);
          if (r >= 0) await onFrame(frame, t, r);
        } finally {
          frame.close();
        }
        if (shouldStop()) stopped = true;
      }
    };

    try {
      for (const [tFrom, tTo] of ranges) {
        if (stopped || shouldStop()) {
          stopped = true;
          break;
        }
        let keyIdx = 0;
        for (let i = 0; i < samples.length; i++) {
          if (samples[i].key && samples[i].time <= tFrom + 1e-6) keyIdx = i;
        }
        let endIdx = samples.length;
        for (let i = keyIdx; i < samples.length; i++) {
          if (samples[i].time > tTo + 1e-6) {
            endIdx = Math.min(samples.length, i + 24);
            break;
          }
        }
        if (keyIdx >= next) {
          if (next >= 0) await this._flushDelivering(decoder, state, deliver, shouldStop);
          next = keyIdx;
        }
        while (!stopped) {
          if (state.error) throw state.error;
          if (shouldStop()) {
            stopped = true;
            break;
          }
          if (state.outQ.length > 0) {
            await deliver();
            state.touch();
            continue;
          }
          if (next >= endIdx) break;
          if (decoder.decodeQueueSize >= 4) {
            state.checkStall();
            await state.wait(40);
            continue;
          }
          // 少し先まで読み込んでおき、ファイル読み込みとデコードを重ねる
          for (let k = next; k < Math.min(endIdx, next + 10); k++) this._readSample(k, cache);
          const data = await this._readSample(next, cache);
          cache.delete(next);
          if (state.error) throw state.error;
          decoder.decode(this._chunkFor(next, data));
          state.touch();
          next++;
        }
      }
      if (!stopped && !state.error) await this._flushDelivering(decoder, state, deliver, shouldStop);
      if (state.error) throw state.error;
    } finally {
      this._closeAll(state, decoder);
    }
  }

  // 指定した各時刻の直後のフレームを取り出す（キーフレームからその時刻までだけをデコードする）
  async sampleFrames(targetTimes, onFrame, shouldStop) {
    const samples = this.track.samples;
    const keyOf = (t) => {
      let k = 0;
      for (let i = 0; i < samples.length; i++) {
        if (samples[i].key && samples[i].time <= t + 1e-6) k = i;
      }
      return k;
    };
    const groups = new Map();
    for (const t of targetTimes.slice().sort((a, b) => a - b)) {
      const k = keyOf(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const state = this._makeState();
    const decoder = this._createDecoder(state);
    try {
      for (const [keyIdx, times] of groups) {
        if (shouldStop()) break;
        let ti = 0;
        const lastT = times[times.length - 1];
        const deliver = async () => {
          while (state.outQ.length > 0) {
            const frame = state.outQ.shift();
            const t = frame.timestamp / 1e6;
            try {
              if (ti < times.length && t >= times[ti] - 1e-6) {
                while (ti < times.length && t >= times[ti] - 1e-6) ti++;
                await onFrame(frame, t);
              }
            } finally {
              frame.close();
            }
          }
        };
        for (let i = keyIdx; i < samples.length; i++) {
          if (shouldStop() || ti >= times.length) break;
          if (i > keyIdx && samples[i].key) break;
          if (i > keyIdx && samples[i].time > lastT + 1.0) break;
          // 待っている間も出てきたフレームは閉じる（溜めると、フレーム数に上限があるデコーダーが入力を受け取れなくなる）
          while (decoder.decodeQueueSize >= 4 && !state.error) {
            if (state.outQ.length > 0) {
              await deliver();
              state.touch();
              continue;
            }
            state.checkStall();
            await state.wait(40);
          }
          if (state.error) throw state.error;
          const data = await mp4ReadRange(this.blob, samples[i].offset, samples[i].offset + samples[i].size);
          decoder.decode(this._chunkFor(i, data));
          state.touch();
          await deliver();
        }
        await this._flushDelivering(decoder, state, deliver, shouldStop);
      }
    } finally {
      this._closeAll(state, decoder);
    }
  }
}

class SeekFrameSource {
  constructor(videoElem) {
    this.kind = "seek";
    this.video = videoElem;
    this.fps = 0;
    this.duration = videoElem.duration || 0;
    this.hasRVFC = typeof videoElem.requestVideoFrameCallback === "function";
    this.rvfcTries = 0;
    this.rvfcHits = 0;
    this.label = "互換モード: シーク解析（実フレーム時刻を取得）";
  }

  // 一時停止中のシークでは requestVideoFrameCallback が呼ばれないことがあるため、
  // 取れる場合だけ実フレーム時刻を使い、取れない環境では待ち時間を使わない（画像の位置合わせは画像照合で行うので影響しない）
  _useRVFC() {
    if (!this.hasRVFC) return false;
    return this.rvfcTries < 8 || this.rvfcHits / this.rvfcTries >= 0.9;
  }

  // シークが続けて終わらない（ブラウザがこの動画を読めていない）ときは、進まないまま待ち続けずにエラーにする
  _checkSeek(r) {
    if (r.ok) {
      this.seekFailures = 0;
      return;
    }
    this.seekFailures = (this.seekFailures || 0) + 1;
    if (this.seekFailures >= 3) {
      const err = new Error("動画の再生位置を移動できませんでした。このブラウザではこの動画を読み取れない可能性があります");
      err.seekFailed = true;
      throw err;
    }
  }

  // 指定時刻へシークし、実際に表示されたフレームの時刻を返す
  seekTo(timeSec, shouldStop) {
    const v = this.video;
    return new Promise((resolve) => {
      const maxT = v.duration ? Math.max(0, v.duration - 0.001) : timeSec;
      const target = Math.min(Math.max(0, timeSec), maxT);
      const useRVFC = this._useRVFC();
      let seeked = false;
      let frameTime = null;
      let settled = false;
      let rvfcTimer = 0;
      let guardTimer = 0;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        clearTimeout(rvfcTimer);
        activeSeekResolvers.delete(cancel);
        v.removeEventListener("seeked", onSeeked);
        v.removeEventListener("error", onError);
        if (useRVFC && ok) {
          this.rvfcTries++;
          if (frameTime !== null) this.rvfcHits++;
        }
        resolve({ ok, time: frameTime !== null ? frameTime : v.currentTime });
      };
      const cancel = () => finish(false);
      const onSeeked = () => {
        seeked = true;
        if (!useRVFC || frameTime !== null) finish(true);
        else rvfcTimer = setTimeout(() => finish(true), 80);
      };
      const onError = () => finish(false);
      guardTimer = setTimeout(() => finish(false), 8000);
      activeSeekResolvers.add(cancel);
      // 表示されるフレームの時刻を取るため、シーク開始前にコールバックを登録しておく
      if (useRVFC) {
        v.requestVideoFrameCallback((now, meta) => {
          frameTime = (meta && typeof meta.mediaTime === "number") ? meta.mediaTime : null;
          if (seeked) finish(true);
        });
      }
      v.addEventListener("seeked", onSeeked);
      v.addEventListener("error", onError);
      if (shouldStop && shouldStop()) {
        finish(false);
        return;
      }
      try {
        v.currentTime = target;
      } catch (e) {
        finish(false);
      }
    });
  }

  async forEachFrame(tFrom, tTo, onFrame, shouldStop, deliverFilter = null, getStepSec = null) {
    let t = tFrom;
    let lastTime = -1;
    let guard = 0;
    while (t <= tTo + 1e-6 && !shouldStop() && guard++ < 2000000) {
      const r = await this.seekTo(t, shouldStop);
      if (shouldStop()) break;
      this._checkSeek(r);
      const ft = r.time;
      if (Math.abs(ft - lastTime) > 1e-4 && (!deliverFilter || deliverFilter(ft))) {
        await onFrame(this.video, ft);
        lastTime = ft;
      }
      const step = getStepSec ? getStepSec() : (1 / 30);
      t = Math.max(t + step, ft + 0.0015);
    }
  }

  async sampleFrames(targetTimes, onFrame, shouldStop) {
    for (const t of targetTimes) {
      if (shouldStop()) break;
      const r = await this.seekTo(t, shouldStop);
      if (shouldStop()) break;
      this._checkSeek(r);
      await onFrame(this.video, r.time);
    }
  }
}

// ---------------------------------------------------------
// 9-3. 静止背景モデル（画素ごとに、時間方向で最も値がまとまっている所を背景とみなす）
// ---------------------------------------------------------
// 端末によらず毎回同じ結果になるよう、固定シードの擬似乱数で取り出す時刻を決める
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

//  ・取り出す時刻は「等間隔の区間それぞれの中のランダムな位置」にする
//    （キーフレームのような等間隔だけだと、BPMによっては16分線が毎回同じ位置に来て背景と誤認されるため）
//  ・画素ごとに、取り出した値の中で「最も狭い範囲に3割の値が集まっている所」を背景とみなす
//    静止背景は毎回ほぼ同じ値になるので必ず固まりを作る。最小値はノーツの暗い縁取りに、
//    中央値はロングノーツやスライドが長く通る位置（半分近くの時間で譜面が写る）に引きずられるため使わない
// ★ v117: 真っ黒など、全部が同じ色の絵か（デコードに失敗した時に出る）
function looksBlank(rgba) {
  let lo = 765, hi = 0;
  const step = Math.max(1, Math.floor(rgba.length / 4 / 1500)) * 4;
  for (let i = 0; i < rgba.length; i += step) {
    const v = rgba[i] + rgba[i + 1] + rgba[i + 2];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
    if (hi - lo > 12) return false;
  }
  return true;
}
async function buildStaticBackgroundModel(source, geo, tFrom, tTo, shouldStop, onProgress, options = {}) {
  const { cropW, h } = geo;
  const n = cropW * h * 3;
  const maxSamples = options.maxSamples || 21;
  const minSamples = options.minSamples || 9;
  let count = Math.max(minSamples, Math.min(maxSamples, Math.floor((96 * 1024 * 1024) / n)));
  // メモリが足りないときは枚数を減らしてでも作る（背景モデルが無いと、静止した背景が照合の邪魔をして譜面の動きを見失いやすい）
  let stack = null;
  while (!stack) {
    try {
      stack = new Uint8Array(n * count);
    } catch (e) {
      if (count <= 5) return null;
      count = Math.max(5, count - 4);
    }
  }
  const span = Math.max(0.05, tTo - tFrom);
  const rnd = seededRandom(0x5EC41);
  const targets = [];
  for (let i = 0; i < count; i++) targets.push(tFrom + span * (i + 0.1 + 0.8 * rnd()) / count);

  const work = createWorkCanvas(cropW, h, true);
  let got = 0;
  let blanks = 0;
  await source.sampleFrames(targets, async (frame) => {
    if (got >= count) return;
    drawFrameRows(work.ctx, frame, geo, 0);
    const d = work.ctx.getImageData(0, 0, cropW, h).data;
    if (looksBlank(d)) { // ★ v117
      blanks++;
      return;
    }
    const base = got * n;
    for (let i = 0, j = 0; j < n; i += 4, j += 3) {
      stack[base + j] = d[i];
      stack[base + j + 1] = d[i + 1];
      stack[base + j + 2] = d[i + 2];
    }
    got++;
    if (onProgress) onProgress(Math.min(1, got / count) * 0.8);
    await yieldToEventLoop();
  }, shouldStop);
  work.canvas.width = 0;
  work.canvas.height = 0;
  // ★ v117: 真っ黒なコマばかり・頼んだ半分も出てこない時は、デコードがうまくいっていない（呼び出し元が別の読み方で調べ直す）
  if (source.kind === "webcodecs" && !shouldStop() && (blanks > got || got + blanks < count * 0.5)) throw new Error("動画のコマを正しく読み取れませんでした");
  if (got < 3 || shouldStop()) return null;

  const bg = new Uint8Array(n);
  const tmp = new Uint8Array(got);
  const win = Math.max(2, Math.ceil(got * 0.3));
  const half = win >> 1;
  let lastYield = performance.now();
  for (let p = 0; p < n; p++) {
    for (let s = 0; s < got; s++) {
      const v = stack[s * n + p];
      let k = s - 1;
      while (k >= 0 && tmp[k] > v) {
        tmp[k + 1] = tmp[k];
        k--;
      }
      tmp[k + 1] = v;
    }
    // 最も狭い範囲に win 個が収まる区間を探す（ほぼ同じ狭さなら暗い方＝背景側を優先）
    let minRange = 256;
    for (let i = 0; i + win <= got; i++) {
      const r = tmp[i + win - 1] - tmp[i];
      if (r < minRange) minRange = r;
    }
    let pick = 0;
    for (let i = 0; i + win <= got; i++) {
      if (tmp[i + win - 1] - tmp[i] <= minRange + 2) {
        pick = i;
        break;
      }
    }
    bg[p] = tmp[pick + half];
    if ((p & 0xFFFF) === 0 && performance.now() - lastYield > 30) {
      lastYield = performance.now();
      if (onProgress) onProgress(0.8 + 0.2 * (p / n));
      await yieldToEventLoop();
      if (shouldStop()) return null;
    }
  }
  return bg;
}

// ---------------------------------------------------------
// 9-4. スクロール量の照合（前フレームとの画像照合・停止フレーム判定・信頼度判定）
// ---------------------------------------------------------
class ScrollRegistrationTracker {
  constructor(geo, bgModel, dExpInit) {
    const { cropW, h, capY } = geo;
    this.geo = geo;
    this.bg = bgModel;
    this.win = Math.max(24, Math.round(h * 0.10));
    let dMax = Math.round(Math.max(h * 0.12, dExpInit * 3 + 12));
    dMax = Math.min(dMax, Math.round(h * 0.25), capY - this.win - geo.topSafeY);
    this.dMax = Math.max(16, dMax);
    this.fTop = capY - this.win - this.dMax;
    this.fBot = capY + this.win;
    this.fH = this.fBot - this.fTop;
    this.fw = Math.ceil(cropW / 2);
    this.strips = 24;
    this.stripStart = new Int32Array(this.strips + 1);
    for (let s = 0; s <= this.strips; s++) this.stripStart[s] = Math.round(s * this.fw / this.strips);
    this.curF = new Uint8Array(this.fw * this.fH);
    this.prevF = new Uint8Array(this.fw * this.fH);
    this.curP = new Float32Array(this.fH * this.strips);
    this.prevP = new Float32Array(this.fH * this.strips);
    this.costs = new Float32Array(this.dMax + 1);
    this.frameNo = 0;
    this.ssdFrame = new Int32Array(this.dMax + 2).fill(-1);
    this.ssdValue = new Float64Array(this.dMax + 2);
    this.hasPrev = false;
    this.dExp = Math.max(0.5, Math.min(this.dMax * 0.8, dExpInit));
    this.recent = [];
    this.moving = false;
    this.ignoredStrips = null;
    this.widthScale = 1;
  }

  // 予測値の出発点を与える（count 回分の仮の実測値として入れ、最初の追いつきジャンプ1回では予測が崩れないようにする）
  seedSpeed(dPerFrame, count) {
    this.dExp = Math.max(0.5, Math.min(this.dMax * 0.8, dPerFrame));
    this.recent = new Array(count).fill(this.dExp);
  }

  // 直近5回の移動量の中央値を次のフレームの予測値にする（1回だけの外れ値には引きずられず、譜面の速度変化には数フレームで追従する）
  _noteMotion(d) {
    this.recent.push(d);
    if (this.recent.length > 5) this.recent.shift();
    const s = this.recent.slice().sort((x, y) => x - y);
    this.dExp = s[(s.length - 1) >> 1];
  }

  // band: RGBA データ（作業解像度の bandTop 行目から）。静止背景との差を特徴量にする
  computeFeatures(band, bandTop) {
    const { cropW } = this.geo;
    const { fw, fH, fTop, curF, curP, strips, stripStart, ignoredStrips } = this;
    this.frameNo++;
    const bg = this.bg;
    for (let fy = 0; fy < fH; fy++) {
      const y = fTop + fy;
      const bRow = (y - bandTop) * cropW;
      const gRow = y * cropW;
      const o = fy * fw;
      for (let k = 0; k < fw; k++) {
        let x = k * 2;
        if (x >= cropW) x = cropW - 1;
        const i = (bRow + x) * 4;
        let v;
        if (bg) {
          const j = (gRow + x) * 3;
          const dr = band[i] - bg[j], dg = band[i + 1] - bg[j + 1], db = band[i + 2] - bg[j + 2];
          v = ((dr < 0 ? -dr : dr) + (dg < 0 ? -dg : dg) + (db < 0 ? -db : db)) * 0.5 - 4;
        } else {
          const r = band[i], g = band[i + 1], b = band[i + 2];
          v = r > g ? (r > b ? r : b) : (g > b ? g : b);
        }
        curF[o + k] = v <= 0 ? 0 : (v >= 255 ? 255 : v);
      }
      for (let s = 0; s < strips; s++) {
        const k0 = stripStart[s], k1 = stripStart[s + 1];
        if (ignoredStrips && ignoredStrips[s]) {
          curF.fill(0, o + k0, o + k1);
          curP[fy * strips + s] = 0;
          continue;
        }
        let acc = 0;
        for (let k = k0; k < k1; k++) acc += curF[o + k];
        curP[fy * strips + s] = acc / Math.max(1, k1 - k0);
      }
    }
  }

  // 前フレームと比べて、動いている列帯と止まっている列帯を still / moving に数える
  // （切り抜き範囲に入ったミニマップの端のように、譜面が動いている間も止まったままの列帯を見つけるため）
  tallyStripMotion(still, moving) {
    const { win, dMax, curP, prevP, strips } = this;
    const best = new Int32Array(strips).fill(-1);
    for (let s = 0; s < strips; s++) {
      let minC = Infinity, minD = 0, sum = 0;
      for (let d = 0; d <= dMax; d++) {
        let acc = 0;
        for (let fy = dMax; fy < dMax + 2 * win; fy += 2) {
          const q = curP[fy * strips + s] - prevP[(fy - d) * strips + s];
          acc += q < 0 ? -q : q;
        }
        sum += acc;
        if (acc < minC) {
          minC = acc;
          minD = d;
        }
      }
      // ずらしても差が変わらない列帯（何も写っていない・ロングノーツだけ等）は判断材料にしない
      if (sum / (dMax + 1) > minC * 2 + 5) best[s] = minD;
    }
    const ds = [];
    let stillCount = 0;
    for (let s = 0; s < strips; s++) {
      if (best[s] >= 2) ds.push(best[s]);
      else if (best[s] >= 0) stillCount++;
    }
    // 動いている列帯の方が多いフレーム（＝譜面が動いているフレーム）だけを数える
    if (ds.length < 4 || ds.length <= stillCount) return;
    ds.sort((x, y) => x - y);
    const D = ds[ds.length >> 1];
    for (let s = 0; s < strips; s++) {
      if (best[s] < 0) continue;
      if (best[s] < 2) still[s]++;
      else if (Math.abs(best[s] - D) <= 2) moving[s]++;
    }
  }

  _ssd(d) {
    // 2次元の二乗誤差（照合窓の全行・特徴列を1つおき）
    // ★ v117: 1行ごとに整数で足す・同じコマで同じ d をもう一度聞かれたら覚えた答えを返す（答えは前と同じで、速い）
    const { fw, win, dMax, curF, prevF } = this;
    const di = Math.floor(d);
    if (this.ssdFrame[di] === this.frameNo) return this.ssdValue[di];
    let acc = 0;
    const end = dMax + 2 * win;
    for (let fy = dMax; fy < end; fy++) {
      let o = (fy * fw) | 0;
      let op = ((fy - di) * fw) | 0;
      const stop = (o + fw) | 0;
      let row = 0;
      for (; o < stop; o = (o + 2) | 0, op = (op + 2) | 0) {
        const q = (curF[o] - prevF[op]) | 0;
        row = (row + Math.imul(q, q)) | 0;
      }
      acc += row;
    }
    this.ssdFrame[di] = this.frameNo;
    return (this.ssdValue[di] = (acc / Math.max(1, 2 * win * ((fw + 1) >> 1))) * this.widthScale);
  }

  // 前フレームからの移動量を求める（wholeFrameStatic: 画面全体が前フレームと同一かを返す関数・不明なら null）
  register(wholeFrameStatic) {
    const { fw, dMax, curF, prevF } = this;
    if (!this.hasPrev) return { status: "first", d: 0 };

    // 1) 照合窓の特徴量の強さと、帯全体をずらさずに比べた差（停止フレーム判定）
    //    ロングノーツのように縦にずらしても同じ見た目の要素があるため、停止判定は窓より広い帯全体で行う
    let energy = 0, n = 0, energyAll = 0, diff0 = 0, nAll = 0;
    for (let fy = 0; fy < this.fH; fy++) {
      const o = fy * fw;
      const inWin = fy >= dMax;
      for (let k = 0; k < fw; k += 2) {
        const c = curF[o + k];
        const p = prevF[o + k];
        diff0 += c > p ? c - p : p - c;
        energyAll += c;
        nAll++;
        if (inWin) {
          energy += c;
          n++;
        }
      }
    }
    energy = (energy / Math.max(1, n)) * this.widthScale;
    energyAll = (energyAll / Math.max(1, nAll)) * this.widthScale;
    diff0 = (diff0 / Math.max(1, nAll)) * this.widthScale;
    if (energyAll < 0.3) {
      // 帯全体に譜面要素が無い：画面全体の変化で再生中か停止中かを判断し、再生中なら予測値で進める
      const st = wholeFrameStatic ? wholeFrameStatic() : null;
      if (st === true) this.moving = false;
      else if (st === false) this.moving = true;
      return this.moving ? { status: "predicted", d: this.dExp } : { status: "freeze", d: 0 };
    }
    if (diff0 < 0.1) {
      // 前フレームと実質同一（録画側で同じ画面が続いた／再生停止中）
      // 線が薄い・まばらな区間は動いていても差が小さく出るため、明らかに同一のときだけここで止める（それ以外は下の照合で判断）
      this.moving = false;
      return { status: "freeze", d: 0 };
    }
    this.moving = true;
    if (energy < 0.6) {
      // 帯は変化している（再生中）が、照合窓の中に手掛かりが無い：直近の実測値で進める
      return { status: "predicted", d: this.dExp };
    }

    // 2) 移動量0〜最大まで全範囲を探す（一部の範囲だけで判定すると、範囲内の局所的な一致を誤って採用してしまう）
    const res = this._searchAll();
    if (!res) return { status: "predicted", d: this.dExp };
    const { best, alt, sharp } = res;
    if (sharp < Math.max(2, best.e * 0.25)) {
      // 縦にずらしてもほとんど変わらない（ロングノーツだけ等）：手掛かりが無いので直近の実測値で進める
      return { status: "predicted", d: this.dExp };
    }
    // 最良とほぼ同じだけ一致する候補（ノーツの無い区間で、等間隔のグリッド線が「線1本ずれ」でも重なる場合など）は
    // どれが正しいか画像だけでは決められないので、直近の実測値に最も近いものを採る
    const tolE = best.e + Math.max(3, sharp * 0.3);
    const good = res.refined.filter(c => c.e <= tolE);
    const unique = good.length === 1 && best.e < alt * 0.55;
    let pick = best;
    if (!unique) {
      for (const c of good) {
        if (Math.abs(c.d - this.dExp) < Math.abs(pick.d - this.dExp)) pick = c;
      }
    }
    if (pick.d === 0) {
      // 譜面は止まっていて、別の表示だけが変化している
      this.moving = false;
      return { status: "freeze", d: 0, stuck: true };
    }
    const d = this._subpixel(pick.d, pick.e);
    this._noteMotion(d);
    return { status: "motion", d, unique };
  }

  // 全範囲 [0, dMax] を列帯プロファイルで粗く探し、上位の候補を2次元の二乗誤差で精密に比べる
  _searchAll() {
    const { win, dMax, curP, prevP, strips, costs } = this;
    let mean = 0;
    for (let d = 0; d <= dMax; d++) {
      let acc = 0;
      for (let fy = dMax; fy < dMax + 2 * win; fy += 2) {
        const o = fy * strips;
        const op = (fy - d) * strips;
        for (let s = 0; s < strips; s++) {
          const q = curP[o + s] - prevP[op + s];
          acc += q < 0 ? -q : q;
        }
      }
      costs[d] = acc;
      mean += acc;
    }
    mean /= (dMax + 1);
    // 予測値に近いほどわずかに有利にする（等間隔の16分線などで迷ったときの決め手）
    const tol = Math.max(2, this.dExp * 0.3);
    const lambda = mean * 0.12;
    const scored = (d) => {
      const z = (d - this.dExp) / tol;
      return costs[d] + lambda * Math.min(1, z * z);
    };
    const local = [];
    for (let d = 0; d <= dMax; d++) {
      const v = scored(d);
      const left = d > 0 ? scored(d - 1) : Infinity;
      const right = d < dMax ? scored(d + 1) : Infinity;
      if (v <= left && v <= right) local.push({ d, v });
    }
    if (local.length === 0) return null;
    local.sort((a, b) => a.v - b.v);

    const refined = [];
    for (const c of local.slice(0, 4)) {
      let lb = null;
      for (let d = Math.max(0, c.d - 1); d <= Math.min(dMax, c.d + 1); d++) {
        const e = this._ssd(d);
        if (!lb || e < lb.e) lb = { d, e };
      }
      if (!refined.some(r => r.d === lb.d)) refined.push(lb);
    }
    refined.sort((a, b) => a.e - b.e);
    const best = refined[0];
    // 最良の位置から少しずらしたときの誤差の増え方（一致の「鋭さ」）
    const spread = Math.max(3, Math.round(this.dExp * 0.25));
    let spreadE = Infinity;
    if (best.d - spread >= 0) spreadE = Math.min(spreadE, this._ssd(best.d - spread));
    if (best.d + spread <= dMax) spreadE = Math.min(spreadE, this._ssd(best.d + spread));
    let alt = spreadE;
    for (const r of refined) if (Math.abs(r.d - best.d) >= 3 && r.e < alt) alt = r.e;
    return { best, alt, refined, sharp: spreadE === Infinity ? 0 : spreadE - best.e };
  }

  // 放物線近似によるサブピクセル補間
  _subpixel(d, e) {
    if (d < 1 || d >= this.dMax) return d;
    const a = this._ssd(d - 1), c = this._ssd(d + 1);
    const den = a - 2 * e + c;
    return den > 1e-9 ? d + Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : d;
  }

  commit() {
    // 今回のフレームを「前フレーム」にする
    let t = this.prevF; this.prevF = this.curF; this.curF = t;
    let p = this.prevP; this.prevP = this.curP; this.curP = p;
    this.hasPrev = true;
  }
}

// ---------------------------------------------------------
// 9-5. マスター画像（縦に長い1本の譜面）の書き込み
// ---------------------------------------------------------
class ChartMasterWriter {
  constructor(width, onChunk = null) {
    this.width = width;
    this.onChunk = onChunk;
    this.canvases = [];
    this.curIndex = -1;
    this.curImage = null;
  }

  _flush() {
    if (this.curIndex < 0 || !this.curImage) return;
    const c = document.createElement("canvas");
    c.width = this.width;
    c.height = MASTER_CHUNK_H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (ctx) ctx.putImageData(this.curImage, 0, 0);
    // キャンバスのメモリ上限を超えると例外なしで何も書き込まれず、譜面がそこから先だけ真っ黒になるため確認する（書き込む画素は必ず不透明）
    if (!ctx || ctx.getImageData(0, 0, 1, 1).data[3] !== 255) throw canvasMemoryError();
    this.canvases[this.curIndex] = c;
    this.curImage = null;
    if (this.onChunk) this.onChunk(this.curIndex, c);
  }

  // 行 Y（下から数えた位置）を書き込むためのバイト位置を返す（Y は昇順で呼ぶ）
  row(Y) {
    const k = Math.floor(Y / MASTER_CHUNK_H);
    if (k !== this.curIndex) {
      this._flush();
      this.curIndex = k;
      this.curImage = new ImageData(this.width, MASTER_CHUNK_H);
      new Uint32Array(this.curImage.data.buffer).fill(0xFF000000);
    }
    return (MASTER_CHUNK_H - 1 - (Y - k * MASTER_CHUNK_H)) * this.width * 4;
  }

  get data() { return this.curImage.data; }

  finish() {
    this._flush();
    const out = [];
    for (let k = 0; k < this.canvases.length; k++) {
      if (!this.canvases[k]) {
        const c = document.createElement("canvas");
        c.width = this.width;
        c.height = MASTER_CHUNK_H;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, c.width, c.height);
        this.canvases[k] = c;
      }
      out.push(this.canvases[k]);
    }
    return out;
  }

  release() {
    for (const c of this.canvases) {
      if (c) { c.width = 0; c.height = 0; }
    }
    this.canvases = [];
    this.curImage = null;
    this.onChunk = null;
  }
}

// 動画の数か所で、決め手のある照合結果だけを集めて「1フレームあたりのスクロール量」の基準を求める
// あわせて、譜面が動いている間も止まったままの列帯（照合を「停止」へ引っ張るので本番の照合から外す）を調べる
// seekStepSec: シーク方式のときの本番の取り出し間隔（シーク方式では列帯だけを調べ、速度の基準は求めない）
async function probeScrollPerFrame(source, geo, bgModel, tFrom, tTo, hintPerFrame, shouldStop, onProgress, seekStepSec = 0) {
  const span = tTo - tFrom;
  const isSeek = source.kind === "seek";
  if (span < 3 || (isSeek && !(seekStepSec > 0))) return null;
  const layout = new ScrollRegistrationTracker(geo, bgModel, hintPerFrame);
  const bandTop = layout.fTop;
  const work = createWorkCanvas(geo.cropW, layout.fH, true);
  const ds = [];
  const still = new Uint32Array(layout.strips);
  const moving = new Uint32Array(layout.strips);
  const ranges = [0.2, 0.35, 0.5, 0.65, 0.8].map(frac => [tFrom + span * frac, tFrom + span * frac + 0.3]);
  let tr = null;
  let prevT = null;
  let cur = -1;
  const onProbeFrame = async (frame, t, idx) => {
    if (idx !== cur) {
      // 区間どうしはつながっていないので、区間ごとに照合をやり直す
      cur = idx;
      tr = new ScrollRegistrationTracker(geo, bgModel, hintPerFrame);
      prevT = null;
      if (onProgress) onProgress(idx / ranges.length);
    }
    drawFrameRows(work.ctx, frame, geo, bandTop);
    tr.computeFeatures(work.ctx.getImageData(0, 0, geo.cropW, tr.fH).data, bandTop);
    if (tr.hasPrev) {
      const r = tr.register(null);
      const frames = Math.max(1, Math.round((t - prevT) * source.fps));
      if (r.status === "motion" && r.unique) ds.push(r.d / frames);
      tr.tallyStripMotion(still, moving);
    }
    tr.commit();
    prevT = t;
  };
  try {
    if (isSeek) {
      // 本番と同じ間隔で数枚ずつ取り出す
      for (let r = 0; r < ranges.length && !shouldStop(); r++) {
        const a = ranges[r][0];
        await source.forEachFrame(a, a + seekStepSec * 6, (frame, t) => onProbeFrame(frame, t, r), shouldStop, null, () => seekStepSec);
      }
    } else {
      // 5か所を1つのデコーダーで順に調べる（以前は1か所ごとにデコーダーを作り直し、キーフレームが少ない動画では毎回遠くからデコードし直していた）
      await source.forEachFrameInRanges(ranges, onProbeFrame, shouldStop);
    }
  } finally {
    work.canvas.width = 0;
  }
  ds.sort((x, y) => x - y);
  // 譜面が写っている列帯の割合。余白を含めて切り抜くと特徴量の平均が薄まり、同じ譜面でも手掛かりが無いと判定されてしまうので、その分を補正する
  const most = Math.max(...moving);
  const chartStrips = moving.filter(n => n >= most * 0.25).length;
  return {
    perFrame: (!isSeek && ds.length >= 6) ? ds[ds.length >> 1] : null,
    ignoredStrips: Array.from(still, (n, s) => n >= 5 && n >= moving[s] * 4),
    widthScale: most >= 5 ? Math.min(2, moving.length / chartStrips) : 1
  };
}

// 譜面エディタでは1小節目より下（再生ラインより下）には線もノーツも無いので、
// 最初の画面のその位置に譜面要素が写っていれば「録画開始時点で再生位置が曲の途中だった」とみなす
function detectMidChartStart(full, bg, geo, t0) {
  const { cropW, h } = geo;
  const y0 = Math.round(h * 0.85);
  const y1 = Math.round(h * 0.97);
  let hit = 0, n = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = 0; x < cropW; x += 2) {
      const i = (y * cropW + x) * 4;
      const j = (y * cropW + x) * 3;
      const dr = full[i] - bg[j], dg = full[i + 1] - bg[j + 1], db = full[i + 2] - bg[j + 2];
      const dm = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
      if (dm > t0) hit++;
      n++;
    }
  }
  return n > 0 && hit / n > 0.15;
}

// ---------------------------------------------------------
// 9-5b. 「今の位置」の高さと、再生が始まる所 ★ v118 追加
//   譜面メーカーは、再生中も止まっている時も、今の位置がいつも画面の同じ高さにある（曲の頭では、1小節目の線がそこに来る）。
//   再生位置バーは、この高さにある所を指さないと音とずれる。前の版は、光る線が見つからない時に切り出しライン（画面の上から 70%）を
//   指していたので、譜面の流れる速さによって 0.05〜0.2秒ほど、バーが先に進んでいた。今は次の順で決める：
//     1) 録画の初めの、止まっている譜面の1小節目の線（findChartStart）
//     2) いつも同じ所に出ている、再生位置の線（実線・点線。detectStaticOverlayBands）
//     3) 画面の形から決まる高さ（playLineRatio）
// ---------------------------------------------------------
// 画面の部品は 1920×1080 を基準に、狭い方に合わせて大きさが決まっている。iPhone（2796×1290）と iPad（2388×1668・2360×1640）の
// 画面で測った高さを通る式（上からの割合）。形が分からない時（画像だけを開いた時）は、その間の値
function playLineRatio(rawW, rawH) {
  const units = rawW > 0 && rawH > 0 ? clamp(1920 * rawH / rawW, 1080, 1500) : 1180;
  return 0.7943 + 35.9 / units;
}

// 横に縮めて読み出した画面（幅 w・高さ rows の RGBA）から、譜面の横線を下から順に探す
//   上下 k px の所より明るい所だけを数える（ノーツ・レーンの縦線・背景の絵は、上下も同じ明るさなので残らない）
function findGridLines(px, w, rows, k) {
  const lum = new Uint8Array(w * rows);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    const r = px[p], g = px[p + 1], b = px[p + 2];
    lum[i] = r > g ? (r > b ? r : b) : (g > b ? g : b);
  }
  const power = new Float32Array(rows), cover = new Float32Array(rows);
  for (let y = k; y < rows - k; y++) {
    let n = 0, sum = 0;
    for (let i = y * w, end = i + w, up = i - k * w, down = i + k * w; i < end; i++, up++, down++) {
      const d = lum[i] - (lum[up] > lum[down] ? lum[up] : lum[down]);
      if (d >= 10) { n++; sum += d; }
    }
    cover[y] = n / w;
    power[y] = sum / w;
  }
  const lines = [];
  for (let y = rows - k - 1; y >= k; y--) {
    if (cover[y] < 0.15) continue;
    // 続いている行の中で一番強い所を、1本の線とする
    let a = y;
    while (a - 1 >= k && cover[a - 1] >= 0.15) a--;
    let best = y;
    for (let q = a; q <= y; q++) if (power[q] > power[best]) best = q;
    let s = 0, sy = 0;
    for (let q = Math.max(a, best - k); q <= Math.min(y, best + k); q++) {
      if (power[q] < power[best] * 0.3) continue;
      s += power[q];
      sy += power[q] * q;
    }
    const each = power[best] / cover[best];   // 線の所だけの明るさ
    if (cover[best] >= 0.22 || each >= 50) lines.push({ y: sy / s, cover: cover[best], each });
    y = a;
  }
  return { lines, lum };
}

// 曲の頭の形（一番下の線より下に、線もノーツも無い）なら、その線の高さと線の間隔を返す
//   note：ノーツの高さの半分より少し長い分（線の上に置かれたノーツの下半分は、あってもよい）
function readChartHead(px, w, rows, k, note) {
  const { lines, lum } = findGridLines(px, w, rows, k);
  const head = lines[0];
  if (!head || head.each < 40) return null;
  const from = Math.ceil(head.y + note);
  const at = lines.map((l) => l.y);
  if (rows - from < note * 0.8) return { y: head.y, lines: at, low: true };
  let odd = 0;
  for (let x = 0; x < w; x++) {
    let lo = 255, hi = 0;
    for (let y = from; y < rows; y += 2) {
      const v = lum[y * w + x];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo > 45) odd++;
  }
  if (odd > w * 0.15) return null;
  return { y: head.y, lines: at, low: false };
}
// 線の間隔（見えていなければ 0）。途中の線がノーツで隠れていることがあるので、一番狭い間隔に近い物だけで平均する
//   skip：いつも同じ所に出ている線（再生位置の線）の高さ。譜面の線ではないので除く
function gridGap(at, skip = -1) {
  const use = skip >= 0 ? at.filter((y) => Math.abs(y - skip) > 3) : at;
  const d = [];
  for (let i = 1; i < use.length; i++) d.push(use[i - 1] - use[i]);
  if (!d.length) return 0;
  const min = Math.min(...d), near = d.filter((v) => v <= min * 1.12);
  return near.reduce((p, v) => p + v, 0) / near.length;
}

// 録画の初めを1コマずつ見て、再生が始まる直前（止まっている最後のコマ）を探す
//   ・再生を押すと、譜面の拡大率が変わってから流れ始める録画がある。初めのコマをそのまま土台にすると、拡大率の違う譜面が下に入り、
//     つなぎ目でノーツが切れて二重に写っていた（1小節目の初めで、バーもずれる）。流れ始める直前から作れば、そうならない
//   ・返す物：lineY（今の位置の高さ・画面の上から px）、from（ここから作る。null なら初めから）、
//     shift（そのコマまでに流れていた分・px）、restTo（止まっていた最後の時刻）、first（最初のコマの時刻）
async function findChartStart(source, geo, tFrom, tTo, shouldStop) {
  const h = geo.h;
  const top = Math.round(h * 0.5), rows = Math.round(h * 0.965) - top;
  const k = Math.max(3, Math.round(h * 0.0065)), note = h * 0.042;
  const slim = Object.assign({}, geo, { cropW: 128 });   // 横の線を探すだけなので、横は縮めて読む（速い）
  const work = createWorkCanvas(slim.cropW, rows, true);
  const seek = source.kind === "seek";
  let first = null, done = false;
  let rest = null;            // 止まっている線 { sum（高さの合計）, n（コマの数）, t（最後のコマの時刻）, gap（線の間隔） }
  let after = [];             // 止まっていた後のコマ
  const still = 1.5 * Math.max(1, h / 1080);
  const onFrame = async (frame, t) => {
    if (done) return;
    if (first === null) first = t;
    drawFrameRows(work.ctx, frame, slim, top);
    const s = readChartHead(work.ctx.getImageData(0, 0, slim.cropW, rows).data, slim.cropW, rows, k, note);
    const y = s ? s.y + top + 0.5 : null;
    if (s && !s.low && y > h * 0.74 && y < h * 0.9 && (!rest || (rest.n < 3 && !after.length && Math.abs(y - rest.sum / rest.n) > still))) {
      rest = { sum: y, n: 1, t, gap: gridGap(s.lines) };
      after = [];
    } else if (rest && s && Math.abs(y - rest.sum / rest.n) <= still) {
      rest.sum += y;
      rest.n++;
      rest.t = t;
      rest.gap = gridGap(s.lines) || rest.gap;
      after = [];
    } else if (rest) {
      after.push({ t, y, gap: s ? gridGap(s.lines, rest.sum / rest.n - top - 0.5) : 0 });
      if (rest.n < 3) rest = null;
      else {
        const line = rest.sum / rest.n;
        const down = after.some((a) => a.y !== null && a.y > line + 2);
        if (down && after.length >= 5 && t - rest.t > 0.07) done = true;
        else if (t - rest.t > 1.5) done = true;
      }
    }
    if (t - first > (rest ? 90 : seek ? 2 : 3)) done = true;
  };
  try {
    await source.forEachFrame(tFrom, tTo, onFrame, () => shouldStop() || done, null, () => (rest && !after.length ? 1 / 15 : 1 / 30));
  } finally {
    work.canvas.width = 0;
  }
  if (!rest || rest.n < 3) return null;
  const lineY = rest.sum / rest.n;
  // 下にもう1本線があるはずの間があいている（＝ここが譜面の頭）か、画面の形から決まる高さと合っている時だけ使う
  const sure = rest.gap > 0 && h * 0.965 - lineY > rest.gap * 1.15;
  if (!sure && Math.abs(lineY - h * playLineRatio(geo.rawW, geo.rawH)) > h * 0.015) return null;
  const found = { lineY, first, restTo: rest.t, from: null, shift: 0 };
  if (!after.some((a) => a.y !== null && a.y > lineY + 2)) return found;
  found.from = rest.t;
  // 流れ始めるのと同時に拡大率が変わった時は、変わった後の最初のコマから作る
  const gaps = after.map((a) => a.gap).filter((g) => g > 0).sort((a, b) => a - b);
  const gap = gaps.length ? gaps[gaps.length >> 1] : 0;
  if (gap && rest.gap && Math.abs(gap / rest.gap - 1) > 0.04) {
    const a = after.find((a) => a.y !== null && a.y > lineY && a.y < h * 0.93 && Math.abs(a.gap / gap - 1) < 0.03);
    if (a) {
      found.from = a.t;
      found.shift = a.y - lineY;
    }
  }
  return found;
}

// ---------------------------------------------------------
// 9-6. 合成エンジン本体
//   各フレームの「切り出し基準ライン」がマスター上のどこに当たるか（C）を実移動量で積み上げ、
//   前後2フレームの間の行を、上下のフレームからクロスフェードしながら埋めていく
// ---------------------------------------------------------
// ★ v85 追加: 静止背景の中の「横いっぱいに明るい細い帯」（エディタの判定ラインなど、いつも同じ位置に描かれる線）を探す
//   黒背景化は静止背景と同じ色の画素を消すため、この線の下を通るノーツは、譜面の最初（最初の画面をそのまま使う所）で
//   線の形に欠けていた。見つけた帯は上下の行から補って埋める。いちばん強い帯は、再生位置バーの基準（判定ライン）にも使う
function detectStaticOverlayBands(bg, cropW, h, fromY) {
  if (!bg || cropW < 8) return [];
  const cov = new Float32Array(h);
  const lum = new Float32Array(h);
  for (let y = Math.max(0, fromY); y < h; y++) {
    let n = 0, s = 0;
    const o = y * cropW * 3;
    for (let x = 0; x < cropW; x++) {
      const j = o + x * 3;
      const m = bg[j] > bg[j + 1] ? (bg[j] > bg[j + 2] ? bg[j] : bg[j + 2]) : (bg[j + 1] > bg[j + 2] ? bg[j + 1] : bg[j + 2]);
      s += m;
      if (m >= 70) n++;
    }
    cov[y] = n / cropW;
    lum[y] = s / cropW;
  }
  const maxThick = Math.max(4, Math.round(h * 0.03));
  const bands = dottedOverlayBands(bg, cropW, h, Math.max(0, fromY)); // ★ v118: 点線（譜面メーカーの再生位置の線）
  let y = Math.max(0, fromY);
  while (y < h) {
    if (cov[y] < 0.6) { y++; continue; }
    let y0 = y, y1 = y;
    while (y1 + 1 < h && cov[y1 + 1] >= 0.6) y1++;
    // ぼかし（光彩）の端も入れる
    while (y0 - 1 >= fromY && cov[y0 - 1] >= 0.2) y0--;
    while (y1 + 1 < h && cov[y1 + 1] >= 0.2) y1++;
    y = y1 + 1;
    y0 = Math.max(fromY, y0 - 1);
    y1 = Math.min(h - 1, y1 + 1);
    if (y1 - y0 + 1 > maxThick) continue; // 太い物（画面下の操作パネルなど）は線ではない
    const above = y0 - 3 >= fromY ? lum[y0 - 3] : 0;
    const below = y1 + 3 < h ? lum[y1 + 3] : 0;
    let peak = 0;
    for (let k = y0; k <= y1; k++) if (lum[k] > peak) peak = lum[k];
    if (peak - Math.max(above, below) < 40) continue; // まわりと同じ明るさなら線ではない
    if (bands.some((d) => d.dotted && d.y0 <= y1 && d.y1 >= y0)) continue;
    let cs = 0, cn = 0;
    for (let k = y0; k <= y1; k++) if (cov[k] >= 0.6) { cs += k; cn++; }
    bands.push({ y0, y1, center: cn ? cs / cn : (y0 + y1) / 2, strength: peak - Math.max(above, below) });
  }
  return bands;
}
// ★ v118 追加: 点々が横に並んだ細い線（すき間があるので、上の探し方では見つからない）
function dottedOverlayBands(bg, cropW, h, fromY) {
  const k = Math.max(4, Math.round(h * 0.0065));
  const at = (x, y) => {
    const j = (y * cropW + x) * 3;
    return Math.max(bg[j], bg[j + 1], bg[j + 2]);
  };
  const hit = new Float32Array(h), runs = new Float32Array(h), power = new Float32Array(h);
  for (let y = fromY + k; y < h - k; y++) {
    let n = 0, r = 0, s = 0, on = false;
    for (let x = 0; x < cropW; x++) {
      const d = at(x, y) - Math.max(at(x, y - k), at(x, y + k));
      const now = d >= 30;
      if (now) { n++; s += d; if (!on) r++; }
      on = now;
    }
    hit[y] = n / cropW;
    runs[y] = r;
    power[y] = n ? s / n : 0;
  }
  const out = [];
  for (let y = fromY + k; y < h - k; y++) {
    if (hit[y] < 0.2 || runs[y] < 16) continue;
    let y1 = y;
    while (y1 + 1 < h - k && hit[y1 + 1] >= 0.2 && runs[y1 + 1] >= 16) y1++;
    if (y1 - y + 1 <= k + 1) {
      let w = 0, wy = 0, top = 0;
      for (let q = y; q <= y1; q++) { const m = hit[q] * power[q]; w += m; wy += m * q; top = Math.max(top, power[q]); }
      out.push({ y0: Math.max(fromY, y - 1), y1: Math.min(h - 1, y1 + 1), center: wy / w, strength: top, dotted: true });
    }
    y = y1;
  }
  return out;
}

async function captureChartMasterFromSource(source, geo, opts, hooks) {
  const { cropW, h, capY, topSafeY } = geo;
  const shouldStop = hooks.shouldStop;

  // 0) ★ v118: 再生が始まる所と、今の位置の高さ（分からなくても、そのまま進む）
  if (hooks.onPhase) hooks.onPhase("bg", 0);
  let head = null;
  try {
    head = await findChartStart(source, geo, opts.tStart, opts.tEnd, shouldStop);
  } catch (err) {
    if (err && (err.outOfMemory || err.decoderStalled)) throw err;
  }
  if (shouldStop()) return null;
  // 流れている所が残らなくなるほど後ろなら、使わない
  const cutTo = head && head.from !== null && opts.tEnd - head.from > 1 ? head : null;
  const readFrom = cutTo ? cutTo.from : opts.tStart;

  // 1) 静止背景モデル
  const lookForBackground = (from) => buildStaticBackgroundModel(from, geo, Math.max(opts.bgFrom, readFrom), opts.bgTo, shouldStop,
    (r) => { if (hooks.onPhase) hooks.onPhase("bg", r); });
  let bgModel = null;
  try {
    bgModel = await lookForBackground(source);
  } catch (err) {
    // ★ v117: 背景を調べている間に止まった時は、もう一度。それでもだめなら、背景だけは動画の再生機能で調べる
    //   反応しなくなった時（decoderStalled）は、この読み方はあきらめる（呼び出し元が、初めからシーク方式で作る）
    if ((err && (err.outOfMemory || err.decoderStalled)) || source.kind === "seek" || !hooks.seekReader) throw err;
    try {
      bgModel = await lookForBackground(source);
    } catch (err2) {
      if (err2 && err2.outOfMemory) throw err2;
      bgModel = await lookForBackground(hooks.seekReader());
    }
  }
  if (shouldStop()) return null;

  const useMask = Boolean(opts.blackBg && bgModel);
  const fp = opts.filterParams;
  const t0 = fp.t0;
  const invTw = fp.invTw;
  const lineGain = useMask ? fp.lineGain : 1;
  const lane = useMask ? extractStaticVerticalLines(bgModel, cropW, 0, cropW, h, topSafeY, fp.lineGain) : null;
  // ★ v85: 最初の画面の切り出しラインより下にある、静止した横線（判定ラインなど）
  const overlayBands = bgModel ? detectStaticOverlayBands(bgModel, cropW, h, capY + 1) : [];
  // ★ v118: 今の位置の高さ。1小節目の線 → いつも出ている線（ありそうな高さの物だけ） → 画面の形、の順で決める
  const lineByShape = h * playLineRatio(geo.rawW, geo.rawH);
  const judgeBand = overlayBands.filter((b) => b.center > h * 0.74 && b.center < h * 0.93)
    .reduce((a, b) => (!a || b.strength > a.strength ? b : a), null);
  const lineY = head ? head.lineY : judgeBand ? judgeBand.center + 0.5 : lineByShape;

  // 2) 照合・合成の準備
  const isSeek = source.kind === "seek";
  const fps = source.fps > 1 ? source.fps : 60;
  const speedHint = Math.max(1, opts.speedHintPxPerSec);
  const seekStepSec = Math.min(0.2, Math.max(1 / 60, (0.4 * h * 0.12) / speedHint));
  const frameInterval = isSeek ? seekStepSec : 1 / fps;
  // 曲ごとにスクロール速度が違うため、設定値ではなく動画から測った速度を予測の出発点にする
  // （出発点がずれていると、ノーツの無い前奏で「線1本ずれ」の位置を選んで譜面が伸び縮みしていた）
  if (hooks.onPhase) hooks.onPhase("speed", 0);
  let probe = null;
  try {
    probe = await probeScrollPerFrame(source, geo, bgModel, readFrom, opts.tEnd, speedHint * frameInterval, shouldStop,
      (r) => { if (hooks.onPhase) hooks.onPhase("speed", r); }, isSeek ? seekStepSec : 0);
  } catch (err) {
    // 速さを測っている間に止まった時は、測らずに進める（本番の読み取りで止まれば、そこから読み直す）
    if (err && err.outOfMemory) throw err;
    probe = null;
  }
  if (shouldStop()) return null;
  const probed = probe && probe.perFrame;

  // 照合に使う帯。読み方を替えて1コマの間隔が変わった時は、作り直す
  let tracker, dMax, bandTop, bandBot, bandH;
  let bandWork = null;
  let prevBand = null;
  let curBand = null;
  let useGpu = true;
  const setupTracking = (perFrame, seeds) => {
    tracker = new ScrollRegistrationTracker(geo, bgModel, perFrame);
    tracker.seedSpeed(perFrame, seeds);
    if (probe) {
      tracker.ignoredStrips = probe.ignoredStrips;
      tracker.widthScale = probe.widthScale;
    }
    dMax = tracker.dMax;
    bandTop = Math.max(0, Math.min(tracker.fTop, capY - dMax - 2));
    bandBot = Math.min(h, Math.max(tracker.fBot, capY + dMax + 2));
    bandH = bandBot - bandTop;
    if (bandWork) bandWork.canvas.width = 0;
    bandWork = createWorkCanvas(cropW, bandH, useGpu);
    prevBand = null;
    curBand = null;
  };
  setupTracking(probed || speedHint * frameInterval, probed ? 3 : 1);
  let fullWork = createWorkCanvas(cropW, h, useGpu);
  const thumbWork = createWorkCanvas(96, 54, true);
  if (hooks.onPlan) hooks.onPlan(cropW, h + (opts.tEnd - readFrom) * (probed ? probed * fps : speedHint));

  // ★ v117: 描いた物を読み出す。端末の都合で描画部品が失われる（何も描けず、透明のまま返る）ことがあるので、その時は作り直して描き直す
  const readRows = (kind, frame, rowTop, rows) => {
    for (let tries = 0; ; tries++) {
      const work = kind === "band" ? bandWork : fullWork;
      drawFrameRows(work.ctx, frame, geo, rowTop);
      const data = work.ctx.getImageData(0, 0, cropW, rows).data;
      const lost = typeof work.ctx.isContextLost === "function" && work.ctx.isContextLost();
      if (tries >= 1 || (!lost && data[3] === 255)) return data;
      useGpu = false;
      const fresh = createWorkCanvas(cropW, rows, false);
      if (kind === "band") bandWork = fresh;
      else fullWork = fresh;
    }
  };

  const writer = new ChartMasterWriter(cropW, hooks.onChunk || null);
  const timeToYMap = [];
  const stats = { frames: 0, freeze: 0, predicted: 0, motion: 0, stuck: 0, ignoredStrips: probe ? probe.ignoredStrips.filter(Boolean).length : 0 };
  let motionDist = 0;   // 実際に動いていたフレームの移動量の合計と、その時間の合計（実測速度の表示用）
  let motionTime = 0;
  const speedNow = () => (motionTime > 0.2 ? motionDist / motionTime : probed ? probed * fps : speedHint);

  let C = 0;          // 現在フレームの切り出しラインが当たるマスター上の位置（下からのpx）
  let yFill = 0;      // 次に書き込むマスター行
  let firstTime = null;
  let lastTime = null;
  let lastFrameClone = null;
  let lastProgressWall = 0;
  let lastYieldWall = performance.now();

  const bgRowOff = (y) => y * cropW * 3;
  const rowA = new Float32Array(cropW * 3);
  const rowB = new Float32Array(cropW * 3);

  // band（rowTop 行目から始まる RGBA）の yIdx 行目（小数可）を補間で取り出し、黒背景化する
  const sampleRow = (band, rowTop, yIdx, out) => {
    const bandRows = band.length / (cropW * 4);
    let r0 = Math.floor(yIdx);
    let f = yIdx - r0;
    if (r0 < rowTop) { r0 = rowTop; f = 0; }
    let r1 = r0 + 1;
    if (r1 > rowTop + bandRows - 1) { r1 = r0; f = 0; }
    const ia0 = (r0 - rowTop) * cropW * 4;
    const ia1 = (r1 - rowTop) * cropW * 4;
    const ja0 = bgRowOff(r0), ja1 = bgRowOff(r1);
    for (let x = 0; x < cropW; x++) {
      const i0 = ia0 + x * 4, i1 = ia1 + x * 4;
      let r = band[i0] + (band[i1] - band[i0]) * f;
      let g = band[i0 + 1] + (band[i1 + 1] - band[i0 + 1]) * f;
      let b = band[i0 + 2] + (band[i1 + 2] - band[i0 + 2]) * f;
      if (useMask) {
        const j0 = ja0 + x * 3, j1 = ja1 + x * 3;
        const br = bgModel[j0] + (bgModel[j1] - bgModel[j0]) * f;
        const bgc = bgModel[j0 + 1] + (bgModel[j1 + 1] - bgModel[j0 + 1]) * f;
        const bb = bgModel[j0 + 2] + (bgModel[j1 + 2] - bgModel[j0 + 2]) * f;
        const dr = r - br, dg = g - bgc, db = b - bb;
        const dm = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
        let a = (dm - t0) * invTw;
        a = a < 0 ? 0 : (a > 1 ? 1 : a);
        r *= a;
        g *= a;
        b *= a;
      }
      const o = x * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
    }
  };

  const writeBlendedRow = (Y, w) => {
    const off = writer.row(Y);
    const data = writer.data;
    for (let x = 0; x < cropW; x++) {
      const o = x * 3;
      let r = rowA[o] + (rowB[o] - rowA[o]) * w;
      let g = rowA[o + 1] + (rowB[o + 1] - rowA[o + 1]) * w;
      let b = rowA[o + 2] + (rowB[o + 2] - rowA[o + 2]) * w;
      if (lineGain !== 1) {
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (mx > 0 && mx - mn < 40) {
          r *= lineGain;
          g *= lineGain;
          b *= lineGain;
        }
      }
      if (lane) {
        if (lane[o] > r) r = lane[o];
        if (lane[o + 1] > g) g = lane[o + 1];
        if (lane[o + 2] > b) b = lane[o + 2];
      }
      const p = off + x * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
    }
  };

  // 2枚のフレームの間（Cprev〜Cnow）を、上下のフレームをクロスフェードしながら埋める
  const fillBetween = (Cprev, Cnow) => {
    const span = Cnow - Cprev;
    while (yFill + 0.5 <= Cnow) {
      const Yc = yFill + 0.5;
      const w = span > 1e-6 ? Math.max(0, Math.min(1, (Yc - Cprev) / span)) : 1;
      const yPrev = capY - (Yc - Cprev) - 0.5;
      const yCur = capY - (Yc - Cnow) - 0.5;
      const prevOk = prevBand && yPrev >= bandTop;
      if (prevOk) sampleRow(prevBand, bandTop, yPrev, rowA);
      sampleRow(curBand, bandTop, Math.min(bandBot - 1, yCur), rowB);
      if (!prevOk) rowA.set(rowB);
      writeBlendedRow(yFill, prevOk ? w : 1);
      yFill++;
    }
  };

  let sawPicture = false;     // 絵のあるコマを一度でも読めた
  let acceptBlank = false;    // 動画の画面でも真っ黒なら、録画がそうなっているとみなして進める
  let stopReason = "";
  let stopTime = 0;
  let resync = false;         // 読み直しの最初の1コマ（止まった所と同じコマ）を、照合の相手として覚え直す
  let stepInterval = frameInterval;

  const onFrame = async (frame, t) => {
    if (shouldStop() || stopReason) return;
    curBand = readRows("band", frame, bandTop, bandH);
    if (!looksBlank(curBand)) sawPicture = true;
    else if (sawPicture && !acceptBlank) {
      stopReason = "blank";
      stopTime = t;
      return;
    }
    stats.frames++;
    tracker.computeFeatures(curBand, bandTop);

    if (resync && firstTime !== null) {
      resync = false;
      const gap = t - lastTime;
      if (gap < -0.0015) C += speedNow() * gap; // 1つ前のコマから始まった時は、その分だけ位置を戻して数え直す（書いた所はそのまま）
      if (gap > stepInterval * 1.6) {
        // 止まった所のコマが読めず、少し先から始まった時：その間に流れた分を、今のコマの切り出しラインの下から写す
        const Cprev = C;
        C += Math.min(dMax, speedNow() * gap);
        prevBand = null;
        fillBetween(Cprev, C);
        timeToYMap.push({ time: t, bottomY: C });
      }
      tracker.commit();
      prevBand = curBand;
      lastTime = Math.max(lastTime, t);
      return;
    }

    if (firstTime === null) {
      // 最初のフレーム：切り出しラインより下（画面下部）をそのまま土台として書き込む
      firstTime = t;
      const full = readRows("full", frame, 0, h);
      C = h - capY;
      // ★ v85: いったん別の場所に書いて、判定ラインなどの静止した横線で消えた行を上下の行から補ってから書き込む
      const rowBytes = cropW * 4;
      const base = new Uint8ClampedArray(C * rowBytes);
      for (let Y = 0; Y < C; Y++) {
        const y = h - 1 - Y;
        if (useMask) {
          maskRowAgainstBackground(full, y * rowBytes, bgModel, bgRowOff(y), cropW, fp, lane, base, Y * rowBytes);
        } else {
          base.set(full.subarray(y * rowBytes, (y + 1) * rowBytes), Y * rowBytes);
        }
      }
      if (useMask) {
        for (const band of overlayBands) {
          const yLo = h - 1 - band.y1, yHi = h - 1 - band.y0; // マスター上の行（下から）
          const ya = yLo - 1, yb = yHi + 1;
          const hasA = ya >= 0, hasB = yb < C;
          if (!hasA && !hasB) continue;
          // ★ v118: 曲の頭で止まっている画面では、この線と1小節目の線が重なっている。ノーツの無い所は、消さずに小節の線として残す
          const onHead = Boolean(head) && !head.shift && Math.abs(band.center + 0.5 - head.lineY) <= 3;
          for (let Y = Math.max(0, yLo); Y <= Math.min(C - 1, yHi); Y++) {
            const w = hasA && hasB ? (Y - ya) / (yb - ya) : (hasB ? 1 : 0);
            const oa = (hasA ? ya : yb) * rowBytes, ob = (hasB ? yb : ya) * rowBytes, o = Y * rowBytes;
            const src = (h - 1 - Y) * rowBytes, near = bgRowOff(clamp(band.y0 - 3, 0, h - 1));
            for (let i = 0; i < rowBytes; i += 4) {
              for (let c = 0; c < 4; c++) base[o + i + c] = base[oa + i + c] + (base[ob + i + c] - base[oa + i + c]) * w;
              if (!onHead || Math.max(base[o + i], base[o + i + 1], base[o + i + 2]) > 60) continue;
              const lit = Math.max(full[src + i], full[src + i + 1], full[src + i + 2]);
              const j = near + (i >> 2) * 3;
              const a = clamp((lit - Math.max(bgModel[j], bgModel[j + 1], bgModel[j + 2]) - t0) * invTw, 0, 1);
              for (let c = 0; c < 3; c++) base[o + i + c] = Math.max(base[o + i + c], lit * a);
            }
          }
        }
      }
      for (let Y = 0; Y < C; Y++) {
        const off = writer.row(Y);
        writer.data.set(base.subarray(Y * rowBytes, (Y + 1) * rowBytes), off);
      }
      yFill = C;
      if (cutTo && cutTo.first < t) {
        // ★ v118: 流れ始めるまでの間、バーは1小節目の線の上で止まっている
        timeToYMap.push({ time: cutTo.first, bottomY: C - cutTo.shift });
        if (cutTo.restTo > cutTo.first && cutTo.restTo < t) timeToYMap.push({ time: cutTo.restTo, bottomY: C - cutTo.shift });
      }
      timeToYMap.push({ time: t, bottomY: C });
      // 動画の頭から作るのに、最初の画面ですでに譜面が途中まで進んでいないかを確認する
      if (bgModel && !head && opts.tStart < 0.5) stats.startsMidChart = detectMidChartStart(full, bgModel, geo, t0);
    } else {
      // 照合窓に手掛かりが無いときだけ、画面全体（タイマー表示など）が前フレームから変化したかを確認する
      const wholeFrameStatic = () => {
        if (!lastFrameClone || !(typeof VideoFrame !== "undefined" && frame instanceof VideoFrame)) return null;
        thumbWork.ctx.drawImage(lastFrameClone, 0, 0, 96, 54);
        const a = thumbWork.ctx.getImageData(0, 0, 96, 54).data.slice();
        thumbWork.ctx.drawImage(frame, 0, 0, 96, 54);
        const b = thumbWork.ctx.getImageData(0, 0, 96, 54).data;
        let maxDiff = 0;
        for (let i = 0; i < a.length; i += 4) {
          const q = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
          if (q > maxDiff) maxDiff = q;
        }
        return maxDiff <= 9;
      };
      const reg = tracker.register(wholeFrameStatic);
      let d = reg.d;
      if (!(d >= 0)) d = 0;
      if (d > dMax) d = dMax;
      if (reg.status === "motion") {
        stats.motion++;
        if (t - lastTime > 1e-4) {
          motionDist += d;
          motionTime += t - lastTime;
        }
      } else if (reg.status === "freeze") {
        stats.freeze++;
        if (reg.stuck) stats.stuck++;
      } else {
        stats.predicted++;
      }
      if (d > 0) {
        const Cprev = C;
        C += d;
        fillBetween(Cprev, C);
      }
      timeToYMap.push({ time: t, bottomY: C });
    }
    tracker.commit();
    prevBand = curBand;
    lastTime = t;

    if (typeof VideoFrame !== "undefined" && frame instanceof VideoFrame) {
      if (lastFrameClone) lastFrameClone.close();
      lastFrameClone = frame.clone();
    }

    const now = performance.now();
    if (hooks.onProgress && (now - lastProgressWall > 150)) {
      lastProgressWall = now;
      hooks.onProgress(t, stats, tracker.dExp);
      if (hooks.onPlan && t - firstTime > 4) hooks.onPlan(cropW, C + (capY - topSafeY) + speedNow() * Math.max(0, opts.tEnd - t));
    }
    if (now - lastYieldWall > 30) {
      lastYieldWall = now;
      await yieldToEventLoop();
    }
  };

  const cleanupWork = () => {
    if (lastFrameClone) {
      lastFrameClone.close();
      lastFrameClone = null;
    }
    bandWork.canvas.width = 0;
    fullWork.canvas.width = 0;
    thumbWork.canvas.width = 0;
  };

  // ★ v117: 最後まで読めたかを確かめ、途中で止まっていたら、止まった所から読み直す
  //   （以前は、エラーが出ずに止まると、できた所までの短い画像のまま「作成しました」になっていた）
  let reader = source;
  let from = readFrom;
  try {
    for (;;) {
      stopReason = "";
      const before = lastTime;
      let failure = null;
      try {
        await reader.forEachFrame(from, opts.tEnd, onFrame, () => shouldStop() || Boolean(stopReason), null, () => seekStepSec);
      } catch (err) {
        if (err && err.outOfMemory) throw err;
        failure = err || new Error("動画を読み取れませんでした");
      }
      if (shouldStop()) break;
      const info = {
        reader, failure, reason: stopReason, stopTime, time: lastTime, short: null,
        advanced: lastTime === null ? 0 : lastTime - (before === null ? readFrom : before)
      };
      const answer = hooks.nextReader ? await hooks.nextReader(info) : null;
      if (shouldStop()) break;
      if (!answer) {
        // 最後まで読めたか、もう読み方が無い。1コマも読めていなければ失敗、読めていればそこまでを使う
        if (failure && firstTime === null) throw failure;
        stats.short = info.short;
        break;
      }
      const next = answer.reader;
      stats.restarts = (stats.restarts || 0) + 1;
      if (answer.acceptBlank) acceptBlank = true;
      const interval = next.kind === "seek" ? seekStepSec : 1 / (next.fps > 1 ? next.fps : 60);
      if (firstTime !== null) {
        if (Math.abs(interval - stepInterval) > stepInterval * 0.2) setupTracking(Math.max(1, speedNow() * interval), 3);
        else {
          tracker.hasPrev = false;
          prevBand = null;
        }
        resync = true;
        from = lastTime + (next.kind === "seek" ? 0.0005 : 0);
      } else if (Math.abs(interval - stepInterval) > stepInterval * 0.2) {
        setupTracking(speedNow() * interval, 1);
      }
      stepInterval = interval;
      reader = next;
    }
  } catch (err) {
    cleanupWork();
    writer.release();
    throw err;
  }

  if (shouldStop() || firstTime === null) {
    cleanupWork();
    writer.release();
    return null;
  }

  // 3) 最後のフレーム：切り出しラインより上（画面上部）を書き込む
  let chunks;
  try {
    // 最後に読んだのがシーク方式なら、動画の画面がそのまま最後のコマ（読み直しで切り替えた時も）
    const lastSrc = reader.kind === "seek" ? reader.video : lastFrameClone;
    const capEnd = C + (capY - topSafeY);
    if (lastSrc) {
      if (reader.kind === "seek") await reader.seekTo(lastTime + 0.0005, shouldStop); // 確かめるために動かした後かもしれないので、戻す
      const full = readRows("full", lastSrc, 0, h);
      while (yFill + 0.5 <= capEnd) {
        const Yc = yFill + 0.5;
        const yIdx = capY - (Yc - C) - 0.5;
        sampleRow(full, 0, Math.max(topSafeY, yIdx), rowB);
        rowA.set(rowB);
        writeBlendedRow(yFill, 1);
        yFill++;
      }
    }
    chunks = writer.finish();
  } catch (err) {
    cleanupWork();
    writer.release();
    throw err;
  }
  cleanupWork();

  const totalHeight = Math.max(100, yFill);
  const pxPerSec = motionTime > 0 ? motionDist / motionTime : tracker.dExp / frameInterval;
  stats.measuredSpeedPct = (pxPerSec / h) * 100;
  stats.play = { lineY, by: head ? "head" : judgeBand ? "line" : "shape", from: readFrom, shift: cutTo ? cutTo.shift : 0 };
  // 動画の長さの割に譜面の動きをほとんど測れなかった（動画の向きを正しく読めていない・譜面が流れていない録画など）
  stats.motionDist = motionDist;
  stats.noScroll = lastTime - firstTime >= NO_SCROLL_MIN_SEC && (motionDist < h || stats.motion < stats.stuck * 0.1);

  return {
    hasData: true,
    cropW,
    totalHeight,
    bottomBaseH: h - capY,
    topCapH: Math.max(0, totalHeight - Math.round(C)),
    chunks,
    tStart: timeToYMap[0].time,
    tEnd: lastTime,
    timeToYMap,
    frameH: h,
    originX: geo.srcX1 * (cropW / geo.srcCropW), // ★ v117: 切り出した左端が、動画の左から何 px か（作り直した時に書き込みを移すため）
    captureY: capY,
    judgeShift: Math.max(1, Math.round(lineY - capY)), // ★ v85: 切り出しラインから、今の位置の高さまで（px）★ v118: 必ず入る（0 は「分からない」）
    fps,
    engine: reader.kind,
    stats
  };
}

// ---------------------------------------------------------
// 9-7. 途中で止まった時に、次の読み方を決める ★ v117 追加
//   止まり方は端末・動画によっていろいろある（エラーも出さずにコマが出てこなくなる・真っ黒なコマになる・反応しなくなる）。
//   どれでも、できた所までは残したまま、次の順で続きを読む：
//     同じ読み方でもう一度 → ブラウザの中の計算だけのデコード → 動画の再生機能（シーク方式） → 新しく開いた動画でシーク方式
// ---------------------------------------------------------
function makeReaderPlan(vidElem, vidItem, geo, opts, job, onSwitch) {
  const stop = () => job.cancelled;
  const used = { again: 0, once: false, soft: false, fresh: false };
  let freshElem = null;

  // 動画の画面の、切り出す範囲を小さく写す（録画のその時刻に、本当は何が写っているかを見る）
  const look = createWorkCanvas(96, 54, false);
  const grab = async (elem, t) => {
    const r = await new SeekFrameSource(elem).seekTo(t, stop);
    if (!r.ok || stop()) return null;
    const fx = elem.videoWidth / geo.rawW;
    look.ctx.drawImage(elem, geo.srcX1 * fx, 0, geo.srcCropW * fx, elem.videoHeight, 0, 0, 96, 54);
    return look.ctx.getImageData(0, 0, 96, 54).data;
  };
  // time より後に、違う絵が写っているか（録画の最後に画面が止まったままの動画は、そこで終わりでよい）
  const hasMore = async (elem, time, end) => {
    const base = await grab(elem, time + 0.01);
    if (!base) return false;
    for (const f of [0.15, 0.4, 0.65, 0.92]) {
      const d = await grab(elem, time + (end - time) * f);
      if (!d) continue;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - base[i]) + Math.abs(d[i + 1] - base[i + 1]) + Math.abs(d[i + 2] - base[i + 2]) > 40) n++;
      if (n > 30) return true;
    }
    return false;
  };
  const isPlain = async (elem, t) => {
    const d = await grab(elem, t);
    if (!d) return false;
    let lo = 765, hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] + d[i + 1] + d[i + 2];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo <= 24;
  };

  const next = async (info) => {
    const { reader, time, failure, reason, advanced } = info;
    const end = opts.tEnd;
    if (!failure && !reason && time !== null) {
      if (reader.kind === "webcodecs") {
        const lack = reader.lastFrameTime(end) - time;
        if (lack <= 2.5 / (reader.fps > 1 ? reader.fps : 60) + 0.02) {
          // ファイルから見つけたコマは全部読めた。動画の長さと大きく違う時だけ、残りに続きが写っていないかを見る
          if (end - time <= 1 || !(await hasMore(vidElem, time, end))) return null;
          return toSeek();
        }
      } else if (end - time <= 0.6 || !(await hasMore(reader.video, time, end))) return null;
    }
    if (reason === "blank" && (await isPlain(reader.kind === "seek" ? reader.video : vidElem, info.stopTime + 0.0005))) return { reader, acceptBlank: true };

    if (reader.kind === "webcodecs") {
      if (advanced >= 1 && used.again < 8) {
        used.again++;
        return { reader };
      }
      if (!used.once && !(failure && failure.decoderStalled)) {
        used.once = true;
        return { reader };
      }
      if (!used.soft) {
        used.soft = true;
        const soft = await reader.softwareVariant();
        if (soft) return { reader: soft };
      }
      return toSeek();
    }
    if (!used.fresh) {
      used.fresh = true;
      const url = vidElem.currentSrc || vidElem.src;
      if (url) {
        freshElem = document.createElement("video");
        freshElem.playsInline = true;
        freshElem.muted = true;
        freshElem.preload = "auto";
        freshElem.src = url;
        freshElem.load();
        if (await waitForVideoMetadata(freshElem)) {
          await ensureFiniteDuration(freshElem);
          return { reader: new SeekFrameSource(freshElem) };
        }
      }
    }
    info.short = { got: time === null ? opts.tStart : time, want: end };
    return null;
  };
  const toSeek = () => {
    const reader = new SeekFrameSource(vidElem);
    if (onSwitch) onSwitch(reader);
    return { reader };
  };
  return {
    next,
    dispose() {
      look.canvas.width = 0;
      if (freshElem) {
        freshElem.removeAttribute("src");
        freshElem.load();
      }
    }
  };
}

// ---------------------------------------------------------
// 9-7b. 録画の音に合わせる ★ v118 追加
//   画面録画には、音と絵が少しずれて入っている物がある（端末や、録画した時の様子で変わる）。画面の位置だけを合わせると、その分がバーのずれとして残る。
//   そこで、録画の音から「音の頭」（タップ音・曲の拍）を探し、譜面の画像にあるノーツの時刻と重ねて、一番よく合うずれを測る。
//   ・はっきり合った時だけ使う（合わない曲・音の無い録画では、画面の位置だけで決める）
//   ・動画の音はこのブラウザの中だけで読む。1度に 20秒ぶんずつ読むので、長い動画でもメモリはあまり使わない
// ---------------------------------------------------------
const SOUND_STEP = 0.002;          // 音の強さを見る間隔（秒）
const SOUND_RANGE = 0.2;           // 探すずれの大きさ（前後・秒）
const SOUND_MAX_SEC = 240;         // 読む長さの上限（秒）
const SOUND_BIAS = 0.003;          // 「音の頭」は、本当の頭よりこれだけ早く測れる（答えの分かる音で測った値）

// MP4/MOV の音のトラック（AAC-LC だけ。ほかは null）
async function readMp4Audio(blob) {
  const tops = await mp4ScanTopLevel(blob);
  const moovTop = tops.find((t) => t.type === "moov");
  if (!moovTop) return null;
  const moov = await mp4ReadRange(blob, moovTop.start, moovTop.end);
  const mBoxes = mp4ParseBoxes(moov, moovTop.data - moovTop.start, moov.length);
  const track = mp4PickTrack(moov, mBoxes, mp4MovieScale(moov, mBoxes), "soun");
  const stsd = track && mp4Find(track.stblKids, "stsd");
  const entry = stsd && mp4ParseBoxes(moov, stsd.data + 8, stsd.end)[0];
  if (!entry || entry.type !== "mp4a") return null;
  // esds の中の設定（種類・周波数・チャンネル）。MOV では置き場所が違うので、名前で探す
  let p = -1;
  for (let i = entry.data; i + 4 < entry.end; i++) {
    if (mp4Type(moov, i) === "esds") { p = i + 8; break; }
  }
  if (p < 0) return null;
  const tag = () => { // 入れ子の印と長さを読む
    const t = moov[p++];
    let len = 0;
    for (let i = 0; i < 4; i++) {
      const b = moov[p++];
      len = (len << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return { t, len };
  };
  if (tag().t !== 0x03) return null;
  const flags = moov[p + 2];
  p += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x20 ? 2 : 0);
  if (flags & 0x40) p += 1 + moov[p];
  if (tag().t !== 0x04) return null;
  p += 13;
  const cfg = tag();
  if (cfg.t !== 0x05 || cfg.len < 2) return null;
  const kind = moov[p] >> 3, freq = ((moov[p] & 7) << 1) | (moov[p + 1] >> 7), channels = (moov[p + 1] >> 3) & 15;
  const rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][freq];
  if (kind !== 2 || !rate || channels < 1 || channels > 2) return null;
  const samples = mp4SampleTable(moov, track.stblKids);
  await mp4AddFragments(blob, tops, moov, mBoxes, track.trackId, samples);
  if (samples.length < 100) return null;
  for (const s of samples) s.time = (s.dts - track.editMediaTime) / track.timescale + track.editEmptySec;
  return { rate, freq, channels, samples };
}

function decodeSound(data, rate) {
  const ctx = new OfflineAudioContext(1, 1, rate);
  return new Promise((ok, ng) => {
    const p = ctx.decodeAudioData(data, ok, ng);
    if (p && typeof p.catch === "function") p.catch(ng);
  });
}
// ブラウザによっては、AAC の先頭の決まった長さ（0.05秒ほど）を捨てて返す。そのまま使うと音の時刻がその分ずれるので、
// 答えの分かっている短い音（「カッ」の真ん中が 11069 番目に来る、400バイトの AAC）を一度読ませて、何個前に出るかを測っておく
const SOUND_PROBE = "//FMQAOf/N4CAExhdmM2MC4zMS4xMDIAAjBADv/xTEABf/wBGCAH//FMQAF//AEYIAf/8UxAAX/8ARggB//xTEABf/wBGCAH//FMQAF//AEYIAf/8UxAAX/8ARggB//xTEABf/wBGCAH//FMQAF//AEYIAf/8UxAAX/8ARhAB//xTEAT//wA7JBsOb5vkOX2/Qf9z3/gf9wrQJCEH9fqXY+CGyqXH8EgqDkEsrm6oPuAnNg2Igm8eAEosFmC8X64Jkh2jLs0WT4QB+RIGFahSYCgHDJ0h5QrIIATs7shuOdESuwRgAT4VyMhm8bWUEilIBLas1udD55vdwMYAASwwgMlaC39gFUmo5BQqzSAAGb9J3G7f8lZh9A7rAADgP/xTEABf/wBGOAH//FMQAF//AEYIAf/8UxAAX/8ARggB//xTEABf/wBGCAH//FMQAF//AEYIAf/8UxAAX/8ARggB//xTEABf/wBGCAH//FMQAF//AEYIAf/8UxAAX/8ARggB//xTEABf/wBGCAH";
let soundTrim = null;
async function decoderTrim() {
  if (soundTrim !== null) return soundTrim;
  const buf = await decodeSound(Uint8Array.from(atob(SOUND_PROBE), (c) => c.charCodeAt(0)).buffer, 48000);
  const d = buf.getChannelData(0), W = 97;
  let sum = 0, best = 0, at = 0;
  for (let i = 0; i < d.length; i++) {
    sum += d[i] * d[i] - (i >= W ? d[i - W] * d[i - W] : 0);
    if (sum > best) {
      best = sum;
      at = i - (W >> 1);
    }
  }
  const trim = 11069 - at;
  if (buf.sampleRate !== 48000 || best < 1 || trim < -64 || trim > 4000) throw new Error("音の読み方を確かめられませんでした");
  return (soundTrim = trim);
}

// AAC の a 〜 b 個目を、1つの音の列（左右の平均）に直す。返す物の先頭が a 個目の先頭になるようにする
async function decodeAacRange(blob, au, a, b) {
  const first = Math.max(0, a - 4);     // 前の4つは、読み始めの音の乱れと、ブラウザが捨てる分
  const parts = [];
  for (let i = first; i < b;) {
    // 続けて入っている分をまとめて読む
    let e = i + 1;
    while (e < b && au.samples[e].offset === au.samples[e - 1].offset + au.samples[e - 1].size) e++;
    const bytes = await mp4ReadRange(blob, au.samples[i].offset, au.samples[e - 1].offset + au.samples[e - 1].size);
    for (let q = i, o = 0; q < e; q++) {
      const size = au.samples[q].size, n = size + 7;
      parts.push(new Uint8Array([0xff, 0xf1, 0x40 | (au.freq << 2) | (au.channels >> 2), ((au.channels & 3) << 6) | (n >> 11), (n >> 3) & 255, ((n & 7) << 5) | 0x1f, 0xfc]), bytes.subarray(o, o + size));
      o += size;
    }
    i = e;
  }
  const trim = await decoderTrim();
  const buf = await decodeSound(await new Blob(parts).arrayBuffer(), au.rate);
  if (buf.sampleRate !== au.rate) return null;
  const from = (a - first) * 1024 - trim;
  const out = new Float32Array((b - a) * 1024);   // 足りない所は無音のまま
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = Math.max(0, -from), e = Math.min(out.length, buf.length - from); i < e; i++) out[i] += d[from + i] / buf.numberOfChannels;
  }
  return out;
}

// 音を順に入れると、SOUND_STEP ごとの「音の頭」の強さが分かる
class SoundOnsets {
  constructor(rate) {
    this.hop = Math.round(rate * SOUND_STEP);
    this.step = this.hop / rate;
    // 高さの違う3つに分けて見る（ずっと鳴っている音があっても、ほかの高さの音の頭が分かる）
    this.cut = [400, 1200, 3500].map((f) => 1 - Math.exp(-2 * Math.PI * f / rate));
    this.a = [0, 0, 0];
    this.b = [0, 0, 0];
    this.env = [[], [], []];
    this.acc = [0, 0, 0];
    this.left = this.hop;
  }
  push(pcm) {
    const { cut, a, b, acc, env, hop } = this;
    for (let i = 0; i < pcm.length; i++) {
      const x = pcm[i];
      for (let c = 0; c < 3; c++) {
        a[c] += (x - a[c]) * cut[c];
        b[c] += (a[c] - b[c]) * cut[c];
      }
      const low = b[1] - b[0], mid = b[2] - b[1], high = x - b[2];
      acc[0] += low * low;
      acc[1] += mid * mid;
      acc[2] += high * high;
      if (--this.left > 0) continue;
      this.left = hop;
      for (let c = 0; c < 3; c++) {
        env[c].push(acc[c] / hop);
        acc[c] = 0;
      }
    }
  }
  finish() {
    const n = this.env[0].length, out = new Float32Array(n), log = new Float32Array(n);
    for (const e of this.env) {
      // とても小さな雑音を音の頭と間違えないよう、ふだんの大きさの 1/300 を下の限りにする
      const some = [];
      for (let i = 0; i < n; i += 37) some.push(e[i]);
      some.sort((p, q) => p - q);
      const floor = (some[Math.floor(some.length * 0.95)] || 0) / 300 + 1e-10;
      for (let i = 2; i < n - 2; i++) log[i] = Math.log((e[i - 2] + e[i - 1] * 3 + e[i] * 4 + e[i + 1] * 3 + e[i + 2]) / 12 + floor);
      for (let i = 4; i < n - 4; i++) {
        const d = log[i + 2] - log[i - 2];
        if (d > 0) out[i] += Math.min(d, 3);
      }
    }
    return out;
  }
}

// 譜面の画像から、ノーツの真ん中の高さ（下から px）を集める。lane：1レーンの幅（px）
//   横を縮めた写しを読み、白っぽい所（ノーツの中）が、ノーツ1つ分の高さだけ続いている所を探す
async function collectNoteRows(mData, lane, shouldStop) {
  const W = 48, found = [];
  const work = createWorkCanvas(W, MASTER_CHUNK_H);
  const start = new Int32Array(W).fill(-1);
  let wall = performance.now();
  for (let q = 0; q < mData.chunks.length; q++) {
    const base = q * MASTER_CHUNK_H;
    work.ctx.drawImage(mData.chunks[q], 0, 0, mData.cropW, MASTER_CHUNK_H, 0, 0, W, MASTER_CHUNK_H);
    const d = work.ctx.getImageData(0, 0, W, MASTER_CHUNK_H).data;
    for (let r = 0; r < MASTER_CHUNK_H; r++) {
      const Y = base + r, o = (MASTER_CHUNK_H - 1 - r) * W * 4;
      for (let x = 0; x < W; x++) {
        const i = o + x * 4;
        const white = d[i] >= 145 && d[i + 1] >= 145 && d[i + 2] >= 145;
        if (white) {
          if (start[x] < 0) start[x] = Y;
        } else if (start[x] >= 0) {
          const len = Y - start[x];
          if (len > lane * 0.4 && len < lane * 0.85) found.push(start[x] + len / 2);
          start[x] = -1;
        }
      }
    }
    if (performance.now() - wall > 24) {
      await yieldToEventLoop();
      wall = performance.now();
      if (shouldStop()) return [];
    }
  }
  work.canvas.width = 0;
  // 同じ高さの物を1つにまとめる
  found.sort((p, q) => p - q);
  const rows = [];
  for (let i = 0; i < found.length;) {
    let e = i + 1;
    while (e < found.length && found[e] - found[i] < lane * 0.2) e++;
    const mid = found[(i + e - 1) >> 1];
    rows.push(mid);
    i = e;
  }
  return rows;
}

// ノーツの時刻 times（秒・時刻順）と、音の頭の強さ（t0 から step ごと）を重ねて、一番よく合うずれを返す（はっきりしない時は null）
function matchNotesToSound(onsets, step, t0, times) {
  const m = Math.round(SOUND_RANGE / step), size = m * 2 + 1;
  const curve = (list) => {
    const s = new Float64Array(size);
    let used = 0;
    for (const t of list) {
      const c = (t - t0) / step - 0.5, b = Math.floor(c), f = c - b;
      if (b - m < 6 || b + m > onsets.length - 8) continue;
      used++;
      for (let i = 0; i < size; i++) s[i] += onsets[b - m + i] * (1 - f) + onsets[b - m + i + 1] * f;
    }
    const out = new Float64Array(size);
    for (let i = 2; i < size - 2; i++) out[i] = (s[i - 2] + s[i - 1] * 2 + s[i] * 3 + s[i + 1] * 2 + s[i + 2]) / 9;
    return { s: out, used };
  };
  const top = (s, from, to) => {
    let b = from;
    for (let i = from; i <= to; i++) if (s[i] > s[b]) b = i;
    const p = s[b - 1], n = s[b + 1], bend = p - 2 * s[b] + n;
    return b + (bend < 0 ? clamp(0.5 * (p - n) / bend, -0.5, 0.5) : 0);
  };
  const all = curve(times);
  if (all.used < 40) return null;
  // でたらめに重ねた時と比べて、どれだけ強く合っているか
  let sum = 0, square = 0, n = 0;
  for (let i = Math.max(0, Math.floor((times[0] - t0) / step)), e = Math.min(onsets.length, Math.ceil((times[times.length - 1] - t0) / step)); i < e; i++) {
    sum += onsets[i];
    square += onsets[i] * onsets[i];
    n++;
  }
  const mean = sum / n, spread = Math.sqrt(Math.max(1e-12, square / n - mean * mean) / all.used);
  const z = all.s.map((v) => (v / all.used - mean) / spread);
  // 拍1つ分ずれた所でもよく合うので、離れた所ほど少し割り引いて選ぶ
  const aim = z.map((v, i) => (v > 0 ? v * Math.exp(-(((i - m) * step) ** 2) / 0.05) : 0));
  let best = 3;
  for (let i = 3; i < size - 3; i++) if (aim[i] > aim[best]) best = i;
  if (best < 6 || best > size - 7) return null;
  const at = top(z, best - 1, best + 1), power = z[Math.round(at)];
  let other = 0;
  for (let i = 3; i < size - 3; i++) if (Math.abs(i - best) * step > 0.022 && z[i] >= z[i - 1] && z[i] >= z[i + 1]) other = Math.max(other, aim[i]);
  // 曲を4つに分けて別々に重ねても、同じ所で合うか
  let same = 0, parts = 0;
  for (let k = 0; k < 4; k++) {
    const c = curve(times.slice(Math.floor(times.length * k / 4), Math.floor(times.length * (k + 1) / 4)));
    if (c.used < 8) continue;
    parts++;
    const near = Math.round(0.04 / step);
    if (Math.abs(top(c.s, Math.max(3, best - near), Math.min(size - 4, best + near)) - at) * step < 0.008) same++;
  }
  const lag = (at - m) * step + SOUND_BIAS;
  const ok = power >= 9 && aim[best] > other * 1.06 && parts >= 3 && same >= parts - (parts > 3 ? 1 : 0);
  return { lag, power, other, same, parts, used: all.used, ok };
}

// できた譜面 mData と、動画の音とのずれ（秒。＋は音の方が遅い）。はっきりしない時は 0
async function measureSoundLag(mData, vidItem, rawW, rawH, shouldStop) {
  const note = { lag: 0 };
  if (!vidItem || !vidItem.file || typeof OfflineAudioContext === "undefined" || !(mData.timeToYMap.length > 2)) return note;
  const au = await readMp4Audio(vidItem.file);
  if (!au || shouldStop()) return note;
  const dm = buildDisplayTimeMap(mData.timeToYMap);
  if (!dm) return note;
  // 画面の部品と同じ割合で大きさが決まる（playLineRatio と同じ）
  const lane = 88.7 * Math.min(rawW / 1920, rawH / 1080) * (mData.frameH / rawH);
  const rows = await collectNoteRows(mData, lane, shouldStop);
  const lo = dm.ys[0], hi = dm.ys[dm.ys.length - 1];
  const times = rows.map((Y) => Y - lane * 0.02 + mData.judgeShift).filter((Y) => Y > lo + 1 && Y < hi - 1).map((Y) => displayMapTime(dm, Y));
  note.notes = times.length;
  if (times.length < 40 || shouldStop()) return note;
  const t0 = Math.max(au.samples[0].time, times[0] - 1), t1 = Math.min(times[times.length - 1] + 1, t0 + SOUND_MAX_SEC);
  let a = 0;
  while (a < au.samples.length && au.samples[a].time < t0) a++;
  const sound = new SoundOnsets(au.rate), from = a < au.samples.length ? au.samples[a].time : 0;
  const block = Math.round(20 * au.rate / 1024);
  while (a < au.samples.length && au.samples[a].time < t1) {
    const b = Math.min(au.samples.length, a + block);
    const pcm = await decodeAacRange(vidItem.file, au, a, b);
    if (!pcm || shouldStop()) return note;
    sound.push(pcm);
    a = b;
    await yieldToEventLoop();
  }
  const r = matchNotesToSound(sound.finish(), sound.step, from, times);
  Object.assign(note, r || {});
  if (!r || !r.ok) note.lag = 0;
  return note;
}

// ---------------------------------------------------------
// 9-8. 動画1本分の生成（フレーム供給源の選択・メモリ上限の確認・失敗時の切り替え）
// ---------------------------------------------------------
async function buildMasterDataForVideo(vidElem, vidItem, range, job, onProgress) {
  let rawW = vidElem.videoWidth;
  let rawH = vidElem.videoHeight;
  let source = null;
  if (vidItem && vidItem.file) source = await WebCodecsFrameSource.open(vidItem.file, rawW, rawH, readVideoTrack(vidItem));
  if (!source) source = new SeekFrameSource(vidElem);
  if (source.kind === "webcodecs") {
    // ブラウザが小さな見本の映像の方を表示している時は、本当の映像の大きさで作る
    const real = source.displaySize();
    if (real.h > rawH * 1.1 && Math.abs(real.w / real.h - rawW / rawH) < 0.03) {
      rawW = real.w;
      rawH = real.h;
    }
  }
  const dur = Math.max((vidItem && vidItem.length) || 0, finiteLength(vidElem.duration));
  const tStart = clamp(range ? range.start : 0, 0, Math.max(0, dur - 0.1));
  const tEnd = range && range.end > tStart ? Math.min(range.end, dur) : dur;

  // 縦に長いマスター画像がメモリに収まるよう、極端に長い動画では作業解像度を自動で下げる
  let workScale = computeWorkScale(rawH);
  const geo0 = computeCaptureGeometry(rawW, rawH, crop.left / 100, crop.right / 100, workScale);
  // iOS は上限を超えると譜面が欠けるので、速度の設定が初期値のままでも収まるよう実際の最大速度で見積もる
  const estRows = (tEnd - tStart) * geo0.h * (Math.max(SPEED_HINT_PCT, IS_IOS_FAMILY ? 110 : 40) / 100) * 1.25 + geo0.h;
  const estBytes = geo0.cropW * estRows * 4;
  if (estBytes > MASTER_MEMORY_BUDGET) workScale *= Math.sqrt(MASTER_MEMORY_BUDGET / estBytes);
  const geo = computeCaptureGeometry(rawW, rawH, crop.left / 100, crop.right / 100, workScale);

  const opts = {
    tStart,
    tEnd,
    bgFrom: tStart,
    bgTo: tEnd,
    blackBg: true,
    filterParams: getBlackFilterParams(),
    speedHintPxPerSec: geo.h * SPEED_HINT_PCT / 100
  };
  const run = async (source) => {
    const plan = makeReaderPlan(vidElem, vidItem, geo, opts, job, null);
    const hooks = {
      shouldStop: () => job.cancelled,
      onPhase: (phase, ratio) => { if (onProgress) onProgress({ phase, ratio }); },
      onProgress: (t, stats) => { if (onProgress) onProgress({ phase: "main", time: t, tStart, tEnd, stats }); },
      onPlan: liveEstimate,
      onChunk: liveChunk,
      seekReader: () => new SeekFrameSource(vidElem),
      nextReader: plan.next
    };
    geo.rotation = source.rotation || 0;
    beginLiveView();
    try {
      return await captureChartMasterFromSource(source, geo, opts, hooks);
    } finally {
      plan.dispose();
    }
  };

  let result = null;
  let unreadable = false;
  try {
    result = await run(source);
    unreadable = !result || result.stats.noScroll;
  } catch (err) {
    if (source.kind !== "webcodecs" || job.cancelled || err.outOfMemory) throw err;
    unreadable = true;
  }
  if (unreadable && source.kind === "webcodecs" && !job.cancelled) {
    // この動画を全フレーム解析で読めなかった（デコードできない・譜面が動いて見えない）場合は、ブラウザの再生機能を使うシーク方式で初めからやり直す
    if (result) releaseMasterChunks(result);
    result = await run(new SeekFrameSource(vidElem));
  }
  // ★ v118: 録画の音と絵のずれを測って、時刻の対応をその分だけずらす（バーが、絵ではなく音に合う）
  if (result && result.hasData && !result.stats.noScroll && !job.cancelled) {
    if (onProgress) onProgress({ phase: "sound" });
    try {
      const sound = await measureSoundLag(result, vidItem, rawW, rawH, () => job.cancelled);
      result.stats.sound = sound;
      shiftTimeMap(result, sound.lag);
    } catch (err) {
      result.stats.sound = { lag: 0, why: String(err && err.message ? err.message : err) };
    }
  }
  return result || { hasData: false, chunks: [] };
}
// 時刻の対応を lag 秒ずらす。soundLag には、ずらした合計を覚えておく（作り直した時に、書き込みを同じ絵の所へ移すため）
function shiftTimeMap(mData, lag) {
  mData.soundLag = (mData.soundLag || 0) + lag;
  if (lag) mData.timeToYMap = mData.timeToYMap.map((p) => ({ time: p.time + lag, bottomY: p.bottomY }));
}

// =========================================================
// 10. 作成の操作（作成・まとめて作成・停止）
// =========================================================
const SPEED_HINT_PCT = 47.5;       // 譜面が流れる速さの初めの見込み（1秒に画面の高さの何％か）。本当の速さは動画から測る

// 録画の最初の時点でエディタの再生位置が曲の途中だった場合、その前の部分は動画に写っていないので作れない
const MID_CHART_START_NOTE = "注意：録画の最初の時点で、エディタの再生位置が曲の途中でした。その前の部分は動画に写っていないため画像にも入りません。曲の最初から作るには、エディタの再生位置を先頭に戻してから録画し直してください。";
// 譜面が流れていないように見える結果
const NO_SCROLL_NOTE = "譜面のスクロールを動画から検出できませんでした。譜面が流れている場面が録画に入っているか、動画の向きと、水色の枠の位置を確認してください。";
const shortNote = (s) => `注意：動画の ${fmtTime(s.got)} までしか読み取れませんでした（${fmtTime(s.want)} まで作る設定です）。その先は画像に入っていません。ほかのタブやアプリを閉じてもう一度作るか、別の形式で書き出した動画で試してください。`;

function setProgress(pct, text) {
  const p = clamp(Math.round(pct), 0, 100);
  progressPercent.textContent = `${p}%`;
  progressBar.style.width = `${p}%`;
  if (text) progressText.textContent = text;
}
function progressHandler(job, head, from, span) {
  return (info) => {
    if (job.cancelled) return;
    if (info.phase === "bg") setProgress(from + span * 0.05 * info.ratio, `${head}背景を調べています…`);
    else if (info.phase === "speed") setProgress(from + span * (0.05 + 0.03 * (info.ratio || 0)), `${head}スクロール速度を測っています…`);
    else if (info.phase === "main") {
      const r = clamp((info.time - info.tStart) / Math.max(0.001, info.tEnd - info.tStart), 0, 1);
      setProgress(from + span * (0.08 + 0.92 * r), `${head}作成中… ${info.time.toFixed(1)} / ${info.tEnd.toFixed(1)} 秒`);
    } else if (info.phase === "sound") setProgress(from + span, `${head}音に合わせています…`);
  };
}

function requestStopGeneration() {
  if (!activeGenerationJob) return;
  activeGenerationJob.cancelled = true;
  for (const fn of Array.from(activeSeekResolvers)) {
    try { fn(); } catch (e) {}
  }
  activeSeekResolvers.clear();
  progressStopBtn.disabled = true;
  progressText.textContent = "停止しています…";
}
progressStopBtn.addEventListener("click", requestStopGeneration);

// ★ v117: 作っている間は画面を消さない（スマホで画面が消えると、動画の読み取りが止まるため）
let wakeLock = null;
async function holdWakeLock() {
  try {
    if (navigator.wakeLock && activeGenerationJob && document.visibilityState === "visible") wakeLock = await navigator.wakeLock.request("screen");
    if (!activeGenerationJob) dropWakeLock();
  } catch (e) {}
}
function dropWakeLock() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => { if (activeGenerationJob) holdWakeLock(); });

// 前に作った譜面のマスターを画像（PNG）へ変えて手放す
// （iOS はキャンバスの総メモリ上限が低く、持ったままだと次の動画の途中で上限に達する。失敗しても作成は続ける）
async function compactOldMasters() {
  try {
    for (const [, grp] of folderGroups) {
      for (const img of grp.images) {
        const mData = img.masterData;
        if (!mData || !mData.hasData) continue;
        if (!img.file && !(await masterToFile(img, mData))) continue;
        img.masterData = null;
        releaseMasterChunks(mData);
      }
    }
  } catch (e) {}
}
// 書き込みは入れずに画像にする（書き込みは img.ink に残っていて、読み直した後もその上に出る）
async function masterToFile(img, mData) {
  const c = document.createElement("canvas");
  const { blob } = await chartPngUnderLimit(c, (sc) => {
    const l = renderChartLayout(mData, c, planFromSettings(mData), sc);
    embedTimestampsIntoCanvas(c, Object.assign({}, mData, { layout: l.layoutMeta }));
    return l.renderScale;
  });
  c.width = 0;
  c.height = 0;
  if (!blob) return false;
  img.file = new File([blob], img.name, { type: "image/png" });
  return true;
}

function beginGenerating() {
  const job = { cancelled: false };
  video.pause();
  if (ui.write) endWriting();
  closeSheet(tuneSheet);
  showNote("");
  activeGenerationJob = job;
  isGenerating = true;
  ui.view = "chart";
  ui.full = false;
  progressStopBtn.disabled = false;
  playheadBar.style.display = "none";
  setProgress(0, "準備中…");
  syncUi();
  beginLiveView();
  holdWakeLock();
  return job;
}
function finishGenerating() {
  activeGenerationJob = null;
  isGenerating = false;
  workMaxHeight = 0;
  dropWakeLock();
  endLiveView();
}

async function generateChartImage() {
  const item = activeVideoItem;
  if (!item || !item.length || !video.videoWidth || isGenerating) return;
  const grp = folderGroups.get(activeFolderName);
  const oldImg = grp.images[0] || null;
  const oldMaster = hasChart() ? masterChartData : null;
  const oldShape = oldMaster ? { cropW: oldMaster.cropW, frameH: oldMaster.frameH, originX: oldMaster.originX, timeToYMap: oldMaster.timeToYMap, soundLag: oldMaster.soundLag, totalHeight: oldMaster.totalHeight } : null;
  const prevMuted = video.muted;
  const job = beginGenerating();
  video.muted = true;

  let made = null;
  let message = "";
  try {
    if (IS_IOS_FAMILY) await compactOldMasters();
    // メモリが足りない時は、画像を小さくしてやり直す
    for (;;) {
      try {
        made = await buildMasterDataForVideo(video, item, item.trim, job, progressHandler(job, "", 0, 100));
        break;
      } catch (err) {
        const lower = [1080, 720, 560, 400].find((h) => h < (workMaxHeight || video.videoHeight) * 0.95);
        if (!err || !err.outOfMemory || !lower || job.cancelled) throw err;
        workMaxHeight = lower;
        setProgress(0, "メモリが足りないため、画像を小さくしてやり直しています…");
        if (IS_IOS_FAMILY) await compactOldMasters();
      }
    }
    if (job.cancelled) message = "";
    else if (!made.hasData) message = "動画からフレームを読み取れませんでした。別の形式で書き出した動画で試してください。";
  } catch (err) {
    message = `エラーが発生しました: ${err && err.message ? err.message : err}`;
  }

  video.muted = prevMuted;
  applyPlaybackRate(currentPlaybackRate, false);
  shouldRestartFromBeginning = true;
  await seekVideoElementTo(video, 0);
  finishGenerating();
  if (made && made.hasData && !job.cancelled) {
    const st = made.stats || {};
    const img = { name: chartImageFileName(activeFolderName), file: null, masterData: made, folderName: activeFolderName, ink: carryInk(oldImg && oldImg.ink, oldShape, made) };
    grp.images = [img];
    replaceMasterChartData(made);
    saveTimestampProfileForFolder(activeFolderName, Object.assign({}, made, { layout: planFromSettings(made).layoutMeta }));
    showChart(planFromSettings(made), img);
    message = st.noScroll ? NO_SCROLL_NOTE : [st.short && shortNote(st.short), st.startsMidChart && MID_CHART_START_NOTE].filter(Boolean).join("\n");
  } else {
    if (made) releaseMasterChunks(made);
    // 前の譜面があれば、それに戻す。無ければ動画に戻る
    if (oldImg) {
      if (!hasChart() || !masterChartData.chunks.length) loadImageItemToViewer(oldImg);
    } else {
      ui.view = "video";
    }
    if (job.cancelled) showNote("停止しました", "info");
  }
  renderFileList();
  syncUi();
  updateTransport(true);
  refreshPlayhead(true);
  if (message) showNote(message);
}

async function processMultipleVideos() {
  if (isGenerating) return;
  const entries = getUnprocessedVideoEntries();
  if (entries.length === 0) return;
  const job = beginGenerating();
  const failed = [];
  const notes = [];
  const done = [];
  let error = "";
  try {
    if (IS_IOS_FAMILY) await compactOldMasters();
    for (let idx = 0; idx < entries.length && !job.cancelled; idx++) {
      const { videoEntry, folderName } = entries[idx];
      const head = `${idx + 1}/${entries.length}本目「${folderName}」 `;
      const from = (idx / entries.length) * 100, span = 100 / entries.length;
      setProgress(from, `${head}読み込み中…`);

      const temp = document.createElement("video");
      temp.playsInline = true;
      temp.muted = true;
      temp.preload = "auto";
      const url = URL.createObjectURL(videoEntry.file);
      temp.src = url;
      temp.load();
      let made = null;
      try {
        if (!(await waitForVideoMetadata(temp)) || !temp.videoWidth) throw new Error("この動画を開けませんでした");
        const track = await readVideoTrack(videoEntry);
        const length = await ensureFiniteDuration(temp);
        if (length) setVideoLength(videoEntry, length);
        if (track && (track.fragmented || !length)) setVideoLength(videoEntry, track.duration);
        if (!videoEntry.length) throw new Error("動画の長さを読み取れませんでした");
        if (job.cancelled) break;
        made = await buildMasterDataForVideo(temp, videoEntry, videoEntry.trim, job, progressHandler(job, head, from, span));
        if (job.cancelled) break;
        const st = made.stats || {};
        if (!made.hasData || st.noScroll) {
          failed.push(folderName);
          continue;
        }
        saveTimestampProfileForFolder(folderName, Object.assign({}, made, { layout: planFromSettings(made).layoutMeta }));
        // 動画1本ごとに画像（PNG）へ変えて、大きなマスターは手放す（全部の動画の分を持つとメモリが足りなくなる）
        const img = { name: chartImageFileName(folderName), file: null, masterData: null, folderName };
        if (!(await masterToFile(img, made))) throw canvasMemoryError();
        folderGroups.get(folderName).images = [img];
        done.push(folderName);
        if (st.short) notes.push(`「${folderName}」${shortNote(st.short)}`);
        if (st.startsMidChart) notes.push(`「${folderName}」は録画の最初の時点でエディタの再生位置が曲の途中だったため、その前の部分が入っていません（先頭に戻してから録画し直すと最初から作れます）。`);
      } catch (err) {
        if (err && err.outOfMemory) throw err;
        failed.push(folderName);
      } finally {
        if (made) releaseMasterChunks(made);
        if (videoEntry !== activeVideoItem) forgetVideoTrack(videoEntry);
        temp.removeAttribute("src");
        temp.load();
        URL.revokeObjectURL(url);
      }
    }
  } catch (err) {
    error = `エラーが発生しました: ${err && err.message ? err.message : err}`;
  }

  finishGenerating();
  applyPlaybackRate(currentPlaybackRate, false);
  if (done.length) selectFolderSet(done[0]);
  else selectFolderSet(activeFolderName);
  const lines = [];
  if (error) lines.push(error);
  if (job.cancelled) lines.push(`停止しました（${done.length}本作成済み）`);
  else if (done.length) lines.push(`${done.length}本を作成しました。ファイルを切り替えて、1枚ずつ「画像を保存」で保存してください。`);
  if (failed.length) lines.push(`注意：${failed.map((f) => `「${f}」`).join("")}は、譜面を読み取れませんでした（録画の内容・動画の向き・水色の枠の位置を確認してください）。`);
  lines.push(...notes);
  showNote(lines.join("\n"), error || failed.length || notes.length ? "" : "info");
}

generateBtn.addEventListener("click", generateChartImage);
batchGenerateBtn.addEventListener("click", processMultipleVideos);

// =========================================================
// 11. 譜面の表示（見えている所だけを、画面と同じ大きさのキャンバスに描く）
//   前の版は、できた譜面画像（最大 6000万画素）をそのまま画面に置いて動かしていたので、特にスマホで重かった。
//   今は、マスター（高さ 2048px ごとの絵）から、見えている所だけを毎回描く。小さく表示する時は、先に作った縮小の写しを使う
// =========================================================
const chartCtx = chartCanvas.getContext("2d", { alpha: false });
const view = { s: 1, x: 0, y: 0, w: 0, h: 0, dpr: 1, dprCap: 2, dirty: false, min: 0.05 };
const MAX_ZOOM = 4.5;
const FOLLOW_X = 0.5, FOLLOW_Y = 0.62;   // 追いかける時、バーを画面のどこに置くか
let liveView = null;                     // 作成中の途中の絵

function requestChartDraw() {
  view.dirty = true;
  requestTick();
}

function resizeChartCanvas() {
  const w = viewerViewport.clientWidth, h = viewerViewport.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, view.dprCap);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (chartCanvas.width === pw && chartCanvas.height === ph && view.w === w && view.h === h && view.dpr === dpr) return;
  // 大きさが変わっても、真ん中に見えている所がずれないようにする
  if (view.w && view.h) {
    view.x += (w - view.w) / 2;
    view.y += (h - view.h) / 2;
  }
  view.w = w;
  view.h = h;
  view.dpr = dpr;
  chartCanvas.width = pw;
  chartCanvas.height = ph;
  chartCanvas.style.width = `${w}px`;
  chartCanvas.style.height = `${h}px`;
  view.dirty = true;
  drawChartCanvas();
  if (!liveView) refreshPlayhead();
  if (inkEdit) placeInkInput();
}

// 1/2・1/4・1/8 の写し（必要になった時に作る）
const MIP_MAX = 3;
function chunkAtLevel(ch, level) {
  if (level <= 0) return ch;
  const mips = ch._mips || (ch._mips = []);
  if (!mips[level]) {
    const src = chunkAtLevel(ch, level - 1);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(src.width / 2));
    c.height = Math.max(1, Math.round(src.height / 2));
    const x = c.getContext("2d", { alpha: false });
    if (!x) return src;
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = "high";
    x.drawImage(src, 0, 0, c.width, c.height);
    mips[level] = c;
  }
  return mips[level];
}

function drawChartCanvas() {
  view.dirty = false;
  const c = chartCtx, cw = chartCanvas.width, ch = chartCanvas.height;
  if (!cw || !ch) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = "#05070b";
  c.fillRect(0, 0, cw, ch);
  if (liveView) {
    drawLiveView(c, cw, ch);
    return;
  }
  const L = chartMeta.plan;
  if (!L || !masterChartData.hasData) return;
  const k = view.s * view.dpr;
  const ox = Math.round(view.x * view.dpr), oy = Math.round(view.y * view.dpr);
  const level = k >= 1 ? 0 : clamp(Math.floor(Math.log2(1 / k) + 0.15), 0, MIP_MAX);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "low";       // 縮小の写しを使うので、これで十分きれいに出る
  for (let i = 0; i < L.rects.length; i++) {
    const r = L.rects[i];
    const x0 = ox + Math.round(r.x * k), x1 = ox + Math.round((r.x + r.w) * k);
    const yTop = oy + Math.round(r.y * k), yBot = oy + Math.round((r.y + r.h) * k);
    if (x1 < -30 * k || x0 > cw + 30 * k || yBot < 0 || yTop > ch) continue;
    drawColumnView(c, i * L.colStep, r.h, x0, x1 - x0, yTop, yBot, k, level, ch);
    if (L.mode !== "single") drawColumnMarks(c, L, i, x0, x1, yTop, yBot, k);
  }
  const ink = activeImageItem && activeImageItem.ink;
  if (!ink || !(ink.items.length || inkStroke)) return;
  // 画像の外にはみ出した書き込みは、保存した画像と同じように切る
  c.save();
  c.beginPath();
  c.rect(ox, oy, Math.round(L.W * k), Math.round(L.H * k));
  c.clip();
  paintInk(c, inkStroke ? ink.items.concat([inkStroke]) : ink.items, L, masterChartData.cropW, k, ox, oy, { sel: ui.write ? inkSel : -1, hide: inkEdit ? inkEdit.index : -1, view: [cw, ch] });
  c.restore();
}

// 1列ぶん（マスターの bottomStart 行目から上へ rows 行）
function drawColumnView(c, bottomStart, rows, x0, w, yTop, yBot, k, level, ch) {
  c.fillStyle = "#000000";
  c.fillRect(x0, yTop, w, yBot - yTop);
  const { chunks, totalHeight } = masterChartData;
  const top = Math.min(totalHeight, bottomStart + rows);
  const lo = Math.max(bottomStart, bottomStart + (yBot - ch) / k - 2);
  const hi = Math.min(top, bottomStart + yBot / k + 2);
  for (let q = Math.floor(lo / MASTER_CHUNK_H); q * MASTER_CHUNK_H < hi; q++) {
    if (q < 0 || !chunks[q] || !chunks[q].width) continue;
    const a = Math.max(bottomStart, q * MASTER_CHUNK_H), b = Math.min(top, (q + 1) * MASTER_CHUNK_H);
    if (b <= a) continue;
    const img = chunkAtLevel(chunks[q], level);
    const f = img.height / MASTER_CHUNK_H;
    const y0 = yBot - Math.round((b - bottomStart) * k), y1 = yBot - Math.round((a - bottomStart) * k);
    if (y1 > y0) c.drawImage(img, 0, ((q + 1) * MASTER_CHUNK_H - b) * f, img.width, (b - a) * f, x0, y0, w, y1 - y0);
  }
}

// 列の枠と、上下を重ねた所の印（保存する画像と同じ印）
function drawColumnMarks(c, L, i, x0, x1, yTop, yBot, k) {
  c.strokeStyle = "#2b3856";
  c.lineWidth = Math.max(1, 2 * k);
  c.strokeRect(x0 - c.lineWidth / 2, yTop - c.lineWidth / 2, x1 - x0 + c.lineWidth, yBot - yTop + c.lineWidth);
  if (!(L.ov > 0)) return;
  const ov = Math.round(L.ov * k), bw = Math.max(1, (COL_GAP - 8) * k), bx = x0 - (COL_GAP - 4) * k;
  c.fillStyle = "#6f9bff";
  if (i < L.numCols - 1) c.fillRect(bx, yTop, bw, ov);
  if (i === 0) return;
  c.fillRect(bx, yBot - ov, bw, ov);
  c.fillStyle = "rgba(90, 140, 255, 0.14)";
  c.fillRect(x0, yBot - ov, x1 - x0, ov);
  c.strokeStyle = "rgba(120, 165, 255, 0.95)";
  c.lineWidth = Math.max(1, Math.max(2, L.colMaxH / 1500) * k);
  c.setLineDash([Math.max(3, 12 * k), Math.max(2, 8 * k)]);
  c.beginPath();
  c.moveTo(x0, yBot - ov);
  c.lineTo(x1, yBot - ov);
  c.stroke();
  c.setLineDash([]);
}

// ---- 作成中：できた所から、左の列に順に出す
function beginLiveView() {
  liveView = { cropW: 0, est: 0, plan: null, thumbs: [], rows: 0 };
  requestChartDraw();
}
function endLiveView() {
  if (!liveView) return;
  for (const t of liveView.thumbs) if (t) t.width = t.height = 0;
  liveView = null;
  requestChartDraw();
}
const LIVE_THUMB = 8;                    // 途中の絵は 1/8 の大きさだけ持つ
function liveChunk(index, canvas) {
  if (!liveView) return;
  const t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(canvas.width / LIVE_THUMB));
  t.height = MASTER_CHUNK_H / LIVE_THUMB;
  const x = t.getContext("2d", { alpha: false });
  if (!x) return;
  x.imageSmoothingQuality = "high";
  x.drawImage(canvas, 0, 0, t.width, t.height);
  liveView.thumbs[index] = t;
  requestChartDraw();
}
// 高さの見込みから、列の数を決めておく（見込みが大きく変わった時だけ決め直す）
function liveEstimate(cropW, height) {
  if (!liveView || !(cropW > 0) || !(height > 0)) return;
  const grew = !liveView.plan || height > liveView.est * 1.04 || height < liveView.est * 0.9;
  if (!grew) return;
  liveView.cropW = cropW;
  liveView.est = height;
  liveView.plan = planFromSettings({ cropW, totalHeight: Math.round(height) });
  requestChartDraw();
}
function drawLiveView(c, cw, ch) {
  const L = liveView.plan;
  if (!L) return;
  const pad = 8 * view.dpr;
  const k = Math.min((cw - pad * 2) / L.W, (ch - pad * 2) / L.H);
  const ox = (cw - L.W * k) / 2, oy = (ch - L.H * k) / 2;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "medium";
  for (let i = 0; i < L.rects.length; i++) {
    const r = L.rects[i];
    const x0 = Math.round(ox + r.x * k), x1 = Math.round(ox + (r.x + r.w) * k);
    const yTop = Math.round(oy + r.y * k), yBot = Math.round(oy + (r.y + r.h) * k);
    c.fillStyle = "#0b0e16";
    c.fillRect(x0, yTop, x1 - x0, yBot - yTop);
    const start = i * L.colStep, end = start + r.h;
    for (let q = Math.floor(start / MASTER_CHUNK_H); q * MASTER_CHUNK_H < end; q++) {
      const t = liveView.thumbs[q];
      if (!t) continue;
      const a = Math.max(start, q * MASTER_CHUNK_H), b = Math.min(end, (q + 1) * MASTER_CHUNK_H);
      const f = t.height / MASTER_CHUNK_H;
      const y0 = yBot - Math.round((b - start) * k), y1 = yBot - Math.round((a - start) * k);
      if (y1 > y0) c.drawImage(t, 0, ((q + 1) * MASTER_CHUNK_H - b) * f, t.width, (b - a) * f, x0, y0, x1 - x0, y1 - y0);
    }
    c.fillStyle = "#1d2540";
    c.fillRect(x0 - Math.max(1, Math.round(view.dpr)), yTop, Math.max(1, Math.round(view.dpr)), yBot - yTop);
  }
}

// ---- 見る場所と大きさ
function showZoom() {
  const text = `${Math.round(view.s * 100)}%`;
  if (zoomLevelLabel.textContent !== text) zoomLevelLabel.textContent = text;
}
function fitScale() {
  const L = chartMeta.plan;
  if (!L || !view.w || !view.h) return 1;
  return Math.min((view.w - 20) / L.W, (view.h - 20) / L.H, 1.5);
}
function moveView(x, y, s = view.s) {
  view.x = x;
  view.y = y;
  view.s = s;
  view.dirty = true;
  showZoom();
  if (inkEdit) placeInkInput();
  if (!isPlaying()) placePlayheadBar(playbackClock.predict(performance.now()));
  requestTick();
}
// 全体が入る大きさにする
function fitViewerAll() {
  const L = chartMeta.plan;
  if (!L) return;
  const s = fitScale();
  holdFollow();
  moveView((view.w - L.W * s) / 2, (view.h - L.H * s) / 2, s);
}
// 開いた時・作った時：配置が読める大きさ（スマホは2列くらい）で、再生位置の所を出す
function resetChartView() {
  resizeChartCanvas();
  const L = chartMeta.plan;
  if (!L || !view.w) return;
  const colW = L.mode === "single" ? Math.min(view.w * 0.72, 420) : Math.min(view.w * 0.487, Math.max(182, view.w * 0.16));
  view.s = clamp(colW / L.rects[0].w, Math.min(fitScale(), 0.4), 1.5);
  view.dirty = true;
  showZoom();
  const p = playheadAt(activeVideoItem ? video.currentTime || 0 : 0);
  if (p) followPlayhead(p, Infinity);
}
function zoomAt(cx, cy, factor) {
  const s = clamp(view.s * factor, Math.min(0.05, fitScale() * 0.6), MAX_ZOOM);
  const r = s / view.s;
  holdFollow();
  moveView(cx - (cx - view.x) * r, cy - (cy - view.y) * r, s);
}
zoomInBtn.addEventListener("click", () => zoomAt(view.w / 2, view.h / 2, 1.25));
zoomOutBtn.addEventListener("click", () => zoomAt(view.w / 2, view.h / 2, 0.8));
zoomLevelLabel.addEventListener("click", fitViewerAll);

// バーが見える所へ譜面を動かす。ms：前のコマからの時間（Infinity ならすぐ移る）
function followPlayhead(p, ms) {
  const L = chartMeta.plan;
  const iw = L.W * view.s, ih = L.H * view.s;
  const tx = iw <= view.w ? (view.w - iw) / 2 : clamp(view.w * FOLLOW_X - (p.x + p.w / 2) * view.s, view.w - iw - 10, 10);
  const ty = ih <= view.h ? (view.h - ih) / 2 : clamp(view.h * FOLLOW_Y - p.y * view.s, view.h - ih - 10, 10);
  // 次の列へ移る時は、間の譜面を流さずに、すぐ移る
  const far = Math.abs(tx - view.x) > view.w * 0.9 || Math.abs(ty - view.y) > view.h * 0.9;
  const f = far || ms === Infinity || REDUCED_MOTION.matches ? 1 : 1 - Math.exp(-ms / 90);
  const nx = view.x + (tx - view.x) * f, ny = view.y + (ty - view.y) * f;
  if (Math.abs(nx - view.x) < 0.01 && Math.abs(ny - view.y) < 0.01) return;
  view.x = nx;
  view.y = ny;
  view.dirty = true;
  if (ms === Infinity) requestTick();
}
// 再生中に譜面を動かした時は、少しの間だけ追いかけるのを待つ
let followHoldUntil = 0;
function holdFollow(ms = 2500) { followHoldUntil = performance.now() + ms; }
function followHeld() { return viewPointers.size > 0 || performance.now() < followHoldUntil; }

// ---- 全画面（画面と再生の帯だけにする）
function setFullscreen(on) {
  ui.full = on;
  fullscreenBtn.setAttribute("aria-label", on ? "全画面を閉じる" : "全画面");
  syncUi();
  refreshPlayhead(true);
}
fullscreenBtn.addEventListener("click", () => setFullscreen(!ui.full));

// ---- 押した所の時刻へ移る（ダブルクリック・ダブルタップ）
function masterPointAt(clientX, clientY, col = -1) {
  const L = chartMeta.plan;
  const box = viewerViewport.getBoundingClientRect();
  const x = (clientX - box.left - view.x) / view.s, y = (clientY - box.top - view.y) / view.s;
  if (col < 0) {
    // 一番近い列
    let best = Infinity;
    L.rects.forEach((r, i) => {
      const d = x < r.x ? r.x - x : x > r.x + r.w ? x - r.x - r.w : 0;
      if (d < best) { best = d; col = i; }
    });
  }
  const r = L.rects[col];
  return { col, x: x - r.x, Y: r.y + r.h - y + (L.mode === "single" ? 0 : col * L.colStep) };
}
function seekToViewerPoint(clientX, clientY) {
  if (!hasChart() || !activeVideoItem || !activeVideoItem.length) return;
  const p = masterPointAt(clientX, clientY);
  seekTo(timeForPlayheadBottomY(clamp(p.Y, 0, chartMeta.totalHeight))); // ★ v85
  jumpOnSeek = false;
}
viewerViewport.addEventListener("dblclick", (e) => {
  if (inkPanMode()) seekToViewerPoint(e.clientX, e.clientY);
});

viewerViewport.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (!hasChart() || isGenerating) return;
  const r = viewerViewport.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 0.87);
}, { passive: false });

// ---- 指・マウス：1本で移動、2本で拡大縮小。書き込み中は、1本で書いて2本で動かす
const viewPointers = new Map();
let viewDrag = null;
let pinchStart = null;
let lastTap = { time: 0, x: 0, y: 0 };

function startPinch() {
  const [a, b] = Array.from(viewPointers.values());
  const r = viewerViewport.getBoundingClientRect();
  pinchStart = {
    dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top,
    s: view.s, x: view.x, y: view.y
  };
}
function startViewDrag(p) {
  viewDrag = { x: p.x - view.x, y: p.y - view.y };
  viewerViewport.classList.add("dragging");
}
viewerViewport.addEventListener("pointerdown", (e) => {
  if (!hasChart() || isGenerating || e.target === inkInput) return;
  const middle = e.pointerType === "mouse" && e.button === 1;
  if (e.pointerType === "mouse" && e.button !== 0 && !middle) return;
  if (middle) e.preventDefault();
  try { viewerViewport.setPointerCapture(e.pointerId); } catch (err) {}
  viewPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (viewPointers.size === 2) {
    inkCancelForPinch();
    viewDrag = null;
    startPinch();
  } else if (viewPointers.size === 1) {
    if (!middle && inkPointerDown(e)) return;
    startViewDrag({ x: e.clientX, y: e.clientY });
  }
});
viewerViewport.addEventListener("pointermove", (e) => {
  if (!viewPointers.has(e.pointerId)) return;
  viewPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (viewPointers.size >= 2 && pinchStart) {
    const [a, b] = Array.from(viewPointers.values());
    const r = viewerViewport.getBoundingClientRect();
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
    const s = clamp(pinchStart.s * dist / pinchStart.dist, Math.min(0.05, fitScale() * 0.6), MAX_ZOOM);
    const k = s / pinchStart.s;
    holdFollow();
    moveView(cx - (pinchStart.cx - pinchStart.x) * k, cy - (pinchStart.cy - pinchStart.y) * k, s);
  } else if (viewDrag) {
    moveView(e.clientX - viewDrag.x, e.clientY - viewDrag.y);
  } else {
    inkPointerMove(e);
  }
});
function endViewPointer(e) {
  if (!viewPointers.has(e.pointerId)) return;
  const wasPinch = Boolean(pinchStart);
  viewPointers.delete(e.pointerId);
  if (viewPointers.size === 1 && wasPinch) {
    // 2本から1本に戻ったら、残った指で移動を続ける（書き込み中も、離すまでは書かない）
    pinchStart = null;
    startViewDrag(Array.from(viewPointers.values())[0]);
    return;
  }
  if (viewPointers.size > 0) return;
  const dragged = Boolean(viewDrag);
  viewDrag = null;
  pinchStart = null;
  viewerViewport.classList.remove("dragging");
  if (dragged) holdFollow();
  else if (!wasPinch) inkPointerUp(e);
  // タッチではダブルクリックが届かないことがあるため、ダブルタップを自前で判定する
  if (e.type === "pointerup" && e.pointerType !== "mouse" && inkPanMode()) {
    const now = performance.now();
    if (now - lastTap.time < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      seekToViewerPoint(e.clientX, e.clientY);
      lastTap.time = 0;
    } else {
      lastTap = { time: now, x: e.clientX, y: e.clientY };
    }
  }
}
viewerViewport.addEventListener("pointerup", endViewPointer);
viewerViewport.addEventListener("pointercancel", endViewPointer);

// 指で勢いよく書いた・動かした直後に、ほかのボタンを押しても効かないことがある（ブラウザが「流れている画面を止めるための押下」とみなす）ので、
// 譜面と棒の上では、指の動きをブラウザに送りの操作として扱わせない（動画の上では、ふつうにページを送れる）
for (const el of [viewerViewport, seekBox]) el.addEventListener("touchmove", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
mkStage.addEventListener("touchmove", (e) => { if (e.cancelable && ui.full) e.preventDefault(); }, { passive: false });

if (typeof ResizeObserver === "function") new ResizeObserver(() => layoutStage()).observe(mkStage);
window.addEventListener("resize", layoutStage);

window.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || tuneSheet.open || savedSheet.open) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || "");
  if (e.key === "Escape") {
    if (inkEdit) return;
    if (ui.full) setFullscreen(false);
    return;
  }
  if (typing || isGenerating) return;
  if (e.key === " " && e.target.tagName !== "BUTTON" && activeVideoItem) {
    e.preventDefault();
    togglePlay();
  }
});

// =========================================================
// 12. 譜面画像への書き込み（ペン・文字・消す・動かす）
//   位置は「譜面のどこか」で覚える（u：列の左端から、v：譜面の一番下から。どちらも列の幅を 1 とした長さ）ので、
//   並べ方・1列の高さを変えても譜面と一緒に動き、縮小して保存した画像にも同じ所に入る。
//   列の上下を重ねた所では、譜面と同じように両方の列に出る
// =========================================================
const INK_FONT = '"M PLUS 2", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif';
const INK_PEN_PX = [2.6, 4.2, 7];        // 書いた時の画面の上での太さ
const INK_TEXT_PX = [13, 17, 24];        // 文字の大きさ
const INK_LINE = 1.35, INK_PAD_X = 0.41, INK_PAD_Y = 0.24;   // 文字の行の高さ・まわりの余白（文字の大きさを 1 として）
const INK_INPUT_FONT = 20;               // 入力欄の文字の大きさ（iPhone で勝手に拡大されない 16px 以上。見た目の大きさは transform で合わせる）
const INK_HISTORY = 200;

const inkPanel = byId("inkPanel");
const inkInput = byId("inkInput");
const newInk = () => ({ items: [], undo: [], redo: [], dirty: false });
let inkTool = "pen";
let inkColor = "#ffd43b";
let inkSize = 1;
let inkStroke = null;      // 書いている途中の線
let inkSel = -1;           // 選んでいる文字
let inkEdit = null;        // 入力中の文字
let inkDrag = null;        // 動かしている文字・消している途中
let inkSkipClick = false;  // この後のクリックでは、新しい文字を置かない
let inkPenSeen = false;    // ペン（タッチペン）を使っている時は、指では書かずに動かす

const currentInk = () => (activeImageItem ? activeImageItem.ink : null);
const inkBusy = () => ui.write || Boolean(inkEdit);
// 指1本で譜面を動かせる時（ふだんと、書き込みの「動かす」）
const inkPanMode = () => !ui.write || inkTool === "hand";
function hasUnsavedInk() {
  for (const [, grp] of folderGroups) for (const img of grp.images) if (img.ink && img.ink.dirty && img.ink.items.length) return true;
  return false;
}

function setInkItems(items, before) {
  const k = currentInk();
  if (!k) return;
  k.undo.push(before || k.items);
  if (k.undo.length > INK_HISTORY) k.undo.shift();
  k.redo = [];
  k.items = items;
  k.dirty = true;
  showInkState();
  requestChartDraw();
}
function stepInk(from, to) {
  finishInkEdit();
  const k = currentInk();
  if (!k || !k[from].length) return;
  k[to].push(k.items);
  k.items = k[from].pop();
  k.dirty = true;
  inkSel = -1;
  showInkState();
  requestChartDraw();
}

function showInkState() {
  const k = currentInk();
  inkPanel.dataset.tool = inkTool;
  viewerViewport.dataset.tool = inkTool;
  for (const b of inkPanel.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === inkTool));
  for (const b of inkPanel.querySelectorAll("[data-color]")) b.setAttribute("aria-pressed", String(b.dataset.color === inkColor));
  for (const b of inkPanel.querySelectorAll("[data-size]")) b.setAttribute("aria-pressed", String(Number(b.dataset.size) === inkSize));
  for (const b of document.querySelectorAll('[data-ink="undo"]')) b.disabled = !k || !k.undo.length;
  for (const b of document.querySelectorAll('[data-ink="redo"]')) b.disabled = !k || !k.redo.length;
}

function startWriting() {
  if (!hasChart() || isGenerating) return;
  video.pause();
  ui.view = "chart";
  ui.write = true;
  if (inkTool === "hand") inkTool = "pen";
  showInkState();
  syncUi();
  refreshPlayhead();
}
function endWriting() {
  finishInkEdit();
  inkStroke = null;
  inkDrag = null;
  inkSel = -1;
  ui.write = false;
  syncUi();
  refreshPlayhead();
  requestChartDraw();
}
byId("inkStartBtn").addEventListener("click", startWriting);
for (const b of document.querySelectorAll("[data-ink]")) {
  b.addEventListener("click", () => {
    if (b.dataset.ink === "done") endWriting();
    else if (b.dataset.ink === "undo") stepInk("undo", "redo");
    else stepInk("redo", "undo");
  });
}
for (const b of inkPanel.querySelectorAll("[data-tool]")) {
  b.addEventListener("click", () => {
    finishInkEdit();
    inkTool = b.dataset.tool;
    if (inkTool !== "text" && inkTool !== "hand") inkSel = -1;
    showInkState();
    requestChartDraw();
  });
}
// 選んでいる文字があれば、その文字の色・大きさも変える
function changeSelectedText(change) {
  const k = currentInk();
  if (!k || inkSel < 0 || !k.items[inkSel] || k.items[inkSel].k !== "text") return;
  setInkItems(k.items.map((it, i) => (i === inkSel ? tuckText(freshInk(it, change(it))) : it)));
}
for (const b of inkPanel.querySelectorAll("[data-color]")) {
  b.addEventListener("click", () => {
    finishInkEdit();
    inkColor = b.dataset.color;
    changeSelectedText(() => ({ c: inkColor }));
    showInkState();
  });
}
for (const b of inkPanel.querySelectorAll("[data-size]")) {
  b.addEventListener("click", () => {
    finishInkEdit();
    inkSize = Number(b.dataset.size);
    changeSelectedText(() => ({ z: inkUnits(INK_TEXT_PX[inkSize]) }));
    showInkState();
  });
}

// ---- 形
const inkUnits = (px) => px / (view.s * masterChartData.cropW);       // 画面の px → 列の幅を 1 とした長さ
const freshInk = (it, change) => Object.assign({}, it, change, { _path: null, _box: null, _em: null });
// 線のなめらかな道（座標は u・−v）
function inkPath(it) {
  if (it._path) return it._path;
  const p = it.p, d = new Path2D();
  d.moveTo(p[0][0], -p[0][1]);
  if (p.length === 1) d.lineTo(p[0][0] + 1e-4, -p[0][1]);
  else if (p.length === 2) d.lineTo(p[1][0], -p[1][1]);
  else {
    for (let i = 1; i < p.length - 1; i++) d.quadraticCurveTo(p[i][0], -p[i][1], (p[i][0] + p[i + 1][0]) / 2, -(p[i][1] + p[i + 1][1]) / 2);
    const e = p[p.length - 1];
    d.lineTo(e[0], -e[1]);
  }
  return (it._path = d);
}
const inkMeasureCtx = document.createElement("canvas").getContext("2d");
// 文字の幅と、上からベースラインまで（文字の大きさを 1 として）
function textEm(it) {
  if (it._em) return it._em;
  inkMeasureCtx.font = `800 100px ${INK_FONT}`;
  const lines = it.s.split("\n");
  let w = 0;
  for (const s of lines) w = Math.max(w, inkMeasureCtx.measureText(s).width / 100);
  const m = inkMeasureCtx.measureText("あ");
  const up = (m.fontBoundingBoxAscent || 88) / 100, down = (m.fontBoundingBoxDescent || 24) / 100;
  return (it._em = { lines, w, base: (INK_LINE - up - down) / 2 + up });
}
// 範囲 [左, 右, 下, 上]（u・v）
function inkBox(it) {
  if (it._box) return it._box;
  if (it.k === "text") {
    const em = textEm(it);
    return (it._box = [it.u, it.u + (em.w + INK_PAD_X * 2) * it.z, it.v - (em.lines.length * INK_LINE + INK_PAD_Y * 2) * it.z, it.v]);
  }
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
  for (const [u, v] of it.p) {
    if (u < a) a = u;
    if (u > b) b = u;
    if (v < c) c = v;
    if (v > d) d = v;
  }
  const h = it.w / 2;
  return (it._box = [a - h, b + h, c - h, d + h]);
}
// どの列に描くか。線は写っている列すべて、文字は全部が入る列すべて（無ければ一番多く入る列）
function inkColumns(it, L, cropW) {
  if (L.mode === "single") return [0];
  const box = inkBox(it), lo = box[2] * cropW, hi = box[3] * cropW;
  const out = [];
  let best = 0, bestLen = -Infinity;
  for (let i = 0; i < L.numCols; i++) {
    const a = i * L.colStep, b = a + L.colMaxH;
    const len = Math.min(hi, b) - Math.max(lo, a);
    if (len > bestLen) { bestLen = len; best = i; }
    if (it.k === "text" ? lo >= a && hi <= b : len > 0) out.push(i);
  }
  return out.length ? out : [best];
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 書き込みを描く（画面にも、保存する画像にも同じ物を使う）。k：譜面の 1px を何 px で描くか
function paintInk(ctx, items, L, cropW, k, ox, oy, opts = {}) {
  const { sel = -1, hide = -1, view: size = null } = opts;
  const U = cropW * k;
  items.forEach((it, index) => {
    if (index === hide) return;
    const box = inkBox(it);
    for (const i of inkColumns(it, L, cropW)) {
      const r = L.rects[i];
      const left = ox + r.x * k;
      const base = oy + (r.y + r.h) * k + (L.mode === "single" ? 0 : i * L.colStep * k);   // v = 0 の高さ
      const x0 = left + box[0] * U, x1 = left + box[1] * U, y0 = base - box[3] * U, y1 = base - box[2] * U;
      if (size && (x1 < 0 || x0 > size[0] || y1 < 0 || y0 > size[1])) continue;
      const top = oy + r.y * k, bottom = oy + (r.y + r.h) * k, edge = Math.max(2, L.gap * k);
      const crosses = it.k !== "text" && (y0 < top - edge || y1 > bottom + edge);
      ctx.save();
      if (crosses) {
        // 列の上や下にはみ出た分は、となりの列の同じ所に出る
        ctx.beginPath();
        ctx.rect(x0 - 2, top - edge, x1 - x0 + 4, bottom - top + edge * 2);
        ctx.clip();
      }
      if (it.k === "text") {
        const em = textEm(it), fs = it.z * U;
        roundRectPath(ctx, x0, y0, x1 - x0, y1 - y0, INK_PAD_Y * fs);
        ctx.fillStyle = "rgba(5, 7, 11, 0.78)";
        ctx.fill();
        ctx.font = `800 ${fs}px ${INK_FONT}`;
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        ctx.fillStyle = it.c;
        em.lines.forEach((s, n) => ctx.fillText(s, x0 + INK_PAD_X * fs, y0 + (INK_PAD_Y + n * INK_LINE + em.base) * fs));
        if (index === sel) {
          const d = view.dpr;
          roundRectPath(ctx, x0 - 3 * d, y0 - 3 * d, x1 - x0 + 6 * d, y1 - y0 + 6 * d, INK_PAD_Y * fs + 2 * d);
          ctx.setLineDash([4 * d, 3 * d]);
          ctx.lineWidth = 1.5 * d;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        }
      } else {
        ctx.translate(left, base);
        ctx.scale(U, U);
        ctx.lineWidth = it.w;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = it.c;
        ctx.stroke(inkPath(it));
      }
      ctx.restore();
    }
  });
}

// 文字を、画像の中におさまる所へ寄せる（はみ出したままだと、保存した画像ではそこで切れてしまう）
function tuckText(it) {
  const L = chartMeta.plan, W = masterChartData.cropW;
  for (const i of inkColumns(it, L, W)) {
    const box = inkBox(it), r = L.rects[i];
    const base = r.y + r.h + (L.mode === "single" ? 0 : i * L.colStep);
    const left = r.x + box[0] * W, right = r.x + box[1] * W, top = base - box[3] * W, bottom = base - box[2] * W;
    const dx = left < 0 ? -left : right > L.W ? Math.max(L.W - right, -left) : 0;
    const dy = top < 0 ? -top : bottom > L.H ? Math.max(L.H - bottom, -top) : 0;
    if (dx || dy) it = freshInk(it, { u: it.u + dx / W, v: it.v - dy / W });
  }
  return it;
}

// ---- 指・マウス
function inkPoint(e, col = -1) {
  const p = masterPointAt(e.clientX, e.clientY, col), W = masterChartData.cropW;
  return { col: p.col, u: p.x / W, v: p.Y / W };
}
// 押した所にある文字（となりの列にはみ出して出ている所でも当たるように、出ている列ごとに見る）
function textAtPoint(e) {
  const items = currentInk().items, pad = inkUnits(6), L = chartMeta.plan, W = masterChartData.cropW;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].k !== "text") continue;
    const b = inkBox(items[i]);
    for (const col of inkColumns(items[i], L, W)) {
      const q = inkPoint(e, col);
      if (q.u >= b[0] - pad && q.u <= b[1] + pad && q.v >= b[2] - pad && q.v <= b[3] + pad) return { index: i, col };
    }
  }
  return null;
}

// 書く・消す・文字を動かす時は true（false なら譜面を動かす）
function inkPointerDown(e) {
  if (e.pointerType === "pen") inkPenSeen = true;
  if (!ui.write || !currentInk()) return false;
  inkSkipClick = Boolean(inkEdit);
  if (inkEdit) {
    finishInkEdit();
    return true;
  }
  if (inkPenSeen && e.pointerType === "touch") {
    inkSkipClick = true;
    return false;
  }
  if (!video.paused) video.pause();
  if (inkTool === "pen") {
    const q = inkPoint(e);
    inkSel = -1;
    inkStroke = { k: "pen", c: inkColor, w: inkUnits(INK_PEN_PX[inkSize]), p: [[q.u, q.v]], col: q.col, at: performance.now(), len: 0, x: e.clientX, y: e.clientY };
    requestChartDraw();
    return true;
  }
  if (inkTool === "erase") {
    const at = { clientX: e.clientX, clientY: e.clientY };
    inkDrag = { m: "erase", before: currentInk().items, last: at };
    eraseAlong(at, at);
    return true;
  }
  const hit = textAtPoint(e);
  if (hit) {
    inkSkipClick = true;
    const it = currentInk().items[hit.index];
    inkDrag = { m: "text", i: hit.index, was: inkSel === hit.index, before: currentInk().items, u: it.u, v: it.v, q: inkPoint(e, hit.col), col: hit.col, x: e.clientX, y: e.clientY, moved: false };
    inkSel = hit.index;
    requestChartDraw();
    return true;
  }
  if (inkSel >= 0) {
    inkSel = -1;
    requestChartDraw();
  }
  if (inkTool === "text") {
    inkDrag = { m: "tap", x: e.clientX, y: e.clientY };
    return true;
  }
  return false;
}
function inkPointerMove(e) {
  if (inkStroke) {
    const list = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const ev of list.length ? list : [e]) {
      const step = Math.hypot(ev.clientX - inkStroke.x, ev.clientY - inkStroke.y);
      if (step < 1.2) continue;
      const q = inkPoint(ev, inkStroke.col);
      inkStroke.p.push([q.u, q.v]);
      inkStroke.len += step;
      inkStroke.x = ev.clientX;
      inkStroke.y = ev.clientY;
    }
    inkStroke._path = inkStroke._box = null;
    requestChartDraw();
    return;
  }
  const d = inkDrag;
  if (!d) return;
  if (d.m === "erase") {
    const at = { clientX: e.clientX, clientY: e.clientY };
    eraseAlong(d.last, at);
    d.last = at;
  } else if (d.m === "tap") {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) inkSkipClick = true;
  } else if (d.m === "text") {
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    const q = inkPoint(e, d.col), k = currentInk();
    k.items = k.items.map((it, i) => (i === d.i ? freshInk(it, { u: d.u + q.u - d.q.u, v: d.v + q.v - d.q.v }) : it));
    requestChartDraw();
  }
}
function inkPointerUp(e) {
  if (inkStroke) {
    const s = inkStroke;
    inkStroke = null;
    if (e.type !== "pointercancel" || s.len > 24) setInkItems(currentInk().items.concat([{ k: "pen", c: s.c, w: s.w, p: s.p }]));
    else requestChartDraw();
    return;
  }
  const d = inkDrag;
  inkDrag = null;
  if (!d) return;
  const k = currentInk();
  if (d.m === "erase") {
    if (k.items !== d.before) setInkItems(k.items, d.before);
  } else if (d.m === "text") {
    if (d.moved) setInkItems(k.items.map((it, i) => (i === d.i ? tuckText(it) : it)), d.before);
    else if (d.was && inkTool === "text" && e.type !== "pointercancel") pendingTextEdit = { index: d.i, col: d.col };
  }
}
// 2本目の指が触れた時：書き始めたばかりの線は無かったことにして、拡大・移動に切り替える
function inkCancelForPinch() {
  inkSkipClick = true;
  pendingTextEdit = null;
  if (inkStroke) {
    const s = inkStroke;
    inkStroke = null;
    if (performance.now() - s.at > 350 && s.len > 40) setInkItems(currentInk().items.concat([{ k: "pen", c: s.c, w: s.w, p: s.p }]));
    else requestChartDraw();
  }
  if (inkDrag) {
    const k = currentInk();
    if (inkDrag.before && k.items !== inkDrag.before) setInkItems(k.items, inkDrag.before);
    inkDrag = null;
  }
}

// なぞった所（画面の上の from 〜 to）にかかる線・文字を消す
function eraseAlong(from, to) {
  const k = currentInk(), r = inkUnits(11);
  const dist = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / L2, 0, 1) : 0;
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  };
  const cross = (p1, p2, p3, p4) => {
    const o = (p, q, s) => Math.sign((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]));
    return o(p1, p2, p3) !== o(p1, p2, p4) && o(p3, p4, p1) !== o(p3, p4, p2);
  };
  // 列ごとに、なぞった所をその列の座標で見る（となりの列にはみ出した線も、見えている所で消せるように）
  const byCol = new Map();
  const hitIn = (it, col) => {
    if (!byCol.has(col)) byCol.set(col, [inkPoint(from, col), inkPoint(to, col)]);
    const [a, b] = byCol.get(col), A = [a.u, a.v], B = [b.u, b.v];
    const lo = [Math.min(a.u, b.u) - r, Math.min(a.v, b.v) - r], hi = [Math.max(a.u, b.u) + r, Math.max(a.v, b.v) + r];
    const x = inkBox(it);
    if (x[0] > hi[0] || x[1] < lo[0] || x[2] > hi[1] || x[3] < lo[1]) return false;
    if (it.k === "text") return true;
    const lim = r + it.w / 2;
    for (let i = 0; i < it.p.length; i++) {
      const p = it.p[i], q = it.p[i + 1] || p;
      if (dist(p[0], p[1], a.u, a.v, b.u, b.v) < lim || dist(a.u, a.v, p[0], p[1], q[0], q[1]) < lim || dist(b.u, b.v, p[0], p[1], q[0], q[1]) < lim || cross(p, q, A, B)) return true;
    }
    return false;
  };
  const L = chartMeta.plan, W = masterChartData.cropW;
  const rest = k.items.filter((it) => !inkColumns(it, L, W).some((col) => hitIn(it, col)));
  if (rest.length === k.items.length) return;
  k.items = rest;
  requestChartDraw();
}

// ---- 文字の入力
// 入力欄は「押した時」ではなくクリックで出す（押した時に出すと、その直後にブラウザが入力欄から外してしまう）
let pendingTextEdit = null;
viewerViewport.addEventListener("click", (e) => {
  if (!ui.write || !currentInk() || e.target === inkInput) return;
  if (pendingTextEdit) {
    const p = pendingTextEdit;
    pendingTextEdit = null;
    openInkEdit(p.index, p.col);
    return;
  }
  if (inkTool !== "text" || inkSkipClick) return;
  const q = inkPoint(e), z = inkUnits(INK_TEXT_PX[inkSize]);
  // 押した所が、文字の左上の少し内側になるように置く
  openInkEdit(-1, q.col, { k: "text", c: inkColor, z, u: q.u - INK_PAD_X * z, v: q.v + (INK_PAD_Y + INK_LINE / 2) * z, s: "" });
});
function openInkEdit(index, col, fresh = null) {
  const k = currentInk(), old = fresh || k.items[index];
  if (!old) return;
  const it = freshInk(old, {});
  inkEdit = { index, col, it, before: k.items };
  inkSel = index;
  inkInput.value = it.s;
  inkInput.style.color = it.c;
  inkInput.hidden = false;
  placeInkInput();
  inkInput.focus({ preventScroll: false });
  inkInput.setSelectionRange(it.s.length, it.s.length);
  requestChartDraw();
}
function placeInkInput(typed = false) {
  if (!inkEdit || !chartMeta.plan) return;
  const { it, col } = inkEdit, L = chartMeta.plan, r = L.rects[col] || L.rects[0], W = masterChartData.cropW;
  let x = view.x + (r.x + it.u * W) * view.s;
  let y = view.y + (r.y + r.h - (it.v * W - (L.mode === "single" ? 0 : col * L.colStep))) * view.s;
  const fs = it.z * W * view.s;
  inkMeasureCtx.font = `800 100px ${INK_FONT}`;
  const lines = inkInput.value.split("\n");
  const w = Math.max(3, ...lines.map((s) => inkMeasureCtx.measureText(s).width / 100 + 0.8));
  if (typed) {
    // 書いているうちに画面（か画像）の右・下からはみ出す時は、はみ出した分だけ左・上へずらす
    const boxW = (w + INK_PAD_X * 2) * fs, boxH = (lines.length * INK_LINE + INK_PAD_Y * 2) * fs;
    const maxX = Math.min(view.w - 6, view.x + L.W * view.s), maxY = Math.min(view.h - 6, view.y + L.H * view.s);
    const dx = Math.min(0, Math.max(maxX - (x + boxW), 6 - x)), dy = Math.min(0, Math.max(maxY - (y + boxH), 6 - y));
    if (dx || dy) {
      it.u += dx / (W * view.s);
      it.v -= dy / (W * view.s);
      x += dx;
      y += dy;
    }
  }
  inkInput.rows = lines.length;
  inkInput.style.fontSize = `${INK_INPUT_FONT}px`;
  inkInput.style.width = `${w * INK_INPUT_FONT}px`;
  inkInput.style.height = `${lines.length * INK_LINE * INK_INPUT_FONT}px`;
  inkInput.style.transform = `translate(${x}px, ${y}px) scale(${fs / INK_INPUT_FONT})`;
}
function finishInkEdit() {
  if (!inkEdit) return;
  const { index, it, before } = inkEdit, k = currentInk();
  inkEdit = null;
  const s = inkInput.value.replace(/\s+$/, "");
  inkInput.hidden = true;
  inkInput.blur();
  // 入力中にブラウザが画面の中身をずらしていることがあるので、戻す
  for (const el of [mkStage, viewerViewport]) el.scrollTop = el.scrollLeft = 0;
  if (!k) return;
  if (!s) {
    inkSel = -1;
    if (index >= 0) setInkItems(k.items.filter((x, i) => i !== index), before);
  } else if (index < 0) {
    inkSel = k.items.length;
    setInkItems(k.items.concat([tuckText(freshInk(it, { s }))]), before);
  } else if (s !== it.s) {
    setInkItems(k.items.map((x, i) => (i === index ? tuckText(freshInk(it, { s })) : x)), before);
  }
  requestChartDraw();
}
inkInput.addEventListener("input", () => placeInkInput(true));
inkInput.addEventListener("blur", finishInkEdit);
inkInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) {
    e.preventDefault();
    e.stopPropagation();
    finishInkEdit();
  }
});

window.addEventListener("keydown", (e) => {
  if (!ui.write || inkEdit || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || "")) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === "z" || key === "y")) {
    e.preventDefault();
    if (key === "y" || e.shiftKey) stepInk("redo", "undo");
    else stepInk("undo", "redo");
  } else if ((e.key === "Delete" || e.key === "Backspace") && inkSel >= 0 && currentInk().items[inkSel]) {
    e.preventDefault();
    const at = inkSel;
    inkSel = -1;
    setInkItems(currentInk().items.filter((x, i) => i !== at));
  }
});

// ---- 文字の形（Google Fonts は使う文字の分だけ届くので、保存の前に、書いた文字の分がそろうのを待つ）
async function loadInkFont(items) {
  const text = Array.from(new Set(items.filter((it) => it.k === "text").map((it) => it.s).join(""))).join("");
  if (!text || !document.fonts || typeof document.fonts.load !== "function") return;
  await Promise.race([document.fonts.load(`800 ${INK_INPUT_FONT}px "M PLUS 2"`, text).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  for (const it of items) if (it.k === "text") it._em = it._box = null;
}
if (document.fonts && typeof document.fonts.addEventListener === "function") {
  document.fonts.addEventListener("loadingdone", () => {
    const k = currentInk();
    if (!k || !k.items.some((it) => it.k === "text")) return;
    for (const it of k.items) if (it.k === "text") it._em = it._box = null;
    requestChartDraw();
  });
}

// ---- 作り直した時：前の譜面の書き込みを、同じ時刻・同じレーンの所へ移す
function carryInk(oldInk, from, to) {
  const ink = newInk();
  if (!oldInk || !oldInk.items.length || !from || !to) return ink;
  const a = buildDisplayTimeMap(from.timeToYMap), b = buildDisplayTimeMap(to.timeToYMap);
  const scale = from.frameH > 0 && to.frameH > 0 ? to.frameH / from.frameH : to.cropW / from.cropW;
  const knowX = typeof from.originX === "number" && typeof to.originX === "number";
  const moveY = (Y) => {
    if (!a || !b) return Y * scale;
    const t = displayMapTime(a, Y) + (to.soundLag || 0) - (from.soundLag || 0); // ★ v118: 音に合わせてずらした分は戻して、同じ絵の所どうしを比べる
    const start = b.t0, end = b.t0 + (b.ys.length - 1) * b.dt;
    const v = estimateScrollPxPerSec(b);
    return displayMapY(b, t) + (Y - displayMapY(a, displayMapTime(a, Y))) * scale + (t < start ? t - start : t > end ? t - end : 0) * v;
  };
  const u2 = (u) => (knowX ? ((u * from.cropW + from.originX) * scale - to.originX) / to.cropW : u);
  const len = (x) => x * from.cropW * scale / to.cropW;
  for (const it of oldInk.items) {
    // 形をゆがめないように、真ん中の動いた分だけまとめて動かす
    const box = inkBox(it), Yc = ((box[2] + box[3]) / 2) * from.cropW, Yn = moveY(Yc);
    if (Yn < -to.cropW * 0.2 || Yn > to.totalHeight + to.cropW * 0.2) continue;
    const v2 = (v) => (Yn + (v * from.cropW - Yc) * scale) / to.cropW;
    if (it.k === "text") ink.items.push(freshInk(it, { u: u2(it.u), v: v2(it.v), z: len(it.z) }));
    else ink.items.push(freshInk(it, { p: it.p.map(([u, v]) => [u2(u), v2(v)]), w: len(it.w) }));
  }
  ink.dirty = ink.items.length > 0;
  return ink;
}

// =========================================================
// 13. 画像を保存（書き込みも入れて、20MB 未満の PNG にする）
// =========================================================
const saveBtns = Array.from(document.querySelectorAll("[data-save]"));
let isSaving = false;

async function chartPngForSave() {
  const mData = masterChartData, plan = chartMeta.plan, ink = currentInk();
  const c = document.createElement("canvas");
  let base = null;
  try {
    if (ink && ink.items.length) await loadInkFont(ink.items);
    if (chartMeta.fromImage && activeImageItem.file) {
      // 開いた画像を並べ直していない時：元の画像の上に書き込みだけを足す（画素はそのまま）
      if ((!ink || !ink.items.length) && activeImageItem.file.type === "image/png" && activeImageItem.file.size < MAX_CHART_PNG_BYTES && !plan.renewed) return activeImageItem.file;
      base = await decodeImageFile(activeImageItem.file);
    }
    if (IS_IOS_FAMILY) dropMips(mData);   // 保存する画像のキャンバスの分を空ける（iPhone はキャンバスの合計に上限がある）
    const draw = (maxScale) => {
      if (!base) {
        const l = renderChartLayout(mData, c, plan, maxScale, ink);
        embedTimestampsIntoCanvas(c, Object.assign({}, mData, { layout: l.layoutMeta }));
        return l.renderScale;
      }
      const a = allocateChartCanvas(c, plan.W, plan.H, "#05070b", maxScale);
      a.ctx.save();
      a.ctx.scale(a.scale, a.scale);
      a.ctx.drawImage(base, 0, 0);
      if (ink && ink.items.length) paintInk(a.ctx, ink.items, plan, mData.cropW, 1, 0, 0);
      a.ctx.restore();
      // 書き込みで画素が変わるので、時刻の情報を埋め込み直す（元の画像に入っていた物。★ v118: 今の位置の高さなどが分かり直していれば、それも）
      if (plan.meta) embedTimestampsIntoCanvas(c, Object.assign({}, plan.meta, { layout: plan.meta.layout ? Object.assign({}, plan.meta.layout, { s: Number(((plan.meta.layout.s || 1) * a.scale).toFixed(6)) }) : null }));
      return a.scale;
    };
    return (await chartPngUnderLimit(c, draw)).blob;
  } finally {
    if (base && base.close) base.close();
    c.width = 0;
    c.height = 0;
  }
}

async function saveChartImage() {
  if (isGenerating || isSaving || !hasChart() || !activeImageItem) return;
  finishInkEdit();
  isSaving = true;
  const labels = saveBtns.map((b) => b.textContent);
  for (const b of saveBtns) {
    b.disabled = true;
    b.textContent = "保存の準備中…";
  }
  // ボタンの文字が変わってから、重い処理を始める
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    const img = activeImageItem, ink = img.ink, items = ink && ink.items;
    const blob = await chartPngForSave();
    if (!blob) throw canvasMemoryError();
    const prefix = activeFolderName ? String(activeFolderName).split("/").pop() : "Proseka_Chart";
    downloadBlob(blob, `${prefix}.png`);
    if (ink && ink.items === items) ink.dirty = false;
    showNote("");
    openSheet(savedSheet);
  } catch (err) {
    showNote(`画像を保存できませんでした: ${err && err.message ? err.message : err}`);
  } finally {
    isSaving = false;
    saveBtns.forEach((b, i) => {
      b.disabled = false;
      b.textContent = labels[i];
    });
  }
}
for (const b of saveBtns) b.addEventListener("click", saveChartImage);

// =========================================================
// 14. はじめ
// =========================================================
try {
  const saved = localStorage.getItem(LOCAL_STORAGE_SETTINGS_KEY);
  if (saved) applySettingsObject(JSON.parse(saved));
} catch (e) {}
showCrop();
showTuneValues();
showInkState();
showTrim();
renderFileList();
syncUi();
updateTransport(true);
