// ===================================================================
//  益田市イベントカレンダー — app.js（決定版）
//  カレンダー・一覧・ニュース・モーダル表示ロジック
// ===================================================================

// --- 共有状態（admin.js と共有）---
let supabaseClient;
let allEvents   = [];
let laneCond = 'all'; // プレビュー追加: 'all' | 'today' | 町名
let calendarYear, calendarMonth;

// --- 定数 ---
const DAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'];

// ===================================================================
//  起動
// ===================================================================
document.addEventListener('DOMContentLoaded', init);

async function init() {
  if (!SUPABASE_URL || SUPABASE_URL.includes('xxxxxxxxx')) {
    document.querySelector('main').innerHTML = `
      <div style="max-width:520px;margin:60px auto;padding:32px;text-align:center;color:#555;">
        <h2 style="font-size:20px;margin-bottom:12px;">セットアップが必要です</h2>
        <p style="line-height:1.7;">
          <code>js/config.js</code> の SUPABASE_URL・SUPABASE_ANON_KEY・ADMIN_EMAIL を設定してください。<br>
          詳しくは <code>setup/SETUP.md</code> を参照してください。
        </p>
      </div>`;
    return;
  }

  supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  const now = new Date();
  calendarYear  = now.getFullYear();
  calendarMonth = now.getMonth();

  setupReloadButton();
  setupCalendarNav();
  setupModalListeners();
  renderSavedTop();
  setupLatestCardFocus();
  setupCondFilter();
  setupLatestAutoScroll();
  setupAuth();      // admin.js で定義
  await loadEvents();

  // 共有リンク（?e=<id>）で開かれたら、その記事を直接表示する
  const sharedId = new URLSearchParams(location.search).get('e');
  if (sharedId) openDetailModal(sharedId);
}

// ===================================================================
//  更新ボタン（ホーム画面に追加した場合はURLバー／再読み込みボタンが
//  出ないため、ページ内から再読み込みできるようにする）
//  あわせて、アプリに戻ってきたときにデータを取り直す。
// ===================================================================
let _lastLoadAt = 0;
function setupReloadButton() {
  const btn = document.getElementById('reload-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      // キャッシュを避けて開き直す
      const url = new URL(window.location.href);
      url.searchParams.set('_r', Date.now());
      window.location.replace(url.toString());
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - _lastLoadAt > 60 * 1000) {
      loadEvents();
    }
  });
}

// ===================================================================
//  データ取得
// ===================================================================
async function loadEvents() {
  const { data, error } = await supabaseClient
    .from('events')
    .select('*')
    .order('date',  { ascending: true })
    .order('title', { ascending: true });

  if (error) {
    console.error('loadEvents error:', error);
    showToast('イベントの読み込みに失敗しました', 'error');
    return;
  }

  _lastLoadAt = Date.now();
  allEvents = data || [];
  renderCalendar(calendarYear, calendarMonth);
  renderLatest();
  renderEventList();
  renderNews();
  renderOshirase();
  renderSavedTop();
}

// ===================================================================
//  ユーティリティ
// ===================================================================

// images[] 優先、なければ image_url にフォールバック
function getImages(ev) {
  if (ev.images && ev.images.length > 0) return ev.images;
  if (ev.image_url) return [ev.image_url];
  return [];
}

// Storageの画像は一覧表示では小さい版（-s）を使い、転送量を抑える（2026-11-03 対策）
function smallImgUrl(url) {
  if (!url || !url.includes('/storage/v1/object/public/event-images/')) return url;
  if (/-s\.jpe?g$/i.test(url)) return url;
  return url.replace(/\.(jpe?g|png)$/i, '-s.jpg');
}
function setThumbImg(img, url) {
  const t = smallImgUrl(url);
  if (t !== url) img.onerror = () => { img.onerror = null; img.src = url; };
  img.src = t;
}

// 新着バッジ: サイトに登録されてから3日以内のものに出す（2026-11-02 ユーザー希望）
function isNewItem(ev) {
  if (!ev.created_at) return false;
  return (Date.now() - new Date(ev.created_at).getTime()) <= 3 * 24 * 60 * 60 * 1000;
}

function buildNewBadge() {
  const b = document.createElement('span');
  b.className = 'new-badge';
  b.textContent = '新着';
  return b;
}

// おおかみ写真展は水曜休館: カレンダー・日付モーダル・地図で水曜日に出さない（2026-11-02 ユーザー指示）
const CLOSED_WED_EVENT_ID = '45c75908-9dec-4457-89e9-23fb975775f4';
function occursOnDate(ev, dateStr) {
  const end = ev.end_date || ev.date;
  if (ev.date > dateStr || end < dateStr) return false;
  if (ev.id === CLOSED_WED_EVENT_ID && new Date(dateStr + 'T00:00:00').getDay() === 3) return false;
  return true;
}

// 「水曜日は休館日です」と中止のお知らせを赤字で目立たせる（2026-11-02／2026-11-19 ユーザー希望）
// 本文中のURLはタップできるリンクにする（2026-11-09 ユーザー希望）
function appendCommentText(el, text) {
  const TARGETS = ['水曜日は休館日です', '【中止のお知らせ】', '中止になりました'];
  const appendPlain = (str) => {
    let rest = String(str || '');
    while (rest.length > 0) {
      let hit = null;
      let hitIdx = -1;
      for (const t of TARGETS) {
        const i = rest.indexOf(t);
        if (i !== -1 && (hitIdx === -1 || i < hitIdx)) { hit = t; hitIdx = i; }
      }
      if (hit === null) { el.appendChild(document.createTextNode(rest)); break; }
      if (hitIdx > 0) el.appendChild(document.createTextNode(rest.slice(0, hitIdx)));
      const s = document.createElement('span');
      s.className = 'text-alert';
      s.textContent = hit;
      el.appendChild(s);
      rest = rest.slice(hitIdx + hit.length);
    }
  };
  const src = String(text || '');
  const urlRe = /https?:\/\/[^\s<>"'）】」、。]+/g;
  let last = 0;
  let m;
  while ((m = urlRe.exec(src))) {
    if (m.index > last) appendPlain(src.slice(last, m.index));
    const a = document.createElement('a');
    a.className = 'comment-link';
    a.href = m[0];
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.color = '#1d4ed8';
    a.style.textDecoration = 'underline';
    a.style.wordBreak = 'break-all';
    a.textContent = m[0];
    el.appendChild(a);
    last = m.index + m[0].length;
  }
  if (last < src.length) appendPlain(src.slice(last));
}

// 本文を一文ごとに分ける（「。」で区切り、段落ごとに間を空けて表示するため）
function splitSentences(text) {
  const out = [];
  String(text || '').split(/\n+/).forEach(line => {
    const parts = line.match(/[^。！？]*[。！？]|[^。！？]+/g) || [];
    parts.forEach(p => { const t = p.trim(); if (t) out.push(t); });
  });
  return out;
}

function pad2(n) { return String(n).padStart(2, '0'); }

function formatDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatDateJa(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return `${d.getMonth() + 1}月${d.getDate()}日（${DAY_NAMES[d.getDay()]}）`;
}

// ニュース本文の「日時：…」から開催日（M月D日）を抜き出す。期間は開始・終了の両日を返す
function extractEventDates(comment) {
  if (!comment) return [];
  const out = [];
  const push = (mo, dd) => {
    const s = `${Number(mo)}月${Number(dd)}日`;
    if (!out.includes(s)) out.push(s);
  };
  const segRe = /日時[：は]([^。]*)/g;
  let m;
  while ((m = segRe.exec(comment))) {
    const seg = m[1];
    const first = seg.match(/(\d{1,2})月(\d{1,2})日/);
    if (!first) continue;
    push(first[1], first[2]);
    const rest = seg.slice(seg.indexOf(first[0]) + first[0].length);
    const range = rest.match(/〜\s*(?:(\d{1,2})月)?\s*(\d{1,2})日/);
    if (range) push(range[1] || first[1], range[2]);
  }
  return out;
}

function todayStr() { return formatDate(new Date()); }

function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ===================================================================
//  カレンダー
// ===================================================================
function setupCalendarNav() {
  document.getElementById('prev-month').addEventListener('click', () => {
    if (--calendarMonth < 0) { calendarMonth = 11; calendarYear--; }
    renderCalendar(calendarYear, calendarMonth);
  });
  document.getElementById('next-month').addEventListener('click', () => {
    if (++calendarMonth > 11) { calendarMonth = 0; calendarYear++; }
    renderCalendar(calendarYear, calendarMonth);
  });
}

// ===== プレビュー追加: 日本の祝日（色付け用） =====
function jpHolidays(year) {
  const map = {};
  const add = (m, d, name) => { map[year + '-' + pad2(m) + '-' + pad2(d)] = name; };
  const nthMonday = (m, n) => { const f = new Date(year, m - 1, 1).getDay(); return 1 + ((8 - f) % 7) + (n - 1) * 7; };
  add(1, 1, '元日');
  add(1, nthMonday(1, 2), '成人の日');
  add(2, 11, '建国記念の日');
  add(2, 23, '天皇誕生日');
  add(3, Math.floor(20.8431 + 0.242194 * (year - 1980)) - Math.floor((year - 1980) / 4), '春分の日');
  add(4, 29, '昭和の日');
  add(5, 3, '憲法記念日');
  add(5, 4, 'みどりの日');
  add(5, 5, 'こどもの日');
  add(7, nthMonday(7, 3), '海の日');
  add(8, 11, '山の日');
  add(9, nthMonday(9, 3), '敬老の日');
  add(9, Math.floor(23.2488 + 0.242194 * (year - 1980)) - Math.floor((year - 1980) / 4), '秋分の日');
  add(10, nthMonday(10, 2), 'スポーツの日');
  add(11, 3, '文化の日');
  add(11, 23, '勤労感謝の日');
  for (const ds of Object.keys(map)) {
    const p = ds.split('-').map(Number);
    if (new Date(p[0], p[1] - 1, p[2]).getDay() === 0) {
      const t = new Date(p[0], p[1] - 1, p[2]);
      do { t.setDate(t.getDate() + 1); } while (map[t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate())]);
      map[t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate())] = '振替休日';
    }
  }
  for (let m = 1; m <= 12; m++) {
    const last = new Date(year, m, 0).getDate();
    for (let d = 2; d < last; d++) {
      const ds = year + '-' + pad2(m) + '-' + pad2(d);
      if (map[ds]) continue;
      const dow = new Date(year, m - 1, d).getDay();
      if (dow === 0 || dow === 6) continue;
      if (map[year + '-' + pad2(m) + '-' + pad2(d - 1)] && map[year + '-' + pad2(m) + '-' + pad2(d + 1)]) map[ds] = '国民の休日';
    }
  }
  return map;
}
const _holidayCache = {};
function jpHolidayName(dateStr) {
  const y = Number(dateStr.slice(0, 4));
  if (!_holidayCache[y]) _holidayCache[y] = jpHolidays(y);
  return _holidayCache[y][dateStr] || null;
}

