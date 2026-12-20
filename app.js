(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const OFF = { PT: -8, MT: -7 };
  const TZNAME = { PT: '太平洋时间', MT: '山地时间' };
  const days = TRIP.days;
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  // ── 时间 ───────────────────────────────────────────
  const pad = n => String(n).padStart(2, '0');
  const abs = (day, it) => new Date(`${day.date}T${it.t}:00${OFF[it.tz || day.tz] < 0 ? '-' : '+'}${pad(Math.abs(OFF[it.tz || day.tz]))}:00`);
  const dayStart = d => new Date(`${d.date}T03:00:00-08:00`);
  function todayIndex(now) {
    for (let i = days.length - 1; i >= 0; i--) if (now >= dayStart(days[i])) return now < dayStart(days[i]).getTime() + 864e5 ? i : -2;
    return -1; // -1 未出发，-2 已结束
  }

  // 日出日落（NOAA 简化公式，误差约 1–2 分钟）
  function sun(dateStr, lat, lon, tz) {
    const d = new Date(dateStr + 'T12:00:00Z');
    const n = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (n - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const r = Math.PI / 180;
    const ha = Math.acos(Math.cos(90.833 * r) / (Math.cos(lat * r) * Math.cos(dec)) - Math.tan(lat * r) * Math.tan(dec)) / r;
    const fmt = m => { m = Math.round(m + OFF[tz] * 60); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
    return { rise: fmt(720 - 4 * (lon + ha) - eq), set: fmt(720 - 4 * (lon - ha) - eq) };
  }

  // ── 天气：NWS（美国国家气象局）为主，Open-Meteo 为辅 ──────────
  let WX = store.get('wx') || { nws: {}, om: {}, at: 0 };
  const WMO = c => c == null ? '' : c === 0 ? '晴' : c <= 2 ? '晴间多云' : c === 3 ? '阴' : c <= 48 ? '雾' : c <= 57 ? '毛毛雨' : c <= 67 ? '雨' : c <= 77 ? '雪' : c <= 82 ? '阵雨' : c <= 86 ? '阵雪' : '雷暴';
  function nwsText(s) {
    const t = (s || '').toLowerCase();
    const lead = /slight chance|chance/.test(t) ? '可能有' : '';
    if (/snow|flurr|blizzard/.test(t)) return lead + (/rain/.test(t) ? '雨夹雪' : '雪');
    if (/thunder/.test(t)) return lead + '雷暴';
    if (/rain|shower|drizzle/.test(t)) return lead + '雨';
    if (/fog/.test(t)) return '雾';
    if (/mostly sunny|mostly clear/.test(t)) return '大致晴';
    if (/partly/.test(t)) return '晴间多云';
    if (/mostly cloudy/.test(t)) return '多云';
    if (/cloudy|overcast/.test(t)) return '阴';
    if (/sunny|clear/.test(t)) return '晴';
    return s || '';
  }
  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/geo+json, application/json' } });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  async function loadNWS(key) {
    const p = TRIP.places[key];
    const urls = store.get('nwsUrl') || {};
    if (!urls[key]) {
      urls[key] = (await getJSON(`https://api.weather.gov/points/${p.lat},${p.lon}`)).properties.forecast;
      store.set('nwsUrl', urls);
    }
    const out = {};
    for (const x of (await getJSON(urls[key] + '?units=si')).properties.periods) {
      const d = x.startTime.slice(0, 10), o = out[d] || (out[d] = {});
      const pop = x.probabilityOfPrecipitation && x.probabilityOfPrecipitation.value || 0;
      const wind = Math.max(0, ...(String(x.windSpeed).match(/\d+/g) || []).map(Number));
      if (x.isDaytime) { o.hi = Math.round(x.temperature); o.text = nwsText(x.shortForecast); }
      else { o.lo = Math.round(x.temperature); if (!o.text) o.text = nwsText(x.shortForecast); }
      o.pop = Math.max(o.pop || 0, pop); o.wind = Math.max(o.wind || 0, wind);
    }
    return out;
  }
  async function loadOM() {
    const keys = Object.keys(TRIP.places);
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + keys.map(k => TRIP.places[k].lat) + '&longitude=' + keys.map(k => TRIP.places[k].lon) +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=16&past_days=3';
    const res = await getJSON(u), out = {};
    keys.forEach((k, i) => {
      const d = res[i].daily; out[k] = {};
      d.time.forEach((t, j) => {
        if (d.temperature_2m_max[j] == null) return;
        out[k][t] = { hi: Math.round(d.temperature_2m_max[j]), lo: Math.round(d.temperature_2m_min[j]), text: WMO(d.weather_code[j]), pop: d.precipitation_probability_max[j] || 0, wind: Math.round(d.wind_speed_10m_max[j] || 0) };
      });
    });
    return out;
  }
  async function refreshWeather() {
    const keys = Object.keys(TRIP.places);
    const [om, ...nws] = await Promise.allSettled([loadOM(), ...keys.map(loadNWS)]);
    let ok = false;
    if (om.status === 'fulfilled') { WX.om = om.value; ok = true; }
    nws.forEach((r, i) => { if (r.status === 'fulfilled') { WX.nws[keys[i]] = r.value; ok = true; } });
    if (ok) { WX.at = Date.now(); store.set('wx', WX); }
    render();
  }
  // 返回 {main, src, nws, om}
  function wx(key, date) {
    const n = WX.nws[key] && WX.nws[key][date], o = WX.om[key] && WX.om[key][date];
    const nOk = n && n.hi != null && n.lo != null;
    if (nOk) return { main: n, src: 'NWS', nws: n, om: o };
    if (o) return { main: Object.assign({}, o, n && n.hi != null ? { hi: n.hi } : {}), src: 'Open-Meteo', om: o };
    const f = TRIP.fallbackWx[key + '|' + date];
    return f ? { main: f, src: '12/19 预报' } : null;
  }
  const temp = w => `${w.hi}° / ${w.lo}°`.replace(/-/g, '−');

  // ── 穿什么 ─────────────────────────────────────────
  function wear(day) {
    const keys = [...new Set([day.wx, ...day.items.map(i => i.wx).filter(Boolean)])];
    const ws = keys.map(k => wx(k, day.date)).filter(Boolean).map(w => w.main);
    if (!ws.length) return '暂无天气数据。';
    const lo = Math.min(...ws.map(w => w.lo)), hi = Math.min(...ws.map(w => w.hi));
    const wind = Math.max(...ws.map(w => w.wind || 0)), pop = Math.max(...ws.map(w => w.pop || 0));
    let s;
    if (lo <= -8 || hi <= 0) s = '长款羽绒服 + 抓绒或毛衣 + 保暖内衣，帽子、手套、围巾都要，防滑保暖的鞋。';
    else if (hi <= 8) s = '羽绒服或厚外套 + 毛衣，手套和帽子放包里，早晚会用到。';
    else if (hi <= 15) s = '薄羽绒或夹克 + 长袖，早晚加一层。';
    else s = '长袖加薄外套就够。';
    if (wind >= 30) s += ` 有风（最高约 ${wind} km/h），最外层要防风。`;
    if (pop >= 40) s += ` 降水概率 ${pop}%，带防水外套。`;
    return s + (day.items.some(i => /日出/.test(i.zh || '')) ? ' 日出时段再加一层，暖宝宝贴上。' : '') + ` 按今天最冷的地点算：最低 ${String(lo).replace('-', '−')}℃。`;
  }

  // ── 地图 ───────────────────────────────────────────
  const ALL = days.flatMap(d => d.route);
  const BORDERS = [
    [[39.0, -120.0], [35.002, -114.633]],
    [[35.002, -114.633], [35.14, -114.57], [35.5, -114.68], [36.02, -114.74], [36.14, -114.37], [36.2, -114.05], [37.0, -114.05]],
    [[37.0, -114.05], [37.0, -109.0]],
    [[37.0, -114.05], [39.5, -114.05]],
    [[35.002, -114.633], [32.7, -114.72]],
  ];
  const STATES = [['CA', 37.3, -119.2], ['NV', 37.4, -116.4], ['UT', 37.65, -113.7], ['AZ', 36.45, -113.3]];
  const STOPS = [
    ['Bay Area', 37.354, -121.955, 't', -1], ['Las Vegas', 36.127, -115.166, 'tl', 0], ['Grand Canyon', 36.062, -112.108, 'b', 2],
    ['Page', 36.915, -111.456, 'r', -1], ['Kanab', 37.047, -112.526, 'l', 3], ['Bryce', 37.623, -112.166, 't', -1],
  ];
  let zoomed = false;
  function drawMap(di, elId) {
    const home = di < 0, zoom = !home && zoomed;
    const el = $(elId || 'map'), W = el.clientWidth || 350, H = el.clientHeight || 220, day = home ? { route: [], items: [] } : days[di];
    const sights = day.items.filter(i => i.loc && i.lab);
    let pts = ALL;
    if (zoom) pts = day.route.concat(sights.map(s => s.loc));
    if (zoom && !pts.length) pts = day.items.filter(i => i.loc).map(i => i.loc);
    let la0 = Math.min(...pts.map(p => p[0])), la1 = Math.max(...pts.map(p => p[0])), lo0 = Math.min(...pts.map(p => p[1])), lo1 = Math.max(...pts.map(p => p[1]));
    if (la1 - la0 < 0.06) { la0 -= 0.03; la1 += 0.03; } if (lo1 - lo0 < 0.06) { lo0 -= 0.03; lo1 += 0.03; }
    const k = Math.cos((la0 + la1) / 2 * Math.PI / 180), px = 46, pt = 28, pb = 34;
    const s = Math.min((W - 2 * px) / ((lo1 - lo0) * k), (H - pt - pb) / (la1 - la0));
    const cx = W / 2, cy = pt + (H - pt - pb) / 2, mlo = (lo0 + lo1) / 2, mla = (la0 + la1) / 2;
    const P = p => [(cx + (p[1] - mlo) * k * s).toFixed(1), (cy - (p[0] - mla) * s).toFixed(1)];
    const line = (a, cls) => a.length > 1 ? `<polyline class="${cls}" points="${a.map(p => P(p).join(',')).join(' ')}"/>` : '';
    const label = (name, p, pos, on) => {
      const [x, y] = P(p).map(Number);
      const o = { r: [9, 4, 'start'], l: [-9, 4, 'end'], t: [0, -10, 'middle'], b: [0, 18, 'middle'], tl: [-7, -8, 'end'], bl: [-8, 14, 'end'] }[pos || 'r'];
      return `<text class="m-label${on ? ' on' : ''}" x="${x + o[0]}" y="${y + o[1]}" text-anchor="${o[2]}">${esc(name)}</text>`;
    };
    let h = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${zoom ? '当天路线图' : '总路线图，当天路段高亮'}">`;
    h += BORDERS.map(b => line(b, 'm-border')).join('');
    if (false) h += STATES.map(([n, la, lo]) => { const [x, y] = P([la, lo]); return `<text class="m-state" x="${x}" y="${y}" text-anchor="middle">${n}</text>`; }).join('');
    days.forEach(d => { h += line(d.route, home ? 'm-day' : 'm-all'); });
    h += line(day.route, 'm-day');
    const start = day.route[0], end = day.route[day.route.length - 1];
    if (!zoom) {
      STOPS.forEach(([n, la, lo, pos]) => {
        const on = home || [start, end].some(e => e && Math.abs(e[0] - la) < 0.02 && Math.abs(e[1] - lo) < 0.02) || (!day.route.length && n === 'Las Vegas') ||
          sights.some(sg => Math.abs(sg.loc[0] - la) < 0.08 && Math.abs(sg.loc[1] - lo) < 0.08);
        const [x, y] = P([la, lo]);
        h += `<circle class="${on ? 'm-on' : 'm-stop'}" cx="${x}" cy="${y}" r="${on ? 5 : 3.5}"/>` + label(n, [la, lo], pos, on);
      });
    } else {
      const seen = new Set();
      sights.forEach(sg => {
        if (seen.has(sg.lab)) return; seen.add(sg.lab);
        const [x, y] = P(sg.loc);
        h += `<circle class="m-on" cx="${x}" cy="${y}" r="4.5"/>` + label(sg.lab, sg.loc, sg.la, true);
      });
    }
    if (end) { const [x, y] = P(end); h += `<circle class="m-end" cx="${x}" cy="${y}" r="5"/>`; }
    el.innerHTML = h + '</svg>';
    if (!home) $('mapToggle').textContent = zoom ? '看全程' : '放大今天';
  }

  // ── 渲染 ───────────────────────────────────────────
  let cur = 0, view = 'home';
  const open = new Set();
  const nav = q => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(q);
  const STATUS = { fixed: ['已定', ''], pick: ['候选', 'ghost'], todo: ['待订', 'ghost'] };

  const hashOf = i => '#' + days[i].date.slice(5).replace('-', '');
  function renderHome(now, ti) {
    const total = days.reduce((a, x) => a + x.km, 0), c = total * TRIP.rateCadPerKm;
    $('homeSub').textContent = '12/22 – 12/27 · Bay Area ⇄ Grand Canyon · Bryce · Zion';
    drawMap(-1, 'homeMap');
    $('homeStats').innerHTML =
      `<div class="stat"><small>天数</small><strong>${days.length} 天</strong><em>5 晚 · 4 个州</em></div>` +
      `<div class="stat"><small>全程</small><strong>${total.toLocaleString()} km</strong><em>约 32 h 车程</em></div>` +
      `<div class="stat"><small>里程费</small><strong>CAD ${Math.round(c)}</strong><em>≈ USD ${Math.round(c * TRIP.usdPerCad)}</em></div>`;
    $('cards').innerHTML = days.map((d, i) => {
      const w = wx(d.wx, d.date);
      return `<a class="dcard card${i === ti ? ' today' : ''}${ti === -2 || (ti >= 0 && i < ti) ? ' past' : ''}" href="${hashOf(i)}">` +
        `<div class="d"><b>${+d.date.slice(8)}</b><span>${d.dow}</span>${i === ti ? '<span class="pill">今天</span>' : d.tag ? `<span class="pill ghost">${d.tag}</span>` : ''}</div>` +
        `<div class="c"><h2>${esc(d.title)}</h2><span class="zh">${esc(d.zh)}</span>` +
        `<p class="hl">${d.hl.map(esc).join('<i> · </i>')}</p>` +
        `<div class="f"><span><b>${d.km ? d.km.toLocaleString() + ' km' : '不开长途'}</b>${d.km ? ' · ' + d.hours : ''}</span>` +
        `<span>${TRIP.places[d.wx].name} <b>${w ? esc(w.main.text) + ' ' + temp(w.main) : '—'}</b></span>` +
        `<span>住 <b>${esc(d.stay.q ? d.stay.town.split('（')[0] : d.stay.name)}</b></span></div></div>` +
        `<span class="go" aria-hidden="true">›</span></a>`;
    }).join('');
    const at = WX.at ? new Date(WX.at) : null;
    $('homeFoot').innerHTML = '点任意一天看详细安排。天气来源：NWS 为主，Open-Meteo 为辅，每次打开自动更新。' +
      (at ? `上次更新 ${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}。` : '') + (navigator.onLine === false ? ' 当前离线，显示的是缓存。' : '');
  }

  function render() {
    const now = new Date(), ti = todayIndex(now), day = days[cur];
    $('home').hidden = view !== 'home'; $('dayView').hidden = view === 'home'; $('back').hidden = view === 'home';
    if (view === 'home') {
      const left0 = Math.ceil((dayStart(days[0]) - now) / 864e5);
      $('eyebrow').textContent = ti === -1 ? `距出发 ${left0} 天` : ti === -2 ? '已结束' : `进行中 · DAY ${ti + 1} / ${days.length}`;
      return renderHome(now, ti);
    }
    const [, m, d] = day.date.split('-');
    const left = Math.ceil((dayStart(days[0]) - now) / 864e5);
    $('eyebrow').textContent = ti === -1 ? `距出发 ${left} 天` : ti === -2 ? '已结束' : '进行中';
    $('dayMeta').innerHTML = `<span>DAY ${cur + 1} / ${days.length}</span><span>${+m}/${+d} ${day.dow}</span>` + (day.tag ? `<span class="pill">${day.tag}</span>` : '') + (cur === ti ? '<span class="pill ghost">今天</span>' : '');
    $('dayTitle').textContent = day.title;
    $('daySub').textContent = `${day.zh} · ${TZNAME[day.tz]}（${day.tz}）`;

    $('tabs').innerHTML = days.map((x, i) => `<button class="tab${i === ti ? ' today' : ''}" role="tab" aria-selected="${i === cur}" data-i="${i}"><b>${+x.date.slice(8)}</b><span>${x.dow}</span></button>`).join('');
    drawMap(cur);

    const w = wx(day.wx, day.date), pl = TRIP.places[day.sun], sn = sun(day.date, pl.lat, pl.lon, pl.tz);
    $('stats').innerHTML =
      `<div class="stat"><small>开车</small><strong>${day.km ? day.km.toLocaleString() + ' km' : '—'}</strong><em>${day.hours}</em></div>` +
      `<div class="stat"><small>${TRIP.places[day.wx].name} · ${w ? esc(w.main.text) : '—'}</small><strong>${w ? temp(w.main) : '—'}</strong><em>${w ? w.src + (w.main.pop != null ? ` · 降水 ${w.main.pop}%` : '') : '暂无数据'}</em></div>` +
      `<div class="stat"><small>日落 · ${pl.name}</small><strong>${sn.set}</strong><em>日出 ${sn.rise}</em></div>`;

    $('notes').innerHTML = day.notes.map(n => `<div class="note"><span>${esc(n)}</span></div>`).join('');
    $('wear').innerHTML = `<small>今天穿什么</small><p>${esc(wear(day))}</p>`;

    let nextIdx = -1;
    if (cur === ti) nextIdx = day.items.findIndex(it => abs(day, it) > now);
    $('timeline').innerHTML = day.items.map((it, i) => {
      const id = cur + '-' + i, has = it.desc || it.photo || it.tips || it.q;
      const quiet = it.type === 'wake' || it.type === 'sleep' || it.type === 'drive';
      const past = cur === ti && abs(day, it) <= now && i !== nextIdx - 1;
      const st = it.status && STATUS[it.status];
      const tz = it.tz && it.tz !== day.tz ? it.tz : (day.items.some(x => x.tz && x.tz !== day.tz) ? day.tz : '');
      const cls = ['item', quiet ? 'quiet' : '', past ? 'past' : '', i === nextIdx ? 'next' : '', it.status === 'fixed' && it.type === 'sight' ? 'key' : '', open.has(id) ? 'open' : ''].join(' ');
      const iw = it.wx && wx(it.wx, day.date);
      let det = '';
      if (has) {
        det = '<div class="detail">' +
          (it.desc ? `<p>${esc(it.desc)}</p>` : '') +
          (it.photo ? `<p><span class="k">拍什么</span>${esc(it.photo)}</p>` : '') +
          (it.tips ? `<p><span class="k">注意</span>${esc(it.tips)}</p>` : '') +
          (iw ? `<p class="wx"><span class="k">${TRIP.places[it.wx].name} 当天天气</span>` +
            (iw.nws ? `NWS：${esc(iw.nws.text)} ${temp(iw.nws)}，降水 ${iw.nws.pop}%，风 ${iw.nws.wind} km/h<br>` : '') +
            (iw.om ? `Open-Meteo：${esc(iw.om.text)} ${temp(iw.om)}，降水 ${iw.om.pop}%，风 ${iw.om.wind} km/h` : '') +
            (!iw.nws && !iw.om ? `${esc(iw.main.text)} ${temp(iw.main)}（${iw.src}）` : '') + '</p>' : '') +
          (it.q ? `<a class="btn" href="${nav(it.q)}" target="_blank" rel="noopener">导航到这里 →</a>` : '') + '</div>';
      }
      return `<div class="${cls}"><button class="row" data-id="${id}" ${has ? `aria-expanded="${open.has(id)}"` : 'disabled'}>` +
        `<span class="t">${it.t === '23:59' ? '24:00' : it.t}${tz ? `<i>${tz}</i>` : ''}</span>` +
        `<span class="n"><span class="tagrow"><b>${it.meal ? it.meal + ' · ' : ''}${esc(it.name)}</b>${i === nextIdx ? '<span class="pill">下一项</span>' : ''}${st ? `<span class="pill ${st[1]}">${st[0]}</span>` : ''}</span>${it.zh ? `<span>${esc(it.zh)}</span>` : ''}</span>` +
        (has ? '<span class="chev" aria-hidden="true">›</span>' : '') + '</button>' + det + '</div>';
    }).join('');

    const s = day.stay;
    $('stay').innerHTML = s.q
      ? `<a class="stay" href="${nav(s.q)}" target="_blank" rel="noopener"><div><span>今晚住 ${esc(s.name)}</span><small>${esc(s.town)}${s.status ? ' · ' + s.status : ''}</small></div><span>导航 →</span></a>`
      : `<div class="stay"><div><span>今晚${esc(s.name)}</span><small>${esc(s.town)}</small></div></div>`;

    const cum = days.slice(0, cur + 1).reduce((a, x) => a + x.km, 0), total = days.reduce((a, x) => a + x.km, 0);
    const fee = km => { const c = km * TRIP.rateCadPerKm; return `CAD ${Math.round(c)}<br>≈ USD ${Math.round(c * TRIP.usdPerCad)}`; };
    $('miles').innerHTML =
      `<div><small>今日里程</small><strong>${day.km.toLocaleString()} km</strong><em>${fee(day.km)}</em></div>` +
      `<div><small>累计到今天</small><strong>${cum.toLocaleString()} km</strong><em>${fee(cum)}</em></div>` +
      `<div><small>全程</small><strong>${total.toLocaleString()} km</strong><em>${fee(total)}</em></div>`;

    $('links').innerHTML = (day.links || []).map(l => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join('');
    const at = WX.at ? new Date(WX.at) : null;
    $('foot').innerHTML = `天气来源：NWS（美国国家气象局）为主，Open-Meteo 为辅；每次打开自动更新。` +
      (at ? `上次更新 ${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}（本机时间）。` : '尚未取到实时数据。') +
      (navigator.onLine === false ? ' 当前离线，显示的是缓存。' : '') + `<br>里程费按 CAD ${TRIP.rateCadPerKm}/km 计。行程更新于 ${TRIP.updated}。`;
  }

  // ── 事件 ───────────────────────────────────────────
  $('tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (!b) return; cur = +b.dataset.i; history.replaceState(null, '', hashOf(cur)); render(); });
  $('back').addEventListener('click', e => { e.preventDefault(); history.pushState(null, '', location.pathname + location.search); route(); });
  window.addEventListener('popstate', () => route());
  $('timeline').addEventListener('click', e => { const b = e.target.closest('.row'); if (!b || b.disabled) return; const id = b.dataset.id; open.has(id) ? open.delete(id) : open.add(id); b.parentElement.classList.toggle('open'); b.setAttribute('aria-expanded', open.has(id)); });
  $('mapToggle').addEventListener('click', () => { zoomed = !zoomed; drawMap(cur); });
  $('themeBtn').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch (e) {}
    document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#0B0B0D' : '#F5F4F0';
  });
  window.addEventListener('resize', () => view === 'home' ? drawMap(-1, 'homeMap') : drawMap(cur));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (Date.now() - WX.at > 15 * 60e3) refreshWeather(); else render(); } });

  function route() { const i = days.findIndex((d, j) => hashOf(j) === location.hash); const v = i >= 0 ? 'day' : 'home'; const moved = v !== view; view = v; if (i >= 0) cur = i; render(); if (moved) scrollTo(0, 0); }
  window.addEventListener('hashchange', route);

  // ── 启动 ───────────────────────────────────────────
  const hi = days.findIndex((d, j) => hashOf(j) === location.hash), ti0 = todayIndex(new Date());
  cur = hi >= 0 ? hi : ti0 >= 0 ? ti0 : 0; view = hi >= 0 ? 'day' : 'home';
  document.querySelector('meta[name=theme-color]').content = document.documentElement.dataset.theme === 'dark' ? '#0B0B0D' : '#F5F4F0';
  render();
  refreshWeather();
  setInterval(render, 60e3);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
