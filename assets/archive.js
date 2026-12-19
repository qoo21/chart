// ==========================================
// viewer-site/archive.js（★ v99 新規）譜面保管所の再生
// ==========================================
// ・譜面保管所の行を押した時に app.js が読み込み、window.CVArchive.open(…) を呼ぶ。
// ・上に YouTube の動画（譜面を録画した動画。/archive で譜面ごとに1つ）、下に譜面画像（/mypage で付けた物）。
//   Chart Maker と同じ計算で、動画の時刻に合わせて譜面画像の上の「再生位置バー」を動かす。
//   ・時刻と位置の対応は Chart Maker が画像に埋め込んだ物（Bot が data/tm/<画像の名前>.json に出す。無ければ画像から読む）
//   ・バーは YouTube の動画の時刻（getCurrentTime）だけで動かす。広告の間・読み込み中は動画の時刻が進まないので、バーも止まる
//   ・譜面画像を押すと、その所へ動画を移す。ドラッグで移動、ホイール・2本指で拡大縮小（動かすと「バーを追う」は止まる）
// ・「小さく」で画面の下の小さなプレイヤーにして、ほかのページを見ている間も流し続ける（✕ で閉じる）。
(function () {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 残せなくても使える */ } }
  };
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const IC_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 1.8v12.4L14 8z"/></svg>';
  const IC_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2h3.6v12H3zM9.4 2H13v12H9.4z"/></svg>';

  // ---------------------------------------------------------------- Chart Maker と同じ計算（maker.js から写した）
  function boxSmooth(src, r) {
    const n = src.length, out = new Float64Array(n), prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + src[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - r), b = Math.min(n - 1, i + r); out[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1); }
    return out;
  }
  // 1/60秒刻みに並べ直し、±0.1秒でならす
  function buildDisplayTimeMap(map) {
    if (!map || map.length < 2) return null;
    const t0 = map[0].time, t1 = map[map.length - 1].time;
    if (!(t1 > t0)) return null;
    const dt = 1 / 60, n = Math.min(600000, Math.max(2, Math.ceil((t1 - t0) / dt) + 1)), ys = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * dt;
      while (j < map.length - 2 && map[j + 1].time < t) j++;
      const a = map[j], b = map[j + 1], span = b.time - a.time;
      const r = span > 1e-9 ? Math.max(0, Math.min(1, (t - a.time) / span)) : 1;
      ys[i] = a.bottomY + r * (b.bottomY - a.bottomY);
    }
    return { t0, dt, ys: boxSmooth(boxSmooth(ys, 6), 6) };
  }
  function displayMapY(dm, t) {
    const n = dm.ys.length, f = (t - dm.t0) / dm.dt;
    if (!(f > 0)) return dm.ys[0];
    if (f >= n - 1) return dm.ys[n - 1];
    const i = Math.floor(f);
    return dm.ys[i] + (dm.ys[i + 1] - dm.ys[i]) * (f - i);
  }
  function displayMapTime(dm, Y) {
    const ys = dm.ys, n = ys.length;
    if (Y <= ys[0]) return dm.t0;
    if (Y >= ys[n - 1]) return dm.t0 + (n - 1) * dm.dt;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ys[mid] < Y) lo = mid; else hi = mid; }
    const span = ys[hi] - ys[lo], r = span > 1e-9 ? (Y - ys[lo]) / span : 0;
    return dm.t0 + (lo + r) * dm.dt;
  }
  // 譜面が流れている間の速さ（px/秒）。止まっている所は入れない
  function estimateScrollPxPerSec(dm) {
    if (!dm || dm.ys.length < 3) return 0;
    const sl = [];
    for (let i = 0; i + 1 < dm.ys.length; i++) { const v = (dm.ys[i + 1] - dm.ys[i]) / dm.dt; if (v > 0) sl.push(v); }
    if (sl.length < 3) return 0;
    sl.sort((a, b) => a - b);
    const p90 = sl[Math.floor(sl.length * 0.9)], moving = sl.filter((v) => v >= p90 * 0.25);
    return moving.length ? moving[moving.length >> 1] : 0;
  }
  // 並べ方の情報から列の場所（sc … Bot が画像を縮めた倍率）
  function rectsFromLayout(lay, W, H, sc) {
    if (!lay || !lay.m) return null;
    if (lay.m === "single") return [{ x: 0, y: 0, w: W, h: H }];
    const s = (lay.s || 1) * (sc || 1), g = lay.g || 0, top = (lay.hh || 0) + g, rects = [];
    for (let c = 0; c < (lay.n || 0); c++) {
      const x1 = Math.round((g + c * (lay.cw + g)) * s), x2 = Math.round((g + c * (lay.cw + g) + lay.cw) * s);
      const y1 = Math.round(top * s), y2 = Math.round((top + lay.ch) * s);
      if (x2 > W || y2 > H || x2 <= x1 || y2 <= y1) return null;
      rects.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    }
    return rects.length ? rects : null;
  }
  // Bot が記録した列の場所（app.js の colsFromData と同じ）
  function rectsFromCols(cols, W, H) {
    if (!Array.isArray(cols) || cols.length < 2 || cols.length > 50) return null;
    const rects = [];
    for (const r of cols) {
      if (!Array.isArray(r) || r.length !== 4 || !r.every((v) => Number.isInteger(v) && v >= 0)) return null;
      const [x, y, w, h] = r;
      if (w <= 0 || h <= 0 || x + w > W || y + h > H) return null;
      rects.push({ x, y, w, h });
    }
    return rects;
  }
  // 画像に埋め込まれた情報を読む（Bot の記録が無い時。PNG なら残っている）
  function decodePayload(img) {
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
      const p = JSON.parse(text.slice(MAGIC.length));
      return p && Array.isArray(p.m) && p.m.length >= 2 ? p : null;
    } catch (e) { return null; }
  }
  // 譜面画像の上の形（列・時刻と位置の対応）。Chart Maker の extractMasterFromExternalImage と同じ
  function buildGeo(img, meta, cols) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const rects = rectsFromCols(cols, W, H) || (meta && rectsFromLayout(meta.lay, W, H, meta.sc)) || [{ x: 0, y: 0, w: W, h: H }];
    const mode = rects.length > 1 ? "grid" : "single";
    const colMaxH = Math.round(rects[0].h);
    const lay = meta && meta.lay;
    const ov = mode === "grid" && lay && lay.m === "grid" && lay.ov > 0 && lay.ch > 0 ? Math.round(lay.ov * colMaxH / lay.ch) : 0;
    const colStep = colMaxH - ov, totalHeight = colMaxH + (rects.length - 1) * colStep;
    const g = { W, H, rects, mode, colMaxH, colStep, totalHeight, numCols: rects.length, timed: false };
    if (!meta || !Array.isArray(meta.m) || meta.m.length < 2) return g;
    const scaleY = lay && lay.m === "grid" && lay.ch > 0 ? colMaxH / lay.ch : (meta.th > 0 ? totalHeight / meta.th : 1);
    const map = meta.m.map(([t, y]) => ({ time: +t, bottomY: +y * scaleY })).filter((p) => isFinite(p.time) && isFinite(p.bottomY));
    g.dm = buildDisplayTimeMap(map);
    g.pxPerSec = estimateScrollPxPerSec(g.dm);
    g.judgeShift = Math.round((meta.js || 0) * scaleY);
    g.ts = meta.ts || 0; g.te = meta.te || 0;
    g.bb = Math.round((meta.bb || 0) * scaleY); g.tc = Math.round((meta.tc || 0) * scaleY);
    g.timed = Boolean(g.dm);
    return g;
  }
  function nominalBottomY(t) {
    if (geo.dm) return displayMapY(geo.dm, t);
    const dur = Math.max(0.1, geo.te - geo.ts), startY = geo.bb || 0, endY = Math.max(startY + 100, geo.totalHeight - (geo.tc || 0));
    return startY + Math.max(0, Math.min(1, (t - geo.ts) / dur)) * (endY - startY);
  }
  function timeForNominalY(Y) {
    if (geo.dm) return displayMapTime(geo.dm, Y);
    const startY = geo.bb || 0, endY = Math.max(startY + 100, geo.totalHeight - (geo.tc || 0));
    return geo.ts + Math.max(0, Math.min(1, (Y - startY) / Math.max(1, endY - startY))) * (geo.te - geo.ts);
  }
  // 再生位置バーの位置（下から）。判定ラインまでの距離を引き、「バーのずれ」は秒 × 流れる速さで足す
  function playheadBottomY(t) {
    const off = offset(), v = geo.pxPerSec || 0;
    if (!(v > 0)) return nominalBottomY(t + off) - (geo.judgeShift || 0);
    return nominalBottomY(t) - (geo.judgeShift || 0) + off * v;
  }
  function timeForPlayheadY(Y) {
    const off = offset(), v = geo.pxPerSec || 0;
    if (!(v > 0)) return timeForNominalY(Y + (geo.judgeShift || 0)) - off;
    return timeForNominalY(Y + (geo.judgeShift || 0) - off * v);
  }
  // 下からの位置 → 画像の上の線（列と y）
  function barGeom(bottomY) {
    const by = Math.max(0, Math.min(geo.totalHeight, bottomY));
    if (geo.mode === "single") {
      const r = geo.rects[0];
      return { x: r.x, y: r.y + r.h * (1 - by / Math.max(1, geo.totalHeight)), w: r.w, col: null };
    }
    const k = Math.min(geo.numCols - 1, Math.max(0, Math.floor(by / geo.colStep)));
    const rel = Math.max(0, Math.min(geo.colMaxH, by - k * geo.colStep));
    const r = geo.rects[k] || geo.rects[0];
    return { x: r.x, y: r.y + r.h * (1 - rel / Math.max(1, geo.colMaxH)), w: r.w, col: r };
  }
  // 画像の上の点 → 動画の時刻（Chart Maker の seekToViewerPoint と同じ）
  function timeAtImagePoint(ix, iy) {
    let by;
    if (geo.mode === "single") {
      const r = geo.rects[0];
      by = Math.max(0, Math.min(1, 1 - (iy - r.y) / Math.max(1, r.h))) * geo.totalHeight;
    } else {
      let best = 0, md = Infinity;
      geo.rects.forEach((r, c) => { const d = Math.abs(ix - (r.x + r.w / 2)); if (d < md) { md = d; best = c; } });
      const r = geo.rects[best];
      by = best * geo.colStep + Math.max(0, Math.min(1, 1 - (iy - r.y) / Math.max(1, r.h))) * geo.colMaxH;
    }
    return timeForPlayheadY(by);
  }

  // ---------------------------------------------------------------- YouTube
  let ytLoading = null;
  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (ytLoading) return ytLoading;
    ytLoading = new Promise((res, rej) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { try { if (typeof prev === "function") prev(); } catch (e) { /* ほかの物 */ } res(); };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.async = true;
      s.onerror = () => rej(new Error("yt"));
      document.head.appendChild(s);
      setTimeout(() => rej(new Error("timeout")), 20000);
    }).catch((e) => { ytLoading = null; throw e; });
    return ytLoading;
  }

  // ---------------------------------------------------------------- 画面
  let root = null, player = null, playerReady = false, cur = null, geo = null, raf = 0, img = null;
  const view = { s: 1, x: 0, y: 0, follow: true, placed: false };
  // 動画の時刻の時計：getCurrentTime は飛び飛びに変わるので、進んでいる間だけ間を埋める。
  // 広告・読み込み中・止めている間は時刻が進まないので、最後に見た時刻のまま（バーは止まる）
  const clk = { obs: -1, obsAt: 0, at: 0, ap: 0, moving: false };
  const $r = (k) => root.querySelector(`[data-r="${k}"]`);
  const offKey = () => `cv-arc-off:${cur.item.c}`;
  function offset() { const v = parseFloat($r("off").value); return isFinite(v) ? v : 0; }

  function ensureRoot() {
    if (root) return root;
    root = document.createElement("div");
    root.className = "arcp";
    root.id = "arcPlayer";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "譜面保管所の再生");
    root.innerHTML = `
      <div class="arcp-head">
        <button type="button" class="btn arcp-min" data-a="min" aria-label="小さくする（再生は続く）"><span aria-hidden="true">▾</span> 小さく</button>
        <div class="arcp-ttl"><b data-r="title"></b><span data-r="sub"></span></div>
        <button type="button" class="btn arcp-x" data-a="close" aria-label="閉じる">✕</button>
      </div>
      <div class="arcp-video"><div class="arcp-yt" id="arcYt"></div><div class="arcp-vmsg" data-r="vmsg" hidden></div></div>
      <div class="arcp-mini" data-a="full" aria-hidden="true"><b data-r="mtitle"></b><span data-r="mstate"></span></div>
      <button type="button" class="arcp-mbtn" data-a="toggle" data-r="mtoggle" aria-label="再生">${IC_PLAY}</button>
      <button type="button" class="arcp-mbtn" data-a="full" aria-label="大きくする"><span aria-hidden="true">▴</span></button>
      <button type="button" class="arcp-mbtn" data-a="close" aria-label="閉じる">✕</button>
      <div class="arcp-meta" data-r="meta"></div>
      <section class="arcp-chart" aria-label="譜面画像">
        <div class="arcp-tools">
          <button type="button" class="btn arcp-follow" data-a="follow" data-r="follow" aria-pressed="true">バーを追う</button>
          <button type="button" class="btn" data-a="out" aria-label="縮小">−</button>
          <button type="button" class="btn" data-a="in" aria-label="拡大">＋</button>
          <button type="button" class="btn" data-a="all">全体</button>
          <label class="arcp-off">バーのずれ<input type="number" step="0.05" min="-30" max="30" data-r="off" inputmode="decimal" aria-label="バーのずれ（秒）">秒</label>
          <span class="arcp-time" data-r="time"></span>
        </div>
        <div class="arcp-view" data-r="view">
          <img data-r="img" alt="" draggable="false" decoding="async">
          <div class="arcp-col" data-r="col" hidden></div>
          <div class="arcp-bar" data-r="bar" hidden></div>
          <p class="arcp-note" data-r="note" hidden></p>
        </div>
      </section>`;
    document.body.appendChild(root);
    root.addEventListener("click", onClick);
    $r("off").addEventListener("input", () => {
      const v = parseFloat($r("off").value);
      store.set(offKey(), isFinite(v) && v !== (cur.item.o || 0) ? String(v) : null);
      lastT = -1; loop(); // 止めている時もすぐ描き直す
    });
    wireView();
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && root && !root.hidden && root.dataset.mode === "full") setMode("mini"); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) loop(); });
    return root;
  }
  function onClick(e) {
    const a = e.target.closest("[data-a]");
    // 譜面のページ・投稿者などのリンク（app.js が開く）を押したら、小さくして見えるようにする
    if (!a) { if (e.target.closest("a[data-go]")) setMode("mini"); return; }
    const act = a.dataset.a;
    if (act === "min") setMode("mini");
    else if (act === "full") setMode("full");
    else if (act === "close") close();
    else if (act === "toggle") togglePlay();
    else if (act === "follow") setFollow(!view.follow);
    else if (act === "in" || act === "out") { const v = $r("view"); zoomAt(act === "in" ? 1.25 : 0.8, v.clientWidth / 2, v.clientHeight / 2); }
    else if (act === "all") { setFollow(false); fitAll(); }
  }
  function setMode(m) {
    if (!root || root.hidden) return;
    root.dataset.mode = m;
    document.documentElement.classList.toggle("arcp-lock", m === "full");
    document.body.classList.toggle("arcp-mini-on", m === "mini");
    if (m === "full") requestAnimationFrame(() => { if (!view.placed) placeStart(); else apply(); loop(); });
  }
  function close() {
    if (!root) return;
    try { if (player && playerReady) player.stopVideo(); } catch (e) { /* もう無い */ }
    root.hidden = true;
    root.dataset.mode = "";
    document.documentElement.classList.remove("arcp-lock");
    document.body.classList.remove("arcp-mini-on");
    cancelAnimationFrame(raf); raf = 0;
  }
  function togglePlay() {
    if (!player || !playerReady) return;
    try { if (player.getPlayerState() === 1) player.pauseVideo(); else player.playVideo(); } catch (e) { /* 読み込み中 */ }
  }
  function setFollow(on) {
    view.follow = on;
    $r("follow").setAttribute("aria-pressed", String(on));
    if (on) { drawBar(true); }
  }
  function showVideoMsg(html) { const m = $r("vmsg"); m.innerHTML = html || ""; m.hidden = !html; }
  const ytLink = (id) => `<a class="btn" href="https://www.youtube.com/watch?v=${esc(id)}" target="_blank" rel="noopener">YouTube で開く</a>`;

  function startPlayer(id) {
    showVideoMsg("");
    clk.obs = -1; clk.moving = false;
    if (player) {
      if (playerReady) { try { player.loadVideoById(id); } catch (e) { /* 次の時 */ } }
      return; // 準備中の時は onReady で今の譜面の動画を読む
    }
    loadYT().then(() => {
      if (!cur || player) return;
      const first = cur.item.y;
      player = new window.YT.Player("arcYt", {
        host: "https://www.youtube-nocookie.com",
        videoId: first,
        width: "100%", height: "100%",
        playerVars: { playsinline: 1, rel: 0, autoplay: 1, origin: location.origin },
        events: {
          onReady: () => {
            playerReady = true;
            if (cur && cur.item.y !== first) { try { player.loadVideoById(cur.item.y); } catch (e) { /* 読めない */ } } // 準備中に違う譜面を開いた
            loop();
          },
          onStateChange: () => { clk.moving = false; updateMini(); loop(); },
          onError: (e) => {
            const code = e && e.data;
            const msg = code === 101 || code === 150 ? "この動画は、ほかのサイトでの再生が許可されていません。"
              : code === 100 ? "動画が見つかりません（消された・非公開の動画）。"
              : code === 2 ? "YouTube のリンクが正しくありません。" : "動画を再生できませんでした。";
            showVideoMsg(`<p>${msg}</p>${ytLink(cur.item.y)}`);
          }
        }
      });
    }).catch(() => {
      if (cur) showVideoMsg(`<p>YouTube を読み込めませんでした。通信を確かめて、もう一度開いてください。</p>${ytLink(cur.item.y)}`);
    });
  }

  // 動画の今の時刻（広告・読み込み中・止めている間は進めない）
  function mediaTime(now) {
    if (!player || !playerReady || typeof player.getCurrentTime !== "function") return clk.obs > 0 ? clk.obs : 0;
    let ct = 0, st = -1, rate = 1;
    try {
      ct = Number(player.getCurrentTime()) || 0; st = player.getPlayerState(); rate = Number(player.getPlaybackRate && player.getPlaybackRate()) || 1;
      // 広告の間は別の動画として出ることがあるので、譜面の動画でない時は止めておく
      const vd = typeof player.getVideoData === "function" ? player.getVideoData() : null;
      if (vd && vd.video_id && cur && vd.video_id !== cur.item.y) return clk.obs > 0 ? clk.obs : 0;
    } catch (e) { return clk.obs > 0 ? clk.obs : 0; }
    if (ct !== clk.obs) {
      const advanced = clk.obs >= 0 && ct > clk.obs && ct - clk.obs < 2.5 * rate;
      if (st === 1 && advanced) {
        const pred = clk.at + (now - clk.ap) / 1000 * rate;
        if (!clk.moving || Math.abs(pred - ct) > 0.3) { clk.at = ct; clk.ap = now; }
        else { clk.at += (ct - pred) * 0.25; }
        clk.moving = true;
      } else { clk.moving = false; clk.at = ct; clk.ap = now; }
      clk.obs = ct; clk.obsAt = now;
    }
    // 時刻がしばらく変わらない（広告・止まった・読み込み中）時は、最後に見た時刻のまま
    if (st !== 1 || now - clk.obsAt > 600) clk.moving = false;
    if (!clk.moving) return clk.obs;
    return Math.min(clk.at + (now - clk.ap) / 1000 * rate, clk.obs + 0.6 * rate);
  }

  function loop() {
    if (raf || !root || root.hidden) return;
    raf = requestAnimationFrame(frame);
  }
  let lastT = -1;
  function frame(now) {
    raf = 0;
    if (!root || root.hidden || document.hidden) return;
    const t = mediaTime(now);
    if (root.dataset.mode === "full" && geo && geo.timed && Math.abs(t - lastT) > 1e-4) { lastT = t; drawBar(false, t); }
    updateMini();
    raf = requestAnimationFrame(frame);
  }
  let lastMini = "";
  function updateMini() {
    if (!root) return;
    let st = -1;
    try { st = player && playerReady ? player.getPlayerState() : -1; } catch (e) { /* まだ */ }
    const key = String(st);
    if (key === lastMini) return;
    lastMini = key;
    const playing = st === 1;
    $r("mtoggle").innerHTML = playing ? IC_PAUSE : IC_PLAY;
    $r("mtoggle").setAttribute("aria-label", playing ? "一時停止" : "再生");
    $r("mstate").textContent = playing ? "再生中" : st === 3 ? "読み込み中" : "一時停止";
  }

  // ---------------------------------------------------------------- 譜面画像（移動・拡大縮小・押した所へ移る）
  function apply() {
    const im = $r("img");
    im.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    drawBar(true);
  }
  function viewSize() { const v = $r("view"); return { vw: v.clientWidth, vh: v.clientHeight }; }
  function fitAll() {
    if (!geo) return;
    const { vw, vh } = viewSize();
    view.s = Math.min((vw - 16) / geo.W, (vh - 16) / geo.H, 2);
    view.x = (vw - geo.W * view.s) / 2; view.y = (vh - geo.H * view.s) / 2;
    apply();
  }
  // 初め：1列が見やすい大きさで、譜面の始まり（1列目の下）を見せる
  function placeStart() {
    if (!geo) return;
    const { vw, vh } = viewSize();
    if (!vw || !vh) return;
    view.placed = true;
    const r = geo.rects[0];
    view.s = Math.min(2, Math.max(0.05, (vw - 24) / (r.w * (geo.mode === "single" ? 1 : 1.25))));
    view.x = (vw - r.w * view.s) / 2 - r.x * view.s;
    view.y = Math.min(8, vh - 8 - (r.y + r.h) * view.s);
    apply();
  }
  function zoomAt(f, cx, cy) {
    const ns = Math.min(6, Math.max(0.02, view.s * f)), k = ns / view.s;
    view.x = cx - (cx - view.x) * k; view.y = cy - (cy - view.y) * k; view.s = ns;
    apply();
  }
  // バー（画面の座標で描く。拡大しても細くならない）。follow の時はバーを画面の真ん中・少し下に
  let lastBarT = 0;
  function drawBar(fromView, t) {
    if (!root || !geo || !geo.timed) { if (root) { $r("bar").hidden = true; $r("col").hidden = true; } return; }
    if (t == null) t = lastBarT; else lastBarT = t;
    const g = barGeom(playheadBottomY(t));
    if (view.follow && !fromView && !drag) {
      const { vw, vh } = viewSize();
      view.x = vw * 0.5 - (g.x + g.w * 0.5) * view.s;
      view.y = vh * 0.6 - g.y * view.s;
      $r("img").style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    }
    const bar = $r("bar"), col = $r("col");
    bar.style.width = `${Math.max(1, g.w * view.s)}px`;
    bar.style.transform = `translate3d(${view.x + g.x * view.s}px, ${view.y + g.y * view.s}px, 0)`;
    bar.hidden = false;
    if (g.col) {
      col.style.width = `${g.col.w * view.s}px`; col.style.height = `${g.col.h * view.s}px`;
      col.style.transform = `translate3d(${view.x + g.col.x * view.s}px, ${view.y + g.col.y * view.s}px, 0)`;
      col.hidden = false;
    } else col.hidden = true;
    const tm = $r("time"), txt = `${t.toFixed(2)}s`;
    if (tm.textContent !== txt) tm.textContent = txt;
  }
  let drag = null;
  function wireView() {
    const v = $r("view"), pts = new Map();
    let pinch = null, down = null;
    v.addEventListener("wheel", (e) => { e.preventDefault(); const r = v.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    v.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      v.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { drag = { x: e.clientX - view.x, y: e.clientY - view.y }; down = { x: e.clientX, y: e.clientY, at: performance.now(), moved: false }; v.classList.add("dragging"); }
      else if (pts.size === 2) {
        const [a, b] = [...pts.values()], r = v.getBoundingClientRect();
        pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, s: view.s, x: view.x, y: view.y };
        if (down) down.moved = true;
      }
    });
    v.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down && !down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down.moved = true; setFollow(false); }
      if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()], r = v.getBoundingClientRect();
        const ns = Math.min(6, Math.max(0.02, pinch.s * Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d)), k = ns / pinch.s;
        const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
        view.x = cx - (pinch.cx - pinch.x) * k; view.y = cy - (pinch.cy - pinch.y) * k; view.s = ns; apply();
      } else if (drag && down && down.moved) { view.x = e.clientX - drag.x; view.y = e.clientY - drag.y; apply(); }
    });
    const end = (e) => {
      if (!pts.delete(e.pointerId)) return;
      // 動かさずに押して離した → その所へ動画を移す
      if (e.type === "pointerup" && pts.size === 0 && down && !down.moved && performance.now() - down.at < 600) seekAt(e.clientX, e.clientY);
      if (pts.size === 1) { const p = [...pts.values()][0]; pinch = null; drag = { x: p.x - view.x, y: p.y - view.y }; }
      else if (pts.size === 0) { drag = null; pinch = null; down = null; v.classList.remove("dragging"); }
    };
    v.addEventListener("pointerup", end);
    v.addEventListener("pointercancel", end);
    window.addEventListener("resize", () => { if (root && !root.hidden && root.dataset.mode === "full") drawBar(!view.follow); });
  }
  function seekAt(cx, cy) {
    if (!geo || !geo.timed || !player || !playerReady) return;
    const r = $r("view").getBoundingClientRect();
    const ix = (cx - r.left - view.x) / view.s, iy = (cy - r.top - view.y) / view.s;
    if (ix < 0 || iy < 0 || ix > geo.W || iy > geo.H) return;
    const t = Math.max(0, timeAtImagePoint(ix, iy));
    try { player.seekTo(t, true); } catch (e) { return; }
    clk.obs = t; clk.at = t; clk.ap = performance.now(); clk.obsAt = clk.ap; clk.moving = false;
    lastT = -1;
    drawBar(false, t);
  }

  // ---------------------------------------------------------------- 開く
  // o = { item: {c, y, o?, tm?}, title, sub, metaHtml, img: URL|null, cols, tmUrl: URL|null }
  function open(o) {
    if (!o || !o.item || !YT_ID.test(o.item.y)) return;
    ensureRoot();
    const same = cur && cur.item.c === o.item.c && cur.item.y === o.item.y;
    cur = o;
    root.hidden = false;
    $r("title").textContent = o.title;
    $r("sub").textContent = o.sub || "";
    $r("mtitle").textContent = o.title;
    $r("meta").innerHTML = `${o.metaHtml || ""}<span class="arcp-links">${ytLink(o.item.y)}</span>`;
    const saved = parseFloat(store.get(offKey()));
    $r("off").value = String(isFinite(saved) ? saved : (o.item.o || 0));
    setMode("full");
    setFollow(true);
    if (!same) {
      startPlayer(o.item.y);
      loadImage(o);
    } else loop();
  }
  function setNote(t) { const n = $r("note"); n.textContent = t || ""; n.hidden = !t; }
  function loadImage(o) {
    geo = null; view.placed = false; lastT = -1;
    const im = $r("img");
    $r("bar").hidden = true; $r("col").hidden = true;
    if (!o.img) { im.removeAttribute("src"); im.hidden = true; setNote("この譜面には、まだ譜面画像がありません（譜面の投稿者が /mypage で付けると出ます）。"); return; }
    im.hidden = false;
    setNote("譜面画像を読み込んでいます…");
    const token = {};
    loadImage.token = token;
    const metaP = o.tmUrl ? fetch(o.tmUrl, { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null);
    im.onload = () => {
      metaP.then((meta) => {
        if (loadImage.token !== token) return;
        const m = meta && Array.isArray(meta.m) ? meta : decodePayload(im);
        geo = buildGeo(im, m, o.cols);
        im.alt = `${o.title}の譜面画像`;
        setNote(geo.timed ? "" : "この譜面画像には再生の情報が無いので、バーは動きません（Chart Maker で作った画像を /mypage で付け直すと動きます）。");
        if (root.dataset.mode === "full") placeStart();
        loop();
      });
    };
    im.onerror = () => { if (loadImage.token === token) setNote("譜面画像を読み込めませんでした。"); };
    im.src = o.img;
  }

  window.CVArchive = { open, close, _calc: { buildGeo, barGeom: (g, y) => { const keep = geo; geo = g; try { return barGeom(y); } finally { geo = keep; } }, buildDisplayTimeMap, displayMapY, estimateScrollPxPerSec, rectsFromLayout }, _state: () => ({ geo, view, clk, mode: root && root.dataset.mode, cur }) };
})();