function renderCalendar(year, month) {
  document.getElementById('calendar-title').innerHTML = '<span class="num">' + year + '</span><span class="unit">年</span><span class="num">' + (month + 1) + '</span><span class="unit">月</span>';

  const grid = document.getElementById('calendar-grid');
  grid.innerHTML = '';

  const today    = todayStr();
  const prefix   = `${year}-${pad2(month + 1)}-`;
  const firstDow = new Date(year, month, 1).getDay();
  const lastDay  = new Date(year, month + 1, 0).getDate();

  // 月内イベント（ニュース除く）を日付でグループ化（複数日対応）
  const monthStart = `${year}-${pad2(month + 1)}-01`;
  const monthEnd   = `${year}-${pad2(month + 1)}-${pad2(lastDay)}`;
  const byDate = {};
  for (const ev of allEvents) {
    if (ev.is_news) continue;
    const end = ev.end_date || ev.date;
    if (ev.date > monthEnd || end < monthStart) continue;
    for (let d = 1; d <= lastDay; d++) {
      const ds = `${prefix}${pad2(d)}`;
      if (ds >= ev.date && ds <= end && occursOnDate(ev, ds)) {
        (byDate[ds] = byDate[ds] || []).push(ev);
      }
    }
  }

  // 空セル
  for (let i = 0; i < firstDow; i++) {
    const empty = document.createElement('div');
    empty.className = 'calendar-cell empty';
    grid.appendChild(empty);
  }

  for (let d = 1; d <= lastDay; d++) {
    const dateStr = `${prefix}${pad2(d)}`;
    const dow     = new Date(year, month, d).getDay();
    const evs     = byDate[dateStr] || [];

    const cell = document.createElement('div');
    cell.className = 'calendar-cell';
    if (dateStr === today) cell.classList.add('today');
    if (dow === 0) cell.classList.add('sun');
    if (dow === 6) cell.classList.add('sat');
    if (jpHolidayName(dateStr)) cell.classList.add('holiday');
    cell.dataset.date = dateStr;

    const num = document.createElement('span');
    num.className = 'day-number';
    num.textContent = d;
    cell.appendChild(num);

    if (evs.length > 0) {
      const pillWrap = document.createElement('div');
      pillWrap.className = 'day-count-wrap';
      const pill = document.createElement('span');
      pill.className = 'day-count-pill';
      pill.innerHTML = '<span class="num">' + evs.length + '</span><span class="unit">件</span>';
      pillWrap.appendChild(pill);
      cell.appendChild(pillWrap);
    }

    if (evs.length > 0) {
      cell.style.cursor = 'pointer';
      cell.addEventListener('click', () => openDayModal(dateStr));
    }
    grid.appendChild(cell);
  }
}

// ===================================================================
//  直近のイベント（横スクロールカード）
// ===================================================================
function renderLatest() {
  const container = document.getElementById('latest-scroll');
  if (!container) return;
  stopLatestAuto();
  container.innerHTML = '';
  container.dataset.loop = '0';
  container.scrollLeft = 0;

  const dots = document.getElementById('latest-dots');
  if (dots) dots.innerHTML = '';

  const today = todayStr();
  const evs = allEvents.filter(ev => {
    if (ev.is_news) return false;
    const end = ev.end_date || ev.date;
    return end >= today && lanePass(ev, today);
  });

  if (evs.length === 0) {
    container.innerHTML = laneCond === 'today'
      ? '<p class="empty-msg">今日のイベントはありません。</p>'
      : laneCond === 'all'
        ? '<p class="empty-msg">直近のイベントはありません。</p>'
        : '<p class="empty-msg">' + laneCond + 'のイベントはありません。</p>';
    return;
  }
  evs.forEach((ev, i) => container.appendChild(buildLatestCard(ev, i)));
  if (dots) {
    evs.forEach((ev, i) => {
      const d = document.createElement('span');
      d.className = 'latest-dot' + (i === 0 ? ' active' : '');
      dots.appendChild(d);
    });
  }
  scheduleLatestCardFocus();

  // はみ出すときだけ同じ並びをもう1セット足して、ゆっくり流れるループにする
  if (latestAutoWanted() && evs.length >= 2) {
    requestAnimationFrame(() => {
      if (!container.isConnected || container.dataset.loop === '1') return;
      if (container.scrollWidth > container.clientWidth + 8) {
        evs.forEach((ev, i) => {
          const c = buildLatestCard(ev, i);
          c.classList.add('is-clone');
          c.setAttribute('aria-hidden', 'true');
          c.setAttribute('tabindex', '-1');
          container.appendChild(c);
        });
        container.dataset.loop = '1';
        scheduleLatestCardFocus();
        startLatestAuto();
      }
    });
  }
}

function buildInfoRow(label, value) {
  const row = document.createElement('div');
  row.className = 'latest-info-row';
  const pill = document.createElement('span');
  pill.className = 'latest-pill';
  pill.textContent = label;
  const val = document.createElement('span');
  val.className = 'latest-info-value';
  val.textContent = value;
  row.appendChild(pill);
  row.appendChild(val);
  return row;
}

function buildLatestCard(ev, idx) {
  const card = document.createElement('div');
  card.className = 'latest-card';
  card.dataset.idx = String(idx || 0);
  card.setAttribute('role', 'button');
  card.setAttribute('tabindex', '0');

  // もこもこシール（エリア）: 益田市の地区は「益田市（地区名）」の2行表示
  if (ev.area) {
    const seal = document.createElement('div');
    seal.className = 'latest-card-seal';
    seal.dataset.area = ev.area;
    const sealText = document.createElement('span');
    sealText.className = 'latest-card-seal-text';
    if (ev.area === '匹見' || ev.area === '美都' || ev.area === '市街地') {
      seal.classList.add('seal-multi');
      const l1 = document.createElement('span');
      l1.className = 'seal-line1';
      l1.textContent = '益田市';
      const l2 = document.createElement('span');
      l2.className = 'seal-line2';
      l2.textContent = '（' + ev.area + '）';
      sealText.appendChild(l1);
      sealText.appendChild(l2);
    } else {
      sealText.textContent = ev.area;
    }
    seal.appendChild(sealText);
    card.appendChild(seal);
  }

  const imgs = getImages(ev);
  const imgWrap = document.createElement('div');
  imgWrap.className = 'latest-card-img';
  if (imgs.length > 0) {
    const img = document.createElement('img');
    setThumbImg(img, imgs[0]);
    img.alt = ev.title;
    img.loading = 'lazy';
    imgWrap.appendChild(img);
  } else {
    imgWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
  }
  card.appendChild(imgWrap);

  const body = document.createElement('div');
  body.className = 'latest-card-body';

  const title = document.createElement('div');
  title.className = 'latest-card-title';
  title.textContent = ev.title;
  if (isNewItem(ev)) title.appendChild(buildNewBadge());
  body.appendChild(title);

  const dateText = ev.end_date && ev.end_date !== ev.date
    ? `${formatDateJa(ev.date)}〜${formatDateJa(ev.end_date)}`
    : formatDateJa(ev.date);
  body.appendChild(buildInfoRow('日付', dateText));
  if (ev.place) body.appendChild(buildInfoRow('場所', ev.place));

  card.appendChild(body);
  card.addEventListener('click', () => openDetailModal(ev.id));
  card.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailModal(ev.id); }
  });
  return card;
}

// 横スワイプ：中央に近いカードを少し大きく見せる
let latestFocusFrame = null;

function updateLatestCardFocus() {
  const container = document.getElementById('latest-scroll');
  if (!container) return;
  const cards = container.querySelectorAll('.latest-card');
  if (cards.length === 0) return;

  const center = container.scrollLeft + container.clientWidth / 2;
  let front = null;
  let frontDistance = Infinity;

  cards.forEach(card => {
    const cardCenter = card.offsetLeft + card.offsetWidth / 2;
    const distance = Math.abs(cardCenter - center);
    const range = Math.max((card.offsetWidth + 10) * 1.15, 1);
    const closeness = Math.max(0, 1 - distance / range);
    const scale = 0.94 + closeness * 0.08;
    card.style.setProperty('--latest-scale', scale.toFixed(3));
    card.style.setProperty('--latest-opacity', (0.76 + closeness * 0.24).toFixed(3));
    if (distance < frontDistance) {
      frontDistance = distance;
      front = card;
    }
  });

  cards.forEach(card => card.classList.toggle('is-front', card === front));

  const dotsEl = document.getElementById('latest-dots');
  if (dotsEl && front) {
    const idx = Number(front.dataset.idx || 0);
    Array.prototype.forEach.call(dotsEl.children, (d, i) => {
      d.classList.toggle('active', i === idx);
    });
  }
}

// ===================================================================
//  スライドレーン: ゆっくり自動で流れる（触ると止まる）
// ===================================================================
const LATEST_AUTO_SPEED = 40; // px/秒（参考サイトのSplide AutoScroll 0.5px/frame≒30px/sより少し速め）
const latestAuto = { raf: null, last: 0, resumeAt: 0, bound: false, pos: null };

