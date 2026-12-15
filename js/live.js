/* 臺灣周邊海域即時海面水溫儀表板 — 前端（原生 JS，無外部相依） */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var DPR = Math.min(window.devicePixelRatio || 1, 2);

  var L = null, H = null, LAND = null;     // latest / history / land
  var S = { frame: 0, mode: 'sst', sel: 'r:all', trMode: 'sst', trRange: 365, area: '全部',
            sortK: null, sortAsc: false, playing: null };

  /* ---------------- 工具 ---------------- */
  function f1(v) { return v == null || isNaN(v) ? '—' : v.toFixed(1); }
  function f2(v) { return v == null || isNaN(v) ? '—' : v.toFixed(2); }
  function sg(v, d) { if (v == null || isNaN(v)) return '—'; d = d == null ? 1 : d; var r = +v.toFixed(d); if (r === 0) return (0).toFixed(d); return (r > 0 ? '+' : '') + r.toFixed(d); }
  function cls(v, t) { t = t || 0.05; return v == null ? '' : v > t ? 'up' : v < -t ? 'dn' : ''; }
  function mean(a) { var s = 0, n = 0; a.forEach(function (v) { if (v != null && !isNaN(v)) { s += v; n++; } }); return n ? s / n : null; }
  function md(d) { var p = d.split('-'); return +p[1] + '/' + +p[2]; }
  function zhDate(d) { var p = d.split('-'); return p[0] + ' 年 ' + +p[1] + ' 月 ' + +p[2] + ' 日'; }
  function el(tag, attrs, html) { var e = document.createElement(tag); for (var k in attrs || {}) e.setAttribute(k, attrs[k]); if (html != null) e.innerHTML = html; return e; }
  function svgEl(tag, attrs) { var e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (var k in attrs || {}) e.setAttribute(k, attrs[k]); return e; }

  function status(anom, t) {
    var p = [];
    if (anom == null) p.push('<span class="pill n">距平未發布</span>');
    else if (anom >= 1.5) p.push('<span class="pill w2">顯著偏暖</span>');
    else if (anom >= 0.5) p.push('<span class="pill w1">偏暖</span>');
    else if (anom > -0.5) p.push('<span class="pill n">接近常年</span>');
    else if (anom > -1.5) p.push('<span class="pill c1">偏冷</span>');
    else p.push('<span class="pill c2">顯著偏冷</span>');
    if (t != null && t <= 16) p.push('<span class="pill cold">低溫留意</span>');
    if (t != null && t >= 30) p.push('<span class="pill hot">高溫留意</span>');
    return p.join('');
  }
  function chip(a) {
    if (a == null) return '<span class="chip n">—</span>';
    return '<span class="chip ' + (a >= 0.5 ? 'w' : a <= -0.5 ? 'c' : 'n') + '">' + sg(a) + '</span>';
  }

  /* ---------------- 色階 ---------------- */
  var CM_SST = [[0, [45, 32, 110]], [.13, [44, 76, 160]], [.28, [33, 124, 190]], [.42, [52, 176, 196]],
    [.55, [128, 207, 160]], [.66, [226, 226, 120]], [.77, [248, 180, 82]], [.88, [229, 98, 52]], [1, [160, 24, 48]]];
  var CM_DIV = [[0, [24, 64, 140]], [.2, [58, 120, 200]], [.38, [150, 192, 232]], [.5, [247, 247, 245]],
    [.62, [246, 178, 150]], [.8, [216, 82, 60]], [1, [140, 18, 36]]];
  function cmap(cm, t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    for (var i = 1; i < cm.length; i++) if (t <= cm[i][0]) {
      var a = cm[i - 1], b = cm[i], u = (t - a[0]) / (b[0] - a[0]);
      return [a[1][0] + (b[1][0] - a[1][0]) * u, a[1][1] + (b[1][1] - a[1][1]) * u, a[1][2] + (b[1][2] - a[1][2]) * u];
    }
    return cm[cm.length - 1][1];
  }

  /* ---------------- 資料 ---------------- */
  function load() {
    var bust = '?t=' + Math.floor(Date.now() / 600000);
    return Promise.all(['latest', 'history', 'land'].map(function (n) {
      return fetch('data/live/' + n + '.json' + bust).then(function (r) {
        if (!r.ok) throw new Error(n + '.json HTTP ' + r.status); return r.json();
      });
    })).then(function (a) { L = a[0]; H = a[1]; LAND = a[2]; prep(); });
  }

  function prep() {
    var g = L.grid, sc = g.scale;
    L.frames.forEach(function (fr) {
      fr.S = fr.sst ? fr.sst.map(function (v) { return v == null ? null : v * sc; }) : null;
      fr.A = fr.anom ? fr.anom.map(function (v) { return v == null ? null : v * sc; }) : null;
    });
    L.frames.forEach(function (fr, i) {
      var p = L.frames[i - 7];
      fr.D = p && p.S ? fr.S.map(function (v, k) { return v == null || p.S[k] == null ? null : v - p.S[k]; }) : null;
    });
    // 固定色階範圍（30 日共用）
    var lo = 99, hi = -99;
    L.frames.forEach(function (fr) { fr.S.forEach(function (v) { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } }); });
    L.sstRange = [Math.floor(lo), Math.ceil(hi)];
    // 歷史序列
    var ds = Object.keys(H.days).sort();
    H.dates = ds;
    H.series = {};
    H.regions.forEach(function (r) {
      var s = ds.map(function (d) { return H.days[d].sst[r.id]; });
      var a = ds.map(function (d) { return H.days[d].anom ? H.days[d].anom[r.id] : null; });
      H.series[r.id] = { sst: s, anom: a, clim: s.map(function (v, i) { return v == null || a[i] == null ? null : v - a[i]; }) };
    });
    S.frame = L.frames.length - 1;
  }

  // 最近一張含距平的場
  function lastAnomIdx() { for (var i = L.frames.length - 1; i >= 0; i--) if (L.frames[i].A) return i; return -1; }

  /* ---------------- 摘要與 KPI ---------------- */
  function renderHero() {
    var n = L.frames.length - 1, fr = L.frames[n], ai = lastAnomIdx();
    var all = L.regions[0];
    var t = all.sst[n], t7 = all.sst[n - 7], a = ai >= 0 ? all.anom[ai] : null;
    var valid = fr.S.filter(function (v) { return v != null; });
    var mx = Math.max.apply(null, valid), mn = Math.min.apply(null, valid);
    var warmArea = null;
    if (ai >= 0) {
      var A = L.frames[ai].A.filter(function (v) { return v != null; });
      warmArea = 100 * A.filter(function (v) { return v >= 1.5; }).length / A.length;
    }
    // 偏暖/偏冷最明顯之海域
    var rs = L.regions.slice(1).filter(function (r) { return ai >= 0 && r.anom[ai] != null; })
      .sort(function (x, y) { return y.anom[ai] - x.anom[ai]; });

    $('#heroDate').textContent = '資料日期 ' + zhDate(L.latest) + '（UTC）';
    var s = '今日臺灣周邊海域平均水溫 <b>' + f1(t) + ' °C</b>';
    if (a != null) s += '，較 2003–2014 同期<b class="' + (a >= 0 ? 'w' : 'c') + '">' + (a >= 0 ? '偏暖 ' : '偏冷 ') + Math.abs(a).toFixed(1) + ' °C</b>';
    if (t7 != null) {
      var d7 = t - t7;
      s += '；過去 7 天' + (Math.abs(d7) < 0.1 ? '大致持平' : (d7 > 0 ? '回升 ' : '下降 ') + Math.abs(d7).toFixed(1) + ' °C') + '。';
    } else s += '。';
    if (rs.length) {
      var top = rs[0], bot = rs[rs.length - 1];
      s += '偏暖最明顯為<b>' + top.zh + '</b>（' + sg(top.anom[ai]) + ' °C）';
      if (bot.anom[ai] < 0) s += '，偏冷最明顯為<b>' + bot.zh + '</b>（' + sg(bot.anom[ai]) + ' °C）';
      s += '。';
    }
    $('#summary').innerHTML = s;

    var k = [
      { k: '全域平均水溫', v: f1(t), u: '°C', s: '範圍 ' + f1(mn) + ' – ' + f1(mx) + ' °C' },
      { k: '相對常年距平', v: sg(a), u: '°C', s: ai >= 0 ? '基期 2003–2014 · ' + md(L.frames[ai].date) : '尚未發布', c: a == null ? '' : a >= 0.3 ? 'warm' : a <= -0.3 ? 'cool' : '' },
      { k: '7 日變化', v: t7 == null ? '—' : sg(t - t7), u: '°C', s: md(L.frames[n - 7] ? L.frames[n - 7].date : L.latest) + ' → ' + md(L.latest), c: t7 == null ? '' : t - t7 >= 0.3 ? 'warm' : t - t7 <= -0.3 ? 'cool' : '' },
      { k: '顯著偏暖面積', v: warmArea == null ? '—' : warmArea.toFixed(0), u: '%', s: '距平 ≥ +1.5 °C 之海域占比', c: warmArea != null && warmArea >= 20 ? 'warm' : '' }
    ];
    $('#kpis').innerHTML = k.map(function (x) {
      return '<div class="kpi ' + (x.c || '') + '"><div class="k">' + x.k + '</div><div class="v">' + x.v + '<small>' + x.u + '</small></div><div class="s">' + x.s + '</div></div>';
    }).join('');

    // 新鮮度
    var age = Math.round((Date.now() - Date.parse(L.latest + 'T12:00:00Z')) / 864e5);
    var fe = $('#fresh');
    fe.textContent = age <= 2 ? '資料為最新 · ' + md(L.latest) : '資料日期 ' + md(L.latest) + '（' + age + ' 天前）';
    fe.className = 'fresh' + (age > 3 ? ' stale' : '');
    $('#foot').textContent = '最後更新 ' + L.generated + ' · ' + L.source + ' · 歷史序列 ' + H.dates[0] + ' – ' + H.dates[H.dates.length - 1];
  }

  /* ---------------- 地圖 ---------------- */
  var MAP = { W: 560, H: 0, cv: null, ctx: null, img: null };
  var KX = Math.cos(25 * Math.PI / 180);
  function setupMap() {
    var g = L.grid;
    MAP.lonW = (g.nlon - 1) * g.d; MAP.latH = (g.nlat - 1) * g.d;
    MAP.H = Math.round(MAP.W * MAP.latH / (MAP.lonW * KX));
    MAP.cv = $('#map'); MAP.cv.width = MAP.W * DPR; MAP.cv.height = MAP.H * DPR;
    MAP.ctx = MAP.cv.getContext('2d');
    MAP.cv.addEventListener('mousemove', mapHover);
    MAP.cv.addEventListener('mouseleave', function () { $('#tip').style.display = 'none'; });
    MAP.cv.addEventListener('click', mapClick);
    // 陸地遮罩為位元表
    LAND.bits = LAND.rows.map(function (r) { return r; });
  }
  function px2ll(x, y) { var g = L.grid; return [g.lon0 + x / MAP.W * MAP.lonW, g.lat1 - y / MAP.H * MAP.latH]; }
  function ll2px(lon, lat) { var g = L.grid; return [(lon - g.lon0) / MAP.lonW * MAP.W, (g.lat1 - lat) / MAP.latH * MAP.H]; }
  function isLand(lon, lat) {
    var i = Math.round((LAND.lat1 - lat) / LAND.d), j = Math.round((lon - LAND.lon0) / LAND.d);
    if (i < 0 || j < 0 || i >= LAND.nlat || j >= LAND.nlon) return false;
    return LAND.rows[i].charCodeAt(j) === 49;
  }
  function sample(F, lon, lat) {   // 雙線性內插（忽略缺值）
    var g = L.grid, fx = (lon - g.lon0) / g.d, fy = (g.lat1 - lat) / g.d;
    var j = Math.floor(fx), i = Math.floor(fy), u = fx - j, v = fy - i, s = 0, w = 0;
    for (var di = 0; di < 2; di++) for (var dj = 0; dj < 2; dj++) {
      var ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= g.nlat || jj >= g.nlon) continue;
      var val = F[ii * g.nlon + jj]; if (val == null) continue;
      var ww = (di ? v : 1 - v) * (dj ? u : 1 - u) + 1e-6; s += val * ww; w += ww;
    }
    return w > 0 ? s / w : null;
  }
  function curField() {
    var fr = L.frames[S.frame];
    if (S.mode === 'sst') return { F: fr.S, cm: CM_SST, lo: L.sstRange[0], hi: L.sstRange[1] };
    if (S.mode === 'anom') return { F: fr.A, cm: CM_DIV, lo: -3, hi: 3 };
    return { F: fr.D, cm: CM_DIV, lo: -2, hi: 2 };
  }

  function drawMap() {
    var fr = L.frames[S.frame], c = curField(), ctx = MAP.ctx, W = MAP.W * DPR, Hh = MAP.H * DPR;
    var msg = '';
    if (!c.F) msg = S.mode === 'anom' ? '此日距平資料尚未發布（約晚 1 日）' : '需有 7 日前資料才能計算變化';
    $('#mapMsg').textContent = msg; $('#mapMsg').style.display = msg ? 'block' : 'none';
    var img = ctx.createImageData(W, Hh), d = img.data, step = 1 / DPR;
    for (var y = 0; y < Hh; y++) {
      for (var x = 0; x < W; x++) {
        var ll = px2ll(x * step, y * step), o = (y * W + x) * 4, rgb;
        if (isLand(ll[0], ll[1])) rgb = [222, 216, 204];
        else {
          var v = c.F ? sample(c.F, ll[0], ll[1]) : null;
          rgb = v == null ? [222, 216, 204] : cmap(c.cm, (v - c.lo) / (c.hi - c.lo));
        }
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.save(); ctx.scale(DPR, DPR);
    // 海岸線（陸地邊界）
    ctx.fillStyle = 'rgba(120,110,95,.55)';
    var g = LAND;
    for (var i = 0; i < g.nlat; i++) for (var j = 0; j < g.nlon; j++) {
      if (g.rows[i].charCodeAt(j) !== 49) continue;
      var edge = (i > 0 && g.rows[i - 1].charCodeAt(j) === 48) || (i < g.nlat - 1 && g.rows[i + 1].charCodeAt(j) === 48) ||
        (j > 0 && g.rows[i].charCodeAt(j - 1) === 48) || (j < g.nlon - 1 && g.rows[i].charCodeAt(j + 1) === 48);
      if (edge) { var p = ll2px(g.lon0 + j * g.d, g.lat1 - i * g.d); ctx.fillRect(p[0] - 0.7, p[1] - 0.7, 1.4, 1.4); }
    }
    // 等溫線
    if ($('#showIso').checked && c.F) drawIso(ctx, c.F, S.mode === 'sst' ? 1 : 1, S.mode === 'sst' ? 2 : 2);
    // 經緯線
    ctx.strokeStyle = 'rgba(16,38,58,.18)'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    ctx.fillStyle = 'rgba(16,38,58,.55)'; ctx.font = '11px "JetBrains Mono",monospace';
    for (var lo = 118; lo <= 126; lo += 2) { var a = ll2px(lo, 0); ctx.beginPath(); ctx.moveTo(a[0], 0); ctx.lineTo(a[0], MAP.H); ctx.stroke(); ctx.fillText(lo + '°E', a[0] + 3, MAP.H - 6); }
    for (var la = 20; la <= 30; la += 2) { var b = ll2px(0, la); ctx.beginPath(); ctx.moveTo(0, b[1]); ctx.lineTo(MAP.W, b[1]); ctx.stroke(); ctx.fillText(la + '°N', 4, b[1] - 4); }
    ctx.setLineDash([]);
    // 測點
    if ($('#showSpots').checked) L.spots.forEach(function (sp) {
      var p = ll2px(sp.lon, sp.lat), on = S.sel === 's:' + sp.id;
      ctx.beginPath(); ctx.arc(p[0], p[1], on ? 6 : 4, 0, 7);
      ctx.fillStyle = on ? '#0b6fa4' : '#fff'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = on ? '#fff' : '#16263a'; ctx.stroke();
      if (on) { ctx.font = 'bold 12px "Noto Sans TC",sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(sp.name, p[0] + 9, p[1] + 4); ctx.fillStyle = '#16263a'; ctx.fillText(sp.name, p[0] + 9, p[1] + 4); }
    });
    // 海域框
    if (S.sel.indexOf('r:') === 0 && S.sel !== 'r:all') {
      var r = L.regions.filter(function (x) { return 'r:' + x.id === S.sel; })[0];
      if (r) { var p0 = ll2px(r.box[0], r.box[3]), p1 = ll2px(r.box[1], r.box[2]);
        ctx.strokeStyle = '#16263a'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); ctx.setLineDash([]); }
    }
    ctx.restore();
    $('#mapDate').textContent = fr.date;
    $('#slider').value = S.frame;
    drawLegend(c);
  }

  function drawIso(ctx, F, step, major) {
    var g = L.grid, lo = Infinity, hi = -Infinity;
    F.forEach(function (v) { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } });
    for (var lv = Math.ceil(lo / step) * step; lv <= hi; lv += step) {
      if (Math.abs(lv) < 1e-9 && S.mode !== 'sst') { ctx.strokeStyle = 'rgba(16,38,58,.55)'; ctx.lineWidth = 1.2; }
      else { var isMaj = Math.abs(lv / major - Math.round(lv / major)) < 1e-6; ctx.strokeStyle = isMaj ? 'rgba(16,38,58,.5)' : 'rgba(16,38,58,.2)'; ctx.lineWidth = isMaj ? 1 : .7; }
      ctx.beginPath();
      for (var i = 0; i < g.nlat - 1; i++) for (var j = 0; j < g.nlon - 1; j++) {
        var a = F[i * g.nlon + j], b = F[i * g.nlon + j + 1], c = F[(i + 1) * g.nlon + j + 1], d = F[(i + 1) * g.nlon + j];
        if (a == null || b == null || c == null || d == null) continue;
        var pts = [];
        function e(v1, v2, x1, y1, x2, y2) { if ((v1 < lv) !== (v2 < lv)) { var t = (lv - v1) / (v2 - v1); pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]); } }
        e(a, b, j, i, j + 1, i); e(b, c, j + 1, i, j + 1, i + 1); e(d, c, j, i + 1, j + 1, i + 1); e(a, d, j, i, j, i + 1);
        for (var k = 0; k + 1 < pts.length; k += 2) {
          var p = ll2px(g.lon0 + pts[k][0] * g.d, g.lat1 - pts[k][1] * g.d), q = ll2px(g.lon0 + pts[k + 1][0] * g.d, g.lat1 - pts[k + 1][1] * g.d);
          ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
        }
      }
      ctx.stroke();
    }
  }

  function drawLegend(c) {
    var cv = $('#lg'), x = cv.getContext('2d');
    for (var i = 0; i < cv.width; i++) { var r = cmap(c.cm, i / (cv.width - 1)); x.fillStyle = 'rgb(' + (r[0] | 0) + ',' + (r[1] | 0) + ',' + (r[2] | 0) + ')'; x.fillRect(i, 0, 1, cv.height); }
    $('#lgLo').textContent = (S.mode === 'sst' ? '' : '') + (c.lo > 0 || S.mode === 'sst' ? c.lo : c.lo);
    $('#lgHi').textContent = (S.mode === 'sst' ? '' : '+') + c.hi;
  }

  function nearestSpot(mx, my) {
    var best = null;
    L.spots.forEach(function (sp) { var p = ll2px(sp.lon, sp.lat), d = Math.hypot(p[0] - mx, p[1] - my); if (d < 10 && (!best || d < best.d)) best = { d: d, sp: sp }; });
    return best && best.sp;
  }
  function mapXY(ev) { var r = MAP.cv.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width * MAP.W, (ev.clientY - r.top) / r.height * MAP.H, r]; }
  function mapHover(ev) {
    var m = mapXY(ev), ll = px2ll(m[0], m[1]), fr = L.frames[S.frame], tip = $('#tip');
    var sp = $('#showSpots').checked ? nearestSpot(m[0], m[1]) : null;
    if (isLand(ll[0], ll[1]) && !sp) { tip.style.display = 'none'; return; }
    var t = sample(fr.S, ll[0], ll[1]), a = fr.A ? sample(fr.A, ll[0], ll[1]) : null, d = fr.D ? sample(fr.D, ll[0], ll[1]) : null;
    var h = sp ? '<div style="font-weight:700">' + sp.name + '</div>' : '';
    h += '<span style="opacity:.75">' + ll[1].toFixed(2) + '°N, ' + ll[0].toFixed(2) + '°E</span><br>';
    h += '水溫 <b>' + f1(t) + ' °C</b>';
    if (a != null) h += '　距平 <b>' + sg(a) + '</b>';
    if (d != null) h += '<br>7 日變化 <b>' + sg(d) + '</b>';
    if (sp) h += '<br><span style="opacity:.75">點選查看趨勢</span>';
    tip.innerHTML = h; tip.style.display = 'block';
    var bx = ev.clientX - m[2].left, by = ev.clientY - m[2].top;
    tip.style.left = Math.min(bx + 14, m[2].width - tip.offsetWidth - 6) + 'px';
    tip.style.top = (by + 14 + tip.offsetHeight > m[2].height ? by - tip.offsetHeight - 10 : by + 14) + 'px';
    MAP.cv.style.cursor = sp ? 'pointer' : 'crosshair';
  }
  function mapClick(ev) {
    var m = mapXY(ev), sp = $('#showSpots').checked ? nearestSpot(m[0], m[1]) : null;
    if (sp) select('s:' + sp.id, true);
  }

  function setupPlayer() {
    var sl = $('#slider'); sl.max = L.frames.length - 1; sl.value = S.frame;
    sl.addEventListener('input', function () { S.frame = +sl.value; drawMap(); });
    $('#play').addEventListener('click', function () {
      if (S.playing) { clearInterval(S.playing); S.playing = null; $('#play').textContent = '▶'; return; }
      $('#play').textContent = '❚❚';
      if (S.frame >= L.frames.length - 1) S.frame = 0;
      S.playing = setInterval(function () {
        S.frame++; if (S.frame >= L.frames.length) { S.frame = L.frames.length - 1; clearInterval(S.playing); S.playing = null; $('#play').textContent = '▶'; }
        drawMap();
      }, 350);
    });
    segs('#mode', 'm', function (v) {
      S.mode = v;
      if (v === 'anom' && !L.frames[S.frame].A) { var k = lastAnomIdx(); if (k >= 0) S.frame = k; }
      if (v === 'd7' && !L.frames[S.frame].D) S.frame = L.frames.length - 1;
      drawMap();
    });
    $('#showSpots').addEventListener('change', drawMap);
    $('#showIso').addEventListener('change', drawMap);
  }

  function segs(sel, key, fn) {
    $$(sel + ' button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$(sel + ' button').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); fn(b.dataset[key]);
      });
    });
  }

  /* ---------------- 海域清單 ---------------- */
  function spark(vals, w, h, color) {
    var v = vals.filter(function (x) { return x != null; }); if (v.length < 2) return '';
    var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), rg = hi - lo || 1, n = vals.length;
    var d = '', pen = false;
    vals.forEach(function (x, i) { if (x == null) { pen = false; return; } var X = (i / (n - 1) * (w - 4) + 2).toFixed(1), Y = (h - 3 - (x - lo) / rg * (h - 6)).toFixed(1); d += (pen ? 'L' : 'M') + X + ' ' + Y; pen = true; });
    var li = vals.length - 1; while (li > 0 && vals[li] == null) li--;
    var cx = (li / (n - 1) * (w - 4) + 2).toFixed(1), cy = (h - 3 - (vals[li] - lo) / rg * (h - 6)).toFixed(1);
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"><path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.6" stroke-linejoin="round"/><circle cx="' + cx + '" cy="' + cy + '" r="2.4" fill="' + color + '"/></svg>';
  }

  function renderRegions() {
    var n = L.frames.length - 1, ai = lastAnomIdx();
    $('#regionList').innerHTML = L.regions.map(function (r) {
      var t = r.sst[n], a = ai >= 0 ? r.anom[ai] : null, d7 = r.sst[n - 7] != null ? t - r.sst[n - 7] : null;
      var col = a == null ? '#5d7186' : a >= 0.5 ? '#d9472b' : a <= -0.5 ? '#2a6fc4' : '#5d7186';
      return '<div class="rg' + (S.sel === 'r:' + r.id ? ' on' : '') + '" data-id="' + r.id + '">' +
        '<div><div class="nm">' + r.zh + '</div><div class="sub">距平 ' + chip(a) + '　7 日 <span class="' + cls(d7) + '">' + sg(d7) + '</span></div></div>' +
        '<div class="t">' + f1(t) + '<small> °C</small></div>' + spark(r.sst, 92, 34, col) + '</div>';
    }).join('');
    $$('#regionList .rg').forEach(function (e) { e.addEventListener('click', function () { select('r:' + e.dataset.id, true); }); });
  }

  /* ---------------- 趨勢圖 ---------------- */
  function lineChart(host, o) {
    host.innerHTML = '';
    var W = Math.max(320, host.clientWidth), Hh = o.height || 340, m = { l: 46, r: 16, t: 12, b: 28 };
    var iw = W - m.l - m.r, ih = Hh - m.t - m.b, n = o.x.length;
    var all = []; o.series.forEach(function (s) { s.v.forEach(function (v) { if (v != null) all.push(v); }); });
    if (o.zero) all.push(0);
    if (!all.length) { host.innerHTML = '<p class="note">無資料</p>'; return; }
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), pad = (hi - lo) * 0.08 || 0.5; lo -= pad; hi += pad;
    var tk = niceTicks(lo, hi, 6);
    lo = Math.min(lo, tk[0]); hi = Math.max(hi, tk[tk.length - 1]);
    var X = function (i) { return m.l + (n < 2 ? iw / 2 : i / (n - 1) * iw); }, Y = function (v) { return m.t + (1 - (v - lo) / (hi - lo)) * ih; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + Hh, height: Hh });
    var gg = svgEl('g', { class: 'grid' }), ax = svgEl('g', { class: 'ax' });
    tk.forEach(function (t) {
      if (t < lo || t > hi) return;
      gg.appendChild(svgEl('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }));
      var tx = svgEl('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end' }); tx.textContent = (o.signed && t > 0 ? '+' : '') + (+t.toFixed(2)); ax.appendChild(tx);
    });
    // x 軸：月份刻度
    var lastM = '', minGap = 44, lastX = -99;
    o.x.forEach(function (d, i) {
      var mo = d.slice(0, 7), first = i === 0;
      var mark = n > 120 ? (mo !== lastM && d.slice(8) === '01') : (n > 40 ? (d.slice(8) === '01' || d.slice(8) === '15') : i % Math.ceil(n / 8) === 0);
      if (mark || first) {
        var x = X(i); lastM = mo;
        if (x - lastX < minGap) return; lastX = x;
        var lab = n > 120 ? (d.slice(5, 7) === '01' ? d.slice(0, 4) : +d.slice(5, 7) + '月') : md(d);
        var t = svgEl('text', { x: x, y: Hh - 8, 'text-anchor': 'middle' }); t.textContent = lab; ax.appendChild(t);
        gg.appendChild(svgEl('line', { x1: x, x2: x, y1: m.t, y2: m.t + ih, opacity: .6 }));
      }
    });
    svg.appendChild(gg); svg.appendChild(ax);
    if (o.zero && lo < 0 && hi > 0) svg.appendChild(svgEl('line', { x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0), stroke: '#8a9bb0', 'stroke-width': 1 }));

    // 填色：兩序列之間（暖紅冷藍）或對 0
    if (o.fill) {
      var A = o.fill.a, B = o.fill.b;
      for (var i = 0; i < n - 1; i++) {
        var a0 = A[i], a1 = A[i + 1], b0 = B ? B[i] : 0, b1 = B ? B[i + 1] : 0;
        if (a0 == null || a1 == null || b0 == null || b1 == null) continue;
        var pos = (a0 - b0) + (a1 - b1) >= 0;
        svg.appendChild(svgEl('path', { d: 'M' + X(i) + ' ' + Y(a0) + 'L' + X(i + 1) + ' ' + Y(a1) + 'L' + X(i + 1) + ' ' + Y(b1) + 'L' + X(i) + ' ' + Y(b0) + 'Z',
          fill: pos ? 'rgba(217,71,43,.22)' : 'rgba(42,111,196,.22)', stroke: 'none' }));
      }
    }
    o.series.forEach(function (s) {
      var d = '', pen = false;
      s.v.forEach(function (v, i) { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true; });
      svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: s.c, 'stroke-width': s.w || 2, 'stroke-dasharray': s.dash || '', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    });
    // 互動
    var vl = svgEl('line', { y1: m.t, y2: m.t + ih, stroke: '#16263a', 'stroke-width': 1, opacity: 0 });
    svg.appendChild(vl);
    var dots = o.series.map(function (s) { var c = svgEl('circle', { r: 4, fill: s.c, stroke: '#fff', 'stroke-width': 2, opacity: 0 }); svg.appendChild(c); return c; });
    var hit = svgEl('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' });
    svg.appendChild(hit);
    host.appendChild(svg);
    var tip = el('div', { class: 'ctip' }); host.appendChild(tip);
    function move(ev) {
      var r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) / r.width * W;
      var i = Math.round((sx - m.l) / iw * (n - 1)); i = Math.max(0, Math.min(n - 1, i));
      vl.setAttribute('x1', X(i)); vl.setAttribute('x2', X(i)); vl.setAttribute('opacity', .35);
      var h = '<div style="opacity:.8;margin-bottom:2px">' + o.x[i] + '</div>';
      o.series.forEach(function (s, k) {
        var v = s.v[i];
        if (v == null) { dots[k].setAttribute('opacity', 0); return; }
        dots[k].setAttribute('cx', X(i)); dots[k].setAttribute('cy', Y(v)); dots[k].setAttribute('opacity', 1);
        h += '<div><i style="background:' + s.c + '"></i>' + s.n + '　<b>' + (o.signed ? sg(v, 2) : f2(v)) + ' °C</b></div>';
      });
      if (o.extra) h += o.extra(i);
      tip.innerHTML = h; tip.style.display = 'block';
      var px = X(i) / W * r.width;
      tip.style.left = (px + 14 + tip.offsetWidth > r.width ? px - tip.offsetWidth - 14 : px + 14) + 'px';
      tip.style.top = '10px';
    }
    hit.addEventListener('mousemove', move);
    hit.addEventListener('touchstart', function (e) { move(e.touches[0]); }, { passive: true });
    hit.addEventListener('mouseleave', function () { tip.style.display = 'none'; vl.setAttribute('opacity', 0); dots.forEach(function (d) { d.setAttribute('opacity', 0); }); });
    var lg = el('div', { class: 'lgd' });
    lg.innerHTML = o.series.map(function (s) { return '<span><i style="background:' + s.c + (s.dash ? ';opacity:.7' : '') + '"></i>' + s.n + '</span>'; }).join('') + (o.legendExtra || '');
    host.appendChild(lg);
  }
  function niceTicks(lo, hi, n) {
    var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = n / span * step;
    if (err <= .15) step *= 10; else if (err <= .35) step *= 5; else if (err <= .75) step *= 2;
    var t = [], s = Math.floor(lo / step) * step;
    for (var v = s; v <= hi + step * .5; v += step) t.push(+v.toFixed(6));
    return t;
  }

  function trendData() {
    var id = S.sel.slice(2);
    if (S.sel[0] === 'r') {
      var r = H.regions.filter(function (x) { return x.id === id; })[0], s = H.series[id];
      var k = Math.max(0, H.dates.length - S.trRange);
      return { name: r.zh, kind: 'r', x: H.dates.slice(k), sst: s.sst.slice(k), anom: s.anom.slice(k), clim: s.clim.slice(k) };
    }
    var sp = L.spots.filter(function (x) { return x.id === id; })[0];
    return { name: sp.name, kind: 's', sp: sp, x: L.dates, sst: sp.sst, anom: sp.anom,
      clim: sp.sst.map(function (v, i) { return v == null || sp.anom[i] == null ? null : v - sp.anom[i]; }) };
  }

  function renderTrend() {
    var D = trendData(), host = $('#trend');
    $('#trTitle').textContent = D.name + '　海溫趨勢';
    $$('#trRange button').forEach(function (b) { b.disabled = D.kind === 's'; b.style.opacity = D.kind === 's' ? .4 : 1; });
    var am = mean(D.anom.slice(-30));
    var note = D.kind === 's'
      ? '測點位於 ' + D.sp.lat.toFixed(2) + '°N, ' + D.sp.lon.toFixed(2) + '°E 之 0.25° 衛星格點；顯示最近 30 日。'
      : '海域範圍 ' + H.regions.filter(function (x) { return 'r:' + x.id === S.sel; })[0].box.join(', ').replace(/(\S+), (\S+), (\S+), (\S+)/, '$1–$2°E，$3–$4°N') + '；以 0.5° 取樣平均。';
    if (am != null) note += '近 30 日平均距平 <b class="' + (am >= 0 ? 'up' : 'dn') + '">' + sg(am, 2) + ' °C</b>。';
    $('#trNote').innerHTML = note;
    if (S.trMode === 'sst') {
      lineChart(host, {
        x: D.x, height: 340,
        series: [{ n: '氣候值（2003–2014）', v: D.clim, c: '#8a9bb0', w: 1.6, dash: '5 4' }, { n: '日均水溫', v: D.sst, c: '#0b6fa4', w: 2.2 }],
        fill: { a: D.sst, b: D.clim },
        legendExtra: '<span><i style="background:rgba(217,71,43,.45);height:9px"></i>高於常年</span><span><i style="background:rgba(42,111,196,.45);height:9px"></i>低於常年</span>',
        extra: function (i) { return D.anom[i] != null ? '<div style="opacity:.8">距平 <b>' + sg(D.anom[i], 2) + '</b></div>' : ''; }
      });
    } else {
      lineChart(host, {
        x: D.x, height: 340, signed: true, zero: true,
        series: [{ n: '距平', v: D.anom, c: '#16263a', w: 1.6 }],
        fill: { a: D.anom, b: null }
      });
    }
  }

  function setupTrend() {
    var sel = $('#trSel');
    sel.innerHTML = '<optgroup label="海域">' + H.regions.map(function (r) { return '<option value="r:' + r.id + '">' + r.zh + '</option>'; }).join('') + '</optgroup>' +
      '<optgroup label="測點（近 30 日）">' + L.spots.map(function (s) { return '<option value="s:' + s.id + '">' + s.name + '</option>'; }).join('') + '</optgroup>';
    sel.addEventListener('change', function () { select(sel.value, false); });
    segs('#trMode', 'm', function (v) { S.trMode = v; renderTrend(); });
    segs('#trRange', 'r', function (v) { S.trRange = +v; renderTrend(); });
    var tm; window.addEventListener('resize', function () { clearTimeout(tm); tm = setTimeout(renderTrend, 150); });
  }

  function select(id, scroll) {
    S.sel = id; $('#trSel').value = id;
    renderTrend(); renderRegions(); drawMap(); renderSpots();
    if (scroll) $('#trTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ---------------- 測點表 ---------------- */
  function spotRows() {
    var n = L.dates.length - 1, ai = lastAnomIdx();
    return L.spots.map(function (sp) {
      var t = sp.sst[n];
      return { sp: sp, name: sp.name, sst: t, d1: sp.sst[n - 1] != null ? t - sp.sst[n - 1] : null,
        d7: sp.sst[n - 7] != null ? t - sp.sst[n - 7] : null, anom: ai >= 0 ? sp.anom[ai] : null };
    });
  }
  function renderSpots() {
    var rows = spotRows().filter(function (r) { return S.area === '全部' || r.sp.area === S.area; });
    if (S.sortK) rows.sort(function (a, b) {
      var x = a[S.sortK], y = b[S.sortK]; if (S.sortK === 'name') return S.sortAsc ? x.localeCompare(y) : y.localeCompare(x);
      if (S.sortK === 'status') { x = a.anom; y = b.anom; }
      if (x == null) return 1; if (y == null) return -1; return S.sortAsc ? x - y : y - x;
    });
    $('#spots tbody').innerHTML = rows.map(function (r) {
      var col = r.anom == null ? '#5d7186' : r.anom >= 0.5 ? '#d9472b' : r.anom <= -0.5 ? '#2a6fc4' : '#5d7186';
      return '<tr data-id="' + r.sp.id + '"' + (S.sel === 's:' + r.sp.id ? ' style="background:#e6f2f9"' : '') + '>' +
        '<td>' + r.name + '<span class="area">' + r.sp.area + '</span></td>' +
        '<td class="num"><span class="big">' + f1(r.sst) + '</span> °C</td>' +
        '<td class="num ' + cls(r.d1) + '">' + sg(r.d1) + '</td>' +
        '<td class="num ' + cls(r.d7, .2) + '">' + sg(r.d7) + '</td>' +
        '<td class="num">' + chip(r.anom) + '</td>' +
        '<td>' + spark(r.sp.sst, 110, 28, col) + '</td>' +
        '<td>' + status(r.anom, r.sst) + '</td></tr>';
    }).join('');
    $$('#spots tbody tr').forEach(function (tr) { tr.addEventListener('click', function () { select('s:' + tr.dataset.id, true); }); });
    $$('#spots th').forEach(function (th) { th.classList.toggle('sorted', th.dataset.k === S.sortK); th.classList.toggle('asc', th.dataset.k === S.sortK && S.sortAsc); });
  }
  function setupSpots() {
    var areas = ['全部'].concat(L.spots.map(function (s) { return s.area; }).filter(function (a, i, arr) { return arr.indexOf(a) === i; }));
    $('#spotArea').innerHTML = areas.map(function (a, i) { return '<button data-a="' + a + '"' + (i ? '' : ' class="on"') + '>' + a + '</button>'; }).join('');
    segs('#spotArea', 'a', function (v) { S.area = v; renderSpots(); });
    $$('#spots th[data-k]').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.dataset.k; if (S.sortK === k) S.sortAsc = !S.sortAsc; else { S.sortK = k; S.sortAsc = k === 'name'; }
        renderSpots();
      });
    });
  }

  /* ---------------- 啟動 ---------------- */
  function watchUpdates() {
    var panel = document.createElement('div'), label = document.createElement('span');
    var button = document.createElement('button'), busy = false, checked = 0;
    panel.style.cssText = 'font-size:13px;margin:6px 0;line-height:1.6';
    label.setAttribute('role', 'status');
    button.type = 'button';
    button.textContent = '立即檢查';
    button.style.cssText = 'margin-left:8px;color:inherit;background:transparent;border:1px solid currentColor;border-radius:6px;padding:3px 8px;cursor:pointer';
    panel.append(label, button);
    $('#heroDate').after(panel);
    var interval = 15 * 60000;
    function report(msg) {
      label.textContent = msg + ' · 臺灣時間 ' + new Date().toLocaleTimeString('zh-TW',
        {timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hour12:false}) + ' · 每 15 分鐘檢查';
    }
    async function read(base, name) {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 20000);
      try {
        var response = await fetch(base + name + '.json', {cache:'no-cache',signal:controller.signal});
        if (!response.ok) throw Error('HTTP ' + response.status);
        return await response.json();
      } finally { clearTimeout(timer); }
    }
    async function refresh(base) {
      var next = await read(base, 'latest');
      if (!next.latest || !next.generated || next.latest < L.latest ||
          (next.anom_latest || '') < (L.anom_latest || '')) throw Error('資料日期倒退');
      if (next.generated === L.generated && next.latest === L.latest && next.anom_latest === L.anom_latest) return false;
      if (next.generated < L.generated) throw Error('版本過舊');
      var hist = await read(base, 'history');
      if (hist.generated !== next.generated || !hist.days[next.latest] ||
          next.frames.length < 8 || next.frames.at(-1).date !== next.latest ||
          next.frames.some(function(f){return !f.sst || f.sst.length !== next.grid.nlon * next.grid.nlat ||
            !f.sst.some(Number.isFinite) || (f.anom && f.anom.length !== f.sst.length);}) ||
          !next.regions.length || !next.spots.length) throw Error('資料不完整');
      var old = L, history = H, frame = S.frame;
      function render() {
        $('#slider').max = L.frames.length - 1;
        renderHero(); renderRegions(); drawMap(); renderTrend(); renderSpots();
      }
      try {
        L = next; H = hist; prep();
        if (S.mode === 'anom' && lastAnomIdx() >= 0) S.frame = lastAnomIdx();
        render();
      } catch(e) {
        L = old; H = history; S.frame = frame; render(); throw e;
      }
      return true;
    }
    async function check() {
      if (busy || document.hidden) return;
      busy = button.disabled = true;
      label.textContent = '正在檢查海溫資料…';
      try {
        var changed;
        try { changed = await refresh('https://raw.githubusercontent.com/petercttseng-ux/taiwan-sst-dashboard/main/data/live/'); }
        catch (err) {
          changed = await refresh('data/live/');
          report(changed ? '已更新網站資料' : '僅查到網站版本，請留意資料日期');
          return;
        }
        report(changed ? '已更新海溫資料' : '已檢查，無新版');
      } catch(e) { report('檢查失敗，保留原資料'); }
      finally { checked = Date.now(); busy = button.disabled = false; }
    }
    button.onclick = check;
    document.addEventListener('visibilitychange', function(){ if (Date.now()-checked >= interval) check(); });
    window.addEventListener('online', check);
    setInterval(check, interval);
    check();
  }

  load().then(function () {
    renderHero(); setupMap(); setupPlayer(); setupTrend(); setupSpots();
    $('#trSel').value = S.sel;
    renderRegions(); drawMap(); renderTrend(); renderSpots();
    $('#loading').style.display = 'none';
    if (location.hash === "#forecast") document.getElementById("forecast").scrollIntoView();
    watchUpdates();
  }).catch(function (e) {
    console.error(e);
    $('#loading').innerHTML = '<div class="err">資料載入失敗：' + e.message + '</div><div>請稍後重新整理，或改看 <a href="analysis.html">歷史分析</a>。</div>';
  });
})();
