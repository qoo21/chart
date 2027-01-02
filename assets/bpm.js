// ==========================================
// viewer-site/bpm.js（★ v92 新規）その他 →「BPM変換」
// ==========================================
// ・BPM・ms・f・音符の変換：BPM・何分音符・長さ（ms か f）のうち2つを入れると、残りの1つを計算する。
//   f は 120fps の1フレーム（1000/120 ≒ 8.333ms）。長さ（ms）= 240000 ÷（BPM × 何分音符）
// ・★ v99: 「1920分のBPM変更と補正」（疑似ソフランに最適なBPM）を区間BPMの枠から分けた。候補の条件・変換の説明は外した
// ・区間のBPMを変える（帳尻合わせ）：「BPM帳尻計算機」を Chart Viewer の見た目に合わせて写した。
//   譜面の一部だけBPMを変えた時、後ろのノーツがズレないよう、補正する区間とBPMを計算する（計算の中身は同じ）。
// その他のタブで「BPM変換」を初めて開いた時に app.js が読み込み、window.CVBpm.mount(箱) を呼ぶ。
(function () {
  "use strict";
  const FPS = 120, MS_PER_F = 1000 / FPS;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").normalize("NFKC").replace(/[,\s]/g, "");
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 残せなくても使える */ } }
  };

  // ---------------------------------------------------------------- BPM・ms・f・音符の変換
  // 数の形（小数あり・0 より大きい）。だめなら null
  function num(s) {
    const t = norm(s);
    if (!/^\d{1,6}(\.\d{0,6})?$|^\.\d{1,6}$/.test(t)) return null;
    const v = Number(t);
    return v > 0 && isFinite(v) ? v : null;
  }
  // 小数第3位まで（いらない 0 は付けない）
  function fmt(v) {
    if (!isFinite(v)) return "";
    const r = Math.round(v * 1000) / 1000;
    return r.toFixed(3).replace(/\.?0+$/, "");
  }
  const msOf = (bpm, n) => 240000 / (bpm * n);
  // 近い音符を探す時に使う音符
  const NOTE_ROWS = [[1], [2], [3], [4], [6], [8], [12], [16], [24], [32], [48], [64], [96], [128], [192]];
  const noteName = (n) => (n === 1 ? "全音符" : `${fmt(n)}分音符`);
  // 計算した何分音符が、ちょうどの音符か（小数第6位まで同じなら整数とみる）
  const isWhole = (n) => Math.abs(n - Math.round(n)) < 1e-6;
  function nearestNote(n) {
    let best = null;
    for (const [k] of NOTE_ROWS) { const d = Math.abs(Math.log(k / n)); if (!best || d < best.d) best = { k, d }; }
    return best && best.k;
  }

  // q: "bpm" | "note" | "time"。2つから残りを出す（純粋な計算・テスト用にも出す）
  function convert({ bpm, note, ms }) {
    if (bpm && note && !ms) return { bpm, note, ms: msOf(bpm, note) };
    if (bpm && ms && !note) return { bpm, note: 240000 / (bpm * ms), ms };
    if (note && ms && !bpm) return { bpm: 240000 / (note * ms), note, ms };
    return null;
  }

  // ★ v94: 計算した結果は入力欄に入れず、入力欄の上のチケットに出す（入力欄は入れた物だけ）
  function mountConv(box) {
    const saved = store.get(KEY.conv);
    const st = {
      v: { bpm: "", note: "", ms: "", f: "" }, // ★ v100: 初めは空
      order: ["bpm", "note"], // 最後に入れた2つ（新しい順）。残りの1つを計算する（★ v94: 初めは BPM を一番新しいとみる）
      timeSrc: "ms" // 長さを ms と f のどちらで入れたか
    };
    if (saved && saved.v && Array.isArray(saved.order) && saved.order.length === 2) Object.assign(st, saved);
    // ★ v95: 案A「リザルト画面」：上の暗いパネルに答えを光る数字で、入力は下のカプセル
    const cell = (k, lab) => `<div class="bp-cell" data-o="${k}"><span class="bp-lab">${lab}<em class="bp-stamp">計算</em></span><b data-k="o-${k}">—</b></div>`;
    const inp = (k, q, lab, aria) => `<label class="bp-sec" data-q="${q}"><span class="bp-lab">${lab}</span><input data-k="${k}" inputmode="decimal" autocomplete="off" placeholder="—" aria-label="${aria}"></label>`;
    box.innerHTML = `
      <h3>BPM・ms・f・音符の変換</h3><!-- ★ v99: 説明の文を外した -->
      <div class="bp-lcd bp-out" aria-live="polite">${cell("bpm", "BPM")}${cell("note", "何分音符")}${cell("ms", "MS")}${cell("f", "F<small>120fps</small>")}</div>
      <p class="bp-say" data-k="say" role="status"></p>
      <div class="bp-caps bp-conv">${inp("bpm", "bpm", "BPM", "BPM")}${inp("note", "note", "何分音符", "何分音符")}${inp("ms", "time", "ms", "長さ（ms）")}${inp("f", "time", "f<small>120fps</small>", "長さ（120fps のフレーム数）")}</div>`;
    const el = (k) => box.querySelector(`[data-k="${k}"]`);
    const derivedOf = () => ["bpm", "note", "time"].find((q) => !st.order.includes(q));
    // 使っていない欄は空にする（計算する物・長さのもう片方）
    function clearUnused() {
      const d = derivedOf();
      const empty = d === "time" ? ["ms", "f"] : [d, st.timeSrc === "ms" ? "f" : "ms"];
      for (const k of empty) { el(k).value = ""; st.v[k] = ""; }
    }
    clearUnused();
    for (const k of ["bpm", "note", "ms", "f"]) el(k).value = st.v[k] || "";

    function calc() {
      const derived = derivedOf();
      const get = { bpm: num(st.v.bpm), note: num(st.v.note), ms: st.timeSrc === "f" ? (num(st.v.f) ? num(st.v.f) * MS_PER_F : null) : num(st.v.ms) };
      for (const c of box.querySelectorAll(".bp-cell")) {
        const k = c.dataset.o, q = k === "ms" || k === "f" ? "time" : k;
        c.classList.toggle("is-calc", q === derived);
        c.classList.toggle("is-conv", q === "time" && derived !== "time" && k !== st.timeSrc);
      }
      for (const l of box.querySelectorAll(".bp-sec")) l.classList.toggle("is-used", st.order.includes(l.dataset.q) && (l.dataset.q !== "time" || l.querySelector("input").dataset.k === st.timeSrc) && l.querySelector("input").value.trim() !== ""); // ★ v100: 空の欄は印を付けない
      const need = { bpm: "BPM", note: "何分音符", time: "長さ（ms か f）" };
      const bad = st.order.filter((q) => !(q === "time" ? get.ms : get[q]));
      let r = null;
      if (!bad.length) {
        const x = { bpm: get.bpm, note: get.note, ms: get.ms };
        x[derived === "time" ? "ms" : derived] = null;
        r = convert(x);
      }
      const show = (k, v) => { el("o-" + k).textContent = v == null ? "—" : fmt(v); };
      if (!r || !isFinite(r.bpm) || !isFinite(r.note) || !isFinite(r.ms)) {
        show("bpm", get.bpm && derived !== "bpm" ? get.bpm : null);
        show("note", get.note && derived !== "note" ? get.note : null);
        show("ms", get.ms && derived !== "time" ? get.ms : null);
        show("f", get.ms && derived !== "time" ? get.ms / MS_PER_F : null);
        const typed = bad.filter((q) => (q === "time" ? st.v[st.timeSrc] : st.v[q]).trim() !== ""); // ★ v100: まだ入れていない欄では言わない
        el("say").textContent = typed.length ? `${typed.map((q) => need[q]).join("・")}を、0 より大きい数で入れてください。` : "";
        el("say").classList.toggle("is-warn", typed.length > 0);
        return;
      }
      show("bpm", r.bpm); show("note", r.note); show("ms", r.ms); show("f", r.ms / MS_PER_F);
      let say = "";
      if (!isWhole(r.note)) {
        const k = nearestNote(r.note);
        say = `ちょうどの音符ではありません（近いのは ${noteName(k)}：${fmt(msOf(r.bpm, k))}ms・${fmt(msOf(r.bpm, k) / MS_PER_F)}f）。`;
      }
      el("say").textContent = say;
      el("say").classList.remove("is-warn");
    }
    box.addEventListener("input", (e) => {
      const i = e.target.closest("input[data-k]"); if (!i) return;
      const k = i.dataset.k, q = k === "ms" || k === "f" ? "time" : k;
      st.v[k] = i.value;
      if (q === "time") st.timeSrc = k;
      if (st.order[0] !== q) st.order = [q, st.order.find((x) => x !== q)];
      // いま入れている欄は消さない
      const d = derivedOf();
      const empty = (d === "time" ? ["ms", "f"] : [d]).concat(q === "time" ? [k === "ms" ? "f" : "ms"] : []).filter((x) => x !== k);
      for (const x of empty) { el(x).value = ""; st.v[x] = ""; }
      calc();
      store.set(KEY.conv, st);
    });
    // 入れ終わったら全角の数字などを半角に直す
    box.addEventListener("change", (e) => {
      const i = e.target.closest("input[data-k]"); if (!i) return;
      const v = i.value.normalize("NFKC").trim();
      if (v !== i.value) { i.value = v; st.v[i.dataset.k] = v; store.set(KEY.conv, st); }
    });
    calc();
  }

  // ---------------------------------------------------------------- 区間のBPMを変える（帳尻合わせ）
  // ここから下の計算は「BPM帳尻計算機」と同じ。BPM は1000倍の整数、長さは1920分音符いくつ分かの整数で持つ
  const G = 1920;
  // ★ v94: 使う音符は 4・8・12・16・24・32・48・64・96・128・1920分音符だけ。区間はこれらの足し算で表す（16分×3 → 8分×1 + 16分×1）
  const NOTES = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 1920];
  const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  const pbpm = (s) => { const m = /^(\d{1,3})(?:\.(\d{0,3}))?$/.exec(String(s ?? "").normalize("NFKC").trim()); if (!m) return null; const v = +m[1] * 1000 + +(m[2] || "").padEnd(3, "0"); return v >= 1000 && v <= 999000 ? v : null; };
  const f3 = (v) => String(v / 1000), den = (k) => G / gcd(k, G);
  // 長さ k（1920分音符いくつ分）を、使える音符（fine 分音符まで）の足し算にする。音符の数が一番少ない形（同じなら長い音符を多く）
  const plans = new Map();
  function planFor(fine) {
    let p = plans.get(fine);
    if (!p) { p = { coins: NOTES.filter((n) => n <= fine).map((n) => G / n).sort((a, b) => b - a), dp: [0] }; plans.set(fine, p); }
    return p;
  }
  function pieces(k, fine) {
    const p = planFor(fine), dp = p.dp;
    for (let x = dp.length; x <= k; x++) {
      let best = Infinity;
      for (const c of p.coins) if (c <= x && dp[x - c] + 1 < best) best = dp[x - c] + 1;
      dp.push(best);
    }
    if (!isFinite(dp[k])) return null;
    const out = new Map();
    for (let x = k; x > 0;) {
      const c = p.coins.find((c2) => c2 <= x && dp[x - c2] + 1 === dp[x]);
      out.set(c, (out.get(c) || 0) + 1); x -= c;
    }
    return [...out].map(([c, n]) => ({ note: G / c, n }));
  }
  const canMake = (k, fine) => pieces(k, fine) !== null;
  const pieceCount = (k, fine) => { const p = pieces(k, fine); return p ? p.reduce((a, x) => a + x.n, 0) : Infinity; };
  let curFine = 1920;
  const name = (k, fine = curFine) => { const p = pieces(k, fine) || pieces(k, 1920); return p ? p.map((x) => `${x.note}分×${x.n}`).join(" + ") : `1920分×${k}`; };
  function search(B, V, A, lo, hi, fine) {
    let best = null; const ok = [], near = [], L = A * (1 / B - 1 / V);
    const need = L < 0 ? -L / (1 / B - 1 / hi) : L / (1 / lo - 1 / B);
    if (!isFinite(need) || need < 0) return { ok, near };
    const bB = BigInt(B), bV = BigInt(V), bv = bB * bV, s = Math.max(1, Math.floor(need) - 1);
    for (let k = s; k < s + G * 40 && ok.length < 60; k++) {
      if (!canMake(k, fine)) continue;
      const d = BigInt(k + A) * bV - BigInt(A) * bB; if (d <= 0n) continue;
      const n = BigInt(k) * bv, w = Number((2n * n + d) / (2n * d));
      if (w < lo || w > hi) continue;
      if (n % d === 0n) ok.push({ k, w, err: 0 });
      else { const e = Math.abs(k / w - Number(d) / Number(bv)) * 125000; if (!best || e < best.err) best = { k, w, err: e }; if (near.length < 8 && e < 1) near.push({ k, w, err: e }); }
    }
    // ★ v100: 1ms 単位の端数。エディタが BPM の変わる所の時刻を 1ms 単位に切り捨てると、元に戻した後ろがこの分だけ早くなる
    //   （例：150 → 400（4分×1）→ 9.375（96分×1）は、元に戻す所が 416.666…ms 後ろで、2.0166…秒 → 2.016 秒になり、その後ろが 0.667ms 早まる）
    for (const c of ok) c.msd = msFrac(A, V, A + c.k, B);
    // ★ v94: 最適な補正区間 = ズレなしの中で、置く音符の数が一番少ない物（同じなら短い方）。★ v100: 1ms 単位の端数が無い物を先に
    let opt = null;
    for (const c of ok) { const pc = pieceCount(c.k, fine); if (!opt || (c.msd > 0) < (opt.msd > 0) || ((c.msd > 0) === (opt.msd > 0) && (pc < opt.pc || (pc === opt.pc && c.k < opt.k)))) opt = { ...c, pc }; }
    return { ok, near, best: opt || best };
  }
  // ★ v100 追加: 区切りの時刻の 1ms 単位の端数（ms）。変える区間の終わり（a 個分を BPM v）と、元に戻す所（b 個分を元の BPM B）
  //   音符 k 個分（1920分音符が単位）を BPM（1000倍）bpm で：k × 125000 ÷ bpm ms
  function msFrac(a, v, b, B) {
    const f = (k, bpm) => ((k * 125000) % bpm) / bpm;
    return Math.max(f(a, v), f(b, B));
  }

  // ★ v95: 疑似ソフランに最適なBPM。変える区間も補正区間も 1920分×1 として、
  //   ズレが一番小さく（ズレなしがあればズレなし）、その中で一番速い変更後のBPMと、その時の補正BPMを探す。
  //   1920分×1 を BPM V、続く 1920分×1 を BPM w にした時、元のBPM B の 1920分×2 と同じ時間 → 1/V + 1/w = 2/B
  function findMax(B, lo, hi, done, jobRef) {
    const id = ++jobRef.n;
    let v = 999000, near = null;
    const step = () => {
      if (id !== jobRef.n) return; const end = Date.now() + 25;
      for (; v > B && Date.now() < end; v--) {
        const n = B * v, d = 2 * v - B; // w = n / d（BPM は1000倍の整数）
        if (n % d === 0) { const w = n / d; if (w >= lo && w <= hi) return done({ k: 1, A: 1, w, err: 0, V: v }); continue; }
        const w = Math.round(n / d); if (w < lo || w > hi) continue;
        const err = Math.abs(1 / w - d / n) * 125000;
        if (!near || err < near.err - 1e-12) near = { k: 1, A: 1, w, err, V: v };
      }
      if (v > B) return setTimeout(step, 0);
      done(near || { none: "元のBPMより速くできるBPMがありません" });
    };
    setTimeout(step, 200);
  }
  // 区間の長さ（ms・f）：k は1920分音符いくつ分、bpm は1000倍
  const lenTxt = (k, bpm) => { const ms = k * 125000 / bpm; return `${fmt(ms)}ms・${fmt(ms / MS_PER_F)}f`; };

  function mountFix(box) {
    const opt = (sel, suffix) => NOTES.map((n) => `<option value="${n}"${n === sel ? " selected" : ""}>${n}分音符${suffix}</option>`).join("");
    box.innerHTML = `
      <h3>区間BPMの変更と補正</h3>
      <p class="bd-about">譜面の一部だけBPMを変えた時に、後ろのノーツがズレないよう、補正する区間とBPMを計算します。</p>
      <div class="bp-caps bp-fix-in">
        <label class="bp-sec"><span class="bp-lab">元のBPM</span><input data-k="bpm" inputmode="decimal" autocomplete="off" placeholder="—"></label>
        <div class="bp-sec bp-to" role="group" aria-label="変更後"><span class="bp-lab">変更後 BPM</span><input data-k="to" inputmode="decimal" autocomplete="off" placeholder="—" aria-label="変更後のBPM"><select data-k="note" aria-label="変える区間の音符">${opt(4, "")}</select><i class="bp-times" aria-hidden="true">×</i><input class="bp-cnt" data-k="cnt" inputmode="numeric" autocomplete="off" placeholder="—" aria-label="いくつ分"></div><!-- ★ v97: 変更後 BPM (240) (4分音符) × (2) -->
      </div>
      <!-- ★ v99: 「候補の条件を変える」を外した（補正BPMは1〜999・使う音符は1920分音符まで）。疑似ソフランに最適なBPMは下の別の枠に -->
      <p class="bp-say is-warn" data-k="msg" role="status"></p>
      <div data-k="out">
        <div class="bp-fig" data-k="fig" aria-hidden="true"></div>
        <ol class="bp-steps" data-k="steps"></ol>
        <h4>補正区間の候補</h4>
        <div class="bp-cands" data-k="list"></div>
        <button class="btn bp-morebtn" type="button" data-k="more">さらに表示</button>
      </div>`;
    const el = (k) => box.querySelector(`[data-k="${k}"]`);
    const ids = ["bpm", "to", "note", "cnt"]; // ★ v99: 下限・上限・使う最小の音符は外した（v98 までの保存は前の4つだけ使う）
    const saved = store.get(KEY.fix);
    if (Array.isArray(saved) && saved.length >= ids.length) ids.forEach((k, i) => {
      el(k).value = saved[i];
      if (el(k).tagName === "SELECT" && !el(k).value) el(k).value = "4"; // v93 までの音符（2分など）は使えない
    });
    let rows = [], pins = [], sel = 0, show = 8, st = {};
    const TAG = ["最適な補正区間"];
    // 候補は小さなチケット：左の半券に補正のBPM、右に区間とズレ
    const row = (c, i, t) => c.none
      ? `<div class="bp-cand pin none"><em>${esc(t || "")}</em><b>—</b><span>${esc(c.none)}</span></div>`
      : `<button type="button" class="bp-cand${t ? " pin" : ""}${c.err ? " is-near" : ""}" data-i="${i}" aria-pressed="${i === sel}"><em>${esc(t || "そのほか")}</em><b>BPM ${f3(c.w)}</b><span class="bp-cname">${esc(name(c.k))}</span><small>${c.err ? "近似：約" + (c.err < 0.001 ? "0.001ms未満" : c.err.toFixed(3) + "ms") + "のズレ" : "ズレなし"}</small></button>`; // ★ v101: 「（1ms単位の時刻では約…）」を消した
    function draw() {
      const all = [...pins, ...rows], c = all[sel] && !all[sel].none ? all[sel] : null, { B, A, V } = st;
      el("fig").hidden = el("steps").hidden = !c;
      if (c) {
        // 時間の帯：長さ＝時間（前後の元のBPMは、変える区間と補正区間の長い方の6割で見せる）
        const tA = A * 125000 / V, tK = c.k * 125000 / c.w, tE = Math.max(tA, tK) * 0.6;
        el("fig").innerHTML = figHtml([["", tE, B], ["a", tA, V], ["b", tK, c.w], ["", tE, B]]); // ★ v99: BPM だけ（「元」「に戻す」・音符は出さない）
        el("steps").innerHTML = `<li><span>変えたい区間の頭に <b class="a">BPM ${f3(V)}</b></span></li><li><span>${esc(name(A))}（${lenTxt(A, V)}）後ろに <b class="b">BPM ${f3(c.w)}</b></span></li><li><span>さらに ${esc(name(c.k))}（${lenTxt(c.k, c.w)}）後ろに <b>BPM ${f3(B)}</b>（元に戻す）</span></li>`;
      }
      el("list").innerHTML = pins.map((p, i) => row(p, i, TAG[i])).join("") + (rows.length ? '<h5>そのほか（短い順）</h5>' : "") + rows.slice(0, show).map((p, i) => row(p, i + pins.length, "")).join("");
      el("more").hidden = show >= rows.length;
      el("more").textContent = `さらに表示（残り ${rows.length - show}件）`;
    }
    function fail(t) { el("msg").textContent = t; el("out").hidden = true; }
    function run() {
      store.set(KEY.fix, ids.map((k) => el(k).value));
      const [B, V] = ["bpm", "to"].map((k) => pbpm(el(k).value)), c = String(el("cnt").value).normalize("NFKC").trim().replace(/^[×xX*]/, "");
      // ★ v100: 入れていない欄があるうちは何も出さない（入れた値が違う時だけ言う）
      const blank = ["bpm", "to", "cnt"].filter((k) => !String(el(k).value).trim());
      if ((!B && el("bpm").value.trim()) || (!V && el("to").value.trim())) return fail("BPMは1〜999、小数第三位までで入れてください。");
      if (c && (!/^\d{1,5}$/.test(c) || +c < 1)) return fail("音符の数は1以上の整数で入れてください。");
      if (blank.length) return fail("");
      const lo = LO, hi = HI, fine = 1920; curFine = fine;
      const A = G / +el("note").value * +c; st = { B, V, A };
      if (B === V) { el("msg").textContent = "元と同じBPMなので補正はいりません。"; el("out").hidden = true; return; }
      const r = search(B, V, A, lo, hi, fine);
      pins = [r.best || { none: "条件に合う候補がありません" }];
      rows = (r.ok.length < 3 ? [...r.ok, ...r.near].sort((x, y) => (x.err > 0) - (y.err > 0) || x.k - y.k) : r.ok).filter((x) => !pins.some((p) => p.k === x.k));
      show = 8; sel = pins[0].none ? (rows.length ? 1 : 0) : 0;
      el("msg").textContent = "";
      el("out").hidden = false; draw();
    }
    for (const k of ids) el(k).addEventListener(el(k).tagName === "SELECT" ? "change" : "input", run);
    el("list").addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (b) { sel = +b.dataset.i; draw(); const nb = el("list").querySelector(`[data-i="${sel}"]`); if (nb) nb.focus({ preventScroll: true }); } });
    el("more").addEventListener("click", () => { show += 12; draw(); });
    run();
  }

  // ★ v99 追加: 時間の帯（長さ＝時間）。[色, 時間, BPM（1000倍）, 下に出す字]
  const LO = 1000, HI = 999000; // 補正BPMは 1〜999
  const figHtml = (parts) => parts.map(([k, t, v, n]) => `<div class="${k}" style="flex-grow:${t}"><b>${f3(v)}</b>${n ? `<span>${esc(n)}</span>` : ""}</div>`).join("");

  // ★ v99 追加: 「1920分のBPM変更と補正」（v95〜v98 は区間BPMの枠の中の「疑似ソフランに最適なBPM」）。区間BPMの枠とは別に計算する
  //   1920分×1 を BPM V、続く 1920分×1 を BPM w にした時、元のBPM B の 1920分×2 と同じ時間になる組で、ズレが一番小さく一番速い V
  function mount1920(box) {
    box.innerHTML = `
      <h3>1920分のBPM変更と補正</h3>
      <div class="bp-caps bp-fix-in"><label class="bp-sec"><span class="bp-lab">元のBPM</span><input data-k="bpm" inputmode="decimal" autocomplete="off" placeholder="—"></label></div>
      <div class="bp-lcd bp-best" data-k="best" aria-live="polite">
        <div class="bp-best-main"><span class="bp-best-k">変更後のBPM</span><b class="bp-best-v" data-k="bestV">計算中…</b></div>
        <div class="bp-best-fix"><span class="bp-best-k">補正区間のBPM</span><b class="bp-best-w" data-k="bestW">—</b></div>
        <span class="bp-best-d" data-k="bestD"></span>
      </div>
      <p class="bp-say is-warn" data-k="msg" role="status"></p>
      <div class="bp-fig" data-k="fig" aria-hidden="true" hidden></div>`;
    const el = (k) => box.querySelector(`[data-k="${k}"]`);
    const saved = store.get(KEY.b1920);
    if (typeof saved === "string" && saved) el("bpm").value = saved;
    const job = { n: 0 };
    let B = 0;
    function drawBest(m) {
      const none = m && m.none !== undefined, ok = m && !none ? m : null;
      el("bestV").textContent = m ? (none ? "—" : f3(m.V)) : "計算中…";
      el("bestW").textContent = ok ? f3(ok.w) : "—";
      el("bestD").textContent = !m ? "" : none ? m.none : m.err ? `約${m.err < 0.001 ? "0.001ms未満" : m.err.toFixed(3) + "ms"}のズレ` : "ズレなし"; // ★ v101: 「（1ms単位の時刻では約…）」を消した
      el("best").classList.toggle("is-wait", !m);
      el("fig").hidden = !ok;
      if (ok) {
        // 前後の元のBPMは、変える区間と補正区間の長い方の6割で見せる。真ん中の2つの下に「1920分」
        const tA = 125000 / ok.V, tK = 125000 / ok.w, tE = Math.max(tA, tK) * 0.6;
        el("fig").innerHTML = figHtml([["", tE, B], ["a", tA, ok.V, "1920分"], ["b", tK, ok.w, "1920分"], ["", tE, B]]);
      }
    }
    function run() {
      store.set(KEY.b1920, el("bpm").value);
      B = pbpm(el("bpm").value);
      if (!B) { // ★ v100: 空の時は何も出さない
        job.n++; const typed = el("bpm").value.trim() !== "";
        el("msg").textContent = typed ? "BPMは1〜999、小数第三位までで入れてください。" : "";
        drawBest({ none: typed ? "入力を直すと計算します" : "" }); el("fig").hidden = true; return;
      }
      el("msg").textContent = "";
      drawBest(null);
      findMax(B, LO, HI, (m) => drawBest(m), job);
    }
    el("bpm").addEventListener("input", run);
    run();
  }

  function mount(host) {
    if (host.dataset.bpmMounted) return;
    host.dataset.bpmMounted = "1";
    // ★ v100: 1920分のBPM変更と補正 → 区間BPMの変更と補正 の順
    host.innerHTML = `<section class="bd-block bp-block" data-k="conv"></section><section class="bd-block bp-block" data-k="b1920"></section><section class="bd-block bp-block" data-k="fix"></section>`;
    mountConv(host.querySelector('[data-k="conv"]'));
    mount1920(host.querySelector('[data-k="b1920"]')); // ★ v99
    mountFix(host.querySelector('[data-k="fix"]'));
  }

  // ★ v100: 入れた値を残す名前を変えた（v99 までは初めの値 120・240 なども残っていたので、使わない）
  const KEY = { conv: "cv-bpm-conv2", fix: "cv-bpm-fix2", b1920: "cv-bpm-1920b" };
  window.CVBpm = { mount, _calc: { convert, msOf, search, findMax, pbpm, pieces, name, msFrac, MS_PER_F } };
})();