function latestAutoWanted() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function startLatestAuto() {
  const container = document.getElementById('latest-scroll');
  if (!container || container.dataset.loop !== '1') return;
  if (latestAuto.raf !== null) return;
  latestAuto.last = performance.now();
  latestAuto.pos = container.scrollLeft;
  const step = (now) => {
    latestAuto.raf = requestAnimationFrame(step);
    const dt = Math.min(now - latestAuto.last, 100);
    latestAuto.last = now;
    if (document.hidden) return;
    if (now < latestAuto.resumeAt) return;
    const half = container.scrollWidth / 2;
    if (half <= 0) return;
    // 手で動かされていたら、その位置から再開する
    if (Math.abs(container.scrollLeft - latestAuto.pos) > 2) {
      latestAuto.pos = container.scrollLeft;
    }
    // 位置は小数で貯めてから代入する（端数の代入はブラウザが切り捨てて進まなくなるため）
    latestAuto.pos += (LATEST_AUTO_SPEED * dt) / 1000;
    if (latestAuto.pos >= half) latestAuto.pos -= half;
    container.scrollLeft = latestAuto.pos;
  };
  latestAuto.raf = requestAnimationFrame(step);
}

function stopLatestAuto() {
  if (latestAuto.raf !== null) {
    cancelAnimationFrame(latestAuto.raf);
    latestAuto.raf = null;
  }
  latestAuto.pos = null;
}

function setupLatestAutoScroll() {
  const container = document.getElementById('latest-scroll');
  if (!container || latestAuto.bound) return;
  latestAuto.bound = true;
  const hold = () => { latestAuto.resumeAt = Infinity; };
  const resumeNow = () => { latestAuto.resumeAt = 0; };
  const resumeSoon = () => { latestAuto.resumeAt = performance.now() + 400; };
  container.addEventListener('pointerdown', hold);
  container.addEventListener('touchstart', hold, { passive: true });
  container.addEventListener('focusin', hold);
  // マウス操作のときだけ、入ったら止める／出たら再開する
  // （タッチではモーダル表示時などに mouseleave が誤発火して勝手に動き出すため）
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    container.addEventListener('mouseenter', hold);
    container.addEventListener('mouseleave', resumeSoon);
  }
  container.addEventListener('focusout', (e) => {
    if (!container.contains(e.relatedTarget)) resumeSoon();
  });
  // レーンの外（背景などの何もない所）を触ったら、止まった位置から再開する
  document.addEventListener('pointerdown', (e) => {
    if (!container.contains(e.target)) resumeNow();
  });
  document.addEventListener('wheel', (e) => {
    if (!container.contains(e.target)) resumeNow();
  }, { passive: true });
}

function scheduleLatestCardFocus() {
  if (latestFocusFrame !== null) return;
  latestFocusFrame = requestAnimationFrame(() => {
    latestFocusFrame = null;
    updateLatestCardFocus();
  });
}

// ===== プレビュー追加: 条件をしぼる（本日のイベント / 場所） =====
const COND_TOWNS = ['益田', '津和野', '浜田', '吉賀', '萩', '江津', 'その他'];

function townOf(ev) {
  const a = ev.area || '';
  if (a === '市街地' || a === '美都' || a === '匹見') return '益田';
  if (a === '浜田市') return '浜田';
  if (a === '津和野') return '津和野';
  if (a === '吉賀') return '吉賀';
  const s = (ev.place || '') + (ev.title || '');
  if (s.includes('萩')) return '萩';
  if (s.includes('江津')) return '江津';
  return 'その他';
}

function lanePass(ev, today) {
  if (laneCond === 'all') return true;
  if (laneCond === 'today') return ev.date <= today;
  return townOf(ev) === laneCond;
}

function condOptionRow(label, count, selected, onPick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cond-opt' + (selected ? ' selected' : '');
  const l = document.createElement('span');
  l.textContent = label;
  const c = document.createElement('span');
  c.className = 'cond-count';
  c.innerHTML = '<span class="num">' + count + '</span><span class="unit">件</span>';
  b.appendChild(l);
  b.appendChild(c);
  b.addEventListener('click', onPick);
  return b;
}

