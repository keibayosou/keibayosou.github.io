/* シミュ予想のページ（index.html / shushi.html 共通）。data/latest.json → data/<日付>.json を1分ごとに読み直す */
const App = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (x, d = 1) => (x * 100).toFixed(d) + "%";
  const yen = x => x.toLocaleString("ja-JP") + "円";
  const $ = id => document.getElementById(id);
  let D = null, sel = { jyo: null, key: null }, userPicked = false, forcedDay = null;
  const GTXT = { A: "自信あり", B: "やや自信", C: "普通", D: "やや混戦", E: "混戦" };

  function postDate(r) {
    if (!D || !r.post) return null;
    const d = D.date;
    return new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +r.post.slice(0, 2), +r.post.slice(3, 5));
  }
  const CLOSE_MIN = 2;                                    // 馬券の締切＝発走2分前
  const closeDate = r => { const p = postDate(r); return p ? new Date(p - CLOSE_MIN * 60000) : null; };
  const hhmm = d => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  function left(ms) {
    const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    return h ? `${h}時間${String(m).padStart(2, "0")}分` : m ? `${m}分${String(s).padStart(2, "0")}秒` : `${s}秒`;
  }
  // ---------------- 締切ベル（締切の1分前に鳴らす。ON/OFFはこの端末だけに記憶）
  const WEB_BELL = false;                                  // true に戻せばWEBのベルが復活
  const Bell = (() => {
    let on = false, ctx = null; const rung = new Set();
    try { on = localStorage.getItem("bell") === "1"; } catch (e) { }
    function ring() {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === "suspended") ctx.resume();
        const t0 = ctx.currentTime, dur = 2.4, out = ctx.createGain();
        out.gain.value = 0.0001; out.connect(ctx.destination);
        out.gain.setValueAtTime(0.0001, t0); out.gain.exponentialRampToValueAtTime(0.5, t0 + 0.02);
        out.gain.setValueAtTime(0.5, t0 + dur - 0.3); out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        const trem = ctx.createGain(); trem.gain.value = 0.5; trem.connect(out);          // ジリリ（打ち鳴らし）
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.type = "square"; lfo.frequency.value = 18; lg.gain.value = 0.5;
        lfo.connect(lg); lg.connect(trem.gain); lfo.start(t0); lfo.stop(t0 + dur);
        [[1046, 0.5], [2637, 0.25], [4186, 0.12]].forEach(([f, v]) => {                    // ベルの倍音
          const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.value = f; g.gain.value = v;
          o.connect(g); g.connect(trem); o.start(t0); o.stop(t0 + dur);
        });
        if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
      } catch (e) { }
    }
    function unlock() {           // スマホは、画面を1回触るまで音を出せない。最初のタッチで準備しておく
      try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume();
        const o = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0.0001; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.01); } catch (e) { }
    }
    ["touchstart", "click", "keydown"].forEach(ev => document.addEventListener(ev, () => { if (on) unlock(); }, { passive: true }));
    function btn() { const b = $("bell"); if (b) { b.textContent = on ? "🔔 ベル ON" : "🔕 ベル OFF"; b.classList.toggle("on", on); } }
    function toggle() { on = !on; try { localStorage.setItem("bell", on ? "1" : "0"); } catch (e) { } btn(); if (on) ring(); }   // ONにした時に1回鳴らして確認（スマホは押した時でないと音が出せない）
    function sync() {             // 別のタブでON/OFFを変えたら、こちらも合わせる（OFFのはずが鳴る、を防ぐ）
      try { const v = localStorage.getItem("bell") === "1"; if (v !== on) { on = v; btn(); } } catch (e) { }
    }
    window.addEventListener("storage", e => { if (e.key === "bell") sync(); });
    function check(now) {         // 締切の1分前を過ぎたレースで、まだ鳴らしていないものがあれば鳴らす
      sync();
      if (!WEB_BELL) return;                               // 2026-12-06 ユーザー「予想の窓の方のベル音は消して」→ベルはPC(bell_only.py)だけ
      if (!on || !D || !$("bell")) return;                 // ベルのボタンがあるページ（予想）だけで鳴らす
      for (const r of D.races) {
        const c = closeDate(r); if (!c) continue;
        const ms = c - now, k = D.date + r.key;
        if (ms > 0 && ms <= 60000 && !rung.has(k)) { rung.add(k); ring(); }
      }
    }
    return { toggle, check, btn };
  })();
  function nextRace() {           // 締切前の、いちばん近いレース
    if (!D) return null;
    const now = new Date();
    const up = D.races.filter(r => { const c = closeDate(r); return c && c > now; }).sort((a, b) => closeDate(a) - closeDate(b));
    return up.length ? up[0] : null;
  }
  function tick() {
    const n = new Date();
    $("clock").textContent = n.toLocaleTimeString("ja-JP", { hour12: false });
    $("today").textContent = n.toLocaleDateString("ja-JP", { month: "long", day: "numeric", weekday: "short" });
    Bell.check(n);
    const nx = nextRace(), el = $("next");
    if (!nx) { el.innerHTML = `<span class="lab">次のレース</span><b>${D ? "本日の締切は終了" : "—"}</b>`; }
    else {
      const ms = closeDate(nx) - n;
      el.innerHTML = `<span class="lab">次のレース　${esc(nx.jname)}${nx.rn}R ${esc(nx.post)}発走</span>
        <span class="cd ${ms < 300000 ? "hot" : ""}"><small>馬券締切まで あと</small>${left(ms)}</span>`;
    }
    const rc = $("rclose"), hc = $("hclose");            // 表示中のレースの締切（PCは時計の横 hclose にも出す 11/29）
    if (hc) hc.innerHTML = "";
    if (rc && D) {
      const r = D.races.find(x => x.key === rc.dataset.k), c = r && closeDate(r);
      if (c) { const ms = c - n, st = ms <= 0 ? "done" : ms < 300000 ? "hot" : "";
        rc.className = "rclose " + st;
        rc.innerHTML = ms > 0 ? `締切 ${hhmm(c)}　<b>あと ${left(ms)}</b>` : `締切 ${hhmm(c)}　<b>タイムアップ</b>`;
        if (hc) { hc.className = "hclose " + st;
          hc.innerHTML = `<span>${esc(r.jname)}${r.rn}R 締切 ${hhmm(c)}</span><b>${ms > 0 ? "あと " + left(ms) : "タイムアップ"}</b>`; } }
    }
  }
  async function load() {
    const bust = "?t=" + Date.now();
    let day = forcedDay;
    if (!day) { const L = await (await fetch("data/latest.json" + bust)).json(); day = L.date; App.days = L.days; }
    D = await (await fetch(`data/${day}.json` + bust)).json();
    $("upd").textContent = `データ更新 ${D.updated}（${hhmm(new Date())} に確認・1分ごとに自動で読み直し）`;
  }
  const wk = (w) => `<span class="wk w${w || 0}">`;
  function recLine(h, r) {          // 2026-12-01 馬自身の距離帯（同じ芝ダ±200m）・同じコースの実績（シミュに入れている事実）
    if (!h.bd) return "";
    const f = (a) => `<span class="nw">${a[0] ? `${a[0]}走 3着内${a[1]}回` : "初めて"}</span>`;
    return `<small class="rec">${esc(r.surf)}${r.dist - 200}〜${r.dist + 200}m：${f(h.bd)}</small><small class="rec">同じコース：${f(h.cr)}</small>`;
  }
  function horseLine(h, r) {
    // 期待値（勝率×単勝オッズ）と期待値順の順位（2026-11-30: 期待値の欄をここにまとめた）
    const ei = r.ev ? r.ev.order.indexOf(h.uma) : -1;
    const ev = ei >= 0 && h.odds ? h.p1 * h.odds : null;
    const evTxt = ev == null ? "" : `<span class="evl${ei === 0 ? " evtop" : ""}">期待値 <b class="${ev >= 1 ? "plus" : ""}">${ev.toFixed(2)}</b>・${ei + 1}位</span><br>`;
    return `<div class="pick"><div class="mk">${esc(h.mark)}</div>${wk(h.waku)}${h.uma}</span>
      <div class="nm">${esc(h.name)}<small>平均${h.avg.toFixed(1)}着${h.jockey ? "・" + esc(h.jockey) : ""}</small>${recLine(h, r)}</div>
      <div class="pr">勝率 <b>${pct(h.p1)}</b><br>3着内 ${pct(h.p3, 0)}<br>${evTxt}<span class="od">単勝 ${(h.odds_f ?? h.odds) ? "<b>" + (h.odds_f ?? h.odds).toFixed(1) + "</b>倍" : "—"}</span>
      <div class="bar"><i style="width:${Math.min(100, h.p3 * 100)}%"></i></div></div></div>`;
  }
  function evLine(h, i, r) {      // 期待値順の1頭（勝率×単勝オッズ）
    const ev = h.p1 * h.odds;
    return `<div class="pick"><div class="mk">${["◎", "○", "▲", "△", "☆"][i]}</div>${wk(h.waku)}${h.uma}</span>
      <div class="nm">${esc(h.name)}<small>シミュ${h.srk}位${h.jockey ? "・" + esc(h.jockey) : ""}</small></div>
      <div class="pr">期待値 <b class="${ev >= 1 ? "plus" : ""}">${ev.toFixed(2)}</b><br>勝率 ${pct(h.p1)}<br><span class="od">単勝 <b>${h.odds.toFixed(1)}</b>倍</span>
      <div class="bar"><i style="width:${Math.min(100, ev * 50)}%"></i></div></div></div>`;
  }
  function evCard(r) {             // 期待値順の上位5頭（推奨馬のすぐ下）
    if (!r.ev) return `<section class="card"><h2>期待値順の上位5頭（勝率×単勝オッズ）</h2><p class="muted" style="margin:0">単勝オッズが出てから表示します（当日朝から・発走30分前と15分前に更新）。</p></section>`;
    const hs = r.ev.order.map(u => r.horses.find(h => h.uma === u)).filter(Boolean);
    const same = r.ev.order[0] === r.horses[0].uma;
    return `<section class="card"><h2>期待値順の上位5頭（勝率×単勝オッズ）</h2>
      <p class="muted" style="margin:0 0 6px">上の5頭を、期待値（シミュの勝率×単勝オッズ${r.ev.at ? "・" + esc(r.ev.at) + "時点" : ""}）の大きい順に並べ替えたもの。期待値1.00＝払戻の見込みが買った額と同じ。${same ? "今回は◎が同じ馬です。" : ""}</p>
      ${hs.map((h, i) => evLine(h, i, r)).join("")}</section>`;
  }
  function evBetsCard(r) {         // 期待値順の買い目①〜⑥（おすすめの買い目のすぐ下）
    if (!r.ev) return "";
    return `<section class="card"><h2>期待値順の買い目（各2,000円）</h2>${r.ev.bets.map(b => betBlock(b, r.result, true)).join("")}
      <p class="muted" style="margin:6px 0 0">④〜⑥のBOXは同じ5頭なので、おすすめの買い目と同じ馬券です。過去の回収率は2026年1/4〜11/23（30分前のオッズで並べ替え）。</p></section>`;
  }
  function betBlock(b, res, evMode) {
    const hitSet = new Set();
    let ret = null;
    if (res) {
      const rb = (evMode ? (res.ev_bets || []) : res.bets).find(x => x.id === b.id); ret = rb ? rb.ret : 0;
      const pays = (b.id === "①" ? res.tan : (b.id === "②" || b.id === "④") ? res.umaren : b.id === "⑥" ? res.sanrentan : res.sanrenpuku) || [];
      pays.forEach(([k]) => hitSet.add(b.id === "⑥" ? k.join("-") : k.slice().sort((a, c) => a - c).join("-")));   // 三連単は着順どおり
    }
    let pts = b.points.map(p => { const k = p.join("-"); return `<span class="${hitSet.has(k) ? "hit" : ""}">${k}</span>`; }).join("");
    if (b.points.length > 20) {                 // ⑥ 三連単BOX（60点）は1行で
      const box = [...new Set(b.points.flat())], hit = b.points.map(p => p.join("-")).filter(k => hitSet.has(k));
      pts = `<span>${box.join("・")} のBOX</span>${hit.map(k => `<span class="hit">${k.replace(/-/g, "→")}</span>`).join("")}`;
    }
    const rt = ret === null ? "" : `<span class="ret ${ret > 0 ? "win" : "lose"}">${ret > 0 ? "的中 " + yen(ret) : "はずれ"}</span>`;
    return `<div class="bet"><div class="bh"><b>${esc(b.id)} ${esc(b.name)}</b><span>${b.points.length}点×${yen(b.unit || 100)}＝${yen(b.cost)} ${rt}</span></div>
      <div class="pts">${pts}</div>
      <div class="past">過去の回収率（2026年・この等級）${b.past}%／全体 ${b.past_all}%</div></div>`;
  }
  function raceCard(r) {
    const fin = r.stage === "15分前" || (r.stage === "30分前" && r.result);   // 12/6までは30分前が最終。15分前が取れなかったときも30分前のまま確定
    const stageTxt = r.stage === "15分前" ? `15分前の予想・買い目確定（${esc(r.made)}）`
      : r.stage === "30分前" ? (r.result ? `30分前の予想・買い目確定（${esc(r.made)}）` : `30分前の予想（${esc(r.made)}）・発走15分前に出し直して確定します`)
      : r.stage === "前日" ? `前日の予想（当日8:30と発走30分前・15分前に出し直します）` : `当日朝の予想（発走30分前・15分前に出し直して確定します）`;
    const SN = { "前日": "前日", "朝": "朝", "30分前": "30分前", "15分前": "確定" };
    const hist = (r.hist || []).length > 1 ? `<div class="muted" style="margin-top:4px;font-size:11.5px">◎の変化：${r.hist.map(([s, u]) => `${SN[s] || esc(s)} ${u}番`).join(" → ")}</div>` : "";
    const notes = (r.notes || []).map(n => `<div class="note">${esc(n)}</div>`).join("");
    const top5 = r.horses.slice(0, 5).map(h => horseLine(h, r)).join("");
    const res = r.result;
    const resHtml = res ? `<section class="card"><h2>結果</h2><div class="res">${res.order.map((u, i) => { const h = r.horses.find(x => x.uma === u) || {}; const pk = h.srk <= 5;   // 推奨馬（上位5頭）なら印をつけて目立たせる（2026-11-30）
         return `<span class="o">${i + 1}着</span><span class="rh${pk ? " pk" : ""}">${wk(h.waku)}${u}</span></span>${pk ? `<span class="rmk">${esc(h.mark)}</span>` : ""}`; }).join("")}
       <span class="o">◎は${res.hon_fin ? res.hon_fin + "着" : "—"}</span>${(() => { const n = res.order.filter(u => (r.horses.find(x => x.uma === u) || {}).srk <= 5).length; return `<span class="rsum${n ? " on" : ""}">推奨馬から3着内 ${n}頭</span>`; })()}${r.ev && r.ev.order[0] !== r.horses[0].uma ? `<span class="o">期待値◎${r.ev.order[0]}番は${res.ev_hon_fin ? res.ev_hon_fin + "着" : "—"}</span>` : ""}</div>
       <div class="muted" style="margin-top:6px">単勝 ${res.tan.map(([k, v]) => k.join("") + "番 " + yen(v)).join("・")}　馬連 ${res.umaren.map(([k, v]) => k.join("-") + " " + yen(v)).join("・")}　三連複 ${res.sanrenpuku.map(([k, v]) => k.join("-") + " " + yen(v)).join("・")}　三連単 ${(res.sanrentan || []).map(([k, v]) => k.join("→") + " " + yen(v)).join("・")}</div></section>` : "";
    const rows = r.horses.map(h => `<tr class="${h.srk <= 5 ? "top5" : ""}"><td>${h.srk}</td><td class="l">${esc(h.mark)}</td><td>${wk(h.waku)}${h.uma}</span></td>
        <td class="nmc">${esc(h.name)}</td><td>${pct(h.p1)}</td><td>${pct(h.p2, 0)}</td><td>${pct(h.p3, 0)}</td><td>${h.avg.toFixed(1)}</td><td>${(h.odds_f ?? h.odds) ? (h.odds_f ?? h.odds).toFixed(1) : "—"}</td><td>${h.odds ? (h.p1 * h.odds).toFixed(2) : "—"}</td></tr>`).join("");
    const oddsNote = r.horses.some(h => h.odds_f) ? "オッズは確定の単勝" : r.horses.some(h => h.odds) ? `オッズは${esc(r.odds_at)}時点の単勝` : "オッズは当日朝から出ます";
    const why = r.reasons.map(t => `<li class="${t.startsWith("⚠") ? "w" : ""}">${esc(t)}</li>`).join("");
    const crs = (r.course.lines || []).map(t => `<li>${esc(t)}</li>`).join("");
    return `<div class="colL">
    <section class="card">
      <div class="race-h"><div>
        <div class="rt">${esc(r.jname)} ${r.rn}R <span style="font-weight:600">${esc(r.post)}発走</span></div>
        <div class="rs">${esc(r.title)}　${esc(r.surf)}${r.dist}m・${r.n}頭${r.going ? "・馬場 " + esc(r.going) : ""}</div>
        <div id="rclose" class="rclose" data-k="${esc(r.key)}"></div>
        <span class="stage ${fin ? "" : "morning"}">${stageTxt}</span> <a class="howto-l" href="howto.html">予想の考え方 ›</a>${hist}${notes}
      </div>
      <div class="grade g${esc(r.grade)}"><span>自信</span><b>${esc(r.grade)}</b><span>${GTXT[r.grade] || ""}</span></div></div>
    </section>
    ${resHtml}
    <section class="card"><h2>推奨馬（シミュレーションの上位5頭）</h2>${r.ev ? `<p class="muted" style="margin:0 0 6px">期待値＝勝率×単勝オッズ${r.ev.at ? "（" + esc(r.ev.at) + "時点）" : ""}。1.00で払戻の見込みが買った額と同じ。「1位」が5頭の中で期待値が一番大きい馬（期待値◎）。期待値順の成績は収支ページの「期待値」タブで見られます。</p>` : ""}${top5}${in3Block(r)}</section>
    <section class="card"><h2>おすすめの買い目（各2,000円）</h2>${r.bets.map(b => betBlock(b, res)).join("")}</section>
    <!-- 期待値順の買い目は 2026-11-30 に予想ページから外した（記録は result.ev_bets・収支ページの「期待値」タブ） -->
    </div><div class="colR">
    <section class="card"><h2>◎ ${r.horses[0].uma} ${esc(r.horses[0].name)} を推す根拠</h2><ul class="why">${why}</ul></section>
    <section class="card"><h2>確率一覧（1万回のシミュレーション）</h2><div class="scroll"><table class="pt">
      <thead><tr><th>順</th><th class="l">印</th><th>馬番</th><th class="l">馬名</th><th>勝率</th><th>2着内</th><th>3着内</th><th>平均着順</th><th>オッズ</th><th>期待値</th></tr></thead><tbody>${rows}</tbody></table></div><p class="muted" style="margin:6px 0 0">${oddsNote}（シミュの予想にはオッズ・人気を使っていません）。期待値＝勝率×${r.odds_at ? esc(r.odds_at) + "時点の" : ""}単勝オッズ。</p></section>
    <section class="card course"><h2>コースの解説　${esc(r.course.title)}</h2><ul class="why">${crs}</ul></section>
    ${babaCard(r)}
    ${memoCard(r)}</div>`;
  }
  function in3Block(r) {      // 推奨5頭のうち3着以内に入る頭数と、1〜3着の馬が5頭の中にいる確率（2026-12-07〜）
    const q = r.in3; if (!q) return "";
    const P = r.in3_past && r.in3_past.k ? r.in3_past : null;      // 同じ頭数帯の実績（12/5・6の分は等級別の配列なので出さない）
    const ge = (a, i) => a.slice(i).reduce((x, y) => x + y, 0);
    const td = (v, pv) => `<td>${pct(v, 1)}${pv != null ? `<br><small class="muted">過去 ${pct(pv, 0)}</small>` : ""}</td>`;
    const k = [td(ge(q, 1), P && ge(P.k, 1)), td(ge(q, 2), P && ge(P.k, 2)), td(q[3], P && P.k[3]), td(q[0], P && P.k[0])].join("");
    const o = r.pos5 ? `<div style="font-weight:700;font-size:13px;margin-top:8px">着順ごとに、その馬がこの5頭の中にいる確率</div>
      <div class="scroll"><table class="pt"><thead><tr><th>1着</th><th>2着</th><th>3着</th></tr></thead><tbody><tr>${r.pos5.map((v, i) => td(v, P && P.pos[i])).join("")}</tr></tbody></table></div>` : "";
    return `<div style="margin-top:8px"><div style="font-weight:700;font-size:13px">この5頭から3着以内に入る頭数</div>
      <div class="scroll"><table class="pt"><thead><tr><th>1頭以上</th><th>2頭以上</th><th>3頭とも</th><th>0頭</th></tr></thead><tbody><tr>${k}</tr></tbody></table></div>${o}
      <p class="muted" style="margin:4px 0 0;font-size:11.5px">1万回のシミュで数えた確率。ちょうど1頭 ${pct(q[1], 1)}・ちょうど2頭 ${pct(q[2], 1)}。${P ? `「過去」は${esc(P.label)}のレース${P.R.toLocaleString()}Rの実績（2026/1/4〜11/23）。` : ""}</p></div>`;
  }
  function babaCard(r) {      // 馬場レポート（参考に反映）
    const b = r.baba; if (!b) return "";
    return `<section class="card"><h2>馬場レポート（参考に反映）</h2>
      <div class="memo"><div class="mt"><b>レポート</b>　${esc(b.report)}</div><div class="mt"><b>シミュの見込み</b>　${esc(b.sim)}</div>
      <div class="mt" style="color:var(--accent)">→ ${esc(b.act)}</div>
      ${(b.lines || []).length ? `<div class="mc">${b.lines.map(esc).join("<br>")}</div>` : ""}</div></section>`;
  }
  function memoCard(r) {      // メモ馬（表示だけ・予想には入れていない）
    if (!D.memo_on) return "";
    const ms = r.memo || [];
    const body = ms.length ? ms.map(m => {
      const h = r.horses.find(x => x.uma === m.uma) || {};
      return `<div class="memo ${m.pick ? "pk" : ""}"><div class="mh">${m.pick ? `<b class="star">★厳選${m.pick}</b>` : ""}${wk(h.waku)}${m.uma || "?"}</span> <b>${esc(m.name)}</b>${h.srk ? `<span class="muted">（シミュ${h.srk}位）</span>` : ""}</div>
        ${m.memo ? `<div class="mt">次走条件　${esc(m.memo)}</div>` : ""}${m.card ? `<div class="mc">📝 ${esc(m.card)}</div>` : ""}${m.cond ? `<div class="mt">🎯 次走狙いたい条件　${esc(m.cond)}</div>` : ""}</div>`;
    }).join("") : `<p class="muted" style="margin:0">このレースにメモ馬はいません</p>`;
    return `<section class="card"><h2>メモ馬（参考・予想には入れていません）</h2>${body}</section>`;
  }
  function renderNav() {
    const ven = [...new Set(D.races.map(r => r.jname))];
    if (!sel.jyo || !ven.includes(sel.jyo)) sel.jyo = ven[0];
    $("venues").innerHTML = `<button class="auto ${userPicked ? "" : "on"}" id="autobtn">${userPicked ? "▶ 次のレースへ" : "⏱ 自動で次のレース"}</button>`
      + ven.map(v => `<button class="${v === sel.jyo ? "on" : ""}" data-v="${esc(v)}">${esc(v)}</button>`).join("");
    const rs = D.races.filter(r => r.jname === sel.jyo).sort((a, b) => a.rn - b.rn);
    const now = new Date();
    $("rnums").innerHTML = rs.map(r => `<button class="${r.key === sel.key ? "on" : ""} ${postDate(r) && postDate(r) < now ? "done" : ""}" data-k="${r.key}">${r.rn}R<small>${esc(r.post)}</small></button>`).join("");
    $("autobtn").onclick = () => { userPicked = false; render(); window.scrollTo({ top: 0, behavior: "smooth" }); };
    document.querySelectorAll("#venues button[data-v]").forEach(b => b.onclick = () => { sel.jyo = b.dataset.v; const f = D.races.filter(r => r.jname === sel.jyo); const nx = nextRace(); sel.key = (nx && nx.jname === sel.jyo ? nx : f.sort((a, c) => a.rn - c.rn)[0]).key; userPicked = true; render(); });
    document.querySelectorAll("#rnums button").forEach(b => b.onclick = () => { sel.key = b.dataset.k; userPicked = true; render(); });
  }
  function render() {
    if (!D || !D.races.length) { $("main").innerHTML = `<p class="pad muted">この日の予想はまだありません。</p>`; return; }
    if (!userPicked || !D.races.find(r => r.key === sel.key)) {
      const nx = nextRace() || D.races[D.races.length - 1]; sel.key = nx.key; sel.jyo = nx.jname;
    }
    renderNav();
    const r = D.races.find(x => x.key === sel.key);
    $("main").innerHTML = raceCard(r);
    tick();
  }
  // ---------------- 画面そのもの（app.js・style.css）が新しくなったら自動で読み込み直す（付けっぱなし用 11/29）
  function watchVersion() {
    const m = (document.querySelector('script[src*="app.js"]') || {}).src?.match(/v=(\w+)/), cur = m && m[1];
    if (!cur) return;
    setInterval(async () => {
      try {
        const t = await (await fetch(location.pathname + "?vchk=" + Date.now(), { cache: "no-store" })).text();
        const v = (t.match(/app\.js\?v=(\w+)/) || [])[1];
        if (v && v !== cur) location.reload();
      } catch (e) { }
    }, 5 * 60000);
  }
  async function page() {
    watchVersion();
    const q = new URLSearchParams(location.search); forcedDay = q.get("d");
    setInterval(tick, 1000);
    if ($("bell")) { if (!WEB_BELL) $("bell").style.display = "none"; else { $("bell").onclick = Bell.toggle; Bell.btn(); } }
    try { await load(); } catch (e) { $("main").innerHTML = `<p class="pad muted">データを読めませんでした。</p>`; return; }
    tick(); render();
    setInterval(async () => { try { await load(); render(); } catch (e) { } }, 60000);
    // スマホでブラウザに戻ったら、すぐに最新を読み直す
    document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible") { try { await load(); render(); tick(); } catch (e) { } } });
  }
  // ---------------- 収支
  // ランキング（今まで通りの◎〜☆）と期待値順（上位5頭を勝率×単勝オッズで並べ替え）を切り替える（2026-11-30）
  let sMode = "rank";
  try { sMode = localStorage.getItem("shushiMode") === "ev" ? "ev" : "rank"; } catch (e) { }
  const EVM = () => sMode === "ev";
  const V = s => s ? (EVM() ? s.e : s) : null;      // 日・開催・等級・会場のまとまりから、今のタブの数字を取り出す
  function modeTabs() {
    return `<div style="margin:12px 12px 0"><div class="row tog" style="margin:0 0 8px;gap:8px">${[["rank", "ランキング"], ["ev", "期待値"]].map(([m, l]) => `<button class="btn ${sMode === m ? "" : "ghost"}" data-smode="${m}" style="flex:1;font-size:15px;padding:8px 0">${l}</button>`).join("")}</div>
      <p class="muted" style="margin:0;font-size:13px">${EVM() ? "期待値：シミュの上位5頭を、期待値（勝率×単勝オッズ）の大きい順に並べ替えた◎〜☆で買った成績。記録は過去のシミュ2026年1/4〜11/23（30分前のオッズ）と実戦11/28から。④〜⑥のBOXは同じ5頭なのでランキングと同じ。" : "ランキング：シミュの勝率の順（今まで通り）の◎〜☆で買った成績。"}</p></div>`;
  }
  function bindTabs() {
    document.querySelectorAll("button[data-smode]").forEach(b => b.onclick = () => {
      sMode = b.dataset.smode; try { localStorage.setItem("shushiMode", sMode); } catch (e) { }
      showDay(cur);
    });
  }
  function shushiRender() {
    const ev = EVM();
    const T = ev ? (D.total_ev || {}) : D.total, names = D.bet_names, PA = ev ? (D.past_ev || []) : D.past_all;
    let C = 0, Rt = 0;
    const rows = Object.keys(T).map((k, i) => {
      const t = T[k]; C += t.cost; Rt += t.ret;
      const rr = t.cost ? (t.ret / t.cost * 100).toFixed(1) + "%" : "—", pl = t.ret - t.cost;
      return `<tr><td class="l">${esc(k)} ${esc(names[k])}</td><td>${t.n}R</td><td>${t.hit}</td><td>${yen(t.cost)}</td><td>${yen(t.ret)}</td><td class="${pl >= 0 ? "plus" : "minus"}">${pl >= 0 ? "+" : ""}${yen(pl)}</td><td><b>${rr}</b></td><td class="muted">${PA[i] != null ? PA[i] + "%" : "—"}</td></tr>`;
    }).join("");
    const buyR = D.races.filter(r => r.cls !== "新馬" && r.cls !== "未出走");   // 新馬戦は買わないので日の収支から除く（2026-12-20）
    const done = buyR.filter(r => r.result && (!ev || r.result.ev_bets));
    const kpi = `<div class="kpi"><div><span>結果が出たレース</span><b>${done.length} / ${buyR.length}R</b></div><div><span>6つ合計の投資</span><b>${yen(C)}</b></div>
      <div><span>6つ合計の払戻</span><b>${yen(Rt)}</b></div><div><span>6つ合計の回収率</span><b>${C ? (Rt / C * 100).toFixed(1) + "%" : "—"}</b></div></div>`;
    const rr = done.map(r => { const s = r.result;
      return raceRow(ev ? [r.jname, r.rn, r.grade, r.ev.order[0], s.ev_hon_fin, s.ev_hon_ninki, s.ev_hon_odds, s.ev_bets.map(b => b.ret), r.horses[0].uma]
                        : [r.jname, r.rn, r.grade, r.horses[0].uma, s.hon_fin, s.hon_ninki, s.hon_odds, s.bets.map(b => b.ret)]); }).join("");
    $("main").innerHTML = `${modeTabs()}
      <section class="card"><h2>${md(D.date)}の収支${ev ? "（期待値）" : ""} <span class="stage" style="margin:0;padding:1px 8px">実戦</span></h2>${kpi}</section>
      <section class="card"><h2>買い方ごと</h2><div class="scroll"><table class="pt"><thead><tr><th class="l">買い方</th><th>R</th><th>的中</th><th>投資</th><th>払戻</th><th>収支</th><th>回収率</th><th>過去</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="muted">新馬戦は買わないので含みません。「過去」は${ev ? "2026年1/4〜11/23（2,751R）" : "2026年1/4〜11/23（2,754R）"}のシミュレーションでの回収率。</p></section>
      ${(() => { const z = [0, 1, 2, 3, 4].map(() => [0, 0, 0]); done.forEach(r => ((ev ? r.result.ev_top5_fin : r.result.top5_fin) || []).forEach((f, i) => { if (f >= 1 && f <= 3) z[i][f - 1]++; })); return t5Card(z, done.length, `上位5頭着順${ev ? "（期待値順）" : ""}　${md(D.date)}`); })()}
      ${payCard(rr, true)}
      <div id="hist"></div>`;
    bindTabs(); histRender();
  }
  // レースごとの払戻の1行: [場, R, 等級, ◎, 着順, 人気, オッズ, [①〜⑥の払戻], (期待値のとき)ランキングの◎]
  function raceRow(v) {
    const same = v[8] != null && v[8] === v[3] ? '<small class="muted">同</small>' : "";
    return `<tr><td class="l">${esc(v[0])}${v[1]}R</td><td>${esc(v[2])}</td><td>${v[3] != null ? v[3] : "—"}${same}</td><td>${v[4] ? v[4] + "着" : "—"}</td><td>${v[5] ? v[5] + "人気" : "—"}</td><td>${v[6] ? (+v[6]).toFixed(1) : "—"}</td>${(v[7] || []).map(x => `<td class="${x > 0 ? "plus" : "muted"}">${x > 0 ? x.toLocaleString() : "·"}</td>`).join("")}</tr>`;
  }
  function payCard(rows, live) {
    return `<section class="card"><h2>レースごとの払戻（円）${EVM() ? "（期待値）" : ""}</h2><div class="scroll"><table class="pt h"><thead><tr><th class="l">レース</th><th>等級</th><th>${EVM() ? "期待値◎" : "◎"}</th><th>着順</th><th>人気</th><th>オッズ</th><th>①</th><th>②</th><th>③</th><th>④</th><th>⑤</th><th>⑥</th></tr></thead><tbody>${rows || `<tr><td class="l muted" colspan="12">${live || !EVM() ? "まだ結果がありません" : "この日は期待値の記録がありません（過去は1/4〜11/23、実戦は11/28から）"}</td></tr>`}</tbody></table></div>
      ${EVM() ? `<p class="muted">「同」はランキングの◎と同じ馬。</p>` : ""}</section>`;
  }
  // ---------------- 期待値順（シミュ上位5頭を 勝率×単勝オッズ で並べ替え・2026-11-29〜）。④〜⑥のBOXは現行と同じなので①〜③だけ出す
  const EVK = ["①", "②", "③"];
  const sumE = ds => { const s = { n: 0, b: {}, t5: [0, 1, 2, 3, 4].map(() => [0, 0, 0]) }; EVK.concat(["④", "⑤", "⑥"]).forEach(k => s.b[k] = [0, 0, 0]);
    ds.forEach(d => { if (!d.e) return; s.n += d.e.n; Object.keys(d.e.b).forEach(k => { for (let i = 0; i < 3; i++) s.b[k][i] += d.e.b[k][i]; });
      (d.e.t5 || []).forEach((v, i) => v.forEach((c, j) => s.t5[i][j] += c)); }); return s; };
  function evCum() {      // 期待値順の通算と、同じ日の現行との比べ
    const ds = H.days.filter(d => d.e); if (!ds.length) return "";
    const E = sumE(ds), A = sumDays(ds), live = ds.filter(d => d.src === "実戦"), past = ds.filter(d => d.src !== "実戦");
    const line = (lab, X, Y, n) => EVK.map((k, i) => { const [c, r, h] = X.b[k], [c2, r2] = Y.b[k];
      return `<tr>${i === 0 ? `<td class="l" rowspan="3" style="white-space:nowrap">${lab}<br><small class="muted">${n.toLocaleString()}R</small></td>` : ""}<td class="l" style="white-space:nowrap">${esc(k)} ${esc(SHORT[k])}</td><td>${(h / X.n * 100).toFixed(1)}%</td><td>${man(c)}</td><td>${man(r)}</td><td class="${r - c >= 0 ? "plus" : "minus"}">${sign(r - c)}</td><td><b>${c ? (r / c * 100).toFixed(1) : "—"}%</b></td><td class="muted">${c2 ? (r2 / c2 * 100).toFixed(1) : "—"}%</td></tr>`; }).join("");
    const blk = (lab, sub) => sub.length ? line(lab, sumE(sub), sumDays(sub), sumE(sub).n) : "";
    return `<section class="card"><h2>期待値とランキングの比べ（${md(ds[0].d)}〜${md(ds.at(-1).d)}・${ds.length}日）</h2>
      <div class="scroll"><table class="pt h"><thead><tr><th class="l">期間</th><th class="l">買い方</th><th>的中率</th><th>投資</th><th>払戻</th><th>収支</th><th>回収率</th><th>ランキング</th></tr></thead><tbody>
      ${blk("実戦", live)}${blk("過去のシミュ", past)}${line("合計", E, A, E.n)}</tbody></table></div>
      <p class="muted">「ランキング」は同じ日の今まで通りの◎〜☆の回収率。過去は30分前のオッズが残っている2026年1/4〜11/23（10/24〜11/23は当日の30分前予想に残っていたオッズ）。④〜⑥はランキングと同じ。</p></section>`;
  }
  // ---------------- 年間・開催ごと・日別（data/history.json）
  let H = null, hMode = "pl";
  const WD = "日月火水木金土";
  const dObj = d => new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));
  const md = d => `${+d.slice(4, 6)}/${+d.slice(6, 8)}(${WD[dObj(d).getDay()]})`;
  const man = x => Math.abs(x) >= 10000 ? (x / 10000).toFixed(Math.abs(x) >= 1e6 ? 0 : 1) + "万" : x.toLocaleString("ja-JP");
  const sign = x => (x >= 0 ? "+" : "") + man(x);
  const SHORT = { "①": "単勝", "②": "馬連◎流し", "③": "三連複◎流し", "④": "馬連BOX", "⑤": "三連複BOX", "⑥": "三連単BOX" };
  function sumDays(ds) {
    const s = { n: 0, b: {}, t5: [0, 1, 2, 3, 4].map(() => [0, 0, 0]) };
    Object.keys(H.bet_names).forEach(k => s.b[k] = [0, 0, 0]);
    ds.forEach(d => { s.n += d.n; Object.keys(d.b).forEach(k => { for (let i = 0; i < 3; i++) s.b[k][i] += d.b[k][i]; });
      (d.t5 || []).forEach((v, i) => v.forEach((c, j) => s.t5[i][j] += c)); });
    if (ds.some(d => d.e)) s.e = sumE(ds);
    return s;
  }
  function cell(c, r) {
    if (!c) return `<td class="muted">—</td>`;
    if (hMode === "pl") return `<td class="${r - c >= 0 ? "plus" : "minus"}">${sign(r - c)}</td>`;
    const p = r / c * 100; return `<td class="${p >= 100 ? "plus" : ""}">${p.toFixed(0)}%</td>`;
  }
  const T5M = { fd: "着別度数", w: "1着率", t3: "3着以内率" };       // 上位5頭着順の見せ方
  function rowT5(s) {
    const t5 = s.t5 || (s.t5 = null);
    if (!t5) return `<td class="muted" colspan="5">—</td>`;
    return t5.map((v, i) => { const t3 = v[0] + v[1] + v[2], n = s.n;
      if (hMode === "fd") return `<td>${v[0]}-${v[1]}-${v[2]}-${n - t3}</td>`;
      const p = (hMode === "w" ? v[0] : t3) / n * 100;
      return `<td class="${i === 0 ? "" : "muted"}" style="${i === 0 ? "font-weight:800" : ""}">${p.toFixed(0)}%</td>`; }).join("");
  }
  function rowCells(s0) {     // s0: 日・開催・等級・会場のまとまり（今のタブの数字を使う）
    const s = V(s0), K = Object.keys(H.bet_names);
    if (!s || !s.n) return `<td class="muted">—</td>` + `<td class="muted">—</td>`.repeat(T5M[hMode] ? 5 : K.length + 1);
    const nC = `<td>${s.n}</td>`;
    if (T5M[hMode]) return nC + rowT5(s);
    let C = 0, R = 0;
    const cs = K.map(k => { const [c, r] = s.b[k]; C += c; R += r; return cell(c, r); }).join("");
    return nC + cs + cell(C, R).replace("<td", `<td style="font-weight:800"`);
  }
  function groups() {   // 開催ごと：2日以内に続く日をひとまとめ（土日・3日開催）
    const G = []; let cur = null;
    H.days.forEach(d => {
      if (cur && (dObj(d.d) - dObj(cur.at(-1).d)) / 864e5 <= 2) cur.push(d); else { cur = [d]; G.push(cur); }
    });
    return G;
  }
  function histRender() {
    const el = $("hist"); if (!el || !H) return;
    const K = Object.keys(H.bet_names);
    const head = T5M[hMode] ? `<tr><th class="l">${"{L}"}</th><th>R</th>${["◎", "○", "▲", "△", "☆"].map(k => `<th>${k}</th>`).join("")}</tr>`
      : `<tr><th class="l">${"{L}"}</th><th>R</th>${K.map(k => `<th>${k}</th>`).join("")}<th>合計</th></tr>`;
    const ev = EVM(), headEv = head, headN = head;
    const YD = ev ? H.days.filter(d => d.e) : H.days;
    const Y = V(sumDays(YD));
    let C = 0, R = 0;
    const yr = K.map(k => {
      const [c, r, h] = Y.b[k]; C += c; R += r;
      return `<tr><td class="l" style="white-space:nowrap">${esc(k)} ${esc(SHORT[k] || "")}</td><td>${(h / Y.n * 100).toFixed(1)}%</td><td>${man(c)}</td><td>${man(r)}</td><td class="${r - c >= 0 ? "plus" : "minus"}">${sign(r - c)}</td><td><b>${(r / c * 100).toFixed(1)}%</b></td></tr>`;
    }).join("");
    const first = YD[0].d, last = YD.at(-1).d, live = YD.filter(d => d.src === "実戦");
    const tag = ds => ds.some(d => d.src === "実戦") ? ` <span class="stage" style="margin:0;padding:1px 6px">実戦</span>` : "";
    const G = groups().reverse();
    const glab = g => { const a = g[0].d, b = g.at(-1).d; if (g.length === 1) return md(a); return md(a) + "〜" + (a.slice(4, 6) === b.slice(4, 6) ? md(b).replace(/^\d+\//, "") : md(b)); };
    const gr = G.map(g => `<tr data-d="${g[0].d}"><td class="l">${glab(g)}${tag(g)}<br><small class="muted">${[...new Set(g.flatMap(d => d.v))].join("・")}</small></td>${rowCells(sumDays(g))}</tr>`).join("");
    let lastM = "";
    const dr = H.days.slice().reverse().map(d => {
      const m = d.d.slice(4, 6), mh = m !== lastM ? `<tr><td class="l" colspan="${K.length + 3}" style="background:var(--chip);font-weight:700">${+m}月</td></tr>` : ""; lastM = m;
      return mh + `<tr data-d="${d.d}"><td class="l">${md(d.d)}${tag([d])}<br><small class="muted">${d.v.join("・")}</small></td>${rowCells(d)}</tr>`;
    }).join("");
    const tog = `<div class="row tog" style="margin-bottom:8px">${[["pl", "収支（円）"], ["rr", "回収率"], ["fd", "着別度数"], ["w", "1着率"], ["t3", "3着以内率"]].map(([m, l]) => `<button class="btn ${hMode === m ? "" : "ghost"}" data-m="${m}">${l}</button>`).join("")}</div>
      ${T5M[hMode] ? `<p class="muted" style="margin:0 0 6px">${EVM() ? "期待値順（上位5頭を勝率×単勝オッズの大きい順に並べ替え）" : "ランキング（シミュの勝率の順）"}の◎〜☆の${hMode === "fd" ? "着別度数（1着-2着-3着-4着以下のレース数）" : T5M[hMode]}</p>` : ""}`;
    el.innerHTML = `
      <section class="card"><h2>2026年の通算${ev ? "（期待値）" : ""}（${md(first)}〜${md(last)}・${YD.length}日・${Y.n.toLocaleString()}R）</h2>
        <div class="kpi"><div><span>6つ合計の投資</span><b>${yen(C)}</b></div><div><span>6つ合計の払戻</span><b>${yen(R)}</b></div>
        <div><span>6つ合計の収支</span><b class="${R - C >= 0 ? "plus" : "minus"}">${sign(R - C)}円</b></div><div><span>6つ合計の回収率</span><b>${(R / C * 100).toFixed(1)}%</b></div></div>
        <div class="scroll" style="margin-top:10px"><table class="pt"><thead><tr><th class="l">買い方</th><th>的中率</th><th>投資</th><th>払戻</th><th>収支</th><th>回収率</th></tr></thead><tbody>${yr}</tbody></table></div>
        <p class="muted">金額は円（万＝1万円）。② ◎-2〜5位（4点×500円）　③ ◎-2〜5位（6点×300円＝1,800円）　④⑤ 1〜5位のBOX（10点×200円）　⑥ 1〜5位のBOX（60点×100円＝6,000円）</p>
        <p class="muted">${live.length ? `実戦は${md(live[0].d)}から。それより前は` : ""}過去のシミュレーション（予想の作り方は本番と同じ・朝の情報まで）を、実際の払戻で計算したもの。新馬戦・障害は含みません。${ev ? "期待値は30分前のオッズが残っているレースだけ（10/24〜11/23は当日の30分前予想に残っていたオッズ）。" : ""}</p></section>
      ${ev ? evCum() : ""}
      ${ev ? t5Card(Y.t5, Y.n, "上位5頭着順（期待値順）　2026年の通算") : (() => { const [z, n] = sumT5(H.days); return t5Card(z, n, "上位5頭着順　2026年の通算"); })()}
      ${(H.grades || []).length ? `<section class="card"><h2>自信の等級（A〜E）2026年の通算</h2>${tog}<div class="scroll"><table class="pt h"><thead>${headN.replace("{L}", "等級")}</thead><tbody>${H.grades.map(v => `<tr><td class="l"><span class="gchip g${esc(v.v)}">${esc(v.v)}</span> <small class="muted">${esc(GTXT[v.v] || "")}</small></td>${rowCells(v)}</tr>`).join("")}</tbody></table></div>
        <p class="muted">等級は、1万回のシミュレーションでの1位の馬の着順のぶれ（A＝ぶれが小さく自信あり／E＝混戦）。</p></section>` : ""}
      ${(H.venues || []).length ? `<section class="card"><h2>会場別（2026年）</h2>${tog}<div class="scroll"><table class="pt h"><thead>${headN.replace("{L}", "会場")}</thead><tbody>${H.venues.map(v => `<tr><td class="l">${esc(v.v)}</td>${rowCells(v)}</tr>`).join("")}</tbody></table></div></section>` : ""}
      <section class="card"><h2>開催ごと（土日・3日開催はまとめて）</h2>${tog}<div class="scroll"><table class="pt h"><thead>${headEv.replace("{L}", "開催")}</thead><tbody>${gr}</tbody></table></div>${ev ? `<p class="muted">期待値は記録がある日だけ（無い日は—）。</p>` : ""}</section>
      <section class="card"><h2>日別</h2>${tog}<div class="scroll"><table class="pt h"><thead>${headEv.replace("{L}", "日付")}</thead><tbody>${dr}</tbody></table></div></section>`;
    el.querySelectorAll("button[data-m]").forEach(b => b.onclick = () => { hMode = b.dataset.m; histRender(); });
  }
  async function loadHist() { try { H = await (await fetch("data/history.json?t=" + Date.now())).json(); } catch (e) { H = null; } }
  // ---------------- 上位5頭着順（シミュ1〜5位が 1着・2着・3着 に入った割合）
  function t5Card(t5, n, title) {
    if (!t5 || !n) return "";
    const MK = ["◎", "○", "▲", "△", "☆"];
    const p = (c) => `${(c / n * 100).toFixed(1)}%<small class="muted"> ${c}</small>`;
    const rows = t5.map((v, i) => { const t3 = v[0] + v[1] + v[2];
      return `<tr><td class="l" style="white-space:nowrap">${MK[i]}</td><td>${p(v[0])}</td><td>${p(v[1])}</td><td>${p(v[2])}</td><td><b>${(t3 / n * 100).toFixed(1)}%</b></td><td class="muted">${((n - t3) / n * 100).toFixed(1)}%</td></tr>`; }).join("");
    return `<section class="card"><h2>${title}（${n.toLocaleString()}R）</h2><div class="scroll"><table class="pt"><thead><tr><th class="l">印</th><th>1着</th><th>2着</th><th>3着</th><th>3着以内</th><th>4着以下</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted">小さい数字はレース数。</p></section>`;
  }
  const sumT5 = ds => { const z = [0, 1, 2, 3, 4].map(() => [0, 0, 0]); let n = 0;
    ds.forEach(d => { if (!d.t5) return; n += d.n; d.t5.forEach((v, i) => v.forEach((c, j) => z[i][j] += c)); }); return [z, n]; };
  // ---------------- 日付の選択（カレンダー・◀▶）。2026/1/4〜は過去のシミュ、実戦の日はその日のデータ
  let HR = null, cur = null;
  const iso = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const allDays = () => [...new Set([...(H ? H.days.map(x => x.d) : []), ...(App.days || [])])].sort();
  const plain = x => (x >= 0 ? "+" : "") + x.toLocaleString("ja-JP");
  async function showDay(d) {
    cur = d;
    $("dayc").value = iso(d); $("wd").textContent = `(${WD[dObj(d).getDay()]})`;
    const hd = H && H.days.find(x => x.d === d);
    if ((App.days || []).includes(d) && (!hd || hd.src === "実戦")) { forcedDay = d; await load(); shushiRender(); return; }
    if (!hd) {
      $("main").innerHTML = `${modeTabs()}<section class="card"><p class="muted" style="margin:0">${md(d)} は開催がありません。◀ ▶ で前後の開催日に移れます。</p></section><div id="hist"></div>`;
      bindTabs(); histRender(); return;
    }
    const ev = EVM(), hv = ev ? hd.e : hd;
    if (!HR) { try { HR = await (await fetch("data/history_races.json?t=" + Date.now())).json(); } catch (e) { HR = {}; } }
    const K = Object.keys(H.bet_names), rr = HR[d] || [];
    let C = 0, R = 0;
    const rows = !hv ? "" : K.map(k => {
      const [c, r, h] = hv.b[k]; C += c; R += r;
      return `<tr><td class="l" style="white-space:nowrap">${esc(k)} ${esc(SHORT[k] || "")}</td><td>${h}</td><td>${c.toLocaleString()}</td><td>${r.toLocaleString()}</td><td class="${r - c >= 0 ? "plus" : "minus"}">${plain(r - c)}</td><td><b>${c ? (r / c * 100).toFixed(1) + "%" : "—"}</b></td></tr>`;
    }).join("");
    const kpi = `<div class="kpi"><div><span>レース</span><b>${hv ? hv.n : 0}R</b></div><div><span>6つ合計の投資</span><b>${yen(C)}</b></div>
      <div><span>6つ合計の払戻</span><b>${yen(R)}</b></div><div><span>6つ合計の回収率</span><b class="${R >= C ? "plus" : ""}">${C ? (R / C * 100).toFixed(1) + "%" : "—"}</b></div></div>`;
    const race = (ev ? rr.filter(v => v[13] != null).map(v => raceRow([v[0], v[1], v[2], v[13], v[14], v[22], v[21], v.slice(15, 21), v[3]]))
                     : rr.map(v => raceRow([v[0], v[1], v[2], v[3], v[4], v[12], v[11], v.slice(5, 11)]))).join("");
    const lab = hd.src === "実戦" ? "実戦" : "過去のシミュ";
    $("main").innerHTML = `${modeTabs()}
      <section class="card"><h2>${md(d)}の収支${ev ? "（期待値）" : ""} <span class="stage ${hd.src === "実戦" ? "" : "morning"}" style="margin:0;padding:1px 8px">${lab}</span>　<span class="muted">${esc(hd.v.join("・"))}</span></h2>${kpi}</section>
      <section class="card"><h2>買い方ごと（各2,000円・円）</h2><div class="scroll"><table class="pt"><thead><tr><th class="l">買い方</th><th>的中</th><th>投資</th><th>払戻</th><th>収支</th><th>回収率</th></tr></thead><tbody>${rows}</tbody></table></div>
        ${hd.src === "実戦" ? "" : `<p class="muted">過去のシミュレーション（朝の情報まで・新馬戦と障害は除く）を実際の払戻で計算。</p>`}</section>
      ${hv ? t5Card(hv.t5, hv.n, `上位5頭着順${ev ? "（期待値順）" : ""}　${md(d)}`) : ""}
      ${payCard(race)}
      <div id="hist"></div>`;
    bindTabs(); histRender();
  }
  async function shushi() {
    watchVersion();
    setInterval(tick, 1000);
    await loadHist();
    try { await load(); } catch (e) { $("main").innerHTML = `<p class="pad muted">データを読めませんでした。</p>`; return; }
    const dc = $("dayc"), a = allDays();
    if (a.length) { dc.min = iso(a[0]); dc.max = iso(a.at(-1)); }
    dc.onchange = () => { if (dc.value) showDay(dc.value.replace(/-/g, "")); };
    $("prevd").onclick = () => { const p = allDays().filter(x => x < cur).at(-1); if (p) showDay(p); };
    $("nextd").onclick = () => { const n = allDays().find(x => x > cur); if (n) showDay(n); };
    tick();
    const q = new URLSearchParams(location.search).get("d");
    await showDay(q || D.date);
    setInterval(async () => { try { await loadHist(); await showDay(cur); } catch (e) { } }, 60000);
    document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible") { try { await loadHist(); await showDay(cur); tick(); } catch (e) { } } });
  }
  return { page, shushi, days: null };
})();
