// 譜面ビューア
//   ・Bot が公開しているサイトでは data/charts.json を自動で読み込み、譜面ごと（c/譜面ID/）・人ごと（u/URL名/）のページを持つ
//   ・データファイルを手で開く使い方もできる
(() => {
  "use strict";
  const FORMAT = "prsk-chart-data";
  const PAGE = 60;
  const DIFFS = ["Expert", "Master", "Append"];
  const DIFF_COLOR = { Expert: "var(--d-expert)", Master: "var(--d-master)", Append: "var(--d-append)" };
  const OTHER = "__other"; // 曲リストに無い曲・難易度

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("ja-JP");
  const norm = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();

  const root = document.documentElement;
  const BASE = root.dataset.base || "./";
  const ROOT_URL = new URL(BASE, location.href);
  // ★ 追加: 最初からページにあるリンク（「譜面画像を作る」など）は、サイトの一番上からの場所にしておく
  //   （譜面のページなどに移った後でも、正しいページを指すように）
  for (const a of document.querySelectorAll("a[href]")) {
    const h = a.getAttribute("href");
    if (h && !/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(h)) a.href = new URL(h, location.href).href;
  }
  let INITIAL_ROUTE = null;
  try { INITIAL_ROUTE = JSON.parse(root.dataset.route || "null"); } catch {}
  let SITE = false; // サイトのデータを自動で読み込めた時 true

  // ---------- 状態 ----------
  let D = null;
  let charts = [];
  let chartById = new Map();
  let songIndex = new Map();
  let songStats = [];
  let userStats = new Map();
  const state = { q: "", song: "", diffs: new Set(), lvMin: "", lvMax: "", user: "", sort: "new", shown: PAGE, tab: "charts" };
  let userPageSort = "new";
  const daily = { diff: "", shown: PAGE, rank: new Map(), list: [] }; // ★ 追加: デイリーランキング
  const total = { diff: "", shown: PAGE, list: [] }; // ★ v91 追加: 総合ランキング（/chart の総合と同じ）
  const arc = { cat: "", diff: "", shown: PAGE, list: [], cats: [] }; // ★ v99 追加: 譜面保管所
  // ★ v91 追加: 上のタブ（ランキング・その他）の中の切り替え。最後に見ていた物を覚える
  const TAB_GROUP = { daily: "rank", total: "rank", songs: "more", users: "more", border: "more", bpm: "more" }; // ★ v92: BPM変換
  const subTab = { rank: "daily", more: "bpm" }; // ★ v93: その他は一番左の「BPM変換」から
  let articles = []; // ★ v72 追加: 記事（読みもの）。新しい順
  let articleById = new Map();
  // ★ v73 追加: 記事がテスト中（html に data-art-test がある）の時は、テスト用の URL（?artkey=鍵）を開いたブラウザでだけ記事を出す
  //   鍵はこのブラウザに覚えておく（?artkey=off で忘れる）。鍵が無い・違う時は、記事の入口を出さず、記事のページも「見つかりません」にする
  const ART_KEY_RE = /^[a-z0-9]{20}$/;
  const ART_KEY_STORE = "cv-artkey";
  let artKey = null;
  let ART_OFF = false; // 記事を出さない
  let ART_PREVIEW = false; // テスト中の記事を出している
  let ART_MISSING = false; // ★ v74: 鍵はあるが、テスト中の記事のデータがまだサイトに無い（公開を待っている・鍵を作り直した）
  try {
    const sp = new URLSearchParams(location.search);
    if (sp.has("artkey")) {
      const q = sp.get("artkey") || "";
      if (ART_KEY_RE.test(q)) localStorage.setItem(ART_KEY_STORE, q);
      else if (q === "off") localStorage.removeItem(ART_KEY_STORE);
      const u = new URL(location.href);
      u.searchParams.delete("artkey");
      history.replaceState(history.state, "", u);
    }
    const k = localStorage.getItem(ART_KEY_STORE) || "";
    artKey = ART_KEY_RE.test(k) ? k : null;
  } catch {}
  if (root.dataset.artTest && artKey) root.dataset.artPreview = "1";
  // ★ v100 追加: 譜面保管所が非公開（charts.json の arcTest）の時は、テスト用の URL（記事と同じ鍵）を開いたブラウザでだけ出す
  let ARC_OFF = false, ARC_PREVIEW = false;
  async function loadTestArchive(data) {
    if (!artKey) { ARC_OFF = true; return null; }
    ARC_PREVIEW = true;
    try {
      const res = await fetch(BASE + `data/xp/${artKey}.json`, { cache: "no-cache" });
      const j = res.ok ? await res.json() : null;
      if (j && j.archive && typeof j.archive === "object") return j.archive;
    } catch {}
    return null; // まだ1つも入っていない・反映を待っている
  }
  async function loadTestArticles(data) {
    if (artKey) {
      try {
        const res = await fetch(BASE + `data/ap/${artKey}.json`, { cache: "no-cache" });
        const j = res.ok ? await res.json() : null;
        if (j && Array.isArray(j.articles)) { ART_PREVIEW = true; if (data && Array.isArray(j.artKinds)) data.artKinds = j.artKinds; return j.articles; }
      } catch {}
      // ★ v74 変更: データがまだ無くても鍵は忘れない（テスト用の URL を、サイトに反映される前に開いた時に、鍵を消して見えなくなっていた）
      //   記事は出せないが、記事を書くページなどの入口は出す
      ART_PREVIEW = true;
      ART_MISSING = true;
      return [];
    }
    ART_OFF = true;
    delete root.dataset.artPreview;
    return [];
  }
  function showTestBar() {
    if (!ART_PREVIEW && ARC_PREVIEW && !document.getElementById("artTestBar")) { // ★ v100: 譜面保管所だけ非公開の時
      const bar = document.createElement("div");
      bar.id = "artTestBar";
      bar.className = "art-test-bar";
      bar.innerHTML = `<span>譜面保管所は非公開です。このブラウザでだけ、譜面保管所が見えています。</span><button type="button">このブラウザでの表示をやめる</button>`;
      bar.querySelector("button").addEventListener("click", () => { try { localStorage.removeItem(ART_KEY_STORE); } catch {} location.reload(); });
      document.querySelector("header.top")?.after(bar);
      return;
    }
    if (!ART_PREVIEW || document.getElementById("artTestBar")) return;
    const bar = document.createElement("div");
    bar.id = "artTestBar";
    bar.className = "art-test-bar";
    bar.innerHTML = ART_MISSING // ★ v74: データがまだ無い時
      ? `<span>記事はテスト中です。</span><span class="art-test-miss">テスト中の記事のデータが、まだサイトにありません。反映されるまで少し待って読み直すか、/managearticle で出るテスト用の URL を開き直してください。</span><button type="button">このブラウザでの表示をやめる</button>`
      : `<span>記事はテスト中です。このブラウザでだけ、記事が見えています。</span><button type="button">このブラウザでの表示をやめる</button>`;
    bar.querySelector("button").addEventListener("click", () => {
      try { localStorage.removeItem(ART_KEY_STORE); } catch {}
      location.reload();
    });
    document.querySelector("header.top")?.after(bar);
  }

  // ---------- 明暗 ----------
  try { const t = localStorage.getItem("cv-theme"); if (t === "light" || t === "dark") root.dataset.theme = t; } catch {}
  $("themeBtn").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("cv-theme", root.dataset.theme); } catch {}
  });

  // ---------- 前回のデータ（手で開いた時だけ。このブラウザの中に保存） ----------
  const idb = {
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open("chart-viewer", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("data");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },
    async get() {
      const db = await this.open();
      return new Promise((res) => { const t = db.transaction("data").objectStore("data").get("last"); t.onsuccess = () => res(t.result || null); t.onerror = () => res(null); });
    },
    async set(v) {
      const db = await this.open();
      return new Promise((res) => { const t = db.transaction("data", "readwrite"); t.objectStore("data").put(v, "last"); t.oncomplete = () => res(); t.onerror = () => res(); });
    }
  };

  // ---------- 読み込み ----------
  const valid = (d) => d && d.format === FORMAT && Array.isArray(d.charts);
  async function readFile(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream === "undefined") throw new Error("このブラウザは .gz ファイルを開けません。最新のブラウザで開いてください。");
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      text = await new Response(stream).text();
    } else {
      text = new TextDecoder("utf-8").decode(buf);
    }
    let data;
    try { data = JSON.parse(text); } catch { throw new Error("ファイルを読み取れませんでした。譜面データのファイルか確認してください。"); }
    if (!valid(data)) throw new Error("譜面データのファイルではありません。");
    return data;
  }
  async function loadFile(file) {
    $("err").hidden = true;
    try {
      const data = await readFile(file);
      setData(data);
      idb.set(data).catch(() => {});
      render({ type: "home" });
      toast(`譜面 ${fmt(data.charts.length)}件を読み込みました`);
    } catch (e) {
      showEmpty(e.message || String(e));
    }
  }
  function showEmpty(msg) {
    $("loadingView").hidden = true;
    $("emptyView").hidden = false;
    $("dataView").hidden = true;
    $("openFile").hidden = false;
    $("meta").textContent = "データはまだ読み込まれていません";
    if (msg) { $("err").textContent = msg; $("err").hidden = false; }
  }

  const fileInput = $("fileInput");
  const pick = () => { fileInput.value = ""; fileInput.click(); };
  $("openFile").addEventListener("click", pick);
  $("openFile2").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files[0]) loadFile(fileInput.files[0]); });
  const drop = $("drop");
  ["dragenter", "dragover"].forEach((ev) => document.addEventListener(ev, (e) => { if (SITE) return; e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => document.addEventListener(ev, (e) => { if (SITE) return; e.preventDefault(); if (ev === "drop" || e.target === document.documentElement) drop.classList.remove("over"); }));
  document.addEventListener("drop", (e) => { if (SITE) return; const f = e.dataTransfer?.files?.[0]; if (f) loadFile(f); });

  // ---------- データを整える ----------
  const user = (key) => (key && D.users ? D.users[key] : null);
  function userName(key) {
    const u = user(key);
    if (!key) return "匿名";
    return (u && u.name) || "匿名";
  }
  // ★ v101: 曲レベルの「+」（c.lp）。譜面定数の無い 32+ は 32.5 として並べる・絞り込む
  // ★ v104: 譜面定数には「+」を付けない（32+ の譜面も 32.0〜32.9。32.5〜 が 32+ のつもり）
  const lvValue = (c) => (c.lv != null ? c.lv : (c.level != null && c.lp ? Number(c.level) + 0.5 : c.level));
  const lvText = (c) => (c.lv != null ? Number(c.lv).toFixed(1) : (c.level ?? "?") + (c.lp && c.level != null ? "+" : ""));
  function diffKey(d) { return DIFFS.includes(d) ? d : OTHER; }
  function songKey(music) { return songIndex.get(norm(music)) ?? OTHER; }

  function setData(data) {
    D = data;
    songIndex = new Map();
    const songs = Array.isArray(D.songs) ? D.songs : [];
    for (const name of songs) { const k = norm(name); if (k && !songIndex.has(k)) songIndex.set(k, name); }

    charts = D.charts.map((c, i) => {
      const author = c.author && user(c.author) ? c.author : null;
      const authorName = userName(author);
      // ★ v29 追加: 合作した人（名前を公開している人だけ）
      const collab = [...new Set(Array.isArray(c.collab) ? c.collab : [])].filter((k) => k !== author && user(k));
      return { ...c, author, collab, idx: i, dkey: diffKey(c.difficulty), song: songKey(c.music), authorName, hay: norm([c.title, c.music, author ? authorName : "", ...collab.map(userName), c.id].join(" ")) };
    });
    chartById = new Map(charts.map((c) => [c.id, c]));

    const bySong = new Map(songs.map((n, i) => [n, { name: n, idx: i, charts: 0, d: {}, musics: new Set() }]));
    const other = { name: OTHER, idx: Infinity, charts: 0, d: {}, musics: new Set() };
    for (const c of charts) {
      const s = c.song === OTHER ? other : bySong.get(c.song);
      s.charts++; s.d[c.dkey] = (s.d[c.dkey] || 0) + 1;
      if (c.song === OTHER && c.music) s.musics.add(c.music);
    }
    songStats = [...bySong.values()];
    if (other.charts > 0) songStats.push(other);

    // 投稿者（名前を公開している人。譜面が無い人も入れる）。★ v29 変更: 合作した譜面も数える・プレイした譜面の数は出さない
    userStats = new Map();
    for (const [key, u] of Object.entries(D.users || {})) userStats.set(key, { id: key, name: u.name || "名前なし", charts: 0, plays: 0, likes: 0 });
    for (const c of charts) {
      for (const k of [c.author, ...c.collab]) {
        const u = k && userStats.get(k);
        if (!u) continue;
        u.charts++; u.plays += c.plays || 0; u.likes += c.likes || 0;
      }
    }

    const when = D.exportedAt ? new Date(D.exportedAt).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" }) : "不明";
    $("meta").textContent = `${when} 時点のデータ`; // ★ 変更: サーバー名は出さない
    $("cntCharts").textContent = fmt(charts.length);
    $("cntSongs").textContent = fmt(songs.length);
    $("cntUsers").textContent = fmt(userStats.size);
    $("tabBorder").hidden = !(SITE && D.border && D.border.days > 0); // ★ v59: いいねボーダー（サイトにデータがある時だけ）

    // ★ 追加: デイリーランキング（/chart と同じ順：増えたいいねが多い順 → プレイ数が少ない順）
    daily.list = charts.filter((c) => c.daily > 0).sort(dailySorter);
    daily.rank = new Map(daily.list.map((c, i) => [c.id, i + 1]));
    daily.diff = ""; daily.shown = PAGE;
    $("cntDaily").textContent = fmt(daily.list.length);
    $("dailyNote").textContent = dailyNote();
    // ★ v91 追加: 総合ランキング（/chart と同じ順：いいねが多い順 → プレイ数が少ない順。いいねが 0 の譜面は出さない）
    total.list = charts.filter((c) => (c.likes || 0) > 0).sort(totalSorter);
    total.diff = ""; total.shown = PAGE;
    $("cntTotal").textContent = fmt(total.list.length);
    setupArchive(); // ★ v99 追加: 譜面保管所

    const songOpts = songStats.filter((s) => s.charts > 0)
      .map((s) => `<option value="${esc(s.name)}">${esc(s.name === OTHER ? "その他（曲リストに無い曲）" : s.name)}（${s.charts}）</option>`).join("");
    $("fSong").innerHTML = `<option value="">すべての曲</option>${songOpts}`;
    const users = [...userStats.values()].filter((u) => u.charts > 0).sort((a, b) => a.name.localeCompare(b.name, "ja"));
    const anonCount = charts.filter((c) => !c.author).length;
    $("fUser").innerHTML = `<option value="">すべての投稿者</option>` + users.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}（${u.charts}）</option>`).join("")
      + (anonCount ? `<option value="__anon">匿名（${anonCount}）</option>` : "");
    const hasOther = charts.some((c) => c.dkey === OTHER);
    $("fDiff").innerHTML = [...DIFFS, ...(hasOther ? [OTHER] : [])]
      .map((d) => `<button type="button" class="chip" data-d="${d}" aria-pressed="false">${d === OTHER ? "その他" : d}</button>`).join("");

    setArticles(); // ★ v72 追加: 記事（読みもの）
    resetFilters(false);
    $("loadingView").hidden = true;
    $("emptyView").hidden = true;
    $("dataView").hidden = false;
    renderSongs(); renderUsers();
  }

  // ---------- ページの切り替え（サイトでは URL も変える） ----------
  // ★ v100 追加: タブ・サブタブに直接飛べる URL（サイト/daily/ など）。タブを押すと URL もそのタブにする
  const TAB_PATH = { charts: "", rank: "ranking/", daily: "daily/", total: "total/", articles: "articles/", archive: "archive/", more: "more/", bpm: "bpm/", songs: "songs/", users: "users/", border: "border/" };
  const PATH_TAB = { charts: "charts", ranking: "rank", daily: "daily", total: "total", articles: "articles", archive: "archive", more: "more", bpm: "bpm", songs: "songs", users: "users", border: "border" };
  function pathOf(r) {
    if (!r) return "";
    if (r.type === "home") return r.tab && TAB_PATH[r.tab] !== undefined ? TAB_PATH[r.tab] : ""; // ★ v100
    if (r.type === "chart") return `c/${encodeURIComponent(r.id)}/`;
    if (r.type === "user") return `u/${encodeURIComponent(r.id)}/`;
    if (r.type === "terms") return "terms/"; // ★ v47 追加: 利用規約
    if (r.type === "articles") return "r/"; // ★ v72 追加: 読みもの
    if (r.type === "article") return `r/${encodeURIComponent(r.id)}/`;
    if (r.type === "write") return r.id ? `write/?a=${encodeURIComponent(r.id)}` : "write/";
    return "";
  }
  function routeFromLocation() {
    let rel = location.pathname.startsWith(ROOT_URL.pathname) ? location.pathname.slice(ROOT_URL.pathname.length) : "";
    try { rel = decodeURIComponent(rel); } catch {}
    let m;
    if (rel === "" || rel === "index.html") return { type: "home" };
    if ((m = rel.match(/^c\/([^/]+)\/?(index\.html)?$/))) return { type: "chart", id: m[1] };
    if ((m = rel.match(/^u\/([^/]+)\/?(index\.html)?$/))) return { type: "user", id: m[1] };
    if (/^terms\/?(index\.html)?$/.test(rel)) return { type: "terms" }; // ★ v47 追加
    if (/^(chart\/)?random\/?(index\.html)?$/.test(rel)) return { type: "random" }; // ★ v78 追加: ランダムな譜面（★ v80: サイト/random/ も）
    if (/^r\/?(index\.html)?$/.test(rel)) return { type: "articles" }; // ★ v72 追加
    if ((m = rel.match(/^r\/([^/]+)\/?(index\.html)?$/))) return { type: "article", id: m[1] };
    if ((m = rel.match(/^([a-z]+)\/?(index\.html)?$/)) && PATH_TAB[m[1]]) return { type: "home", tab: PATH_TAB[m[1]] }; // ★ v100: タブ
    if (/^write\/?(index\.html)?$/.test(rel)) return { type: "write", id: new URLSearchParams(location.search).get("a") || null };
    return { type: "notfound" };
  }
  // ★ v40: 「戻る」で1つ前のページに戻れるように、サイトの中で何ページ進んだか（depth）と、元のページのスクロール位置を覚えておく
  const trail = []; // ファイルを開いて見ている時（URL が変わらない時）の、前のページ
  let CURRENT = { type: "home" }; // ファイルを開いて見ている時の、今のページ
  function go(r) {
    if (SITE) {
      try { history.replaceState({ ...(history.state || {}), scroll: window.scrollY }, ""); } catch {}
      history.pushState({ ...r, depth: (history.state?.depth || 0) + 1 }, "", new URL(pathOf(r), ROOT_URL));
    } else {
      trail.push({ r: CURRENT, scroll: window.scrollY });
    }
    CURRENT = r;
    render(r);
    window.scrollTo({ top: 0 });
  }
  // 1つ前のページに戻る。サイトの外から開いた時（共有されたリンクなど）は一覧に行く
  function goBack() {
    if (SITE && history.state?.depth > 0) return history.back();
    if (!SITE && trail.length) {
      const prev = trail.pop();
      CURRENT = prev.r;
      render(prev.r);
      return window.scrollTo({ top: prev.scroll || 0 });
    }
    go({ type: "home" });
  }
  window.addEventListener("popstate", (e) => {
    if (!SITE || !D) return;
    render(routeFromLocation());
    window.scrollTo({ top: e.state?.scroll || 0 }); // ★ v40: 戻った時は、前に見ていた位置に戻す
  });
  function linkTo(r) { return SITE ? new URL(pathOf(r), ROOT_URL).href : "#"; }
  // a[data-go] のクリックはページを読み直さずに切り替える
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-go]");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0 || !D) return;
    e.preventDefault();
    const t = a.dataset.go;
    if (t === "back") return goBack(); // ★ v40
    go(t === "home" ? { type: "home" } : { type: t, id: a.dataset.id });
  });
  // ★ v54 追加: ネタバレ（||…||）は押すと表示する（中のリンクは表示した後に押せる）
  document.addEventListener("click", (e) => {
    const sp = e.target.closest?.(".md-spoiler:not(.on)");
    if (!sp) return;
    e.preventDefault(); e.stopPropagation(); sp.classList.add("on");
  }, true);
  document.addEventListener("keydown", (e) => {
    const sp = e.target.closest?.(".md-spoiler:not(.on)");
    if (sp && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); sp.classList.add("on"); }
  });
  $("homeLink").addEventListener("click", (e) => { if (!D || e.ctrlKey || e.metaKey) return; e.preventDefault(); go({ type: "home" }); });

  function render(r) {
    const views = { home: "homeView", chart: "chartView", user: "userView", terms: "termsView", articles: "articlesView", article: "articleView", write: "writeView", notfound: "notFoundView" }; // ★ v47: 利用規約（★ v71: マイページを編集 ★ v72: 記事）
    let type = r?.type || "home";
    if (type === "random") { // ★ v78 追加: ランダムな譜面のページへ（URL も譜面のページにする。読み直すとその譜面のまま）
      const c = charts.length ? charts[Math.floor(Math.random() * charts.length)] : null;
      if (!c) type = "notfound";
      else {
        const to = { type: "chart", id: c.id };
        if (SITE) { try { history.replaceState({ ...to, depth: history.state?.depth || 0 }, "", new URL(pathOf(to), ROOT_URL)); } catch {} }
        CURRENT = to;
        return render(to);
      }
    }
    if (ART_OFF && (type === "articles" || type === "article" || type === "write")) type = "notfound"; // ★ v73: 記事がテスト中
    if (type === "article" && !articleById.has(r.id)) type = "notfound"; // ★ v72
    if (type === "chart" && !chartById.has(r.id)) type = "notfound";
    if (type === "user" && !user(r.id)) type = "notfound";
    for (const [k, id] of Object.entries(views)) $(id).hidden = k !== type;
    // ★ v47 変更: タブの名前を「譜面ビューア」から「Chart Viewer」にした
    if (type === "home") { document.title = "Chart Viewer"; showTab(r && r.tab ? r.tab : state.tab); } // ★ v100: URL のタブ
    else if (type === "chart") renderChartPage(chartById.get(r.id));
    else if (type === "user") renderUserPage(r.id);
    else if (type === "terms") document.title = "利用規約｜Chart Viewer";
    else if (type === "articles") renderArticlesPage(); // ★ v72 追加
    else if (type === "article") renderArticlePage(articleById.get(r.id));
    else if (type === "write") renderWritePage(r.id || new URLSearchParams(location.search).get("a") || null);
    else document.title = "ページが見つかりません｜Chart Viewer";
  }

  // ---------- 部品 ----------
  // ★ v32 追加: 曲のジャケット画像（Bot が置いた j/ の画像だけを使う）
  const JK_RE = /^j\/[\w-]+\.(png|jpe?g|webp)$/;
  function jacketUrl(name) {
    const p = name && D.jackets && Object.prototype.hasOwnProperty.call(D.jackets, name) ? D.jackets[name] : null;
    return typeof p === "string" && JK_RE.test(p) ? new URL(p, ROOT_URL).href : null;
  }
  function jacketHtml(name, cls = "jk") {
    const u = jacketUrl(name);
    return u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async">` : `<span class="${cls} none" aria-hidden="true"></span>`;
  }
  // ★ v34 追加: 譜面の曲のジャケット（曲リストの名前で探し、無ければ譜面に書かれた曲名で探す）
  function chartJacketUrl(c) { return jacketUrl(c.song !== OTHER ? c.song : "") || jacketUrl(c.music); }
  // ★ v34 追加: 譜面の行のジャケット（サイトにジャケットがある時だけ。無い曲は斜線の四角）
  const hasJackets = () => !!(D.jackets && Object.keys(D.jackets).length);
  function rowJacketHtml(c) {
    if (!hasJackets()) return "";
    const u = chartJacketUrl(c);
    return u ? `<img class="jk jkc" src="${esc(u)}" alt="" loading="lazy" decoding="async">` : `<span class="jk jkc none" aria-hidden="true"></span>`;
  }
  function avatarHtml(key, cls = "") {
    const u = user(key);
    const ch = [...(userName(key) || "?").trim()][0] || "?";
    let url = null;
    if (u?.avatar && /^a\/[\w-]+\.png$/.test(u.avatar)) url = new URL(u.avatar, ROOT_URL).href; // ★ 修正: 譜面のページなどに移った後でも、サイトの一番上の a/ を指す
    else if (u?.avatar && /^https:\/\/(cdn|media)\.discordapp\.(com|net)\//.test(u.avatar)) url = u.avatar;
    const bg = u?.color && /^#[0-9a-fA-F]{6}$/.test(u.color) ? ` style="background:${u.color};color:${textOn(u.color)}"` : "";
    if (url) return `<img class="avatar ${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${esc(ch)}">`;
    return `<span class="avatar ${cls}" aria-hidden="true"${bg}>${esc(key ? ch : "?")}</span>`;
  }
  function textOn(hex) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#20232b" : "#ffffff";
  }
  // 難易度とレベルの四角（textContent は「Master33」「Master31.4」のようになる）
  function diffBox(c) {
    const color = DIFF_COLOR[c.dkey] || "var(--d-other)";
    return `<span class="diff" style="--dc:${color}"><span class="dn">${esc(c.difficulty || "?")}</span><span class="lv${c.lv != null ? " dec" : ""}">${esc(lvText(c))}</span></span>`;
  }
  function userLink(key) {
    return `<a href="${esc(linkTo({ type: "user", id: key }))}" data-go="user" data-id="${esc(key)}">${esc(userName(key))}</a>`;
  }
  function authorHtml(c, withAvatar = true, withCollab = true) {
    // ★ v29 追加: 合作した人を「×」でつないで出す
    const co = withCollab && c.collab?.length ? c.collab.map((k) => `<span class="x">×</span>${userLink(k)}`).join("") : "";
    if (!c.author) return `<span class="anon">匿名</span>${co}`;
    return `${withAvatar ? avatarHtml(c.author) : ""}${userLink(c.author)}${co}`;
  }
  function mainHtml(c) {
    const r = { type: "chart", id: c.id };
    return `
        <div class="main">
          <a class="title" href="${esc(linkTo(r))}" data-go="chart" data-id="${esc(c.id)}">${esc(c.title || "名称未設定")}</a>${c.img ? `<span class="imgmark" title="譜面画像あり">画像</span>` : ""}
          <div class="music">${esc(c.music || "曲名不明")}${c.song === OTHER && c.music ? "（曲リストに無い曲）" : ""}</div>
          <div class="by">${authorHtml(c)}</div>
        </div>`;
  }
  // ★ v94 追加: プレイ数といいねは「▶ 26  ♥ 16」の形（プロセカの譜面一覧と同じ）
  const IC_PLAY = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 1.6v12.8L14 8z"/></svg>';
  const IC_LIKE = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.6 6.9 13.6C3 10.1.6 7.9.6 5.2.6 3 2.3 1.3 4.5 1.3c1.3 0 2.5.6 3.5 1.6 1-1 2.2-1.6 3.5-1.6 2.2 0 3.9 1.7 3.9 3.9 0 2.7-2.4 4.9-6.3 8.4z"/></svg>';
  const playStat = (n) => `<span class="pl" title="プレイ数"><span class="sr">プレイ</span>${IC_PLAY}<span class="v">${fmt(n)}</span></span>`;
  const likeStat = (n, gain) => `<span class="pl lk" title="${gain != null ? "いいね（かっこの中は増えたいいね）" : "いいね"}"><span class="sr">いいね</span>${IC_LIKE}<span class="v">${fmt(n)}${gain != null ? `<span class="plus">(+${fmt(gain)})</span>` : ""}</span></span>`;
  function rowHtml(c) {
    return `
      <div class="card${hasJackets() ? " has-jk" : ""}" data-i="${c.idx}" style="--dc:${DIFF_COLOR[c.dkey] || "var(--d-other)"}">
        ${diffBox(c)}${rowJacketHtml(c)}
        ${mainHtml(c)}
        <div class="stats pls">${playStat(c.plays)}${likeStat(c.likes)}</div>
        <button type="button" class="copy" data-copy="${esc(c.id)}">IDをコピー</button>
      </div>`;
  }
  // 行のどこを押しても譜面のページへ（コピー・投稿者のリンクを除く）
  document.addEventListener("click", (e) => {
    const copy = e.target.closest("[data-copy]");
    if (copy) { e.preventDefault(); copyText(copy.dataset.copy, "譜面IDをコピーしました"); return; }
    if (e.target.closest("a")) return;
    const card = e.target.closest(".card");
    if (card && D && card.dataset.arc != null) { openArchive(card.dataset.arc); return; } // ★ v99: 譜面保管所の行は再生する
    if (card && D) go({ type: "chart", id: charts[Number(card.dataset.i)].id });
  });

  // ---------- 一覧（譜面） ----------
  function filtered() {
    const q = norm(state.q);
    const min = state.lvMin === "" ? -Infinity : Number(state.lvMin);
    const max = state.lvMax === "" ? Infinity : Number(state.lvMax);
    const list = charts.filter((c) => {
      const v = lvValue(c);
      return (!q || c.hay.includes(q)) &&
        (!state.song || c.song === state.song) &&
        (state.diffs.size === 0 || state.diffs.has(c.dkey)) &&
        (v == null ? (min === -Infinity && max === Infinity) : (v >= min && (Number.isInteger(max) ? Math.floor(v) <= max : v <= max))) &&
        (!state.user || (state.user === "__anon" ? !c.author : c.author === state.user || c.collab.includes(state.user))); // ★ v29 変更: 合作した譜面も
    });
    return list.sort(sorter(state.sort));
  }
  function sorter(k) {
    return {
      new: (a, b) => b.order - a.order,
      old: (a, b) => a.order - b.order,
      plays: (a, b) => b.plays - a.plays || b.order - a.order,
      likes: (a, b) => b.likes - a.likes || b.order - a.order,
      lvDesc: (a, b) => (lvValue(b) || 0) - (lvValue(a) || 0) || b.order - a.order, // ★ v104: 譜面定数の無い 32+ は 32.5
      lvAsc: (a, b) => (lvValue(a) || 99) - (lvValue(b) || 99) || b.order - a.order,
      title: (a, b) => a.title.localeCompare(b.title, "ja")
    }[k] || ((a, b) => b.order - a.order);
  }
  function renderCharts() {
    const list = filtered();
    $("result").innerHTML = `<b>${fmt(list.length)}</b>件`;
    $("grid").innerHTML = list.slice(0, state.shown).map(rowHtml).join("");
    $("none").hidden = list.length > 0;
    $("moreBtn").hidden = list.length <= state.shown;
    $("moreBtn").textContent = `さらに表示（残り ${fmt(list.length - state.shown)}件）`;
    renderActive();
  }
  function renderActive() {
    const items = [];
    if (state.q) items.push(["q", `キーワード「${state.q}」`]);
    if (state.song) items.push(["song", `曲「${state.song === OTHER ? "その他" : state.song}」`]);
    if (state.diffs.size) items.push(["diffs", `難易度 ${[...state.diffs].map((d) => (d === OTHER ? "その他" : d)).join("、")}`]);
    if (state.lvMin !== "" || state.lvMax !== "") items.push(["lv", `レベル ${state.lvMin || "?"}〜${state.lvMax || "?"}`]);
    if (state.user) items.push(["user", `投稿者「${state.user === "__anon" ? "匿名" : userName(state.user)}」`]);
    $("activeFilters").innerHTML = items.length
      ? `絞り込み中：` + items.map(([k, t]) => `<span>${esc(t)}<button type="button" data-clear="${k}" aria-label="${esc(t)}を外す">外す</button></span>`).join("")
      : "";
  }
  function syncInputs() {
    $("q").value = state.q; $("fSong").value = state.song; $("lvMin").value = state.lvMin; $("lvMax").value = state.lvMax;
    $("fUser").value = state.user; $("sort").value = state.sort;
    for (const b of $("fDiff").children) b.setAttribute("aria-pressed", String(state.diffs.has(b.dataset.d)));
  }
  function resetFilters(renderNow = true) {
    Object.assign(state, { q: "", song: "", lvMin: "", lvMax: "", user: "", shown: PAGE });
    state.diffs = new Set();
    syncInputs();
    if (renderNow) renderCharts();
  }
  const update = () => { state.shown = PAGE; renderCharts(); };
  $("q").addEventListener("input", (e) => { state.q = e.target.value; update(); });
  $("fSong").addEventListener("change", (e) => { state.song = e.target.value; update(); });
  $("fUser").addEventListener("change", (e) => { state.user = e.target.value; update(); });
  $("lvMin").addEventListener("input", (e) => { state.lvMin = e.target.value; update(); });
  $("lvMax").addEventListener("input", (e) => { state.lvMax = e.target.value; update(); });
  $("sort").addEventListener("change", (e) => { state.sort = e.target.value; update(); });
  $("fDiff").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    const d = b.dataset.d;
    state.diffs.has(d) ? state.diffs.delete(d) : state.diffs.add(d);
    b.setAttribute("aria-pressed", String(state.diffs.has(d)));
    update();
  });
  $("resetBtn").addEventListener("click", () => resetFilters());
  $("toggleFilters").addEventListener("click", () => $("filters").classList.toggle("collapsed"));
  $("moreBtn").addEventListener("click", () => { state.shown += PAGE; renderCharts(); });
  $("activeFilters").addEventListener("click", (e) => {
    const k = e.target.closest("button")?.dataset.clear; if (!k) return;
    if (k === "diffs") state.diffs = new Set();
    else if (k === "lv") { state.lvMin = ""; state.lvMax = ""; }
    else state[k] = "";
    syncInputs(); update();
  });

  // ---------- デイリーランキング ----------
  function dailySorter(a, b) { return b.daily - a.daily || (a.plays || 0) - (b.plays || 0) || a.order - b.order; }
  // 集計した日（その日の4:00に集計）から「M月D日 4:00〜M月D日 4:00」を作る
  function dailyPeriod() {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(D?.daily?.date || "");
    if (!m) return null;
    const end = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    const start = new Date(end.getTime() - 86400000);
    const md = (d) => `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
    return { start: md(start), end: md(end) };
  }
  function dailyNote() {
    if (!D.daily) return "このデータにはデイリーランキングが入っていません（新しい Bot で書き出すと入ります）";
    const p = dailyPeriod();
    return p ? `${p.start} 4:00〜${p.end} 4:00` : "前の日"; // ★ v33 変更: 「に増えたいいねの数の順（/chart のデイリーと同じ）」を消した
  }
  function rankRowHtml(c, rank) {
    return `
      <div class="card ranked${hasJackets() ? " has-jk" : ""}" data-i="${c.idx}" style="--dc:${DIFF_COLOR[c.dkey] || "var(--d-other)"}">
        <span class="rk${rank <= 3 ? " top" : ""}"><span class="n">${rank}</span><span class="u">位</span></span>
        ${diffBox(c)}${rowJacketHtml(c)}
        ${mainHtml(c)}
        <div class="stats pls">${playStat(c.plays)}${likeStat(c.likes, c.daily)}</div>
        <button type="button" class="copy" data-copy="${esc(c.id)}">IDをコピー</button>
      </div>`;
  }
  function renderDaily() {
    const list = daily.diff ? daily.list.filter((c) => c.difficulty === daily.diff) : daily.list;
    for (const b of $("dailyDiff").children) b.setAttribute("aria-pressed", String(b.dataset.d === daily.diff));
    $("dailyList").innerHTML = list.slice(0, daily.shown).map((c, i) => rankRowHtml(c, i + 1)).join("");
    $("dailyNone").hidden = list.length > 0;
    $("dailyNone").textContent = !D.daily ? "デイリーランキングはありません。" : daily.diff ? `${daily.diff} の譜面で増えたいいねはありませんでした。` : "この日に増えたいいねはありませんでした。";
    $("dailyMore").hidden = list.length <= daily.shown;
    $("dailyMore").textContent = `さらに表示（残り ${fmt(list.length - daily.shown)}件）`;
  }
  $("dailyDiff").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    daily.diff = b.dataset.d; daily.shown = PAGE; renderDaily();
  });
  $("dailyMore").addEventListener("click", () => { daily.shown += PAGE; renderDaily(); });

  // ---------- ★ v91 追加: 総合ランキング ----------
  function totalSorter(a, b) { return (b.likes || 0) - (a.likes || 0) || (a.plays || 0) - (b.plays || 0) || a.order - b.order; }
  function totalRowHtml(c, rank) {
    return `
      <div class="card ranked${hasJackets() ? " has-jk" : ""}" data-i="${c.idx}" style="--dc:${DIFF_COLOR[c.dkey] || "var(--d-other)"}">
        <span class="rk${rank <= 3 ? " top" : ""}"><span class="n">${rank}</span><span class="u">位</span></span>
        ${diffBox(c)}${rowJacketHtml(c)}
        ${mainHtml(c)}
        <div class="stats pls">${playStat(c.plays)}${likeStat(c.likes)}</div>
        <button type="button" class="copy" data-copy="${esc(c.id)}">IDをコピー</button>
      </div>`;
  }
  function renderTotal() {
    const list = total.diff ? total.list.filter((c) => c.difficulty === total.diff) : total.list;
    for (const b of $("totalDiff").children) b.setAttribute("aria-pressed", String(b.dataset.d === total.diff));
    $("totalList").innerHTML = list.slice(0, total.shown).map((c, i) => totalRowHtml(c, i + 1)).join("");
    $("totalNone").hidden = list.length > 0;
    $("totalNone").textContent = total.diff ? `${total.diff} の譜面には、いいねがまだありません。` : "いいねのある譜面はまだありません。";
    $("totalMore").hidden = list.length <= total.shown;
    $("totalMore").textContent = `さらに表示（残り ${fmt(list.length - total.shown)}件）`;
  }
  $("totalDiff").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    total.diff = b.dataset.d; total.shown = PAGE; renderTotal();
  });
  $("totalMore").addEventListener("click", () => { total.shown += PAGE; renderTotal(); });

  // ---------- ★ v99 追加: 譜面保管所 ----------
  //   Bot の /archive で入れた譜面（譜面ごとに YouTube の動画1つ・カテゴリー）。行はランキングと同じ形で、押すと動画と譜面画像を出す
  //   再生（動画に合わせて譜面画像のバーを動かす）は assets/archive.js（初めて再生する時に読む）
  const ARC_YT = /^[A-Za-z0-9_-]{11}$/;
  function setupArchive() {
    const A = D.archive && typeof D.archive === "object" ? D.archive : {};
    arc.cats = (Array.isArray(A.cats) ? A.cats : []).filter((k) => k && /^[\w-]{1,20}$/.test(String(k.id)) && typeof k.name === "string");
    const catIds = new Set(arc.cats.map((k) => k.id));
    arc.list = (Array.isArray(A.items) ? A.items : [])
      .filter((it) => it && chartById.has(it.c) && ARC_YT.test(String(it.y)))
      .map((it) => ({ ...it, cat: catIds.has(it.cat) ? it.cat : "", chart: chartById.get(it.c) }))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
    arc.byChart = new Map(arc.list.map((x) => [x.c, x]));
    arc.cat = ""; arc.diff = ""; arc.shown = PAGE;
    $("tabArchive").hidden = !SITE || ARC_OFF; // ★ v100: 非公開でテスト用の URL を開いていない
    $("cntArc").textContent = arc.list.length ? fmt(arc.list.length) : "";
  }
  function archiveRowHtml(x) {
    const c = x.chart, k = x.cat ? arc.cats.find((q) => q.id === x.cat) : null;
    return `
      <div class="card ranked arc-row${hasJackets() ? " has-jk" : ""}" data-i="${c.idx}" data-arc="${esc(c.id)}" style="--dc:${DIFF_COLOR[c.dkey] || "var(--d-other)"}">
        <button type="button" class="rk arc-play" aria-label="${esc(c.title || "名称未設定")} を再生"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2v12l10-6z"/></svg></button>
        ${diffBox(c)}${rowJacketHtml(c)}
        ${mainHtml(c)}
        <div class="stats pls">${k ? `<span class="arc-cat">${esc(k.name)}</span>` : ""}${playStat(c.plays)}${likeStat(c.likes)}</div>
        <button type="button" class="copy" data-copy="${esc(c.id)}">IDをコピー</button>
      </div>`;
  }
  function renderArchive() {
    const count = (id) => arc.list.filter((x) => x.cat === id).length;
    const chips = [["", "すべて", arc.list.length], ...arc.cats.map((k) => [k.id, k.name, count(k.id)])];
    if (arc.cats.length && count("")) chips.push(["-", "カテゴリーなし", count("")]);
    $("arcCats").innerHTML = chips.map(([id, name, n]) => `<button type="button" class="chip" data-cat="${esc(id)}" aria-pressed="${arc.cat === id}">${esc(name)}<span class="c">${fmt(n)}</span></button>`).join("");
    $("arcCats").hidden = !arc.cats.length;
    for (const b of $("arcDiff").children) b.setAttribute("aria-pressed", String(b.dataset.d === arc.diff));
    const list = arc.list.filter((x) => (!arc.cat || (arc.cat === "-" ? !x.cat : x.cat === arc.cat)) && (!arc.diff || x.chart.difficulty === arc.diff));
    $("arcList").innerHTML = list.slice(0, arc.shown).map(archiveRowHtml).join("");
    $("arcNone").hidden = list.length > 0;
    $("arcNone").textContent = arc.list.length ? "条件に合う譜面はありません。" : "まだ譜面はありません。"; // ★ v100: /archive の案内を外した
    $("arcMore").hidden = list.length <= arc.shown;
    $("arcMore").textContent = `さらに表示（残り ${fmt(list.length - arc.shown)}件）`;
  }
  $("arcCats").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (!b) return; arc.cat = b.dataset.cat; arc.shown = PAGE; renderArchive(); });
  $("arcDiff").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (!b) return; arc.diff = b.dataset.d; arc.shown = PAGE; renderArchive(); });
  $("arcMore").addEventListener("click", () => { arc.shown += PAGE; renderArchive(); });
  let arcLoading = null;
  function loadArchiveJs() {
    if (window.CVArchive) return Promise.resolve();
    if (!arcLoading) {
      arcLoading = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = new URL(`assets/archive.js${APP_VER ? `?v=${encodeURIComponent(APP_VER)}` : ""}`, ROOT_URL).href;
        s.onload = () => (window.CVArchive ? res() : rej(new Error("archive")));
        s.onerror = rej;
        document.head.appendChild(s);
      }).catch((e) => { arcLoading = null; throw e; });
    }
    return arcLoading;
  }
  function openArchive(id) {
    const x = arc.byChart && arc.byChart.get(id);
    if (!x) return;
    const c = x.chart;
    const img = c.img && IMG_RE.test(c.img) ? new URL(c.img, ROOT_URL).href : null;
    const tmUrl = x.tm && /^[\w-]+$/.test(x.tm) ? new URL(`data/tm/${x.tm}.json`, ROOT_URL).href : null;
    const metaHtml = `<div class="arcp-chartinfo">${diffBox(c)}<div class="main"><a class="title" href="${esc(linkTo({ type: "chart", id: c.id }))}" data-go="chart" data-id="${esc(c.id)}">${esc(c.title || "名称未設定")}</a><div class="music">${esc(c.music || "曲名不明")}</div><div class="by">${authorHtml(c)}</div></div></div>`;
    loadArchiveJs().then(() => window.CVArchive.open({
      item: { c: x.c, y: x.y, o: Number.isFinite(x.o) ? x.o : 0 }, title: c.title || "名称未設定",
      sub: [c.music || "曲名不明", `${c.difficulty || "?"} ${lvText(c)}`].join("・"), metaHtml, img, cols: c.imgCols, tmUrl
    })).catch(() => toast("再生の部品を読み込めませんでした。ページを読み直してください。"));
  }

  // ---------- ★ v59 追加: いいねボーダー ----------
  //   data/border.json（Bot が prsk_border のデータから作る）を、タブを開いた時に読む
  const BD_CATS = [
    { k: "all", name: "すべて", color: "var(--b-all)" },
    { k: "append", name: "APPEND", color: "var(--b-append)" },
    { k: "master", name: "MASTER", color: "var(--b-master)" }
  ];
  const BD_RANKS = [1, 10, 20, 30];
  const BD_RANK_COLORS = ["var(--bt-1)", "var(--bt-2)", "var(--bt-3)", "var(--bt-4)"];
  const WD = ["日", "月", "火", "水", "木", "金", "土"];
  const bd = { data: null, loading: null, failed: false, mode: "week", idx: 0, cat: "all" };
  const mdOf = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  const wdOf = (s) => WD[new Date(`${s}T00:00:00Z`).getUTCDay()];
  const bdNum = (v) => (v === null || v === undefined ? "—" : fmt(v));
  const bdList = () => (bd.mode === "week" ? bd.data.weeks : bd.data.days); // 古い順
  const bdLabel = (p, long) => bd.mode === "week"
    ? `${mdOf(p.start)}（月）〜${mdOf(p.end)}（日）${long ? `・${p.days}日分` : ""}`
    : `${long ? p.date.slice(0, 4) + "/" : ""}${mdOf(p.date)}（${wdOf(p.date)}）`;
  const bdShort = (p) => (bd.mode === "week" ? `${mdOf(p.start)}〜` : mdOf(p.date));
  const bdRow = (p) => (bd.mode === "week" ? `${mdOf(p.start)}〜${mdOf(p.end)}` : `${mdOf(p.date)}（${wdOf(p.date)}）`); // 表の行の名前（短く）

  function bdValid(x) {
    const okArr = (a) => Array.isArray(a) && a.length <= 30 && a.every((v) => v === null || Number.isFinite(v));
    const okDay = /^\d{4}-\d{2}-\d{2}$/;
    return x && x.format === "prsk-border" && Array.isArray(x.days) && Array.isArray(x.weeks)
      && x.days.every((d) => okDay.test(d.date) && BD_CATS.every((c) => okArr(d[c.k])))
      && x.weeks.every((w) => okDay.test(w.start) && okDay.test(w.end) && BD_CATS.every((c) => okArr(w[c.k])));
  }
  function loadBorder() {
    if (bd.data || bd.loading) return bd.loading;
    bd.failed = false;
    // ★ v114 変更: サイトの一番上から指す（一覧からタブを開くと URL が bpm/ などに変わっていて、そこからの data/border.json を探して読めなかった）
    bd.loading = fetch(new URL("data/border.json?v=" + encodeURIComponent((D.border && D.border.last) || ""), ROOT_URL).href, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((x) => {
        if (!bdValid(x)) throw new Error("bad");
        bd.data = x;
        if (!x.weeks.length) bd.mode = "day";
        bd.idx = bdList().length - 1;
        syncBorderTools();
      })
      .catch(() => { bd.failed = true; })
      .finally(() => { bd.loading = null; if (state.tab === "border" && !$("tab-border").hidden) renderBorder(); });
    return bd.loading;
  }
  function syncBorderTools() {
    for (const b of $("bdMode").querySelectorAll(".chip")) {
      b.setAttribute("aria-pressed", String(b.dataset.m === bd.mode));
      b.disabled = b.dataset.m === "week" && !bd.data.weeks.length;
    }
    const list = bdList();
    $("bdWhen").innerHTML = list.map((p, i) => `<option value="${i}">${esc(bdLabel(p, true))}</option>`).reverse().join("");
    $("bdWhen").value = String(bd.idx);
    $("bdNote").textContent = bd.data.days.length ? `${bd.data.days[0].date.replace(/-/g, "/")}〜${bd.data.days[bd.data.days.length - 1].date.replace(/-/g, "/")} のデータ` : "";
  }
  $("bdMode").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b || b.disabled || !bd.data || b.dataset.m === bd.mode) return;
    bd.mode = b.dataset.m; bd.idx = bdList().length - 1; syncBorderTools(); renderBorder();
  });
  $("bdWhen").addEventListener("change", (e) => { bd.idx = Number(e.target.value) || 0; renderBorder(); });

  function renderBorder() {
    const body = $("bdBody");
    if (!bd.data) {
      if (bd.failed) body.innerHTML = `<div class="none">ボーダーのデータを読み込めませんでした。時間をおいてページを開き直してください。</div>`;
      else { body.innerHTML = `<div class="loading">読み込み中…</div>`; loadBorder(); }
      return;
    }
    const list = bdList();
    const p = list[bd.idx];
    if (!p) { body.innerHTML = `<div class="none">まだボーダーのデータがありません。</div>`; return; }
    const what = bd.mode === "week" ? `${bdLabel(p, false)} の平均（${p.days}日分）` : `${bdLabel(p, true)}`;
    body.innerHTML = `
      <p class="bd-about">@prsk_chart（譜面メーカーまとめ）のデイリーランキング画像から集計した、各順位の譜面が1日に増やしたいいね数です。前の日の画像に同じ譜面が載っていない順位は「—」です。</p>
      <section class="bd-block">
        <h3>順位ごとのボーダー<span class="bd-what">${esc(what)}</span></h3>
        <div class="bd-grid">
          <div class="bd-chart" id="bdRankChart"></div>
          <div class="bd-table"><table>
            <caption class="sr">順位ごとのボーダー（${esc(what)}）</caption>
            <thead><tr><th scope="col">順位</th>${BD_CATS.map((c) => `<th scope="col"><i style="--dc:${c.color}"></i>${c.name}</th>`).join("")}</tr></thead>
            <tbody>${Array.from({ length: 30 }, (_, i) => `<tr><th scope="row">${i + 1}位</th>${BD_CATS.map((c) => `<td>${bdNum(p[c.k][i])}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>
        </div>
      </section>
      <section class="bd-block">
        <h3>ボーダーの移り変わり<span class="bd-what">${bd.mode === "week" ? "週の平均" : "日ごと"}・${BD_RANKS.map((r) => r + "位").join("・")}</span></h3>
        <div class="tools bd-tools">
          <div class="seg" id="bdCat" role="group" aria-label="ランキングの種類">${BD_CATS.map((c) => `<button type="button" class="chip" data-c="${c.k}" aria-pressed="${c.k === bd.cat}">${c.name}</button>`).join("")}</div>
        </div>
        <div class="bd-grid">
          <div class="bd-chart" id="bdTrendChart"></div>
          <div class="bd-table"><table>
            <caption class="sr">ボーダーの移り変わり（${esc(BD_CATS.find((c) => c.k === bd.cat).name)}）</caption>
            <thead><tr><th scope="col">${bd.mode === "week" ? "週" : "日"}</th>${BD_RANKS.map((r, i) => `<th scope="col"><i style="--dc:${BD_RANK_COLORS[i]}"></i>${r}位</th>`).join("")}</tr></thead>
            <tbody>${list.map((q, j) => `<tr${j === bd.idx ? ' class="on"' : ""}><th scope="row">${esc(bdRow(q))}</th>${BD_RANKS.map((r) => `<td>${bdNum(q[bd.cat][r - 1])}</td>`).join("")}</tr>`).reverse().join("")}</tbody>
          </table></div>
        </div>
      </section>`;
    $("bdCat").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b || b.dataset.c === bd.cat) return;
      bd.cat = b.dataset.c; renderBorder();
    });
    drawBorderCharts();
  }
  function drawBorderCharts() {
    if (!bd.data || !$("bdRankChart")) return;
    const list = bdList();
    const p = list[bd.idx];
    lineChart($("bdRankChart"), {
      labels: Array.from({ length: 30 }, (_, i) => `${i + 1}`),
      tipTitle: (i) => `${i + 1}位`,
      xTicks: (i) => i === 0 || (i + 1) % 5 === 0,
      xName: "順位",
      series: BD_CATS.map((c) => ({ name: c.name, color: c.color, values: Array.from({ length: 30 }, (_, i) => p[c.k][i] ?? null) }))
    });
    const every = Math.max(1, Math.ceil(list.length / 8));
    lineChart($("bdTrendChart"), {
      labels: list.map(bdShort),
      tipTitle: (i) => bdLabel(list[i], true),
      xTicks: (i) => (list.length - 1 - i) % every === 0,
      mark: bd.idx,
      series: BD_RANKS.map((r, j) => ({ name: `${r}位`, color: BD_RANK_COLORS[j], values: list.map((q) => q[bd.cat][r - 1] ?? null) }))
    });
  }
  let bdResize;
  window.addEventListener("resize", () => { clearTimeout(bdResize); bdResize = setTimeout(() => { if (state.tab === "border" && !$("tab-border").hidden && !$("homeView").hidden) drawBorderCharts(); }, 150); });

  // 折れ線グラフ（SVG）。値の無い所は線を切る。マウス・指・矢印キーで値を表示
  function lineChart(el, { labels, series, tipTitle, xTicks = () => true, xName = "", mark = -1 }) {
    const W = Math.max(300, Math.round(el.clientWidth || 640)), H = 280;
    const m = { l: 40, r: 64, t: 12, b: xName ? 40 : 28 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const n = labels.length;
    const all = series.flatMap((s) => s.values).filter((v) => v !== null);
    const step = niceStep(Math.max(1, ...all) / 4);
    const yMax = Math.max(step, Math.ceil(Math.max(1, ...all) / step) * step);
    const x = (i) => m.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
    const y = (v) => m.t + ih - (ih * v) / yMax;
    const grid = [];
    for (let v = 0; v <= yMax + 1e-9; v += step) grid.push(`<line class="g" x1="${m.l}" x2="${m.l + iw}" y1="${y(v)}" y2="${y(v)}"/><text class="yl" x="${m.l - 6}" y="${y(v)}" dy="4">${fmt(v)}</text>`);
    const xs = labels.map((t, i) => (xTicks(i) ? `<text class="xl" x="${x(i)}" y="${m.t + ih + 18}">${esc(t)}</text>` : "")).join("");
    const half = n > 1 ? iw / (n - 1) / 2 : iw / 2;
    const bx0 = Math.max(m.l, x(mark) - half), bx1 = Math.min(m.l + iw, x(mark) + half); // 選んだ日・週の帯（グラフの外には出さない）
    const band = mark >= 0 ? `<rect class="band" x="${bx0}" y="${m.t}" width="${Math.max(0, bx1 - bx0)}" height="${ih}"/>` : "";
    const lines = series.map((s, si) => {
      let d = "", pen = false;
      s.values.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
      const dots = s.values.map((v, i) => (v === null ? "" : `<circle class="pt" data-s="${si}" data-i="${i}" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4"/>`)).join("");
      return `<g style="--sc:${s.color}"><path class="ln" d="${d}"/>${dots}</g>`;
    }).join("");
    // 線の右端に名前（重ならないようにずらす）
    const ends = series.map((s, si) => { let i = s.values.length - 1; while (i >= 0 && s.values[i] === null) i--; return i < 0 ? null : { si, i, yy: y(s.values[i]) }; }).filter(Boolean).sort((a, b) => a.yy - b.yy);
    for (let k = 1; k < ends.length; k++) if (ends[k].yy - ends[k - 1].yy < 14) ends[k].yy = ends[k - 1].yy + 14;
    const labs = ends.map((e) => `<text class="el" x="${x(e.i) + 8}" y="${e.yy}" dy="4">${esc(series[e.si].name)}</text>`).join("");
    el.innerHTML = `
      <div class="bd-legend">${series.map((s) => `<span><i style="--dc:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>
      <div class="bd-plot">
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(series.map((s) => s.name).join("・"))}の折れ線グラフ（数は下の表にもあります）" tabindex="0">
          ${band}${grid.join("")}<line class="ax" x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/>${xs}
          ${xName ? `<text class="xn" x="${m.l + iw / 2}" y="${H - 4}">${esc(xName)}</text>` : ""}
          <line class="cross" y1="${m.t}" y2="${m.t + ih}" x1="0" x2="0" visibility="hidden"/>
          ${lines}${labs}
          <rect class="hit" x="${m.l - 10}" y="0" width="${iw + 20}" height="${H}"/>
        </svg>
        <div class="bd-tip" hidden></div>
      </div>`;
    const svg = el.querySelector("svg"), tip = el.querySelector(".bd-tip"), cross = el.querySelector(".cross");
    let cur = -1;
    const show = (i) => {
      cur = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute("x1", x(cur)); cross.setAttribute("x2", x(cur)); cross.setAttribute("visibility", "visible");
      for (const c of svg.querySelectorAll(".pt")) c.classList.toggle("on", Number(c.dataset.i) === cur);
      tip.innerHTML = `<b>${esc(tipTitle(cur))}</b>${series.map((s) => `<span><i style="--dc:${s.color}"></i>${esc(s.name)}<em>${bdNum(s.values[cur])}</em></span>`).join("")}`;
      tip.hidden = false;
      const sx = svg.getBoundingClientRect().width / W;
      const px = x(cur) * sx, tw = tip.offsetWidth, pw = el.querySelector(".bd-plot").clientWidth;
      tip.style.left = `${Math.max(0, Math.min(pw - tw, px + (px + 14 + tw > pw ? -tw - 14 : 14)))}px`;
    };
    const hide = () => { cur = -1; tip.hidden = true; cross.setAttribute("visibility", "hidden"); for (const c of svg.querySelectorAll(".pt.on")) c.classList.remove("on"); };
    const idxAt = (cx) => { const r = svg.getBoundingClientRect(); const vx = ((cx - r.left) * W) / r.width; return n === 1 ? 0 : Math.round(((vx - m.l) * (n - 1)) / iw); };
    svg.addEventListener("pointermove", (e) => show(idxAt(e.clientX)));
    svg.addEventListener("pointerdown", (e) => show(idxAt(e.clientX)));
    svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hide(); });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); show(cur < 0 ? (e.key === "ArrowRight" ? 0 : n - 1) : cur + (e.key === "ArrowRight" ? 1 : -1)); }
      else if (e.key === "Escape") hide();
    });
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  // ---------- タブ ----------
  // ★ v91 変更: 上のタブは 譜面・ランキング（デイリー・総合）・記事・その他（曲・ユーザー・いいねボーダー）
  //   name は中の切り替えの名前（daily など）でも、上のタブの名前（rank・more）でもよい。上のタブの時は最後に見ていた物を出す
  function showTab(name) {
    if (name === "rank" || name === "more") name = subTab[name];
    if (name === "border" && $("tabBorder").hidden) name = "songs"; // ★ v59: ボーダーのデータが無いサイト
    if (name === "articles" && $("tabArticles").hidden) name = "charts"; // 記事が無い（テスト中・ファイルで見ている）
    if (name === "archive" && $("tabArchive").hidden) name = "charts"; // ★ v99
    if (!["charts", "daily", "total", "articles", "archive", "songs", "users", "border", "bpm"].includes(name)) name = "charts";
    const group = TAB_GROUP[name] || name;
    if (TAB_GROUP[name]) subTab[group] = name;
    state.tab = name;
    for (const t of document.querySelectorAll(".tabs .tab")) t.setAttribute("aria-selected", String(t.dataset.tab === group));
    $("subRank").hidden = group !== "rank";
    $("subMore").hidden = group !== "more";
    for (const b of document.querySelectorAll(".subtabs .chip")) b.setAttribute("aria-pressed", String(b.dataset.tab === name));
    for (const n of ["charts", "daily", "total", "articles", "archive", "songs", "users", "border", "bpm"]) $("tab-" + n).hidden = n !== name; // ★ v99: 譜面保管所 // ★ v59: いいねボーダー ★ v92: BPM変換
    if (name === "charts") renderCharts();
    if (name === "daily") renderDaily();
    if (name === "total") renderTotal();
    if (name === "articles") mountArticleList($("tab-articles"), false);
    if (name === "archive") renderArchive(); // ★ v99
    if (name === "border") renderBorder();
    if (name === "bpm") mountBpm();
    // ★ v97: iPhone の Safari で、隠れていたタブの選ぶ欄の文字が出ないことがあるので、出した時に描き直させる
    for (const s of $("tab-" + name).querySelectorAll("select")) { const v = s.value; s.style.display = "none"; void s.offsetHeight; s.style.display = ""; s.value = v; }
    syncTabUrl(name); // ★ v100
  }
  // ★ v100 追加: 一覧（トップ）を見ている時は、URL を今のタブにする（履歴は増やさない）
  function syncTabUrl(name) {
    if (!SITE || routeFromLocation().type !== "home") return;
    try {
      const want = new URL(TAB_PATH[name] || "", ROOT_URL);
      if (want.pathname === location.pathname) return;
      history.replaceState({ ...(history.state || {}), type: "home", tab: name }, "", want);
    } catch {}
  }
  // ★ v92 追加: BPM変換（assets/bpm.js を初めて開いた時に読む）
  let bpmLoading = null;
  function mountBpm() {
    if (window.CVBpm) { window.CVBpm.mount($("tab-bpm")); return; }
    if (!bpmLoading) {
      bpmLoading = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = new URL(`assets/bpm.js${APP_VER ? `?v=${encodeURIComponent(APP_VER)}` : ""}`, ROOT_URL).href;
        s.onload = () => (window.CVBpm ? res() : rej(new Error("bpm")));
        s.onerror = rej;
        document.head.appendChild(s);
      }).catch((e) => { bpmLoading = null; throw e; });
    }
    bpmLoading.then(() => window.CVBpm.mount($("tab-bpm"))).catch(() => {
      const p = $("bpmLoading"); if (p) p.textContent = "BPM変換を読み込めませんでした。ページを読み直してください。";
    });
  }
  document.querySelector(".tabs").addEventListener("click", (e) => { const t = e.target.closest(".tab"); if (t) { showTab(t.dataset.tab); window.scrollTo({ top: 0 }); } });
  for (const id of ["subRank", "subMore"]) $(id).addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (b) showTab(b.dataset.tab); });
  function goCharts(patch) {
    resetFilters(false);
    Object.assign(state, patch);
    syncInputs();
    state.tab = "charts";
    go({ type: "home" });
  }

  // ---------- 曲 ----------
  function diffCounts(d) {
    return `<span class="counts" aria-label="難易度別の譜面数">${[...DIFFS, OTHER].filter((k) => k !== OTHER || d[OTHER])
      .map((k) => `<span class="${d[k] ? "" : "zero"}" style="--dc:${DIFF_COLOR[k] || "var(--d-other)"}" title="${k === OTHER ? "その他" : k}">${d[k] || 0}</span>`).join("")}</span>`;
  }
  function renderSongs() {
    const q = norm($("songQ").value);
    const hasOnly = $("songHasOnly").checked;
    const list = songStats.filter((s) => (!hasOnly || s.charts > 0) && (!q || norm(s.name === OTHER ? "その他" : s.name).includes(q) || (s.name === OTHER && [...s.musics].some((m) => norm(m).includes(q)))));
    const sort = $("songSort").value;
    if (sort === "count") list.sort((a, b) => b.charts - a.charts || a.idx - b.idx);
    else if (sort === "name") list.sort((a, b) => (a.name === OTHER) - (b.name === OTHER) || a.name.localeCompare(b.name, "ja"));
    else list.sort((a, b) => a.idx - b.idx);
    const showJk = hasJackets(); // ★ v32: ジャケットがある時だけ（ファイルを読み込んで見る時は出さない）
    $("songList").innerHTML = list.map((s) => {
      const isOther = s.name === OTHER;
      const sub = isOther
        ? `曲リストに無い曲名：${esc([...s.musics].slice(0, 8).join("、"))}${s.musics.size > 8 ? ` ほか${s.musics.size - 8}曲` : ""}`
        : (s.charts ? `譜面 ${s.charts}件` : "譜面はまだありません");
      return `<button type="button" class="item ${showJk ? "song" : ""} ${isOther ? "other" : ""}" data-song="${esc(s.name)}" ${s.charts ? "" : "disabled"}>
        ${showJk ? jacketHtml(isOther ? "" : s.name) : ""}
        <span><span class="name">${esc(isOther ? "その他" : s.name)}</span><span class="sub">${sub}</span></span>
        ${diffCounts(s.d)}
      </button>`;
    }).join("") || `<div class="none">見つかりませんでした</div>`;
  }
  ["input", "change"].forEach((ev) => { $("songQ").addEventListener(ev, renderSongs); $("songSort").addEventListener(ev, renderSongs); $("songHasOnly").addEventListener(ev, renderSongs); });
  $("songList").addEventListener("click", (e) => { const b = e.target.closest(".item"); if (b && !b.disabled) goCharts({ song: b.dataset.song }); });

  // ---------- 投稿者 ----------
  function renderUsers() {
    const q = norm($("userQ").value);
    const list = [...userStats.values()].filter((u) => !q || norm(u.name).includes(q));
    const k = $("userSort").value;
    list.sort(k === "name" ? (a, b) => a.name.localeCompare(b.name, "ja") : (a, b) => b[k] - a[k] || b.charts - a.charts);
    $("userList").innerHTML = list.map((u) => `
      <a class="item" href="${esc(linkTo({ type: "user", id: u.id }))}" data-go="user" data-id="${esc(u.id)}" style="color:inherit;text-decoration:none">
        <span class="name">${avatarHtml(u.id, "lg")}<span>${esc(u.name)}</span></span>
        <span class="ustats">
          <span class="num"><span class="v">${fmt(u.charts)}</span><span class="k">譜面</span></span>
          <span class="num"><span class="v">${fmt(u.plays)}</span><span class="k">合計プレイ</span></span>
          <span class="num"><span class="v">${fmt(u.likes)}</span><span class="k">合計いいね</span></span>
        </span>
      </a>`).join("") || `<div class="none">名前を公開している人はまだいません。Discord の /mypage で公開できます。</div>`;
  }
  ["input", "change"].forEach((ev) => { $("userQ").addEventListener(ev, renderUsers); $("userSort").addEventListener(ev, renderUsers); });

  // ---------- 譜面のページ ----------
  function relList(list) {
    return `<div class="rel">${list.map((c) => `<a href="${esc(linkTo({ type: "chart", id: c.id }))}" data-go="chart" data-id="${esc(c.id)}">${diffBox(c)}<span class="t">${esc(c.title || "名称未設定")}</span><span class="n">${fmt(c.plays)}プレイ</span></a>`).join("")}</div>`;
  }
  // ★ v54 追加: Discord の文字装飾（説明・自己紹介）。中身はすべて esc してから組み立てるので、HTML は入らない
  //   太字 **  斜体 * _  下線 __  打ち消し ~~  ネタバレ ||  コード ` ```  見出し # ## ###  小さい文字 -#  引用 > >>>  箇条書き - * 1.
  //   リンク [文字](https://…)・<https://…>・そのままの URL。\* のように \ を付けると記号のまま出す
  const MD_URL = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/y;
  function mdLink(url, inner) {
    return `<a href="${esc(url)}" target="_blank" rel="noopener nofollow ugc">${inner}</a>`;
  }
  function mdUrl(m) { // 文の終わりの記号・対になっていない ) は URL に入れない（v43 と同じ）
    let u = m;
    while (/[.,!?:;*~]$/.test(u) || (u.endsWith(")") && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length)) u = u.slice(0, -1);
    return u.length > 8 ? u : null;
  }
  const MD_RULES = [
    [/\\([^A-Za-z0-9\s])/y, (m) => esc(m[1])],
    [/(`+)([\s\S]*?[^`])\1(?!`)/y, (m) => `<code class="md-code">${esc(m[2].replace(/^ ([\s\S]*\S[\s\S]*) $/, "$1"))}</code>`],
    [/\[([^\[\]\n]+)\]\(\s*<?(https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)>?\s*\)/y, (m, lk) => lk ? null : mdLink(m[2], mdInline(m[1], true))],
    [/<(https?:\/\/[^\s<>]+)>/y, (m, lk) => lk ? null : mdLink(m[1], esc(m[1]))],
    [/\*\*((?:\\[\s\S]|[^\\])+?)\*\*(?!\*)/y, (m, lk) => `<strong>${mdInline(m[1], lk)}</strong>`],
    [/__((?:\\[\s\S]|[^\\])+?)__(?!_)/y, (m, lk) => `<u>${mdInline(m[1], lk)}</u>`],
    [/\b_((?:__|\\[\s\S]|[^\\_])+?)_\b|\*(?=\S)((?:\*\*|\\[\s\S]|\s+(?:\\[\s\S]|[^\s*\\]|\*\*)|[^\s*\\])+?)\*(?!\*)/y, (m, lk) => `<em>${mdInline(m[1] ?? m[2], lk)}</em>`],
    [/~~([\s\S]+?)~~/y, (m, lk) => `<s>${mdInline(m[1], lk)}</s>`],
    [/\|\|([\s\S]+?)\|\|/y, (m, lk) => `<span class="md-spoiler" tabindex="0" role="button" aria-label="ネタバレ（押すと表示）">${mdInline(m[1], lk)}</span>`]
  ];
  function mdInline(src, inLink = false) {
    let out = "", text = "", i = 0;
    const flush = () => { out += esc(text); text = ""; };
    while (i < src.length) {
      let done = false;
      if (!inLink && (src[i] === "h" || src[i] === "H")) {
        MD_URL.lastIndex = i;
        const m = MD_URL.exec(src);
        const u = m && mdUrl(m[0]);
        if (u && (i === 0 || !/[A-Za-z0-9]/.test(src[i - 1]))) { flush(); out += mdLink(u, esc(u)); i += u.length; continue; }
      }
      if ("\\`[<*_~|".includes(src[i])) {
        for (const [re, fn] of MD_RULES) {
          re.lastIndex = i;
          const m = re.exec(src);
          if (!m) continue;
          const html = fn(m, inLink);
          if (html == null) continue;
          flush(); out += html; i += m[0].length; done = true; break;
        }
      }
      if (!done) text += src[i++];
    }
    flush();
    return out;
  }
  // 行ごとの装飾。ブロック（見出し・引用・箇条書き・コード）の後ろの改行は、pre-wrap で空行が増えないように取る
  function mdBlocks(src, inQuote = false) {
    const lines = src.split("\n");
    let out = "", buf = [];
    const flushText = () => { if (buf.length) { out += mdInline(buf.join("\n")); buf = []; } };
    for (let k = 0; k < lines.length; k++) {
      const line = lines[k];
      let m;
      if (!inQuote && /^>>> /.test(line)) {
        flushText();
        out += `<blockquote class="md-quote">${mdBlocks([line.slice(4), ...lines.slice(k + 1)].join("\n"), true)}</blockquote>`;
        return out;
      }
      if (!inQuote && /^> /.test(line)) {
        flushText();
        const q = [];
        while (k < lines.length && /^> /.test(lines[k])) q.push(lines[k++].slice(2));
        k--;
        out += `<blockquote class="md-quote">${mdBlocks(q.join("\n"), true)}</blockquote>`;
        continue;
      }
      if ((m = /^(#{1,3}) (.*\S.*)$/.exec(line))) { flushText(); out += `<span class="md-h md-h${m[1].length}">${mdInline(m[2].trim())}</span>`; continue; }
      if ((m = /^-# (.*\S.*)$/.exec(line))) { flushText(); out += `<span class="md-sub">${mdInline(m[1].trim())}</span>`; continue; }
      if (/^ *(?:[-*]|\d{1,9}\.) +\S/.test(line)) {
        flushText();
        const items = [];
        while (k < lines.length && (m = /^( *)([-*]|\d{1,9}\.) +(.*\S.*)$/.exec(lines[k]))) { items.push({ lv: Math.min(Math.floor(m[1].length / 2), 3), ol: m[2] !== "-" && m[2] !== "*" ? parseInt(m[2], 10) : null, t: m[3] }); k++; }
        k--;
        let html = "", cur = null;
        for (const it of items) {
          const tag = it.ol != null ? "ol" : "ul";
          if (!cur || cur.tag !== tag) { if (cur) html += `</${cur.tag}>`; cur = { tag }; html += tag === "ol" ? `<ol class="md-list" start="${it.ol}">` : `<ul class="md-list">`; }
          html += `<li class="md-lv${it.lv}">${mdInline(it.t)}</li>`;
        }
        out += html + `</${cur.tag}>`;
        continue;
      }
      buf.push(line);
    }
    flushText();
    return out;
  }
  function mdHtml(text) {
    const src = String(text ?? "").replace(/\r\n?/g, "\n");
    let out = "", last = 0;
    const re = /```(?:([A-Za-z0-9_+\-.#]+)?\n)?\n*([\s\S]*?)\n*```/g;
    for (let m; (m = re.exec(src));) {
      if (!m[2]) continue; // 中身が空の ``` は文字のまま
      out += mdBlocks(src.slice(last, m.index).replace(/\n$/, "")) + `<pre class="md-pre"><code>${esc(m[2])}</code></pre>`;
      last = re.lastIndex;
      if (src[last] === "\n") last++;
    }
    return out + mdBlocks(src.slice(last));
  }
  // ★ v43 追加: 譜面の説明（作者が /mypage で書いた文。改行はそのまま、http(s) の URL はリンクにする）
  function noteHtml(c) {
    const text = typeof c.note === "string" ? c.note.trim() : "";
    if (!text) return "";
    return `<section class="cnote"><h3>説明</h3><div class="md">${mdHtml(text)}</div></section>`; // ★ v54 変更: Discord の文字装飾を表示する
  }
  function shareHtml(label) {
    return SITE ? `<div class="share"><button class="btn" type="button" data-share>${label}</button></div>` : "";
  }
  function renderChartPage(c) {
    document.title = `${c.title || "名称未設定"}（${c.difficulty} ${lvText(c)}）｜Chart Viewer`;
    const guildId = D.guild?.id;
    const threadUrl = guildId && /^\d+$/.test(guildId) && c.thread && /^\d+$/.test(c.thread) ? `https://discord.com/channels/${guildId}/${c.thread}` : null;
    // ★ v29 追加: 関連する譜面（作者が選んだもの）。ほかの一覧には重ねて出さない
    const rel = (Array.isArray(c.rel) ? c.rel : []).map((id) => chartById.get(id)).filter((x) => x && x !== c);
    const relIds = new Set(rel.map((x) => x.id));
    const sameAuthor = c.author ? charts.filter((x) => x.author === c.author && x !== c && !relIds.has(x.id)).sort((a, b) => b.order - a.order).slice(0, 8) : [];
    const sameSong = c.song !== OTHER ? charts.filter((x) => x.song === c.song && x !== c && !relIds.has(x.id)).sort((a, b) => b.plays - a.plays).slice(0, 8) : [];
    const jk = chartJacketUrl(c); // ★ v32 追加: 曲のジャケット（★ v34: 一覧の行と同じ探し方を関数にした）
    $("chartView").innerHTML = `
      <a class="back" href="${esc(linkTo({ type: "home" }))}" data-go="back">戻る</a>
      <div class="chart-head${jk ? " has-jk" : ""}" style="--dc:${DIFF_COLOR[c.dkey] || "var(--d-other)"}">${diffBox(c)}<div><h2>${esc(c.title || "名称未設定")}</h2><div class="music">${esc(c.music || "曲名不明")}</div></div>${jk ? `<img class="jk-head" src="${esc(jk)}" alt="${esc(c.music || "")} のジャケット" decoding="async">` : ""}</div>
      <dl class="kv">
        <dt>譜面ID</dt><dd><code>${esc(c.id)}</code><button class="copy" type="button" data-copy="${esc(c.id)}">コピー</button></dd>
        <dt>投稿者</dt><dd>${authorHtml(c, true, false)}</dd>
        ${c.collab.length ? `<dt>合作</dt><dd class="collab">${c.collab.map((k) => `<span class="who">${avatarHtml(k)}${userLink(k)}</span>`).join("")}</dd>` : ""}
        <dt>レベル</dt><dd><span class="big">${esc(lvText(c))}</span><span class="note">${esc(c.difficulty || "")}</span></dd>
        <dt>曲</dt><dd>${esc(c.music || "不明")}${c.song === OTHER ? '<span class="note">（曲リストに無いので「その他」に入ります）</span>' : ""}</dd>
        <dt>プレイ数</dt><dd><span class="big">${fmt(c.plays)}</span></dd>
        <dt>いいね</dt><dd><span class="big">${fmt(c.likes)}</span></dd>
        ${c.daily > 0 ? `<dt>デイリー</dt><dd><span class="big">+${fmt(c.daily)}</span><span class="note">${fmt(daily.rank.get(c.id))}位${dailyPeriod() ? `（${dailyPeriod().start} 4:00〜${dailyPeriod().end} 4:00 に増えたいいね）` : ""}</span></dd>` : ""}
        <dt>スレッド</dt><dd>${threadUrl ? `<a href="${threadUrl}" target="_blank" rel="noopener">Discord で開く</a>` : '<span class="note">なし</span>'}</dd>
      </dl>
      ${shareHtml("このページを共有")}
      ${noteHtml(c)}
      ${rel.length ? `<h3>関連する譜面</h3>${relList(rel)}` : ""}
      ${imageSectionHtml(c)}
      ${accuracyHtml(c)}
      ${chartArticlesHtml(c)}
      ${sameAuthor.length ? `<h3>${esc(c.authorName)} さんのほかの譜面</h3>${relList(sameAuthor)}` : ""}
      ${sameSong.length ? `<h3>同じ曲のほかの譜面</h3>${relList(sameSong)}` : ""}`;
    setupImageViewer(c);
    loadAccuracy(c); // ★ v53 追加: 精度ランキングは別のファイルから読む
  }

  // ---------- ★ v38 追加: 精度ランキング（スレッドに送られたリザルト画面から読んだ数。名前を公開している人だけ） ----------
  const JUDGES = [["p", "PERFECT"], ["g", "GREAT"], ["gd", "GOOD"], ["b", "BAD"], ["m", "MISS"]];
  const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= 99999;
  // ★ v48 変更: 精度％ ＝ (PERFECT×1 + GREAT×0.5 + GOOD×0.2 + BAD×0.1) ÷ 合計ノーツ数 × 101（AP が 101.00%）
  const accPercent = (a) => { const t = a.p + a.g + a.gd + a.b + a.m; return t > 0 ? ((a.p + a.g * 0.5 + a.gd * 0.2 + a.b * 0.1) / t) * 101 : 0; };
  const pctText = (v) => (Math.floor(v * 100 + 1e-9) / 100).toFixed(2); // ★ v48 変更: 小数第二位まで（切り捨て）
  function accuracyHtml(c) {
    // ★ v53: 精度ランキングが別のファイルにある時は、読み込むまで場所だけ取っておく（loadAccuracy が中身を入れる）
    if (!Array.isArray(c.acc) && c.accN > 0) return `<section class="acc" id="acc" data-wait="${esc(c.id)}" hidden></section>`;
    const list = (Array.isArray(c.acc) ? c.acc : []).filter((a) => a && user(a.u) && JUDGES.every(([k]) => isCount(a[k])))
      .map((a) => ({ ...a, pct: accPercent(a) })).sort((x, y) => y.pct - x.pct); // ★ v41: 精度％の高い順
    if (!list.length) return "";
    let rank = 0, prev = null;
    const rows = list.map((a, i) => {
      if (prev === null || Math.abs(a.pct - prev) > 1e-9) { rank = i + 1; prev = a.pct; } // 精度％が同じなら同じ順位
      const tag = a.g + a.gd + a.b + a.m === 0 ? '<span class="acc-tag ap" title="ALL PERFECT">AP</span>'
        : a.gd + a.b + a.m === 0 ? '<span class="acc-tag fc" title="FULL COMBO">FC</span>' : "";
      const cls = a.g + a.gd + a.b + a.m === 0 ? " ap" : a.gd + a.b + a.m === 0 ? " fc" : "";
      // ★ v42 変更: 1〜3位の行に r1・r2・r3 を付ける（番号を金・銀・銅の色にする）
      return `<li class="acc-row${rank <= 3 ? ` top r${rank}` : ""}"><span class="acc-rk">${rank}</span><span class="acc-who">${avatarHtml(a.u)}${userLink(a.u)}${tag}</span><span class="acc-pct${cls}">${pctText(a.pct)}<small>%</small></span>${JUDGES.map(([k, label]) => `<span class="acc-n j-${k}${a[k] === 0 && k !== "p" ? " zero" : ""}" data-l="${label}">${fmt(a[k])}</span>`).join("")}</li>`;
    }).join("");
    return `
      <section class="acc" id="acc">
        <h3>精度ランキング</h3>
        <ol class="acc-list">
          <li class="acc-row acc-head" aria-hidden="true"><span class="acc-rk">順位</span><span class="acc-who">プレイヤー</span><span class="acc-pct">精度</span>${JUDGES.map(([k, label]) => `<span class="acc-n j-${k}">${label}</span>`).join("")}</li>
          ${rows}
        </ol>
      </section>`;
  }

  // ★ v53 追加: 精度ランキングを data/acc/<譜面ID>.json から読んで、譜面のページに入れる（1回読んだら覚えておく）
  const ACC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  async function loadAccuracy(c) {
    if (Array.isArray(c.acc) || !(c.accN > 0) || !SITE || !ACC_ID_RE.test(String(c.id || ""))) return;
    try {
      const res = await fetch(new URL(`data/acc/${c.id}.json`, ROOT_URL), { cache: "no-cache" }); // ページを移った後でもサイトの一番上から指す
      const list = res.ok ? await res.json() : null;
      c.acc = Array.isArray(list) ? list : [];
    } catch { return; }
    const slot = document.querySelector(`#chartView section.acc[data-wait="${CSS.escape(c.id)}"]`);
    if (slot) slot.outerHTML = accuracyHtml(c);
  }

  // ---------- 譜面画像（ドラッグで移動・ホイールや2本指で拡大縮小） ----------
  const IMG_RE = /^i\/[\w-]+\.(png|jpe?g|webp)$/;
  let iv = null; // 表示中の譜面画像
  function imageSectionHtml(c) {
    if (!c.img || !IMG_RE.test(c.img)) return "";
    const url = new URL(c.img, ROOT_URL).href; // サイトの一番上からの場所（譜面のページに移った後でも正しく指す）
    return `
      <section class="cimg" id="cimg">
        <h3>譜面画像</h3>
        <div class="cimg-bar">
          <button class="btn" type="button" data-iz="out" aria-label="縮小">−</button>
          <span class="zoom" id="cimgZoom">100%</span>
          <button class="btn" type="button" data-iz="in" aria-label="拡大">＋</button>
          <button class="btn" type="button" data-iz="all">全体</button>
          <button class="btn" type="button" data-iz="height">高さ合わせ</button>
          <button class="btn" type="button" data-iz="one">等倍</button>
          <span class="sp"></span>
          <button class="btn" type="button" data-iz="full" id="cimgFull">全画面</button>
          <a class="btn" href="${esc(url)}" target="_blank" rel="noopener">画像だけを開く</a>
        </div>
        <div class="cimg-cols" id="cimgCols" hidden></div>
        <div class="cimg-box" id="cimgBox">
          <button class="btn primary cimg-close" type="button" data-iz="full">閉じる</button>
          <div class="cimg-view" id="cimgView"><img id="cimgImg" alt="${esc(c.title || "譜面")}の譜面画像" src="${esc(url)}" decoding="async" draggable="false"></div>
        </div>
        <p class="cimg-note" id="cimgNote">ドラッグで移動、ホイールまたは2本指で拡大縮小できます。${c.imgW && c.imgH ? `（${fmt(c.imgW)} × ${fmt(c.imgH)} px）` : ""}</p>
      </section>`;
  }
  // ★ v53 追加: Bot が記録した列の場所（画像を WebP にして小さくした時は、画像の中の情報が消えるので、こちらを使う）
  function colsFromData(c, img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    if (!Array.isArray(c?.imgCols) || c.imgCols.length < 2 || c.imgCols.length > 50) return null;
    const rects = [];
    for (const r of c.imgCols) {
      if (!Array.isArray(r) || r.length !== 4 || !r.every((v) => Number.isInteger(v) && v >= 0)) return null;
      const [x, y, w, h] = r;
      if (w <= 0 || h <= 0 || x + w > W || y + h > H) return null;
      rects.push({ x, y, w, h });
    }
    return rects;
  }
  // Chart Maker の画像に埋め込まれている「列の並べ方」を読む（無ければ null）
  function readChartLayout(img) {
    try {
      const W = img.naturalWidth, H = img.naturalHeight;
      if (W < 64 || H < 10) return null;
      const cv = document.createElement("canvas");
      cv.width = W; cv.height = Math.min(32, H);
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, H - cv.height, W, cv.height, 0, 0, W, cv.height);
      const last = ctx.getImageData(0, cv.height - 1, W, 1).data;
      let len = 0;
      for (let b = 0; b < 16; b++) len = (len | ((last[b * 4] & 3) << (b * 2))) >>> 0;
      const MAGIC = "PJSK_TS1:";
      if (len <= MAGIC.length) return null;
      const rows = Math.ceil((16 + len * 2) / W);
      if (rows > Math.min(32, Math.floor(H / 4))) return null;
      const data = ctx.getImageData(0, cv.height - rows, W, rows).data;
      const at = (k) => (((rows - 1 - Math.floor(k / W)) * W) + (k % W)) * 4;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        const i1 = at(16 + i * 2), i2 = at(17 + i * 2);
        bytes[i] = (data[i1] & 3) | ((data[i1 + 1] & 3) << 2) | ((data[i2] & 3) << 4) | ((data[i2 + 1] & 3) << 6);
      }
      const text = new TextDecoder().decode(bytes);
      if (!text.startsWith(MAGIC)) return null;
      const lay = JSON.parse(text.slice(MAGIC.length)).lay;
      if (!lay || lay.m !== "grid" || !(lay.n > 1)) return null;
      const s = lay.s || 1, g = lay.g || 0, top = (lay.hh || 0) + g;
      const rects = [];
      for (let k = 0; k < lay.n; k++) {
        const x1 = Math.round((g + k * (lay.cw + g)) * s), x2 = Math.round((g + k * (lay.cw + g) + lay.cw) * s);
        const y1 = Math.round(top * s), y2 = Math.round((top + lay.ch) * s);
        if (x2 > W || y2 > H || x2 <= x1 || y2 <= y1) return null;
        rects.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      }
      return rects;
    } catch { return null; }
  }
  function setupImageViewer(c) {
    iv = null;
    const view = $("cimgView");
    if (!view) return;
    const img = $("cimgImg"), box = $("cimgBox"), sec = $("cimg");
    const st = iv = { s: 1, x: 0, y: 0, rects: null, box };
    const apply = () => { img.style.transform = `translate(${st.x}px, ${st.y}px) scale(${st.s})`; $("cimgZoom").textContent = `${Math.round(st.s * 100)}%`; };
    const size = () => ({ w: img.naturalWidth, h: img.naturalHeight, vw: view.clientWidth, vh: view.clientHeight });
    const fitAll = () => { const z = size(); if (!z.w) return; st.s = Math.min((z.vw - 20) / z.w, (z.vh - 20) / z.h, 1.5); st.x = Math.max(10, (z.vw - z.w * st.s) / 2); st.y = Math.max(10, (z.vh - z.h * st.s) / 2); apply(); };
    const fitHeight = () => { const z = size(); if (!z.h) return; st.s = (z.vh - 20) / z.h; st.x = 10; st.y = 10; apply(); };
    const zoomAt = (f, cx, cy) => { const ns = Math.min(4.5, Math.max(0.02, st.s * f)); const k = ns / st.s; st.x = cx - (cx - st.x) * k; st.y = cy - (cy - st.y) * k; st.s = ns; apply(); };
    // 列へ移動：その列の一番下（譜面の始まり側）を、読める大きさで見せる
    const jump = (k) => {
      const rc = st.rects && st.rects[k]; if (!rc) return;
      const z = size();
      st.s = Math.min(1.5, Math.max(0.1, (z.vw - 20) / (rc.w * 1.6)));
      st.x = (z.vw - rc.w * st.s) / 2 - rc.x * st.s;
      st.y = Math.min(10, z.vh - 10 - (rc.y + rc.h) * st.s);
      apply();
    };
    const setFull = (on) => { box.classList.toggle("full", on); $("cimgFull").textContent = on ? "全画面を閉じる" : "全画面"; requestAnimationFrame(fitAll); };
    st.setFull = setFull;
    const onLoad = () => {
      st.rects = colsFromData(c, img) || readChartLayout(img); // ★ v53: Bot が記録した列の場所を先に使う
      const cols = $("cimgCols");
      if (st.rects && st.rects.length > 1) {
        cols.innerHTML = st.rects.map((_, k) => `<button class="btn" type="button" data-ic="${k}">${k + 1}列目</button>`).join("");
        cols.hidden = false;
        jump(0);
      } else fitAll();
    };
    if (img.complete && img.naturalWidth) onLoad(); else img.addEventListener("load", onLoad, { once: true });
    img.addEventListener("error", () => { $("cimgNote").textContent = "譜面画像を読み込めませんでした。"; }, { once: true });
    sec.addEventListener("click", (e) => {
      const b = e.target.closest("[data-iz],[data-ic]"); if (!b) return;
      if (b.dataset.ic != null) return jump(Number(b.dataset.ic));
      const z = size();
      const act = { in: () => zoomAt(1.25, z.vw / 2, z.vh / 2), out: () => zoomAt(0.8, z.vw / 2, z.vh / 2), all: fitAll, height: fitHeight, one: () => { st.s = 1; st.x = 10; st.y = 10; apply(); }, full: () => setFull(!box.classList.contains("full")) }[b.dataset.iz];
      if (act) act();
    });
    view.addEventListener("wheel", (e) => { e.preventDefault(); const r = view.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    // マウス・タッチ共通：1本指で移動、2本指で拡大縮小
    const pts = new Map();
    let drag = null, pinch = null;
    view.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      view.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { drag = { x: e.clientX - st.x, y: e.clientY - st.y }; view.classList.add("dragging"); }
      else if (pts.size === 2) {
        const [a, b] = [...pts.values()]; const r = view.getBoundingClientRect();
        pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, s: st.s, x: st.x, y: st.y };
      }
    });
    view.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()]; const r = view.getBoundingClientRect();
        const ns = Math.min(4.5, Math.max(0.02, pinch.s * Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d));
        const k = ns / pinch.s, cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
        st.x = cx - (pinch.cx - pinch.x) * k; st.y = cy - (pinch.cy - pinch.y) * k; st.s = ns; apply();
      } else if (drag) { st.x = e.clientX - drag.x; st.y = e.clientY - drag.y; apply(); }
    });
    const end = (e) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size === 1) { const p = [...pts.values()][0]; pinch = null; drag = { x: p.x - st.x, y: p.y - st.y }; }
      else if (pts.size === 0) { drag = null; pinch = null; view.classList.remove("dragging"); }
    };
    view.addEventListener("pointerup", end);
    view.addEventListener("pointercancel", end);
  }
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && iv && iv.box.classList.contains("full")) iv.setFull(false); });

  // ---------- マイページ ----------
  function renderUserPage(key) {
    const u = user(key);
    const st = userStats.get(key);
    document.title = `${u.name || "名前なし"}｜Chart Viewer`;
    const color = u.color && /^#[0-9a-fA-F]{6}$/.test(u.color) ? u.color : null;
    const own = charts.filter((c) => c.author === key || c.collab.includes(key)); // ★ v29 変更: 合作した譜面も出す
    const pinned = (u.pinned || []).map((id) => chartById.get(id)).filter((c) => c && (c.author === key || c.collab.includes(key))); // ★ v35 変更: 合作した譜面も
    const links = (u.links || []).filter((l) => l && /^https:\/\//i.test(l.url))
      .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener nofollow">${esc(l.label || l.url)}</a>`).join("");
    $("userView").innerHTML = `
      <a class="back" href="${esc(linkTo({ type: "home" }))}" data-go="back">戻る</a>
      <header class="profile"${color ? ` style="--uc:${color}"` : ""}>
        ${avatarHtml(key, "xl")}
        <div>
          <h2>${esc(u.name || "名前なし")}</h2>
          ${u.bio ? `<div class="bio md">${mdHtml(u.bio)}</div>` : ""}
          ${links ? `<div class="links">${links}</div>` : ""}
        </div>
      </header>
      <div class="figures">
        <span class="num"><span class="v">${fmt(st.charts)}</span><span class="k">投稿した譜面</span></span>
        <span class="num"><span class="v">${fmt(st.plays)}</span><span class="k">合計プレイ</span></span>
        <span class="num"><span class="v">${fmt(st.likes)}</span><span class="k">合計いいね</span></span>
      </div>
      ${shareHtml("このページを共有")}
      ${pinned.length ? `<h3>おすすめの譜面</h3><div class="rows">${pinned.map(rowHtml).join("")}</div>` : ""}
      ${userArticlesHtml(key)}
      <div class="toolbar">
        <div class="result"><b>${fmt(own.length)}</b>件の譜面</div>
        <select class="field" id="userPageSort" aria-label="並び順">
          ${[["new", "登録が新しい順"], ["plays", "プレイ数が多い順"], ["likes", "いいねが多い順"], ["lvDesc", "レベルが高い順"], ["lvAsc", "レベルが低い順"]]
            .map(([v, t]) => `<option value="${v}" ${v === userPageSort ? "selected" : ""}>${t}</option>`).join("")}
        </select>
      </div>
      <div class="rows">${own.sort(sorter(userPageSort)).map(rowHtml).join("") || '<div class="none">まだ譜面はありません</div>'}</div>`;
    $("userPageSort").addEventListener("change", (e) => { userPageSort = e.target.value; renderUserPage(key); });
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-share]")) sharePage();
  });
  // ★ 追加: スマートフォンなどでは端末の共有画面を出す（使えない時やパソコンでは URL をコピー）
  async function sharePage() {
    const url = location.href;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ title: document.title, url }); return; }
      catch (err) { if (err && err.name === "AbortError") return; }
    }
    copyText(url, "このページのURLをコピーしました");
  }

  async function copyText(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); } catch { toast("コピーできませんでした"); }
  }
  let toastTimer;
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  // アイコンが読み込めない時は頭文字にする
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("avatar")) return;
    const span = document.createElement("span");
    span.className = img.className;
    span.textContent = img.dataset.initial || "?";
    img.replaceWith(span);
  }, true);

  // ---------- ★ v72 追加: 読みもの（記事） ----------
  //   記事は Bot の /article で載せたもの（サイトの「記事を書く」で作ったファイル）。一覧に出す分は charts.json の articles、
  //   本文は記事ごとのファイル data/r/<記事ID>.json（記事のページを開いた時だけ読む）。画像は ri/ に置いてある
  const ART_KINDS = { guide: "作り方・コツ", pick: "譜面紹介", news: "お知らせ", column: "コラム" };
  // ★ v78 追加: タグ（種類）は /managearticle で作れるので、charts.json の artKinds（並び順）から作り直す。色は style の --kc で付ける
  const ART_COLORS = { guide: "#12756c", pick: "#2b62b8", news: "#a35f00", column: "#4b5468" };
  function setArtKinds(list) {
    if (!Array.isArray(list)) return;
    const ok = list.filter((t) => t && typeof t.id === "string" && /^[a-z0-9_-]{1,20}$/.test(t.id) && typeof t.label === "string" && t.label && /^#[0-9a-f]{6}$/i.test(t.color || ""));
    if (!ok.length) return;
    for (const k of Object.keys(ART_KINDS)) delete ART_KINDS[k];
    for (const k of Object.keys(ART_COLORS)) delete ART_COLORS[k];
    for (const t of ok) { ART_KINDS[t.id] = t.label.slice(0, 20); ART_COLORS[t.id] = t.color; }
  }
  const artFallbackKind = () => (Object.prototype.hasOwnProperty.call(ART_KINDS, "column") ? "column" : Object.keys(ART_KINDS).slice(-1)[0]);
  const kst = (k) => (ART_COLORS[k] ? ` style="--kc:${ART_COLORS[k]}"` : "");
  const ART_ID = /^[a-z0-9]{10}$/;
  const ART_IMG = /^ri\/[0-9a-f]{16}\.(webp|png|jpg)$/;
  const artImgUrl = (p) => (typeof p === "string" && ART_IMG.test(p) ? new URL(p, ROOT_URL).href : null);
  const artDate = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}` : ""; };
  const artBodies = new Map(); // 読み込んだ本文（記事ID → blocks）
  const artState = { kind: "", q: "", shown: 30 };
  function setArticles() {
    const list = Array.isArray(D.articles) ? D.articles : [];
    setArtKinds(D.artKinds); // ★ v78
    articles = list.filter((a) => a && ART_ID.test(String(a.id)) && typeof a.t === "string" && user(a.a))
      .map((a) => ({ ...a, kind: Object.prototype.hasOwnProperty.call(ART_KINDS, a.k) ? a.k : artFallbackKind(), cs: Array.isArray(a.cs) ? a.cs : [], hay: norm([a.t, a.l, userName(a.a)].join(" ")) }));
    articleById = new Map(articles.map((a) => [a.id, a]));
    renderFeature();
    // ★ v91 追加: 上のタブの「記事」（記事を出すサイトの時だけ）
    $("tabArticles").hidden = !SITE || ART_OFF;
    $("cntArts").textContent = articles.length ? fmt(articles.length) : "";
  }
  function artCoverHtml(a, cls = "") {
    const u = artImgUrl(a.cv);
    return u ? `<img class="acv ${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async">` : `<span class="acv none ${cls}" aria-hidden="true"></span>`;
  }
  const kmark = (a) => `<span class="kmark">${esc(ART_KINDS[a.kind])}</span>`;
  function artByline(a, withAvatar = true) {
    return `<span class="byline">${withAvatar ? avatarHtml(a.a) : ""}<span class="who">${esc(userName(a.a))}</span><span class="d">${esc(artDate(a.d))}</span></span>`;
  }
  // 小さい記事のカード（読みものの帯・マイページ・ほかの記事）
  function artSmallHtml(a) {
    return `<a class="fs k-${a.kind}"${kst(a.kind)} href="${esc(linkTo({ type: "article", id: a.id }))}" data-go="article" data-id="${esc(a.id)}">${artCoverHtml(a)}<span class="body">${kmark(a)}<span class="t">${esc(a.t)}</span>${artByline(a, false)}</span></a>`;
  }
  // 一覧の上の「読みもの」（新しい記事を1つ大きく、続く3つを小さく）
  function renderFeature() {
    const el = $("feature");
    if (!SITE || ART_OFF) { el.hidden = true; return; } // ★ v73: 記事がテスト中
    el.hidden = false;
    const head = `<div class="feature-head"><h2>記事</h2>${articles.length ? `<a href="${esc(linkTo({ type: "articles" }))}" data-go="articles">すべての記事（${fmt(articles.length)}）</a>` : ""}</div>`;
    if (!articles.length) {
      el.innerHTML = `${head}<p class="feature-empty">まだ記事はありません。<a href="${esc(linkTo({ type: "write" }))}" data-go="write">記事を書く</a></p>`;
      return;
    }
    // ★ v98 変更（案A）: 新しい記事を大きめのカードにして横に並べ、指で左右にスワイプして見る。次のカードが少し見え、下の点で何枚目か分かる
    const list = articles.slice(0, FEATURE_MAX);
    const multi = list.length > 1;
    el.innerHTML = `${head}<div class="fcar${multi ? "" : " solo"}">
      <div class="fcar-track" id="fcarTrack"${multi ? ` tabindex="0" role="region" aria-label="新しい記事（左右にスワイプ）"` : ""}>${list.map((a, i) => `
        <a class="fc k-${a.kind}"${kst(a.kind)} href="${esc(linkTo({ type: "article", id: a.id }))}" data-go="article" data-id="${esc(a.id)}" data-i="${i}"${multi ? ` aria-label="${esc(`${i + 1}/${list.length}: ${a.t}`)}"` : ""}>
          <span class="fc-cv">${artCoverHtml(a)}${kmark(a)}</span>
          <span class="body"><span class="t">${esc(a.t)}</span>${a.l ? `<span class="l">${esc(a.l)}</span>` : ""}${artByline(a)}</span>
        </a>`).join("")}</div>
      ${multi ? `<button type="button" class="fcar-nav prev" aria-label="前の記事" data-step="-1">‹</button><button type="button" class="fcar-nav next" aria-label="次の記事" data-step="1">›</button>` : ""}
    </div>
    ${multi ? `<div class="fdots" id="fDots">${list.map((a, i) => `<button type="button" data-i="${i}" aria-label="${i + 1}枚目" aria-current="${i === 0}"></button>`).join("")}</div>` : ""}`;
    if (multi) wireFeatureCarousel();
  }
  const FEATURE_MAX = 8; // ★ v98: トップに並べる記事の数
  function wireFeatureCarousel() {
    const track = $("fcarTrack"), dots = $("fDots");
    if (!track || !dots) return;
    const cards = [...track.querySelectorAll(".fc")];
    // 今どのカードが左端にあるか（一番右まで送った時は最後）
    const current = () => {
      const max = track.scrollWidth - track.clientWidth;
      if (max > 0 && track.scrollLeft >= max - 2) return cards.length - 1;
      const x = track.scrollLeft + cards[0].offsetLeft;
      let best = 0;
      cards.forEach((c, i) => { if (Math.abs(c.offsetLeft - x) < Math.abs(cards[best].offsetLeft - x)) best = i; });
      return best;
    };
    let raf = 0;
    const sync = () => {
      raf = 0;
      const i = current();
      for (const d of dots.children) d.setAttribute("aria-current", String(Number(d.dataset.i) === i));
      const max = track.scrollWidth - track.clientWidth;
      track.parentElement.classList.toggle("at-start", track.scrollLeft <= 2);
      track.parentElement.classList.toggle("at-end", max <= 0 || track.scrollLeft >= max - 2);
      dots.hidden = max <= 0; // 全部見えている時は点を出さない
    };
    const go = (i) => {
      const c = cards[Math.max(0, Math.min(cards.length - 1, i))];
      const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      track.scrollTo({ left: c.offsetLeft - cards[0].offsetLeft, behavior: reduce ? "auto" : "smooth" });
    };
    track.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(sync); }, { passive: true });
    window.addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(sync); });
    dots.addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (b) go(Number(b.dataset.i)); });
    track.parentElement.addEventListener("click", (e) => { const b = e.target.closest(".fcar-nav"); if (b) go(current() + Number(b.dataset.step)); });
    track.addEventListener("keydown", (e) => {
      if (e.target !== track || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      e.preventDefault(); go(current() + (e.key === "ArrowRight" ? 1 : -1));
    });
    sync();
  }

  // すべての記事（r/）
  function renderArticlesPage() {
    document.title = "記事｜Chart Viewer"; // ★ v81: 「読みもの」→「記事」・トップの小さい説明と、一覧の上の説明の文を外した
    $("articlesView").innerHTML = `
      <a class="back" href="${esc(linkTo({ type: "home" }))}" data-go="back">戻る</a>
      <h2 class="arts-title">記事</h2>
      <div class="arts-body"></div>`;
    $("tab-articles").innerHTML = ""; // ★ v91: 同じ id が2つにならないよう、上のタブの方は空にする
    mountArticleList($("articlesView").querySelector(".arts-body"), true);
  }
  // ★ v91 変更: 記事の一覧（r/ のページと、上のタブの「記事」で同じ物を使う）
  function mountArticleList(host, isPage) {
    if (!isPage) { const body = $("articlesView").querySelector(".arts-body"); if (body) body.innerHTML = ""; }
    const counts = {};
    for (const a of articles) counts[a.kind] = (counts[a.kind] || 0) + 1;
    host.innerHTML = `
      <div class="tools">
        <div class="seg arts-kinds" role="group" aria-label="記事の種類">${[["", "すべて"], ...Object.entries(ART_KINDS)].map(([k, n]) => `<button type="button" class="chip${k ? ` k-${k}` : ""}"${k ? kst(k) : ""} data-k="${k}" aria-pressed="${artState.kind === k}">${esc(n)}${k ? `<span class="c">${fmt(counts[k] || 0)}</span>` : ""}</button>`).join("")}</div>
        <input class="field" id="artQ" type="search" placeholder="タイトル・書いた人で探す" aria-label="記事を探す" value="${esc(artState.q)}">
        ${isPage ? "" : `<a class="btn art-write" href="${esc(linkTo({ type: "write" }))}" data-go="write">＋ 記事を書く</a>`}<!-- ★ v97: 記事のタブから記事を書く -->
      </div>
      <div class="alist" id="artList"></div>
      <div class="more"><button class="btn" type="button" id="artMore" hidden>さらに表示</button></div>`;
    host.querySelector(".arts-kinds").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      artState.kind = b.dataset.k; artState.shown = 30;
      for (const c of host.querySelectorAll(".arts-kinds .chip")) c.setAttribute("aria-pressed", String(c === b));
      renderArticleList();
    });
    $("artQ").addEventListener("input", () => { artState.q = $("artQ").value; artState.shown = 30; renderArticleList(); });
    $("artMore").addEventListener("click", () => { artState.shown += 30; renderArticleList(); });
    renderArticleList();
  }
  function renderArticleList() {
    const q = norm(artState.q);
    const list = articles.filter((a) => (!artState.kind || a.kind === artState.kind) && (!q || a.hay.includes(q)));
    // ★ v98 変更（案C）: 譜面の行と同じ「チケット」の小さなカードを2列（広い画面はもっと）に並べる。上の半券に種類と日付
    $("artList").innerHTML = list.slice(0, artState.shown).map((a) => `
      <a class="acard atk k-${a.kind}"${kst(a.kind)} href="${esc(linkTo({ type: "article", id: a.id }))}" data-go="article" data-id="${esc(a.id)}">
        <span class="stub">${kmark(a)}<span class="d">${esc(artDate(a.d).slice(5).replace(".", "/"))}</span></span>
        <span class="atk-cv">${artCoverHtml(a)}</span>
        <span class="body"><span class="t">${esc(a.t)}</span>${a.l ? `<span class="l">${esc(a.l)}</span>` : ""}
          <span class="meta"><span class="byline">${avatarHtml(a.a)}<span class="who">${esc(userName(a.a))}</span></span><span class="rt">読むのに約${fmt(a.rt || 1)}分</span></span></span>
      </a>`).join("") || `<div class="none">${articles.length ? "条件に合う記事はありません。" : "まだ記事はありません。"}</div>`;
    $("artMore").hidden = list.length <= artState.shown;
  }

  // 記事のページ（r/<記事ID>/）
  function renderArticlePage(a) {
    document.title = `${a.t}｜Chart Viewer`;
    const v = $("articleView");
    v.dataset.id = a.id;
    const cover = artImgUrl(a.cv);
    const others = articles.filter((x) => x.a === a.a && x !== a).slice(0, 4);
    v.innerHTML = `
      <a class="back" href="${esc(linkTo({ type: "home" }))}" data-go="back">戻る</a>
      <article class="k-${a.kind}"${kst(a.kind)}>
        ${cover ? `<div class="hero"><img src="${esc(cover)}" alt="" decoding="async"></div>` : `<div class="hero none" aria-hidden="true"></div>`}
        <header class="hero-sheet">
          ${kmark(a)}
          <h2>${esc(a.t)}</h2>
          ${a.l ? `<p class="lead">${esc(a.l)}</p>` : ""}
          <div class="byline">${avatarHtml(a.a)}${userLink(a.a)}<span class="d">${esc(artDate(a.d))}${a.up ? `（${esc(artDate(a.up))} 更新）` : ""}</span><span class="rt">読むのに約${fmt(a.rt || 1)}分</span></div>
        </header>
        <div class="art-tools">${shareHtml("この記事を共有")}<p class="ed-own"><a href="${esc(linkTo({ type: "write", id: a.id }))}" data-go="write" data-id="${esc(a.id)}">この記事を直す（書いた人用）</a></p></div>
        <div class="b-art">
          <nav class="toc" id="artToc" aria-label="この記事の内容" hidden></nav>
          <div class="art-body" id="artBody"><div class="loading">読み込み中…</div></div>
        </div>
      </article>
      ${others.length ? `<h3 class="art-more">${esc(userName(a.a))} さんのほかの記事</h3><div class="fsmall row">${others.map(artSmallHtml).join("")}</div>` : ""}`;
    loadArticleBody(a);
  }
  async function loadArticleBody(a) {
    let blocks = artBodies.get(a.id);
    if (!blocks) {
      try {
        const res = await fetch(new URL(`data/r/${a.id}.json`, ROOT_URL).href, { cache: "no-cache" });
        const j = res.ok ? await res.json() : null;
        blocks = j && Array.isArray(j.blocks) ? j.blocks : null;
      } catch { blocks = null; }
      if (blocks) artBodies.set(a.id, blocks);
    }
    const v = $("articleView");
    if (v.hidden || v.dataset.id !== a.id) return; // ほかのページに移った
    const body = $("artBody");
    if (!blocks) { body.innerHTML = `<p class="none">本文を読み込めませんでした。ページを読み直してください。</p>`; return; }
    body.innerHTML = articleBlocksHtml(blocks, (b) => artImgUrl(b.src)); // ひとこと紹介は上の見出しの所に出している
    mountNotes(body, blocks); // ★ v87: ノーツの配置
    const hs = blocks.filter((b) => b.t === "h" && typeof b.text === "string");
    const toc = $("artToc");
    if (hs.length >= 2) {
      toc.hidden = false;
      toc.innerHTML = `<b>この記事の内容</b>${hs.map((b, i) => `<a href="#ah-${i + 1}" data-toc="ah-${i + 1}">${esc(b.text)}</a>`).join("")}`;
      watchToc(toc);
    }
  }
  // 本文のブロックを HTML にする（記事を書くページの「見え方」でも使う）。文字はすべて esc してから組み立てる
  const ART_TEXT_COLOR = /^(red|orange|green|blue|purple|pink|gray)$/; // ★ v79: 文字の色・見出しの左の線の色
  function articleBlocksHtml(blocks, imgUrl) {
    let h = 0;
    return (Array.isArray(blocks) ? blocks : []).map((b, i) => {
      if (!b || typeof b !== "object") return "";
      const cc = typeof b.c === "string" && ART_TEXT_COLOR.test(b.c) ? ` c-${b.c}` : "";
      if (b.t === "h" && typeof b.text === "string") return `<h3 class="ah${cc}" id="ah-${++h}">${esc(b.text)}</h3>`;
      if (b.t === "p" && typeof b.text === "string") return `<div class="md ap${cc}">${mdHtml(b.text)}</div>`;
      if (b.t === "quote" && typeof b.text === "string") return `<blockquote class="aq${cc}"><div class="md">${mdHtml(b.text)}</div></blockquote>`;
      if (b.t === "hr") return `<hr class="ahr">`;
      if (b.t === "img") {
        const u = imgUrl(b);
        if (!u) return "";
        const w = Number(b.w) > 0 && Number(b.h) > 0 ? ` width="${Math.round(b.w)}" height="${Math.round(b.h)}"` : "";
        return `<figure class="afig"><img src="${esc(u)}" alt="${esc(b.cap || "")}" loading="lazy" decoding="async"${w}>${b.cap ? `<figcaption>${esc(b.cap)}</figcaption>` : ""}</figure>`;
      }
      if (b.t === "chart") {
        const c = chartById.get(String(b.id || ""));
        return c ? `<div class="achart">${rowHtml(c)}</div>` : `<div class="amissing">この譜面は見つかりません（削除されたか、まだサイトに出ていません）。<code>${esc(String(b.id || ""))}</code></div>`;
      }
      // ★ v87 追加: ノーツの配置（中身は mountNotes が assets/notes.js で描く）
      if (b.t === "notes") return `<figure class="anotes" data-nb="${i}"><div class="anb"><div class="loading">読み込み中…</div></div>${typeof b.cap === "string" && b.cap ? `<figcaption>${esc(b.cap)}</figcaption>` : ""}</figure>`;
      return "";
    }).join("");
  }
  // 目次：押すとその見出しまで動かす（URL は変えない）・読んでいる所に印を付ける
  let tocObserver = null;
  function watchToc(toc) {
    toc.addEventListener("click", (e) => {
      const l = e.target.closest("[data-toc]"); if (!l) return;
      e.preventDefault();
      document.getElementById(l.dataset.toc)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
    tocObserver?.disconnect();
    if (!("IntersectionObserver" in window)) return;
    const links = [...toc.querySelectorAll("[data-toc]")];
    tocObserver = new IntersectionObserver((ents) => {
      for (const en of ents) {
        if (!en.isIntersecting) continue;
        for (const l of links) l.classList.toggle("on", l.dataset.toc === en.target.id);
      }
    }, { rootMargin: "0px 0px -70% 0px" });
    for (const l of links) { const t = document.getElementById(l.dataset.toc); if (t) tocObserver.observe(t); }
    links[0]?.classList.add("on");
  }
  // 譜面のページ・マイページに出す記事
  function chartArticlesHtml(c) {
    const list = articles.filter((a) => a.cs.includes(c.id)).slice(0, 6);
    return list.length ? `<h3>この譜面が出てくる記事</h3><div class="fsmall row">${list.map(artSmallHtml).join("")}</div>` : "";
  }
  function userArticlesHtml(key) {
    const list = articles.filter((a) => a.a === key);
    return list.length ? `<h3>記事</h3><div class="fsmall row">${list.slice(0, 8).map(artSmallHtml).join("")}</div>${list.length > 8 ? `<p class="ed-own"><a href="${esc(linkTo({ type: "articles" }))}" data-go="articles">すべての記事を見る</a></p>` : ""}` : "";
  }

  // 記事を書く（write/）。画面の部品は assets/write.js にあり、このページを開いた時だけ読む
  const APP_VER = (document.currentScript && document.currentScript.src.match(/[?&]v=([^&#]+)/) || [])[1] || "";
  let writeLoading = null;
  const writeCtx = () => ({
    D, charts, chartById, articles, articleById, SITE, ROOT_URL, ART_KINDS, ART_COLORS, kst, artFallbackKind, ART_ID, DIFF_COLOR,
    esc, norm, fmt, mdHtml, rowHtml, diffBox, lvText, linkTo, go, toast, user, userName, avatarHtml, articleBlocksHtml, artImgUrl, artDate,
    loadNotes, mountNotes // ★ v87
  });
  // ★ v87 追加: ノーツの配置。部品は assets/notes.js にあり、配置のある記事（と記事を書くページ）を開いた時だけ読む
  let notesLoading = null;
  function loadNotes() {
    if (window.CVNotes) return Promise.resolve();
    if (!notesLoading) {
      notesLoading = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = new URL(`assets/notes.js${APP_VER ? `?v=${encodeURIComponent(APP_VER)}` : ""}`, ROOT_URL).href;
        s.onload = () => (window.CVNotes ? res() : rej(new Error("notes")));
        s.onerror = rej;
        document.head.appendChild(s);
      }).catch((e) => { notesLoading = null; throw e; });
    }
    return notesLoading;
  }
  // 本文の中の配置（articleBlocksHtml の .anotes）に、配置の画面を入れる。読む人が動かせるか・エラーを出すかはブロックの決まり
  function mountNotes(box, blocks) {
    const els = box ? [...box.querySelectorAll(".anotes[data-nb]")] : [];
    if (!els.length) return;
    loadNotes().then(() => {
      for (const el of els) {
        const b = blocks[Number(el.dataset.nb)], host = el.querySelector(".anb");
        if (el.isConnected && b && host) window.CVNotes.create(host, b, { edit: false, toast });
      }
    }).catch(() => {
      for (const el of els) { const host = el.querySelector(".anb"); if (host) host.innerHTML = `<p class="none">ノーツの配置を読み込めませんでした。ページを読み直してください。</p>`; }
    });
  }
  function renderWritePage(id) {
    document.title = "記事を書く｜Chart Viewer";
    const v = $("writeView");
    if (window.CVWrite) return window.CVWrite.render(v, writeCtx(), id);
    v.innerHTML = `<div class="loading">読み込み中…</div>`;
    if (!writeLoading) {
      writeLoading = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = new URL(`assets/write.js${APP_VER ? `?v=${encodeURIComponent(APP_VER)}` : ""}`, ROOT_URL).href;
        s.onload = res; s.onerror = rej;
        document.head.appendChild(s);
      });
    }
    writeLoading.then(() => { if (!v.hidden && window.CVWrite) window.CVWrite.render(v, writeCtx(), id); })
      .catch(() => { writeLoading = null; v.innerHTML = `<a class="back" href="${esc(linkTo({ type: "home" }))}" data-go="back">戻る</a><p class="none">記事を書くページを読み込めませんでした。ページを読み直してください。</p>`; });
  }

  // ★ v75: サイトの「マイページを編集」（v71〜v74）はなくした。前に残した編集の途中も消しておく
  try { localStorage.removeItem("cv-mypage-edit"); } catch {}

  // ---------- 起動 ----------
  (async () => {
    // 1. Bot が公開しているサイトなら、データを自動で読み込む
    try {
      const res = await fetch(BASE + "data/charts.json", { cache: "no-cache" });
      if (res.ok) {
        const data = await res.json();
        if (valid(data)) {
          SITE = true;
          if (data.artTest) data.articles = await loadTestArticles(data); // ★ v73 追加: 記事がテスト中（★ v78: タグも）
          if (data.arcTest) { const a = await loadTestArchive(data); if (a) data.archive = a; } // ★ v100 追加: 譜面保管所が非公開
          if (data.artTest || data.arcTest) showTestBar();
          setData(data);
          render(INITIAL_ROUTE || routeFromLocation());
          history.replaceState({ ...(INITIAL_ROUTE?.type === "random" ? routeFromLocation() : INITIAL_ROUTE || routeFromLocation()), depth: history.state?.depth || 0 }, ""); // ★ v78: ランダムの時は移った先の譜面
          return;
        }
      }
    } catch {}
    // 2. 手で開く使い方（前回のデータがあれば表示）
    showEmpty();
    try {
      const data = await idb.get();
      if (valid(data) && !D) { setData(data); render({ type: "home" }); $("openFile").hidden = false; }
    } catch {}
  })();
})();