function setupCondFilter() {
  const btn = document.getElementById('cond-filter-btn');
  const panel = document.getElementById('cond-panel');
  if (!btn || !panel || btn.dataset.ready) return;
  btn.dataset.ready = '1';
  btn.addEventListener('click', () => {
    const open = panel.hidden;
    if (open) buildLaneCondPanel();
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
}

function buildLaneCondPanel() {
  const panel = document.getElementById('cond-panel');
  const btn = document.getElementById('cond-filter-btn');
  if (!panel || !btn) return;
  panel.innerHTML = '';
  const today = todayStr();
  const upcoming = allEvents.filter(ev => !ev.is_news && (ev.end_date || ev.date) >= today);
  const counts = { all: upcoming.length, today: upcoming.filter(ev => ev.date <= today).length };
  COND_TOWNS.forEach(t => { counts[t] = upcoming.filter(ev => townOf(ev) === t).length; });
  const opts = [{ k: 'all', label: 'すべて' }, { k: 'today', label: '本日のイベント' }]
    .concat(COND_TOWNS.map(t => ({ k: t, label: t })));
  opts.forEach(o => {
    panel.appendChild(condOptionRow(o.label, counts[o.k], laneCond === o.k, () => {
      laneCond = o.k;
      btn.textContent = o.k === 'all' ? '条件をしぼる' : '条件をしぼる：' + o.label;
      btn.classList.toggle('active', o.k !== 'all');
      panel.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      renderLatest();
      renderEventList();
      const scroller = document.getElementById('latest-scroll');
      if (scroller) scroller.scrollTo({ left: 0, behavior: 'smooth' });
    }));
  });
}

// 日付モーダル用
let dayModalEvs = [];
let dayTown = 'all';

function setupDayFilterUI() {
  const btn = document.getElementById('day-cond-btn');
  const panel = document.getElementById('day-cond-panel');
  if (!btn || !panel) return;
  btn.textContent = '条件をしぼる';
  btn.classList.remove('active');
  btn.setAttribute('aria-expanded', 'false');
  panel.hidden = true;
  if (!btn.dataset.ready) {
    btn.dataset.ready = '1';
    btn.addEventListener('click', () => {
      const open = panel.hidden;
      if (open) buildDayCondPanel();
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
  }
}

function buildDayCondPanel() {
  const panel = document.getElementById('day-cond-panel');
  if (!panel) return;
  panel.innerHTML = '';
  panel.appendChild(condOptionRow('すべて', dayModalEvs.length, dayTown === 'all', () => pickDayTown('all')));
  COND_TOWNS.forEach(t => {
    const n = dayModalEvs.filter(ev => townOf(ev) === t).length;
    if (n === 0) return;
    panel.appendChild(condOptionRow(t, n, dayTown === t, () => pickDayTown(t)));
  });
}

function pickDayTown(k) {
  dayTown = k;
  const btn = document.getElementById('day-cond-btn');
  const panel = document.getElementById('day-cond-panel');
  if (btn) {
    btn.textContent = k === 'all' ? '条件をしぼる' : '条件をしぼる：' + k;
    btn.classList.toggle('active', k !== 'all');
    btn.setAttribute('aria-expanded', 'false');
  }
  if (panel) panel.hidden = true;
  renderDayRows();
}

function renderDayRows() {
  const listEl = document.getElementById('day-modal-events');
  if (!listEl) return;
  listEl.innerHTML = '';
  if (dayModalEvs.length === 0) {
    listEl.innerHTML = '<p class="empty-msg">この日に登録されたイベントはありません。</p>';
    return;
  }
  const evs = dayTown === 'all' ? dayModalEvs : dayModalEvs.filter(ev => townOf(ev) === dayTown);
  if (evs.length === 0) {
    listEl.innerHTML = '<p class="empty-msg">この場所のイベントはありません。</p>';
    return;
  }
  evs.forEach(ev => listEl.appendChild(buildDayEventRow(ev)));
}

function setupLatestCardFocus() {
  const container = document.getElementById('latest-scroll');
  if (!container || container.dataset.focusReady) return;
  container.dataset.focusReady = '1';
  container.addEventListener('scroll', scheduleLatestCardFocus, { passive: true });
  window.addEventListener('resize', scheduleLatestCardFocus);
}

// ===================================================================
//  イベントリスト（フラット・日付順・今日以降）
// ===================================================================
function renderEventList() {
  const container = document.getElementById('event-list');
  if (!container) return;
  container.innerHTML = '';

  const today = todayStr();
  const evs = allEvents.filter(ev => {
    if (ev.is_news) return false;
    const end = ev.end_date || ev.date;
    return end >= today && lanePass(ev, today);
  });

  if (evs.length === 0) {
    container.innerHTML = laneCond === 'today'
      ? '<p class="empty-msg">今日のイベントはありません。</p>'
      : laneCond === 'all'
        ? '<p class="empty-msg">登録されているイベントはありません。</p>'
        : '<p class="empty-msg">' + laneCond + 'のイベントはありません。</p>';
    return;
  }

  evs.forEach(ev => container.appendChild(buildListItem(ev)));
}

function buildListItem(ev) {
  const item = document.createElement('div');
  item.className = 'list-item';
  item.setAttribute('role', 'button');
  item.setAttribute('tabindex', '0');

  const [, mm, dd] = ev.date.split('-');
  const badge = document.createElement('div');
  badge.className = 'list-date-badge';
  badge.innerHTML = `<span class="list-date-month">${parseInt(mm)}月</span><span class="list-date-day">${parseInt(dd)}</span>`;
  item.appendChild(badge);

  const imgs = getImages(ev);
  if (imgs.length > 0) {
    const img = document.createElement('img');
    img.className = 'list-thumb';
    setThumbImg(img, imgs[0]);
    img.alt = ev.title;
    img.loading = 'lazy';
    item.appendChild(img);
  }

  const info = document.createElement('div');
  info.className = 'list-info';

  const titleEl = document.createElement('div');
  titleEl.className = 'list-title';
  titleEl.textContent = ev.title;
  if (isNewItem(ev)) titleEl.appendChild(buildNewBadge());
  info.appendChild(titleEl);

  if (ev.end_date && ev.end_date !== ev.date) {
    const endEl = document.createElement('div');
    endEl.className = 'list-end-date';
    endEl.textContent = `〜${formatDateJa(ev.end_date)}`;
    info.appendChild(endEl);
  }

  if (ev.place) {
    const placeEl = document.createElement('div');
    placeEl.className = 'list-place';
    placeEl.textContent = ev.place;
    info.appendChild(placeEl);
  }

  item.appendChild(info);

  const arrow = document.createElement('span');
  arrow.className = 'list-arrow';
  arrow.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>`;
  item.appendChild(arrow);

  item.addEventListener('click', () => openDetailModal(ev.id));
  item.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailModal(ev.id); }
  });
  return item;
}

// ===================================================================
//  ニュース（益田 / 浜田市 / 津和野 分離）
// ===================================================================
const STORE_KEYWORDS = /オープン|新店舗|開店|グランドオープン|OPEN/i;

// ===================================================================
//  お知らせ
// ===================================================================
function renderOshirase() {
  const section = document.getElementById('oshirase-section');
  const list    = document.getElementById('oshirase-content');
  if (!section || !list) return;

  const items = allEvents
    .filter(ev => ev.is_news && ev.title.startsWith('お知らせ：'))
    .sort((a, b) => b.date.localeCompare(a.date));

  list.innerHTML = '';

  if (items.length === 0) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  items.forEach(ev => {
    const li = document.createElement('li');
    li.className = 'oshirase-item';

    const [, m, d] = ev.date.split('-');
    const dateEl = document.createElement('span');
    dateEl.className = 'oshirase-date';
    dateEl.textContent = `${parseInt(m)}月${parseInt(d)}日`;

    const titleEl = document.createElement('p');
    titleEl.className = 'oshirase-title';
    titleEl.textContent = ev.title.replace(/^お知らせ[：:]/, '').trim();

    li.appendChild(dateEl);
    li.appendChild(titleEl);

    if (ev.comment) {
      const body = document.createElement('p');
      body.className = 'oshirase-body';
      body.textContent = ev.comment;
      li.appendChild(body);
    }

    list.appendChild(li);
  });
}

// ニュースは1ページ5件ずつ表示し、6件目以降は次のページに回す
// （2026-11-03に10件で導入、2026-12-18 ユーザー希望で5件に変更）
const NEWS_PER_PAGE = 5;
const newsPageState = { all: 1, masuda: 1, hamada: 1, tsuwano: 1, shintenpo: 1 };
let newsListsCache = { all: [], masuda: [], hamada: [], tsuwano: [], shintenpo: [] };

function fillNewsPanel(areaKey, listEl, emptyMsg) {
  const items = newsListsCache[areaKey] || [];
  listEl.innerHTML = '';
  if (items.length === 0) {
    if (emptyMsg) listEl.innerHTML = `<p class="empty-msg">${emptyMsg}</p>`;
    return;
  }
  const totalPages = Math.ceil(items.length / NEWS_PER_PAGE);
  let page = newsPageState[areaKey] || 1;
  if (page > totalPages) page = totalPages;
  if (page < 1) page = 1;
  newsPageState[areaKey] = page;
  items.slice((page - 1) * NEWS_PER_PAGE, page * NEWS_PER_PAGE)
    .forEach(ev => listEl.appendChild(buildNewsCard(ev)));
  if (totalPages > 1) listEl.appendChild(buildNewsPager(areaKey, page, totalPages));
}

function buildNewsPager(areaKey, page, totalPages) {
  const pager = document.createElement('div');
  pager.className = 'news-pager';
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'news-pager-btn';
  prev.textContent = '前へ';
  prev.disabled = page <= 1;
  prev.addEventListener('click', () => setNewsPage(areaKey, page - 1));
  const label = document.createElement('span');
  label.className = 'news-pager-label';
  label.textContent = `${page} / ${totalPages}`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'news-pager-btn';
  next.textContent = '次へ';
  next.disabled = page >= totalPages;
  next.addEventListener('click', () => setNewsPage(areaKey, page + 1));
  pager.appendChild(prev);
  pager.appendChild(label);
  pager.appendChild(next);
  return pager;
}

function setNewsPage(areaKey, page) {
  newsPageState[areaKey] = page;
  const listEl = document.getElementById(`news-${areaKey}-list`);
  if (listEl) fillNewsPanel(areaKey, listEl, '');
  const section = document.getElementById('news-section');
  if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ニュース一覧の先頭に固定する記事（idの先頭8文字）。期間が終わったらここから外す。
// 太皷谷稲成神社の初詣交通規制（2026-12-31〜2027-01-03）
const PINNED_NEWS_IDS = ['4ea54755', '51542449', '12d1dc71', '9a679c41']; // 仁吉（解除時期未定）、新春神楽まとめ、年末年始まとめ（〜2027-01-03）、初詣交通規制

function renderNews() {
  const newsEvs = allEvents.filter(ev => ev.is_news && !ev.title.startsWith('お知らせ：'));

  // 3週間（21日）以内のニュースだけ表示
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 21);
  const cutoffStr = formatDate(cutoff);
  const recent = [...newsEvs]
    .filter(ev => ev.date >= cutoffStr)
    .sort((a, b) => {
      const pinA = PINNED_NEWS_IDS.indexOf(a.id.slice(0, 8));
      const pinB = PINNED_NEWS_IDS.indexOf(b.id.slice(0, 8));
      const rankA = pinA === -1 ? PINNED_NEWS_IDS.length : pinA;
      const rankB = pinB === -1 ? PINNED_NEWS_IDS.length : pinB;
      if (rankA !== rankB) return rankA - rankB;
      return b.date.localeCompare(a.date);
    });

  const masuda   = recent.filter(ev => ev.area !== '津和野' && ev.area !== '浜田市');
  const hamada   = recent.filter(ev => ev.area === '浜田市');
  const tsuwano  = recent.filter(ev => ev.area === '津和野');
  const shintenpo = recent.filter(ev => STORE_KEYWORDS.test(ev.title + (ev.comment || '')));

  // サブタブ「すべて」の件数を更新
  const allBtn = document.querySelector('.sub-tab-btn[data-area="all"]');
  if (allBtn) allBtn.innerHTML = `すべて<span class="sub-tab-note">（${recent.length}件）</span>`;

  // 新店舗タブは該当ニュースがある時だけ表示
  const shintenpoTab = document.getElementById('sub-tab-shintenpo');
  if (shintenpoTab) shintenpoTab.hidden = shintenpo.length === 0;

  const allList       = document.getElementById('news-all-list');
  const masudaList    = document.getElementById('news-masuda-list');
  const hamadaList    = document.getElementById('news-hamada-list');
  const tsuwanoList   = document.getElementById('news-tsuwano-list');
  const shintenpoList = document.getElementById('news-shintenpo-list');

  newsListsCache = { all: recent, masuda, hamada, tsuwano, shintenpo };
  fillNewsPanel('all', allList, 'ニュースはありません。');
  fillNewsPanel('masuda', masudaList, '益田市のニュースはありません。');
  fillNewsPanel('hamada', hamadaList, '浜田市のニュースはありません。');
  fillNewsPanel('tsuwano', tsuwanoList, '津和野町のニュースはありません。');
  fillNewsPanel('shintenpo', shintenpoList, '');
}

// ニュースのシール表記（市名の短い形）
const NEWS_AREA_LABEL = {
  '市街地': '益田', '美都': '益田', '匹見': '益田',
  '浜田市': '浜田', '津和野': '津和野', '吉賀': '吉賀'
};

function buildNewsCard(ev) {
  const card = document.createElement('div');
  card.className = 'news-card';

  // もこもこシール（エリア）
  const seal = document.createElement('div');
  seal.className = 'news-card-seal';
  seal.dataset.label = NEWS_AREA_LABEL[ev.area] || 'その他';
  const sealText = document.createElement('span');
  sealText.className = 'news-card-seal-text';
  sealText.textContent = seal.dataset.label;
  seal.appendChild(sealText);
  card.appendChild(seal);

  // 左カラム（サムネイル）
  const side = document.createElement('div');
  side.className = 'news-card-side';

  // サムネイル（image_url 優先、なければ images[0]）
  const thumbUrl = ev.image_url || (ev.images && ev.images[0]);
  if (thumbUrl) {
    const img = document.createElement('img');
    img.className = 'news-card-img';
    setThumbImg(img, thumbUrl);
    img.alt = ev.title;
    img.loading = 'lazy';
    side.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'news-card-img-placeholder';
    ph.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
    side.appendChild(ph);
  }

  card.appendChild(side);

  const body = document.createElement('div');
  body.className = 'news-card-body';

  // メタ行（日付ピル＋新着＋タグ＋出典）
  const meta = document.createElement('div');
  meta.className = 'news-card-meta';
  const dateEl = document.createElement('span');
  dateEl.className = 'news-card-date';
  // 開催日と混同しないよう「M/Dのニュース」と表示する（2026-11-04 ユーザー指示）
  const dp = ev.date.split('-');
  dateEl.textContent = `${Number(dp[1])}/${Number(dp[2])}のニュース`;
  meta.appendChild(dateEl);
  if (isNewItem(ev)) meta.appendChild(buildNewBadge());
  if (STORE_KEYWORDS.test(ev.title + (ev.comment || ''))) {
    const tag = document.createElement('span');
    tag.className = 'news-card-tag news-card-tag--store';
    tag.textContent = '新店舗情報';
    meta.appendChild(tag);
  }
  if (ev.place) {
    const src = document.createElement('span');
    src.className = 'news-card-source';
    src.textContent = ev.place;
    meta.appendChild(src);
  }
  body.appendChild(meta);

  const titleEl = document.createElement('div');
  titleEl.className = 'news-card-title';
  titleEl.textContent = ev.title;
  body.appendChild(titleEl);

  if (ev.comment) {
    const desc = document.createElement('div');
    desc.className = 'news-card-desc';
    appendCommentText(desc, ev.comment);
    body.appendChild(desc);
  }

  card.appendChild(body);

  card.addEventListener('click', e => {
    if (e.target.tagName === 'A') return;
    openDetailModal(ev.id);
  });
  return card;
}

// ===================================================================
//  日付モーダル
// ===================================================================
function openDayModal(dateStr) {
  const _dp = dateStr.split('-').map(Number);
  const _dow = new Date(_dp[0], _dp[1] - 1, _dp[2]).getDay();
  const _titleEl = document.getElementById('day-modal-title');
  _titleEl.innerHTML = '<span class="num">' + _dp[1] + '</span><span class="unit">月</span><span class="num">' + _dp[2] + '</span><span class="unit">日</span>（' + '日月火水木金土'[_dow] + '）のイベント';
  const _hol = jpHolidayName(dateStr);
  if (_hol) {
    const _s = document.createElement('span');
    _s.className = 'day-holiday-pill';
    _s.textContent = _hol;
    _titleEl.appendChild(_s);
  }

  const evs   = allEvents.filter(ev => {
    if (ev.is_news) return false;
    return occursOnDate(ev, dateStr);
  });
  // その日だけのイベントを上に、期間の長いものほど下に並べる（2026-11-16 ユーザー希望）
  const spanDays = ev => {
    const s = new Date(ev.date + 'T00:00:00').getTime();
    const e = new Date((ev.end_date || ev.date) + 'T00:00:00').getTime();
    return Math.round((e - s) / 86400000);
  };
  evs.sort((a, b) => spanDays(a) - spanDays(b));
  dayModalEvs = evs;
  dayTown = 'all';
  setupDayFilterUI();
  renderDayRows();

  // スクロールヒント
  const hint = document.getElementById('day-scroll-hint');
  const modalContent = document.querySelector('#day-modal .modal-content');
  hint.hidden = true;
  if (evs.length > 1) {
    requestAnimationFrame(() => {
      if (modalContent.scrollHeight > modalContent.clientHeight) {
        hint.hidden = false;
      }
    });
  }
  modalContent.addEventListener('scroll', function onScroll() {
    const nearBottom = modalContent.scrollTop + modalContent.clientHeight >= modalContent.scrollHeight - 40;
    hint.hidden = nearBottom;
    if (nearBottom) modalContent.removeEventListener('scroll', onScroll);
  }, { passive: true });

  document.getElementById('day-modal').hidden = false;
  document.body.classList.add('modal-open');
}

function buildDayEventRow(ev) {
  const row = document.createElement('div');
  row.className = 'day-event-row';

  const imgs = getImages(ev);
  if (imgs.length > 0) {
    const imgWrap = document.createElement('div');
    imgWrap.className = 'day-event-thumb-wrap';
    const img = document.createElement('img');
    img.className = 'day-event-thumb';
    setThumbImg(img, imgs[0]);
    img.alt = ev.title;
    img.loading = 'lazy';
    imgWrap.appendChild(img);
    const hint = document.createElement('span');
    hint.className = 'day-event-thumb-hint';
    hint.textContent = 'タップして詳細を見る';
    imgWrap.appendChild(hint);
    row.appendChild(imgWrap);
  }

  const info = document.createElement('div');
  info.className = 'day-event-info';

  const title = document.createElement('div');
  title.className = 'day-event-title';
  title.textContent = ev.title;
  info.appendChild(title);

  if (ev.place) {
    const place = document.createElement('div');
    place.className = 'day-event-place';
    place.textContent = `【場所】${ev.place}`;
    info.appendChild(place);
  }

  row.appendChild(info);
  row.addEventListener('click', () => {
    // 日付一覧は閉じずに詳細を重ねる。×を押すと一覧に戻る（2026-12-10 ユーザー希望）
    openDetailModal(ev.id);
  });
  return row;
}


// どれか1つでもモーダルが開いている間は背景スクロールを止める
function syncModalOpen() {
  const anyOpen = ['day-modal', 'detail-modal', 'agenda-modal', 'gallery-modal', 'saved-modal']
    .some(id => !document.getElementById(id).hidden);
  document.body.classList.toggle('modal-open', anyOpen);
}

function closeDayModal() {
  document.getElementById('day-modal').hidden = true;
  syncModalOpen();
}

// ===================================================================
//  詳細モーダル
// ===================================================================
async function openDetailModal(id) {
  let ev = allEvents.find(e => e.id === id);
  if (!ev) {
    const { data } = await supabaseClient.from('events').select('*').eq('id', id).single();
    ev = data;
  }
  if (!ev) return;

  const modal = document.getElementById('detail-modal');
  const body  = document.getElementById('detail-body');
  body.innerHTML = '';

  const imgs = getImages(ev);

  // 画像ギャラリー（タップで拡大）
  if (imgs.length > 0) {
    const gallery = document.createElement('div');
    gallery.className = 'detail-gallery';
    imgs.forEach((src, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'detail-img-wrap';
      const img = document.createElement('img');
      img.src = src;
      img.alt = `${ev.title} 画像${idx + 1}`;
      img.loading = 'lazy';
      wrap.appendChild(img);
      const hint = document.createElement('span');
      hint.className = 'detail-img-hint';
      hint.textContent = 'タップして拡大';
      wrap.appendChild(hint);
      wrap.addEventListener('click', () => openLightbox(imgs, idx));
      gallery.appendChild(wrap);
    });
    body.appendChild(gallery);
  }

  // タイトル
  const titleEl = document.createElement('h2');
  titleEl.className = 'detail-title';
  titleEl.textContent = ev.title;

  // タイトルの横にアイコン列（カレンダー追加・ブックマーク保存）
  const titleRow = document.createElement('div');
  titleRow.className = 'detail-title-row';
  titleRow.appendChild(titleEl);
  body.appendChild(titleRow);

  // メタ
  const meta = document.createElement('div');
  meta.className = 'detail-meta';

  // ニュース: 報道日は薄いグレーで小さく別表示し、本文の「日時：」から開催日を表示する（2026-11-04 ユーザー指示）
  if (ev.is_news) {
    const rep = document.createElement('div');
    rep.className = 'detail-reported';
    rep.textContent = `報道日 ${formatDateJa(ev.date)}`;
    body.appendChild(rep);
  }
  const eventDates = ev.is_news ? extractEventDates(ev.comment) : [];
  const rows = [
    ev.is_news
      ? (eventDates.length ? ['開催日', eventDates.join('／')] : null)
      : ['日時', ev.end_date && ev.end_date !== ev.date
        ? `${formatDateJa(ev.date)}〜${formatDateJa(ev.end_date)}`
        : formatDateJa(ev.date)],
    ev.place ? [ev.is_news ? '出典' : '場所', ev.place] : null,
    ev.area  ? ['エリア', ev.area] : null,
  ].filter(Boolean);

  rows.forEach(([label, val]) => {
    const row = document.createElement('div');
    row.className = 'detail-meta-row';
    row.innerHTML = `<span class="detail-meta-label">${label}</span><span>${esc(val)}</span>`;
    meta.appendChild(row);
  });
  body.appendChild(meta);

  // コメント（一文ごとに改行し、文の間を空けて読みやすくする）
  if (ev.comment) {
    const commentEl = document.createElement('div');
    commentEl.className = 'detail-comment';
    splitSentences(ev.comment).forEach(s => {
      const p = document.createElement('p');
      p.className = 'detail-sentence';
      appendCommentText(p, s);
      commentEl.appendChild(p);
    });
    body.appendChild(commentEl);
  }

  body.appendChild(buildDetailActions(ev));

  // 関連リンク（予約・申込ボタン）
  if (ev.link) {
    const linkEl = document.createElement('a');
    linkEl.className = 'detail-link';
    linkEl.href = ev.link;
    linkEl.target = '_blank';
    linkEl.rel = 'noopener noreferrer';
    linkEl.textContent = /peatix|reserve|yoyaku|申込|予約/.test(ev.link + (ev.comment||'')) ? '予約・申込はこちら' : '詳しくはこちら →';
    body.appendChild(linkEl);
  }

  // 共有ボタン（記事への直リンクを共有／コピーする）
  const shareBtn = document.createElement('button');
  shareBtn.className = 'detail-share-btn';
  shareBtn.textContent = '共有する';
  shareBtn.addEventListener('click', () => shareEvent(ev));
  body.appendChild(shareBtn);

  // 個別ページへのリンク（静的ページ版）
  const pageLink = document.createElement('a');
  pageLink.className = 'detail-page-link';
  pageLink.href = `${ev.is_news ? 'news' : 'event'}/${ev.date}-${ev.id.slice(0, 8)}.html`;
  pageLink.textContent = 'ページで見る';
  body.appendChild(pageLink);

  // 管理ボタン（ログイン中のみ）
  const sess = await supabaseClient.auth.getSession();
  if (sess?.data?.session) {
    const adminBtns = document.createElement('div');
    adminBtns.className = 'detail-admin-btns';

    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-outline btn-sm';
    editBtn.textContent = '編集';
    editBtn.addEventListener('click', () => {
      closeDetailModal();
      if (typeof openEventForm === 'function') openEventForm(ev);
    });
    adminBtns.appendChild(editBtn);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = '削除';
    delBtn.addEventListener('click', async () => {
      if (!confirm(`「${ev.title}」を削除しますか？`)) return;
      if (typeof deleteEvent === 'function') await deleteEvent(ev.id);
      closeDetailModal();
    });
    adminBtns.appendChild(delBtn);

    const postedBtn = document.createElement('button');
    postedBtn.className = 'btn btn-ghost btn-sm';
    postedBtn.textContent = ev.posted ? '掲載済み ✓' : 'ストーリー掲載済みにする';
    postedBtn.addEventListener('click', async () => {
      if (typeof togglePosted === 'function') await togglePosted(ev.id, !ev.posted);
      closeDetailModal();
    });
    adminBtns.appendChild(postedBtn);

    body.appendChild(adminBtns);
  }

  modal.hidden = false;
  document.body.classList.add('modal-open');
}


// ===================================================================
//  詳細アイコン（カレンダー追加／ブックマーク）
// ===================================================================
const SAVED_KEY = 'masuda-saved-events';

// 保存形式: [{id,title,date,end_date,place,area,is_news,saved_at}]
// 旧形式（ID文字列の配列）も読めるよう、文字列は {id} に正規化する
function getSavedEvents() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .map(x => (typeof x === 'string' ? { id: x } : x))
      .filter(x => x && x.id);
  } catch (e) { return []; }
}
function isSavedEvent(id) { return getSavedEvents().some(x => x.id === id); }
function setSavedEvent(ev, on) {
  const id = typeof ev === 'string' ? ev : ev.id;
  const list = getSavedEvents().filter(x => x.id !== id);
  if (on) {
    const entry = { id, saved_at: new Date().toISOString() };
    if (typeof ev === 'object' && ev) {
      entry.title = ev.title || '';
      entry.date = ev.date || '';
      entry.end_date = ev.end_date || '';
      entry.place = ev.place || '';
      entry.area = ev.area || '';
      entry.is_news = !!ev.is_news;
    }
    list.push(entry);
  }
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch (e) {}
}

// 保存済み一覧（旧形式IDだけの保存は読み込み済みイベントから補って保存し直す）
function getSavedListEnriched() {
  let list = getSavedEvents();
  let backfilled = false;
  list = list.map(entry => {
    if (entry.title) return entry;
    const ev = allEvents.find(e => e.id === entry.id);
    if (!ev) return entry;
    backfilled = true;
    return {
      ...entry,
      title: ev.title || '', date: ev.date || '', end_date: ev.end_date || '',
      place: ev.place || '', area: ev.area || '', is_news: !!ev.is_news,
    };
  });
  if (backfilled) {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch (e) {}
  }
  list.sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')));
  return list;
}

// ブックマーク1件分の行（押したら詳細、「外す」ボタン付き）
function buildSavedRow(entry, onRemoved) {
  const row = document.createElement('div');
  row.className = 'saved-row';

  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'saved-main';
  const title = document.createElement('span');
  title.className = 'saved-title';
  title.textContent = entry.title || '（タイトル未取得のイベント）';
  main.appendChild(title);
  const metaParts = [];
  if (entry.date) {
    metaParts.push(entry.end_date && entry.end_date !== entry.date
      ? `${formatDateJa(entry.date)}〜${formatDateJa(entry.end_date)}`
      : formatDateJa(entry.date));
  }
  if (entry.place) metaParts.push(entry.place);
  if (metaParts.length) {
    const meta = document.createElement('span');
    meta.className = 'saved-meta';
    meta.textContent = metaParts.join('　');
    main.appendChild(meta);
  }
  main.addEventListener('click', () => openDetailModal(entry.id));
  row.appendChild(main);

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'saved-del';
  del.textContent = '外す';
  del.setAttribute('aria-label', `${entry.title || 'イベント'}のブックマークを外す`);
  del.addEventListener('click', () => {
    setSavedEvent(entry.id, false);
    renderSavedTop();
    if (onRemoved) onRemoved();
    showToast('ブックマークを外しました');
  });
  row.appendChild(del);
  return row;
}

// トップのブックマーク欄（カレンダーの下、保存がある時だけ表示）
function renderSavedTop() {
  const section = document.getElementById('section-saved');
  if (!section) return;
  const list = getSavedListEnriched();
  section.hidden = list.length === 0;
  if (list.length === 0) return;
  document.getElementById('saved-top-count').textContent = `${list.length}件`;
  const wrap = document.getElementById('saved-top-list');
  wrap.innerHTML = '';
  list.forEach(entry => wrap.appendChild(buildSavedRow(entry)));
}

// ブックマーク一覧モーダル（ハンバーガーメニュー／フッターから開く）
function openSavedModal() {
  const body = document.getElementById('saved-body');
  body.innerHTML = '';
  const list = getSavedListEnriched();

  const note = document.createElement('p');
  note.className = 'saved-note';
  note.textContent = 'この端末のブラウザに保存されています。押すと詳細が開きます。';
  body.appendChild(note);

  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'saved-empty';
    empty.textContent = 'まだブックマークがありません。';
    body.appendChild(empty);
  } else {
    const wrap = document.createElement('div');
    wrap.className = 'saved-list';
    list.forEach(entry => wrap.appendChild(buildSavedRow(entry, openSavedModal)));
    body.appendChild(wrap);
  }

  document.getElementById('saved-modal').hidden = false;
  document.body.classList.add('modal-open');
}

function closeSavedModal() {
  document.getElementById('saved-modal').hidden = true;
  syncModalOpen();
}

// 説明文から時刻（開始〜終了）を抜き出す。取れなければ null（終日扱い）
function extractTimeRange(comment) {
  if (!comment) return null;
  const t = String(comment).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const range = t.match(/(\d{1,2})[:：時](\d{2})?\s*(?:分)?\s*[〜~\-–—]\s*(\d{1,2})[:：時](\d{2})?/);
  const single = t.match(/(?:開演|開始|スタート)?\s*(\d{1,2})[:：](\d{2})/) || t.match(/(\d{1,2})時(\d{2})?分?\s*(?:開演|開始|スタート|から)/);
  const m = range || single;
  if (!m) return null;
  const sh = +m[1], sm = +(m[2] || 0);
  if (sh > 23 || sm > 59) return null;
  let eh = range ? +m[3] : sh + 2;
  let em = range ? +(m[4] || 0) : sm;
  if (eh > 24 || em > 59 || eh * 60 + em <= sh * 60 + sm) { eh = sh + 2; em = sm; }
  if (eh >= 24) { eh = 23; em = 59; }
  return { sh, sm, eh, em };
}

function pad2(n) { return String(n).padStart(2, '0'); }
// JSTの日時をUTC表記（YYYYMMDDTHHMMSSZ）に変換
function toUtcStamp(dateStr, h, m) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, h - 9, m, 0));
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(dt.getUTCHours())}${pad2(dt.getUTCMinutes())}00Z`;
}
function toDateStamp(dateStr, addDays = 0) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + addDays));
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}`;
}

// カレンダー登録用の開始・終了（終日 or 時刻付き）を決める
function calendarRange(ev) {
  const end = ev.end_date && ev.end_date !== ev.date ? ev.end_date : null;
  const time = end ? null : extractTimeRange(ev.comment);
  if (time) {
    return { allDay: false, start: toUtcStamp(ev.date, time.sh, time.sm), end: toUtcStamp(ev.date, time.eh, time.em) };
  }
  return { allDay: true, start: toDateStamp(ev.date), end: toDateStamp(end || ev.date, 1) };
}

function calendarDetails(ev) {
  const url = `${location.origin}${location.pathname}?e=${ev.id}`;
  return [ev.comment || '', ev.link ? `公式: ${ev.link}` : '', url].filter(Boolean).join('\n');
}

function openGoogleCalendar(ev) {
  const r = calendarRange(ev);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates: `${r.start}/${r.end}`,
    details: calendarDetails(ev),
    location: ev.place || '',
  });
  window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, '_blank', 'noopener');
}

function downloadIcs(ev) {
  const r = calendarRange(ev);
  const escIcs = v => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//masuda-event.com//event//JA',
    'BEGIN:VEVENT',
    `UID:${ev.id}@masuda-event.com`,
    `DTSTAMP:${toUtcStamp(new Date().toISOString().slice(0, 10), new Date().getHours(), new Date().getMinutes())}`,
    r.allDay ? `DTSTART;VALUE=DATE:${r.start}` : `DTSTART:${r.start}`,
    r.allDay ? `DTEND;VALUE=DATE:${r.end}` : `DTEND:${r.end}`,
    `SUMMARY:${escIcs(ev.title)}`,
    ev.place ? `LOCATION:${escIcs(ev.place)}` : '',
    `DESCRIPTION:${escIcs(calendarDetails(ev))}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ev.date}-${ev.title.replace(/[\\/:*?"<>|]/g, '')}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const ICON_CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="19"/><line x1="9" y1="16" x2="15" y2="16"/></svg>';
const ICON_BOOKMARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';

function buildDetailActions(ev) {
  const wrap = document.createElement('div');
  wrap.className = 'detail-actions';

  const calBtn = document.createElement('button');
  calBtn.type = 'button';
  calBtn.className = 'detail-icon-btn';
  calBtn.setAttribute('aria-label', 'カレンダーに追加');
  calBtn.setAttribute('aria-expanded', 'false');
  calBtn.innerHTML = ICON_CAL + '<span>カレンダー</span>';

  const menu = document.createElement('div');
  menu.className = 'detail-cal-menu';
  menu.hidden = true;
  const gItem = document.createElement('button');
  gItem.type = 'button'; gItem.className = 'detail-cal-item';
  gItem.innerHTML = ICON_CAL + '<span>Google カレンダー</span>';
  gItem.addEventListener('click', () => { menu.hidden = true; calBtn.setAttribute('aria-expanded', 'false'); openGoogleCalendar(ev); });
  const iItem = document.createElement('button');
  iItem.type = 'button'; iItem.className = 'detail-cal-item';
  iItem.innerHTML = ICON_CAL + '<span>端末カレンダー（.ics）</span>';
  iItem.addEventListener('click', () => { menu.hidden = true; calBtn.setAttribute('aria-expanded', 'false'); downloadIcs(ev); });
  menu.appendChild(gItem);
  menu.appendChild(iItem);

  calBtn.addEventListener('click', e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    calBtn.setAttribute('aria-expanded', String(!menu.hidden));
  });
  menu.addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', () => {
    if (!menu.hidden && document.body.contains(menu)) {
      menu.hidden = true;
      calBtn.setAttribute('aria-expanded', 'false');
    }
  });

  const bmBtn = document.createElement('button');
  bmBtn.type = 'button';
  bmBtn.className = 'detail-icon-btn';
  bmBtn.setAttribute('aria-label', 'ブックマーク');
  bmBtn.innerHTML = ICON_BOOKMARK + '<span>保存</span>';

  function refreshSaved() {
    const on = isSavedEvent(ev.id);
    bmBtn.classList.toggle('on', on);
    bmBtn.setAttribute('aria-pressed', String(on));
  }
  bmBtn.addEventListener('click', () => {
    const on = !isSavedEvent(ev.id);
    setSavedEvent(ev, on);
    refreshSaved();
    renderSavedTop();
    showToast(on
      ? 'ブックマークしました。メニューの「ブックマークしたイベント」から見られます'
      : 'ブックマークを外しました');
  });
  refreshSaved();

  wrap.appendChild(calBtn);
  wrap.appendChild(bmBtn);
  wrap.appendChild(menu);
  return wrap;
}

