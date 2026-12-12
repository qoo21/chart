// 記事を書く（★ v72 新規作成）
//   サイトの write/ のページ。app.js が、このページを開いた時だけ読み込み、window.CVWrite.render(要素, 部品, 記事ID) を呼ぶ
//   ・見出し・文章・画像・譜面・引用・区切り線の「ブロック」を、「＋ ここに足す」で積んでいく
//   ★ v79: 案A「1枚の紙」に作り直し。枠を見せずに上から書き、キーボードのすぐ上の道具で見出し・画像・譜面などを入れる。
//          文字の色（文章・引用）と見出しの左の線の色を選べる（ブロックの c。red/orange/green/blue/purple/pink/gray）
//   ・書いた内容はこのブラウザの中（IndexedDB）にだけ残し、どこにも送信しない
//   ・「ファイルに保存」で記事のファイル（format: prsk-article, version: 1）をダウンロードし、Discord の /article に添付すると、
//     Bot が中身を確かめてからサイトに載せる。画像はファイルの中に入れる（ここで WebP にして小さくしておく）
//   ・サイトに出ている記事を直す時は、その記事のページの「この記事を直す」（write/?a=記事ID）から始める
//   ★ v87: ノーツの配置のブロック（t: "notes"）。置く・動かす・エラーを出す画面は assets/notes.js（window.CVNotes）。
//          このページを開いた時に notes.js も読む。読む人が動かせるか（move）・読む人にもエラーを出すか（err）も選べる
//   ★ v88: 配置の「詳細」（cfg：ノーツの種類ごとの判定幅・デザイン・エラーの条件）と、判定幅を出すか（jv）。エラーは初めは出さない
(() => {
  "use strict";
  const FORMAT = "prsk-article";
  const VERSION = 1;
  const TITLE_MAX = 40, LEAD_MAX = 80, H_MAX = 60, P_MAX = 2000, QUOTE_MAX = 500, CAP_MAX = 80, BLOCK_MAX = 60, IMAGE_MAX = 8;
  const FILE_MAX = Math.floor(9.5 * 1024 * 1024); // Bot が受け取るファイルの大きさの上限（Discord の添付は 10MB まで）
  const IMG_BYTES_MAX = Math.floor(2.3 * 1024 * 1024); // 画像1枚の上限（Bot は 2.5MB まで）
  const IMG_W = 1600, IMG_H = 8000, IMG_PIXELS = 12e6;
  const DB_NAME = "chart-viewer-write";
  const BLOCKS = {
    h: ["見出し", "話の区切り"], p: ["文章", "太字・リンクも使えます"], img: ["画像", "PNG・JPEG など"],
    chart: ["譜面", "譜面IDで入ります"], quote: ["引用", "人の言葉など"], hr: ["区切り線", "話題を変える"],
    notes: ["ノーツの配置", "ノーツを置いて見せる"] // ★ v87
  };
  const ICONS = {
    h: '<path d="M6 5v14M16 5v14M6 12h10"/>',
    p: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    img: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M6 17l4-5 3 3 2-2 3 4"/>',
    chart: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 4v16" stroke-dasharray="2 2"/>',
    quote: '<path d="M7 8h4v4H8c0 2 1 3 3 3M14 8h4v4h-3c0 2 1 3 3 3"/>',
    hr: '<path d="M4 12h16"/>',
    notes: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M7 15h5M10 9h7"/>' // ★ v87: ノーツの配置
  };

  let X = null;     // app.js から受け取る部品（esc・mdHtml・rowHtml など）
  let W = null;     // 書いている記事
  let view = null;  // #writeView
  let started = false;
  let saved = null; // 前に残した下書き（始め方を選ぶ画面で「続きを書く」に出す）
  let mode = "edit";
  let undo = null;
  let lastFile = null;
  let keepTimer = null;
  const urls = new Map(); // 画像キー → 表示用の object URL
  const boards = new Map(); // ★ v87: ブロックのキー → ノーツの配置の画面
  const boardUi = new Map(); // ★ v87: ブロックのキー → その画面の道具（置く・選ぶ・消す、置くノーツ、幅）。画面を作り直しても残す

  // ---------- このブラウザに下書きを残す（IndexedDB。画像が入るので localStorage は使わない） ----------
  const idb = {
    db: null,
    open() { // ★ v79: つなぎ方は1つだけにして、残す順番が入れ替わらないようにする
      if (this.db) return this.db;
      return (this.db = new Promise((res, rej) => {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => r.result.createObjectStore("draft");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      }).catch((e) => { this.db = null; throw e; }));
    },
    async get() {
      const db = await this.open();
      return new Promise((res) => { const t = db.transaction("draft").objectStore("draft").get("cur"); t.onsuccess = () => res(t.result || null); t.onerror = () => res(null); });
    },
    async set(v) {
      const db = await this.open();
      return new Promise((res) => { const t = db.transaction("draft", "readwrite"); t.objectStore("draft").put(v, "cur"); t.oncomplete = () => res(); t.onerror = () => res(); t.onabort = () => res(); });
    }
  };
  function keepNow() {
    clearTimeout(keepTimer); keepTimer = null;
    if (!W) return;
    pruneImages();
    W.changedAt = Date.now();
    idb.set(JSON.parse(JSON.stringify(W))).catch(() => {});
  }
  function keep() { clearTimeout(keepTimer); keepTimer = setTimeout(keepNow, 400); }
  window.addEventListener("pagehide", () => { if (keepTimer) keepNow(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && keepTimer) keepNow(); });

  // ---------- 小さな道具 ----------
  const esc = (s) => X.esc(s);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const blank = () => ({ v: 1, id: null, src: "new", srcName: "", kind: "column", title: "", lead: "", cover: null, blocks: [{ k: uid(), t: "p", text: "" }], images: {}, nextImg: 1, startedAt: Date.now(), changedAt: Date.now() });
  const usedKeys = () => new Set([W.cover, ...W.blocks.filter((b) => b.t === "img").map((b) => b.img)].filter(Boolean));
  function pruneImages() {
    const keepKeys = usedKeys();
    if (undo?.block?.t === "img" && undo.block.img) keepKeys.add(undo.block.img);
    for (const k of Object.keys(W.images)) if (!keepKeys.has(k)) { delete W.images[k]; if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); } }
  }
  function imgUrl(key) {
    const im = key && W.images[key];
    if (!im) return null;
    if (!urls.has(key)) {
      const bin = atob(im.data);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      urls.set(key, URL.createObjectURL(new Blob([arr], { type: im.type })));
    }
    return urls.get(key);
  }
  const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
  function chartIdOf(raw) {
    let s = String(raw || "").trim();
    const m = s.match(/\/c\/([^/?#\s]+)/);
    if (m) { try { s = decodeURIComponent(m[1]); } catch { s = m[1]; } }
    return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : null;
  }

  // ---------- 画像を読み込んで小さくする（長い辺・画素数を抑えて WebP。WebP が作れないブラウザは JPEG） ----------
  function loadBitmap(file) {
    if (window.createImageBitmap) return createImageBitmap(file).catch(() => loadImg(file));
    return loadImg(file);
  }
  function loadImg(file) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(u), 1000); };
      img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("画像を読み込めませんでした")); };
      img.src = u;
    });
  }
  const toBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));
  const toBase64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  async function processImage(file) {
    if (!file || !/^image\//.test(file.type || "")) throw new Error("画像のファイルを選んでください。");
    if (file.size > 60 * 1024 * 1024) throw new Error("画像が大きすぎます（60MB まで）。");
    const bmp = await loadBitmap(file);
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    if (!w0 || !h0) throw new Error("画像を読み込めませんでした。");
    let scale = Math.min(1, IMG_W / w0, IMG_H / h0, Math.sqrt(IMG_PIXELS / (w0 * h0)));
    let q = 0.86;
    for (let n = 0; n < 10; n++) {
      const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(bmp, 0, 0, w, h);
      let blob = await toBlob(c, "image/webp", q);
      if (!blob || blob.type !== "image/webp") blob = await toBlob(c, "image/jpeg", q);
      if (!blob) throw new Error("画像を作れませんでした。");
      if (blob.size <= IMG_BYTES_MAX) {
        bmp.close?.();
        return { type: blob.type, w, h, bytes: blob.size, name: String(file.name || "").slice(0, 80), data: await toBase64(blob) };
      }
      if (q > 0.66) q -= 0.1; else scale *= 0.85;
    }
    throw new Error("画像を小さくできませんでした。別の画像にしてください。");
  }
  let pickTarget = null; // 画像を入れる所（"cover" かブロックのキー）
  function pickImage(target) {
    pickTarget = target;
    const f = view.querySelector("#wFile");
    f.value = "";
    f.click();
  }
  async function putImage(target, file) {
    const usedCount = usedKeys().size;
    const replacing = target === "cover" ? !!W.cover : !!W.blocks.find((b) => b.k === target)?.img;
    if (!replacing && usedCount >= IMAGE_MAX) { X.toast(`画像は ${IMAGE_MAX}枚までです`); return; }
    setBusy(target, true);
    try {
      const im = await processImage(file);
      const key = `img${W.nextImg++}`;
      W.images[key] = im;
      if (target === "cover") W.cover = key;
      else {
        const b = W.blocks.find((x) => x.k === target);
        if (b) { b.img = key; const nx = W.blocks[W.blocks.indexOf(b) + 1]; if (nx && isText(nx) && document.activeElement?.closest?.("#wTools, #wPaper")) pendingFocus = { k: nx.k, pos: 0 }; } // ★ v79: 画像の次の文章へ
      }
      lastFile = null;
      renderEditor();
      keepNow(); // ★ v81: 画像は入れたらすぐ残す（読み直しが早い時に、画像の入る前の下書きに戻ることがあった）
    } catch (e) {
      setBusy(target, false);
      X.toast(e.message || "画像を読み込めませんでした");
    }
  }
  function setBusy(target, on) {
    const el = target === "cover" ? view.querySelector("#wCover") : view.querySelector(`.wb[data-k="${CSS.escape(target)}"]`);
    el?.classList.toggle("busy", on);
  }

  // ---------- 確かめる（Bot と同じ決まり。Bot ももう一度確かめる） ----------
  function check() {
    const errs = [];
    const warns = [];
    if (!W.title.trim()) errs.push({ k: "title", m: "タイトルを入れてください。" });
    let content = 0;
    for (const b of W.blocks) {
      if (b.t === "h" && b.text.trim()) content++;
      if ((b.t === "p" || b.t === "quote") && b.text.trim()) content++;
      if (b.t === "img") { if (b.img && W.images[b.img]) content++; else errs.push({ k: b.k, m: "画像を選んでください（いらない時は、このブロックを消してください）。" }); }
      if (b.t === "chart") {
        const id = chartIdOf(b.id);
        if (!String(b.id || "").trim()) errs.push({ k: b.k, m: "譜面ID を入れてください（いらない時は、このブロックを消してください）。" });
        else if (!id) errs.push({ k: b.k, m: "譜面ID の形が違います。譜面ID か、譜面のページの URL を入れてください。" });
        else { content++; if (!X.chartById.has(id)) warns.push({ k: b.k, m: "サイトにまだ出ていない譜面です。登録したばかりの譜面なら、そのまま保存して大丈夫です（Bot が確かめます）。" }); }
      }
      if (b.t === "notes") { // ★ v87
        if (Array.isArray(b.notes) && b.notes.length) content++;
        else errs.push({ k: b.k, m: "ノーツを1つ以上置いてください（いらない時は、このブロックを消してください）。" });
      }
    }
    if (!content) errs.push({ k: "blocks", m: "本文を1つ以上入れてください。" });
    const size = fileSize();
    if (size > FILE_MAX) errs.push({ k: "size", m: `ファイルが大きすぎます（${kb(size)}）。${kb(FILE_MAX)}までになるよう、画像を減らしてください。` });
    return { errs, warns, size };
  }
  function buildFile() {
    const used = usedKeys();
    const images = {};
    for (const k of used) if (W.images[k]) { const im = W.images[k]; images[k] = { type: im.type, w: im.w, h: im.h, data: im.data }; }
    const blocks = W.blocks.map((b) => {
      const c = b.c && COLOR_IDS.includes(b.c) ? { c: b.c } : {}; // ★ v79: 文字の色・見出しの線の色
      if (b.t === "h") return { t: "h", text: b.text.trim(), ...c };
      if (b.t === "p" || b.t === "quote") return { t: b.t, text: b.text.replace(/\s+$/, ""), ...c };
      if (b.t === "img") return { t: "img", img: b.img, ...(b.cap?.trim() ? { cap: b.cap.trim() } : {}) };
      if (b.t === "chart") return { t: "chart", id: chartIdOf(b.id) || String(b.id || "").trim() };
      if (b.t === "notes") return { ...notesData(b), ...(b.cap?.trim() ? { cap: b.cap.trim() } : {}) }; // ★ v87
      return { t: "hr" };
    }).filter((b) => !((b.t === "h" || b.t === "p" || b.t === "quote") && !b.text));
    return {
      format: FORMAT, version: VERSION, ...(W.id ? { id: W.id } : {}), kind: W.kind, title: W.title.trim(), lead: W.lead.trim(),
      cover: W.cover && W.images[W.cover] ? W.cover : null, blocks, images, savedAt: new Date().toISOString()
    };
  }
  // ★ v87: ノーツの配置のブロックの中身（notes.js で形を整える。読めなかった時はそのまま。Bot がもう一度確かめる）
  function notesData(b) {
    if (window.CVNotes) return window.CVNotes.clean(b); // ★ v88: 詳細（cfg）・判定幅（jv）も入る
    return { t: "notes", m: b.m, div: b.div, bpm: b.bpm, z: b.z, move: b.move === true, err: b.err === true, jv: b.jv === true, notes: Array.isArray(b.notes) ? b.notes : [], ...(b.cfg ? { cfg: b.cfg } : {}) };
  }
  function fileSize() {
    let n = 400 + W.title.length * 3 + W.lead.length * 3;
    for (const b of W.blocks) n += 40 + ((b.text || "").length + (b.cap || "").length) * 3 + (b.t === "notes" ? JSON.stringify(b.notes || []).length + (b.cfg ? JSON.stringify(b.cfg).length * 2 : 0) + 120 : 0);
    for (const k of usedKeys()) if (W.images[k]) n += W.images[k].data.length + 60;
    return n;
  }

  // ★ v78: 始め方を選ぶ画面（renderStart）はなくした。開くと続き（無ければ新しく）の書く画面を出す
  function begin(w) {
    for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear();
    W = w; mode = "edit"; undo = null; lastFile = null; tried = false; cur = null; sel = { k: null, start: null, end: null }; menu = null; // ★ v79
    boardUi.clear(); // ★ v87
    keepNow();
    renderEditor();
    window.scrollTo({ top: 0 });
  }
  function sanitize(d) {
    const w = blank();
    w.blocks = [];
    w.kind = Object.prototype.hasOwnProperty.call(X.ART_KINDS, d.kind) ? d.kind : X.artFallbackKind(); // ★ v78: タグは /managearticle で作れる
    w.title = String(d.title || "").slice(0, TITLE_MAX);
    w.lead = String(d.lead || "").slice(0, LEAD_MAX);
    w.id = typeof d.id === "string" && X.ART_ID.test(d.id) ? d.id : null;
    const imgs = d.images && typeof d.images === "object" && !Array.isArray(d.images) ? d.images : {};
    const keyMap = new Map();
    const takeImg = (k) => {
      if (typeof k !== "string" || !Object.prototype.hasOwnProperty.call(imgs, k)) return null;
      if (keyMap.has(k)) return keyMap.get(k);
      const im = imgs[k];
      if (!im || typeof im.data !== "string" || !/^[A-Za-z0-9+/=]+$/.test(im.data) || keyMap.size >= IMAGE_MAX) return null;
      const key = `img${w.nextImg++}`;
      w.images[key] = { type: /^image\/(webp|png|jpeg)$/.test(im.type) ? im.type : "image/webp", w: Number(im.w) || null, h: Number(im.h) || null, bytes: Math.floor(im.data.length * 3 / 4), name: "", data: im.data };
      keyMap.set(k, key);
      return key;
    };
    w.cover = takeImg(d.cover);
    for (const b of (Array.isArray(d.blocks) ? d.blocks : []).slice(0, BLOCK_MAX)) {
      if (!b || typeof b !== "object") continue;
      const c = typeof b.c === "string" && COLOR_IDS.includes(b.c) ? { c: b.c } : {}; // ★ v79
      if (b.t === "h") w.blocks.push({ k: uid(), t: "h", text: String(b.text || "").slice(0, H_MAX), ...c });
      else if (b.t === "p" || b.t === "quote") w.blocks.push({ k: uid(), t: b.t, text: String(b.text || "").slice(0, b.t === "p" ? P_MAX : QUOTE_MAX), ...c });
      else if (b.t === "img") { const key = takeImg(b.img); if (key) w.blocks.push({ k: uid(), t: "img", img: key, cap: String(b.cap || "").slice(0, CAP_MAX) }); }
      else if (b.t === "chart") w.blocks.push({ k: uid(), t: "chart", id: String(b.id || "").slice(0, 200) });
      else if (b.t === "hr") w.blocks.push({ k: uid(), t: "hr" });
      else if (b.t === "notes") w.blocks.push({ k: uid(), ...notesData(b), cap: String(b.cap || "").slice(0, CAP_MAX) }); // ★ v87
    }
    if (!w.blocks.length) w.blocks.push({ k: uid(), t: "p", text: "" });
    return w;
  }
  async function fromFile(file) {
    const err = view.querySelector("#wOpenErr");
    err.textContent = "";
    try {
      if (file.size > FILE_MAX * 1.2) throw new Error("ファイルが大きすぎます。");
      let d;
      try { d = JSON.parse((await file.text()).replace(/^﻿/, "")); } catch { throw new Error("ファイルを読み取れませんでした。"); }
      if (!d || d.format !== FORMAT) throw new Error(d && d.format === "prsk-mypage" ? "これはマイページのファイルです。記事のファイルを選んでください。" : "記事のファイルではありません。「ファイルに保存」で保存したファイルか、/article で受け取ったファイルを選んでください。"); // ★ v78: 「マイページを編集」はなくなったので案内を外した
      if (Number(d.version) !== VERSION) throw new Error("このファイルの形式には対応していません。");
      const w = sanitize(d);
      w.src = "file"; w.srcName = String(file.name || "").slice(0, 80);
      begin(w);
    } catch (e) { err.textContent = e.message || String(e); }
  }
  async function fromSite(a) { // ★ v78: 記事のページの「この記事を直す」からそのまま読み込む
    view.innerHTML = `<div class="loading">「${esc(a.t)}」を読み込み中…</div>`;
    try {
      const res = await fetch(new URL(`data/r/${a.id}.json`, X.ROOT_URL).href, { cache: "no-cache" });
      const j = res.ok ? await res.json() : null;
      if (!j || !Array.isArray(j.blocks)) throw new Error();
      const images = {};
      let n = 0;
      const keyOf = new Map();
      const grab = async (src) => {
        const u = X.artImgUrl(src);
        if (!u) return null;
        if (keyOf.has(src)) return keyOf.get(src);
        const r = await fetch(u);
        if (!r.ok) return null;
        const blob = await r.blob();
        const key = `s${++n}`;
        images[key] = { type: blob.type || "image/webp", data: await toBase64(blob) };
        keyOf.set(src, key);
        return key;
      };
      const d = { id: a.id, kind: a.kind, title: a.t, lead: a.l || "", cover: await grab(a.cv), blocks: [], images };
      for (const b of j.blocks) {
        if (b.t === "img") { const key = await grab(b.src); if (key) d.blocks.push({ t: "img", img: key, cap: b.cap || "" }); }
        else d.blocks.push(b);
      }
      for (const [k, im] of Object.entries(images)) { const b = j.blocks.find((x) => x.t === "img" && keyOf.get(x.src) === k); if (b) { im.w = b.w; im.h = b.h; } }
      const w = sanitize(d);
      w.src = "site"; w.srcName = a.t;
      begin(w);
    } catch {
      X.toast("記事を読み込めませんでした。ページを読み直してください。");
      if (W) renderEditor(); else begin(blank());
    }
  }

  // ---------- 書く画面（★ v79 作り直し：案A「1枚の紙」） ----------
  //   ・枠を見せずに上から書くだけ。文章・見出し・引用は枠の無い入力欄で、画像・譜面・区切り線はその間に入る
  //   ・キーボードのすぐ上の道具（見出し・画像・譜面・引用・区切り・色・太字・その他）で、今書いている所に入れる
  //   ・行の頭に「# 」で見出し、「> 」で引用、「---」＋改行で区切り線。見出しで改行すると、次の文章へ
  //   ・文字の色（文章・引用）と見出しの左の線の色は、道具の「色」で選ぶ（決まった7色といつもの色）
  const COLORS = [["", "いつもの色"], ["red", "赤"], ["orange", "橙"], ["green", "緑"], ["blue", "青"], ["purple", "紫"], ["pink", "桃"], ["gray", "灰"]];
  const COLOR_IDS = COLORS.map((c) => c[0]).filter(Boolean);
  const TOOL_ICONS = {
    color: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
    more: '<circle cx="6" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18" cy="12" r="1.6" fill="currentColor"/>',
    undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12"/>'
  };
  const ticon = (t) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOOL_ICONS[t] || ICONS[t]}</svg>`;
  const isText = (b) => !!b && (b.t === "p" || b.t === "h" || b.t === "quote");
  const TEXT_MAX = { p: P_MAX, h: H_MAX, quote: QUOTE_MAX };
  let cur = null;   // 今書いている（最後に触った）ブロックのキー
  let sel = { k: null, start: null, end: null }; // その入力欄の中のカーソル
  let menu = null;  // 道具の中の開いているメニュー（"color" か "more"）
  let pendingFocus = null;
  let tried = false; // ★ v79: 保存を押したか（押すまでは「タイトルが無い」などを出さない）

  function hasContent(w) {
    return !!(w && (String(w.title || "").trim() || String(w.lead || "").trim() || w.cover ||
      (w.blocks || []).some((b) => (b.text && b.text.trim()) || b.img || (b.id && b.id.trim()) || b.t === "hr" || (Array.isArray(b.notes) && b.notes.length)))); // ★ v87: ノーツの配置
  }
  // ★ v81 変更: 「始め方を変える」をやめ、「新規作成」「ファイルを開く」を上の「保存」の左に置いた（ここはファイルの選び方と、開けない時の理由）
  function startsHtml() {
    return `<input type="file" id="wOpenFile" accept=".json,application/json" hidden><span class="ed-err wa-open-err" id="wOpenErr"></span>`;
  }
  function renderEditor() {
    if (mode === "preview") return renderPreview();
    if (!Object.prototype.hasOwnProperty.call(X.ART_KINDS, W.kind)) W.kind = X.artFallbackKind(); // ★ v78: 消したタグ
    for (const b of W.blocks) if (b.c && !COLOR_IDS.includes(b.c)) delete b.c;
    if (!W.blocks.length) W.blocks.push({ k: uid(), t: "p", text: "" });
    const srcText = W.src === "site" ? `サイトの記事「${esc(W.srcName)}」を直しています。保存したファイルを /article に送ると書き換わります。`
      : W.src === "file" ? `ファイル「${esc(W.srcName)}」から始めました。${W.id ? "載せた記事のファイルなので、/article に送ると書き換わります。" : ""}` : "";
    view.innerHTML = `
      <div class="wa">
        <div class="wa-top">
          <a class="back" href="${esc(X.linkTo({ type: "home" }))}" data-go="back">戻る</a>
          <span class="wa-status" id="wStatus" role="status"></span>
          <button type="button" class="btn" id="wNew">新規作成</button>
          <button type="button" class="btn" id="wOpen">ファイルを開く</button>
          <button type="button" class="btn" id="wPreview">プレビュー</button>
          <button type="button" class="btn primary" id="wSave">保存</button>
        </div>
        <p class="wa-perm">※記事は権限がないと投稿できません</p><!-- ★ v100 追加 -->
        ${srcText ? `<p class="ed-src wa-src"><span>${srcText}</span></p>` : ""}
        ${startsHtml()}
        <div class="wa-paper k-${esc(W.kind)}" id="wPaper"${X.kst(W.kind)}>
          <div class="wa-kinds" role="radiogroup" aria-label="タグ">${Object.entries(X.ART_KINDS).map(([k, n]) => `<label class="w-kind k-${k}"${X.kst(k)}><input type="radio" name="wKind" value="${k}"${W.kind === k ? " checked" : ""}><span>${esc(n)}</span></label>`).join("")}</div>
          <textarea class="wa-title" id="wTitle" rows="1" maxlength="${TITLE_MAX}" placeholder="タイトル" aria-label="タイトル" enterkeyhint="next">${esc(W.title)}</textarea>
          <span class="ed-err" data-err="title"></span>
          <textarea class="wa-lead" id="wLead" rows="1" maxlength="${LEAD_MAX}" placeholder="ひとこと紹介（なくても大丈夫）" aria-label="ひとこと紹介" enterkeyhint="next">${esc(W.lead)}</textarea>
          <div class="wa-cover" id="wCover">${coverHtml()}</div>
          <div class="wa-body" id="wBlocks">${blocksHtml()}</div>
          <span class="ed-err" data-err="blocks"></span>
          <button type="button" class="wa-tail" id="wTail" aria-label="最後に書き足す" tabindex="-1"></button>
        </div>
        <div class="wa-tools" id="wTools" role="toolbar" aria-label="書く道具">${toolsHtml()}</div>
        ${lastFile ? doneHtml() : ""}
        <p class="ed-hint wa-help">「保存」で記事のファイルをダウンロードし、Discord の <code>/article</code> の file に添付すると「記事」に載ります。<br>行の頭に「# 」で見出し、「&gt; 」で引用、「---」で区切り線。文章は Discord と同じ書き方（<code>**太字**</code>・<code>- 箇条書き</code> など）が使えます。</p>
        <input type="file" id="wFile" accept="image/*" hidden>
      </div>`;
    for (const b of W.blocks) if (b.t === "chart") chartPreview(b);
    mountBoards(); // ★ v87
    growAll();
    update();
    placeTools();
    if (pendingFocus) { const f = pendingFocus; pendingFocus = null; focusAt(f.k, f.pos); }
  }
  function coverHtml() {
    const u = imgUrl(W.cover);
    if (!u) return `<button type="button" class="wa-cover-add" data-op="cover-pick" data-drop="cover">＋ 表紙の画像</button>`;
    return `<div class="wa-cover-img"><img src="${esc(u)}" alt="表紙の画像"><div class="wa-ops"><button type="button" data-op="cover-pick" data-drop="cover">入れ替える</button><button type="button" data-op="cover-remove" aria-label="表紙の画像を外す">✕</button></div></div>`;
  }
  function opsHtml(b, i) {
    const n = BLOCKS[b.t][0];
    return `<div class="wa-ops">${b.t === "img" && b.img ? `<button type="button" data-op="img-pick" data-drop="${esc(b.k)}">入れ替える</button>` : ""}<button type="button" data-op="up" aria-label="${n}を上へ"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-op="down" aria-label="${n}を下へ"${i === W.blocks.length - 1 ? " disabled" : ""}>↓</button><button type="button" data-op="del" aria-label="${n}を消す">✕</button></div>`;
  }
  function blockHtml(b, i) {
    const msg = `<span class="ed-err" data-err="${esc(b.k)}"></span><span class="ed-hint w-warn" data-warn="${esc(b.k)}"></span>`;
    const cc = isText(b) && b.c ? ` c-${b.c}` : "";
    if (b.t === "p") return `<div class="wb t-p${cc}" data-k="${esc(b.k)}"><textarea class="wa-t" data-f="text" rows="1" maxlength="${P_MAX}" placeholder="${W.blocks.length === 1 ? "ここに書く…（行の頭に「# 」で見出し）" : ""}" aria-label="文章">${esc(b.text)}</textarea>${msg}</div>`;
    if (b.t === "h") return `<div class="wb t-h${cc}" data-k="${esc(b.k)}"><textarea class="wa-t wa-h" data-f="text" rows="1" maxlength="${H_MAX}" placeholder="見出し" aria-label="見出し" enterkeyhint="next">${esc(b.text)}</textarea>${msg}</div>`;
    if (b.t === "quote") return `<div class="wb t-quote${cc}" data-k="${esc(b.k)}"><textarea class="wa-t wa-q" data-f="text" rows="1" maxlength="${QUOTE_MAX}" placeholder="引用" aria-label="引用">${esc(b.text)}</textarea>${msg}</div>`;
    if (b.t === "img") {
      const u = imgUrl(b.img);
      return `<figure class="wb t-img" data-k="${esc(b.k)}">${u ? `<img src="${esc(u)}" alt="">` : `<button type="button" class="w-drop" data-op="img-pick" data-drop="${esc(b.k)}">画像を選ぶ<small>またはここにドロップ。大きい画像は自動で小さくします</small></button>`}
        ${u ? `<input class="wa-cap" data-f="cap" maxlength="${CAP_MAX}" value="${esc(b.cap || "")}" placeholder="画像の説明（なくても大丈夫）" aria-label="画像の説明">` : ""}${opsHtml(b, i)}${msg}</figure>`;
    }
    if (b.t === "chart") return `<div class="wb t-chart" data-k="${esc(b.k)}"><input class="wa-cid" data-f="id" value="${esc(b.id || "")}" placeholder="譜面ID か、譜面のページの URL" spellcheck="false" autocomplete="off" aria-label="譜面ID"><div class="wchart"></div>${opsHtml(b, i)}${msg}</div>`;
    if (b.t === "notes") return `<div class="wb t-notes" data-k="${esc(b.k)}"><div class="wnotes">${window.CVNotes ? "" : `<p class="ed-err">ノーツの配置の画面を読み込めませんでした。ページを読み直してください。</p>`}</div><input class="wa-cap" data-f="cap" maxlength="${CAP_MAX}" value="${esc(b.cap || "")}" placeholder="配置の説明（なくても大丈夫）" aria-label="配置の説明">${opsHtml(b, i)}${msg}</div>`; // ★ v87
    return `<div class="wb t-hr" data-k="${esc(b.k)}"><hr class="ahr" aria-label="区切り線">${opsHtml(b, i)}</div>`;
  }
  function blocksHtml() { return W.blocks.map((b, i) => blockHtml(b, i)).join(""); }
  function curBlock() { return W.blocks.find((x) => x.k === cur) || null; }
  function toolsHtml() {
    const b = curBlock();
    const t = (id, label, icon, on = false, dis = false) => `<button type="button" data-tool="${id}"${on ? ' aria-pressed="true"' : ""}${dis ? " disabled" : ""}>${ticon(icon)}<span>${label}</span></button>`;
    const colorOn = isText(b) && b.c;
    let pop = "";
    if (menu === "color") {
      pop = `<div class="wa-pop" role="group" aria-label="色">${isText(b) ? `<span class="wa-pop-t">${b.t === "h" ? "見出しの左の線の色" : "文字の色"}</span>${COLORS.map(([id, n]) => `<button type="button" class="wa-sw${id ? ` c-${id}` : " none"}" data-color="${id}" aria-pressed="${(b.c || "") === id}" title="${n}"><i></i><span>${n}</span></button>`).join("")}` : `<span class="wa-pop-t">色を変える文章か見出しを選んでから押してください</span>`}</div>`;
    } else if (menu === "more") {
      const i = b ? W.blocks.indexOf(b) : -1;
      pop = `<div class="wa-pop" role="group" aria-label="その他">${b ? `<span class="wa-pop-t">${BLOCKS[b.t][0]}を</span>
        <button type="button" class="btn" data-more="up"${i <= 0 ? " disabled" : ""}>上へ</button><button type="button" class="btn" data-more="down"${i < 0 || i >= W.blocks.length - 1 ? " disabled" : ""}>下へ</button><button type="button" class="btn danger" data-more="del">消す</button>` : `<span class="wa-pop-t">動かす・消すブロックを選んでから押してください</span>`}</div>`;
    }
    return `${pop}<div class="wa-tbar">
      ${t("h", "見出し", "h", b?.t === "h")}${t("img", "画像", "img")}${t("chart", "譜面", "chart")}${t("notes", "配置", "notes")}${t("quote", "引用", "quote", b?.t === "quote")}${t("hr", "区切り", "hr")}
      <button type="button" data-tool="color"${menu === "color" ? ' aria-expanded="true"' : ' aria-expanded="false"'} class="${colorOn ? `c-${b.c}` : ""}">${ticon("color")}<span>色</span></button>
      ${t("bold", "太字", "bold")}
      ${undo ? t("undo", "戻す", "undo") : ""}
      <button type="button" data-tool="more" aria-expanded="${menu === "more"}">${ticon("more")}<span>その他</span></button></div>`;
  }
  function updateTools() { const el = view.querySelector("#wTools"); if (el) el.innerHTML = toolsHtml(); }
  // 入力欄の高さを中身に合わせる
  function grow(el) { if (!el || el.tagName !== "TEXTAREA") return; el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }
  function growAll() { for (const el of view.querySelectorAll(".wa-t, .wa-title, .wa-lead")) grow(el); }
  // 道具をキーボードのすぐ上に置く（スマホでキーボードが出ている時）
  function placeTools() {
    const el = view?.querySelector("#wTools");
    if (!el) return;
    const vv = window.visualViewport;
    const off = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    el.style.setProperty("--kb", `${off}px`);
  }
  window.visualViewport?.addEventListener("resize", placeTools);
  window.visualViewport?.addEventListener("scroll", placeTools);
  function fieldOf(k) { return view.querySelector(`.wb[data-k="${CSS.escape(k)}"] [data-f]`); }
  function focusAt(k, pos) {
    const el = fieldOf(k);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: "nearest" });
    if (el.setSelectionRange && pos != null) { const p = pos < 0 ? el.value.length : Math.min(pos, el.value.length); try { el.setSelectionRange(p, p); } catch {} }
    cur = k; sel = { k, start: el.selectionStart ?? null, end: el.selectionEnd ?? null };
    updateTools();
  }
  function rerenderBlocks(focus) {
    view.querySelector("#wBlocks").innerHTML = blocksHtml();
    for (const b of W.blocks) if (b.t === "chart") chartPreview(b);
    mountBoards(); // ★ v87
    growAll();
    updateTools();
    update();
    if (focus) focusAt(focus.k, focus.pos);
  }
  const room = (n = 1) => { if (W.blocks.length + n > BLOCK_MAX) { X.toast(`ブロックは ${BLOCK_MAX}個までです`); return false; } return true; };
  // 今書いている所（カーソルの位置）に、新しいブロックを入れる。文章の途中なら、そこで2つに分ける
  function insertHere(nb) {
    const b = W.blocks.find((x) => x.k === sel.k) || curBlock();
    const i = b ? W.blocks.indexOf(b) : -1;
    if (i < 0) { W.blocks.push(nb); }
    else if (isText(b) && sel.k === b.k && sel.start != null && sel.start > 0 && sel.start < b.text.length) {
      const after = b.text.slice(sel.start).replace(/^\n+/, "");
      b.text = b.text.slice(0, sel.start).replace(/\n+$/, "");
      const rest = { k: uid(), t: b.t === "h" ? "p" : b.t, text: after, ...(b.t !== "h" && b.c ? { c: b.c } : {}) };
      W.blocks.splice(i + 1, 0, nb, rest);
    } else if (isText(b) && sel.k === b.k && sel.start === 0 && b.text) W.blocks.splice(i, 0, nb);
    else if (b.t === "p" && !b.text.trim()) W.blocks.splice(i, 1, nb);
    else W.blocks.splice(i + 1, 0, nb);
    // 画像・譜面・区切り線の後ろには、続きを書ける文章を置いておく
    const j = W.blocks.indexOf(nb);
    if (!isText(nb) && !isText(W.blocks[j + 1]) && W.blocks.length < BLOCK_MAX) W.blocks.splice(j + 1, 0, { k: uid(), t: "p", text: "" });
    return nb;
  }
  // 文章・見出し・引用を切り替える（見出しは1行なので、2行目からは次の文章にする）
  function toggleType(b, to) {
    if (!isText(b)) return;
    const next = b.t === to ? "p" : to;
    let extra = null;
    if (next === "h") {
      const lines = b.text.split("\n");
      b.text = lines[0].slice(0, H_MAX);
      const rest = lines.slice(1).join("\n").trim();
      if (rest && W.blocks.length < BLOCK_MAX) extra = { k: uid(), t: "p", text: rest, ...(b.c ? { c: b.c } : {}) };
    } else b.text = b.text.slice(0, TEXT_MAX[next]);
    b.t = next;
    if (extra) W.blocks.splice(W.blocks.indexOf(b) + 1, 0, extra);
  }
  function delBlock(b) {
    const i = W.blocks.indexOf(b);
    if (i < 0) return;
    undo = { block: b, index: i };
    W.blocks.splice(i, 1);
    if (!W.blocks.length) W.blocks.push({ k: uid(), t: "p", text: "" });
    const near = W.blocks.slice(0, i).reverse().find(isText) || W.blocks.slice(i).find(isText);
    cur = near?.k || null;
    rerenderBlocks(near ? { k: near.k, pos: -1 } : null);
    X.toast(`${BLOCKS[b.t][0]}を消しました（道具の「戻す」で戻せます）`);
    changed();
  }
  function moveBlock(b, dir) {
    const i = W.blocks.indexOf(b), j = i + dir;
    if (i < 0 || j < 0 || j >= W.blocks.length) return;
    [W.blocks[i], W.blocks[j]] = [W.blocks[j], W.blocks[i]];
    rerenderBlocks(isText(b) ? { k: b.k, pos: sel.k === b.k ? sel.start : -1 } : null);
    if (!isText(b)) { cur = b.k; updateTools(); view.querySelector(`.wb[data-k="${CSS.escape(b.k)}"]`)?.scrollIntoView({ block: "nearest" }); }
    changed();
  }
  function chartPreview(b) {
    const box = view.querySelector(`.wb[data-k="${CSS.escape(b.k)}"] .wchart`);
    if (!box) return;
    const id = chartIdOf(b.id);
    const c = id && X.chartById.get(id);
    box.innerHTML = c ? X.rowHtml(c) : "";
  }
  // ★ v87 追加: ノーツの配置の画面を入れる（ブロックを作り直した時も、ここで入れ直す）。変えるとすぐ下書きに残す
  function mountBoards() {
    for (const bd of boards.values()) bd.destroy();
    boards.clear();
    if (!window.CVNotes) return;
    for (const b of W.blocks) if (b.t === "notes") mountBoard(b);
  }
  function mountBoard(b) {
    boards.get(b.k)?.destroy();
    boards.delete(b.k);
    const host = view.querySelector(`.wb[data-k="${CSS.escape(b.k)}"] .wnotes`);
    if (!host || !window.CVNotes) return;
    if (!boardUi.has(b.k)) boardUi.set(b.k, {});
    boards.set(b.k, window.CVNotes.create(host, b, {
      edit: true, ui: boardUi.get(b.k), toast: X.toast,
      onChange: (d) => {
        Object.assign(b, { m: d.m, div: d.div, bpm: d.bpm, z: d.z, move: d.move, err: d.err, jv: d.jv, notes: d.notes });
        if (d.cfg) b.cfg = d.cfg; else delete b.cfg; // ★ v88: 詳細
        changed();
      },
      copyCfg: (cfg) => copyNotesCfg(b, cfg) // ★ v88: 詳細の「この記事のほかの配置にも同じ詳細を使う」
    }));
  }
  // ★ v88: 1つの配置の詳細（cfg）を、この記事のほかの配置にも使う。写した数を返す
  function copyNotesCfg(src, cfg) {
    let n = 0;
    for (const b of W.blocks) {
      if (b.t !== "notes" || b === src) continue;
      if (cfg) b.cfg = JSON.parse(JSON.stringify(cfg)); else delete b.cfg;
      mountBoard(b);
      n++;
    }
    if (n) changed();
    return n;
  }
  function doneHtml() {
    return `<div class="ed-done" id="wDone" role="status"><b>ファイルに保存しました：<span>${esc(lastFile)}</span></b>
      <p>Discord で <code>/article</code> を開き、file にこのファイルを添付して送ってください。中身の確認が出るので、「${W.id ? "書き換える" : "載せる"}」を押すと「記事」に載ります（サイトに出るまで少し時間がかかります）。</p></div>`;
  }
  function update() {
    const all = check();
    const { warns, size } = all;
    // ★ v79: 「タイトルが無い」「本文が無い」は、書き始めたばかりの時は出さない（保存を押した後・書いた後に出す）
    const errs = tried ? all.errs : all.errs.filter((e) => e.k !== "title" && e.k !== "blocks");
    const by = new Map(); for (const e of errs) if (!by.has(e.k)) by.set(e.k, e.m);
    for (const el of view.querySelectorAll("[data-err]")) el.textContent = by.get(el.dataset.err) || "";
    const wb = new Map(warns.map((w) => [w.k, w.m]));
    for (const el of view.querySelectorAll("[data-warn]")) el.textContent = wb.get(el.dataset.warn) || "";
    view.querySelector("#wTitle")?.classList.toggle("ed-bad", by.has("title"));
    const chars = W.title.length + W.lead.length + W.blocks.reduce((n, b) => n + (b.text || "").length + (b.cap || "").length, 0);
    const st = view.querySelector("#wStatus");
    if (st) {
      st.textContent = `文字 ${X.fmt(chars)}・画像 ${usedKeys().size} / ${IMAGE_MAX}${errs.length ? `・直す所 ${errs.length}か所` : ""}`;
      st.title = `ファイル 約${kb(size)}`;
      st.classList.toggle("bad", errs.length > 0);
    }
  }
  function changed() { lastFile = null; view.querySelector("#wDone")?.remove(); update(); keep(); }

  // ---------- 見え方を確かめる（記事のページと同じ形） ----------
  function renderPreview() {
    const a = W.src === "site" && W.id ? X.articleById.get(W.id) : null;
    const f = buildFile();
    const cover = imgUrl(f.cover);
    const blocks = f.blocks.map((b) => (b.t === "img" ? { ...b, w: W.images[b.img]?.w, h: W.images[b.img]?.h } : b));
    view.innerHTML = `
      <div class="w-pv-bar"><button type="button" class="btn primary" id="wBack">書く画面に戻る</button></div><!-- ★ v83: 説明の文を外した -->
      <div class="art w-pv"><article class="k-${f.kind}"${X.kst(f.kind)}>
        ${cover ? `<div class="hero"><img src="${esc(cover)}" alt=""></div>` : `<div class="hero none" aria-hidden="true"></div>`}
        <header class="hero-sheet"><span class="kmark">${esc(X.ART_KINDS[f.kind])}</span><h2>${esc(f.title || "（タイトルなし）")}</h2>${f.lead ? `<p class="lead">${esc(f.lead)}</p>` : ""}
          <div class="byline">${a ? `${X.avatarHtml(a.a)}<span class="who">${esc(X.userName(a.a))}</span>` : `<span class="who">（あなたの名前）</span>`}<span class="d">${esc(X.artDate(new Date().toISOString()))}</span></div></header>
        <div class="b-art no-toc"><div class="art-body">${X.articleBlocksHtml(blocks, (b) => imgUrl(b.img))}</div></div>
      </article></div>`;
    X.mountNotes?.(view.querySelector(".w-pv .art-body"), blocks); // ★ v87: ノーツの配置（読む人と同じ見え方）
  }

  // ---------- 操作（★ v79 作り直し） ----------
  function rememberSel(el) {
    const blk = el?.closest?.(".wb");
    if (!blk) return;
    cur = blk.dataset.k;
    sel = { k: blk.dataset.k, start: el.selectionStart ?? null, end: el.selectionEnd ?? null };
  }
  function tool(name) {
    let b = curBlock();
    if (name === "color" || name === "more") { menu = menu === name ? null : name; return updateTools(); }
    menu = null;
    if (name === "undo") {
      if (!undo) return updateTools();
      W.blocks.splice(Math.min(undo.index, W.blocks.length), 0, undo.block);
      const k = undo.block.k; undo = null;
      rerenderBlocks(isText(W.blocks.find((x) => x.k === k)) ? { k, pos: -1 } : null);
      return changed();
    }
    if (name === "h" || name === "quote") {
      if (!isText(b)) { // 文章を選んでいない時は、最後に新しく足す
        if (!room()) return updateTools();
        b = insertHere({ k: uid(), t: name, text: "" });
        rerenderBlocks({ k: b.k, pos: 0 });
        return changed();
      }
      const pos = sel.k === b.k ? sel.start : -1;
      toggleType(b, name);
      rerenderBlocks({ k: b.k, pos: pos == null ? -1 : Math.min(pos, b.text.length) });
      return changed();
    }
    if (name === "img" || name === "chart" || name === "hr" || name === "notes") { // ★ v87: ノーツの配置
      if (!room(3)) return updateTools();
      if (name === "notes" && !window.CVNotes) { X.toast("ノーツの配置の画面を読み込めませんでした。ページを読み直してください"); return updateTools(); }
      const nb = insertHere({ k: uid(), t: name, ...(name === "img" ? { img: null, cap: "" } : name === "chart" ? { id: "" } : name === "notes" ? { ...notesData({}), cap: "" } : {}) });
      cur = nb.k;
      if (name === "hr") { const next = W.blocks[W.blocks.indexOf(nb) + 1]; rerenderBlocks(next && isText(next) ? { k: next.k, pos: 0 } : null); }
      else rerenderBlocks(name === "chart" ? { k: nb.k, pos: 0 } : null);
      if (name === "notes") { if (document.activeElement && view.contains(document.activeElement)) document.activeElement.blur(); view.querySelector(`.wb[data-k="${CSS.escape(nb.k)}"]`)?.scrollIntoView({ block: "nearest" }); }
      changed();
      if (name === "img") pickImage(nb.k);
      return;
    }
    if (name === "bold") {
      if (!isText(b) || b.t === "h") { X.toast("太字にする文章を選んでから押してください"); return updateTools(); }
      const el = fieldOf(b.k);
      const s = sel.k === b.k && sel.start != null ? sel.start : el.value.length, e = sel.k === b.k && sel.end != null ? sel.end : s;
      const v = el.value;
      const add = v.slice(s, e);
      const nv = `${v.slice(0, s)}**${add}**${v.slice(e)}`;
      if (nv.length > TEXT_MAX[b.t]) { X.toast("文字が多すぎて太字にできません"); return; }
      el.value = nv; b.text = nv; grow(el);
      el.focus({ preventScroll: true });
      const p0 = s + 2, p1 = s + 2 + add.length;
      el.setSelectionRange(p0, p1);
      sel = { k: b.k, start: p0, end: p1 };
      updateTools();
      return changed();
    }
  }
  function onTextInput(el, b) {
    const v = el.value;
    if (b.t === "p" && sel.k === b.k) {
      // 行の頭の書き方で、見出し・引用・区切り線にする
      let m;
      if ((m = v.match(/^[#＃]{1,3}[ 　]/))) {
        b.text = v.slice(m[0].length); toggleType(b, "h");
        rerenderBlocks({ k: b.k, pos: -1 }); return changed();
      }
      if ((m = v.match(/^[>＞][ 　]/))) {
        b.text = v.slice(m[0].length).slice(0, QUOTE_MAX); b.t = "quote";
        rerenderBlocks({ k: b.k, pos: -1 }); return changed();
      }
      if (/^(-{3,}|ー{3,}|—{3,}|―{3,})\n$/.test(v) && room(2)) {
        b.t = "hr"; delete b.text; delete b.c;
        const np = { k: uid(), t: "p", text: "" };
        W.blocks.splice(W.blocks.indexOf(b) + 1, 0, np);
        rerenderBlocks({ k: np.k, pos: 0 }); return changed();
      }
    }
    if (b.t === "h" && v.includes("\n")) { // 貼り付けなどで改行が入った時は、2行目から次の文章へ
      const [first, ...rest] = v.split("\n");
      b.text = first.slice(0, H_MAX);
      const np = { k: uid(), t: "p", text: rest.join("\n").trim() };
      if (W.blocks.length < BLOCK_MAX) W.blocks.splice(W.blocks.indexOf(b) + 1, 0, np);
      rerenderBlocks({ k: np.k, pos: 0 }); return changed();
    }
    b.text = v.slice(0, TEXT_MAX[b.t]);
    grow(el);
    changed();
  }
  function onTextKey(e, el, b) {
    if (e.isComposing || e.keyCode === 229) return;
    const i = W.blocks.indexOf(b);
    if (e.key === "Enter" && !e.shiftKey && b.t === "h") { // 見出しで改行すると、次の文章へ
      e.preventDefault();
      if (!room()) return;
      const s = el.selectionStart, t = el.selectionEnd;
      const after = el.value.slice(t);
      b.text = el.value.slice(0, s);
      const np = { k: uid(), t: "p", text: after };
      W.blocks.splice(i + 1, 0, np);
      rerenderBlocks({ k: np.k, pos: 0 });
      return changed();
    }
    if (e.key === "Backspace" && el.selectionStart === 0 && el.selectionEnd === 0) {
      if (b.t !== "p") { // 見出し・引用の頭で戻すと、ふつうの文章に戻る
        e.preventDefault();
        b.t = "p"; b.text = b.text.slice(0, P_MAX);
        rerenderBlocks({ k: b.k, pos: 0 });
        return changed();
      }
      const prev = W.blocks[i - 1];
      if (!b.text && W.blocks.length > 1) { // 空の文章は消して、前の所へ
        e.preventDefault();
        W.blocks.splice(i, 1);
        const to = W.blocks.slice(0, i).reverse().find(isText) || W.blocks.find(isText);
        rerenderBlocks(to ? { k: to.k, pos: -1 } : null);
        return changed();
      }
      if (prev && prev.t === "p" && prev.text.length + 1 + b.text.length <= P_MAX) { // 前の文章とつなげる
        e.preventDefault();
        const pos = prev.text.length + (prev.text ? 1 : 0);
        prev.text = prev.text ? `${prev.text}\n${b.text}` : b.text;
        W.blocks.splice(i, 1);
        rerenderBlocks({ k: prev.k, pos });
        return changed();
      }
    }
  }
  function bind() {
    if (view.dataset.bound) return;
    view.dataset.bound = "1";
    // 道具のボタンを押してもキーボードを閉じない（入力欄からフォーカスを外さない）
    view.addEventListener("pointerdown", (e) => { if (e.target.closest("#wTools button")) e.preventDefault(); });
    view.addEventListener("mousedown", (e) => { if (e.target.closest("#wTools button")) e.preventDefault(); });
    view.addEventListener("focusin", (e) => {
      if (!W || mode !== "edit") return;
      const el = e.target;
      if (el.closest?.(".wb")) { const was = cur; rememberSel(el); if (was !== cur) updateTools(); } // メニューは開いたまま、選んだ所に合わせる
    });
    document.addEventListener("selectionchange", () => {
      if (!W || mode !== "edit" || !view?.isConnected) return;
      const el = document.activeElement;
      if (el && view.contains(el) && el.matches?.(".wb [data-f]")) rememberSel(el);
    });
    view.addEventListener("input", (e) => {
      if (!W || mode !== "edit") return;
      const el = e.target;
      if (el.id === "wTitle" || el.id === "wLead") {
        if (el.value.includes("\n")) el.value = el.value.replace(/\n+/g, " ");
        if (el.id === "wTitle") W.title = el.value.slice(0, TITLE_MAX); else W.lead = el.value.slice(0, LEAD_MAX);
        grow(el);
        return changed();
      }
      const blk = el.closest(".wb");
      const b = blk && W.blocks.find((x) => x.k === blk.dataset.k);
      if (!b || !el.dataset.f) return;
      rememberSel(el);
      if (el.dataset.f === "text" && isText(b)) return onTextInput(el, b);
      b[el.dataset.f] = el.value;
      if (b.t === "chart") chartPreview(b);
      changed();
    });
    view.addEventListener("keydown", (e) => {
      if (!W || mode !== "edit") return;
      const el = e.target;
      if ((el.id === "wTitle" || el.id === "wLead") && e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (el.id === "wTitle") view.querySelector("#wLead")?.focus();
        else { const f = W.blocks.find(isText); if (f) focusAt(f.k, 0); }
        return;
      }
      if (e.key === "Escape" && menu) { menu = null; updateTools(); return; }
      const blk = el.closest?.(".wb");
      const b = blk && W.blocks.find((x) => x.k === blk.dataset.k);
      if (b && isText(b) && el.dataset.f === "text") onTextKey(e, el, b);
    });
    view.addEventListener("change", (e) => {
      if (!W) return;
      if (e.target.name === "wKind") {
        W.kind = e.target.value;
        const p = view.querySelector("#wPaper"); // 見出しの線の色（いつもの色）はタグの色
        if (p) { p.className = `wa-paper k-${W.kind}`; p.style.setProperty("--kc", X.ART_COLORS[W.kind] || ""); }
        return changed();
      }
      if (e.target.id === "wFile" && e.target.files[0] && pickTarget) putImage(pickTarget, e.target.files[0]);
      if (e.target.id === "wOpenFile" && e.target.files[0]) { // ★ v78
        if (hasContent(W) && !confirm("今の下書きを消して、このファイルを開きますか？（保存したファイルはそのまま残ります）")) return;
        fromFile(e.target.files[0]);
      }
    });
    // 画像の貼り付け
    view.addEventListener("paste", (e) => {
      if (!W || mode !== "edit") return;
      const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type));
      if (!f || !e.target.closest?.("#wPaper")) return;
      e.preventDefault();
      if (!room(2)) return;
      if (e.target.closest(".wb")) rememberSel(e.target);
      const nb = insertHere({ k: uid(), t: "img", img: null, cap: "" });
      rerenderBlocks();
      changed();
      putImage(nb.k, f);
    });
    view.addEventListener("click", (e) => {
      if (!W) return;
      if (mode === "preview") {
        if (e.target.closest("#wBack")) { mode = "edit"; renderEditor(); window.scrollTo({ top: 0 }); return; }
        if (e.target.closest(".card, a[data-go]")) { e.preventDefault(); e.stopPropagation(); } // 見え方の中の譜面・リンクでは移動しない
        return;
      }
      if (e.target.closest(".wchart") && !e.target.closest("[data-copy]")) { e.preventDefault(); e.stopPropagation(); return; } // 譜面の見本を押しても移動しない
      const t = e.target.closest("button");
      if (!t) return;
      if (t.id === "wTail") { // 紙の下の余白：最後の文章の続きへ（無ければ新しく文章を足す）
        const last = W.blocks[W.blocks.length - 1];
        if (last && last.t === "p") return focusAt(last.k, -1);
        if (!room()) return;
        const np = { k: uid(), t: "p", text: "" };
        W.blocks.push(np);
        rerenderBlocks({ k: np.k, pos: 0 });
        return changed();
      }
      if (t.id === "wPreview") { menu = null; mode = "preview"; renderPreview(); window.scrollTo({ top: 0 }); return; }
      if (t.id === "wSave") return save();
      // ★ v78: 「始め方を変える」
      if (t.id === "wNew") {
        if (hasContent(W) && !confirm("今の下書きを消して、新しく書きますか？（保存したファイルはそのまま残ります）")) return;
        return begin(blank());
      }
      if (t.id === "wOpen") { const fi = view.querySelector("#wOpenFile"); fi.value = ""; fi.click(); return; }
      if (t.dataset.tool) return tool(t.dataset.tool);
      if (t.dataset.color != null) {
        const b = curBlock();
        if (!isText(b)) return;
        if (t.dataset.color) b.c = t.dataset.color; else delete b.c;
        menu = null;
        rerenderBlocks({ k: b.k, pos: sel.k === b.k ? sel.start : -1 });
        return changed();
      }
      if (t.dataset.more) {
        const b = curBlock();
        menu = null;
        if (!b) return updateTools();
        if (t.dataset.more === "del") return delBlock(b);
        return moveBlock(b, t.dataset.more === "up" ? -1 : 1);
      }
      const op = t.dataset.op;
      if (!op) return;
      if (op === "cover-pick") return pickImage("cover");
      if (op === "cover-remove") { W.cover = null; view.querySelector("#wCover").innerHTML = coverHtml(); return changed(); }
      const blk = t.closest(".wb");
      const b = blk && W.blocks.find((x) => x.k === blk.dataset.k);
      if (!b) return;
      cur = b.k;
      if (op === "img-pick") return pickImage(b.k);
      if (op === "up" || op === "down") return moveBlock(b, op === "up" ? -1 : 1);
      if (op === "del") return delBlock(b);
    });
    // 画像のドロップ（表紙・画像のブロック・紙のどこか）
    view.addEventListener("dragover", (e) => { if (!W || mode !== "edit" || !e.target.closest?.("#wPaper, [data-drop]")) return; e.preventDefault(); e.target.closest?.("[data-drop]")?.classList.add("over"); });
    view.addEventListener("dragleave", (e) => { e.target.closest?.("[data-drop]")?.classList.remove("over"); });
    view.addEventListener("drop", (e) => {
      if (!W || mode !== "edit") return;
      const f = [...(e.dataTransfer?.files || [])].find((x) => /^image\//.test(x.type));
      const d = e.target.closest?.("[data-drop]");
      if (!f || (!d && !e.target.closest?.("#wPaper"))) return;
      e.preventDefault(); e.stopPropagation();
      d?.classList.remove("over");
      if (d) return putImage(d.dataset.drop, f);
      if (!room(2)) return;
      const nb = insertHere({ k: uid(), t: "img", img: null, cap: "" });
      rerenderBlocks(); changed();
      putImage(nb.k, f);
    });
  }

  function save() {
    const { errs } = check();
    tried = true;
    if (errs.length) {
      update();
      const first = errs[0];
      const target = first.k === "title" ? view.querySelector("#wTitle") : first.k === "blocks" || first.k === "size" ? view.querySelector("#wStatus") : view.querySelector(`.wb[data-k="${CSS.escape(first.k)}"]`);
      target?.scrollIntoView({ block: "center" });
      if (first.k === "size") X.toast(first.m);
      return;
    }
    const f = buildFile();
    const now = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    const name = `article-${W.id || "new"}-${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}.json`;
    const blob = new Blob([JSON.stringify(f)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    lastFile = name;
    keepNow();
    view.querySelector("#wDone")?.remove();
    view.querySelector("#wTools").insertAdjacentHTML("afterend", doneHtml());
    view.querySelector("#wDone").scrollIntoView({ block: "nearest" });
  }

  // ---------- 入口（app.js から呼ぶ） ----------
  async function render(v, ctx, id) {
    X = ctx; view = v;
    bind();
    document.title = "記事を書く｜Chart Viewer";
    if (!started) {
      started = true;
      view.innerHTML = `<div class="loading">読み込み中…</div>`;
      try { await X.loadNotes?.(); } catch {} // ★ v87: ノーツの配置の画面（読めなくても、ほかのブロックは書ける）
      try { saved = await idb.get(); } catch { saved = null; }
      if (saved && (!Array.isArray(saved.blocks) || typeof saved.images !== "object")) saved = null;
    }
    if (view.hidden) return;
    // ★ v78 変更: 始め方を選ぶ画面を出さずに、すぐ書く画面にする
    const a = id && X.articleById.get(id);
    if (a && (!W || W.id !== id)) { // 記事のページの「この記事を直す」から来た時
      const cur = W || saved;
      if (cur && cur.id !== id && hasContent(cur) && !confirm(`このブラウザに残っている下書き「${cur.title || "タイトルなし"}」を消して、「${a.t}」を直しますか？`)) {
        if (!W) return begin(cur);
        return renderEditor();
      }
      return fromSite(a);
    }
    if (W) return renderEditor();
    if (saved) { const s = saved; saved = null; return begin(s); }
    begin(blank());
  }
  window.CVWrite = { render, _state: () => W };
})();
