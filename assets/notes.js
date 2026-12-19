// ノーツの配置（★ v87 新規作成）
//   記事の「ノーツの配置」ブロック（t: "notes"）を描き、置く・動かす・エラーを調べる部品。
//   記事を書くページ（write.js）と、記事のページ（app.js）が、必要な時だけ読み込んで window.CVNotes を使う。
//   ・作り方は ChartMaker（譜面制作ツール）に合わせた。Tick（1小節 = 3840）・12レーン・ノーツの形（タップ・スライド）・
//     スライドの曲がり方（直線・加速・減速）・エラーの条件式（exists(other.gap_ticks == 0 and ...) など）は ChartMaker と同じ。
//     条件式を読んで調べる部分（ルールエンジン）は ChartMaker の物をそのまま写している
//   ・記事に要る分だけにした：BPM は1つ・4/4 拍子・小節は8つまで・レイヤー・音・再生・判定幅の帯などは無し
//   ・ノーツの種類・判定・エラーの条件・見た目は、ChartMaker の譜面「My Rhythm Chart #1」のノーツ設定とノーツのデザインを写した物（下の PRESETS_RAW・NOTE_STYLES）。
//     ChartMaker で条件を変えた時は、ここも同じように書き換える
//   ・ブロックの形：{ t: "notes", m: 小節の数(1〜8), div: 細かさ(4/8/12/16/24/32), bpm, z: 縦の間隔(1/1.5/2),
//       move: 読む人が動かせるか, err: エラーを表示するか（★ v88: 書く画面でも、オンの時だけ出す）, jv: 判定幅を表示するか（★ v88）,
//       notes: [ノーツ], cfg?: 詳細（★ v88） }
//   ★ v88: 詳細の画面（cfg）。ノーツの種類ごとに、判定幅・ノーツのデザイン・エラーの条件式をこの配置だけ変えられる。
//     cfg: { presets: { ノーツの種類: { color, colorOpacity, judgment, judgeWidthExtTotal, errorRules, style, …（スライドは gold・slideStart… など） } } }
//     書いていない所は、下の PRESETS_RAW・NOTE_STYLES のまま
//   ★ v89: 詳細でノーツの種類を足せる（cfg.custom: [{ id: "u1"〜"u8", name, base: もとにした種類, tapKind?, tapCenterMark? }]。
//     変えた所は、ほかの種類と同じく cfg.presets[id] に入る）。条件式の欄は VS Code のような入力欄（色分け・候補・波線）。
//     ノーツの端をつかんで幅を変えられる。縦の間隔（z）は 0.5〜4 倍で自由に
//     ノーツ：{ type: "tap", presetId, tick, lane(1〜12), width, flickDir? } か
//            { type: "slide", presetId: "slide", points: [{ tick, lane, width, curve, relayStyle? }], startTapPresetId, endTapPresetId, colorIndex, flickDir? }
(() => {
  "use strict";
  if (window.CVNotes) return;

  // ==================== ノーツ設定（ChartMaker の譜面から写した物） ====================
  //   id は短くした：tap 通常タップ・extap 金タップ・trace トレース・flick 通常フリック・exflick 金フリック・
  //   tflick トレースフリック・nojudge 無判定・slide スライド
  const PRESETS_RAW = [
    {"id": "tap", "name": "通常タップ", "type": "tap", "color": "#b3f4ff", "colorOpacity": 1, "codeId": "TAP", "tapKind": "tap", "tapCenterMark": "none", "placeAlone": true, "placeAsStart": false, "placeAsEnd": false, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 5, "perfectMinusF": 5, "greatPlusF": 10, "greatMinusF": 10, "goodPlusF": 13, "goodMinusF": 13, "badPlusF": 15, "badMinusF": 15}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}]},
    {"id": "extap", "name": "金タップ", "type": "tap", "color": "#f59e0b", "colorOpacity": 1, "codeId": "EXTAP", "tapKind": "tap", "tapCenterMark": "none", "placeAlone": true, "placeAsStart": false, "placeAsEnd": false, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 6.6, "perfectMinusF": 6.6, "greatPlusF": 9, "greatMinusF": 9, "goodPlusF": 13, "goodMinusF": 13, "badPlusF": 15, "badMinusF": 15}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}]},
    {"id": "trace", "name": "トレース", "type": "tap", "color": "#00a33f", "colorOpacity": 1, "codeId": "TAP", "tapKind": "trace", "tapCenterMark": "dot", "placeAlone": true, "placeAsStart": true, "placeAsEnd": true, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 10, "perfectMinusF": 10, "greatPlusF": 10, "greatMinusF": 10, "goodPlusF": 10, "goodMinusF": 10, "badPlusF": 10, "badMinusF": 10}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "ノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}, {"id": "rule-1794182136371-3-3v37", "enabled": true, "condition": "exists(\n  self.is_end\n  & other.is_tap\n  & other.dir == 0\n  & other.lane_gap == 0\n  & other.lane_overlap == 0\n)", "message": "前後のノーツと判定が重なっています", "solution": "ノーツの間隔を広げるか、横の拡張幅・BAD の幅を小さくしてください。"}]},
    {"id": "flick", "name": "通常フリック", "type": "tap", "color": "#fe5d85", "colorOpacity": 1, "codeId": "TAP", "tapKind": "flick", "tapCenterMark": "flick", "placeAlone": true, "placeAsStart": false, "placeAsEnd": false, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 5, "perfectMinusF": 5, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 14, "goodMinusF": 14, "badPlusF": 15, "badMinusF": 15}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}]},
    {"id": "exflick", "name": "金フリック", "type": "tap", "color": "#f4e543", "colorOpacity": 1, "codeId": "TAP", "tapKind": "flick", "tapCenterMark": "none", "placeAlone": true, "placeAsStart": false, "placeAsEnd": false, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 7, "perfectMinusF": 7, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 14, "goodMinusF": 14, "badPlusF": 15, "badMinusF": 15}, "errorRules": []},
    {"id": "tflick", "name": "トレースフリック", "type": "tap", "color": "#ff57c1", "colorOpacity": 1, "codeId": "TAP", "tapKind": "traceFlick", "tapCenterMark": "flickDot", "placeAlone": true, "placeAsStart": false, "placeAsEnd": true, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 13, "perfectMinusF": 13, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 13, "goodMinusF": 13, "badPlusF": 13, "badMinusF": 13}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}]},
    {"id": "nojudge", "name": "無判定", "type": "tap", "color": "#8a8a8a", "colorOpacity": 0.1, "codeId": "TAP", "tapKind": "tap", "tapCenterMark": "none", "placeAlone": true, "placeAsStart": true, "placeAsEnd": true, "judgeWidthExtTotal": 1, "judgment": {"perfectPlusF": 12, "perfectMinusF": 12, "greatPlusF": 12, "greatMinusF": 12, "goodPlusF": 12, "goodMinusF": 12, "badPlusF": 12, "badMinusF": 12}, "errorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "self.end_merged and grid_late(8) <= 15f and exists(other.merged and other.is_end and other.dir == -1 and other.judge_lane_overlap > 0 and other.gap <= 15f)", "message": "中間抜け", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}]},
    {"id": "slide", "name": "スライド", "type": "slide", "color": "#8affc2", "colorOpacity": 1, "codeId": "SLIDE", "judgeWidthExtTotal": 1, "slideBodyWidthExtTotal": 2, "slideStartWidthExtTotal": 1, "slideEndWidthExtTotal": 1, "startTapPresetId": "none", "endTapPresetId": "nojudge", "mergeableStartTapIds": ["trace", "nojudge"], "mergeableEndTapIds": ["trace", "nojudge"], "slideColors": ["#8affc2", "#fef3a9"], "slideStartLook": "note", "slideEndLook": "note", "slideRelayStyle": "none", "judgment": {"perfectPlusF": 7, "perfectMinusF": 7, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 14, "goodMinusF": 14, "badPlusF": 15, "badMinusF": 15}, "slideStartJudgment": {"perfectPlusF": 7, "perfectMinusF": 7, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 14, "goodMinusF": 14, "badPlusF": 15, "badMinusF": 15}, "slideEndJudgment": {"perfectPlusF": 7, "perfectMinusF": 7, "greatPlusF": 13, "greatMinusF": 13, "goodPlusF": 14, "goodMinusF": 14, "badPlusF": 15, "badMinusF": 15}, "slideStartErrorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}], "slideEndErrorRules": [{"id": "rule-overlap-same", "enabled": true, "condition": "exists(other.gap_ticks == 0 and other.lane_overlap > 0)", "message": "同じタイミング・同じレーンでノーツが重なっています", "solution": "ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。"}], "slideHoldErrorRules": []}
  ];
  const NOTE_STYLES = {
    tap: {"thickness": 0.8, "useNoteColor": false, "fill": "#f2fafc", "alpha": 1, "border": "#acc4fb", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#ffffff", "dotShape": "circle", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1, "arrowBorder": "#ffffff"},
    extap: {"thickness": 0.8, "useNoteColor": false, "fill": "#fef5c8", "alpha": 1, "border": "#d7aa6a", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#ffae00", "dotShape": "circle", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1, "arrowBorder": "#ffffff"},
    trace: {"thickness": 0.6, "useNoteColor": false, "fill": "#42ff94", "alpha": 1, "border": "#228000", "borderWidth": 2.5, "noBorder": false, "glow": 7, "glowColor": "#38ff84", "dotShape": "diamond", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1, "arrowBorder": "#ffffff"},
    flick: {"thickness": 0.8, "useNoteColor": false, "fill": "#ff94ad", "alpha": 1, "border": "#e48686", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#fe9a9a", "dotShape": "circle", "dotColor": "", "dotSize": 2, "arrowShape": "triangle", "arrowColor": "", "arrowSize": 1.3, "arrowBorder": "#ffffff"},
    exflick: {"thickness": 0.8, "useNoteColor": true, "fill": "#f2fafc", "alpha": 1, "border": "#fbd6ac", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#fee258", "dotShape": "circle", "dotColor": "", "dotSize": 2, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1.3, "arrowBorder": "#ffffff"},
    slide: {"thickness": 0.85, "useNoteColor": true, "fill": "#f2fafc", "alpha": 1, "border": "#62f37f", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#42ff71", "dotShape": "diamond", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1, "arrowBorder": "#ffffff"},
    nojudge: {"thickness": 0.6, "useNoteColor": true, "fill": "#f2fafc", "alpha": 1, "border": "#acc4fb", "borderWidth": 2.5, "noBorder": true, "glow": 0, "glowColor": "#ffffff", "dotShape": "circle", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1, "arrowBorder": "#ffffff"},
    tflick: {"thickness": 0.6, "useNoteColor": true, "fill": "#f2fafc", "alpha": 1, "border": "#fbacac", "borderWidth": 2.5, "noBorder": false, "glow": 15, "glowColor": "#ff3838", "dotShape": "diamond", "dotColor": "", "dotSize": 1, "arrowShape": "chevron", "arrowColor": "", "arrowSize": 1.3, "arrowBorder": "#ffffff"}
  };

  // ==================== ChartMaker と同じ決まり ====================
  const TICKS_PER_MEASURE = 3840;
  const TICKS_PER_WHOLE = 3840;
  const BEATS_PER_MEASURE = 4;
  const TICKS_PER_BEAT = TICKS_PER_MEASURE / BEATS_PER_MEASURE;
  const FPS_BASE = 120;
  const NUM_LANES = 12;
  const DEFAULT_NOTE_WIDTH = 3;
  const SELECT_COLOR = "#f2c94c";
  const ERR_COLOR = "#e5534b";
  // 記事のブロックの決まり（Bot の utils/articleFile.js の cleanNotesBlock と同じ）
  const MAX_MEASURES = 8, MAX_NOTES = 300, MAX_POINTS = 32;
  const DIVS = [4, 8, 12, 16, 24, 32];
  const ZOOM_MIN = 0.5, ZOOM_MAX = 4; // ★ v89: 縦の間隔は 0.5〜4 倍（0.1 ごと）
  const cleanZoom = (v) => { const n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN; return Number.isFinite(n) ? Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) * 10) / 10 : 1; };
  const FLICK_DIRS = ["up", "upLeft", "upRight"];
  const CURVES = ["linear", "easeIn", "easeOut"];

  // 調べる時の譜面（runAllErrorChecks の前に setChart で入れ替える）
  let NUM_MEASURES = 2;
  let TOTAL_TICKS = NUM_MEASURES * TICKS_PER_MEASURE;
  let timeMap = { measures: [], tempos: [] };
  let state = { bpm: 160, notes: [], presets: PRESETS_RAW };
  const pluginOuterLanes = 0; // 「レーンの外側」は使わない
  const LEGACY_RULE_NAMES = new Set(); // 以前の書き方の式は使わない
  const framesToMs = (frames) => (Math.max(0, Number(frames) || 0) * 1000) / FPS_BASE;
  const isNoteVisible = () => true; // レイヤーは使わない
  function isNoteOutsideLanes(note) {
    if (!note) return false;
    const pts = note.type === "slide" ? (note.points || []) : [note];
    return pts.some((p) => p.lane < 1 || p.lane + p.width - 1 > NUM_LANES);
  }
  function getPresetById(id) { return state.presets.find((p) => p.id === id) || state.presets[0]; }
  function getLayerById() { return { name: "" }; }
  // BPM は1つ・4/4 拍子（ChartMaker の rebuildTimeMap の、テンポと拍子を変えない時と同じ）
  function setChart(notes, bpm, measures, presets = PRESETS_RAW) {
    NUM_MEASURES = measures;
    TOTAL_TICKS = measures * TICKS_PER_MEASURE;
    state = { bpm, notes, presets };
    const ms = [];
    for (let m = 0; m < measures; m++) ms.push({ index: m, start: m * TICKS_PER_MEASURE, length: TICKS_PER_MEASURE, end: (m + 1) * TICKS_PER_MEASURE, num: 4, den: 4, beatTicks: TICKS_PER_BEAT });
    timeMap = { measures: ms, tempos: [{ tick: 0, bpm, ms: 0, msPerBeat: 60000 / bpm }] };
  }
  setChart([], 160, 2);

  // 同じノーツ設定を何度も整えない（ChartMaker では描くたびに整えるが、ここでは設定が変わらないので覚えておく）
  const NORM_CACHE = new WeakMap(); // ★ v88: 配置ごとにノーツ設定を作るので、使わなくなった物は消えるように
  function normalizePreset(p) {
    if (!p) return normalizePresetRaw(PRESETS_RAW[0]);
    let v = NORM_CACHE.get(p);
    if (!v) { v = normalizePresetRaw(p); NORM_CACHE.set(p, v); }
    return v;
  }

// ---- ChartMaker から写した部分（ここから） ----

  function getDefaultErrorRulesForType(type = 'tap') {
    const commonRules = [
      {
        id: 'rule-overlap-same',
        enabled: true,
        condition: 'exists(other.gap_ticks == 0 and other.lane_overlap > 0)',
        message: '同じタイミング・同じレーンでノーツが重なっています',
        solution: 'ノーツのレーン位置をずらすか、重なっている片方のノーツを削除してください。'
      },
      {
        id: 'rule-judge-conflict',
        enabled: true,
        condition: 'exists(other.dir != 0 and overlap(self.bad, other.bad))',
        message: '前後のノーツと BAD 判定が重なっています（{other.name} と {other.gap}f 差）',
        solution: 'ノーツ間のTick間隔を広げるか、レーンを離す・判定幅（BADや横拡張幅）を小さくしてください。'
      },
      {
        id: 'rule-8th-offbeat',
        enabled: true,
        condition: 'grid_dist(8) > 0',
        message: '8分音符の線から {grid_dist(8)}f 外れています',
        solution: '8分の線に置く場合はグリッドを 1/8 にしてください（少しのズレだけ見つけたい時は between(grid_dist(8), 0.1f, 4f) に変更）。'
      }
    ];
    if (type === 'slide') {
      commonRules.push({
        id: 'rule-slide-fast',
        enabled: true,
        condition: 'seg.shift >= 6 and seg.time < 10f',
        message: 'スライドの横移動が急すぎます（{seg.time}f で {seg.shift} レーン）',
        solution: '中継点のタイミング間隔を広げるか、移動レーン幅を緩やかにしてください。'
      });
    }
    return commonRules;
  }

  function tempoIndexAt(tick) {
    const list = timeMap.tempos;
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // 曲の頭（0t）からの時間（ms）。テンポが変わる位置をまたいでも正しく計算する
  function ticksToMs(tick) {
    const t = timeMap.tempos[tempoIndexAt(tick)];
    return t.ms + ((tick - t.tick) / TICKS_PER_BEAT) * t.msPerBeat;
  }

  function ticksToFrames(tick) {
    return (ticksToMs(tick) * FPS_BASE) / 1000;
  }

  // 時間（ms）→ Tick（小数のまま）
  function msToTicksExact(ms) {
    const list = timeMap.tempos;
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].ms <= ms) lo = mid;
      else hi = mid - 1;
    }
    const t = list[lo];
    return t.tick + ((ms - t.ms) / t.msPerBeat) * TICKS_PER_BEAT;
  }

  function msToTicks(ms) {
    return Math.round(msToTicksExact(ms));
  }

  // 2 つの Tick の間の時間（ms・絶対値）。同じテンポの中では Tick の差から直接求める（BPM 一定の時と同じ結果になる）
  function durationMs(tickA, tickB) {
    const a = Math.min(tickA, tickB);
    const b = Math.max(tickA, tickB);
    const ia = tempoIndexAt(a);
    if (ia === tempoIndexAt(b)) return ((b - a) / TICKS_PER_BEAT) * timeMap.tempos[ia].msPerBeat;
    return ticksToMs(b) - ticksToMs(a);
  }

  function durationFrames(tickA, tickB) {
    return (durationMs(tickA, tickB) * FPS_BASE) / 1000;
  }

  // tick から frames（120fps）だけ後ろ（dir=1）・前（dir=-1）の位置までの Tick 数（判定幅の表示用）
  function framesToTicksAt(tick, frames, dir = 1) {
    return Math.abs(msToTicksExact(ticksToMs(tick) + dir * framesToMs(frames)) - tick);
  }

  function bpmAtTick(tick) {
    return timeMap.tempos[tempoIndexAt(tick)].bpm;
  }

  // Tick を含む小節（譜面の外は最初・最後の小節）
  function measureAtTick(tick) {
    const list = timeMap.measures;
    if (list.length === 0) {
      return { index: 0, start: 0, length: TICKS_PER_MEASURE, end: TICKS_PER_MEASURE, num: 4, den: 4, beatTicks: TICKS_PER_BEAT };
    }
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].start <= tick) lo = mid;
      else hi = mid - 1;
    }
    return list[lo];
  }

  // グリッドへの吸着（小節の頭から数えるので、拍子が変わっても小節線にそろう）

  const ALLOWED_CURVES = ['linear', 'easeIn', 'easeOut'];
  const CURVE_LABELS = {
    linear: '直線',
    easeIn: '加速(In)',
    easeOut: '減速(Out)'
  };

  function normalizeCurveType(curve) {
    return ALLOWED_CURVES.includes(curve) ? curve : 'linear';
  }

  function nextCurveType(curve) {
    const idx = ALLOWED_CURVES.indexOf(normalizeCurveType(curve));
    return ALLOWED_CURVES[(idx + 1) % ALLOWED_CURVES.length];
  }

  // Interpolate horizontal progress along a slide segment (0.0 -> 1.0)
  // linear: constant speed, easeIn: slow start -> fast end, easeOut: fast start -> slow end
  function interpolateSlideCurve(t, curveType = 'linear') {
    const clamped = Math.max(0, Math.min(1, t));
    const mode = normalizeCurveType(curveType);
    if (mode === 'easeIn') {
      return clamped * clamped;
    }
    if (mode === 'easeOut') {
      return 1 - (1 - clamped) * (1 - clamped);
    }
    return clamped;
  }

  // Snap value to 0.5 lane increments (0.0, 0.5, 1.0, 1.5, 2.0...)
  function snapHalfLane(val, fallback = 1.0, minVal = 0, maxVal = 12) {
    const normalized = String(val ?? '').replace(/[０-９．]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0));
    const num = parseFloat(normalized);
    if (isNaN(num)) return fallback;
    const clamped = Math.max(minVal, Math.min(maxVal, num));
    return Math.round(clamped * 2) / 2;
  }


  function normalizeJudgment(j = {}) {
    const pPlus = j.perfectPlusF !== undefined ? j.perfectPlusF : 4;
    const pMinus = j.perfectMinusF !== undefined ? j.perfectMinusF : pPlus;
    const grPlus = j.greatPlusF !== undefined ? j.greatPlusF : 8;
    const grMinus = j.greatMinusF !== undefined ? j.greatMinusF : grPlus;
    const gdPlus = j.goodPlusF !== undefined ? j.goodPlusF : 12;
    const gdMinus = j.goodMinusF !== undefined ? j.goodMinusF : gdPlus;
    const bdPlus = j.badPlusF !== undefined ? j.badPlusF : 16;
    const bdMinus = j.badMinusF !== undefined ? j.badMinusF : bdPlus;
    return {
      perfectPlusF: Math.max(0, Math.round(pPlus * 100) / 100),
      perfectMinusF: Math.max(0, Math.round(pMinus * 100) / 100),
      greatPlusF: Math.max(0, Math.round(grPlus * 100) / 100),
      greatMinusF: Math.max(0, Math.round(grMinus * 100) / 100),
      goodPlusF: Math.max(0, Math.round(gdPlus * 100) / 100),
      goodMinusF: Math.max(0, Math.round(gdMinus * 100) / 100),
      badPlusF: Math.max(0, Math.round(bdPlus * 100) / 100),
      badMinusF: Math.max(0, Math.round(bdMinus * 100) / 100)
    };
  }

  // タップの叩き方：タップ・トレース（触れていればよい）・フリック（タップしてはらう）・トレースフリック（はらうだけ）
  // （起動の途中でも呼ばれるので、const の表ではなく関数にする）
  function isTapKind(v) { return v === 'tap' || v === 'trace' || v === 'flick' || v === 'traceFlick'; }
  function tapKindLabel(k) { return ({ tap: 'タップ', trace: 'トレース', flick: 'フリック', traceFlick: 'トレースフリック' })[k] || 'タップ'; }
  function tapKindBadge(k) { return ({ tap: 'TAP', trace: 'TRACE', flick: 'FLICK', traceFlick: 'TRACE FLICK' })[k] || 'TAP'; }
  // 以前の譜面（叩き方を持っていない）：名前と中央マークから決める（プレイのプラグインの決め方と同じ）
  function guessTapKind(p) {
    const name = String(p?.name || '');
    if (/トレースフリック|trace\s*flick/i.test(name)) return 'traceFlick';
    if (p?.tapCenterMark === 'flick' || p?.tapCenterMark === 'flickDot' || /フリック|flick/i.test(name)) return 'flick';
    if (p?.tapCenterMark === 'dot' || /トレース|trace/i.test(name)) return 'trace';
    return 'tap';
  }
  // 「種類」の選択（tap / trace / flick / traceFlick / slide）→ ノーツ設定の type と叩き方
  function typeOfTypeSelect(v) { return v === 'slide' ? 'slide' : 'tap'; }
  function kindOfTypeSelect(v) { return isTapKind(v) ? v : 'tap'; }
  // タップのノーツ設定を置ける所：単体・スライドの始点・スライドの終点（チェックで選ぶ）。
  // 以前の tapPlacementRole（4 つから選ぶ：any / slideOnly / slideStartOnly / slideEndOnly）からも読む
  function tapPlaceFlags(tp) {
    if (!tp) return { alone: true, start: true, end: true };
    const role = ['any', 'slideOnly', 'slideStartOnly', 'slideEndOnly'].includes(tp.tapPlacementRole) ? tp.tapPlacementRole : 'any';
    let alone = typeof tp.placeAlone === 'boolean' ? tp.placeAlone : role === 'any';
    const start = typeof tp.placeAsStart === 'boolean' ? tp.placeAsStart : role !== 'slideEndOnly';
    const end = typeof tp.placeAsEnd === 'boolean' ? tp.placeAsEnd : role !== 'slideStartOnly';
    if (!alone && !start && !end) alone = true; // どこにも置けない設定にはしない
    return { alone, start, end };
  }
  function canPlaceAlone(tp) { return tapPlaceFlags(tp).alone; }
  function canBeSlideStart(tp) { return tapPlaceFlags(tp).start; }
  function canBeSlideEnd(tp) { return tapPlaceFlags(tp).end; }
  // 以前の版でも読めるように、近い tapPlacementRole も残す
  function placementRoleOf(f) {
    if (f.alone) return 'any';
    if (f.start && f.end) return 'slideOnly';
    return f.start ? 'slideStartOnly' : 'slideEndOnly';
  }

  function normalizePresetRaw(p) {
    // Backwards compatibility with older judgeWidthExtend (per-side) vs judgeWidthExtTotal
    const legacyExtTotal = p.judgeWidthExtend !== undefined ? snapHalfLane(p.judgeWidthExtend * 2, 1.0) : 1.0;
    const judgeWidthExtTotal = snapHalfLane(
      p.judgeWidthExtTotal !== undefined ? p.judgeWidthExtTotal : legacyExtTotal,
      1.0
    );
    const legacyBodyTotal = p.slideBodyWidthExtend !== undefined ? snapHalfLane(p.slideBodyWidthExtend * 2, 1.5) : judgeWidthExtTotal;
    const slideBodyWidthExtTotal = snapHalfLane(
      p.slideBodyWidthExtTotal !== undefined ? p.slideBodyWidthExtTotal : legacyBodyTotal,
      1.5
    );
    const slideStartWidthExtTotal = snapHalfLane(
      p.slideStartWidthExtTotal !== undefined ? p.slideStartWidthExtTotal : judgeWidthExtTotal,
      judgeWidthExtTotal
    );
    const slideEndWidthExtTotal = snapHalfLane(
      p.slideEndWidthExtTotal !== undefined ? p.slideEndWidthExtTotal : judgeWidthExtTotal,
      judgeWidthExtTotal
    );
    const errorRules = Array.isArray(p.errorRules)
      ? p.errorRules.map((r, i) => ({
        id: r.id || `rule-${Date.now()}-${i}`,
        enabled: r.enabled !== undefined ? Boolean(r.enabled) : true,
        condition: String(r.condition || '').trim(),
        message: String(r.message || '条件一致エラー').trim(),
        solution: String(r.solution || '配置または判定設定を見直してください。').trim(),
        ...(r.legacyCondition ? { legacyCondition: String(r.legacyCondition) } : {})
      }))
      : getDefaultErrorRulesForType(p.type || 'tap');

    const allTapPresets = (state?.presets || []).filter(tp => tp.type === 'tap');
    const allTapIds = allTapPresets.map(tp => tp.id);
    const fallbackTapIds = allTapIds.length > 0 ? allTapIds : ['preset-tap', 'preset-extap'];

    const legacyMergeIds = Array.isArray(p.mergeableTapPresetIds)
      ? p.mergeableTapPresetIds.filter(id => allTapIds.length === 0 || allTapIds.includes(id))
      : fallbackTapIds;

    // 始点用・終点用それぞれで合体可能なタップIDリストを独立保持（タップ側の配置制限も考慮）
    const mergeableStartTapIds = (Array.isArray(p.mergeableStartTapIds) ? p.mergeableStartTapIds : legacyMergeIds)
      .filter(id => {
        const tp = allTapPresets.find(t => t.id === id);
        return !tp || canBeSlideStart(tp);
      });
    const mergeableEndTapIds = (Array.isArray(p.mergeableEndTapIds) ? p.mergeableEndTapIds : legacyMergeIds)
      .filter(id => {
        const tp = allTapPresets.find(t => t.id === id);
        return !tp || canBeSlideEnd(tp);
      });

    const normalizeRuleList = (rules, fallback) => Array.isArray(rules)
      ? rules.map((r, i) => ({
        id: r.id || `rule-${Date.now()}-${i}`,
        enabled: r.enabled !== undefined ? Boolean(r.enabled) : true,
        condition: String(r.condition || '').trim(),
        message: String(r.message || '条件一致エラー').trim(),
        solution: String(r.solution || '配置または判定設定を見直してください。').trim(),
        ...(r.legacyCondition ? { legacyCondition: String(r.legacyCondition) } : {})
      }))
      : fallback;

    const defaultTapRules = getDefaultErrorRulesForType('tap');
    const defaultHoldRules = [
      {
        id: 'rule-slide-fast',
        enabled: true,
        condition: 'seg.shift >= 6 and seg.time < 10f',
        message: 'スライドの横移動が急すぎます（10f未満で6レーン以上移動）',
        solution: '中継点のタイミング間隔を広げるか、移動レーン幅を緩やかにしてください。'
      }
    ];

    const defaultCode = p.id === 'preset-tap' ? 'TAP' : (p.id === 'preset-extap' ? 'EXTAP' : (p.id === 'preset-slide' ? 'SLIDE' : (p.type === 'slide' ? 'SLIDE' : 'TAP')));
    const cleanCodeId = String(p.codeId || defaultCode)
      .replace(/[！-～]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
      .replace(/[^A-Za-z0-9_]/g, '')
      .toUpperCase() || defaultCode;

    const colorOpacity = Number.isFinite(Number(p.colorOpacity))
      ? Math.max(0.1, Math.min(1.0, Number(p.colorOpacity)))
      : 1.0;
    const placeFlags = tapPlaceFlags(p);
    const tapPlacementRole = placementRoleOf(placeFlags);

    // 中央マーク：なし・矢印・粒・矢印と粒の両方（flickDot）
    const allowedCenterMarks = ['none', 'flick', 'dot', 'flickDot'];
    const tapCenterMark = allowedCenterMarks.includes(p.tapCenterMark) ? p.tapCenterMark : 'none';
    // タップの叩き方（タップ・トレース・フリック・トレースフリック）。以前の譜面は、名前と中央マークから決める
    const tapKind = p.type === 'slide' ? undefined : (isTapKind(p.tapKind) ? p.tapKind : guessTapKind(p));
    const playSound = p.playSound !== undefined ? Boolean(p.playSound) : true;

    // 中継点の見た目は「何もなし」（既定）か「粒」。以前の「バー」は何もなしとして扱う
    const slideRelayStyle = p.slideRelayStyle === 'dot' ? 'dot' : 'none';
    // スライドの色のバリエーション（先頭はノーツの基本の色）
    const slideColors = [p.color || '#5fae84', ...(Array.isArray(p.slideColors) ? p.slideColors.slice(1) : [])
      .filter(c => /^#[0-9a-f]{6}$/i.test(String(c || '')))].slice(0, 8);
    const slideStartSound = p.slideStartSound !== undefined ? Boolean(p.slideStartSound) : true;
    const slideRelaySound = p.slideRelaySound !== undefined ? Boolean(p.slideRelaySound) : false;
    const slideEndSound = p.slideEndSound !== undefined ? Boolean(p.slideEndSound) : true;
    // 合体なしの時の始点・終点の見た目：なし（帯だけ。既定）／ノーツ／ノーツ＋真ん中の粒／粒
    const SLIDE_END_LOOKS = ['none', 'note', 'noteDot', 'dot'];
    const slideStartLook = SLIDE_END_LOOKS.includes(p.slideStartLook) ? p.slideStartLook : 'none';
    const slideEndLook = SLIDE_END_LOOKS.includes(p.slideEndLook) ? p.slideEndLook : 'none';

    return {
      ...p,
      codeId: cleanCodeId,
      colorOpacity,
      tapPlacementRole,
      placeAlone: placeFlags.alone,
      placeAsStart: placeFlags.start,
      placeAsEnd: placeFlags.end,
      tapCenterMark,
      tapKind,
      playSound,
      slideRelayStyle,
      slideStartSound,
      slideRelaySound,
      slideEndSound,
      defaultWidth: DEFAULT_NOTE_WIDTH, // Always fixed at 3
      judgeWidthExtTotal,
      slideBodyWidthExtTotal,
      slideStartWidthExtTotal,
      slideEndWidthExtTotal,
      slideGradientFade: Boolean(p.slideGradientFade),
      slideColors: p.type === 'slide' ? slideColors : undefined,
      slideStartLook,
      slideEndLook,
      // プレイの判定：始点・8分ごと（押さえている間）・終点
      slideJudgeStart: p.slideJudgeStart !== false,
      slideJudgeTicks: p.slideJudgeTicks !== false,
      slideJudgeEnd: p.slideJudgeEnd !== false,
      mergeableTapPresetIds: Array.from(new Set([...mergeableStartTapIds, ...mergeableEndTapIds])),
      mergeableStartTapIds,
      mergeableEndTapIds,
      startTapPresetId: p.startTapPresetId || (mergeableStartTapIds[0] || 'none'),
      endTapPresetId: p.endTapPresetId || (mergeableEndTapIds[0] || 'none'),
      judgment: normalizeJudgment(p.judgment),
      slideStartJudgment: normalizeJudgment(p.slideStartJudgment || p.judgment),
      slideEndJudgment: normalizeJudgment(p.slideEndJudgment || p.judgment),
      errorRules,
      slideStartErrorRules: normalizeRuleList(p.slideStartErrorRules, defaultTapRules),
      slideEndErrorRules: normalizeRuleList(p.slideEndErrorRules, defaultTapRules),
      slideHoldErrorRules: normalizeRuleList(p.slideHoldErrorRules, defaultHoldRules)
    };
  }

  function getMergedTapPreset(tapPresetId) {
    if (!tapPresetId || tapPresetId === 'none') return null;
    return state.presets.find(p => p.id === tapPresetId && p.type === 'tap') || null;
  }

  // スライドの始点('start')または終点('end')に設定された合体候補リストを返すヘルパー
  function getAllowedTapSequenceForSlide(slidePreset, role = 'start') {
    const norm = normalizePreset(slidePreset);
    const sourceIds = role === 'end' ? norm.mergeableEndTapIds : norm.mergeableStartTapIds;
    const validIds = sourceIds.filter(id => {
      const tp = state.presets.find(p => p.id === id && p.type === 'tap');
      if (!tp) return false;
      if (role === 'start' && !canBeSlideStart(tp)) return false;
      if (role === 'end' && !canBeSlideEnd(tp)) return false;
      return true;
    });
    return [...validIds, 'none'];
  }

  // 向きを付けたフリックは矢印を出す（粒もある時は両方）
  function markWithFlickDir(mark, hasDir) {
    if (!hasDir) return mark || 'none';
    return mark === 'dot' || mark === 'flickDot' ? 'flickDot' : 'flick';
  }
  // フリックの矢印の大きさ（ノーツの幅で変える。3 レーンの幅で 1 倍。3D・画像の書き出しも同じ式）
  function flickArrowScale(widthLanes) {
    const w = Number(widthLanes);
    if (!Number.isFinite(w) || w <= 0) return 1;
    return Math.max(0.55, Math.min(1.9, Math.pow(w / DEFAULT_NOTE_WIDTH, 0.7)));
  }
  // スライドに選ばれている色（ノーツ設定の色のバリエーションから）
  function getSlideNoteColor(slideNote, slidePreset) {
    const colors = slidePreset?.slideColors;
    const idx = Number.isInteger(slideNote?.colorIndex) ? slideNote.colorIndex : 0;
    // 1 つ目（基本の色）は、いつもノーツ設定の色
    if (idx > 0 && Array.isArray(colors) && colors[idx]) return colors[idx];
    return slidePreset?.color || (Array.isArray(colors) && colors[0]) || '#5fae84';
  }

  // 合体なしの始点・終点の見た目 → 描き方（'none' 何も描かない／'note' ノーツ／'dot' 粒）
  function lookToRelayStyle(look) {
    if (look === 'dot') return 'dot';
    return look === 'note' || look === 'noteDot' ? 'note' : 'none';
  }
  // スライドの各ポイント（始点・中継点・終点）の有効な色・透明度・マーク・見た目・音・判定幅・エラー条件を返す
  function getSlideNodeEffectiveSpec(slidePreset, pointIndex, totalPoints, slideNote = null) {
    const normSlide = normalizePreset(slidePreset);
    const isStart = pointIndex === 0;
    const isEnd = pointIndex === totalPoints - 1 && totalPoints > 1;

    if (isStart) {
      const startTapId = (slideNote && slideNote.startTapPresetId !== undefined)
        ? slideNote.startTapPresetId
        : normSlide.startTapPresetId;
      const mergedTap = getMergedTapPreset(startTapId);
      if (mergedTap) {
        const normTap = normalizePreset(mergedTap);
        return {
          role: 'start',
          isMerged: true,
          mergedTapName: normTap.name,
          color: normTap.color,
          colorOpacity: normTap.colorOpacity ?? 1.0,
          centerMark: normTap.tapCenterMark || 'none',
          relayStyle: 'note',
          playSound: normTap.playSound ?? true,
          judgment: normTap.judgment,
          horizExtTotal: normTap.judgeWidthExtTotal,
          errorRules: normTap.errorRules,
          rulesOwner: `${normTap.id}:errorRules`
        };
      }
      return {
        role: 'start',
        isMerged: false,
        mergedTapName: null,
        color: getSlideNoteColor(slideNote, normSlide),
        colorOpacity: 1.0,
        // 合体なしの時の見た目はノーツ設定で選ぶ（既定は「なし」＝帯だけ）
        centerMark: normSlide.slideStartLook === 'noteDot' ? 'dot' : 'none',
        relayStyle: lookToRelayStyle(normSlide.slideStartLook),
        playSound: normSlide.slideStartSound ?? true,
        judgment: normSlide.slideStartJudgment,
        horizExtTotal: normSlide.slideStartWidthExtTotal,
        errorRules: normSlide.slideStartErrorRules,
        rulesOwner: `${normSlide.id}:slideStartErrorRules`
      };
    }

    if (isEnd) {
      const endTapId = (slideNote && slideNote.endTapPresetId !== undefined)
        ? slideNote.endTapPresetId
        : normSlide.endTapPresetId;
      const mergedTap = getMergedTapPreset(endTapId);
      if (mergedTap) {
        const normTap = normalizePreset(mergedTap);
        return {
          role: 'end',
          isMerged: true,
          mergedTapName: normTap.name,
          color: normTap.color,
          colorOpacity: normTap.colorOpacity ?? 1.0,
          centerMark: normTap.tapCenterMark || 'none',
          relayStyle: 'note',
          playSound: normTap.playSound ?? true,
          judgment: normTap.judgment,
          horizExtTotal: normTap.judgeWidthExtTotal,
          errorRules: normTap.errorRules,
          rulesOwner: `${normTap.id}:errorRules`
        };
      }
      return {
        role: 'end',
        isMerged: false,
        mergedTapName: null,
        color: getSlideNoteColor(slideNote, normSlide),
        colorOpacity: 1.0,
        centerMark: normSlide.slideEndLook === 'noteDot' ? 'dot' : 'none',
        relayStyle: lookToRelayStyle(normSlide.slideEndLook),
        playSound: normSlide.slideEndSound ?? true,
        judgment: normSlide.slideEndJudgment,
        horizExtTotal: normSlide.slideEndWidthExtTotal,
        errorRules: normSlide.slideEndErrorRules,
        rulesOwner: `${normSlide.id}:slideEndErrorRules`
      };
    }

    const ptObj = (slideNote && Array.isArray(slideNote.points)) ? slideNote.points[pointIndex] : null;
    const individualRelayStyle = (ptObj?.relayStyle === 'dot' || (ptObj?.relayStyle === undefined && normSlide.slideRelayStyle === 'dot'))
      ? 'dot'
      : 'none';

    return {
      role: 'relay',
      isMerged: false,
      mergedTapName: null,
      color: getSlideNoteColor(slideNote, normSlide),
      colorOpacity: 1.0,
      centerMark: 'none',
      relayStyle: individualRelayStyle,
      playSound: normSlide.slideRelaySound ?? false,
      judgment: { perfectPlusF: 0, perfectMinusF: 0, greatPlusF: 0, greatMinusF: 0, goodPlusF: 0, goodMinusF: 0, badPlusF: 0, badMinusF: 0 },
      horizExtTotal: normSlide.slideBodyWidthExtTotal,
      errorRules: normSlide.slideHoldErrorRules,
      rulesOwner: `${normSlide.id}:slideHoldErrorRules`
    };
  }

  // 1/1920音符の最小Tick単位（3840 / 1920 = 2 ticks）
  const MIN_SLIDE_POINT_GAP_TICKS = TICKS_PER_MEASURE / 1920; // 2 ticks

  // スライドの指定インデックス(ptIdx)のポイントが、前後のポイントを絶対に追い越せないようクランプする関数
  function clampSlidePointTick(points, ptIdx, desiredTick) {
    const minTick = ptIdx > 0
      ? points[ptIdx - 1].tick + MIN_SLIDE_POINT_GAP_TICKS
      : 0;
    const maxTick = ptIdx < points.length - 1
      ? points[ptIdx + 1].tick - MIN_SLIDE_POINT_GAP_TICKS
      : TOTAL_TICKS;
    if (minTick > maxTick) return points[ptIdx].tick;
    return Math.max(minTick, Math.min(maxTick, Math.round(desiredTick)));
  }

  // レーンの外側（プラグイン「レーンの外側」）の中にあって、本来のレーンに少しでもかかるノーツか（プレイで判定するノーツ）
  function isRuleJudgedOutsideNote(note) {
    if (!(pluginOuterLanes > 0)) return false;
    const pts = note.type === 'slide' ? (note.points || []) : [note];
    if (!pts.length) return false;
    const within = pts.every(p => p.lane >= 1 - pluginOuterLanes && p.lane + p.width - 1 <= NUM_LANES + pluginOuterLanes);
    const allOutside = pts.every(p => p.lane + p.width - 1 < 1 || p.lane > NUM_LANES);
    return within && !allOutside;
  }
  // Extract testable judgment nodes from all notes (Taps + Slide Start/End/Relays)
  function buildTestableNodes() {
    const nodes = [];
    state.notes.forEach(note => {
      if (!isNoteVisible(note)) return; // 非表示レイヤーのノーツはエラー判定から除外
      // レーン外にはみ出したノーツは判定対象外。ただし「レーンの外側」を足している時、その中にあって
      // 本来のレーンに少しでもかかるノーツは、プレイと同じように判定するので、ここでも見る
      if (isNoteOutsideLanes(note) && !isRuleJudgedOutsideNote(note)) return;
      const presetIdx = state.presets.findIndex(p => p.id === note.presetId);
      const presetNum = presetIdx >= 0 ? presetIdx + 1 : 1;
      const preset = normalizePreset(getPresetById(note.presetId));
      if (note.type === 'tap') {
        nodes.push({
          noteId: note.id,
          note,
          preset,
          codeId: preset.codeId || 'TAP',
          presetNum,
          pointIndex: 0,
          roleCode: 1, // 1 = タップ
          isMerged: 0,
          roleLabel: 'タップ',
          tick: note.tick,
          lane: note.lane,
          width: note.width,
          horizExtTotal: preset.judgeWidthExtTotal,
          judgment: normalizeJudgment(preset.judgment),
          tapKind: preset.tapKind || 'tap',
          mergedTapName: null,
          effectiveRules: preset.errorRules || [],
          // このノーツに付く条件の一覧の名前（条件式の入力画面で「当てはまるノーツ」を数える時に使う）
          ruleOwners: [`${preset.id}:errorRules`],
          // どのノーツ設定のどの一覧の条件か（編集画面での「該当 N件」表示や、読めない式の案内に使う）
          ruleEntries: (preset.errorRules || []).map(rule => ({ rule, owner: `${preset.id}:errorRules` }))
        });
      } else if (note.type === 'slide' && Array.isArray(note.points) && note.points.length > 0) {
        note.points.forEach((pt, idx) => {
          const spec = getSlideNodeEffectiveSpec(preset, idx, note.points.length, note);
          const isStart = idx === 0;
          const isEnd = idx === note.points.length - 1;
          const roleCode = isStart ? 2 : (isEnd ? 4 : 3); // 2=始点, 3=中継点, 4=終点
          const roleLabel = isStart ? 'スライド始点' : (isEnd ? 'スライド終点' : `中継点${idx}`);
          // 合体している場合は合体先タップのcodeIdも併せ持つ
          const mergedTapId = isStart ? (note.startTapPresetId ?? preset.startTapPresetId) : (isEnd ? (note.endTapPresetId ?? preset.endTapPresetId) : 'none');
          const mergedTapPreset = getMergedTapPreset(mergedTapId);
          const nodeCodeId = mergedTapPreset ? normalizePreset(mergedTapPreset).codeId : (preset.codeId || 'SLIDE');

          const holdRules = (!isEnd && Array.isArray(preset.slideHoldErrorRules)) ? preset.slideHoldErrorRules : [];
          const combinedRules = (isStart || isEnd)
            ? [...(spec.errorRules || []), ...holdRules]
            : holdRules;
          const holdEntries = holdRules.map(rule => ({ rule, owner: `${preset.id}:slideHoldErrorRules` }));
          const ruleEntries = (isStart || isEnd)
            ? [...(spec.errorRules || []).map(rule => ({ rule, owner: spec.rulesOwner })), ...holdEntries]
            : holdEntries;
          nodes.push({
            noteId: note.id,
            note,
            preset,
            codeId: nodeCodeId,
            slideCodeId: preset.codeId || 'SLIDE',
            presetNum,
            pointIndex: idx,
            roleCode,
            isMerged: spec.isMerged ? 1 : 0,
            roleLabel,
            tick: pt.tick,
            lane: pt.lane,
            width: pt.width,
            horizExtTotal: spec.horizExtTotal,
            judgment: normalizeJudgment(spec.judgment),
            tapKind: mergedTapPreset ? (normalizePreset(mergedTapPreset).tapKind || 'tap') : null,
            mergedTapName: spec.isMerged ? spec.mergedTapName : null,
            effectiveRules: combinedRules,
            ruleOwners: [...((isStart || isEnd) && spec.rulesOwner ? [spec.rulesOwner] : []), ...(!isEnd ? [`${preset.id}:slideHoldErrorRules`] : [])],
            ruleEntries
          });
        });
      }
    });
    return nodes;
  }


  // ---- ルールエンジン（ChartMaker の条件式の読み取りと計算。そのまま写した物） ----
  // 例: next.gap < 6f / exists(other.gap_ticks == 0 and other.lane_overlap > 0) / grid_dist(8) > 0
  // 以前の書き方（大文字の定数 DIFF_TICK など）の式は、読み込んだ時に convertLegacyRuleText() でこの書き方に変換する

  class RuleSyntaxError extends Error {
    constructor(message, start = 0, end = start + 1) {
      super(message);
      this.start = start;
      this.end = Math.max(end, start + 1);
    }
  }

  // 時間の単位 → 120fps のフレーム数への倍率（L はレーン数で、値はそのまま）
  const RULE_UNITS = { f: 1, ms: FPS_BASE / 1000, s: FPS_BASE, l: 1 };
  const RULE_ROLE_NAMES = { 1: 'tap', 2: 'start', 3: 'relay', 4: 'end' };
  const ruleRound2 = v => Math.round(v * 100) / 100;

  // 全角英数字・全角スペース・かぎかっこを半角にそろえる（1文字ずつの置き換えなので位置はずれない）
  function normalizeRuleText(text) {
    return String(text ?? '')
      .replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[ 　]/g, ' ')
      .replace(/[「」“”]/g, '"')
      .replace(/[‘’]/g, "'");
  }

  function tokenizeRuleSource(src) {
    const tokens = [];
    const twoCharOps = ['==', '!=', '<>', '<=', '>=', '&&', '||'];
    const oneCharOps = '=<>&|!+-*/%?:(),.';
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const start = i;
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(src.slice(i));
        i += m[0].length;
        let value = parseFloat(m[0]);
        const unitMatch = /^[A-Za-z]+/.exec(src.slice(i));
        if (unitMatch) {
          const unit = unitMatch[0].toLowerCase();
          if (RULE_UNITS[unit] === undefined) {
            throw new RuleSyntaxError(`数値のあとの「${unitMatch[0]}」は単位として使えません（f・ms・s・L が使えます）`, i, i + unitMatch[0].length);
          }
          value *= RULE_UNITS[unit];
          i += unitMatch[0].length;
        }
        tokens.push({ t: 'num', v: value, raw: src.slice(start, i), start, end: i });
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
        i += m[0].length;
        tokens.push({ t: 'id', v: m[0].toLowerCase(), raw: m[0], start, end: i });
        continue;
      }
      if (ch === '"' || ch === "'") {
        const close = src.indexOf(ch, i + 1);
        if (close < 0) throw new RuleSyntaxError('文字の「"」が閉じていません', i, src.length);
        tokens.push({ t: 'str', v: src.slice(i + 1, close), raw: src.slice(i, close + 1), start, end: close + 1 });
        i = close + 1;
        continue;
      }
      const pair = src.slice(i, i + 2);
      if (twoCharOps.includes(pair)) {
        tokens.push({ t: 'op', v: pair, raw: pair, start, end: i + 2 });
        i += 2;
        continue;
      }
      if (oneCharOps.includes(ch)) {
        tokens.push({ t: 'op', v: ch, raw: ch, start, end: i + 1 });
        i++;
        continue;
      }
      throw new RuleSyntaxError(`「${ch}」は式の中で使えない文字です`, i, i + 1);
    }
    tokens.push({ t: 'eof', v: '', raw: '', start: src.length, end: src.length });
    return tokens;
  }

  // 優先順位: ? : ＜ or ＜ and ＜ not ＜ 比較・in ＜ + - ＜ * / % ＜ 単項 - ＜ .プロパティ
  function parseRuleSource(src) {
    const tokens = tokenizeRuleSource(src);
    let pos = 0;
    const peek = (offset = 0) => tokens[Math.min(tokens.length - 1, pos + offset)];
    const take = () => tokens[pos++];
    const isOp = (v) => peek().t === 'op' && peek().v === v;
    const isWord = (v, offset = 0) => peek(offset).t === 'id' && peek(offset).v === v;
    const fail = (expected) => {
      const tok = peek();
      if (tok.t === 'eof') {
        if (expected === '「)」') return new RuleSyntaxError('「)」が足りません（開いたカッコを閉じてください）', tok.start, tok.end);
        return new RuleSyntaxError(`式が途中で終わっています（${expected}が必要です）`, tok.start, tok.end);
      }
      return new RuleSyntaxError(`「${tok.raw}」はここには書けません（${expected}が必要です）`, tok.start, tok.end);
    };
    const expectOp = (v) => {
      if (isOp(v)) return take();
      throw fail(`「${v}」`);
    };

    const parseList = () => {
      const list = [];
      if (!isOp(')')) {
        list.push(parseExpr());
        while (isOp(',')) {
          take();
          list.push(parseExpr());
        }
      }
      const close = expectOp(')');
      return { list, end: close.end };
    };

    function parseExpr() {
      const c = parseOr();
      if (isOp('?')) {
        take();
        const a = parseExpr();
        expectOp(':');
        const b = parseExpr();
        return { k: 'cond', c, a, b, start: c.start, end: b.end };
      }
      return c;
    }
    function parseOr() {
      let a = parseAnd();
      while (isOp('||') || isOp('|') || isWord('or')) {
        take();
        const b = parseAnd();
        a = { k: 'or', a, b, start: a.start, end: b.end };
      }
      return a;
    }
    function parseAnd() {
      let a = parseNot();
      while (isOp('&&') || isOp('&') || isWord('and')) {
        take();
        const b = parseNot();
        a = { k: 'and', a, b, start: a.start, end: b.end };
      }
      return a;
    }
    function parseNot() {
      if (isOp('!') || (isWord('not') && !isWord('in', 1))) {
        const t = take();
        const a = parseNot();
        return { k: 'not', a, start: t.start, end: a.end };
      }
      return parseCompare();
    }
    function parseCompare() {
      const first = parseAdd();
      if (isWord('in') || (isWord('not') && isWord('in', 1))) {
        let negate = false;
        if (isWord('not')) { take(); negate = true; }
        take();
        if (!isOp('(')) throw fail('「(」（一覧はカッコで囲みます）');
        take();
        const { list, end } = parseList();
        return { k: 'in', a: first, list, negate, start: first.start, end };
      }
      const items = [first];
      const ops = [];
      while (peek().t === 'op' && ['==', '=', '!=', '<>', '<', '<=', '>', '>='].includes(peek().v)) {
        ops.push(take().v);
        items.push(parseAdd());
      }
      if (ops.length === 0) return first;
      return { k: 'cmp', ops, items, start: first.start, end: items[items.length - 1].end };
    }
    function parseAdd() {
      let a = parseMul();
      while (isOp('+') || isOp('-')) {
        const op = take().v;
        const b = parseMul();
        a = { k: 'bin', op, a, b, start: a.start, end: b.end };
      }
      return a;
    }
    function parseMul() {
      let a = parseUnary();
      while (isOp('*') || isOp('/') || isOp('%')) {
        const op = take().v;
        const b = parseUnary();
        a = { k: 'bin', op, a, b, start: a.start, end: b.end };
      }
      return a;
    }
    function parseUnary() {
      if (isOp('-') || isOp('+')) {
        const t = take();
        const a = parseUnary();
        return t.v === '-' ? { k: 'neg', a, start: t.start, end: a.end } : a;
      }
      return parsePostfix();
    }
    function parsePostfix() {
      let node = parsePrimary();
      while (isOp('.')) {
        take();
        const nameTok = peek();
        if (nameTok.t !== 'id') throw fail('「.」のあとに名前');
        take();
        if (isOp('(')) {
          take();
          const { list, end } = parseList();
          node = { k: 'method', obj: node, name: nameTok.v, raw: nameTok.raw, args: list, start: node.start, end, nameStart: nameTok.start, nameEnd: nameTok.end };
        } else {
          node = { k: 'member', obj: node, name: nameTok.v, raw: nameTok.raw, start: node.start, end: nameTok.end, nameStart: nameTok.start, nameEnd: nameTok.end };
        }
      }
      return node;
    }
    function parsePrimary() {
      const tok = peek();
      if (tok.t === 'num') { take(); return { k: 'num', v: tok.v, start: tok.start, end: tok.end }; }
      if (tok.t === 'str') { take(); return { k: 'str', v: tok.v, start: tok.start, end: tok.end }; }
      if (tok.t === 'id') {
        if (['and', 'or'].includes(tok.v)) throw fail('値や名前');
        take();
        if (tok.v === 'true' || tok.v === 'false') return { k: 'bool', v: tok.v === 'true', start: tok.start, end: tok.end };
        if (tok.v === 'null') return { k: 'null', start: tok.start, end: tok.end };
        if (isOp('(')) {
          take();
          const { list, end } = parseList();
          return { k: 'call', name: tok.v, raw: tok.raw, args: list, start: tok.start, end, nameEnd: tok.end };
        }
        return { k: 'name', name: tok.v, raw: tok.raw, start: tok.start, end: tok.end };
      }
      if (isOp('(')) {
        const open = take();
        const inner = parseExpr();
        const close = expectOp(')');
        return { ...inner, start: open.start, end: close.end };
      }
      throw fail('値や名前');
    }

    const ast = parseExpr();
    if (peek().t !== 'eof') {
      const tok = peek();
      if (tok.t === 'op' && tok.v === ')') throw new RuleSyntaxError('「)」が多すぎます（対応する「(」がありません）', tok.start, tok.end);
      throw new RuleSyntaxError(`「${tok.raw}」の前に and / or などのつなぎが必要です`, tok.start, tok.end);
    }
    return ast;
  }

  // ---- 叩き方つきの文字（type・role）：'tap' などの元の名前とも、'trace' などの叩き方とも等しい ----
  function ruleKindName(k) { return k === 'traceFlick' ? 'trace_flick' : (k || ''); }
  function ruleKindValue(base, tapKind) {
    if (!tapKind || tapKind === 'tap') return base;
    return { __ruleKindStr: true, base, kind: ruleKindName(tapKind) };
  }
  function ruleIsKindStr(v) { return Boolean(v && v.__ruleKindStr); }
  const ruleKindNorm = (s) => String(s).toLowerCase().replace(/[\s_-]/g, '');
  // ---- 値の扱い（null は「該当なし」。計算に混ざると null、比較すると false） ----
  function ruleIsNode(v) { return Boolean(v && typeof v === 'object' && v.note && v.noteId !== undefined); }
  function ruleIsWin(v) { return Boolean(v && v.__ruleWin); }
  function ruleIsSeg(v) { return Boolean(v && v.__ruleSeg); }

  function ruleToNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (ruleIsWin(v)) return ruleWinWidth(v);
    if (typeof v === 'string') {
      const n = Number(v);
      return v.trim() !== '' && Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function ruleTruthy(v) {
    if (v === null || v === undefined || v === false) return false;
    if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
    if (typeof v === 'string') return v !== '';
    return true;
  }

  function ruleEquals(a, b) {
    const x = a === undefined ? null : a;
    const y = b === undefined ? null : b;
    if (x === null || y === null) return x === y;
    // 叩き方つきの文字：元の名前（'tap' など）か叩き方（'trace' など）と同じなら等しい。どちらも叩き方つきなら、元の名前と叩き方の両方
    if (ruleIsKindStr(x) || ruleIsKindStr(y)) {
      if (ruleIsKindStr(x) && ruleIsKindStr(y)) return ruleKindNorm(x.base) === ruleKindNorm(y.base) && ruleKindNorm(x.kind) === ruleKindNorm(y.kind);
      const k = ruleIsKindStr(x) ? x : y;
      const s = ruleIsKindStr(x) ? y : x;
      if (typeof s !== 'string') return false;
      return ruleKindNorm(s) === ruleKindNorm(k.base) || ruleKindNorm(s) === ruleKindNorm(k.kind);
    }
    const isScalar = v => ['string', 'number', 'boolean'].includes(typeof v);
    if (typeof x === 'string' || typeof y === 'string') {
      if (!isScalar(x) || !isScalar(y)) return false;
      return String(x).toLowerCase() === String(y).toLowerCase();
    }
    if (!isScalar(x) || !isScalar(y)) return x === y;
    const nx = ruleToNum(x);
    const ny = ruleToNum(y);
    if (nx === null || ny === null) return false;
    return Math.abs(nx - ny) < 1e-6;
  }

  function ruleCompare(a, op, b) {
    if (op === '==' || op === '=') return ruleEquals(a, b);
    if (op === '!=' || op === '<>') return !ruleEquals(a, b);
    const x = ruleToNum(a);
    const y = ruleToNum(b);
    if (x === null || y === null) return false;
    if (op === '<') return x < y - 1e-9;
    if (op === '<=') return x <= y + 1e-9;
    if (op === '>') return x > y + 1e-9;
    return x >= y - 1e-9;
  }

  // ---- ノーツどうしの関係 ----
  function ruleLaneRange(node, withExt) {
    const ext = withExt ? (node.horizExtTotal || 0) / 2 : 0;
    return [node.lane - ext, node.lane + node.width + ext];
  }
  function ruleLaneOverlap(a, b) {
    return Math.max(0, Math.min(a.lane + a.width, b.lane + b.width) - Math.max(a.lane, b.lane));
  }
  function ruleLaneGap(a, b) {
    return ruleLaneOverlap(a, b) > 0 ? 0 : Math.max(0, Math.max(a.lane, b.lane) - Math.min(a.lane + a.width, b.lane + b.width));
  }
  function ruleJudgeLaneOverlap(a, b) {
    const [al, ar] = ruleLaneRange(a, true);
    const [bl, br] = ruleLaneRange(b, true);
    return ruleRound2(Math.max(0, Math.min(ar, br) - Math.max(al, bl)));
  }

  // ---- 判定幅（self.bad など）----
  function ruleMakeWin(node, kind) { return { __ruleWin: true, node, kind }; }
  function ruleWinEarly(w) { return w.kind === 'body' ? 0 : (w.node.judgment?.[`${w.kind}MinusF`] || 0); }
  function ruleWinLate(w) { return w.kind === 'body' ? 0 : (w.node.judgment?.[`${w.kind}PlusF`] || 0); }
  function ruleWinWidth(w) { return ruleRound2(ruleWinEarly(w) + ruleWinLate(w)); }
  function ruleWinBox(w) {
    const center = ticksToFrames(w.node.tick);
    const [left, right] = ruleLaneRange(w.node, w.kind !== 'body');
    if (w.kind === 'body') return { left, right, minF: center - 0.01, maxF: center + 0.01 };
    return { left, right, minF: center - ruleWinEarly(w), maxF: center + ruleWinLate(w) };
  }
  // 2つの判定幅（ノーツを渡すと本体）が、時間と横（横の判定幅も含む）の両方で重なっている量（f）。接しているだけでも 0.1
  function ruleOverlap(a, b) {
    const wa = ruleIsNode(a) ? ruleMakeWin(a, 'body') : a;
    const wb = ruleIsNode(b) ? ruleMakeWin(b, 'body') : b;
    if (!ruleIsWin(wa) || !ruleIsWin(wb)) return null;
    if (wa.node === wb.node) return 0;
    const A = ruleWinBox(wa);
    const B = ruleWinBox(wb);
    const horiz = Math.min(A.right, B.right) - Math.max(A.left, B.left);
    if (horiz <= 0) return 0;
    const vert = Math.min(A.maxF, B.maxF) - Math.max(A.minF, B.minF);
    if (vert < 0) return 0;
    return ruleRound2(Math.max(0.1, vert));
  }

  // ---- スライドの区間（seg）----
  function ruleSegmentOf(node) {
    if (!ruleIsNode(node) || node.note.type !== 'slide') return null;
    const pts = node.note.points;
    const idx = node.pointIndex;
    if (!Array.isArray(pts) || idx >= pts.length - 1) return null;
    return { __ruleSeg: true, node, p1: pts[idx], p2: pts[idx + 1] };
  }
  const ruleSegTicks = sg => Math.max(0, sg.p2.tick - sg.p1.tick);
  const ruleSegMs = sg => (sg.p2.tick > sg.p1.tick ? durationMs(sg.p1.tick, sg.p2.tick) : 0);
  const RULE_SEG_PROPS = {
    ticks: { type: 'num', get: sg => ruleSegTicks(sg) },
    time: { type: 'num', get: sg => ruleRound2(sg.p2.tick > sg.p1.tick ? durationFrames(sg.p1.tick, sg.p2.tick) : 0) },
    ms: { type: 'num', get: sg => ruleRound2(ruleSegMs(sg)) },
    shift: { type: 'num', get: sg => Math.abs(sg.p2.lane - sg.p1.lane) },
    move: { type: 'num', get: sg => sg.p2.lane - sg.p1.lane },
    speed: {
      type: 'num',
      get: sg => {
        const ms = ruleSegMs(sg);
        const shift = Math.abs(sg.p2.lane - sg.p1.lane);
        return ms > 0 ? ruleRound2(shift / (ms / 1000)) : (shift > 0 ? 999 : 0);
      }
    },
    curve: { type: 'str', get: sg => normalizeCurveType(sg.p1.curve).toLowerCase() }
  };
  const RULE_WIN_PROPS = {
    early: { type: 'num', get: w => ruleWinEarly(w) },
    late: { type: 'num', get: w => ruleWinLate(w) },
    width: { type: 'num', get: w => ruleWinWidth(w) }
  };

  // 1/div のグリッド線から見たノーツの位置（小節の頭から数える）。late = 直前の線から後ろへ、early = 直後の線まで（Tick）
  function ruleGridInfo(node, div) {
    const step = TICKS_PER_MEASURE / Math.max(1, Number(div) || 8);
    const m = measureAtTick(node.tick);
    const rem = (((node.tick - m.start) % step) + step) % step;
    const prevLine = node.tick - rem;
    const nextLine = rem === 0 ? node.tick : Math.min(prevLine + step, m.end);
    return { tick: node.tick, prevLine, nextLine, late: rem, early: nextLine - node.tick };
  }

  // kind: dist（近い方の線まで）/ late（直前の線から）/ early（直後の線まで）/ offset（近い方の線から。後ろなら +）
  // unit: f / ms / tick
  function ruleGridValue(node, div, kind, unit) {
    const g = ruleGridInfo(node, div);
    let from = g.tick;
    let to = g.tick;
    let sign = 1;
    if (kind === 'late') from = g.prevLine;
    else if (kind === 'early') to = g.nextLine;
    else if (g.late <= g.early) from = g.prevLine;
    else {
      to = g.nextLine;
      if (kind === 'offset') sign = -1;
    }
    if (unit === 'tick') return sign * (to - from);
    if (from === to) return 0;
    const v = unit === 'ms' ? durationMs(from, to) : durationFrames(from, to);
    return ruleRound2(sign * v);
  }

  // 判定幅どうしの「時間の向きの重なり」（横は見ない）。late = 相手が後ろの時、early = 相手が前の時、both = 大きい方
  function ruleTimeOverlap(a, b, mode) {
    const wa = ruleIsNode(a) ? ruleMakeWin(a, 'body') : a;
    const wb = ruleIsNode(b) ? ruleMakeWin(b, 'body') : b;
    if (!ruleIsWin(wa) || !ruleIsWin(wb)) return null;
    if (wa.node === wb.node) return 0;
    const diff = wb.node.tick - wa.node.tick;
    const gapF = durationFrames(wa.node.tick, wb.node.tick);
    const late = diff < 0 ? 0 : ruleRound2(Math.max(0, (ruleWinLate(wa) + ruleWinEarly(wb)) - gapF));
    const early = diff > 0 ? 0 : ruleRound2(Math.max(0, (ruleWinEarly(wa) + ruleWinLate(wb)) - gapF));
    if (mode === 'late') return late;
    if (mode === 'early') return early;
    return Math.max(late, early);
  }

  // スライドの始点・終点にタップが合体しているか（ノーツごとの設定 → ノーツ設定の順に見る）
  function ruleSlideEndMerged(n, which) {
    if (n.note.type !== 'slide') return false;
    const key = which === 'start' ? 'startTapPresetId' : 'endTapPresetId';
    const id = n.note[key] !== undefined ? n.note[key] : n.preset?.[key];
    return Boolean(getMergedTapPreset(id));
  }

  // ---- ノーツの値（self. / other. / next. などに付ける）。rel = 相手との関係を表す値 ----
  const RULE_NODE_PROPS = {
    tick: { type: 'num', get: n => n.tick },
    time: { type: 'num', get: n => ruleRound2(ticksToFrames(n.tick)) },
    ms: { type: 'num', get: n => ruleRound2(ticksToMs(n.tick)) },
    measure: { type: 'num', get: n => measureAtTick(n.tick).index + 1 },
    beat: {
      type: 'num',
      get: n => {
        const m = measureAtTick(n.tick);
        return Math.floor((n.tick - m.start) / m.beatTicks) + 1;
      }
    },
    bpm: { type: 'num', get: n => bpmAtTick(n.tick) },
    lane: { type: 'num', get: n => n.lane },
    right: { type: 'num', get: n => n.lane + n.width - 1 },
    width: { type: 'num', get: n => n.width },
    center: { type: 'num', get: n => n.lane + (n.width - 1) / 2 },
    // type：'tap' か 'slide'。タップは叩き方（'trace' 'flick' 'trace_flick'）とも等しくなる（self.type == 'tap' はどの叩き方のタップでもはい）
    type: { type: 'str', get: n => (n.note.type === 'tap' ? ruleKindValue('tap', n.tapKind) : 'slide') },
    // role：'tap' 'start' 'relay' 'end'。その点の叩き方（タップの叩き方・合体したタップの叩き方）とも等しくなる
    role: { type: 'str', get: n => ruleKindValue(RULE_ROLE_NAMES[n.roleCode] || 'tap', n.tapKind) },
    // 叩き方：'tap' 'trace' 'flick' 'trace_flick'（スライドの合体していない点は 'slide'）
    kind: { type: 'str', get: n => (n.tapKind ? ruleKindName(n.tapKind) : 'slide') },
    is_trace: { type: 'bool', get: n => n.tapKind === 'trace' },
    is_flick: { type: 'bool', get: n => n.tapKind === 'flick' },
    is_trace_flick: { type: 'bool', get: n => n.tapKind === 'traceFlick' },
    // BAD の判定幅の早い側・遅い側（f）。self.bad.early と同じ
    early: { type: 'num', get: n => Number(n.judgment?.badMinusF) || 0 },
    late: { type: 'num', get: n => Number(n.judgment?.badPlusF) || 0 },
    is_tap: { type: 'bool', get: n => n.roleCode === 1 },
    is_slide: { type: 'bool', get: n => n.note.type === 'slide' },
    is_start: { type: 'bool', get: n => n.roleCode === 2 },
    is_relay: { type: 'bool', get: n => n.roleCode === 3 },
    is_end: { type: 'bool', get: n => n.roleCode === 4 },
    merged: { type: 'bool', get: n => n.isMerged === 1 },
    start_merged: { type: 'bool', get: n => ruleSlideEndMerged(n, 'start') },
    end_merged: { type: 'bool', get: n => ruleSlideEndMerged(n, 'end') },
    id: { type: 'str', get: n => n.codeId },
    slide_id: { type: 'str', get: n => (n.note.type === 'slide' ? (n.slideCodeId || null) : null) },
    name: { type: 'str', get: n => n.preset?.name ?? '' },
    tap_name: { type: 'str', get: n => n.mergedTapName || null },
    preset: { type: 'num', get: n => n.presetNum },
    ext: { type: 'num', get: n => n.horizExtTotal },
    body_ext: { type: 'num', get: n => n.preset?.slideBodyWidthExtTotal ?? 0 },
    judge_width: { type: 'num', get: n => ruleRound2(n.width + n.horizExtTotal) },
    points: { type: 'num', get: n => (n.note.type === 'slide' && Array.isArray(n.note.points) ? n.note.points.length : 1) },
    index: { type: 'num', get: n => n.pointIndex },
    layer: { type: 'str', get: n => getLayerById(n.note.layerId).name || '' },
    body: { type: 'win', get: n => ruleMakeWin(n, 'body') },
    perfect: { type: 'win', get: n => ruleMakeWin(n, 'perfect') },
    great: { type: 'win', get: n => ruleMakeWin(n, 'great') },
    good: { type: 'win', get: n => ruleMakeWin(n, 'good') },
    bad: { type: 'win', get: n => ruleMakeWin(n, 'bad') },
    seg: { type: 'seg', get: n => ruleSegmentOf(n) },
    gap: { type: 'num', rel: true, get: (n, ctx) => ruleRound2(durationFrames(n.tick, ctx.self.tick)) },
    gap_ms: { type: 'num', rel: true, get: (n, ctx) => ruleRound2(durationMs(n.tick, ctx.self.tick)) },
    gap_ticks: { type: 'num', rel: true, get: (n, ctx) => Math.abs(n.tick - ctx.self.tick) },
    dir: { type: 'num', rel: true, get: (n, ctx) => Math.sign(n.tick - ctx.self.tick) },
    lane_overlap: { type: 'num', rel: true, get: (n, ctx) => ruleLaneOverlap(ctx.self, n) },
    lane_gap: { type: 'num', rel: true, get: (n, ctx) => ruleLaneGap(ctx.self, n) },
    judge_lane_overlap: { type: 'num', rel: true, get: (n, ctx) => ruleJudgeLaneOverlap(ctx.self, n) },
    same_preset: { type: 'bool', rel: true, get: (n, ctx) => n.note.presetId === ctx.self.note.presetId }
  };

  // ---- 相手探し ----
  // exists( ) などの式に「時間差が○以内」「判定幅が重なる」のような条件がある時は、その時間の範囲のノーツだけを見る
  // （compileRuleCall が ctx.oneShotBound に、時間差の上限（f）を入れてから呼ぶ。最初の 1 回だけ使う）。
  // 見る順番は、範囲を絞らない時と同じ（並びの順）にする（見つかった相手・メッセージが変わらないように）
  function ruleCandidates(ctx) {
    const bound = ctx.oneShotBound;
    ctx.oneShotBound = undefined;
    if (bound !== undefined && Number.isFinite(bound)) return ruleCandidatesNear(ctx, bound);
    if (!ctx.candidates) ctx.candidates = ctx.pass.nodes.filter(n => n.noteId !== ctx.self.noteId);
    return ctx.candidates;
  }
  // 時間の順に並べた一覧（1 回のチェックで 1 回だけ作る）
  function ruleTimeIndex(pass) {
    if (pass.timeIndex) return pass.timeIndex;
    pass.nodes.forEach((n, i) => {
      n.__ri = i;
      n.__rf = ticksToFrames(n.tick);
    });
    const order = [...pass.nodes].sort((a, b) => a.__rf - b.__rf || a.__ri - b.__ri);
    const frames = new Float64Array(order.length);
    order.forEach((n, i) => { frames[i] = n.__rf; });
    // 判定幅の一番大きい値（f）。「判定幅が重なる」の範囲に使う
    let maxJ = 0;
    pass.nodes.forEach(n => {
      const j = n.judgment;
      if (!j) return;
      Object.keys(j).forEach(k => { const v = Number(j[k]); if (Number.isFinite(v) && v > maxJ) maxJ = v; });
    });
    pass.timeIndex = { order, frames, maxJ };
    return pass.timeIndex;
  }
  function ruleCandidatesNear(ctx, bound) {
    const ti = ruleTimeIndex(ctx.pass);
    const f = ctx.self.__rf !== undefined ? ctx.self.__rf : ticksToFrames(ctx.self.tick);
    const lo = f - bound - 1e-6;
    const hi = f + bound + 1e-6;
    let a = 0;
    let b = ti.frames.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (ti.frames[m] < lo) a = m + 1;
      else b = m;
    }
    const out = [];
    for (let i = a; i < ti.order.length && ti.frames[i] <= hi; i++) {
      const n = ti.order[i];
      if (n.noteId !== ctx.self.noteId) out.push(n);
    }
    if (out.length > 1) out.sort((x, y) => x.__ri - y.__ri);
    return out;
  }
  // 式（exists( ) などのカッコの中）が当てはまり得る、時間差の上限（f）を返す関数。分からない時は null（全部を見る）
  // and はどちらか一方の上限、or は大きい方。other.gap_ticks / gap / gap_ms を < <= == で数と比べる式、
  // self と other の判定幅の overlap・time_overlap・late_overlap・early_overlap（0 より大きい）が上限になる
  function ruleFilterBound(ast) {
    const INF = null;
    const isOtherMember = (n, names) => n && n.k === 'member' && n.obj && n.obj.k === 'name' && n.obj.name === 'other' && names.includes(n.name);
    const rootName = (n) => {
      let x = n;
      while (x && (x.k === 'member' || x.k === 'method')) x = x.obj;
      return x && x.k === 'name' ? x.name : null;
    };
    const isOverlapCall = (n) => n && n.k === 'call' && ['overlap', 'time_overlap', 'late_overlap', 'early_overlap'].includes(n.name) && n.args.length === 2
      && ((rootName(n.args[0]) === 'self' && rootName(n.args[1]) === 'other') || (rootName(n.args[0]) === 'other' && rootName(n.args[1]) === 'self'));
    const maxMsPerTick = () => Math.max(...timeMap.tempos.map(t => t.msPerBeat / TICKS_PER_BEAT));
    const winBound = (pass) => ruleTimeIndex(pass).maxJ * 2 + 0.5;
    const flip = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==', '=': '=' };
    const walk = (n) => {
      if (!n) return INF;
      if (n.k === 'and') {
        const a = walk(n.a);
        const b = walk(n.b);
        if (!a) return b;
        if (!b) return a;
        return (pass) => Math.min(a(pass), b(pass));
      }
      if (n.k === 'or') {
        const a = walk(n.a);
        const b = walk(n.b);
        if (!a || !b) return INF;
        return (pass) => Math.max(a(pass), b(pass));
      }
      if (isOverlapCall(n)) return winBound;
      if (n.k === 'cmp' && n.items.length === 2) {
        let [l, r] = n.items;
        let op = n.ops[0];
        if (r.k !== 'num' && l.k === 'num') {
          [l, r] = [r, l];
          op = flip[op] || op;
        }
        if (r.k !== 'num') return INF;
        const c = Number(r.v);
        if (!Number.isFinite(c)) return INF;
        if (isOverlapCall(l) && ((op === '>' && c >= 0) || ((op === '>=' || op === '==' || op === '=') && c > 0))) return winBound;
        if (!['<', '<=', '==', '='].includes(op) || c < 0) return INF;
        if (isOtherMember(l, ['gap'])) return () => c;
        if (isOtherMember(l, ['gap_ms'])) return () => (c * FPS_BASE) / 1000;
        if (isOtherMember(l, ['gap_ticks'])) return () => (c * maxMsPerTick() * FPS_BASE) / 1000;
        return INF;
      }
      return INF;
    };
    return walk(ast);
  }
  function ruleWithOther(ctx, cand, fn) {
    const saved = ctx.other;
    ctx.other = cand;
    try {
      return fn(ctx);
    } finally {
      ctx.other = saved;
    }
  }
  function ruleScan(ctx, condFn, mode) {
    let count = 0;
    for (const cand of ruleCandidates(ctx)) {
      if (!ruleTruthy(ruleWithOther(ctx, cand, condFn))) continue;
      if (mode === 'exists') {
        ctx.matched = cand;
        return true;
      }
      if (count === 0) ctx.matched = cand;
      count++;
    }
    return mode === 'exists' ? false : count;
  }
  function ruleFindRelative(ctx, dir, condFn) {
    const selfTick = ctx.self.tick;
    let best = null;
    for (const cand of ruleCandidates(ctx)) {
      if (dir > 0 ? cand.tick <= selfTick : cand.tick >= selfTick) continue;
      if (condFn && !ruleTruthy(ruleWithOther(ctx, cand, condFn))) continue;
      const closer = !best
        || (dir > 0 ? cand.tick < best.tick : cand.tick > best.tick)
        || (cand.tick === best.tick && Math.abs(cand.lane - ctx.self.lane) < Math.abs(best.lane - ctx.self.lane));
      if (closer) best = cand;
    }
    if (best) ctx.matched = best;
    return best;
  }
  function ruleFindNearest(ctx, condFn) {
    const selfTick = ctx.self.tick;
    let best = null;
    for (const cand of ruleCandidates(ctx)) {
      if (condFn && !ruleTruthy(ruleWithOther(ctx, cand, condFn))) continue;
      const d = Math.abs(cand.tick - selfTick);
      const bd = best ? Math.abs(best.tick - selfTick) : Infinity;
      if (d < bd || (d === bd && best && Math.abs(cand.lane - ctx.self.lane) < Math.abs(best.lane - ctx.self.lane))) best = cand;
    }
    if (best) ctx.matched = best;
    return best;
  }

  const ruleNodePair = (args, ctx, fn) => {
    const a = args[0](ctx);
    const b = args[1](ctx);
    return ruleIsNode(a) && ruleIsNode(b) ? fn(a, b) : null;
  };
  const ruleGridCall = (args, ctx, kind, unit) => {
    const div = ruleToNum(args[0](ctx));
    const node = args[1] ? args[1](ctx) : ctx.self;
    if (!ruleIsNode(node) || !div) return null;
    return ruleGridValue(node, div, kind, unit);
  };
  const ruleGridFn = (kind, unit) => ({ min: 1, max: 2, type: 'num', run: (a, ctx) => ruleGridCall(a, ctx, kind, unit) });
  const ruleMath1 = (fn) => (args, ctx) => {
    const x = ruleToNum(args[0](ctx));
    return x === null ? null : fn(x);
  };

  // ---- 関数（filter: カッコの中で other が使える）----
  const RULE_FUNCS = {
    exists: { min: 1, max: 1, filter: true, type: 'bool', run: (a, ctx) => ruleScan(ctx, a[0], 'exists') },
    count: { min: 1, max: 1, filter: true, type: 'num', run: (a, ctx) => ruleScan(ctx, a[0], 'count') },
    none: { min: 1, max: 1, filter: true, type: 'bool', run: (a, ctx) => !ruleScan(ctx, a[0], 'exists') },
    nearest: { min: 0, max: 1, filter: true, type: 'node', run: (a, ctx) => ruleFindNearest(ctx, a[0] || null) },
    next: { min: 0, max: 1, filter: true, type: 'node', run: (a, ctx) => ruleFindRelative(ctx, 1, a[0] || null) },
    prev: { min: 0, max: 1, filter: true, type: 'node', run: (a, ctx) => ruleFindRelative(ctx, -1, a[0] || null) },
    overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleOverlap(a[0](ctx), a[1](ctx)) },
    lane_overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleNodePair(a, ctx, ruleLaneOverlap) },
    lane_gap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleNodePair(a, ctx, ruleLaneGap) },
    judge_lane_overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleNodePair(a, ctx, ruleJudgeLaneOverlap) },
    late_overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleTimeOverlap(a[0](ctx), a[1](ctx), 'late') },
    early_overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleTimeOverlap(a[0](ctx), a[1](ctx), 'early') },
    time_overlap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleTimeOverlap(a[0](ctx), a[1](ctx), 'both') },
    gap: { min: 2, max: 2, type: 'num', run: (a, ctx) => ruleNodePair(a, ctx, (x, y) => ruleRound2(durationFrames(x.tick, y.tick))) },
    grid_dist: ruleGridFn('dist', 'f'),
    grid_dist_f: ruleGridFn('dist', 'f'),
    grid_dist_ms: ruleGridFn('dist', 'ms'),
    grid_dist_tick: ruleGridFn('dist', 'tick'),
    grid_late: ruleGridFn('late', 'f'),
    grid_late_ms: ruleGridFn('late', 'ms'),
    grid_late_tick: ruleGridFn('late', 'tick'),
    grid_early: ruleGridFn('early', 'f'),
    grid_early_ms: ruleGridFn('early', 'ms'),
    grid_early_tick: ruleGridFn('early', 'tick'),
    grid_offset: ruleGridFn('offset', 'f'),
    grid_offset_ms: ruleGridFn('offset', 'ms'),
    grid_offset_tick: ruleGridFn('offset', 'tick'),
    on_grid: {
      min: 1, max: 2, type: 'bool',
      run: (a, ctx) => {
        const v = ruleGridCall(a, ctx, 'dist', 'tick');
        return v === null ? null : v < 1e-6;
      }
    },
    sum: {
      min: 2, max: 2, filter: true, type: 'num',
      run: (a, ctx) => {
        let total = 0;
        for (const cand of ruleCandidates(ctx)) {
          if (!ruleTruthy(ruleWithOther(ctx, cand, a[1]))) continue;
          const v = ruleToNum(ruleWithOther(ctx, cand, a[0]));
          if (v !== null) total += v;
        }
        return total;
      }
    },
    first: {
      min: 1, max: 1, filter: true, type: 'node',
      run: (a, ctx) => {
        for (const cand of ruleCandidates(ctx)) {
          if (ruleTruthy(ruleWithOther(ctx, cand, a[0]))) {
            ctx.matched = cand;
            return cand;
          }
        }
        return null;
      }
    },
    to_ms: { min: 1, max: 1, type: 'num', run: ruleMath1(x => ruleRound2((x * 1000) / FPS_BASE)) },
    abs: { min: 1, max: 1, type: 'num', run: ruleMath1(Math.abs) },
    floor: { min: 1, max: 1, type: 'num', run: ruleMath1(Math.floor) },
    ceil: { min: 1, max: 1, type: 'num', run: ruleMath1(Math.ceil) },
    sqrt: { min: 1, max: 1, type: 'num', run: ruleMath1(x => (x < 0 ? null : Math.sqrt(x))) },
    round: {
      min: 1, max: 2, type: 'num',
      run: (a, ctx) => {
        const x = ruleToNum(a[0](ctx));
        if (x === null) return null;
        const p = Math.pow(10, a[1] ? (ruleToNum(a[1](ctx)) || 0) : 0);
        return Math.round(x * p) / p;
      }
    },
    min: {
      min: 1, max: Infinity, type: 'num',
      run: (a, ctx) => {
        const vals = a.map(f => ruleToNum(f(ctx))).filter(v => v !== null);
        return vals.length ? Math.min(...vals) : null;
      }
    },
    max: {
      min: 1, max: Infinity, type: 'num',
      run: (a, ctx) => {
        const vals = a.map(f => ruleToNum(f(ctx))).filter(v => v !== null);
        return vals.length ? Math.max(...vals) : null;
      }
    },
    clamp: {
      min: 3, max: 3, type: 'num',
      run: (a, ctx) => {
        const [x, lo, hi] = a.map(f => ruleToNum(f(ctx)));
        if (x === null || lo === null || hi === null) return null;
        return Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), x));
      }
    },
    between: {
      min: 3, max: 3, type: 'bool',
      run: (a, ctx) => {
        const [x, lo, hi] = a.map(f => ruleToNum(f(ctx)));
        if (x === null || lo === null || hi === null) return false;
        return x >= Math.min(lo, hi) - 1e-9 && x <= Math.max(lo, hi) + 1e-9;
      }
    },
    mod: {
      min: 2, max: 2, type: 'num',
      run: (a, ctx) => {
        const x = ruleToNum(a[0](ctx));
        const y = ruleToNum(a[1](ctx));
        return x === null || !y ? null : x % y;
      }
    },
    pow: {
      min: 2, max: 2, type: 'num',
      run: (a, ctx) => {
        const x = ruleToNum(a[0](ctx));
        const y = ruleToNum(a[1](ctx));
        return x === null || y === null ? null : Math.pow(x, y);
      }
    },
    if: { min: 3, max: 3, type: 'any', run: (a, ctx) => (ruleTruthy(a[0](ctx)) ? a[1](ctx) : a[2](ctx)) },
    in: {
      min: 2, max: Infinity, type: 'bool',
      run: (a, ctx) => {
        const x = a[0](ctx);
        return a.slice(1).some(f => ruleEquals(x, f(ctx)));
      }
    }
  };
  const RULE_NODE_METHODS = [
    'grid_dist', 'grid_dist_f', 'grid_dist_ms', 'grid_dist_tick', 'on_grid',
    'grid_late', 'grid_late_ms', 'grid_late_tick', 'grid_early', 'grid_early_ms', 'grid_early_tick',
    'grid_offset', 'grid_offset_ms', 'grid_offset_tick'
  ];
  const RULE_GLOBAL_NAMES = ['self', 'other', 'next', 'prev', 'nearest', 'seg', 'bpm', 'lanes', 'notes', 'measures', 'true', 'false', 'null'];
  const RULE_TYPE_LABELS = { num: '数値', bool: 'はい/いいえ', str: '文字', node: 'ノーツ', win: '判定幅', seg: 'スライドの区間', any: '値', null: 'null' };

  function ruleLevenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[a.length][b.length];
  }
  function ruleSuggest(name, candidates) {
    let best = null;
    let bestDist = Infinity;
    candidates.forEach(c => {
      const d = ruleLevenshtein(name, c);
      if (d < bestDist) { bestDist = d; best = c; }
    });
    return best && bestDist <= Math.max(1, Math.floor(name.length / 3)) ? best : null;
  }
  const ruleSuggestText = (name, candidates) => {
    const hit = ruleSuggest(name, candidates);
    return hit ? `（もしかして「${hit}」？）` : '';
  };

  function compileRuleName(node, scope) {
    const { name, raw } = node;
    switch (name) {
      case 'self': return { type: 'node', fn: ctx => ctx.self };
      case 'other':
        if (!scope.inFilter) throw new RuleSyntaxError('other は exists( ) や count( ) などのカッコの中でだけ使えます', node.start, node.end);
        return { type: 'node', fn: ctx => ctx.other };
      case 'next': return { type: 'node', fn: ctx => ruleFindRelative(ctx, 1, null) };
      // nearest も next・prev と同じように、カッコなしで使える（一番近いノーツ）
      case 'nearest': return { type: 'node', fn: ctx => ruleFindNearest(ctx, null) };
      case 'prev': return { type: 'node', fn: ctx => ruleFindRelative(ctx, -1, null) };
      case 'seg': return { type: 'seg', fn: ctx => ruleSegmentOf(ctx.self) };
      case 'bpm': return { type: 'num', fn: () => state.bpm };
      case 'lanes': return { type: 'num', fn: () => NUM_LANES };
      case 'notes': return { type: 'num', fn: () => state.notes.length };
      case 'measures': return { type: 'num', fn: () => NUM_MEASURES };
      default: break;
    }
    const prop = RULE_NODE_PROPS[name];
    if (prop) {
      if (prop.rel) {
        throw new RuleSyntaxError(`「${raw}」は相手との関係を表す値です。other.${name} や next.${name} のように相手に付けて使います`, node.start, node.end);
      }
      return { type: prop.type, fn: ctx => prop.get(ctx.self, ctx) };
    }
    if (LEGACY_RULE_NAMES.has(raw.toUpperCase())) {
      throw new RuleSyntaxError(`「${raw}」は以前の書き方の名前です。式の下の「新しい書き方に変換」で書き換えられます（一覧の「以前の書き方との対応」も参考にしてください）`, node.start, node.end);
    }
    if (RULE_FUNCS[name]) throw new RuleSyntaxError(`「${raw}」は関数です。${raw}( ) のようにカッコを付けてください`, node.start, node.end);
    const candidates = [...RULE_GLOBAL_NAMES, ...Object.keys(RULE_NODE_PROPS).filter(k => !RULE_NODE_PROPS[k].rel), ...Object.keys(RULE_FUNCS)];
    throw new RuleSyntaxError(`「${raw}」という名前はありません${ruleSuggestText(name, candidates)}`, node.start, node.end);
  }

  function compileRuleMember(node, scope) {
    const obj = compileRuleAst(node.obj, scope);
    const { name, raw } = node;
    const errAt = (msg) => new RuleSyntaxError(msg, node.nameStart, node.nameEnd);
    if (obj.type === 'node' || obj.type === 'any') {
      const prop = RULE_NODE_PROPS[name];
      if (prop) {
        if (prop.rel && node.obj.k === 'name' && node.obj.name === 'self') {
          throw errAt(`「${raw}」は相手との関係を表す値なので self には付けられません（other.${name} や next.${name} のように使います）`);
        }
        // 何か分からない値（if( ) の結果など）に .early・.late を付けた時は、判定幅ならその値
        const winProp = obj.type === 'any' ? RULE_WIN_PROPS[name] : null;
        return { type: prop.type, fn: ctx => { const o = obj.fn(ctx); if (ruleIsNode(o)) return prop.get(o, ctx); return winProp && ruleIsWin(o) ? winProp.get(o) : null; } };
      }
      if (obj.type === 'node') {
        throw errAt(`ノーツに「${raw}」という値はありません${ruleSuggestText(name, Object.keys(RULE_NODE_PROPS))}`);
      }
      return {
        type: 'any',
        fn: ctx => {
          const o = obj.fn(ctx);
          if (ruleIsNode(o)) return RULE_NODE_PROPS[name] ? RULE_NODE_PROPS[name].get(o, ctx) : null;
          if (ruleIsWin(o)) return RULE_WIN_PROPS[name] ? RULE_WIN_PROPS[name].get(o) : null;
          if (ruleIsSeg(o)) return RULE_SEG_PROPS[name] ? RULE_SEG_PROPS[name].get(o) : null;
          return null;
        }
      };
    }
    if (obj.type === 'win') {
      const prop = RULE_WIN_PROPS[name];
      if (!prop) throw errAt(`判定幅に「${raw}」という値はありません（early・late・width が使えます）`);
      return { type: prop.type, fn: ctx => { const o = obj.fn(ctx); return ruleIsWin(o) ? prop.get(o) : null; } };
    }
    if (obj.type === 'seg') {
      const prop = RULE_SEG_PROPS[name];
      if (!prop) throw errAt(`スライドの区間に「${raw}」という値はありません（${Object.keys(RULE_SEG_PROPS).join('・')} が使えます）`);
      return { type: prop.type, fn: ctx => { const o = obj.fn(ctx); return ruleIsSeg(o) ? prop.get(o) : null; } };
    }
    throw errAt(`${RULE_TYPE_LABELS[obj.type] || '値'}には「.${raw}」を付けられません`);
  }

  function compileRuleMethod(node, scope) {
    const obj = compileRuleAst(node.obj, scope);
    if ((obj.type !== 'node' && obj.type !== 'any') || !RULE_NODE_METHODS.includes(node.name)) {
      throw new RuleSyntaxError(`「.${node.raw}( )」という使い方はできません（ノーツには grid_dist( )・grid_late( )・on_grid( ) などが使えます）`, node.nameStart, node.nameEnd);
    }
    if (node.args.length !== 1) throw new RuleSyntaxError(`${node.raw}( ) には値を 1 個書きます（例: next.${node.name}(8)）`, node.start, node.end);
    const def = RULE_FUNCS[node.name];
    const arg = compileRuleAst(node.args[0], scope).fn;
    return { type: def.type, fn: ctx => def.run([arg, obj.fn], ctx) };
  }

  function compileRuleCall(node, scope) {
    const def = RULE_FUNCS[node.name];
    if (!def) {
      if (RULE_NODE_PROPS[node.name]) {
        throw new RuleSyntaxError(`「${node.raw}」は関数ではありません。self.${node.name} のように書いてください`, node.start, node.nameEnd);
      }
      throw new RuleSyntaxError(`「${node.raw}( )」という関数はありません${ruleSuggestText(node.name, Object.keys(RULE_FUNCS))}`, node.start, node.nameEnd);
    }
    const n = node.args.length;
    if (n < def.min || n > def.max) {
      const want = def.min === def.max ? `${def.min} 個` : (def.max === Infinity ? `${def.min} 個以上` : `${def.min}〜${def.max} 個`);
      const hint = (n === 1 && node.args[0].k === 'and' && def.min >= 2) ? '（値の区切りは「,」です）' : '';
      throw new RuleSyntaxError(`${node.raw}( ) には値を ${want} 書きます${hint}`, node.start, node.end);
    }
    const argScope = def.filter ? { ...scope, inFilter: true } : scope;
    const args = node.args.map(a => compileRuleAst(a, argScope).fn);
    // 相手を探す関数：カッコの中の条件から、見る時間の範囲を決めておく（sum は 2 つ目が条件）
    const boundFn = def.filter ? ruleFilterBound(node.args[node.name === 'sum' ? 1 : 0]) : null;
    if (boundFn) {
      return {
        type: def.type,
        fn: ctx => {
          ctx.oneShotBound = boundFn(ctx.pass);
          try {
            return def.run(args, ctx);
          } finally {
            ctx.oneShotBound = undefined;
          }
        }
      };
    }
    return { type: def.type, fn: ctx => def.run(args, ctx) };
  }

  function compileRuleAst(node, scope) {
    switch (node.k) {
      case 'num': { const v = node.v; return { type: 'num', fn: () => v }; }
      case 'str': { const v = node.v; return { type: 'str', fn: () => v }; }
      case 'bool': { const v = node.v; return { type: 'bool', fn: () => v }; }
      case 'null': return { type: 'null', fn: () => null };
      case 'name': return compileRuleName(node, scope);
      case 'member': return compileRuleMember(node, scope);
      case 'method': return compileRuleMethod(node, scope);
      case 'call': return compileRuleCall(node, scope);
      case 'neg': {
        const a = compileRuleAst(node.a, scope);
        return { type: 'num', fn: ctx => { const v = ruleToNum(a.fn(ctx)); return v === null ? null : -v; } };
      }
      case 'bin': {
        const a = compileRuleAst(node.a, scope);
        const b = compileRuleAst(node.b, scope);
        const op = node.op;
        return {
          type: 'num',
          fn: ctx => {
            const x = ruleToNum(a.fn(ctx));
            const y = ruleToNum(b.fn(ctx));
            if (x === null || y === null) return null;
            if (op === '+') return x + y;
            if (op === '-') return x - y;
            if (op === '*') return x * y;
            if (y === 0) return null;
            return op === '/' ? x / y : x % y;
          }
        };
      }
      case 'and': {
        const a = compileRuleAst(node.a, scope);
        const b = compileRuleAst(node.b, scope);
        return { type: 'bool', fn: ctx => ruleTruthy(a.fn(ctx)) && ruleTruthy(b.fn(ctx)) };
      }
      case 'or': {
        const a = compileRuleAst(node.a, scope);
        const b = compileRuleAst(node.b, scope);
        return { type: 'bool', fn: ctx => ruleTruthy(a.fn(ctx)) || ruleTruthy(b.fn(ctx)) };
      }
      case 'not': {
        const a = compileRuleAst(node.a, scope);
        return { type: 'bool', fn: ctx => !ruleTruthy(a.fn(ctx)) };
      }
      case 'cmp': {
        const items = node.items.map(it => compileRuleAst(it, scope));
        const ops = node.ops;
        return {
          type: 'bool',
          fn: ctx => {
            let left = items[0].fn(ctx);
            for (let i = 0; i < ops.length; i++) {
              const right = items[i + 1].fn(ctx);
              if (!ruleCompare(left, ops[i], right)) return false;
              left = right;
            }
            return true;
          }
        };
      }
      case 'in': {
        const a = compileRuleAst(node.a, scope);
        const list = node.list.map(it => compileRuleAst(it, scope));
        const negate = node.negate;
        return {
          type: 'bool',
          fn: ctx => {
            const x = a.fn(ctx);
            const hit = list.some(it => ruleEquals(x, it.fn(ctx)));
            return negate ? !hit : hit;
          }
        };
      }
      case 'cond': {
        const c = compileRuleAst(node.c, scope);
        const a = compileRuleAst(node.a, scope);
        const b = compileRuleAst(node.b, scope);
        return { type: a.type === b.type ? a.type : 'any', fn: ctx => (ruleTruthy(c.fn(ctx)) ? a.fn(ctx) : b.fn(ctx)) };
      }
      default:
        throw new RuleSyntaxError('式を読めませんでした', node.start, node.end);
    }
  }

  function compileRuleSource(src, scope = { inFilter: false }) {
    return compileRuleAst(parseRuleSource(src), scope);
  }

  // ==================== 以前の書き方（大文字の定数）の式を新しい書き方へ変換する ====================
  // 例: DIFF_TICK == 0 & LANE_OVERLAP > 0  →  exists(other.gap_ticks == 0 and other.lane_overlap > 0)

  // 条件式の文字列 → 読み取り結果（new / empty / error）。同じ式は使い回す
  const RULE_CONDITION_CACHE = new Map();
  function getRuleCondition(text) {
    const key = String(text ?? '');
    const cached = RULE_CONDITION_CACHE.get(key);
    if (cached) return cached;
    const src = normalizeRuleText(key);
    let result;
    if (!src.trim()) {
      result = { kind: 'empty' };
    } else {
      try {
        result = { kind: 'new', fn: compileRuleSource(src).fn };
      } catch (e) {
        result = e instanceof RuleSyntaxError
          ? { kind: 'error', message: e.message, start: e.start, end: e.end }
          : { kind: 'error', message: '式を読めませんでした', start: 0, end: src.length };
      }
    }
    if (RULE_CONDITION_CACHE.size > 3000) RULE_CONDITION_CACHE.clear();
    RULE_CONDITION_CACHE.set(key, result);
    return result;
  }

  function runRuleOnNode(compiled, node, pass) {
    const ctx = { self: node, other: null, pass, matched: null, candidates: null };
    let value = null;
    try {
      value = compiled.fn(ctx);
    } catch (e) {
      value = null;
    }
    return { value, hit: ruleTruthy(value), ctx };
  }

  function formatRuleValue(v) {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'number') return String(ruleRound2(v));
    if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
    if (typeof v === 'string') return v;
    if (ruleIsKindStr(v)) return `${v.base}（${v.kind}）`;
    if (ruleIsNode(v)) return `${v.preset?.name || v.codeId}（L${v.lane}・${(ticksToMs(v.tick) / 1000).toFixed(3)}s）`;
    if (ruleIsWin(v)) return `${ruleWinWidth(v)}f`;
    if (ruleIsSeg(v)) return `${RULE_SEG_PROPS.shift.get(v)}L / ${RULE_SEG_PROPS.time.get(v)}f`;
    return String(v);
  }

  // 表示文・直し方の {式} を、そのノーツでの値に置き換える（相手が見つかった式では other で相手を参照できる）
  const RULE_TEMPLATE_CACHE = new Map();
  function renderRuleTemplate(text, ctx) {
    const str = String(text ?? '');
    if (!ctx || !str.includes('{')) return str;
    return str.replace(/\{([^{}]+)\}/g, (all, inner) => {
      let fn = RULE_TEMPLATE_CACHE.get(inner);
      if (fn === undefined) {
        try {
          fn = compileRuleSource(normalizeRuleText(inner), { inFilter: true }).fn;
        } catch (e) {
          fn = null;
        }
        RULE_TEMPLATE_CACHE.set(inner, fn);
      }
      if (!fn) return all;
      try {
        return formatRuleValue(fn({ ...ctx, other: ctx.matched || ctx.other, candidates: null }));
      } catch (e) {
        return all;
      }
    });
  }

  // ★ v89: 使える名前・関数の一覧（ChartMaker の RULE_HELP_SECTIONS をそのまま写した物。条件式の入力欄の説明と、詳細の画面の一覧に使う）
  const RULE_HELP_SECTIONS = [
    {
      id: 'examples', short: 'よく使う例', title: 'よく使う例', examples: true,
      note: 'クリックすると、そのまま条件式に入ります。',
      items: [
        { code: 'exists(other.gap_ticks == 0 and other.lane_overlap > 0)', desc: '同じタイミング・同じレーンに別のノーツが重なっている' },
        { code: 'exists(other.dir != 0 and overlap(self.bad, other.bad))', desc: '前後のノーツと BAD の判定（横の判定幅も含む）が重なっている' },
        { code: 'grid_dist(8) > 0', desc: '8分の線から外れている' },
        { code: 'next.gap < 6f', desc: '次のノーツまで 6f 未満' },
        { code: 'count(other.gap_ticks == 0) >= 2', desc: '自分を入れて 3 つ以上の同時押し' },
        { code: 'seg.shift >= 6 and seg.time < 10f', desc: 'スライドが 10f 未満で 6 レーン以上動く' },
        { code: 'exists(other.is_tap and not other.same_preset and other.gap <= 15f and other.judge_lane_overlap >= 1)', desc: '近くに別の種類のタップがあって、横の判定も重なっている' },
        { code: 'exists(other.lane_overlap > 0 and 0 < other.gap_ticks < 240)', desc: '同じレーンに 1/16 より短い間隔でノーツがある' },
        { code: 'is_end and merged and next(other.lane_overlap > 0).gap < 8f', desc: '合体した終点のすぐ後（8f 未満）に同じレーンのノーツがある' }
      ]
    },
    {
      id: 'basic', short: '基本', title: '書き方の基本',
      items: [
        { code: 'self.lane >= 3', desc: '比べる: == != < <= > >=（「=」1つでも同じ意味）' },
        { code: '0 < next.gap <= 6f', desc: '比較はつなげて範囲を書けます' },
        { code: 'and  or  not', insert: 'and', desc: 'かつ・または・〜でない（& | ! でも書けます）' },
        { code: '6f  50ms  0.1s  2L', insert: '6f', desc: '単位つきの数。時間はすべて f（120fps のフレーム）にそろえて比べます。単位なしは f のまま' },
        { code: 'other.name in ("通常タップ", "金タップ")', desc: 'どれかと同じか（not in で「どれでもない」）。文字は "" か「」で囲みます' },
        { code: 'lane', desc: '名前だけ書くと自分の値になります（lane は self.lane と同じ）' },
        { code: '条件 ? a : b', insert: ' ? : ', desc: '条件で値を切り替える（if(条件, a, b) でも同じ）' },
        { code: '( )', insert: '()', caret: -1, desc: 'カッコで計算の順番をまとめる' }
      ]
    },
    {
      id: 'targets', short: 'ノーツの指定', title: 'ノーツの指定',
      items: [
        { code: 'self', desc: 'いまチェックしているノーツ（スライドは始点・中継点・終点ごと）' },
        { code: 'next / prev', insert: 'next', desc: '時間的にすぐ後 / すぐ前のノーツ（同じスライドの点は除く。無いときは null）' },
        { code: 'next(条件) / prev(条件)', insert: 'next()', caret: -1, desc: '条件に合うノーツのうち、すぐ後 / すぐ前のもの' },
        { code: 'nearest(条件)', insert: 'nearest()', caret: -1, desc: '条件に合うノーツのうち、時間が一番近いもの' },
        { code: 'other', desc: 'exists( ) / count( ) などのカッコの中で、調べている相手のノーツ' },
        { code: 'seg', desc: '自分から次の点までのスライドの区間（タップ・終点では null）' }
      ]
    },
    {
      id: 'search', short: '相手を探す', title: '相手を探す',
      note: '相手は自分以外のノーツです（同じスライドの点は含みません）。カッコの中では other. で相手の値、self. で自分の値を使います。',
      items: [
        { code: 'exists(条件)', insert: 'exists()', caret: -1, desc: '条件に合う相手が 1 つでもあれば true' },
        { code: 'count(条件)', insert: 'count()', caret: -1, desc: '条件に合う相手の数' },
        { code: 'none(条件)', insert: 'none()', caret: -1, desc: '条件に合う相手が 1 つもなければ true' },
        { code: 'first(条件)', insert: 'first()', caret: -1, desc: '条件に合う相手のうち、ノーツを置いた順で最初のもの' },
        { code: 'sum(値, 条件)', insert: 'sum(other.width, other.gap_ticks == 0)', desc: '条件に合う相手の値の合計（例: 同時押しの幅の合計）' }
      ]
    },
    {
      id: 'props', short: 'ノーツの値', title: 'ノーツの値（self. / other. / next. などに付ける）',
      items: [
        { code: '.tick', desc: 'Tick（位置）' },
        { code: '.time / .ms', insert: '.time', desc: '曲の頭からの時間（f / ms）' },
        { code: '.measure / .beat', insert: '.measure', desc: '何小節目・何拍目' },
        { code: '.lane / .right / .width / .center', insert: '.lane', desc: '左端のレーン・右端のレーン・幅・中央' },
        { code: '.type', desc: '"tap" か "slide"。タップは叩き方の "trace" "flick" "trace_flick" とも等しい（self.type == "flick" / self.type == "tap" はどのタップでもはい）' },
        { code: '.role', desc: '"tap" "start" "relay" "end" のどれか。その点の叩き方（タップ・合体したタップ）の "trace" "flick" "trace_flick" とも等しい' },
        { code: '.kind', desc: '叩き方："tap" "trace" "flick" "trace_flick"（スライドの合体していない点は "slide"）' },
        { code: '.is_tap / .is_slide / .is_start / .is_relay / .is_end', insert: '.is_tap', desc: 'その種類なら true' },
        { code: '.is_trace / .is_flick / .is_trace_flick', insert: '.is_flick', desc: 'その叩き方なら true（合体したスライドの始点・終点は、合体したタップの叩き方）' },
        { code: '.early / .late', insert: '.late', desc: 'BAD の判定幅の早い側・遅い側（f）。self.bad.early と同じ。ほかの判定は self.perfect.late のように書く' },
        { code: '.merged', desc: 'タップと合体しているスライドの始点・終点なら true' },
        { code: '.start_merged / .end_merged', insert: '.end_merged', desc: 'そのスライドの始点 / 終点にタップが合体しているか（スライドのどの点でも同じ値。タップは false）' },
        { code: '.name / .tap_name', insert: '.name', desc: 'ノーツ設定の名前 / 合体しているタップの名前' },
        { code: '.preset', desc: 'ノーツ一覧での番号（上から 1, 2, …）' },
        { code: '.id / .slide_id', insert: '.id', desc: 'ノーツ設定の「式用ID」/ スライドの点なら、スライドの「式用ID」（合体した点の .id はタップの ID）' },
        { code: '.ext / .judge_width', insert: '.ext', desc: '横の判定の拡張幅 / 幅＋拡張幅（L）' },
        { code: '.body_ext', desc: 'スライドの帯・中継点の横の拡張幅（L）' },
        { code: '.bpm', desc: 'その位置のテンポ（テンポ変化のプラグインで変えた BPM も反映）' },
        { code: '.points / .index', insert: '.points', desc: 'スライドの点の数 / 何番目の点か（0 が始点）' },
        { code: '.layer', desc: 'レイヤーの名前' }
      ]
    },
    {
      id: 'relation', short: '相手との関係', title: '相手との関係（other. / next. / prev. に付ける）',
      items: [
        { code: '.gap', desc: '自分との時間差（f・絶対値）' },
        { code: '.gap_ms / .gap_ticks', insert: '.gap_ticks', desc: '時間差を ms / Tick で' },
        { code: '.dir', desc: '1 = 自分より後、-1 = 前、0 = 同時' },
        { code: '.lane_overlap / .lane_gap', insert: '.lane_overlap', desc: '重なっているレーン数 / 離れているレーン数' },
        { code: '.judge_lane_overlap', desc: '横の判定幅どうしが重なっている幅（L）' },
        { code: '.same_preset', desc: '自分と同じノーツ設定なら true' }
      ]
    },
    {
      id: 'judge', short: '判定幅', title: '判定幅',
      items: [
        { code: 'self.bad', desc: 'perfect / great / good / bad の判定幅（body はノーツ本体）' },
        { code: '.early / .late / .width', insert: '.late', desc: '早い側・遅い側・合計の幅（f）。例: self.bad.late' },
        { code: 'overlap(self.bad, other.bad)', insert: 'overlap(self.bad, other.bad)', desc: '2 つの判定幅が、時間と横の両方で重なっている量（f）。重なっていなければ 0' },
        { code: 'time_overlap(self.bad, other.bad)', insert: 'time_overlap(self.bad, other.bad)', desc: '時間の向きだけで見た重なり（f・横は見ない）。自分の遅い側＋相手の早い側 − 時間差 のように計算' },
        { code: 'late_overlap( ) / early_overlap( )', insert: 'late_overlap(self.bad, other.bad)', desc: 'time_overlap のうち、相手が後ろ（late）/ 前（early）にある時だけの重なり' }
      ]
    },
    {
      id: 'slide', short: 'スライド', title: 'スライドの区間（seg）',
      items: [
        { code: 'seg.time / seg.ticks / seg.ms', insert: 'seg.time', desc: '区間の長さ（f / Tick / ms）' },
        { code: 'seg.shift / seg.move', insert: 'seg.shift', desc: '横に動くレーン数（絶対値 / 右が +）' },
        { code: 'seg.speed', desc: '1 秒あたりに動くレーン数' },
        { code: 'seg.curve', desc: '"linear" "easein" "easeout"' }
      ]
    },
    {
      id: 'grid', short: 'グリッド', title: 'グリッド',
      items: [
        { code: 'grid_dist(8)', desc: '1/8 の線からの距離（f）。0 なら線の上（小節の頭から数えるので、拍子が変わっても小節線にそろいます）' },
        { code: 'grid_late(8) / grid_early(8)', insert: 'grid_late(8)', desc: '直前の 1/8 の線からどれだけ後ろか / 直後の線までどれだけ前か（f）' },
        { code: 'grid_offset(8)', desc: '近い方の線からのずれ（f）。後ろなら +、前なら −' },
        { code: '_ms / _tick を付ける', insert: 'grid_dist_ms(8)', desc: 'grid_dist_ms(8)・grid_late_tick(8) のように、ms や Tick で求めます' },
        { code: 'on_grid(16)', desc: '1/16 の線の上なら true' },
        { code: 'next.grid_dist(8)', desc: 'ほかのノーツでも使えます' }
      ]
    },
    {
      id: 'math', short: '計算', title: '計算・そのほか',
      items: [
        { code: 'abs(x)  round(x, 桁)  floor(x)  ceil(x)  sqrt(x)', insert: 'abs()', caret: -1, desc: '絶対値・四捨五入・切り捨て・切り上げ・平方根' },
        { code: 'min(a, b, …) / max(a, b, …)', insert: 'min()', caret: -1, desc: '一番小さい値 / 大きい値' },
        { code: 'between(x, 下, 上) / clamp(x, 下, 上)', insert: 'between()', caret: -1, desc: '範囲の中にあるか / 範囲の中に収めた値' },
        { code: 'mod(a, b) / pow(a, b)', insert: 'mod()', caret: -1, desc: '割った余り / べき乗' },
        { code: 'if(条件, a, b)', insert: 'if()', caret: -1, desc: '条件が true なら a、そうでなければ b' },
        { code: 'to_ms(f)', insert: 'to_ms()', caret: -1, desc: 'フレーム（f）を ms に直す（例: to_ms(self.bad.late)）' },
        { code: 'bpm / lanes / notes / measures', insert: 'bpm', desc: '最初の BPM・レーン数・ノーツ数・小節数' }
      ]
    },
    {
      id: 'message', short: '表示文', title: '表示する文への差し込み',
      items: [
        { code: '{next.gap}', desc: '表示文・直し方に {式} と書くと、そのノーツでの値に置き換わります。例: 次のノーツまで {next.gap}f' },
        { code: '{other.name}', desc: 'exists( ) などで見つかった相手は other で参照できます' }
      ]
    },
    {
      id: 'legacy', short: '以前の書き方', title: '以前の書き方との対応',
      note: '以前の大文字の書き方（DIFF_TICK など）の式は、譜面を読み込んだ時に自動でこの書き方に変換されます。相手との値を使う式は「どれか 1 つの相手で当てはまれば」という意味なので exists( ) で囲みます。',
      items: [
        { code: 'DIFF_TICK == 0 & LANE_OVERLAP > 0 → exists(other.gap_ticks == 0 and other.lane_overlap > 0)', insert: 'exists(other.gap_ticks == 0 and other.lane_overlap > 0)', desc: '書き直しの例' },
        { code: 'DIFF_F / DIFF_MS / DIFF_TICK → other.gap / other.gap_ms / other.gap_ticks', insert: 'other.gap', desc: '相手との時間差' },
        { code: 'OTHER_DIR → other.dir', insert: 'other.dir', desc: '相手が前か後か' },
        { code: 'LANE_OVERLAP / LANE_GAP → other.lane_overlap / other.lane_gap', insert: 'other.lane_overlap', desc: 'レーンの重なり・すき間' },
        { code: 'JUDGE_LANE_OVERLAP → other.judge_lane_overlap', insert: 'other.judge_lane_overlap', desc: '横の判定幅の重なり' },
        { code: 'BAD_PLUS_OVERLAP_F / BAD_MINUS_OVERLAP_F → late_overlap / early_overlap(self.bad, other.bad)', insert: 'late_overlap(self.bad, other.bad)', desc: '判定幅の時間の重なり（MAX で両方なら time_overlap）' },
        { code: 'OTHER_ROLE == 4 → other.is_end', insert: 'other.is_end', desc: '相手の部位' },
        { code: 'OTHER_IS_SAME_PRESET / OTHER_MERGED → other.same_preset / other.merged', insert: 'other.same_preset', desc: '同じノーツ設定か・合体しているか' },
        { code: 'DIST_8TH_ABS_F / DIST_8TH_PLUS_F → grid_dist(8) / grid_late(8)', insert: 'grid_dist(8)', desc: '8分の線からの距離' },
        { code: 'SEG_F / SEG_LANE_SHIFT → seg.time / seg.shift', insert: 'seg.time', desc: 'スライドの区間' }
      ]
    }
  ];

  // ==================== ★ v89: 条件式の入力欄（ChartMaker の「条件式の入力補助」rule-editor-assist を写した物） ====================
  //   VS Code のように：色分け（名前・関数・数・単位・比べる記号・カッコの組の色）・カーソルの隣のカッコの組・
  //   入力中の候補（↑↓ で選び Tab か Enter で入る。Ctrl+Space でいつでも）と説明・関数のカッコの中で今どの値かの案内・
  //   構文エラーの所に赤い波線・改行で字下げ・Tab / Shift+Tab で字下げ。下に記号のボタン（スマホでも書きやすいように）
  const CodeEditor = (() => {
    const KEYWORDS = new Set(["and", "or", "not", "in"]);
    const GLOBALS = new Set(RULE_GLOBAL_NAMES);
    const UNITS = Object.keys(RULE_UNITS).map((u) => u.toLowerCase());
    const toProp = (o) => new Map(Object.entries(o).map(([name, d]) => [name, { name, type: d.type, rel: !!d.rel }]));
    const NODE_PROPS = toProp(RULE_NODE_PROPS), SEG_PROPS = toProp(RULE_SEG_PROPS), WIN_PROPS = toProp(RULE_WIN_PROPS);
    const FUNCS = new Map(Object.entries(RULE_FUNCS).filter(([n]) => n !== "in").map(([name, d]) => [name, { name, type: d.type || "any" }]));
    const METHODS = new Set(RULE_NODE_METHODS);
    const typeLabel = (t) => RULE_TYPE_LABELS[t] || "";
    // 説明（ChartMaker の「使える名前・関数の一覧」から。同じ名前は先に見つけた説明）
    const HELP = new Map();
    const order = ["targets", "search", "props", "relation", "judge", "slide", "grid", "math", "basic"];
    [...RULE_HELP_SECTIONS].sort((a, b) => ((order.indexOf(a.id) + 99) % 99) - ((order.indexOf(b.id) + 99) % 99)).forEach((sec) => {
      if (!order.includes(sec.id)) return;
      sec.items.forEach((it) => {
        const code = String(it.code || "");
        const re = /(\.)?([A-Za-z_][A-Za-z0-9_]*)(\s*\(([^)]*)\))?/g;
        let m;
        while ((m = re.exec(code))) {
          const name = m[2].toLowerCase();
          const kind = m[1] ? "prop" : m[3] !== undefined ? "func" : "name";
          const key = `${kind}:${name}`;
          if (!HELP.has(key)) HELP.set(key, { desc: it.desc, sig: m[3] !== undefined ? `${m[2]}(${(m[4] || "").trim()})` : "" });
        }
      });
    });
    const helpOf = (kind, name) => HELP.get(`${kind}:${name}`) || (kind === "method" ? HELP.get(`func:${name}`) : null) || (kind === "name" ? HELP.get(`prop:${name}`) : null);

    // ---- 色分け用の字句 ----
    const OPS2 = ["==", "!=", "<>", "<=", ">=", "&&", "||"];
    const OPEN_Q = { '"': '"', "'": "'", "「": "」", "“": "”", "‘": "’" };
    function lex(text) {
      const out = [];
      let i = 0;
      const n = text.length;
      while (i < n) {
        const ch = text[i];
        if (/\s/.test(ch)) { let j = i; while (j < n && /\s/.test(text[j])) j++; out.push({ t: "ws", s: i, e: j }); i = j; continue; }
        if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] || ""))) {
          const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(i));
          let j = i + m[0].length;
          out.push({ t: "num", s: i, e: j });
          const u = /^[A-Za-z]+/.exec(text.slice(j));
          if (u) { out.push({ t: UNITS.includes(u[0].toLowerCase()) ? "unit" : "bad", s: j, e: j + u[0].length }); j += u[0].length; }
          i = j;
          continue;
        }
        if (/[A-Za-z_]/.test(ch)) { const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i)); out.push({ t: "id", s: i, e: i + m[0].length, v: m[0].toLowerCase() }); i += m[0].length; continue; }
        if (OPEN_Q[ch]) {
          const close = OPEN_Q[ch];
          let j = i + 1;
          while (j < n && text[j] !== close && !(ch !== '"' && ch !== "'" && text[j] === '"')) j++;
          out.push({ t: "str", s: i, e: Math.min(n, j + 1), open: j >= n });
          i = Math.min(n, j + 1);
          continue;
        }
        const two = text.slice(i, i + 2);
        if (OPS2.includes(two)) { out.push({ t: "op", s: i, e: i + 2 }); i += 2; continue; }
        if (ch === "(" || ch === ")") { out.push({ t: ch, s: i, e: i + 1 }); i++; continue; }
        if ("=<>&|!+-*/%?:,.".includes(ch)) { out.push({ t: ch === "." ? "dot" : ch === "," ? "comma" : "op", s: i, e: i + 1 }); i++; continue; }
        out.push({ t: "bad", s: i, e: i + 1 });
        i++;
      }
      return out;
    }
    const prevSolid = (toks, k) => { for (let j = k - 1; j >= 0; j--) if (toks[j].t !== "ws") return toks[j]; return null; };
    const nextSolid = (toks, k) => { for (let j = k + 1; j < toks.length; j++) if (toks[j].t !== "ws") return toks[j]; return null; };
    function classify(text, caret) {
      const toks = lex(text);
      const cls = new Array(text.length).fill("");
      const paint = (t, c) => { for (let i = t.s; i < t.e; i++) cls[i] = c; };
      const stack = [];
      const pairs = new Map();
      toks.forEach((t, k) => {
        if (t.t === "id") {
          const pv = prevSolid(toks, k), nx = nextSolid(toks, k);
          const call = nx && nx.t === "(";
          if (pv && pv.t === "dot") paint(t, call ? (METHODS.has(t.v) ? "k-func" : "k-unknown") : "k-prop");
          else if (KEYWORDS.has(t.v)) paint(t, "k-kw");
          else if (call) paint(t, FUNCS.has(t.v) ? "k-func" : "k-unknown");
          else if (t.v === "true" || t.v === "false" || t.v === "null") paint(t, "k-const");
          else if (GLOBALS.has(t.v)) paint(t, "k-global");
          else if (NODE_PROPS.has(t.v)) paint(t, "k-prop");
          else paint(t, "k-unknown");
        } else if (t.t === "num") paint(t, "k-num");
        else if (t.t === "unit") paint(t, "k-unit");
        else if (t.t === "str") paint(t, t.open ? "k-str k-open" : "k-str");
        else if (t.t === "op") paint(t, /[=<>!]/.test(text[t.s]) ? "k-cmp" : "k-op");
        else if (t.t === "dot" || t.t === "comma") paint(t, "k-op");
        else if (t.t === "bad") paint(t, "k-bad");
        else if (t.t === "(") stack.push(t);
        else if (t.t === ")") {
          const o = stack.pop();
          if (o) { pairs.set(o.s, t.s); pairs.set(t.s, o.s); const depth = stack.length % 3; cls[o.s] = `k-p${depth}`; cls[t.s] = `k-p${depth}`; }
          else cls[t.s] = "k-bad";
        }
      });
      stack.forEach((o) => { cls[o.s] = "k-bad k-unclosed"; });
      const match = new Set();
      [caret - 1, caret].forEach((p) => { if (p >= 0 && pairs.has(p) && match.size === 0) { match.add(p); match.add(pairs.get(p)); } });
      return { toks, cls, match };
    }
    // ドットの前の物の種類：'self' 'node' 'win' 'seg' 'value' 'unknown'
    function receiverType(text, dot) {
      let j = dot - 1;
      while (j >= 0 && text[j] === " ") j--;
      if (j < 0) return "unknown";
      if (text[j] === ")") {
        let depth = 0;
        for (; j >= 0; j--) { if (text[j] === ")") depth++; else if (text[j] === "(" && --depth === 0) break; }
        let k = j;
        while (k > 0 && /[A-Za-z0-9_]/.test(text[k - 1])) k--;
        const f = FUNCS.get(text.slice(k, j).toLowerCase());
        if (f && f.type === "node") return "node";
        if (f && (f.type === "num" || f.type === "bool" || f.type === "str")) return "value";
        return "unknown";
      }
      let k = j + 1;
      while (k > 0 && /[A-Za-z0-9_]/.test(text[k - 1])) k--;
      const name = text.slice(k, j + 1).toLowerCase();
      if (!name) return "unknown";
      const typeOfProp = (p) => (p.type === "win" ? "win" : p.type === "seg" ? "seg" : "value");
      if (text[k - 1] === ".") {
        const parent = receiverType(text, k - 1);
        if (parent === "seg" || parent === "win") return "value";
        const p = NODE_PROPS.get(name);
        return p ? typeOfProp(p) : "unknown";
      }
      if (name === "self") return "self";
      if (name === "other" || name === "next" || name === "prev") return "node";
      if (name === "seg") return "seg";
      const p = NODE_PROPS.get(name);
      return p ? typeOfProp(p) : "unknown";
    }
    const propItem = (p) => ({ label: p.name, insert: p.name, kind: "prop", type: typeLabel(p.type), help: helpOf("prop", p.name) });
    const methodItem = (name) => ({ label: name, insert: `${name}()`, caret: -1, kind: "method", type: typeLabel(FUNCS.get(name)?.type), help: helpOf("method", name) });
    function candidatesFor(text, start) {
      const before = text[start - 1];
      if (start > 0 && /[0-9]/.test(before)) return UNITS.map((u) => ({ label: u === "l" ? "L" : u, insert: u === "l" ? "L" : u, kind: "unit", type: "単位", help: { desc: { f: "フレーム（120fps）", ms: "ミリ秒", s: "秒", l: "レーン数" }[u] || "" } }));
      if (before === ".") {
        const rt = receiverType(text, start - 1);
        if (rt === "win") return [...WIN_PROPS.values()].map(propItem);
        if (rt === "seg") return [...SEG_PROPS.values()].map(propItem);
        if (rt === "value") return [];
        return [...[...NODE_PROPS.values()].filter((p) => rt !== "self" || !p.rel).map(propItem), ...[...METHODS].map(methodItem)];
      }
      const list = [];
      KEYWORDS.forEach((k) => list.push({ label: k, insert: k, kind: "kw", type: "ことば", help: { desc: { and: "かつ（& でも書けます）", or: "または（| でも書けます）", not: "〜でない（! でも書けます）", in: "どれかと同じか: x in (a, b)" }[k] } }));
      GLOBALS.forEach((gl) => list.push({ label: gl, insert: gl, kind: "name", type: ["self", "other", "next", "prev"].includes(gl) ? "ノーツ" : gl === "seg" ? typeLabel("seg") : "", help: helpOf("name", gl) }));
      FUNCS.forEach((f, name) => list.push({ label: name, insert: `${name}()`, caret: -1, kind: "func", type: typeLabel(f.type), help: helpOf("func", name) }));
      NODE_PROPS.forEach((p) => { if (!p.rel && !GLOBALS.has(p.name) && !FUNCS.has(p.name)) list.push({ ...propItem(p), type: `自分の${typeLabel(p.type)}` }); });
      return list;
    }
    const inString = (text, pos) => { const toks = lex(text.slice(0, pos)); const last = toks[toks.length - 1]; return !!(last && last.t === "str" && last.open); };
    // 記号のボタン：[ボタンの字, 入れる字, 入れた後にカーソルを戻す数]
    const KEYS = [["==", " == "], ["!=", " != "], ["<", " < "], ["<=", " <= "], [">", " > "], [">=", " >= "], ["and", " and "], ["or", " or "], ["not", "not "], ["( )", "()", -1], [",", ", "],
      ["f", "f"], ["ms", "ms"], ["L", "L"], ["self.", "self."], ["other.", "other."], ["next.", "next."], ["prev.", "prev."], ["exists( )", "exists()", -1], ["count( )", "count()", -1]];
    const ICON = { func: "ƒ", method: "ƒ", prop: "◆", kw: "⌘", name: "●", unit: "u" };

    // field（textarea）を VS Code のような入力欄にする。container：候補・案内の小窓を入れる所（dialog の中なら dialog）
    function attach(field, container) {
      const wrap = document.createElement("div");
      wrap.className = "ce-wrap";
      const back = document.createElement("div");
      back.className = "ce-back";
      const hl = document.createElement("div");
      hl.className = "ce-hl";
      back.appendChild(hl);
      field.parentNode.insertBefore(wrap, field);
      wrap.appendChild(back);
      wrap.appendChild(field);
      field.classList.add("ce-field");
      const keys = document.createElement("div");
      keys.className = "ce-keys";
      keys.innerHTML = KEYS.map(([l, ins, b], i) => `<button type="button" data-ce-k="${i}" tabindex="-1">${esc(l)}</button>`).join("");
      wrap.after(keys);
      const pop = document.createElement("div");
      pop.className = "ce-pop ce-hidden";
      pop.innerHTML = '<div class="ce-list"></div><div class="ce-doc"></div>';
      const sig = document.createElement("div");
      sig.className = "ce-sig ce-hidden";
      container.appendChild(pop);
      container.appendChild(sig);
      const popList = pop.querySelector(".ce-list"), popDoc = pop.querySelector(".ce-doc");
      pop.addEventListener("pointerdown", (e) => e.preventDefault());
      let items = [], selI = 0, wordStart = 0, open = false, err = null;

      const syncScroll = () => { hl.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`; };
      function syncBox() {
        const cs = getComputedStyle(field);
        ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "lineHeight", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "tabSize"].forEach((k) => { hl.style[k] = cs[k]; });
        hl.style.left = `${parseFloat(cs.borderLeftWidth) || 0}px`;
        hl.style.top = `${parseFloat(cs.borderTopWidth) || 0}px`;
        hl.style.width = `${field.clientWidth}px`;
        hl.style.minHeight = `${field.clientHeight}px`;
        back.style.borderRadius = cs.borderRadius;
        syncScroll();
      }
      function render() {
        const text = field.value;
        const caret = document.activeElement === field ? field.selectionStart ?? text.length : -5;
        const { cls, match } = classify(text, caret);
        err = null;
        if (text.trim()) { const c = getRuleCondition(text); if (c.kind === "error") err = { start: Math.max(0, c.start), end: Math.max(c.start + 1, c.end), message: c.message }; }
        field.classList.toggle("ce-has-error", !!err);
        field.title = err ? `${err.start + 1} 文字目: ${err.message}` : "";
        let html = "", i = 0;
        const key = (k) => `${cls[k]}|${err && k >= err.start && k < err.end ? 1 : 0}|${match.has(k) ? 1 : 0}`;
        while (i < text.length) {
          if (i === caret) html += '<span class="ce-caret"></span>';
          let j = i + 1;
          const kk = key(i);
          while (j < text.length && j !== caret && key(j) === kk) j++;
          const c = [cls[i], err && i >= err.start && i < err.end ? "k-err" : "", match.has(i) ? "k-match" : ""].filter(Boolean).join(" ");
          const part = esc(text.slice(i, j));
          html += c ? `<span class="${c}">${part}</span>` : part;
          i = j;
        }
        if (caret >= text.length) html += '<span class="ce-caret"></span>';
        if (err && err.start >= text.length) html += '<span class="k-err k-eol">&#8203; </span>';
        if (text.endsWith("\n")) html += " ";
        hl.innerHTML = html;
        syncScroll();
      }
      function caretRect() {
        const m = hl.querySelector(".ce-caret");
        if (!m) return field.getBoundingClientRect();
        const r = m.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(hl).lineHeight) || 16;
        return { left: r.left, right: r.left, top: r.top, bottom: r.top + lh };
      }
      function hidePop() { pop.classList.add("ce-hidden"); open = false; items = []; }
      function renderDoc() {
        const h = items[selI] && items[selI].help;
        if (!h || (!h.desc && !h.sig)) { popDoc.classList.add("ce-hidden"); return; }
        popDoc.classList.remove("ce-hidden");
        popDoc.innerHTML = `${h.sig ? `<code>${esc(h.sig)}</code><br>` : ""}${esc(h.desc || "")}`;
      }
      function placePop() {
        const r = caretRect();
        pop.style.left = "0px"; pop.style.top = "0px";
        const pw = pop.offsetWidth, ph = pop.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
        let top = r.bottom + 4;
        if (top + ph > vh - 8 && r.top - ph - 4 > 8) top = r.top - ph - 4;
        pop.style.left = `${Math.max(8, Math.min(vw - pw - 8, r.left - 18))}px`;
        pop.style.top = `${Math.max(8, top)}px`;
      }
      function updateCompletion(force = false) {
        const text = field.value, caret = field.selectionStart;
        if (caret !== field.selectionEnd || inString(text, caret)) return hidePop();
        let st = caret;
        while (st > 0 && /[A-Za-z0-9_]/.test(text[st - 1])) st--;
        let numEnd = st;
        while (numEnd < caret && /[0-9]/.test(text[numEnd])) numEnd++;
        if (numEnd > st) st = numEnd;
        const word = text.slice(st, caret).toLowerCase();
        if (!force && !word && text[st - 1] !== ".") return hidePop();
        let list = candidatesFor(text, st);
        if (word) {
          const scored = [];
          list.forEach((it) => { const l = it.label.toLowerCase(); const i = l.indexOf(word); if (i >= 0) scored.push({ it, score: (i === 0 ? 0 : l[i - 1] === "_" ? 1 : 2) * 1000 + l.length }); });
          scored.sort((a, b) => a.score - b.score || a.it.label.localeCompare(b.it.label));
          list = scored.map((x) => x.it);
          if (list.length === 1 && list[0].label.toLowerCase() === word && !force) return hidePop();
        } else list.sort((a, b) => a.label.localeCompare(b.label));
        if (!list.length) return hidePop();
        items = list.slice(0, 60); selI = 0; wordStart = st; open = true;
        popList.innerHTML = items.map((it, i) => {
          const l = it.label, at = word ? l.toLowerCase().indexOf(word) : -1;
          const lbl = at >= 0 ? `${esc(l.slice(0, at))}<b>${esc(l.slice(at, at + word.length))}</b>${esc(l.slice(at + word.length))}` : esc(l);
          return `<div class="ce-item${i === selI ? " is-sel" : ""}" data-i="${i}"><span class="ce-ico i-${it.kind}">${ICON[it.kind] || "·"}</span><span class="ce-lbl">${lbl}${it.kind === "func" || it.kind === "method" ? "( )" : ""}</span><span class="ce-type">${esc(it.type || "")}</span></div>`;
        }).join("");
        renderDoc();
        pop.classList.remove("ce-hidden");
        placePop();
      }
      function moveSel(d) {
        if (!items.length) return;
        selI = (selI + d + items.length) % items.length;
        popList.querySelectorAll(".ce-item").forEach((el, i) => el.classList.toggle("is-sel", i === selI));
        popList.querySelector(".ce-item.is-sel")?.scrollIntoView({ block: "nearest" });
        renderDoc();
      }
      // 選んだ所を text に置き換える（元に戻す（Ctrl+Z）が効くように、なるべく入力として入れる）
      function replaceSel(text, a, b, caretAt, caretEnd = caretAt) {
        field.focus();
        field.setSelectionRange(a, b);
        let ok = false;
        try { ok = document.execCommand("insertText", false, text); } catch { ok = false; }
        if (!ok || field.value.slice(a, a + text.length) !== text) {
          const v = field.value;
          field.value = v.slice(0, a) + text + v.slice(b);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        field.setSelectionRange(caretAt, caretEnd);
      }
      function accept(i = selI) {
        const it = items[i];
        if (!it) return;
        const text = field.value, caret = field.selectionStart;
        let end = caret;
        while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end++;
        let ins = it.insert, back2 = it.caret || 0;
        if (ins.endsWith("()") && text[end] === "(") { ins = ins.slice(0, -2); back2 = 0; }
        const pos = wordStart + ins.length + back2;
        replaceSel(ins, wordStart, end, pos);
        hidePop();
        render();
        updateSignature();
      }
      popList.addEventListener("click", (e) => { const el = e.target.closest(".ce-item"); if (el) accept(Number(el.dataset.i)); });
      function updateSignature() {
        if (document.activeElement !== field) { sig.classList.add("ce-hidden"); return; }
        const text = field.value, caret = field.selectionStart;
        const toks = lex(text.slice(0, caret));
        const stack = [];
        toks.forEach((t, k) => { if (t.t === "(") stack.push({ k, commas: 0 }); else if (t.t === ")") stack.pop(); else if (t.t === "comma" && stack.length) stack[stack.length - 1].commas++; });
        const op = stack[stack.length - 1];
        const nameTok = op && prevSolid(toks, op.k);
        if (!op || !nameTok || nameTok.t !== "id") { sig.classList.add("ce-hidden"); return; }
        const isMethod = (prevSolid(toks, toks.indexOf(nameTok)) || {}).t === "dot";
        const h = helpOf(isMethod ? "method" : "func", nameTok.v);
        const f = FUNCS.get(nameTok.v);
        if (!f && !h) { sig.classList.add("ce-hidden"); return; }
        const sigText = h && h.sig ? h.sig : `${nameTok.v}()`;
        const m = /^([^(]*)\((.*)\)$/.exec(sigText);
        let shown = esc(sigText);
        if (m) {
          const params = m[2].split(",").map((x) => x.trim()).filter((x) => x.length);
          const idx = Math.min(op.commas, Math.max(0, params.length - 1));
          shown = `${esc(m[1])}(${params.map((x, i) => (i === idx ? `<b>${esc(x)}</b>` : esc(x))).join(", ")})`;
        }
        sig.innerHTML = `<code>${shown}</code>${h && h.desc ? ` <span class="d">— ${esc(h.desc)}</span>` : ""}`;
        sig.classList.remove("ce-hidden");
        const r = caretRect(), fr = field.getBoundingClientRect();
        sig.style.left = "0px"; sig.style.top = "0px";
        const w = sig.offsetWidth, hgt = sig.offsetHeight;
        sig.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left - 24))}px`;
        let top = Math.min(r.top, fr.top) - hgt - 4;
        if (top < 8) {
          top = Math.max(r.bottom, fr.bottom) + 4;
          if (!pop.classList.contains("ce-hidden")) { const pr = pop.getBoundingClientRect(); if (top + hgt > pr.top && top < pr.bottom) top = pr.bottom + 4; }
          if (top + hgt > window.innerHeight - 4) { sig.classList.add("ce-hidden"); return; }
        }
        sig.style.top = `${top}px`;
      }
      const INDENT = "  ";
      function autoIndent(e) {
        const v = field.value, s = field.selectionStart, en = field.selectionEnd;
        const lineStart = v.lastIndexOf("\n", s - 1) + 1;
        const line = v.slice(lineStart, s);
        const indent = (/^[ \t]*/.exec(line) || [""])[0];
        if (e.key === "Enter" && !e.shiftKey) {
          const before = line.replace(/\s+$/, ""), after = v.slice(en);
          let ins, caret;
          if (/[([{]$/.test(before)) {
            const inner = indent + INDENT;
            if (/^\s*[)\]}]/.test(after)) { ins = "\n" + inner + "\n" + indent; caret = s + 1 + inner.length; }
            else { ins = "\n" + inner; caret = s + ins.length; }
          } else { ins = "\n" + indent; caret = s + ins.length; }
          e.preventDefault();
          replaceSel(ins, s, en, caret);
          return true;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          if (s === en && !e.shiftKey) { replaceSel(INDENT, s, en, s + INDENT.length); return true; }
          let blockEnd = v.indexOf("\n", en > s && v[en - 1] === "\n" ? en - 1 : en);
          if (blockEnd < 0) blockEnd = v.length;
          const lines = v.slice(lineStart, blockEnd).split("\n");
          const out = lines.map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, "") : INDENT + l)).join("\n");
          if (s === en) replaceSel(out, lineStart, blockEnd, e.shiftKey ? Math.max(lineStart, s - (lines[0].length - out.split("\n")[0].length)) : s + INDENT.length);
          else replaceSel(out, lineStart, blockEnd, lineStart, lineStart + out.length);
          return true;
        }
        if ((e.key === ")" || e.key === "]" || e.key === "}") && s === en && line.length >= INDENT.length && /^[ \t]+$/.test(line)) {
          e.preventDefault();
          const shorter = line.slice(0, line.length - INDENT.length);
          replaceSel(shorter + e.key, lineStart, s, lineStart + shorter.length + 1);
          return true;
        }
        if (e.key === "Backspace" && s === en && line.length >= INDENT.length && /^ +$/.test(line)) {
          e.preventDefault();
          const cut = ((line.length - 1) % INDENT.length) + 1;
          replaceSel("", s - cut, s, s - cut);
          return true;
        }
        return false;
      }
      let last = null, lastCaret = null;
      const onInput = (e) => {
        render();
        if (e && e.isComposing) return;
        const t = e && e.inputType;
        if (!t || t.startsWith("insert")) updateCompletion(); else if (open) updateCompletion();
        updateSignature();
      };
      const onKey = (e) => {
        if (e.isComposing) return;
        if (open && !pop.classList.contains("ce-hidden")) {
          if (e.key === "ArrowDown") { e.preventDefault(); moveSel(1); return; }
          if (e.key === "ArrowUp") { e.preventDefault(); moveSel(-1); return; }
          if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); accept(); return; }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); hidePop(); return; }
          if (e.key === "PageDown") { e.preventDefault(); moveSel(8); return; }
          if (e.key === "PageUp") { e.preventDefault(); moveSel(-8); return; }
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey && autoIndent(e)) { hidePop(); render(); updateSignature(); return; }
        if ((e.ctrlKey || e.metaKey) && (e.key === " " || e.code === "Space")) { e.preventDefault(); updateCompletion(true); }
      };
      const onCaret = () => {
        if (last === field.value && lastCaret === field.selectionStart) return;
        last = field.value; lastCaret = field.selectionStart;
        render();
        if (open) { const st = field.selectionStart; if (st < wordStart || st !== field.selectionEnd) hidePop(); else updateCompletion(); }
        updateSignature();
      };
      const onBlur = () => setTimeout(() => { if (document.activeElement === field) return; hidePop(); sig.classList.add("ce-hidden"); last = null; render(); }, 0);
      field.addEventListener("input", onInput);
      field.addEventListener("keydown", onKey, true);
      field.addEventListener("keyup", onCaret);
      field.addEventListener("click", onCaret);
      field.addEventListener("focus", onCaret);
      field.addEventListener("blur", onBlur);
      field.addEventListener("scroll", syncScroll);
      keys.addEventListener("pointerdown", (e) => e.preventDefault()); // 入力欄から外れないように
      keys.addEventListener("click", (e) => {
        const b = e.target.closest("[data-ce-k]");
        if (!b) return;
        const [, ins, back2] = KEYS[Number(b.dataset.ceK)];
        const s0 = document.activeElement === field ? field.selectionStart : field.value.length;
        const e0 = document.activeElement === field ? field.selectionEnd : field.value.length;
        replaceSel(ins, s0, e0, s0 + ins.length + (back2 || 0));
        render(); updateSignature();
        if (/\.$/.test(ins)) updateCompletion(true);
      });
      const ro = window.ResizeObserver ? new ResizeObserver(syncBox) : null;
      ro?.observe(field);
      syncBox();
      render();
      return {
        refresh: () => { syncBox(); render(); },
        insert(text) { const s0 = field.selectionStart ?? field.value.length; replaceSel(text, s0, field.selectionEnd ?? s0, s0 + text.length); render(); },
        destroy() { ro?.disconnect(); pop.remove(); sig.remove(); }
      };
    }
    return { attach };
  })();

  // ---- ChartMaker から写した部分（ここまで） ----

  // ==================== エラーを調べる（ChartMaker の runAllErrorChecks から、画面に出す所を外した物） ====================
  //   返す物：[{ ni: ノーツの番号, pi: スライドの点の番号（タップは -1）, oi: 相手のノーツの番号（無ければ -1）, tick, lane, width, name, message, solution,
  //            rk: どの条件か（「ノーツの種類:一覧の名前|r番号」。詳細の画面で当てはまる数を出す） }]
  function checkErrors(blk, eff = effectiveOf(blk.cfg)) {
    const notes = blk.notes.map((n, i) => ({ ...n, id: `n${i}`, customErrorRules: [] }));
    setChart(notes, blk.bpm, blk.m, eff.presets);
    const errors = [];
    const allNodes = buildTestableNodes();
    const pass = { nodes: allNodes };
    allNodes.forEach((nodeA) => {
      const entries = (nodeA.ruleEntries || []).filter((e) => e.rule && e.rule.enabled && String(e.rule.condition || "").trim());
      entries.forEach(({ rule, owner }) => {
        const compiled = getRuleCondition(rule.condition);
        if (compiled.kind !== "new") return;
        const { hit, ctx } = runRuleOnNode(compiled, nodeA, pass);
        if (!hit) return;
        const other = ctx.matched;
        const isSlide = nodeA.note.type === "slide";
        // ★ v88: 文・直し方は、整える前の条件から（ChartMaker は空の時に「配置または判定設定を見直してください。」などを入れるが、
        //   詳細の画面では「直し方（なくても大丈夫）」なので、書いていない時は出さない）
        const [opid, olist] = String(owner).split(":");
        const src = ((eff.byId.get(opid) || {})[olist] || [])[Number(String(rule.id).slice(1))] || rule;
        errors.push({
          ni: Number(String(nodeA.noteId).slice(1)),
          pi: isSlide ? nodeA.pointIndex : -1,
          oi: other ? Number(String(other.noteId).slice(1)) : -1,
          tick: nodeA.tick, lane: nodeA.lane, width: nodeA.width,
          name: isSlide ? `${nodeA.roleLabel}${nodeA.mergedTapName ? `（${nodeA.mergedTapName}）` : ""}` : nodeA.preset.name,
          message: renderRuleTemplate(src.message || "エラー条件に一致しました", ctx),
          solution: src.solution ? renderRuleTemplate(src.solution, ctx) : "",
          rk: `${owner}|${rule.id}`
        });
      });
    });
    errors.sort((a, b) => a.tick - b.tick || a.lane - b.lane || a.ni - b.ni);
    return errors;
  }

  // ==================== 配置ごとのノーツ設定（★ v88: 詳細の画面で変えた所を、写したノーツ設定に重ねる） ====================
  const RULE_LISTS = ["errorRules", "slideStartErrorRules", "slideEndErrorRules", "slideHoldErrorRules"];
  function effectiveOf(cfg) {
    const ov = cfg && cfg.presets ? cfg.presets : {};
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    // ★ v89: 足した種類は、もとにした種類を写して名前・叩き方・真ん中の印を変えた物
    const raws = PRESETS_RAW.concat((cfg && Array.isArray(cfg.custom) ? cfg.custom : []).map((c) => {
      const b = PRESETS_RAW.find((x) => x.id === c.base) || PRESETS_RAW[0];
      return { ...b, id: c.id, name: c.name, base: b.id, custom: true, ...(b.type === "tap" ? { tapKind: c.tapKind || b.tapKind, tapCenterMark: c.tapCenterMark || b.tapCenterMark } : {}) };
    }));
    const presets = raws.map((p) => {
      const o = own(ov, p.id) ? ov[p.id] : null;
      const q = { ...p };
      if (o) for (const k of Object.keys(o)) if (k !== "style" && k !== "gold") q[k] = o[k];
      if (o && o.gold && p.type === "slide") q.slideColors = [q.color, o.gold];
      // 条件に番号を付け直す（詳細の画面で、どの条件に当てはまったかを数えるため）
      for (const k of RULE_LISTS) if (Array.isArray(q[k])) q[k] = q[k].map((r, i) => ({ ...r, id: `r${i}` }));
      return q;
    });
    const styles = {};
    for (const p of raws) { const o = own(ov, p.id) ? ov[p.id] : null; const st = NOTE_STYLES[p.base || p.id]; styles[p.id] = o && o.style ? { ...st, ...o.style } : st; }
    return { presets, byId: new Map(presets.map((p) => [p.id, p])), styles };
  }
  // 詳細（cfg）を整える（Bot の utils/articleFile.js の cleanNotesCfg と同じ決まり）。変えた所が無ければ undefined
  const CFG_IDS = ["tap", "extap", "trace", "flick", "exflick", "tflick", "nojudge", "slide"];
  const CFG_J_KEYS = ["perfectPlusF", "perfectMinusF", "greatPlusF", "greatMinusF", "goodPlusF", "goodMinusF", "badPlusF", "badMinusF"];
  const CFG_STYLE = [["useNoteColor", "bool"], ["fill", "hex"], ["border", "hex"], ["borderWidth", 0, 6, 4], ["noBorder", "bool"], ["glow", 0, 24, 1], ["glowColor", "hex"],
    ["dotShape", ["circle", "diamond", "square"]], ["dotSize", 0.4, 2.2, 20], ["arrowShape", ["chevron", "triangle"]], ["arrowSize", 0.5, 2, 20], ["arrowBorder", "hex"]];
  const RULES_MAX = 10, RULE_COND_MAX = 400, RULE_MSG_MAX = 100, RULE_SOL_MAX = 200;
  const CUSTOM_MAX = 8, CUSTOM_NAME_MAX = 12; // ★ v89: 足せる種類の数・名前の長さ
  const CUSTOM_KINDS = ["tap", "trace", "flick", "traceFlick"], CUSTOM_MARKS = ["none", "dot", "flick", "flickDot"];
  function cleanCfg(src) {
    const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
    if (!isObj(src) || (!isObj(src.presets) && !Array.isArray(src.custom))) return undefined;
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const hex = (v) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : undefined);
    const num = (v, lo, hi, k) => {
      if (typeof v !== "number" && (typeof v !== "string" || v.trim() === "")) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) * k) / k : undefined;
    };
    const txt = (v, max, multi) => {
      let t = typeof v === "string" ? v : "";
      t = t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
      if (!multi) t = t.replace(/\s*\n\s*/g, " ");
      return t.trim().slice(0, max);
    };
    const judg = (j) => {
      if (!isObj(j)) return undefined;
      const o = {};
      for (const k of CFG_J_KEYS) { const v = num(j[k], 0, 60, 10); if (v === undefined) return undefined; o[k] = v; }
      return o;
    };
    const rules = (l) => {
      if (!Array.isArray(l)) return undefined;
      const out = [];
      for (const r of l.slice(0, RULES_MAX)) if (isObj(r)) out.push({ condition: txt(r.condition, RULE_COND_MAX, true), message: txt(r.message, RULE_MSG_MAX, false), solution: txt(r.solution, RULE_SOL_MAX, false), enabled: r.enabled !== false });
      return out;
    };
    const style = (st) => {
      if (!isObj(st)) return undefined;
      const o = {};
      for (const [k, a, b, c] of CFG_STYLE) {
        if (!own(st, k)) continue;
        const v = a === "bool" ? (typeof st[k] === "boolean" ? st[k] : undefined) : a === "hex" ? hex(st[k]) : Array.isArray(a) ? (a.includes(st[k]) ? st[k] : undefined) : num(st[k], a, b, c);
        if (v !== undefined) o[k] = v;
      }
      return Object.keys(o).length ? o : undefined;
    };
    // ★ v89: 足した種類
    const custom = [];
    for (const c of Array.isArray(src.custom) ? src.custom : []) {
      if (custom.length >= CUSTOM_MAX) break;
      if (!isObj(c) || typeof c.id !== "string" || !/^u[1-8]$/.test(c.id) || custom.some((x) => x.id === c.id) || !CFG_IDS.includes(c.base)) continue;
      const tapBase = c.base !== "slide";
      custom.push({
        id: c.id, name: txt(c.name, CUSTOM_NAME_MAX, false) || `ノーツ${c.id.slice(1)}`, base: c.base,
        ...(tapBase && CUSTOM_KINDS.includes(c.tapKind) ? { tapKind: c.tapKind } : {}),
        ...(tapBase && CUSTOM_MARKS.includes(c.tapCenterMark) ? { tapCenterMark: c.tapCenterMark } : {})
      });
    }
    const presets = {};
    const srcP = isObj(src.presets) ? src.presets : {};
    for (const id of CFG_IDS.concat(custom.map((c) => c.id))) {
      if (!own(srcP, id) || !isObj(srcP[id])) continue;
      const p = srcP[id], o = {};
      const isSlideType = id === "slide" || (custom.find((c) => c.id === id) || {}).base === "slide";
      const put = (k, v) => { if (v !== undefined) o[k] = v; };
      put("color", hex(p.color));
      put("colorOpacity", num(p.colorOpacity, 0.1, 1, 100));
      if (isSlideType) {
        put("gold", hex(p.gold));
        put("slideStartJudgment", judg(p.slideStartJudgment));
        put("slideEndJudgment", judg(p.slideEndJudgment));
        put("slideStartWidthExtTotal", num(p.slideStartWidthExtTotal, 0, 12, 2));
        put("slideEndWidthExtTotal", num(p.slideEndWidthExtTotal, 0, 12, 2));
        put("slideBodyWidthExtTotal", num(p.slideBodyWidthExtTotal, 0, 12, 2));
        put("slideStartErrorRules", rules(p.slideStartErrorRules));
        put("slideEndErrorRules", rules(p.slideEndErrorRules));
        put("slideHoldErrorRules", rules(p.slideHoldErrorRules));
      } else {
        put("judgment", judg(p.judgment));
        put("judgeWidthExtTotal", num(p.judgeWidthExtTotal, 0, 12, 2));
        put("errorRules", rules(p.errorRules));
      }
      put("style", style(p.style));
      if (Object.keys(o).length) presets[id] = o;
    }
    if (!custom.length && !Object.keys(presets).length) return undefined;
    return { ...(custom.length ? { custom } : {}), ...(Object.keys(presets).length ? { presets } : {}) };
  }

  // ==================== 形を整える（ファイルの中身は信用しない。Bot の cleanNotesBlock と同じ決まり） ====================
  const TAP_IDS = PRESETS_RAW.filter((p) => p.type === "tap").map((p) => p.id);
  const MERGE_IDS = ["none", ...TAP_IDS];
  const START_CHOICES = ["none", "trace", "nojudge"];
  const END_CHOICES = ["none", "trace", "flick", "exflick", "tflick", "nojudge"];
  const toInt = (v) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) && Number.isInteger(Number(v)) ? Number(v) : NaN;
  function cleanNote(n, total, ids) {
    if (!n || typeof n !== "object") return null;
    const okLW = (lane, width) => Number.isInteger(lane) && Number.isInteger(width) && width >= 1 && lane >= 1 && lane + width - 1 <= NUM_LANES;
    const okT = (t) => Number.isInteger(t) && t >= 0 && t <= total;
    const dir = FLICK_DIRS.includes(n.flickDir) ? { flickDir: n.flickDir } : {};
    if (n.type === "tap") {
      const tick = toInt(n.tick), lane = toInt(n.lane), width = toInt(n.width);
      if (!ids.tap.includes(n.presetId) || !okT(tick) || !okLW(lane, width)) return null;
      return { type: "tap", presetId: n.presetId, tick, lane, width, ...dir };
    }
    if (n.type === "slide") {
      if (!ids.slide.includes(n.presetId) || !Array.isArray(n.points) || n.points.length < 2 || n.points.length > MAX_POINTS) return null;
      const pts = [];
      for (let i = 0; i < n.points.length; i++) {
        const p = n.points[i];
        if (!p || typeof p !== "object") return null;
        const tick = toInt(p.tick), lane = toInt(p.lane), width = toInt(p.width);
        if (!okT(tick) || !okLW(lane, width)) return null;
        if (pts.length && tick < pts[pts.length - 1].tick + MIN_SLIDE_POINT_GAP_TICKS) return null;
        const q = { tick, lane, width, curve: CURVES.includes(p.curve) ? p.curve : "linear" };
        if (i > 0 && i < n.points.length - 1 && p.relayStyle === "dot") q.relayStyle = "dot";
        pts.push(q);
      }
      return {
        type: "slide", presetId: n.presetId, points: pts,
        startTapPresetId: ids.merge.includes(n.startTapPresetId) ? n.startTapPresetId : "none",
        endTapPresetId: ids.merge.includes(n.endTapPresetId) ? n.endTapPresetId : "none",
        colorIndex: n.colorIndex === 1 ? 1 : 0, ...dir
      };
    }
    return null;
  }
  function cleanBlock(b) {
    const src = b && typeof b === "object" ? b : {};
    const m = Math.min(MAX_MEASURES, Math.max(1, toInt(src.m) || 2));
    const total = m * TICKS_PER_MEASURE;
    const div = DIVS.includes(Number(src.div)) ? Number(src.div) : 16;
    let bpm = Number(src.bpm);
    bpm = Number.isFinite(bpm) && src.bpm !== null && src.bpm !== "" ? Math.round(Math.min(400, Math.max(30, bpm)) * 100) / 100 : 160;
    const z = cleanZoom(src.z); // ★ v89: 0.5〜4
    const cfg = cleanCfg(src.cfg); // ★ v88（★ v89: 足した種類のノーツも受け付けるので、先に整える）
    const cus = cfg && cfg.custom ? cfg.custom : [];
    const tapIds = TAP_IDS.concat(cus.filter((c) => c.base !== "slide").map((c) => c.id));
    const ids = { tap: tapIds, slide: ["slide"].concat(cus.filter((c) => c.base === "slide").map((c) => c.id)), merge: ["none"].concat(tapIds) };
    const notes = [];
    for (const n of (Array.isArray(src.notes) ? src.notes : []).slice(0, MAX_NOTES)) { const c = cleanNote(n, total, ids); if (c) notes.push(c); }
    return { t: "notes", m, div, bpm, z, move: src.move === true, err: src.err === true, jv: src.jv === true, notes, ...(cfg ? { cfg } : {}) };
  }

  // ==================== 描く（ChartMaker の制作画面の描き方と、ノーツのデザインに合わせた） ====================
  const PRESET_BY_ID = new Map(PRESETS_RAW.map((p) => [p.id, p]));
  const PALETTE = ["tap", "extap", "trace", "flick", "exflick", "tflick", "nojudge", "slide"];
  const FLICK_DIR_ANGLES = { up: 0, upRight: 45, right: 90, downRight: 135, down: 180, downLeft: 225, left: 270, upLeft: 315 };
  const CURVE_NAMES = { linear: "直線", easeIn: "加速", easeOut: "減速" };
  const DIR_NAMES = { upLeft: "左上", up: "上", upRight: "右上" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isFlickId = (id) => { const p = PRESET_BY_ID.get(id); return !!p && (p.tapKind === "flick" || p.tapKind === "traceFlick"); };
  const nameOf = (id) => (PRESET_BY_ID.get(id) || {}).name || "";
  function hexToRgba(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    const n = m ? parseInt(m[1], 16) : 0xffffff;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  function rr(g, x, y, w, h, r) {
    g.beginPath();
    if (g.roundRect) { g.roundRect(x, y, w, h, r); return; }
    r = Math.min(r, w / 2, h / 2);
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  // 粒（トレースのひし形など）
  function paintDot(g, cx, cy, r, fill, alpha, shape, border = "#ffffff") {
    g.save();
    g.beginPath();
    if (shape === "diamond") { g.moveTo(cx, cy - r * 1.15); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r * 1.15); g.lineTo(cx - r, cy); g.closePath(); }
    else if (shape === "square") g.rect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
    else g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = hexToRgba(fill, alpha);
    g.fill();
    g.strokeStyle = border;
    g.lineWidth = 1.6;
    g.stroke();
    g.restore();
  }
  // フリックの矢印（ChartMaker の draw2DCenterMark と同じ形・向き。斜めは回さずに横に傾ける）
  function paintArrow(g, cx, cy, noteH, noteWpx, color, alpha, flickDir, widthLanes, shape, size, border) {
    g.save();
    const ang = FLICK_DIR_ANGLES[flickDir] || 0;
    const deg = ((ang % 360) + 360) % 360;
    const sideways = deg === 90 || deg === 270;
    if (deg % 90 !== 0) {
      g.translate(cx, cy);
      if (deg > 90 && deg < 270) g.scale(1, -1);
      g.transform(1, 0, deg < 180 ? -0.9 : 0.9, 1, 0, 0);
      g.translate(-cx, -cy);
    } else if (ang) {
      g.translate(cx, cy);
      g.rotate((ang * Math.PI) / 180);
      g.translate(-cx, -cy);
    }
    const k = flickArrowScale(widthLanes) * (0.75 + 0.25 * Math.max(0.5, Math.min(2, Number(size) || 1)));
    const baseHalf = Math.max(8, noteH * 0.85);
    const wpx = sideways ? 0 : Math.max(0, noteWpx);
    const halfW = Math.max(baseHalf * k, Math.min(wpx * 0.32, wpx * 0.48));
    const kh = Math.min(2.2, Math.max(k, Math.sqrt(halfW / baseHalf)));
    const widen = Math.max(0, Math.min(1, halfW / Math.max(1e-6, baseHalf * k) - 1));
    const lift = noteH * 0.62 * widen;
    const topY = cy - noteH * 0.5 - noteH * 0.45 * kh - lift;
    const botY = cy + noteH * 0.12 - lift;
    const thickness = Math.max(4.5, noteH * 0.42) * (0.6 + 0.4 * kh);
    g.beginPath();
    if (shape === "triangle") {
      g.moveTo(cx - halfW, botY + thickness * 0.6);
      g.lineTo(cx, topY);
      g.lineTo(cx + halfW, botY + thickness * 0.6);
    } else {
      g.moveTo(cx - halfW, botY);
      g.lineTo(cx, topY);
      g.lineTo(cx + halfW, botY);
      g.lineTo(cx + halfW, botY + thickness * 0.6);
      g.lineTo(cx, topY + thickness);
      g.lineTo(cx - halfW, botY + thickness * 0.6);
    }
    g.closePath();
    g.fillStyle = hexToRgba(color, alpha);
    g.fill();
    g.strokeStyle = border || "#ffffff";
    g.lineWidth = 1.6;
    g.lineJoin = "round";
    g.stroke();
    g.restore();
  }
  // ノーツ1つ（o: x, y（真ん中）, w, h, color, opacity, style（ノーツのデザイン）, mark, flickDir, widthLanes）
  function paintNote(g, o) {
    const st = o.style || null;
    const fill = st && !st.useNoteColor ? st.fill : o.color;
    const alpha = Math.max(0, Math.min(1, (o.opacity ?? 1) * (st ? st.alpha : 1)));
    g.save();
    if (o.ghost) g.globalAlpha = 0.45;
    if (st && st.glow > 0 && alpha > 0.3) { g.shadowColor = st.glowColor; g.shadowBlur = Math.min(12, st.glow * 0.6); }
    rr(g, o.x, o.y - o.h / 2, o.w, o.h, Math.min(o.h / 2, 5));
    g.fillStyle = hexToRgba(fill, alpha);
    g.fill();
    g.shadowBlur = 0;
    g.shadowColor = "transparent";
    if (!st || !st.noBorder) {
      g.lineWidth = st ? Math.max(1.2, Math.min(2.4, st.borderWidth * 0.8)) : 1.5;
      g.strokeStyle = st ? st.border : "#ffffff";
      g.stroke();
    }
    if (alpha < 0.3) { // 無判定（ほとんど透明）の所が分かるように、点線で囲む
      g.setLineDash([3, 3]);
      g.lineWidth = 1;
      g.strokeStyle = "rgba(255, 255, 255, 0.42)";
      g.stroke();
      g.setLineDash([]);
    }
    const cx = o.x + o.w / 2;
    const mk = o.mark || "none";
    const markAlpha = Math.max(alpha, 0.6);
    if (mk === "dot" || mk === "flickDot") paintDot(g, cx, o.y, Math.max(5, o.h * 0.46) * Math.min(1.4, st ? st.dotSize : 1), (st && st.dotColor) || fill, markAlpha, st ? st.dotShape : "circle");
    if (mk === "flick" || mk === "flickDot") paintArrow(g, cx, o.y, o.h, o.w, (st && st.arrowColor) || fill, markAlpha, o.flickDir, o.widthLanes, st ? st.arrowShape : "chevron", st ? st.arrowSize : 1, st ? st.arrowBorder : "#ffffff");
    g.restore();
  }

  // ==================== 配置の画面（記事を書くページでは置く・選ぶ・消す。記事のページでは見るだけか、動かせるだけ） ====================
  //   create(入れる要素, ブロック, { edit, ui, onChange(ブロック), toast }) → { get(), destroy() }
  function create(host, block, opts = {}) {
    const edit = !!opts.edit;
    const blk = cleanBlock(block);
    let eff = effectiveOf(blk.cfg); // ★ v88: この配置のノーツ設定（詳細で変えた所を重ねた物）
    // ★ v89: 足した種類も入れた、この配置の種類の一覧
    const nameOf = (id) => (eff.byId.get(id) || {}).name || "";
    const typeOf = (id) => (eff.byId.get(id) || {}).type || "";
    const isFlickId = (id) => { const p = eff.byId.get(id); return !!p && p.type === "tap" && (p.tapKind === "flick" || p.tapKind === "traceFlick"); };
    const palIds = () => eff.presets.map((p) => p.id);
    const tapIds = () => eff.presets.filter((p) => p.type === "tap").map((p) => p.id);
    const customTaps = () => eff.presets.filter((p) => p.custom && p.type === "tap").map((p) => p.id);
    const startChoices = () => START_CHOICES.concat(customTaps());
    const endChoices = () => END_CHOICES.concat(customTaps());
    const orig = JSON.stringify(blk.notes);
    const movable = !edit && blk.move;
    const interactive = edit || movable;
    const ui = opts.ui && typeof opts.ui === "object" ? opts.ui : {};
    if (!["place", "select", "erase"].includes(ui.tool)) ui.tool = "place";
    if (!palIds().includes(ui.pal)) ui.pal = "tap";
    if (!(ui.w >= 1 && ui.w <= NUM_LANES)) ui.w = DEFAULT_NOTE_WIDTH;
    const toast = typeof opts.toast === "function" ? opts.toast : () => {};
    let sel = null;     // 選んでいるノーツ { ni, pi }（pi：スライドの点の番号。タップ・スライド全体は -1）
    let draft = null;   // 置いている途中のスライドの点
    let hover = null;   // マウスの位置
    let press = null;   // 押している間の情報
    let lastTap = null; // ダブルクリック（ダブルタップ）を見分ける
    let errors = [];
    let hl = -1;        // エラーの一覧で指しているエラー
    const undoStack = [];
    let L = null;       // 大きさ・位置
    let raf = 0;
    let dead = false;

    const root = document.createElement("div");
    root.className = `nb ${edit ? "nb-edit" : "nb-view"}`;
    const opt = (list, v, label) => list.map((x) => `<option value="${x}"${x === v ? " selected" : ""}>${label(x)}</option>`).join("");
    const palHtml = () => palIds().map((id) => `<button type="button" data-nb-pal="${id}" aria-pressed="${ui.pal === id}"><i style="--nc:${eff.byId.get(id).color}"></i>${esc(nameOf(id))}</button>`).join("");
    root.innerHTML = edit ? `
      <div class="nb-bar">
        <div class="nb-seg" role="group" aria-label="道具">${[["place", "置く"], ["select", "選ぶ"], ["erase", "消す"]].map(([k, n]) => `<button type="button" data-nb-tool="${k}" aria-pressed="${ui.tool === k}">${n}</button>`).join("")}</div>
        <span class="nb-bar-r"><button type="button" class="nb-btn" data-nb-act="detail" aria-haspopup="dialog">詳細</button><button type="button" class="nb-btn" data-nb-act="undo" disabled>戻す</button></span>
      </div>
      <div class="nb-pal" role="group" aria-label="置くノーツ">${palHtml()}</div>
      <div class="nb-opts">
        <span class="nb-o">幅<span class="nb-step"><button type="button" data-nb-pw="-1" aria-label="置くノーツの幅を狭く">−</button><b data-nb-pwv>${ui.w}</b><button type="button" data-nb-pw="1" aria-label="置くノーツの幅を広く">＋</button></span></span>
        <label class="nb-o">細かさ<select data-nb-set="div">${opt(DIVS, blk.div, (d) => `${d}分`)}</select></label>
        <label class="nb-o">小節<select data-nb-set="m">${opt([1, 2, 3, 4, 5, 6, 7, 8], blk.m, (m) => `${m}`)}</select></label>
        <label class="nb-o">BPM<input type="number" data-nb-set="bpm" min="30" max="400" step="1" inputmode="decimal" value="${blk.bpm}"></label>
        <label class="nb-o nb-zoom">縦の間隔<input type="range" min="${ZOOM_MIN}" max="${ZOOM_MAX}" step="0.1" data-nb-set="z" value="${blk.z}" aria-label="縦の間隔"><b data-nb-zv>×${blk.z.toFixed(1)}</b></label>
      </div>
      <div class="nb-stage"><canvas tabindex="0"></canvas></div>
      <div class="nb-draft" hidden><span>スライドの点を下から順に置き、最後の点をもう一度押すと終わります。</span><button type="button" class="nb-btn" data-nb-act="finish">終える</button><button type="button" class="nb-btn" data-nb-act="cancel">やめる</button></div>
      <div class="nb-selp" hidden></div>
      <div class="nb-flags">
        <label><input type="checkbox" data-nb-set="move"${blk.move ? " checked" : ""}>読む人がノーツを動かせる</label>
        <label><input type="checkbox" data-nb-set="err"${blk.err ? " checked" : ""}>エラーを表示する</label>
        <label><input type="checkbox" data-nb-set="jv"${blk.jv ? " checked" : ""}>判定幅を表示する</label>
      </div>
      <div class="nb-errs" aria-live="polite"></div>` : `
      <div class="nb-stage"><canvas${movable ? ' tabindex="0"' : ""}></canvas></div>
      ${movable ? `<div class="nb-vbar"><span>ノーツをドラッグして動かせます</span><button type="button" class="nb-btn" data-nb-act="reset" disabled>元に戻す</button></div>` : ""}
      ${blk.err ? `<div class="nb-errs" aria-live="polite"></div>` : ""}`;
    host.replaceChildren(root);
    const stage = root.querySelector(".nb-stage");
    const cv = root.querySelector("canvas");
    const g = cv.getContext("2d");
    const errBox = root.querySelector(".nb-errs");
    const selBox = root.querySelector(".nb-selp");
    const draftBar = root.querySelector(".nb-draft");
    if (interactive) cv.classList.add("nb-live");

    // ---- 大きさ・位置 ----
    function layout() {
      const w = Math.round(stage.clientWidth);
      if (!w) return false;
      const ruler = 26, padR = 8;
      const avail = Math.max(120, w - ruler - padR);
      const lw = Math.max(12, Math.min(40, Math.floor(avail / NUM_LANES)));
      const area = lw * NUM_LANES;
      const left = ruler + Math.floor((avail - area) / 2);
      const ppm = Math.round(Math.max(150, Math.min(300, area * 0.62)) * blk.z);
      const top = 30, bottom = 16;
      const total = blk.m * TICKS_PER_MEASURE;
      const h = top + bottom + ppm * blk.m;
      // 高い配置（縦の間隔を広げた時）は、画面の点の細かさを下げて、描ける大きさ（約1600万点）に収める
      const dpr = Math.max(0.5, Math.min(2, window.devicePixelRatio || 1, Math.sqrt(16e6 / Math.max(1, w * h))));
      L = { w, h, dpr, lw, left, right: left + area, top, total, ppt: ppm / TICKS_PER_MEASURE, noteH: Math.max(10, Math.min(14, Math.round(lw * 0.5))), k: Math.max(0.7, Math.min(1, lw / 36)) };
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
      cv.setAttribute("aria-label", `ノーツの配置（${blk.m}小節・ノーツ ${blk.notes.length}個）`);
      return true;
    }
    const tickToY = (t) => L.top + (L.total - t) * L.ppt;
    const yToTick = (y) => L.total - (y - L.top) / L.ppt;
    const laneToX = (lane) => L.left + (lane - 1) * L.lw;
    const laneF = (x) => (x - L.left) / L.lw;
    const step = () => TICKS_PER_MEASURE / blk.div;
    const snapT = (t) => Math.max(0, Math.min(L.total, Math.round(t / step()) * step()));
    const clampLane = (lane, w) => Math.max(1, Math.min(NUM_LANES - w + 1, lane));
    const laneAt = (x, w) => clampLane(Math.floor(laneF(x) - w / 2 + 0.5) + 1, w);
    function segSamples(p1, p2, off = 0) { // ChartMaker の buildSlideSegmentSamples と同じ（off：左右に広げる px。判定幅の帯）
      const x1L = laneToX(p1.lane) - off, x1R = laneToX(p1.lane) + p1.width * L.lw + off, y1 = tickToY(p1.tick);
      const x2L = laneToX(p2.lane) - off, x2R = laneToX(p2.lane) + p2.width * L.lw + off, y2 = tickToY(p2.tick);
      const mode = normalizeCurveType(p1.curve);
      const steps = mode === "linear" ? 1 : 24;
      const leftPts = [], rightPts = [];
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const ct = interpolateSlideCurve(t, mode);
        const y = y1 + (y2 - y1) * t;
        leftPts.push({ x: x1L + (x2L - x1L) * ct, y });
        rightPts.push({ x: x1R + (x2R - x1R) * ct, y });
      }
      return { leftPts, rightPts };
    }
    function bandOf(pts, off = 0) {
      const left = [], right = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const sg = segSamples(pts[i], pts[i + 1], off);
        sg.leftPts.forEach((p, k) => { if (i === 0 || k > 0) left.push(p); });
        sg.rightPts.forEach((p, k) => { if (i === 0 || k > 0) right.push(p); });
      }
      return { left, right };
    }
    function inPoly(poly, x, y) {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y || 1e-9) + a.x) inside = !inside;
      }
      return inside;
    }
    // 押した所のノーツ（上に描いている物から）
    function hitTest(x, y) {
      const notes = blk.notes;
      const pad = Math.max(9, L.noteH / 2 + 3);
      const inNote = (lane, width, tick) => Math.abs(y - tickToY(tick)) <= pad && x >= laneToX(lane) - 1 && x <= laneToX(lane) + width * L.lw + 1;
      // ★ v89: 書く時は、ノーツの端（選んでいるノーツは、端の外の取っ手も）をつかむと幅を変えられる
      const sideOf = (ni, pi, lane, width) => {
        if (!edit || ui.tool === "erase" || draft) return "";
        const x0 = laneToX(lane), x1 = x0 + width * L.lw;
        const gp = Math.min(10, Math.max(4, width * L.lw * 0.22));
        const on = sel && sel.ni === ni && sel.pi === pi;
        const out = on ? 14 : 1;
        if (x >= x0 - out && x <= x0 + gp) return "l";
        if (x >= x1 - gp && x <= x1 + out) return "r";
        return "";
      };
      // 選んでいるノーツの取っ手（端の外）を先に見る
      if (sel && blk.notes[sel.ni]) {
        const n = blk.notes[sel.ni], p = n.type === "slide" ? n.points[sel.pi] : n;
        if (p && Math.abs(y - tickToY(p.tick)) <= pad) {
          const side = sideOf(sel.ni, sel.pi, p.lane, p.width);
          if (side) return { ni: sel.ni, pi: sel.pi, kind: n.type === "slide" ? "node" : "tap", side };
        }
      }
      for (let i = notes.length - 1; i >= 0; i--) { const n = notes[i]; if (n.type === "tap" && inNote(n.lane, n.width, n.tick)) return { ni: i, pi: -1, kind: "tap", side: sideOf(i, -1, n.lane, n.width) }; }
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i];
        if (n.type !== "slide") continue;
        for (let j = n.points.length - 1; j >= 0; j--) { const p = n.points[j]; if (inNote(p.lane, p.width, p.tick)) return { ni: i, pi: j, kind: "node", side: sideOf(i, j, p.lane, p.width) }; }
      }
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i];
        if (n.type !== "slide") continue;
        const { left, right } = bandOf(n.points);
        if (inPoly(left.concat(right.slice().reverse()), x, y)) return { ni: i, pi: -1, kind: "body" };
      }
      return null;
    }

    // ---- 描く ----
    function line(x1, y1, x2, y2, color, w) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.strokeStyle = color; g.lineWidth = w; g.stroke(); }
    function polyline(arr) { g.beginPath(); arr.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); }
    function drawBand(pts, color, fillA, lineW, strokeColor) {
      const { left, right } = bandOf(pts);
      if (!left.length) return;
      g.beginPath();
      left.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      for (let k = right.length - 1; k >= 0; k--) g.lineTo(right[k].x, right[k].y);
      g.closePath();
      if (fillA > 0) { g.fillStyle = hexToRgba(color, fillA); g.fill(); }
      g.strokeStyle = strokeColor || hexToRgba(color, 0.85);
      g.lineWidth = lineW;
      polyline(left); g.stroke();
      polyline(right); g.stroke();
      g.beginPath();
      g.moveTo(left[0].x, left[0].y); g.lineTo(right[0].x, right[0].y);
      g.moveTo(left[left.length - 1].x, left[left.length - 1].y); g.lineTo(right[right.length - 1].x, right[right.length - 1].y);
      g.stroke();
    }
    function drawTap(n, opt2 = {}) {
      const p = normalizePreset(eff.byId.get(n.presetId));
      paintNote(g, {
        x: laneToX(n.lane) + 2, y: tickToY(n.tick), w: Math.max(6, n.width * L.lw - 4), h: L.noteH,
        color: p.color, opacity: p.colorOpacity ?? 1, style: eff.styles[n.presetId] || null,
        mark: markWithFlickDir(p.tapCenterMark, !!n.flickDir), flickDir: n.flickDir || null, widthLanes: n.width, ghost: opt2.ghost
      });
    }
    function drawSlideNodes(n, ni) {
      const preset = normalizePreset(getPresetById(n.presetId));
      n.points.forEach((pt, idx) => {
        const spec = getSlideNodeEffectiveSpec(preset, idx, n.points.length, n);
        const x = laneToX(pt.lane), w = pt.width * L.lw, y = tickToY(pt.tick);
        if (spec.relayStyle === "dot") {
          const ds = eff.styles[n.presetId] || {};
          paintDot(g, x + w / 2, y, 7.5 * L.k * Math.min(1.4, ds.dotSize || 1), spec.color, spec.colorOpacity ?? 1, ds.dotShape || "circle");
        } else if (spec.role === "relay") {
          // 見えない中継点：書く時・動かせる時だけ、場所が分かるよう小さなひし形を出す
          if (edit || movable) {
            const cx = x + w / 2, s = 5 * L.k + 1;
            g.beginPath(); g.moveTo(cx, y - s); g.lineTo(cx + s, y); g.lineTo(cx, y + s); g.lineTo(cx - s, y); g.closePath();
            g.strokeStyle = sel && sel.ni === ni ? SELECT_COLOR : "rgba(255, 255, 255, 0.55)";
            g.lineWidth = 1.4;
            g.stroke();
          }
        } else if (spec.relayStyle === "none") {
          if (edit || movable) { g.setLineDash([3, 2]); g.strokeStyle = "rgba(148, 163, 184, 0.5)"; g.lineWidth = 1; g.strokeRect(x + 2, y - 4, Math.max(6, w - 4), 8); g.setLineDash([]); }
        } else {
          const mergedId = spec.isMerged ? (idx === 0 ? n.startTapPresetId : n.endTapPresetId) : null;
          paintNote(g, {
            x: x + 2, y, w: Math.max(6, w - 4), h: L.noteH + 1, color: spec.color, opacity: spec.colorOpacity ?? 1,
            style: eff.styles[mergedId || n.presetId] || null, mark: markWithFlickDir(spec.centerMark, !!(n.flickDir && spec.role === "end")),
            flickDir: n.flickDir || null, widthLanes: pt.width
          });
        }
      });
    }
    function noteBox(lane, width, tick, extra = 0) {
      const x = laneToX(lane), w = width * L.lw, y = tickToY(tick), h = L.noteH;
      return { x: x + 1 - extra, y: y - h / 2 - 1 - extra, w: Math.max(6, w - 2) + extra * 2, h: h + 2 + extra * 2, cx: x, cw: w, cy: y };
    }
    // ★ v88: 判定幅（ChartMaker の drawJudgmentOverlayForNode・drawSlideBodyHorizontalJudgmentOverlay と同じ色・形）
    function drawJudgeBox(lane, width, tick, judgment, ext) {
      const j = normalizeJudgment(judgment);
      const side = snapHalfLane(ext, 1.0) / 2;
      const yc = tickToY(tick);
      const left = laneToX(lane) - side * L.lw, right = laneToX(lane) + (width + side) * L.lw;
      const box = (plusF, minusF, fill, stroke) => {
        if (plusF <= 0 && minusF <= 0) return;
        const top = yc - framesToTicksAt(tick, plusF, 1) * L.ppt, bottom = yc + framesToTicksAt(tick, minusF, -1) * L.ppt;
        g.fillStyle = fill; g.strokeStyle = stroke; g.lineWidth = 1;
        g.fillRect(left, top, Math.max(4, right - left), Math.max(2, bottom - top));
        g.strokeRect(left, top, Math.max(4, right - left), Math.max(2, bottom - top));
      };
      g.save();
      box(j.badPlusF, j.badMinusF, "rgba(229, 83, 75, 0.06)", "rgba(229, 83, 75, 0.38)");
      box(j.goodPlusF, j.goodMinusF, "rgba(122, 162, 200, 0.09)", "rgba(122, 162, 200, 0.48)");
      box(j.greatPlusF, j.greatMinusF, "rgba(127, 176, 105, 0.13)", "rgba(127, 176, 105, 0.60)");
      box(j.perfectPlusF, j.perfectMinusF, "rgba(217, 180, 74, 0.22)", "rgba(217, 180, 74, 0.85)");
      g.strokeStyle = "rgba(233, 230, 225, 0.85)";
      g.lineWidth = 1.5;
      g.setLineDash([3, 2]);
      g.beginPath(); g.moveTo(left, yc - 10); g.lineTo(left, yc + 10); g.moveTo(right, yc - 10); g.lineTo(right, yc + 10); g.stroke();
      g.setLineDash([]);
      g.restore();
    }
    function drawJudges() {
      for (const n of blk.notes) {
        const preset = normalizePreset(eff.byId.get(n.presetId));
        if (n.type === "tap") { drawJudgeBox(n.lane, n.width, n.tick, preset.judgment, preset.judgeWidthExtTotal); continue; }
        const { left, right } = bandOf(n.points, (preset.slideBodyWidthExtTotal / 2) * L.lw);
        if (left.length) {
          g.save();
          g.beginPath();
          left.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
          for (let k = right.length - 1; k >= 0; k--) g.lineTo(right[k].x, right[k].y);
          g.closePath();
          g.fillStyle = "rgba(127, 176, 105, 0.09)"; g.fill();
          g.strokeStyle = "rgba(127, 176, 105, 0.72)"; g.lineWidth = 1.4; g.setLineDash([5, 3]);
          polyline(left); g.stroke(); polyline(right); g.stroke();
          g.restore();
        }
        n.points.forEach((pt, idx) => {
          const spec = getSlideNodeEffectiveSpec(preset, idx, n.points.length, n);
          if (spec.role === "start" || spec.role === "end") drawJudgeBox(pt.lane, pt.width, pt.tick, spec.judgment, spec.horizExtTotal);
        });
      }
    }
    function draw() {
      if (!L || dead) return;
      const notes = blk.notes;
      setChart([], blk.bpm, blk.m, eff.presets); // 時間の計算（判定幅）とノーツ設定を、この配置の物にする
      g.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
      g.clearRect(0, 0, L.w, L.h);
      g.fillStyle = "#15161c";
      g.fillRect(0, 0, L.w, L.h);
      for (let lane = 1; lane <= NUM_LANES; lane++) { g.fillStyle = lane % 2 === 0 ? "#1d1f28" : "#191b22"; g.fillRect(laneToX(lane), 0, L.lw, L.h); }
      // グリッド（小節の線・拍の線・細かさの線）
      const st = step();
      const stepPx = st * L.ppt;
      for (let t = 0; t <= L.total; t += st) {
        const isM = t % TICKS_PER_MEASURE === 0, isB = t % TICKS_PER_BEAT === 0;
        if (!isM && !isB && stepPx < 5) continue;
        const y = Math.round(tickToY(t)) + 0.5;
        line(L.left, y, L.right, y, isM ? "rgba(233, 230, 225, 0.55)" : isB ? "rgba(233, 230, 225, 0.2)" : "rgba(233, 230, 225, 0.07)", isM ? 1.5 : 1);
      }
      for (let i = 0; i <= NUM_LANES; i++) {
        const x = Math.round(L.left + i * L.lw) + 0.5;
        const edgeLine = i === 0 || i === NUM_LANES;
        line(x, 0, x, L.h, edgeLine ? "rgba(233, 230, 225, 0.32)" : i === NUM_LANES / 2 ? "rgba(140, 190, 255, 0.32)" : "rgba(233, 230, 225, 0.07)", edgeLine ? 1.5 : 1);
      }
      g.font = '600 11px "M PLUS 2", system-ui, sans-serif';
      g.textAlign = "right";
      g.fillStyle = "#d6d2cc";
      for (let m = 0; m < blk.m; m++) g.fillText(String(m + 1), L.left - 6, tickToY(m * TICKS_PER_MEASURE) + 4);
      if (blk.jv) drawJudges(); // ★ v88
      // スライドの帯 → スライドの点 → タップ（ChartMaker と同じ順）
      notes.forEach((n, ni) => {
        if (n.type !== "slide") return;
        const preset = normalizePreset(getPresetById(n.presetId));
        const on = sel && sel.ni === ni;
        drawBand(n.points, getSlideNoteColor(n, preset), on ? 0.45 : 0.3, on ? 2 : 1.3);
      });
      if (draft) {
        const pts = draft.slice();
        const gh = draftGhost();
        if (gh) pts.push(gh);
        if (pts.length >= 2) drawBand(pts, (eff.byId.get(ui.pal) || eff.byId.get("slide")).color, 0.2, 1.3);
        for (const p of pts) { const b = noteBox(p.lane, p.width, p.tick); g.setLineDash([4, 3]); g.strokeStyle = "rgba(255, 255, 255, 0.75)"; g.lineWidth = 1.5; rr(g, b.x, b.y, b.w, b.h, 5); g.stroke(); g.setLineDash([]); }
      }
      notes.forEach((n, ni) => { if (n.type === "slide") drawSlideNodes(n, ni); });
      notes.forEach((n) => { if (n.type === "tap") drawTap(n); });
      drawErrors();
      drawSelection();
      drawGhost();
      if (edit && !notes.length && !draft) {
        g.font = '500 13px "M PLUS 2", system-ui, sans-serif';
        g.textAlign = "center";
        g.fillStyle = "rgba(233, 230, 225, 0.6)";
        g.fillText("レーンを押すと、ノーツを置けます", (L.left + L.right) / 2, L.h / 2);
      }
    }
    // エラーのノーツ：赤い斜線と枠（ChartMaker と同じ）＋ 一覧と同じ番号
    function drawErrors() {
      if (!errors.length || !blk.err) return; // ★ v88: エラーは「エラーを表示する」の時だけ（書く画面も）
      const seen = new Map();
      errors.forEach((e, i) => {
        const b = noteBox(e.lane, e.width || 3, e.tick);
        const h = L.noteH;
        g.save();
        rr(g, b.cx + 2, b.cy - h / 2, Math.max(6, b.cw - 4), h, 5);
        g.clip();
        g.fillStyle = "rgba(229, 83, 75, 0.35)";
        g.fillRect(b.cx, b.cy - h, b.cw, h * 2);
        g.strokeStyle = ERR_COLOR;
        g.lineWidth = 2.5;
        for (let sx = b.cx - h; sx < b.cx + b.cw + h; sx += 9) { g.beginPath(); g.moveTo(sx, b.cy + h / 2 + 2); g.lineTo(sx + h, b.cy - h / 2 - 2); g.stroke(); }
        g.restore();
        g.strokeStyle = i === hl ? SELECT_COLOR : ERR_COLOR;
        g.lineWidth = i === hl ? 3 : 2;
        rr(g, b.x, b.y, b.w, b.h, 5);
        g.stroke();
        const key = `${e.ni}:${e.pi}`;
        const nth = seen.get(key) || 0;
        seen.set(key, nth + 1);
        const bx = Math.min(L.w - 9, b.cx + b.cw - 6 - nth * 17), by = b.cy - h / 2 - 3;
        g.beginPath();
        g.arc(bx, by, 7.5, 0, Math.PI * 2);
        g.fillStyle = i === hl ? SELECT_COLOR : ERR_COLOR;
        g.fill();
        g.font = '700 10px "M PLUS 2", system-ui, sans-serif';
        g.textAlign = "center";
        g.fillStyle = i === hl ? "#1c2030" : "#ffffff";
        g.fillText(String(i + 1), bx, by + 3.5);
      });
    }
    function drawSelection() {
      const n = sel && blk.notes[sel.ni];
      if (!n) return;
      g.save();
      g.strokeStyle = SELECT_COLOR;
      g.lineWidth = 2;
      if (n.type === "slide" && sel.pi < 0) {
        drawBand(n.points, "#000000", 0, 2.2, SELECT_COLOR);
      } else {
        const p = n.type === "slide" ? n.points[sel.pi] : n;
        if (p) {
          const b = noteBox(p.lane, p.width, p.tick, 2);
          rr(g, b.x, b.y, b.w, b.h, 6);
          g.stroke();
          g.fillStyle = SELECT_COLOR;
          if (edit) { // ★ v89: 幅を変える取っ手（端の外。つかんで横に動かす）
            const hh = b.h + 8;
            rr(g, b.x - 8, b.cy - hh / 2, 6, hh, 3); g.fill();
            rr(g, b.x + b.w + 2, b.cy - hh / 2, 6, hh, 3); g.fill();
          } else {
            g.fillRect(b.x, b.y, 4, b.h);
            g.fillRect(b.x + b.w - 4, b.y, 4, b.h);
          }
        }
      }
      g.restore();
    }
    function draftGhost() {
      if (!draft || !hover) return null;
      const last = draft[draft.length - 1];
      const tick = snapT(yToTick(hover.y));
      if (tick < last.tick + MIN_SLIDE_POINT_GAP_TICKS) return null;
      return { tick, lane: laneAt(hover.x, ui.w), width: ui.w, curve: "linear" };
    }
    function drawGhost() {
      if (!edit || ui.tool !== "place" || !hover || press || draft) return;
      if (laneF(hover.x) < 0 || laneF(hover.x) > NUM_LANES || hitTest(hover.x, hover.y)) return;
      const tick = snapT(yToTick(hover.y));
      const lane = laneAt(hover.x, ui.w);
      if (typeOf(ui.pal) === "slide") {
        const b = noteBox(lane, ui.w, tick);
        g.save(); g.globalAlpha = 0.5; rr(g, b.x + 1, b.y + 1, b.w - 2, b.h - 2, 5); g.fillStyle = eff.byId.get(ui.pal).color; g.fill(); g.restore();
        return;
      }
      drawTap({ type: "tap", presetId: ui.pal, tick, lane, width: ui.w, ...(isFlickId(ui.pal) ? { flickDir: "up" } : {}) }, { ghost: true });
    }
    const redraw = () => { if (raf || dead) return; raf = requestAnimationFrame(() => { raf = 0; draw(); }); };

    // ---- 一覧・選んだノーツの欄 ----
    function posText(tick) {
      const m = Math.floor(tick / TICKS_PER_MEASURE) + 1;
      const beat = (tick % TICKS_PER_MEASURE) / TICKS_PER_BEAT + 1;
      const b = Number.isInteger(beat) ? String(beat) : String(Math.round(beat * 1000) / 1000);
      return `${m}小節目の${b}拍目`;
    }
    let lastErrHtml = null;
    function renderErrs() {
      if (!errBox) return;
      let html;
      if (!blk.err) html = ""; // ★ v88
      else if (!errors.length) html = `<p class="nb-ok">エラーはありません</p>`;
      else html = `<p class="nb-eh">エラー ${errors.length}件</p><ol>${errors.map((e, i) => `<li data-nb-err="${i}"${i === hl ? ' class="on"' : ""}><b class="nb-no">${i + 1}</b><span><span class="nb-pos">${posText(e.tick)}・${esc(e.name)}</span>${esc(e.message)}${e.solution ? `<small>${esc(e.solution)}</small>` : ""}</span></li>`).join("")}</ol>`;
      if (html !== lastErrHtml) { errBox.innerHTML = html; lastErrHtml = html; }
    }
    const seg = (key, items, cur) => `<span class="nb-seg">${items.map(([v, n]) => `<button type="button" data-nb-sp="${key}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${n}</button>`).join("")}</span>`;
    const widthCtl = (w) => `<span class="nb-o">幅<span class="nb-step"><button type="button" data-nb-sw="-1" aria-label="幅を狭く">−</button><b>${w}</b><button type="button" data-nb-sw="1" aria-label="幅を広く">＋</button></span></span>`;
    const dirCtl = (d, label) => `<span class="nb-o">${label}${seg("dir", Object.entries(DIR_NAMES), d || "up")}</span>`;
    function renderSel() {
      if (!selBox) return;
      const n = sel && blk.notes[sel.ni];
      if (!n) { selBox.hidden = true; selBox.innerHTML = ""; return; }
      let html;
      if (n.type === "tap") {
        html = `<div class="nb-sh">選んだノーツ：${esc(nameOf(n.presetId))}</div>
          <div class="nb-row"><label class="nb-o">種類<select data-nb-sp="preset">${tapIds().map((id) => `<option value="${id}"${id === n.presetId ? " selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select></label>
          ${widthCtl(n.width)}${isFlickId(n.presetId) ? dirCtl(n.flickDir, "向き") : ""}
          <button type="button" class="nb-btn danger" data-nb-act="del">消す</button></div>`;
      } else {
        const pi = sel.pi, last = n.points.length - 1;
        const pt = pi >= 0 ? n.points[pi] : null;
        const role = pi === 0 ? "始点" : pi === last ? "終点" : pi > 0 ? `中継点${pi}` : "";
        const slideIds = eff.presets.filter((q) => q.type === "slide").map((q) => q.id);
        html = `<div class="nb-sh">選んだノーツ：${esc(nameOf(n.presetId))}${role ? `の${role}` : ""}</div>
          <div class="nb-row">${slideIds.length > 1 ? `<label class="nb-o">種類<select data-nb-sp="preset">${slideIds.map((id) => `<option value="${id}"${id === n.presetId ? " selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select></label>` : ""}<span class="nb-o">色${seg("color", [[0, "緑"], [1, "金"]], n.colorIndex || 0)}</span>
          <label class="nb-o">始点<select data-nb-sp="start">${startChoices().map((id) => `<option value="${id}"${id === n.startTapPresetId ? " selected" : ""}>${id === "none" ? "スライドの始点" : esc(nameOf(id))}</option>`).join("")}</select></label>
          <label class="nb-o">終点<select data-nb-sp="end">${endChoices().map((id) => `<option value="${id}"${id === n.endTapPresetId ? " selected" : ""}>${id === "none" ? "スライドの終点" : esc(nameOf(id))}</option>`).join("")}</select></label>
          ${isFlickId(n.endTapPresetId) ? dirCtl(n.flickDir, "終点の向き") : ""}</div>
          ${pt ? `<div class="nb-row"><span class="nb-sub">この点</span>${widthCtl(pt.width)}
            ${pi < last ? `<span class="nb-o">曲がり方${seg("curve", Object.entries(CURVE_NAMES), normalizeCurveType(pt.curve))}</span>` : ""}
            ${pi > 0 && pi < last ? `<span class="nb-o">粒${seg("relay", [["none", "なし"], ["dot", "あり"]], pt.relayStyle === "dot" ? "dot" : "none")}</span><button type="button" class="nb-btn" data-nb-act="delpt">この点を消す</button>` : ""}</div>`
            : `<p class="nb-tip">点を押すと、その点の幅・曲がり方を変えられます。帯をダブルクリックすると中継点を足せます。</p>`}
          <div class="nb-row"><button type="button" class="nb-btn danger" data-nb-act="del">スライドを消す</button></div>`;
      }
      selBox.innerHTML = html;
      selBox.hidden = false;
    }
    function syncBar() {
      if (!edit) return;
      for (const b of root.querySelectorAll("[data-nb-tool]")) b.setAttribute("aria-pressed", String(b.dataset.nbTool === ui.tool));
      for (const b of root.querySelectorAll("[data-nb-pal]")) b.setAttribute("aria-pressed", String(b.dataset.nbPal === ui.pal));
      root.querySelector("[data-nb-pwv]").textContent = ui.w;
      root.querySelector('[data-nb-act="undo"]').disabled = !undoStack.length;
      draftBar.hidden = !draft;
      cv.style.cursor = ui.tool === "erase" ? "not-allowed" : "";
    }

    // ---- 変える ----
    function refresh() {
      errors = edit || blk.err ? checkErrors(blk, eff) : []; // 書く画面では、表示しない時も調べる（詳細の画面で当てはまる数を出す）
      if (hl >= errors.length) hl = -1;
      renderErrs();
      redraw();
    }
    function changed() {
      const sn = sel && blk.notes[sel.ni];
      if (!sn) sel = null;
      else if (sn.type !== "slide" || sel.pi >= sn.points.length) sel = { ni: sel.ni, pi: -1 };
      refresh();
      renderSel();
      syncBar();
      if (edit && typeof opts.onChange === "function") opts.onChange(get());
      if (movable) root.querySelector('[data-nb-act="reset"]').disabled = JSON.stringify(blk.notes) === orig;
    }
    function pushUndo(snap) { if (!edit) return; undoStack.push(snap || JSON.stringify(blk.notes)); if (undoStack.length > 60) undoStack.shift(); }
    function mutate(fn) { pushUndo(); fn(); changed(); }
    function doUndo() {
      if (!undoStack.length) return;
      blk.notes = JSON.parse(undoStack.pop());
      changed();
    }
    function get() { return { t: "notes", m: blk.m, div: blk.div, bpm: blk.bpm, z: blk.z, move: blk.move, err: blk.err, jv: blk.jv, notes: JSON.parse(JSON.stringify(blk.notes)), ...(blk.cfg ? { cfg: JSON.parse(JSON.stringify(blk.cfg)) } : {}) }; }
    function deleteSel() {
      const n = sel && blk.notes[sel.ni];
      if (!n) return;
      if (n.type === "slide" && sel.pi > 0 && sel.pi < n.points.length - 1) return mutate(() => { n.points.splice(sel.pi, 1); sel = { ni: sel.ni, pi: -1 }; });
      mutate(() => { blk.notes.splice(sel.ni, 1); sel = null; });
    }
    function finishDraft() {
      const pts = draft;
      draft = null;
      if (!pts || pts.length < 2) { syncBar(); redraw(); return; }
      const spid = typeOf(ui.pal) === "slide" ? ui.pal : "slide";
      mutate(() => { blk.notes.push({ type: "slide", presetId: spid, points: pts, startTapPresetId: "none", endTapPresetId: "none", colorIndex: 0 }); sel = { ni: blk.notes.length - 1, pi: -1 }; });
    }
    function addRelayAt(ni, y) {
      const n = blk.notes[ni];
      if (!n || n.type !== "slide" || n.points.length >= MAX_POINTS) return;
      const tick = snapT(yToTick(y));
      const k = n.points.findIndex((p, i) => i < n.points.length - 1 && p.tick + MIN_SLIDE_POINT_GAP_TICKS <= tick && tick <= n.points[i + 1].tick - MIN_SLIDE_POINT_GAP_TICKS);
      if (k < 0) return;
      const p1 = n.points[k], p2 = n.points[k + 1];
      const ct = interpolateSlideCurve((tick - p1.tick) / (p2.tick - p1.tick), p1.curve);
      const width = Math.max(1, Math.min(NUM_LANES, Math.round(p1.width + (p2.width - p1.width) * ct)));
      const lane = clampLane(Math.round(p1.lane + (p2.lane - p1.lane) * ct), width);
      mutate(() => { n.points.splice(k + 1, 0, { tick, lane, width, curve: normalizeCurveType(p1.curve) }); sel = { ni, pi: k + 1 }; });
    }
    function clickAt(pr) {
      const now = performance.now();
      const dbl = !!lastTap && now - lastTap.t < 380 && Math.hypot(pr.x - lastTap.x, pr.y - lastTap.y) < 14;
      lastTap = dbl ? null : { t: now, x: pr.x, y: pr.y };
      if (!edit) return;
      const hit = pr.hit;
      if (draft) {
        const last = draft[draft.length - 1];
        const lb = noteBox(last.lane, last.width, last.tick, 4);
        const onLast = pr.x >= lb.x && pr.x <= lb.x + lb.w && pr.y >= lb.y - 4 && pr.y <= lb.y + lb.h + 4;
        if (dbl || onLast) return finishDraft();
        const tick = snapT(yToTick(pr.y));
        if (tick < last.tick + MIN_SLIDE_POINT_GAP_TICKS || laneF(pr.x) < 0 || laneF(pr.x) > NUM_LANES) {
          draftBar.classList.remove("shake"); void draftBar.offsetWidth; draftBar.classList.add("shake");
          return;
        }
        draft.push({ tick, lane: laneAt(pr.x, ui.w), width: ui.w, curve: "linear" });
        if (draft.length >= MAX_POINTS) return finishDraft();
        return redraw();
      }
      if (ui.tool === "erase") { if (hit) mutate(() => { blk.notes.splice(hit.ni, 1); sel = null; }); return; }
      if (hit) {
        if (dbl && hit.kind === "body") return addRelayAt(hit.ni, pr.y);
        sel = { ni: hit.ni, pi: hit.pi };
        renderSel();
        return redraw();
      }
      if (ui.tool === "select" || laneF(pr.x) < 0 || laneF(pr.x) > NUM_LANES) { sel = null; renderSel(); return redraw(); }
      if (blk.notes.length >= MAX_NOTES) return toast(`ノーツは ${MAX_NOTES}個までです`);
      const tick = snapT(yToTick(pr.y));
      if (typeOf(ui.pal) === "slide") { draft = [{ tick, lane: laneAt(pr.x, ui.w), width: ui.w, curve: "linear" }]; sel = null; renderSel(); syncBar(); return redraw(); }
      const n = { type: "tap", presetId: ui.pal, tick, lane: laneAt(pr.x, ui.w), width: ui.w, ...(isFlickId(ui.pal) ? { flickDir: "up" } : {}) };
      mutate(() => { blk.notes.push(n); sel = { ni: blk.notes.length - 1, pi: -1 }; });
    }
    function dragTo(p) {
      const h = press.hit, o = press.origNote, n = blk.notes[h.ni];
      if (!n || !o) return;
      const dT = yToTick(p.y) - press.t0, dL = Math.round(laneF(p.x) - press.l0);
      if (h.side) { // ★ v89: 端をつかんで幅を変える（反対の端は動かさない）
        const tgt = n.type === "slide" ? n.points[h.pi] : n, q = n.type === "slide" ? o.points[h.pi] : o;
        if (!tgt || !q) return;
        if (h.side === "r") {
          tgt.lane = q.lane;
          tgt.width = Math.max(1, Math.min(NUM_LANES - q.lane + 1, q.width + dL));
        } else {
          const right = q.lane + q.width - 1;
          const left = Math.max(1, Math.min(right, q.lane + dL));
          tgt.lane = left;
          tgt.width = right - left + 1;
        }
        renderSel();
        return refresh();
      }
      if (n.type === "tap") {
        n.tick = snapT(o.tick + dT);
        n.lane = clampLane(o.lane + dL, n.width);
      } else if (h.kind === "node") {
        const pts = n.points, i = h.pi, q = o.points[i];
        const lo = i > 0 ? pts[i - 1].tick + MIN_SLIDE_POINT_GAP_TICKS : 0;
        const hi = i < pts.length - 1 ? pts[i + 1].tick - MIN_SLIDE_POINT_GAP_TICKS : L.total;
        pts[i].tick = Math.max(lo, Math.min(hi, snapT(q.tick + dT)));
        pts[i].lane = clampLane(q.lane + dL, q.width);
      } else {
        const st = step();
        const first = o.points[0].tick, lastT = o.points[o.points.length - 1].tick;
        const d = Math.max(-first, Math.min(L.total - lastT, Math.round(dT / st) * st));
        const minL = Math.min(...o.points.map((q) => q.lane)), maxR = Math.max(...o.points.map((q) => q.lane + q.width - 1));
        const dl = Math.max(1 - minL, Math.min(NUM_LANES - maxR, dL));
        n.points.forEach((q, i) => { q.tick = o.points[i].tick + d; q.lane = o.points[i].lane + dl; });
      }
      refresh();
    }

    // ★ v89: 縦の間隔（0.5〜4 倍）。つまみ・Ctrl（Mac は ⌘）＋ホイールで変える
    function setZoom(v) {
      const z = cleanZoom(v);
      const zv = root.querySelector("[data-nb-zv]");
      if (zv) zv.textContent = `×${z.toFixed(1)}`;
      const zr = root.querySelector('[data-nb-set="z"]');
      if (zr && Number(zr.value) !== z) zr.value = z;
      if (z === blk.z) return;
      blk.z = z;
      if (layout()) draw();
      changed();
    }
    root.addEventListener("input", (e) => { if (e.target.dataset && e.target.dataset.nbSet === "z") setZoom(e.target.value); });
    cv.addEventListener("wheel", (e) => {
      if (!edit || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(blk.z + (e.deltaY < 0 ? 0.1 : -0.1));
    }, { passive: false });
    const renderPal = () => { const el = root.querySelector(".nb-pal"); if (el) el.innerHTML = palHtml(); };
    // ---- 操作 ----
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const draggable = (hit) => !!hit && (edit ? ui.tool !== "erase" && !draft : movable);
    cv.addEventListener("pointerdown", (e) => {
      if (!interactive || !L || (e.pointerType === "mouse" && e.button !== 0)) return;
      const p = pos(e);
      const hit = hitTest(p.x, p.y);
      press = { id: e.pointerId, x: p.x, y: p.y, hit, moved: false, t0: yToTick(p.y), l0: laneF(p.x), snap: draggable(hit) ? JSON.stringify(blk.notes) : null, origNote: null };
      if (press.snap) { press.origNote = JSON.parse(JSON.stringify(blk.notes[hit.ni])); try { cv.setPointerCapture(e.pointerId); } catch {} }
      if (edit && e.pointerType === "mouse") cv.focus({ preventScroll: true }); // キーボードで消す・動かす時のため（指の時は要らない）
    });
    cv.addEventListener("pointermove", (e) => {
      if (!L) return;
      const p = pos(e);
      if (e.pointerType === "mouse") hover = p;
      if (press && press.id === e.pointerId) {
        if (!press.moved && Math.hypot(p.x - press.x, p.y - press.y) > 5) {
          press.moved = true;
          if (press.snap) { pushUndo(press.snap); if (edit) { sel = { ni: press.hit.ni, pi: press.hit.pi }; renderSel(); } }
        }
        if (press.moved && press.snap) { dragTo(p); return; }
      }
      if (interactive && e.pointerType === "mouse" && !press) {
        const hit = hitTest(p.x, p.y);
        cv.style.cursor = edit && ui.tool === "erase" ? (hit ? "pointer" : "not-allowed") : hit && hit.side ? "ew-resize" : draggable(hit) ? "grab" : edit ? "crosshair" : "";
      }
      if (edit) redraw();
    });
    cv.addEventListener("pointerup", (e) => {
      if (!press || press.id !== e.pointerId) return;
      const pr = press;
      press = null;
      if (!pr.moved) clickAt(pr);
      else if (pr.snap) {
        if (pr.hit && pr.hit.side) { const n = blk.notes[pr.hit.ni]; const t = n && (n.type === "slide" ? n.points[pr.hit.pi] : n); if (t) ui.w = t.width; } // 前回の幅（次に置くノーツの幅）
        changed();
      }
      redraw();
    });
    cv.addEventListener("pointercancel", () => {
      if (!press) return;
      if (press.moved && press.snap) { blk.notes = JSON.parse(press.snap); if (edit) undoStack.pop(); changed(); }
      press = null;
      redraw();
    });
    cv.addEventListener("pointerleave", () => { hover = null; if (edit) redraw(); });
    // ノーツの上を指で押した時は、ページを動かさずにノーツを動かす（ノーツの無い所はページを動かせる）
    cv.addEventListener("touchstart", (e) => {
      if (!interactive || !L || e.touches.length > 1) return;
      const t = e.touches[0], r = cv.getBoundingClientRect();
      if (draggable(hitTest(t.clientX - r.left, t.clientY - r.top))) e.preventDefault();
    }, { passive: false });
    cv.addEventListener("keydown", (e) => {
      if (!edit) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); return doUndo(); }
      if (e.key === "Escape") { if (draft) draft = null; else sel = null; renderSel(); syncBar(); return redraw(); }
      if (e.key === "Enter" && draft) { e.preventDefault(); return finishDraft(); }
      const n = sel && blk.notes[sel.ni];
      if (!n) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return deleteSel(); }
      if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { // ★ v89: Shift+←→ で幅
        e.preventDefault();
        const tgt = n.type === "slide" ? n.points[sel.pi] : n;
        if (!tgt) return;
        const w = Math.max(1, Math.min(NUM_LANES - tgt.lane + 1, tgt.width + (e.key === "ArrowRight" ? 1 : -1)));
        if (w !== tgt.width) { ui.w = w; mutate(() => { tgt.width = w; }); }
        return;
      }
      const mv = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 0], ArrowDown: [-1, 0] }[e.key];
      if (!mv) return;
      e.preventDefault();
      press = null;
      const [dt, dl] = mv;
      mutate(() => {
        const st = step();
        if (n.type === "tap") { n.tick = Math.max(0, Math.min(L.total, n.tick + dt * st)); n.lane = clampLane(n.lane + dl, n.width); return; }
        const list = sel.pi >= 0 ? [sel.pi] : n.points.map((_, i) => i);
        const moved = list.map((i) => ({ i, tick: n.points[i].tick + dt * st, lane: n.points[i].lane + dl }));
        const ok = moved.every(({ i, tick, lane }) => tick >= 0 && tick <= L.total && lane >= 1 && lane + n.points[i].width - 1 <= NUM_LANES)
          && n.points.every((p, i) => { const m2 = moved.find((x) => x.i === i); const t = m2 ? m2.tick : p.tick; const prev = i > 0 ? (moved.find((x) => x.i === i - 1)?.tick ?? n.points[i - 1].tick) : -Infinity; return t >= prev + MIN_SLIDE_POINT_GAP_TICKS || i === 0; });
        if (ok) for (const { i, tick, lane } of moved) { n.points[i].tick = tick; n.points[i].lane = lane; }
      });
    });
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !root.contains(b)) return;
      const d = b.dataset;
      if (d.nbTool) { ui.tool = d.nbTool; if (draft && ui.tool !== "place") draft = null; syncBar(); return redraw(); }
      if (d.nbPal) { ui.pal = d.nbPal; ui.tool = "place"; if (draft && typeOf(ui.pal) !== "slide") draft = null; syncBar(); return redraw(); }
      if (d.nbPw) { ui.w = Math.max(1, Math.min(NUM_LANES, ui.w + Number(d.nbPw))); syncBar(); return redraw(); }
      if (d.nbAct === "undo") return doUndo();
      if (d.nbAct === "detail") return openDetail();
      if (d.nbAct === "finish") return finishDraft();
      if (d.nbAct === "cancel") { draft = null; syncBar(); return redraw(); }
      if (d.nbAct === "del" || d.nbAct === "delpt") return deleteSel();
      if (d.nbAct === "reset") { blk.notes = JSON.parse(orig); return changed(); }
      const n = sel && blk.notes[sel.ni];
      if (!n) return;
      if (d.nbSw) {
        const tgt = n.type === "slide" ? n.points[sel.pi] : n;
        if (!tgt) return;
        const w = Math.max(1, Math.min(NUM_LANES, tgt.width + Number(d.nbSw)));
        if (w === tgt.width) return;
        ui.w = w; // 前回の幅
        return mutate(() => { tgt.width = w; tgt.lane = clampLane(tgt.lane, w); });
      }
      if (d.nbSp === "dir") return mutate(() => { n.flickDir = d.v; });
      if (d.nbSp === "color") return mutate(() => { n.colorIndex = Number(d.v) === 1 ? 1 : 0; });
      if (d.nbSp === "curve" && n.type === "slide" && n.points[sel.pi]) return mutate(() => { n.points[sel.pi].curve = d.v; });
      if (d.nbSp === "relay" && n.type === "slide" && n.points[sel.pi]) return mutate(() => { if (d.v === "dot") n.points[sel.pi].relayStyle = "dot"; else delete n.points[sel.pi].relayStyle; });
    });
    root.addEventListener("change", (e) => {
      const el = e.target;
      const set = el.dataset.nbSet, sp = el.dataset.nbSp;
      if (set === "move" || set === "err" || set === "jv") { blk[set] = el.checked; changed(); if (dlg) updateDetail(); return; }
      if (set === "div") { blk.div = DIVS.includes(Number(el.value)) ? Number(el.value) : blk.div; return changed(); }
      if (set === "z") { setZoom(el.value); return; }
      if (set === "bpm") {
        const v = Number(el.value);
        if (Number.isFinite(v) && v >= 30 && v <= 400) blk.bpm = Math.round(v * 100) / 100;
        el.value = blk.bpm;
        return changed();
      }
      if (set === "m") {
        const m = Math.max(1, Math.min(MAX_MEASURES, Number(el.value) || blk.m));
        const lastTick = Math.max(0, ...blk.notes.map((n) => (n.type === "slide" ? n.points[n.points.length - 1].tick : n.tick)));
        if (m * TICKS_PER_MEASURE < lastTick) { el.value = blk.m; toast(`${m}小節より後ろにノーツがあるので、減らせません`); return; }
        blk.m = m;
        draft = null;
        layout();
        return changed();
      }
      const n = sel && blk.notes[sel.ni];
      if (!n) return;
      const mergeOk = (v) => v === "none" || tapIds().includes(v);
      if (sp === "preset" && n.type === "tap" && tapIds().includes(el.value)) return mutate(() => { n.presetId = el.value; if (isFlickId(el.value)) n.flickDir = n.flickDir || "up"; else delete n.flickDir; });
      if (sp === "preset" && n.type === "slide" && typeOf(el.value) === "slide") return mutate(() => { n.presetId = el.value; });
      if (sp === "start" && n.type === "slide" && mergeOk(el.value)) return mutate(() => { n.startTapPresetId = el.value; });
      if (sp === "end" && n.type === "slide" && mergeOk(el.value)) return mutate(() => { n.endTapPresetId = el.value; if (isFlickId(el.value)) n.flickDir = n.flickDir || "up"; else delete n.flickDir; });
    });
    // 一覧のエラーを指すと、そのノーツに印を付ける
    if (errBox) {
      const point = (i) => { if (i === hl) return; hl = i; for (const li of errBox.querySelectorAll("[data-nb-err]")) li.classList.toggle("on", Number(li.dataset.nbErr) === hl); lastErrHtml = null; redraw(); };
      errBox.addEventListener("mouseover", (e) => { const li = e.target.closest("[data-nb-err]"); if (li) point(Number(li.dataset.nbErr)); });
      errBox.addEventListener("mouseleave", () => point(-1));
      errBox.addEventListener("click", (e) => { const li = e.target.closest("[data-nb-err]"); if (li) point(Number(li.dataset.nbErr) === hl ? -1 : Number(li.dataset.nbErr)); });
    }

    // ==================== ★ v88: 詳細の画面（ノーツの種類ごとの判定幅・デザイン・エラーの条件。この配置だけに効く） ====================
    let dlg = null;
    const dState = { pid: "tap", tab: "judge" };
    const RAW_BY_ID = new Map(PRESETS_RAW.map((p) => [p.id, p]));
    const J_ROWS = [["perfect", "PERFECT"], ["great", "GREAT"], ["good", "GOOD"], ["bad", "BAD"]];
    const RULE_GROUPS = {
      tap: [["errorRules", "エラーの条件"]],
      slide: [["slideStartErrorRules", "始点（タップと合体していない時）"], ["slideEndErrorRules", "終点（タップと合体していない時）"], ["slideHoldErrorRules", "帯（始点と中継点で調べる）"]]
    };
    const ovOf = (pid) => (blk.cfg && blk.cfg.presets && blk.cfg.presets[pid]) || null;
    const ruleCopy = (list) => (Array.isArray(list) ? list : []).map((r) => ({ condition: String(r.condition || ""), message: String(r.message || ""), solution: String(r.solution || ""), enabled: r.enabled !== false }));
    // 変えた所（o）の一覧が無ければ、今の設定から作る
    const rawOf = (pid) => { const q = eff.byId.get(pid); return RAW_BY_ID.get(q && q.custom ? q.base : pid) || RAW_BY_ID.get("tap"); }; // ★ v89: 足した種類は、もとにした種類の初めの設定
    const rulesIn = (o, pid, key) => { if (!Array.isArray(o[key])) o[key] = ruleCopy(rawOf(pid)[key]); return o[key]; };
    const styleIn = (o, pid) => { if (!o.style) { o.style = {}; const st = NOTE_STYLES[rawOf(pid).id]; for (const [k] of CFG_STYLE) if (st && k in st) o.style[k] = st[k]; } return o.style; };
    function setCfg(fn) { // 詳細（cfg）を変える。fn(cfg) の中で cfg.presets・cfg.custom を書き換える
      const cfg = blk.cfg ? JSON.parse(JSON.stringify(blk.cfg)) : {};
      cfg.presets = cfg.presets || {};
      cfg.custom = cfg.custom || [];
      fn(cfg);
      const c = cleanCfg(cfg);
      if (c) blk.cfg = c; else delete blk.cfg;
      eff = effectiveOf(blk.cfg);
      if (!palIds().includes(ui.pal)) ui.pal = "tap";
      renderPal();
      changed();
      updateDetail();
    }
    function setOv(pid, fn) {
      setCfg((cfg) => {
        if (fn === null) delete cfg.presets[pid];
        else { const o = cfg.presets[pid] || {}; fn(o); cfg.presets[pid] = o; }
      });
    }
    // ★ v89: 種類を足す（今見ている種類をもとに、変えた所も写す）・消す（使っていたノーツは、もとにした種類に戻す）
    function addCustom(fromId) {
      const cus = (blk.cfg && blk.cfg.custom) || [];
      if (cus.length >= CUSTOM_MAX) { toast(`足せる種類は ${CUSTOM_MAX}個までです`); return null; }
      let n = 1;
      while (cus.some((c) => c.id === `u${n}`)) n++;
      const id = `u${n}`;
      const from = eff.byId.get(fromId) || eff.byId.get("tap");
      const base = from.custom ? from.base : from.id;
      setCfg((cfg) => {
        cfg.custom.push({ id, name: `${from.name.slice(0, CUSTOM_NAME_MAX - 2)}${n}`.slice(0, CUSTOM_NAME_MAX), base, ...(from.type === "tap" ? { tapKind: from.tapKind, tapCenterMark: from.tapCenterMark } : {}) });
        if (cfg.presets[fromId]) cfg.presets[id] = JSON.parse(JSON.stringify(cfg.presets[fromId]));
      });
      return id;
    }
    function removeCustom(id) {
      const c = ((blk.cfg && blk.cfg.custom) || []).find((x) => x.id === id);
      if (!c) return;
      const used = blk.notes.filter((n) => n.presetId === id || n.startTapPresetId === id || n.endTapPresetId === id).length;
      if (used && !window.confirm(`「${c.name}」を使っているノーツ ${used}個は「${nameOf(c.base)}」になります。消しますか？`)) return;
      if (used) {
        pushUndo();
        for (const n of blk.notes) {
          if (n.presetId === id) n.presetId = c.base;
          if (n.startTapPresetId === id) n.startTapPresetId = c.base;
          if (n.endTapPresetId === id) n.endTapPresetId = c.base;
        }
      }
      setCfg((cfg) => { cfg.custom = cfg.custom.filter((x) => x.id !== id); delete cfg.presets[id]; });
    }
    function setCustom(id, fn) { setCfg((cfg) => { const c = cfg.custom.find((x) => x.id === id); if (c) fn(c); }); }
    function jTable(group, j) {
      const v = normalizeJudgment(j);
      const cell = (k, n, side) => `<td><input type="number" min="0" max="60" step="0.1" inputmode="decimal" data-nbd-j="${group}" data-k="${k}" value="${v[k]}" aria-label="${n} の${side}（f）"></td>`;
      return `<table class="nbd-j"><tr><th></th><th>早い側</th><th>遅い側</th></tr>${J_ROWS.map(([k, n]) => `<tr><th>${n}</th>${cell(`${k}MinusF`, n, "早い側")}${cell(`${k}PlusF`, n, "遅い側")}</tr>`).join("")}</table>`;
    }
    const extInput = (key, v, label) => `<label class="nb-o">${label}<input type="number" min="0" max="12" step="0.5" inputmode="decimal" data-nbd-n="${key}" value="${v}">レーン</label>`;
    function judgeHtml(np) {
      const hint = `<p class="nbd-hint">判定の幅は f（1/120 秒）で決めます。横の判定幅は、ノーツの幅に足すレーン数です（左右に半分ずつ）。下の「判定幅を表示する」をオンにすると譜面に出ます。</p>`;
      if (np.type !== "slide") return `${hint}${jTable("judgment", np.judgment)}${extInput("judgeWidthExtTotal", np.judgeWidthExtTotal, "横の判定幅")}`;
      return `${hint}<h4>始点（タップと合体していない時）</h4>${jTable("slideStartJudgment", np.slideStartJudgment)}${extInput("slideStartWidthExtTotal", np.slideStartWidthExtTotal, "横の判定幅")}
        <h4>終点（タップと合体していない時）</h4>${jTable("slideEndJudgment", np.slideEndJudgment)}${extInput("slideEndWidthExtTotal", np.slideEndWidthExtTotal, "横の判定幅")}
        <h4>帯</h4>${extInput("slideBodyWidthExtTotal", np.slideBodyWidthExtTotal, "横の判定幅")}
        <p class="nbd-hint">始点・終点をタップと合体させた時は、そのタップの判定幅を使います。</p>`;
    }
    function designHtml(np) {
      const st = eff.styles[np.id] || {};
      const isSlide = np.type === "slide";
      const col = (k, label) => `<input type="color" data-nbd-s="${k}" value="${st[k]}" aria-label="${label}">`;
      const range = (k, lo, hi, stp, label) => `<input type="range" min="${lo}" max="${hi}" step="${stp}" data-nbd-s="${k}" value="${st[k]}" aria-label="${label}"><b data-v="${k}">${st[k]}</b>`;
      const opt2 = (k, list) => `<select data-nbd-s="${k}">${list.map(([v, n]) => `<option value="${v}"${st[k] === v ? " selected" : ""}>${n}</option>`).join("")}</select>`;
      return `<canvas class="nbd-prev"></canvas>
        <div class="nbd-grid">
          <span>ノーツの色</span><span><input type="color" data-nbd-c="color" value="${np.color}" aria-label="ノーツの色"><span class="nbd-sub" data-unc${st.useNoteColor ? " hidden" : ""}>中の色で「ノーツの色」を選ぶと、ノーツがこの色になります</span>${isSlide ? `<span class="nbd-sub">金のスライド</span><input type="color" data-nbd-c="gold" value="${(np.slideColors && np.slideColors[1]) || "#fef3a9"}" aria-label="金のスライドの色">` : ""}</span>
          <span>不透明度</span><span><input type="range" min="0.1" max="1" step="0.05" data-nbd-n="colorOpacity" value="${np.colorOpacity}" aria-label="不透明度"><b data-v="colorOpacity">${Math.round(np.colorOpacity * 100)}%</b></span>
          <span>中の色</span><span><label><input type="checkbox" data-nbd-s="useNoteColor"${st.useNoteColor ? " checked" : ""}>ノーツの色</label>${col("fill", "中の色")}</span>
          <span>縁取り</span><span>${col("border", "縁取りの色")}${range("borderWidth", 0, 6, 0.25, "縁取りの太さ")}<label><input type="checkbox" data-nbd-s="noBorder"${st.noBorder ? " checked" : ""}>なし</label></span>
          <span>光</span><span>${col("glowColor", "光の色")}${range("glow", 0, 24, 1, "光の強さ")}</span>
          <span>粒</span><span>${opt2("dotShape", [["circle", "丸"], ["diamond", "ひし形"], ["square", "四角"]])}${range("dotSize", 0.4, 2.2, 0.05, "粒の大きさ")}</span>
          <span>フリックの矢印</span><span>${opt2("arrowShape", [["chevron", "山形"], ["triangle", "三角"]])}${range("arrowSize", 0.5, 2, 0.05, "矢印の大きさ")}${col("arrowBorder", "矢印の縁の色")}</span>
        </div>
        <p class="nbd-hint">粒はトレース・トレースフリック${isSlide ? "・中継点" : ""}に、矢印はフリックに出ます。${isSlide ? "スライドのデザインは、タップと合体していない始点・終点と中継点の粒に効きます。" : ""}</p>`;
    }
    function ruleHtml(key, r, i) {
      return `<div class="nbd-rule" data-l="${key}" data-i="${i}">
        <div class="nbd-rh"><label><input type="checkbox" data-nbd-r="enabled"${r.enabled !== false ? " checked" : ""}>使う</label><span class="nbd-hit" data-hit></span><button type="button" class="nb-btn danger" data-nbd="rdel">消す</button></div>
        <textarea data-nbd-r="condition" rows="2" maxlength="${RULE_COND_MAX}" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="条件式" placeholder="例: exists(other.gap_ticks == 0 and other.lane_overlap > 0)">${esc(r.condition || "")}</textarea>
        <span class="nbd-st" data-st></span>
        <input type="text" data-nbd-r="message" maxlength="${RULE_MSG_MAX}" value="${esc(r.message || "")}" placeholder="表示する文（例: ノーツが重なっています）" aria-label="表示する文">
        <input type="text" data-nbd-r="solution" maxlength="${RULE_SOL_MAX}" value="${esc(r.solution || "")}" placeholder="直し方（なくても大丈夫）" aria-label="直し方">
      </div>`;
    }
    // ★ v89: 一覧は ChartMaker の「使える名前・関数の一覧」（押すと、さっきまで書いていた式の欄のカーソルの所に入る）
    const helpListHtml = () => RULE_HELP_SECTIONS.map((sec, si) => `<section><h5>${esc(sec.title)}</h5>${sec.note ? `<p class="nbd-hint">${esc(sec.note)}</p>` : ""}<div class="nbd-hitems">${sec.items.map((it, ii) => `<button type="button" class="nbd-hitem" data-nbd-ins="${si}:${ii}"><code>${esc(it.code)}</code><span>${esc(it.desc)}</span></button>`).join("")}</div></section>`).join("");
    function rulesHtml(np) {
      const groups = RULE_GROUPS[np.type === "slide" ? "slide" : "tap"];
      return `<p class="nbd-hint">${blk.err ? "" : "今はエラーを表示していません。下の「エラーを表示する」をオンにすると、譜面と一覧に出ます。"}式は ChartMaker と同じ書き方です。</p>
        ${groups.map(([key, title]) => {
          const list = eff.byId.get(np.id)[key] || []; // 整える前の物（書いていない直し方に、決まりの文を入れない）
          return `<h4>${title}</h4><div class="nbd-rules">${list.map((r, i) => ruleHtml(key, r, i)).join("") || `<p class="nbd-hint">条件はありません。</p>`}</div>${list.length < RULES_MAX ? `<div><button type="button" class="nb-btn" data-nbd="radd" data-l="${key}">＋ 条件を足す</button></div>` : ""}`;
        }).join("")}
        ${np.type === "slide" ? `<p class="nbd-hint">始点・終点をタップと合体させた時は、そのタップの条件で調べます。</p>` : ""}
        <p class="nbd-hint">式の欄では、書いている途中に使える名前・関数の候補が出ます（↑↓ で選び Tab か Enter で入る。Ctrl+Space でいつでも出せます）。読めない所には赤い波線が付きます。</p>
        <details class="nbd-help"><summary>使える名前・関数の一覧</summary>${helpListHtml()}</details>`;
    }
    function detailHtml() {
      const pid = dState.pid;
      const np = normalizePreset(eff.byId.get(pid));
      const list = palIds().map((id) => `<button type="button" role="tab" data-nbd-p="${id}" aria-selected="${id === pid}"><i style="--nc:${eff.byId.get(id).color}"></i><span>${esc(nameOf(id))}</span><em${eff.byId.get(id).custom ? ' class="is-new"' : ovOf(id) ? "" : " hidden"}>${eff.byId.get(id).custom ? "足した" : "変更あり"}</em></button>`).join("")
        + `<button type="button" class="nbd-add" data-nbd="add"${((blk.cfg && blk.cfg.custom) || []).length >= CUSTOM_MAX ? " disabled" : ""}>＋ ノーツを足す</button>`;
      const cp = eff.byId.get(pid);
      const ident = cp.custom ? `<div class="nbd-ident">
          <label class="nb-o">名前<input type="text" data-nbd-cu="name" maxlength="${CUSTOM_NAME_MAX}" value="${esc(cp.name)}" aria-label="ノーツの名前"></label>
          <span class="nbd-sub">もとにした種類：${esc(nameOf(cp.base))}</span>
          ${cp.type === "tap" ? `<label class="nb-o">叩き方<select data-nbd-cu="tapKind">${CUSTOM_KINDS.map((k) => `<option value="${k}"${cp.tapKind === k ? " selected" : ""}>${tapKindLabel(k)}</option>`).join("")}</select></label>
          <label class="nb-o">真ん中の印<select data-nbd-cu="tapCenterMark">${[["none", "なし"], ["dot", "粒"], ["flick", "矢印"], ["flickDot", "粒と矢印"]].map(([k, n]) => `<option value="${k}"${cp.tapCenterMark === k ? " selected" : ""}>${n}</option>`).join("")}</select></label>` : ""}
          <button type="button" class="nb-btn danger" data-nbd="del">このノーツを消す</button>
        </div>` : "";
      const tabs = [["judge", "判定幅"], ["design", "デザイン"], ["rules", "エラーの条件"]].map(([k, n]) => `<button type="button" role="tab" data-nbd-tab="${k}" aria-selected="${dState.tab === k}">${n}</button>`).join("");
      const pane = dState.tab === "judge" ? judgeHtml(np) : dState.tab === "design" ? designHtml(np) : rulesHtml(np);
      return `<div class="nbd-in"><div class="nbd-head"><b>配置の詳細</b><span>この配置だけに効きます</span><button type="button" class="nb-btn" data-nbd="close">閉じる</button></div>
        <div class="nbd-wrap">
          <div class="nbd-list" role="tablist" aria-label="ノーツの種類">${list}</div>
          <div class="nbd-main">
            ${ident}<div class="nbd-tabs" role="tablist">${tabs}</div>
            <div class="nbd-pane">${pane}</div>
            <div class="nbd-end">${typeof opts.copyCfg === "function" ? `<button type="button" class="nb-btn" data-nbd="copy">この記事のほかの配置にも同じ詳細を使う</button>` : ""}${cp.custom ? "" : `<button type="button" class="nb-btn" data-nbd="reset"${ovOf(pid) ? "" : " disabled"}>${esc(nameOf(pid))}を初めの設定に戻す</button>`}</div>
          </div>
        </div>
        <div class="nbd-flags">
          <label><input type="checkbox" data-nbd-f="err"${blk.err ? " checked" : ""}>エラーを表示する</label>
          <label><input type="checkbox" data-nbd-f="jv"${blk.jv ? " checked" : ""}>判定幅を表示する</label>
        </div></div>`;
    }
    let editors = [], lastEd = null;
    function renderDetail(focusSel) {
      if (!dlg) return;
      if (!eff.byId.get(dState.pid)) dState.pid = "tap";
      const top = dlg.scrollTop;
      editors.forEach((ed) => ed.destroy());
      editors = []; lastEd = null;
      dlg.innerHTML = detailHtml();
      // ★ v89: 条件式の欄を VS Code のような入力欄に
      for (const ta of dlg.querySelectorAll('.nbd-rule textarea[data-nbd-r="condition"]')) {
        const ed = CodeEditor.attach(ta, dlg);
        ta.addEventListener("focus", () => { lastEd = ed; });
        editors.push(ed);
      }
      updateDetail();
      dlg.scrollTop = focusSel === "top" ? 0 : top;
      if (focusSel && focusSel !== "top") dlg.querySelector(focusSel)?.focus();
    }
    // 打っている所はそのままにして、印・数・見本だけ変える
    function updateDetail() {
      if (!dlg) return;
      const pid = dState.pid;
      for (const b of dlg.querySelectorAll("[data-nbd-p]")) {
        const q = eff.byId.get(b.dataset.nbdP);
        if (!q) continue;
        b.querySelector("em").hidden = !q.custom && !ovOf(b.dataset.nbdP);
        b.querySelector("i").style.setProperty("--nc", q.color);
        b.querySelector("span").textContent = q.name;
      }
      const rs = dlg.querySelector('[data-nbd="reset"]');
      if (rs) rs.disabled = !ovOf(pid);
      for (const f of dlg.querySelectorAll("[data-nbd-f]")) f.checked = !!blk[f.dataset.nbdF];
      for (const el of dlg.querySelectorAll(".nbd-rule")) {
        const ta = el.querySelector("textarea");
        ta.style.height = "auto";
        ta.style.height = `${Math.min(220, ta.scrollHeight + 2)}px`; // 式の長さに合わせる
        const st = el.querySelector("[data-st]"), hit = el.querySelector("[data-hit]");
        const c = getRuleCondition(normalizeRuleText(ta.value));
        const n = errors.filter((e) => e.rk === `${pid}:${el.dataset.l}|r${el.dataset.i}`).length;
        if (c.kind === "empty") { st.className = "nbd-st"; st.textContent = "式を入れてください"; hit.textContent = ""; ta.removeAttribute("aria-invalid"); }
        else if (c.kind === "error") { st.className = "nbd-st bad"; st.textContent = `${c.message}（${c.start + 1}文字目）`; hit.textContent = ""; ta.setAttribute("aria-invalid", "true"); }
        else { st.className = "nbd-st ok"; st.textContent = "読めました"; hit.textContent = el.querySelector('[data-nbd-r="enabled"]').checked ? `当てはまるノーツ ${n}` : "使っていません"; ta.removeAttribute("aria-invalid"); }
      }
      const st = eff.styles[pid] || {};
      for (const v of dlg.querySelectorAll("[data-v]")) {
        const k = v.dataset.v;
        v.textContent = k === "colorOpacity" ? `${Math.round(normalizePreset(eff.byId.get(pid)).colorOpacity * 100)}%` : String(st[k]);
      }
      const fill = dlg.querySelector('[data-nbd-s="fill"]');
      if (fill) fill.disabled = !!st.useNoteColor;
      const unc = dlg.querySelector("[data-unc]");
      if (unc) unc.hidden = !!st.useNoteColor;
      drawPreview();
    }
    // デザインの見本（暗いレーンの上に、そのノーツを描く）
    function drawPreview() {
      const c = dlg && dlg.querySelector(".nbd-prev");
      if (!c) return;
      const w = Math.max(200, Math.round(c.clientWidth || 320)), h = 120, dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      const x = c.getContext("2d");
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.fillStyle = "#15161c"; x.fillRect(0, 0, w, h);
      const lanes = 12, lw = Math.min(28, Math.floor((w - 16) / lanes)), x0 = Math.round((w - lw * lanes) / 2);
      for (let i = 0; i < lanes; i++) { x.fillStyle = i % 2 ? "#1d1f28" : "#191b22"; x.fillRect(x0 + i * lw, 0, lw, h); }
      x.strokeStyle = "rgba(233, 230, 225, 0.32)"; x.lineWidth = 1.5; x.strokeRect(x0 + 0.5, -2, lw * lanes - 1, h + 4);
      const pid = dState.pid;
      state.presets = eff.presets;
      const np = normalizePreset(eff.byId.get(pid));
      const st = eff.styles[pid] || null;
      const nh = 14;
      if (np.type !== "slide") {
        const mark = markWithFlickDir(np.tapCenterMark, isFlickId(pid));
        paintNote(x, { x: x0 + lw * 1 + 2, y: h * 0.62, w: lw * 3 - 4, h: nh, color: np.color, opacity: np.colorOpacity ?? 1, style: st, mark, flickDir: isFlickId(pid) ? "up" : null, widthLanes: 3 });
        paintNote(x, { x: x0 + lw * 6 + 2, y: h * 0.4, w: lw * 4 - 4, h: nh, color: np.color, opacity: np.colorOpacity ?? 1, style: st, mark, flickDir: isFlickId(pid) ? "upRight" : null, widthLanes: 4 });
        return;
      }
      [[0, 1], [6, 7]].forEach(([l0, l1], ci) => {
        const color = getSlideNoteColor({ colorIndex: ci }, np);
        const y1 = h - 18, y2 = 22, xa = x0 + lw * l0, xb = x0 + lw * (l1 + 2);
        x.beginPath(); x.moveTo(xa, y1); x.lineTo(xa + lw * 3, y1); x.lineTo(xb + lw * 3 - lw * 2, y2); x.lineTo(xb - lw * 2, y2); x.closePath();
        x.fillStyle = hexToRgba(color, 0.3); x.fill(); x.strokeStyle = hexToRgba(color, 0.85); x.lineWidth = 1.3; x.stroke();
        paintNote(x, { x: xa + 2, y: y1, w: lw * 3 - 4, h: nh + 1, color, opacity: 1, style: st, mark: np.slideStartLook === "noteDot" ? "dot" : "none", flickDir: null, widthLanes: 3 });
        paintDot(x, (xa + lw * 1.5 + xb - lw * 0.5) / 2, (y1 + y2) / 2, 7.5 * Math.min(1.4, (st && st.dotSize) || 1), color, 1, (st && st.dotShape) || "circle");
        paintNote(x, { x: xb - lw * 2 + 2, y: y2, w: lw * 3 - 4, h: nh + 1, color, opacity: 1, style: st, mark: "none", flickDir: null, widthLanes: 3 });
      });
    }
    function openDetail() {
      if (!edit || dlg || dead) return;
      dlg = document.createElement("dialog");
      dlg.className = "nbd";
      dlg.setAttribute("aria-label", "配置の詳細");
      document.body.appendChild(dlg);
      dlg.addEventListener("close", () => { editors.forEach((ed) => ed.destroy()); editors = []; dlg?.remove(); dlg = null; });
      dlg.addEventListener("click", (e) => {
        if (e.target === dlg) return dlg.close(); // 外側（暗い所）を押した時
        const b = e.target.closest("button");
        if (!b) return;
        const d = b.dataset, pid = dState.pid;
        if (d.nbd === "close") return dlg.close();
        if (d.nbdIns) { // 一覧の名前・式を、式の欄に入れる
          const [si, ii] = d.nbdIns.split(":").map(Number);
          const it = RULE_HELP_SECTIONS[si] && RULE_HELP_SECTIONS[si].items[ii];
          const ed = lastEd || editors[0];
          if (!it || !ed) { toast("先に「＋ 条件を足す」で式の欄を作ってください"); return; }
          ed.insert(it.code);
          return;
        }
        if (d.nbdP) { dState.pid = d.nbdP; return renderDetail("top"); }
        if (d.nbdTab) { dState.tab = d.nbdTab; return renderDetail("top"); }
        if (d.nbd === "reset") { setOv(pid, null); return renderDetail(); }
        if (d.nbd === "add") { const id = addCustom(pid); if (id) { dState.pid = id; renderDetail("top"); dlg.querySelector('[data-nbd-cu="name"]')?.select(); } return; }
        if (d.nbd === "del") { removeCustom(pid); if (!eff.byId.get(pid)) { dState.pid = "tap"; renderDetail("top"); } return; }
        if (d.nbd === "copy") { const n = opts.copyCfg(blk.cfg ? JSON.parse(JSON.stringify(blk.cfg)) : null); toast(n ? `この記事のほかの配置 ${n}個にも、同じ詳細を使いました` : "この記事に、ほかの配置はありません"); return; }
        if (d.nbd === "radd") {
          let at = -1;
          setOv(pid, (o) => { const l = rulesIn(o, pid, d.l); if (l.length < RULES_MAX) l.push({ condition: "", message: "", solution: "", enabled: true }); at = l.length - 1; });
          return renderDetail(`.nbd-rule[data-l="${d.l}"][data-i="${at}"] textarea`);
        }
        if (d.nbd === "rdel") {
          const r = b.closest(".nbd-rule");
          setOv(pid, (o) => { rulesIn(o, pid, r.dataset.l).splice(Number(r.dataset.i), 1); });
          return renderDetail();
        }
      });
      dlg.addEventListener("input", (e) => {
        const el = e.target, d = el.dataset, pid = dState.pid;
        const numVal = () => (el.value === "" ? NaN : Number(el.value));
        if (d.nbdF) { blk[d.nbdF] = el.checked; const f = root.querySelector(`[data-nb-set="${d.nbdF}"]`); if (f) f.checked = el.checked; changed(); if (d.nbdF === "err" && dState.tab === "rules") renderDetail(); else updateDetail(); return; }
        if (d.nbdCu) { // ★ v89: 足した種類の名前・叩き方・真ん中の印
          const v = el.value;
          if (d.nbdCu === "name") { if (v.trim()) setCustom(pid, (c) => { c.name = v; }); return; }
          return setCustom(pid, (c) => { c[d.nbdCu] = v; });
        }
        if (d.nbdJ) {
          const v = numVal();
          if (!Number.isFinite(v)) return;
          return setOv(pid, (o) => { const raw = rawOf(pid); const j = normalizeJudgment(o[d.nbdJ] || raw[d.nbdJ] || raw.judgment); j[d.k] = Math.min(60, Math.max(0, v)); o[d.nbdJ] = j; });
        }
        if (d.nbdN) { const v = numVal(); if (Number.isFinite(v)) setOv(pid, (o) => { o[d.nbdN] = v; }); return; }
        if (d.nbdC) return setOv(pid, (o) => { o[d.nbdC] = el.value; });
        if (d.nbdS) {
          const v = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
          return setOv(pid, (o) => { styleIn(o, pid)[d.nbdS] = v; });
        }
        if (d.nbdR) {
          const r = el.closest(".nbd-rule");
          const v = el.type === "checkbox" ? el.checked : el.value;
          return setOv(pid, (o) => { const l = rulesIn(o, pid, r.dataset.l); const it = l[Number(r.dataset.i)]; if (it) it[d.nbdR] = v; });
        }
      });
      renderDetail("top");
      dlg.showModal();
    }

    let ro = null;
    const onResize = () => { if (!root.isConnected) { destroy(); return; } if (layout()) draw(); };
    if (window.ResizeObserver) { ro = new ResizeObserver(onResize); ro.observe(stage); } else window.addEventListener("resize", onResize);
    function destroy() {
      dead = true;
      if (dlg) { try { dlg.close(); } catch {} dlg?.remove(); dlg = null; }
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", onResize);
    }
    layout();
    refresh();
    syncBar();
    if (L) draw();
    const api = { get, destroy, openDetail, _state: () => ({ blk, sel, draft, errors, ui, L, eff }) };
    root._nb = api; // 確かめる時に使う
    return api;
  }

  window.CVNotes = {
    create,
    clean: cleanBlock,
    check: (b) => checkErrors(cleanBlock(b)),
    presets: PRESETS_RAW.map((p) => ({ id: p.id, name: p.name, type: p.type, color: p.color }))
  };
})();