function shareEvent(ev) {
  const url = `${location.origin}${location.pathname}?e=${ev.id}`;
  if (navigator.share) {
    navigator.share({ title: ev.title, text: ev.title, url }).catch(() => {});
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(url)
      .then(() => showToast('リンクをコピーしました'))
      .catch(() => showToast('コピーできませんでした', 'error'));
  } else {
    showToast('このブラウザでは共有できません', 'error');
  }
}

function closeDetailModal() {
  document.getElementById('detail-modal').hidden = true;
  syncModalOpen();
}

// ===================================================================
//  ライトボックス（複数画像対応）
// ===================================================================
function openLightbox(imgs, startIdx) {
  const lb = document.getElementById('lightbox');
  const container = document.getElementById('lightbox-imgs');
  container.innerHTML = '';
  imgs.forEach(src => {
    const img = document.createElement('img');
    img.src = src;
    img.loading = 'lazy';
    container.appendChild(img);
  });
  lb.hidden = false;
  setTimeout(() => {
    const imgEls = container.querySelectorAll('img');
    if (imgEls[startIdx]) imgEls[startIdx].scrollIntoView({ behavior: 'instant', inline: 'start' });
  }, 0);
}

// ===================================================================
//  トースト
// ===================================================================
let _toastTimer;
function showToast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast toast--${type} toast-${type}`;
  el.hidden = false;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  el.onclick = () => { clearTimeout(_toastTimer); el.hidden = true; };
}

// ===================================================================
//  サブタブ切り替え（ニュース）
// ===================================================================
const NEWS_EMPTY_MSG = {
  all: 'ニュースはありません。',
  masuda: '益田市のニュースはありません。',
  hamada: '浜田市のニュースはありません。',
  tsuwano: '津和野町のニュースはありません。',
  shintenpo: '',
};

function switchSubTab(areaName) {
  document.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.area === areaName);
  });
  document.querySelectorAll('.sub-tab-panel').forEach(panel => {
    panel.hidden = panel.id !== `news-${areaName}-list`;
  });
  // エリアを切り替えたら1ページ目に戻す（2026-12-18 ユーザー希望）
  newsPageState[areaName] = 1;
  const listEl = document.getElementById(`news-${areaName}-list`);
  if (listEl) fillNewsPanel(areaName, listEl, NEWS_EMPTY_MSG[areaName] ?? '');
}

// ===================================================================
//  アジェンダ（テキストカレンダー）
// ===================================================================
function openAgendaModal() {
  renderAgenda();
  document.getElementById('agenda-modal').hidden = false;
  document.body.classList.add('modal-open');
}

function closeAgendaModal() {
  document.getElementById('agenda-modal').hidden = true;
  syncModalOpen();
}

function renderAgenda() {
  const container = document.getElementById('agenda-body');
  container.innerHTML = '';

  const today = todayStr();
  const evs = allEvents.filter(ev => !ev.is_news && ev.date >= today);

  if (evs.length === 0) {
    container.innerHTML = '<p class="empty-msg">登録されているイベントはありません。</p>';
    return;
  }

  const byDate = {};
  evs.forEach(ev => {
    (byDate[ev.date] = byDate[ev.date] || []).push(ev);
  });

  Object.entries(byDate).sort().forEach(([date, events]) => {
    const d = new Date(date + 'T00:00:00');
    const group = document.createElement('div');
    group.className = 'agenda-group';

    const header = document.createElement('div');
    header.className = 'agenda-date-header';
    header.innerHTML = `
      <span class="agenda-date-label">${d.getFullYear()}年</span>
      <span class="agenda-date-num">${d.getMonth() + 1}/${d.getDate()}</span>
      <span class="agenda-date-dow">（${DAY_NAMES[d.getDay()]}）</span>
    `;
    group.appendChild(header);

    events.forEach(ev => {
      const row = document.createElement('div');
      row.className = 'agenda-event-row';
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');

      const marker = document.createElement('div');
      marker.className = 'agenda-event-marker';
      row.appendChild(marker);

      const info = document.createElement('div');
      info.className = 'agenda-event-info';

      const title = document.createElement('div');
      title.className = 'agenda-event-title';
      title.textContent = ev.title;
      info.appendChild(title);

      if (ev.place) {
        const place = document.createElement('div');
        place.className = 'agenda-event-place';
        place.textContent = ev.place;
        info.appendChild(place);
      }

      row.appendChild(info);

      const arrow = document.createElement('span');
      arrow.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>`;
      arrow.style.color = 'var(--color-text-light)';
      arrow.style.flexShrink = '0';
      row.appendChild(arrow);

      row.addEventListener('click', () => { openDetailModal(ev.id); });
      row.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailModal(ev.id); }
      });

      group.appendChild(row);
    });

    container.appendChild(group);
  });
}

