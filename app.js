/* 司法書士 合格ロード — 進捗管理アプリ（localStorage 保存・サーバー不要） */
(() => {
  'use strict';

  const STORAGE_KEY = 'shiho-progress-v1';
  const DEFAULT_DEADLINE = '2027-02-23';

  // ---------- 日付ユーティリティ（すべてローカル日付 YYYY-MM-DD で扱う） ----------
  const pad = (n) => String(n).padStart(2, '0');
  const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => toDateStr(new Date());
  const dayNum = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  };
  const daysBetween = (a, b) => dayNum(b) - dayNum(a);
  const addDays = (s, n) => {
    const [y, m, d] = s.split('-').map(Number);
    return toDateStr(new Date(y, m - 1, d + n));
  };
  const WD = ['日', '月', '火', '水', '木', '金', '土'];
  const fmtDate = (s, withYear = false) => {
    const [y, m, d] = s.split('-').map(Number);
    const wd = WD[new Date(y, m - 1, d).getDay()];
    return `${withYear ? y + '年' : ''}${m}月${d}日（${wd}）`;
  };
  const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n).toLocaleString('ja-JP');
  const $ = (id) => document.getElementById(id);

  // ---------- 状態 ----------
  const freshState = () => ({
    version: 1,
    deadline: DEFAULT_DEADLINE,
    startDate: todayStr(),
    books: [],
    logs: [],
  });

  let state = load();
  let logMode = 'delta';
  let historyFilter = 'all';

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = normalize(JSON.parse(raw));
        if (s) return s;
      }
    } catch (e) { /* 読めなければ新規 */ }
    return freshState();
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('⚠️ 保存できませんでした', 'ブラウザの設定（プライベートモード等）を確認してください');
    }
  }

  // インポート時・読み込み時のデータ検証
  function normalize(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.books) || !Array.isArray(s.logs)) return null;
    const books = s.books
      .filter((b) => b && b.id && b.name && Number(b.total) > 0)
      .map((b) => ({
        id: String(b.id),
        name: String(b.name).slice(0, 60),
        total: Math.floor(Number(b.total)),
        initial: Math.max(0, Math.min(Math.floor(Number(b.initial) || 0), Math.floor(Number(b.total)))),
      }));
    const ids = new Set(books.map((b) => b.id));
    const logs = s.logs
      .filter((l) => l && l.id && ids.has(String(l.bookId)) && isDateStr(l.date) && Number(l.pages) > 0)
      .map((l) => ({
        id: String(l.id),
        bookId: String(l.bookId),
        date: l.date,
        pages: Math.floor(Number(l.pages)),
        createdAt: Number(l.createdAt) || 0,
      }));
    return {
      version: 1,
      deadline: isDateStr(s.deadline) ? s.deadline : DEFAULT_DEADLINE,
      startDate: isDateStr(s.startDate) ? s.startDate : todayStr(),
      books,
      logs,
    };
  }

  // ---------- 計算 ----------
  // beforeDate を指定すると「その日より前のログだけ」で計算（＝その日の開始時点の進捗）
  function bookDone(book, beforeDate) {
    let sum = book.initial;
    for (const l of state.logs) {
      if (l.bookId !== book.id) continue;
      if (beforeDate && l.date >= beforeDate) continue;
      sum += l.pages;
    }
    return Math.min(book.total, sum);
  }

  function compute() {
    const today = todayStr();
    const total = state.books.reduce((a, b) => a + b.total, 0);
    const done = state.books.reduce((a, b) => a + bookDone(b), 0);
    const doneAtStart = state.books.reduce((a, b) => a + bookDone(b, today), 0);
    const remaining = total - done;
    const remainingAtStart = total - doneAtStart;
    const doneToday = done - doneAtStart;

    const daysLeft = daysBetween(today, state.deadline); // 目標日までの残り日数
    const studyDaysInclToday = Math.max(0, daysLeft + 1); // 今日〜目標日（当日含む）
    const studyDaysFromTomorrow = Math.max(0, daysLeft); // 明日〜目標日

    const todayQuota = studyDaysInclToday > 0 ? Math.ceil(remainingAtStart / studyDaysInclToday) : remainingAtStart;
    const todayRemain = Math.max(0, todayQuota - doneToday);
    const tomorrowQuota = studyDaysFromTomorrow > 0 ? Math.ceil(remaining / studyDaysFromTomorrow) : remaining;

    // 予定ペース：開始日〜目標日で直線的に進める想定。昨日までに終わっているべき量と比較。
    const baseline = state.books.reduce((a, b) => a + b.initial, 0);
    const planDays = Math.max(1, daysBetween(state.startDate, state.deadline) + 1);
    const elapsed = Math.min(planDays, Math.max(0, daysBetween(state.startDate, today)));
    const expected = Math.round(baseline + (total - baseline) * (elapsed / planDays));
    const lead = done - expected;

    return {
      today, total, done, remaining, remainingAtStart, doneToday,
      daysLeft, studyDaysInclToday, studyDaysFromTomorrow,
      todayQuota, todayRemain, tomorrowQuota, expected, lead,
      pct: total ? (done / total) * 100 : 0,
      planPct: total ? (expected / total) * 100 : 0,
    };
  }

  // ---------- 描画 ----------
  function render() {
    const c = compute();
    const today = c.today;

    $('todayLabel').textContent = fmtDate(today, true);
    $('deadlineLabel').textContent = fmtDate(state.deadline, true).replace(/（.）/, '');

    // カウントダウン
    if (c.daysLeft >= 0) {
      $('daysLeft').textContent = num(c.daysLeft);
      $('weeksLeft').textContent = c.daysLeft === 0 ? '今日が目標日！ラストスパート' : `約${Math.floor(c.daysLeft / 7)}週と${c.daysLeft % 7}日（今日を含め${c.studyDaysInclToday}日間）`;
    } else {
      $('daysLeft').textContent = '0';
      $('weeksLeft').textContent = `目標日を${-c.daysLeft}日過ぎました。設定から目標日を更新できます`;
    }

    // ノルマ
    const quotaCard = document.querySelector('.quota');
    const hasBooks = state.books.length > 0;
    $('todayUnit').hidden = false;
    if (!hasBooks) {
      $('todayRemain').textContent = '-';
      $('todayHint').textContent = 'まずは下の「参考書を追加」から登録しましょう';
      $('tomorrowQuota').textContent = '-';
      $('todayBar').style.width = '0%';
      quotaCard.classList.remove('done');
      $('quotaTitle').textContent = '今日のノルマ';
    } else if (c.remaining === 0) {
      $('quotaTitle').textContent = '全参考書 1周完了！';
      $('todayRemain').textContent = '0';
      $('todayHint').textContent = '🎉 おめでとう！2周目の参考書を登録して次へ進もう';
      $('tomorrowQuota').textContent = '0';
      $('todayBar').style.width = '100%';
      quotaCard.classList.add('done');
    } else {
      const met = c.todayRemain === 0 && c.todayQuota > 0;
      quotaCard.classList.toggle('done', met);
      $('quotaTitle').textContent = met ? '今日のノルマ達成！' : '今日あと';
      $('todayRemain').textContent = met ? '✓' : num(c.todayRemain);
      $('todayUnit').hidden = met;
      $('todayHint').textContent = met
        ? `今日は ${num(c.doneToday)} ページ進めました（ノルマ ${num(c.todayQuota)}p）`
        : `今日のノルマ ${num(c.todayQuota)} ページ中 ${num(c.doneToday)} ページ完了`;
      $('todayBar').style.width = c.todayQuota ? `${Math.min(100, (c.doneToday / c.todayQuota) * 100)}%` : '0%';
      $('tomorrowQuota').textContent = c.studyDaysFromTomorrow > 0 ? num(c.tomorrowQuota) : '-';
    }

    // 全体進捗
    $('overallPct').textContent = c.pct >= 100 ? '100' : c.pct.toFixed(1);
    $('overallBar').style.width = `${Math.min(100, c.pct)}%`;
    $('planMarker').style.left = `calc(${Math.min(100, c.planPct)}% - 1.5px)`;
    $('planMarker').style.display = hasBooks ? '' : 'none';
    $('overallPages').textContent = `${num(c.done)} / ${num(c.total)} ページ（残り ${num(c.remaining)}）`;

    const badge = $('paceBadge');
    badge.className = 'pace';
    if (!hasBooks) {
      badge.textContent = '参考書を登録しよう';
      $('paceDetail').textContent = '';
    } else if (c.remaining === 0) {
      badge.classList.add('good');
      badge.textContent = '🏆 完走！';
      $('paceDetail').textContent = '';
    } else if (c.lead >= 0) {
      badge.classList.add('good');
      badge.textContent = c.lead > 0 ? `順調！ +${num(c.lead)}ページリード` : '順調！ペース通り';
      $('paceDetail').textContent = `予定では今日の開始時点で ${num(c.expected)} ページ。今のペースなら目標日に間に合います 💪`;
    } else {
      badge.classList.add('warn');
      badge.textContent = `少し遅れ気味（あと${num(-c.lead)}ページで追いつく）`;
      $('paceDetail').textContent = `予定では今日の開始時点で ${num(c.expected)} ページ。焦らず、今日のノルマから取り戻そう 🌱`;
    }

    // 統計
    $('totalPages').textContent = num(state.logs.reduce((a, l) => a + l.pages, 0));
    $('totalDays').textContent = new Set(state.logs.map((l) => l.date)).size;
    renderWeek();

    renderLogForm();
    renderBooks(c);
    renderHistory();
  }

  function renderWeek() {
    const today = todayStr();
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      const p = state.logs.filter((l) => l.date === d).reduce((a, l) => a + l.pages, 0);
      days.push({ d, p });
    }
    const max = Math.max(1, ...days.map((x) => x.p));
    $('weekPages').textContent = num(days.reduce((a, x) => a + x.p, 0));
    $('weekChart').innerHTML = days.map((x) => {
      const [, , dd] = x.d.split('-').map(Number);
      const h = x.p ? Math.max(8, (x.p / max) * 100) : 6;
      const cls = x.d === today ? 'today' : x.p ? '' : 'zero';
      return `<div class="col" title="${fmtDate(x.d)}：${x.p}ページ"><div class="b ${cls}" style="height:${h}%"></div><div class="d">${dd}</div></div>`;
    }).join('');
  }

  function renderLogForm() {
    const sel = $('logBook');
    const prev = sel.value;
    if (!state.books.length) {
      sel.innerHTML = '<option value="">参考書が未登録です</option>';
      sel.disabled = true;
      document.querySelector('.record-btn').disabled = true;
      $('logNote').textContent = '先に「📚 参考書」から参考書を追加してください。';
      return;
    }
    sel.disabled = false;
    document.querySelector('.record-btn').disabled = false;
    sel.innerHTML = state.books.map((b) => {
      const d = bookDone(b);
      return `<option value="${esc(b.id)}">${esc(b.name)}（${d}/${b.total}p${d >= b.total ? '・完了' : ''}）</option>`;
    }).join('');
    if (state.books.some((b) => b.id === prev)) sel.value = prev;
    updateLogNote();
  }

  function updateLogNote() {
    const b = state.books.find((x) => x.id === $('logBook').value);
    if (!b) return;
    const d = bookDone(b);
    $('logNote').textContent = d >= b.total
      ? `「${b.name}」は1周完了しています 🎉`
      : `「${b.name}」の現在地：${d}ページ目まで（残り${b.total - d}ページ）`;
  }

  function renderBooks(c) {
    const list = $('bookList');
    if (!state.books.length) {
      list.innerHTML = `<div class="empty"><span class="em">📖</span>参考書を登録すると、ここに進捗が表示されます。<br>例：民法I（450ページ）、不動産登記法（380ページ）</div>`;
      return;
    }
    const today = c.today;
    list.innerHTML = state.books.map((b) => {
      const d = bookDone(b);
      const rem = b.total - d;
      const remStart = b.total - bookDone(b, today);
      const rec = c.studyDaysInclToday > 0 ? Math.ceil(remStart / c.studyDaysInclToday) : remStart;
      const pct = (d / b.total) * 100;
      const complete = rem === 0;
      return `
        <div class="book ${complete ? 'complete' : ''}" data-id="${esc(b.id)}">
          <div class="book-top">
            <div>
              <div class="book-name">${complete ? '✅ ' : ''}${esc(b.name)}</div>
            </div>
            <div class="book-actions">
              <span class="book-pct">${complete ? '100' : pct.toFixed(1)}%</span>
              <button class="icon-btn" data-act="edit-book" aria-label="編集">編集</button>
              <button class="icon-btn del" data-act="del-book" aria-label="削除">削除</button>
            </div>
          </div>
          <div class="progress"><div class="bar" style="width:${pct}%"></div></div>
          <div class="book-meta">
            <span>現在 <b>${num(d)}</b> / ${num(b.total)}p</span>
            <span>残り <b>${num(rem)}</b>p</span>
            ${complete ? '<span><b>1周完了！</b></span>' : `<span class="rec">1日あたり <b>${num(rec)}</b>p</span>`}
          </div>
        </div>`;
    }).join('');
  }

  function renderHistory() {
    const fsel = $('historyFilter');
    fsel.innerHTML = `<option value="all">すべての参考書</option>` +
      state.books.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    if (historyFilter !== 'all' && !state.books.some((b) => b.id === historyFilter)) historyFilter = 'all';
    fsel.value = historyFilter;

    const logs = state.logs
      .filter((l) => historyFilter === 'all' || l.bookId === historyFilter)
      .slice()
      .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));

    const list = $('historyList');
    if (!logs.length) {
      list.innerHTML = `<div class="empty"><span class="em">🌱</span>まだ記録がありません。<br>最初の1ページを記録しよう！</div>`;
      return;
    }
    const names = Object.fromEntries(state.books.map((b) => [b.id, b.name]));
    let html = '';
    let cur = null;
    for (const l of logs) {
      if (l.date !== cur) {
        cur = l.date;
        const daySum = logs.filter((x) => x.date === cur).reduce((a, x) => a + x.pages, 0);
        html += `<div class="h-day"><span>${fmtDate(cur, true)}${cur === todayStr() ? ' ・今日' : ''}</span><span>計 ${num(daySum)}p</span></div>`;
      }
      html += `
        <div class="h-item" data-id="${esc(l.id)}">
          <span class="h-name">${esc(names[l.bookId] || '(削除済み)')}</span>
          <span class="h-pages">+${num(l.pages)}p</span>
          <button class="icon-btn" data-act="edit-log">修正</button>
          <button class="icon-btn del" data-act="del-log">削除</button>
        </div>`;
    }
    list.innerHTML = html;
  }

  // ---------- モーダル ----------
  let modalSubmit = null;
  function openModal(title, bodyHtml, onSubmit, okLabel = '保存') {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHtml;
    $('modalOk').textContent = okLabel;
    modalSubmit = onSubmit;
    $('modal').hidden = false;
    const first = $('modalBody').querySelector('input, select');
    if (first) setTimeout(() => first.focus(), 30);
  }
  function closeModal() { $('modal').hidden = true; modalSubmit = null; }
  $('modalCancel').addEventListener('click', closeModal);
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal').hidden) closeModal(); });
  $('modalForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (modalSubmit && modalSubmit() !== false) closeModal();
  });

  // ---------- 参考書 ----------
  function bookForm(b = {}) {
    return `
      <label class="field"><span>参考書名</span>
        <input id="fName" maxlength="60" required placeholder="例：民法I" value="${esc(b.name || '')}"></label>
      <label class="field"><span>総ページ数</span>
        <input id="fTotal" type="number" min="1" inputmode="numeric" required placeholder="例：450" value="${b.total || ''}"></label>
      <label class="field"><span>すでに読み終えたページ数（任意）</span>
        <input id="fInitial" type="number" min="0" inputmode="numeric" placeholder="0" value="${b.initial || ''}"></label>`;
  }
  function readBookForm() {
    const name = $('fName').value.trim();
    const total = Math.floor(Number($('fTotal').value));
    const initial = Math.floor(Number($('fInitial').value) || 0);
    if (!name) { alert('参考書名を入力してください'); return null; }
    if (!(total > 0)) { alert('総ページ数は1以上で入力してください'); return null; }
    if (initial < 0 || initial > total) { alert('読み終えたページ数は0〜総ページ数の範囲で入力してください'); return null; }
    return { name, total, initial };
  }

  $('addBookBtn').addEventListener('click', () => {
    openModal('参考書を追加', bookForm(), () => {
      const v = readBookForm();
      if (!v) return false;
      state.books.push({ id: uid(), ...v });
      save(); render();
      toast('📚 追加しました', `「${v.name}」${v.total}ページ`);
    }, '追加');
  });

  $('bookList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.book').dataset.id;
    const b = state.books.find((x) => x.id === id);
    if (!b) return;
    if (btn.dataset.act === 'edit-book') {
      openModal('参考書を編集', bookForm(b), () => {
        const v = readBookForm();
        if (!v) return false;
        Object.assign(b, v);
        save(); render();
      });
    } else if (btn.dataset.act === 'del-book') {
      const n = state.logs.filter((l) => l.bookId === id).length;
      if (!confirm(`「${b.name}」を削除しますか？\nこの参考書の学習記録 ${n} 件も削除されます。`)) return;
      state.books = state.books.filter((x) => x.id !== id);
      state.logs = state.logs.filter((l) => l.bookId !== id);
      save(); render();
    }
  });

  // ---------- 記録 ----------
  $('logDate').value = todayStr();
  $('logDate').max = todayStr();
  $('logBook').addEventListener('change', updateLogNote);
  $('logModeSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    logMode = btn.dataset.mode;
    document.querySelectorAll('#logModeSeg button').forEach((b) => b.classList.toggle('active', b === btn));
    $('logPagesLabel').textContent = logMode === 'delta' ? '進めたページ数' : '到達したページ';
    $('logPages').placeholder = logMode === 'delta' ? '例：15' : '例：120';
  });

  const CHEERS = [
    'ナイス！その1ページが合格に近づけてる',
    '積み重ねは裏切らない 💪',
    'いいペース！この調子で',
    '今日の自分に拍手 👏',
    'コツコツが最強の戦略',
    '昨日より確実に前進してる',
    '未来の司法書士、着々と進行中',
  ];

  $('logForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const b = state.books.find((x) => x.id === $('logBook').value);
    if (!b) return;
    const date = $('logDate').value || todayStr();
    if (date > todayStr()) { alert('未来の日付には記録できません'); return; }
    const n = Math.floor(Number($('logPages').value));
    const current = bookDone(b);
    let pages;
    if (logMode === 'delta') {
      if (!(n > 0)) { alert('進めたページ数を1以上で入力してください'); return; }
      pages = n;
    } else {
      if (!(n > 0)) { alert('到達したページを入力してください'); return; }
      if (n > b.total) { alert(`この参考書は全${b.total}ページです`); return; }
      pages = n - current;
      if (pages <= 0) { alert(`現在 ${current} ページ目まで記録済みです。それより先のページを入力してください。`); return; }
    }
    const remaining = b.total - current;
    if (remaining <= 0) { alert(`「${b.name}」はすでに1周完了しています 🎉`); return; }
    let capped = false;
    if (pages > remaining) { pages = remaining; capped = true; }

    const before = compute();
    const wasMet = before.todayRemain === 0 && before.todayQuota > 0;

    state.logs.push({ id: uid(), bookId: b.id, date, pages, createdAt: Date.now() });
    save();
    render();
    $('logPages').value = '';

    const after = compute();
    const bookComplete = bookDone(b) >= b.total;
    const nowMet = after.todayRemain === 0 && after.todayQuota > 0;

    bump('todayRemain'); bump('overallPct');
    if (after.remaining === 0) {
      celebrate(260);
      toast('🏆 全参考書 1周完了！！', '本当にお疲れさま。ここまで来た自分を誇ろう');
    } else if (bookComplete) {
      celebrate(200);
      toast(`✅「${b.name}」1周完了！`, '大きな一歩。次の参考書へ進もう');
    } else if (date === todayStr() && nowMet && !wasMet) {
      celebrate(180);
      toast('🎉 今日のノルマ達成！', `明日のノルマは ${after.tomorrowQuota} ページ。今日はよく頑張った！`);
    } else {
      celebrate(60);
      const sub = date === todayStr() && after.todayRemain > 0
        ? `今日のノルマまであと ${after.todayRemain} ページ`
        : CHEERS[Math.floor(Math.random() * CHEERS.length)];
      toast(`+${pages}ページ 記録しました！${capped ? '（最終ページまで）' : ''}`, sub);
    }
  });

  // ---------- 履歴 ----------
  $('historyFilter').addEventListener('change', (e) => { historyFilter = e.target.value; renderHistory(); });
  $('historyList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.h-item').dataset.id;
    const l = state.logs.find((x) => x.id === id);
    if (!l) return;
    if (btn.dataset.act === 'del-log') {
      const name = (state.books.find((b) => b.id === l.bookId) || {}).name || '';
      if (!confirm(`${fmtDate(l.date)}「${name}」+${l.pages}ページ の記録を削除しますか？`)) return;
      state.logs = state.logs.filter((x) => x.id !== id);
      save(); render();
    } else if (btn.dataset.act === 'edit-log') {
      const opts = state.books.map((b) => `<option value="${esc(b.id)}" ${b.id === l.bookId ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
      openModal('記録を修正', `
        <label class="field"><span>日付</span><input id="fDate" type="date" max="${todayStr()}" required value="${l.date}"></label>
        <label class="field"><span>参考書</span><select id="fBook">${opts}</select></label>
        <label class="field"><span>進めたページ数</span><input id="fPages" type="number" min="1" inputmode="numeric" required value="${l.pages}"></label>
      `, () => {
        const date = $('fDate').value;
        const pages = Math.floor(Number($('fPages').value));
        if (!isDateStr(date) || date > todayStr()) { alert('日付を正しく入力してください'); return false; }
        if (!(pages > 0)) { alert('ページ数は1以上で入力してください'); return false; }
        Object.assign(l, { date, bookId: $('fBook').value, pages });
        save(); render();
        toast('✏️ 修正しました', '');
      });
    }
  });

  // ---------- 設定 ----------
  $('settingsBtn').addEventListener('click', () => {
    openModal('設定', `
      <label class="field"><span>目標日（この日までに全参考書を1周）</span>
        <input id="fDeadline" type="date" required value="${state.deadline}"></label>
      <label class="field"><span>学習計画の開始日（予定ペースの計算に使用）</span>
        <input id="fStart" type="date" required value="${state.startDate}"></label>
      <p class="muted">予定ペースは「開始日〜目標日」で全ページを均等に進める想定で計算しています。</p>
    `, () => {
      const dl = $('fDeadline').value, st = $('fStart').value;
      if (!isDateStr(dl) || !isDateStr(st)) { alert('日付を入力してください'); return false; }
      if (st > dl) { alert('開始日は目標日より前にしてください'); return false; }
      state.deadline = dl; state.startDate = st;
      save(); render();
    });
  });

  // ---------- バックアップ ----------
  $('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `shihoshoshi-backup-${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('💾 書き出しました', a.download);
  });

  $('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = normalize(JSON.parse(await file.text()));
      if (!data) throw new Error('形式が違います');
      if (!confirm(`参考書 ${data.books.length} 冊・記録 ${data.logs.length} 件を読み込みます。\n現在のデータは上書きされます。よろしいですか？`)) return;
      state = data;
      save(); render();
      toast('📥 読み込みました', `参考書 ${data.books.length} 冊・記録 ${data.logs.length} 件`);
    } catch (err) {
      alert('読み込みに失敗しました。このアプリで書き出したJSONファイルを選んでください。');
    }
  });

  $('resetBtn').addEventListener('click', () => {
    if (!confirm('すべての参考書と学習記録を削除します。\n（事前にJSONで書き出しておくことをおすすめします）\n本当に削除しますか？')) return;
    if (!confirm('元に戻せません。最終確認です。削除しますか？')) return;
    state = freshState();
    save(); render();
  });

  // ---------- 演出 ----------
  let toastTimer = null;
  function toast(big, sub) {
    const t = $('toast');
    t.innerHTML = `<span class="t-big">${esc(big)}</span>${sub ? `<span class="t-sub">${esc(sub)}</span>` : ''}`;
    t.hidden = true; void t.offsetWidth; t.hidden = false; // アニメーション再生
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3600);
  }

  function bump(id) {
    const el = $(id);
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }

  const canvas = $('confetti');
  const ctx = canvas.getContext('2d');
  let parts = [];
  let raf = null;
  const COLORS = ['#e8743b', '#2d5487', '#2e9e6a', '#f2c14e', '#d65db1', '#4fb3e8'];
  function celebrate(count) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < count; i++) {
      parts.push({
        x: innerWidth / 2 + (Math.random() - 0.5) * 160,
        y: innerHeight * 0.55,
        vx: (Math.random() - 0.5) * 14,
        vy: -Math.random() * 15 - 6,
        s: Math.random() * 7 + 5,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        c: COLORS[(Math.random() * COLORS.length) | 0],
        life: 0,
      });
    }
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.y < innerHeight + 40 && p.life < 240);
    for (const p of parts) {
      p.life++; p.vy += 0.38; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    raf = parts.length ? requestAnimationFrame(tick) : null;
    if (!raf) ctx.clearRect(0, 0, innerWidth, innerHeight);
  }

  // ---------- 日付が変わったら自動更新 ----------
  let lastDay = todayStr();
  setInterval(() => {
    const t = todayStr();
    if (t !== lastDay) {
      lastDay = t;
      $('logDate').value = t; $('logDate').max = t;
      render();
    }
  }, 60 * 1000);

  // 別タブでの変更を反映
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) { state = load(); render(); }
  });

  try { if (!localStorage.getItem(STORAGE_KEY)) save(); } catch (e) { /* 保存不可環境 */ } // 開始日を確定
  render();
})();