// ===================================================================
//  イベント一覧（画像）
// ===================================================================
function openGalleryModal() {
  renderGallery();
  document.getElementById('gallery-modal').hidden = false;
  document.body.classList.add('modal-open');
}

function closeGalleryModal() {
  document.getElementById('gallery-modal').hidden = true;
  syncModalOpen();
}

function galleryDateLabel(ev) {
  const f = ds => {
    const p = ds.split('-').map(Number);
    const dow = '日月火水木金土'[new Date(p[0], p[1] - 1, p[2]).getDay()];
    return '<span class="num">' + p[1] + '</span><span class="unit">月</span><span class="num">' + p[2] + '</span><span class="unit">日</span>（' + dow + '）';
  };
  if (ev.end_date && ev.end_date !== ev.date) {
    const s = ev.date.split('-').map(Number), e = ev.end_date.split('-').map(Number);
    if (s[0] === e[0] && s[1] === e[1]) {
      const dow2 = '日月火水木金土'[new Date(e[0], e[1] - 1, e[2]).getDay()];
      return f(ev.date) + '〜<span class="num">' + e[2] + '</span><span class="unit">日</span>（' + dow2 + '）';
    }
    return f(ev.date) + '〜' + f(ev.end_date);
  }
  return f(ev.date);
}

function renderGallery() {
  const container = document.getElementById('gallery-body');
  container.innerHTML = '';
  const today = todayStr();
  const evs = allEvents
    .filter(ev => !ev.is_news && (ev.end_date || ev.date) >= today)
    .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  if (evs.length === 0) {
    container.innerHTML = '<p class="empty-msg">登録されているイベントはありません。</p>';
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'gallery-grid';
  evs.forEach(ev => {
    const card = document.createElement('div');
    card.className = 'gallery-card';
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    const img = ev.images && ev.images.length ? ev.images[0] : ev.image_url;
    if (img) {
      const im = document.createElement('img');
      im.className = 'gallery-img';
      im.src = img;
      im.alt = ev.title;
      im.loading = 'lazy';
      card.appendChild(im);
    } else {
      const ph = document.createElement('div');
      ph.className = 'gallery-noimg';
      ph.textContent = '画像なし';
      card.appendChild(ph);
    }
    const chip = document.createElement('span');
    chip.className = 'gallery-area';
    chip.textContent = townOf(ev);
    card.appendChild(chip);
    const title = document.createElement('div');
    title.className = 'gallery-title';
    title.textContent = ev.title;
    card.appendChild(title);
    const date = document.createElement('div');
    date.className = 'gallery-date';
    date.innerHTML = galleryDateLabel(ev);
    card.appendChild(date);
    card.addEventListener('click', () => { openDetailModal(ev.id); });
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailModal(ev.id); }
    });
    grid.appendChild(card);
  });
  container.appendChild(grid);
}

// ===================================================================
//  モーダル・ドロワー・タブ リスナーセットアップ
// ===================================================================
function setupModalListeners() {
  // ハンバーガー & ドロワー
  const hamburger    = document.getElementById('hamburger-btn');
  const drawer       = document.getElementById('nav-drawer');
  const drawerOverlay = document.getElementById('drawer-overlay');
  const drawerClose  = document.getElementById('drawer-close');

  function openDrawer() {
    drawer.hidden = false;
    drawerOverlay.hidden = false;
    hamburger.setAttribute('aria-expanded', 'true');
    document.body.classList.add('modal-open');
  }
  function closeDrawer() {
    drawer.hidden = true;
    drawerOverlay.hidden = true;
    hamburger.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('modal-open');
  }

  hamburger.addEventListener('click', openDrawer);
  drawerClose.addEventListener('click', closeDrawer);
  drawerOverlay.addEventListener('click', closeDrawer);

  drawer.querySelectorAll('.drawer-item').forEach(btn => {
    btn.addEventListener('click', e => {
      // 押した感触（ポチッ）を一瞬見せてから動作する
      btn.classList.add('is-pressed');
      if (!btn.dataset.action && btn.tagName === 'A') {
        // 温泉まとめ（リンク）は、押し感を見せてから遷移する
        e.preventDefault();
        setTimeout(() => { window.location.href = btn.href; }, 140);
        return;
      }
      setTimeout(() => {
        btn.classList.remove('is-pressed');
        closeDrawer();
        if (btn.dataset.action === 'agenda') {
          openAgendaModal();
        } else if (btn.dataset.action === 'saved') {
          openSavedModal();
        } else if (btn.dataset.action === 'gallery') {
          openGalleryModal();
        } else if (btn.dataset.action === 'map') {
          openMapModal();
        } else if (btn.dataset.action === 'news-scroll') {
          switchSubTab(btn.dataset.area);
          setTimeout(() => {
            document.getElementById('news-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 100);
        }
      }, 140);
    });
  });

  // サブタブ切り替え
  document.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchSubTab(btn.dataset.area));
  });

  // アジェンダモーダル
  document.getElementById('agenda-modal-close').addEventListener('click', closeAgendaModal);
  document.getElementById('agenda-modal-overlay').addEventListener('click', closeAgendaModal);
  document.getElementById('gallery-modal-close').addEventListener('click', closeGalleryModal);
  document.getElementById('gallery-modal-overlay').addEventListener('click', closeGalleryModal);

  // 日付モーダル
  document.getElementById('day-modal-close').addEventListener('click', closeDayModal);
  document.getElementById('day-modal').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeDayModal();
  });

  // ブックマーク一覧（フッターのリンク含む）
  document.getElementById('saved-modal-close').addEventListener('click', closeSavedModal);
  document.getElementById('saved-modal-overlay').addEventListener('click', closeSavedModal);
  document.querySelectorAll('.js-saved-open').forEach(el => {
    el.addEventListener('click', openSavedModal);
  });

  // 詳細モーダル
  document.getElementById('detail-modal-close').addEventListener('click', closeDetailModal);
  document.getElementById('detail-modal').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeDetailModal();
  });

  // ライトボックス
  document.getElementById('lightbox-close').addEventListener('click', () => {
    document.getElementById('lightbox').hidden = true;
  });
  document.getElementById('lightbox').addEventListener('click', e => {
    if (e.target === e.currentTarget) e.currentTarget.hidden = true;
  });

  // ESC キー
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!drawer.hidden) { closeDrawer(); return; }
    if (!document.getElementById('lightbox').hidden) {
      document.getElementById('lightbox').hidden = true;
      return;
    }
    if (!document.getElementById('detail-modal').hidden) { closeDetailModal(); return; }
    if (!document.getElementById('saved-modal').hidden) { closeSavedModal(); return; }
    if (!document.getElementById('day-modal').hidden) { closeDayModal(); return; }
    if (!document.getElementById('agenda-modal').hidden) { closeAgendaModal(); return; }
    if (!document.getElementById('gallery-modal').hidden) { closeGalleryModal(); return; }
  });
}

// ===================================================================
//  全体リフレッシュ（admin.js から呼ぶ）
// ===================================================================
async function refreshAll() {
  await loadEvents();
}

// ===================================================================
//  ボトムタブバー
// ===================================================================
(function () {
  const tabs = document.querySelectorAll('.bottom-tab-item');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetId = tab.dataset.target;
      const target = document.getElementById(targetId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
    });
  });

  // スクロール位置に応じてアクティブタブを切り替え
  const sections = [
    { id: 'section-calendar', tab: document.querySelector('[data-target="section-calendar"]') },
    { id: 'section-events',   tab: document.querySelector('[data-target="section-events"]') },
    { id: 'news-section',     tab: document.querySelector('[data-target="news-section"]') },
  ];

  window.addEventListener('scroll', () => {
    const scrollY = window.scrollY + window.innerHeight / 3;
    let current = sections[0];
    sections.forEach(s => {
      const el = document.getElementById(s.id);
      if (el && el.offsetTop <= scrollY) current = s;
    });
    tabs.forEach(t => t.classList.remove('active'));
    if (current.tab) current.tab.classList.add('active');
  }, { passive: true });
})();


// ===================================================================
//  地図から見つける（ハンバーガーメニュー／日付ごとに切替）
// ===================================================================
const MAP_PIN_SPOTS = [
  ['美濃地屋敷', 34.6500, 132.1013],
  ['レストパーク', 34.5498, 132.0341],
  ['匹見事業所', 34.5647, 132.0254],
  ['サンエイト', 34.6878, 132.0223],
  ['さくらドーム', 34.6652, 131.9936],
  ['ひだまりパーク', 34.6652, 131.9936],
  ['ふれあいホールみと', 34.6652, 131.9936],
  ['ふれあいジム', 34.8571, 132.1433],
  ['三隅中央公園', 34.7838, 131.9569],
  ['石正美術館', 34.7845, 131.9567],
  ['三隅まちづくり', 34.7817, 131.9722],
  ['三隅', 34.7817, 131.9722],
  ['こども美術館', 34.8855, 132.0774],
  ['サンマリン浜田', 34.8874, 132.0586],
  ['いわみ中央', 34.8985, 132.1011],
  ['黒川町', 34.8985, 132.1011],
  ['市民体育館', 34.6859, 131.8551],
  ['万葉公園', 34.6817, 131.8101],
  ['さんさん牧場', 34.6800, 131.8220],
  ['グラントワ', 34.6728, 131.8473],
  ['市役所前', 34.6747, 131.8429],
  ['益田市役所', 34.6747, 131.8429],
  ['文華堂', 34.6785, 131.8432],
  ['高等技術校', 34.7047, 131.8611],
  ['ダイハツ', 34.6851, 131.8477],
  ['大草町', 34.7002, 131.8899],
  ['駅前', 34.6771, 131.8389],
  ['養老館', 34.4666, 131.7733],
  ['殿町', 34.4666, 131.7733],
  ['青原', 34.5787, 131.7951],
  ['柿木', 34.4560, 131.8690],
  ['六日市', 34.3539, 131.9353],
  ['金城', 34.8571, 132.1433],
  ['美都', 34.6652, 131.9936],
  ['匹見', 34.5647, 132.0254],
  ['津和野', 34.4666, 131.7733],
  ['吉賀', 34.3539, 131.9353],
  ['浜田', 34.8991, 132.0797],
  ['江津', 35.011, 132.218],
  ['萩', 34.408, 131.399]
];
const MAP_AREA_CENTER = {
  '市街地': [34.6771, 131.8450],
  '匹見': [34.5647, 132.0254],
  '美都': [34.6652, 131.9936],
  '津和野': [34.4666, 131.7733],
  '吉賀': [34.3539, 131.9353],
  '浜田市': [34.8991, 132.0797],
  '浜田': [34.8991, 132.0797],
  '江津市': [35.011, 132.218],
  '萩市': [34.408, 131.399]
};
function coordForEvent(ev) {
  const text = (ev.place || '') + ' ' + (ev.title || '');
  for (const [kw, la, ln] of MAP_PIN_SPOTS) {
    if (text.includes(kw)) return [la, ln];
  }
  return MAP_AREA_CENTER[ev.area] || null;
}

let evMap = null;
let evMapLayer = null;
let mapDateStr = null;
let mapListenersBound = false;

function mapFmtDate(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function mapParseDate(str) {
  const p = str.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function openMapModal() {
  const modal = document.getElementById('map-modal');
  modal.hidden = false;
  document.body.classList.add('modal-open');
  if (!mapDateStr) mapDateStr = mapFmtDate(new Date());
  if (!mapListenersBound) { bindMapListeners(); mapListenersBound = true; }
  if (!evMap) {
    evMap = L.map('event-map').setView([34.68, 131.95], 9);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18
    }).addTo(evMap);
    evMapLayer = L.layerGroup().addTo(evMap);
  }
  setTimeout(() => { evMap.invalidateSize(); renderMapDay(); }, 80);
}
function closeMapModal() {
  document.getElementById('map-modal').hidden = true;
  document.body.classList.remove('modal-open');
}
function bindMapListeners() {
  document.getElementById('map-modal-close').addEventListener('click', closeMapModal);
  document.getElementById('map-modal-overlay').addEventListener('click', closeMapModal);
  document.getElementById('map-prev-day').addEventListener('click', () => shiftMapDay(-1));
  document.getElementById('map-next-day').addEventListener('click', () => shiftMapDay(1));
  document.getElementById('map-today-btn').addEventListener('click', () => {
    mapDateStr = mapFmtDate(new Date());
    renderMapDay();
  });
  document.getElementById('map-date-input').addEventListener('change', e => {
    if (e.target.value) { mapDateStr = e.target.value; renderMapDay(); }
  });
}
function shiftMapDay(delta) {
  const d = mapParseDate(mapDateStr);
  d.setDate(d.getDate() + delta);
  mapDateStr = mapFmtDate(d);
  renderMapDay();
}
function renderMapDay() {
  const d = mapParseDate(mapDateStr);
  const dow = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  document.getElementById('map-date-label').textContent =
    (d.getMonth() + 1) + '月' + d.getDate() + '日（' + dow + '）';
  document.getElementById('map-date-input').value = mapDateStr;

  const evs = allEvents.filter(ev =>
    !ev.is_news && occursOnDate(ev, mapDateStr)
  );

  evMapLayer.clearLayers();
  const byCoord = {};
  evs.forEach(ev => {
    const c = coordForEvent(ev);
    if (!c) return;
    const key = c.join(',');
    (byCoord[key] = byCoord[key] || []).push(ev);
  });
  Object.entries(byCoord).forEach(([key, group]) => {
    const parts = key.split(',').map(Number);
    group.forEach((ev, i) => {
      let lat = parts[0], lng = parts[1];
      if (group.length > 1) {
        const a = (i / group.length) * Math.PI * 2;
        lat += Math.sin(a) * 0.012;
        lng += Math.cos(a) * 0.012;
      }
      const icon = L.divIcon({
        className: 'map-pin-wrap',
        html: '<div class="map-pin"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 20]
      });
      const marker = L.marker([lat, lng], { icon }).addTo(evMapLayer);
      const period = (ev.end_date && ev.end_date !== ev.date)
        ? ev.date + ' 〜 ' + ev.end_date : ev.date;
      marker.bindPopup(
        '<strong>' + esc(ev.title) + '</strong><br>' + period +
        (ev.place ? '<br>' + esc(ev.place) : '') +
        '<br><a href="#" class="map-popup-link" data-id="' + ev.id + '">詳細を見る</a>' +
        '<br><a href="https://www.google.com/maps/search/?api=1&query=' + lat + ',' + lng + '" target="_blank" rel="noopener">Googleマップで開く</a>'
      );
    });
  });

  const pinLatLngs = [];
  evMapLayer.eachLayer(m => { if (m.getLatLng) pinLatLngs.push(m.getLatLng()); });
  if (pinLatLngs.length > 0) {
    evMap.fitBounds(L.latLngBounds(pinLatLngs).pad(0.25), { maxZoom: 12 });
  } else {
    evMap.setView([34.68, 131.95], 9);
  }

  const list = document.getElementById('map-day-list');
  list.innerHTML = '';
  if (evs.length === 0) {
    list.innerHTML = '<p class="map-empty">この日のイベントはありません。「次の日」で進んでみてください。</p>';
    return;
  }
  const heading = document.createElement('p');
  heading.className = 'map-list-heading';
  heading.textContent = 'この日のイベント（' + evs.length + '件）';
  list.appendChild(heading);
  evs.forEach(ev => {
    const row = document.createElement('button');
    row.className = 'map-day-row';
    row.innerHTML = '<span class="map-day-row-title">' + esc(ev.title) + '</span>' +
      (ev.place ? '<span class="map-day-row-place">' + esc(ev.place) + '</span>' : '');
    row.addEventListener('click', () => { closeMapModal(); openDetailModal(ev.id); });
    list.appendChild(row);
  });
}
document.addEventListener('click', e => {
  const link = e.target.closest ? e.target.closest('.map-popup-link') : null;
  if (link) {
    e.preventDefault();
    closeMapModal();
    openDetailModal(link.dataset.id);
  }
});
