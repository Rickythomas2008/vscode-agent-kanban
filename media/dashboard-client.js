/* Combined dashboard webview client: project progress board + team task board. */
(function () {
  'use strict';

  var vscode = acquireVsCodeApi();
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var esc = function (value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var state = {
    board: typeof INITIAL_BOARD !== 'undefined' ? INITIAL_BOARD : null,
    feedback: typeof INITIAL_FEEDBACK !== 'undefined' && Array.isArray(INITIAL_FEEDBACK) ? INITIAL_FEEDBACK : [],
    schedule: typeof INITIAL_SCHEDULE !== 'undefined' ? INITIAL_SCHEDULE : null,
    ghData: null,
    ghState: 'all',
    ghRequested: false,
    ghRepo: '',
    viewMode: 'board',
    calCursor: new Date(),
    activeCardId: null,
    dragJustEnded: 0,
    tab: 'tasks',
    teamOpen: false,
    filters: { q: '', assignee: '' }
  };

  function post(message) {
    vscode.postMessage(message);
  }

  /* ------------------------------ toast / confirm / prompt ------------------------------ */

  var toastTimer;
  function showToast(text, level) {
    var el = $('#t-toast');
    if (!el) return;
    el.textContent = text;
    el.className = 't-toast' + (level === 'error' ? ' t-error' : level === 'success' ? ' t-success' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('t-hidden'); }, 3600);
  }

  function askConfirm(text) {
    return new Promise(function (resolve) {
      var modal = $('#t-confirm-modal');
      var ok = $('#t-confirm-ok');
      var cancel = $('#t-confirm-cancel');
      $('#t-confirm-text').textContent = text;
      var settled = false;
      function done(value) {
        if (settled) return;
        settled = true;
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        modal.removeEventListener('close', onClose);
        if (modal.open) modal.close();
        resolve(value);
      }
      function onOk() { done(true); }
      function onCancel() { done(false); }
      function onClose() { done(false); }
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      modal.addEventListener('close', onClose);
      modal.showModal();
    });
  }

  function askPrompt(text, initial) {
    return new Promise(function (resolve) {
      var modal = $('#t-prompt-modal');
      var form = $('#t-prompt-form');
      var input = $('#t-prompt-input');
      var cancel = $('#t-prompt-cancel');
      $('#t-prompt-text').textContent = text;
      input.value = initial || '';
      var settled = false;
      function done(value) {
        if (settled) return;
        settled = true;
        form.removeEventListener('submit', onSubmit);
        cancel.removeEventListener('click', onCancel);
        modal.removeEventListener('close', onClose);
        if (modal.open) modal.close();
        resolve(value);
      }
      function onSubmit(event) { event.preventDefault(); done(input.value); }
      function onCancel() { done(null); }
      function onClose() { done(null); }
      form.addEventListener('submit', onSubmit);
      cancel.addEventListener('click', onCancel);
      modal.addEventListener('close', onClose);
      modal.showModal();
      input.focus();
      input.select();
    });
  }

  /* ------------------------------ progress board ------------------------------ */

  var WIP_LIMIT = 3;

  function applyTeamView() {
    var view = document.getElementById('team-view');
    var layout = document.querySelector('#progress-body .layout');
    var teamToggle = document.getElementById('team-toggle');
    if (view) view.hidden = !state.teamOpen;
    if (layout) layout.style.display = state.teamOpen ? 'none' : '';
    if (teamToggle) {
      teamToggle.textContent = state.teamOpen ? '项目进度' : '团队';
      teamToggle.setAttribute('aria-pressed', String(state.teamOpen));
    }
  }

  function applyProgressFilter() {
    var filter = $('#filter');
    var body = $('#progress-body');
    if (!body) return;
    var needle = filter ? filter.value.trim().toLowerCase() : '';
    $$('.card', body).forEach(function (card) {
      card.hidden = Boolean(needle) && !(card.dataset.search || '').includes(needle);
    });
    $$('.lane', body).forEach(function (lane) {
      var visibleCount = lane.querySelectorAll('.card:not([hidden])').length;
      var count = lane.querySelector('[data-lane-count]');
      if (count) count.textContent = String(visibleCount);
      var wip = lane.querySelector('[data-wip-count]');
      if (wip) {
        wip.textContent = String(visibleCount) + ' / ' + WIP_LIMIT + ' WIP';
        wip.classList.toggle('over-limit', visibleCount > WIP_LIMIT);
        var board = lane.closest('.board');
        if (board) board.dataset.wipOver = String(visibleCount > WIP_LIMIT);
      }
    });
  }

  function applySnapshot(message) {
    var meta = $('#meta');
    if (meta) meta.textContent = message.summary || '';
    var body = $('#progress-body');
    if (!body) return;
    var board = body.querySelector('.board');
    var boardScroll = board ? { left: board.scrollLeft, top: board.scrollTop } : undefined;
    var laneScrolls = $$('.lane-body', body).map(function (el) { return el.scrollTop; });
    var paneScrolls = $$('.pane-body', body).map(function (el) { return el.scrollTop; });
    var columnScrolls = $$('.column', body).map(function (el) { return el.scrollTop; });
    var teamView = body.querySelector('#team-view');
    var teamScroll = teamView ? teamView.scrollTop : 0;
    body.innerHTML = message.body || '';
    var nextBoard = body.querySelector('.board');
    if (nextBoard && boardScroll) {
      nextBoard.scrollLeft = boardScroll.left;
      nextBoard.scrollTop = boardScroll.top;
    }
    $$('.lane-body', body).forEach(function (el, index) {
      if (laneScrolls[index] !== undefined) el.scrollTop = laneScrolls[index];
    });
    $$('.pane-body', body).forEach(function (el, index) {
      if (paneScrolls[index] !== undefined) el.scrollTop = paneScrolls[index];
    });
    $$('.column', body).forEach(function (el, index) {
      if (columnScrolls[index] !== undefined) el.scrollTop = columnScrolls[index];
    });
    applyTeamView();
    applyProgressFilter();
    var nextTeam = body.querySelector('#team-view');
    if (nextTeam && teamScroll) nextTeam.scrollTop = teamScroll;
  }

  /* ------------------------------ tabs & global actions ------------------------------ */

  function setTab(next) {
    state.tab = next === 'tasks' ? 'tasks' : 'progress';
    var progress = $('#view-progress');
    var tasks = $('#view-tasks');
    if (progress) progress.hidden = state.tab !== 'progress';
    if (tasks) tasks.hidden = state.tab !== 'tasks';
    $$('.view-tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.tab === state.tab);
    });
    if (state.tab === 'tasks') renderTaskView();
    else applyProgressFilter();
  }

  /* ------------------------------ task board: helpers ------------------------------ */

  function initials(name) {
    return String(name || '').trim().split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase();
  }

  function hue(str) {
    var h = 0;
    for (var i = 0; i < str.length; i += 1) h = (h * 31 + str.codePointAt(i)) % 360;
    return h;
  }

  function dueClass(due) {
    if (!due) return '';
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var dt = new Date(due + 'T00:00:00');
    if (Number.isNaN(dt.getTime())) return '';
    var days = Math.round((dt - today) / 86400000);
    if (days < 0) return 't-overdue';
    if (days <= 1) return 't-soon';
    return '';
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '');
    return (d.getMonth() + 1) + '-' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function boardEl() {
    return document.getElementById('t-board');
  }

  function flattenCards() {
    if (!state.board) return [];
    return state.board.columns.flatMap(function (col) { return col.cards; });
  }

  function findCard(cardId) {
    return flattenCards().find(function (card) { return card.id === cardId; });
  }

  function matchTask(card) {
    if (state.filters.q) {
      var hay = (card.title + ' ' + card.description + ' ' + (card.labels || []).join(' ')).toLowerCase();
      if (!hay.includes(state.filters.q.toLowerCase())) return false;
    }
    if (state.filters.assignee && card.assignee !== state.filters.assignee) return false;
    return true;
  }

  function enteredAt(card) {
    var ts = Date.parse(card && card.createdAt);
    return Number.isFinite(ts) ? ts : 0;
  }

  function isBacklogColumn(col) {
    return Boolean(col) && (col.id === 'backlog' || /待办池|backlog/i.test(col.name || ''));
  }

  function isTodoColumn(col) {
    return Boolean(col) && (col.id === 'todo' || /本周待办|to\s*do/i.test(col.name || ''));
  }

  /* 待办池 is a FIFO claim queue: oldest first-entry timestamp goes first. */
  function orderedColumnCards(col) {
    var cards = (col && col.cards) || [];
    if (!isBacklogColumn(col)) return cards;
    return cards.slice().sort(function (a, b) {
      return enteredAt(a) - enteredAt(b) || String(a.id).localeCompare(String(b.id));
    });
  }

  function scheduleUsed(plan) {
    var used = (plan && plan.used) || {};
    return (used.doneThisWeek || 0) + (used.review || 0) + (used.doing || 0) + (used.claimedTodo || 0);
  }

  function updateScheduleInfo() {
    var chip = $('#t-schedule-info');
    if (!chip) return;
    var plan = state.schedule;
    if (!plan) {
      chip.textContent = '';
      chip.title = '';
      return;
    }
    var dur = plan.duration || {};
    var used = plan.used || {};
    chip.textContent = '周容量 ' + plan.weeklyCapacity +
      ' · 并发 ' + plan.effectiveConcurrency +
      ' · 平均 ' + dur.averageHours + 'h' +
      ' · 本周待办空位 ' + plan.freeSlots +
      ' · 待办池 ' + plan.backlogTotal;
    chip.title = '周容量 = 有效并发 ' + plan.effectiveConcurrency + ' × ' + plan.weekHours + 'h ÷ 平均任务 ' +
      dur.averageHours + 'h（' + (dur.source === 'history' ? '历史 ' + dur.samples + ' 条领取→完成时长均值' : '无历史，按默认估算') +
      '）= ' + plan.weeklyCapacity + ' 项/周；已占用 ' + scheduleUsed(plan) +
      '（本周完成 ' + (used.doneThisWeek || 0) + ' · 评审/验收 ' + (used.review || 0) +
      ' · 进行中 ' + (used.doing || 0) + ' · 已领取 ' + (used.claimedTodo || 0) + '）；' +
      '待办池按卡片首次录入时间排队，最老的先执行。';
  }

  /* ------------------------------ task board: rendering ------------------------------ */

  function cardInnerHtml(card, queuePos) {
    var meta = [];
    if (queuePos) {
      meta.push('<span class="t-chip t-queue" title="待办池领取队列：按首次录入时间排序，最老的先执行">队列 #' + queuePos + '</span>');
    }
    var priority = card.priority || 'P2';
    meta.push('<span class="t-chip ' + esc(priority) + '">' + esc(priority) + '</span>');
    (card.labels || []).forEach(function (label) {
      meta.push('<span class="t-label">' + esc(label) + '</span>');
    });
    if (card.due) meta.push('<span class="t-chip t-due ' + dueClass(card.due) + '">' + esc(card.due) + '</span>');
    if (card.description) meta.push('<span title="有描述">≡</span>');
    var commentCount = (card.comments || []).length;
    if (commentCount) meta.push('<span title="评论 ' + commentCount + ' 条">💬 ' + commentCount + '</span>');
    var avatar = card.assignee
      ? '<span class="t-avatar" title="' + esc(card.assignee) + '" style="background:hsl(' + hue(card.assignee) + ',55%,45%)">' + esc(initials(card.assignee)) + '</span>'
      : '';
    return '<h3 class="t-card-title">' + esc(card.title) + '</h3><div class="t-card-meta">' + meta.join('') + avatar + '</div>';
  }

  function renderRoster() {
    if (!state.board) return;
    var roster = state.board.roster || [];
    var assigneeSel = $('#t-f-assignee');
    if (assigneeSel) {
      var keep = assigneeSel.value;
      assigneeSel.innerHTML = '<option value="">未指派</option>' +
        roster.map(function (name) { return '<option>' + esc(name) + '</option>'; }).join('');
      assigneeSel.value = keep;
    }
    var filter = $('#t-assignee');
    if (filter) {
      var keepFilter = filter.value;
      filter.innerHTML = '<option value="">全部成员</option>' +
        roster.map(function (name) { return '<option>' + esc(name) + '</option>'; }).join('');
      filter.value = keepFilter;
    }
  }

  function renderTaskView() {
    var el = boardEl();
    if (!el) return;
    if (!state.board) {
      el.innerHTML = '<div class="t-thread-empty">正在加载任务看板…</div>';
      return;
    }
    el.classList.toggle('t-list-mode', state.viewMode === 'list');
    el.classList.toggle('t-calendar-mode', state.viewMode === 'calendar');
    el.classList.toggle('t-issues-mode', state.viewMode === 'issues');
    el.classList.toggle('t-activity-mode', state.viewMode === 'activity');
    if (state.viewMode === 'list') return renderTaskList();
    if (state.viewMode === 'calendar') return renderTaskCalendar();
    if (state.viewMode === 'issues') return renderTaskIssues();
    if (state.viewMode === 'activity') return renderTaskActivity();

    el.innerHTML = '';
    state.board.columns.forEach(function (col) {
      var columnEl = document.createElement('section');
      columnEl.className = 't-column';
      columnEl.dataset.columnId = col.id;

      var ordered = orderedColumnCards(col);
      var shown = ordered.filter(matchTask);
      var head = document.createElement('header');
      head.className = 't-column-head';
      head.innerHTML = '<h2 class="t-column-name" title="双击重命名">' + esc(col.name) + '</h2>' +
        '<span class="t-count">' + shown.length + (shown.length !== ordered.length ? '/' + ordered.length : '') + '</span>' +
        '<button class="t-col-del" type="button" title="删除列（仅空列）">×</button>';
      head.querySelector('.t-column-name').addEventListener('dblclick', function () {
        startColumnRename(col, head.querySelector('.t-column-name'));
      });
      head.querySelector('.t-col-del').addEventListener('click', function () { deleteColumn(col); });

      var cardsWrap = document.createElement('div');
      cardsWrap.className = 't-cards';
      shown.forEach(function (card) {
        var queuePos = isBacklogColumn(col) ? ordered.indexOf(card) + 1 : 0;
        var cardEl = document.createElement('article');
        cardEl.className = 't-card';
        cardEl.draggable = true;
        cardEl.dataset.cardId = card.id;
        if (card.createdAt) cardEl.title = '首次录入：' + fmtTime(card.createdAt);
        cardEl.innerHTML = cardInnerHtml(card, queuePos);
        cardEl.addEventListener('click', function () {
          if (Date.now() - state.dragJustEnded < 200) return;
          openCardModal(card);
        });
        cardEl.addEventListener('dragstart', function (event) {
          event.dataTransfer.setData('text/plain', card.id);
          event.dataTransfer.effectAllowed = 'move';
          cardEl.classList.add('t-dragging');
        });
        cardEl.addEventListener('dragend', function () {
          cardEl.classList.remove('t-dragging');
          state.dragJustEnded = Date.now();
        });
        attachTouchDrag(cardEl, card);
        cardsWrap.appendChild(cardEl);
      });

      columnEl.appendChild(head);
      columnEl.appendChild(cardsWrap);
      columnEl.appendChild(buildColumnFoot(col));
      wireDrop(columnEl, col);
      el.appendChild(columnEl);
    });
  }

  function renderTaskList() {
    var el = boardEl();
    el.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 't-list-wrap';
    var table = document.createElement('table');
    table.className = 't-table';
    table.innerHTML = '<thead><tr><th>列</th><th>标题</th><th>优先级</th><th>负责人</th><th>截止</th><th>标签</th></tr></thead>';
    var tbody = document.createElement('tbody');
    state.board.columns.forEach(function (col) {
      orderedColumnCards(col).filter(matchTask).forEach(function (card) {
        var tr = document.createElement('tr');
        var due = card.due ? '<span class="t-chip t-due ' + dueClass(card.due) + '">' + esc(card.due) + '</span>' : '—';
        tr.innerHTML = '<td class="t-cell-col">' + esc(col.name) + '</td>' +
          '<td class="t-cell-title">' + esc(card.title) + (card.gh ? ' <span class="t-label">gh#' + esc(String(card.gh)) + '</span>' : '') + '</td>' +
          '<td><span class="t-chip ' + esc(card.priority || 'P2') + '">' + esc(card.priority || 'P2') + '</span></td>' +
          '<td>' + (card.assignee ? esc(card.assignee) : '—') + '</td>' +
          '<td>' + due + '</td>' +
          '<td>' + (card.labels || []).map(function (l) { return '<span class="t-label">' + esc(l) + '</span>'; }).join(' ') + '</td>';
        tr.addEventListener('click', function () { openCardModal(card); });
        tbody.appendChild(tr);
      });
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    el.appendChild(wrap);
  }

  function renderTaskCalendar() {
    var el = boardEl();
    el.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 't-cal-wrap';
    var y = state.calCursor.getFullYear();
    var m = state.calCursor.getMonth();

    var head = document.createElement('div');
    head.className = 't-cal-head';
    head.innerHTML = '<button class="t-btn t-ghost" id="t-cal-prev" type="button">←</button>' +
      '<h2 class="t-cal-title">' + y + ' 年 ' + (m + 1) + ' 月</h2>' +
      '<button class="t-btn t-ghost" id="t-cal-next" type="button">→</button>' +
      '<span class="t-cal-note" id="t-cal-note"></span>';
    wrap.appendChild(head);

    var grid = document.createElement('div');
    grid.className = 't-cal-grid';
    ['一', '二', '三', '四', '五', '六', '日'].forEach(function (dayName) {
      var h = document.createElement('div');
      h.className = 't-cal-dow';
      h.textContent = dayName;
      grid.appendChild(h);
    });

    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var byDue = {};
    var noDue = 0;
    state.board.columns.forEach(function (col) {
      col.cards.filter(matchTask).forEach(function (card) {
        if (!card.due) { noDue += 1; return; }
        (byDue[card.due] = byDue[card.due] || []).push(card);
      });
    });

    var first = new Date(y, m, 1);
    var startOffset = (first.getDay() + 6) % 7;
    var daysInMonth = new Date(y, m + 1, 0).getDate();

    function makeCell(dateStr) {
      var cell = document.createElement('div');
      cell.className = 't-cal-cell';
      if (!dateStr) { cell.classList.add('t-cal-empty'); return cell; }
      var dt = new Date(dateStr + 'T00:00:00');
      cell.innerHTML = '<div class="t-cal-day">' + dt.getDate() + '</div>';
      if (dt.getTime() === today.getTime()) cell.classList.add('t-cal-today');
      (byDue[dateStr] || []).forEach(function (card) {
        var item = document.createElement('div');
        item.className = 't-cal-item';
        item.innerHTML = '<span class="t-chip ' + esc(card.priority || 'P2') + '">' + esc(card.priority || 'P2') + '</span> ' + esc(card.title);
        item.addEventListener('click', function () { openCardModal(card); });
        cell.appendChild(item);
      });
      return cell;
    }

    for (var i = 0; i < startOffset; i += 1) grid.appendChild(makeCell(null));
    for (var day = 1; day <= daysInMonth; day += 1) {
      var dateStr = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      grid.appendChild(makeCell(dateStr));
    }
    wrap.appendChild(grid);
    el.appendChild(wrap);
    $('#t-cal-note').textContent = noDue ? ('无截止日期卡片 ' + noDue + ' 张（未显示）') : '';
    $('#t-cal-prev').addEventListener('click', function () { state.calCursor = new Date(y, m - 1, 1); renderTaskView(); });
    $('#t-cal-next').addEventListener('click', function () { state.calCursor = new Date(y, m + 1, 1); renderTaskView(); });
  }

  function requestIssues(refresh) {
    post({ type: 'ghIssues', state: 'all', limit: 200, refresh: Boolean(refresh) });
  }

  function updateGhStatus() {
    var chip = $('#t-sync-status');
    if (!chip) return;
    chip.textContent = state.ghRepo ? ('仓库 ' + state.ghRepo) : 'GitHub 未配置';
    chip.className = 't-sync ' + (state.ghRepo ? 't-ok' : 't-bad');
    chip.title = state.ghRepo
      ? ('同步 Issues / 推送 Issue 使用仓库 ' + state.ghRepo)
      : '在设置中填写 agentProgress.githubRepo（owner/repo）后可用';
  }

  function issueVisible(issue) {
    if (state.ghState !== 'all' && String(issue.state || '').toLowerCase() !== state.ghState) return false;
    if (state.filters.q) {
      var hay = ('#' + issue.number + ' ' + issue.title + ' ' + (issue.labels || []).join(' ')).toLowerCase();
      if (!hay.includes(state.filters.q.toLowerCase())) return false;
    }
    return true;
  }

  function labelCounts(issues) {
    var counts = new Map();
    issues.forEach(function (issue) {
      (issue.labels || []).forEach(function (label) {
        counts.set(label, (counts.get(label) || 0) + 1);
      });
    });
    return Array.from(counts.entries()).sort(function (a, b) { return b[1] - a[1]; });
  }

  function renderTaskIssues() {
    var el = boardEl();
    el.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 't-issues-wrap';
    el.appendChild(wrap);

    if (!state.ghData) {
      wrap.innerHTML = '<div class="t-issues-note">正在从 GitHub 拉取 Issues…</div>';
      if (!state.ghRequested) { state.ghRequested = true; requestIssues(false); }
      return;
    }
    var head = document.createElement('div');
    head.className = 't-issues-head';
    if (state.ghData.error) {
      head.innerHTML = '<div class="t-issues-note">Issues 加载失败：' + esc(state.ghData.error) + '</div>';
      var retry = document.createElement('button');
      retry.className = 't-btn t-ghost';
      retry.textContent = '重试';
      retry.addEventListener('click', function () { state.ghData = null; requestIssues(true); renderTaskView(); });
      head.appendChild(retry);
      wrap.appendChild(head);
      return;
    }

    var stats = state.ghData.stats || { open: 0, closed: 0 };
    head.innerHTML = '<span class="t-chip P2">开源 ' + stats.open + '</span>' +
      '<span class="t-chip P3">已关闭 ' + stats.closed + '</span>' +
      '<span class="t-sync">仓库 ' + esc(state.ghData.repo || '') + (state.ghData.cached ? ' · 缓存' : '') + '</span>';
    wrap.appendChild(head);

    var bar = document.createElement('div');
    bar.className = 't-issues-filters';
    [['all', '全部'], ['open', '开源'], ['closed', '已关闭']].forEach(function (pair) {
      var button = document.createElement('button');
      button.className = 't-btn t-ghost' + (state.ghState === pair[0] ? ' t-on' : '');
      button.textContent = pair[1];
      button.addEventListener('click', function () { state.ghState = pair[0]; renderTaskView(); });
      bar.appendChild(button);
    });
    var refreshBtn = document.createElement('button');
    refreshBtn.className = 't-btn t-ghost';
    refreshBtn.textContent = '刷新';
    refreshBtn.addEventListener('click', function () { state.ghData = null; state.ghRequested = true; requestIssues(true); renderTaskView(); });
    bar.appendChild(refreshBtn);
    wrap.appendChild(bar);

    var counts = labelCounts(state.ghData.issues || []);
    if (counts.length) {
      var chart = document.createElement('div');
      chart.className = 't-issues-chart';
      var max = counts[0][1];
      chart.innerHTML = '<h3 class="t-thread-title">标签分布</h3>' + counts.slice(0, 8).map(function (entry) {
        return '<div class="t-bar-row" title="点击按「' + esc(entry[0]) + '」搜索"><span class="t-bar-label">' + esc(entry[0]) + '</span>' +
          '<span class="t-bar-track"><span class="t-bar-fill" style="width:' + Math.round((entry[1] / max) * 100) + '%"></span></span>' +
          '<span class="t-bar-n">' + entry[1] + '</span></div>';
      }).join('');
      $$('.t-bar-row', chart).forEach(function (row) {
        row.addEventListener('click', function () {
          state.filters.q = row.querySelector('.t-bar-label').textContent;
          var search = $('#t-search');
          if (search) search.value = state.filters.q;
          renderTaskView();
        });
      });
      wrap.appendChild(chart);
    }

    var rows = (state.ghData.issues || []).filter(issueVisible);
    var table = document.createElement('table');
    table.className = 't-table';
    table.innerHTML = '<thead><tr><th>#</th><th>状态</th><th>标题</th><th>标签</th><th>负责人</th><th>评论</th><th>更新</th><th>操作</th></tr></thead>';
    var tbody = document.createElement('tbody');
    if (!rows.length) {
      var empty = document.createElement('tr');
      empty.innerHTML = '<td colspan="8">无匹配 Issues</td>';
      tbody.appendChild(empty);
    }
    rows.forEach(function (issue) {
      var tr = document.createElement('tr');
      tr.title = '点击打开 GitHub';
      var st = String(issue.state || '').toLowerCase();
      tr.innerHTML = '<td class="t-num">#' + issue.number + '</td>' +
        '<td><span class="t-state ' + (st === 'open' ? 't-open' : 't-closed') + '">' + (st === 'open' ? '开源' : '已关闭') + '</span></td>' +
        '<td class="t-cell-title">' + esc(issue.title) + '</td>' +
        '<td>' + (issue.labels || []).map(function (l) { return '<span class="t-label">' + esc(l) + '</span>'; }).join(' ') + '</td>' +
        '<td>' + ((issue.assignees || []).length ? esc(issue.assignees.join(', ')) : '—') + '</td>' +
        '<td>' + (issue.comments || 0) + '</td>' +
        '<td class="t-num">' + esc(String(issue.updatedAt || '').slice(0, 10)) + '</td>' +
        '<td class="t-issues-ops"></td>';
      var importBtn = document.createElement('button');
      importBtn.className = 't-btn t-ghost';
      importBtn.textContent = '导入看板';
      importBtn.title = '把该 issue 加入看板「GitHub Issues」列';
      importBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        askConfirm('把 #' + issue.number + ' 导入看板「GitHub Issues」列？').then(function (ok) {
          if (ok) post({ type: 'ghImport', number: issue.number });
        });
      });
      tr.querySelector('.t-issues-ops').appendChild(importBtn);
      tr.addEventListener('click', function () {
        if (issue.url) post({ type: 'openExternal', url: issue.url });
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
  }

  function buildActivity() {
    var seen = new Set();
    var out = [];
    function push(item) {
      var key = item.cardId + '|' + String(item.at).slice(0, 19) + '|' + item.text;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(item);
    }
    (state.feedback || []).forEach(function (entry) {
      push({ at: entry.at, kind: '手动调整', author: entry.author, cardId: entry.cardId, cardTitle: entry.title, text: '从「' + entry.from + '」移到「' + entry.to + '」' });
    });
    state.board.columns.forEach(function (col) {
      col.cards.forEach(function (card) {
        (card.activity || []).forEach(function (activity) {
          push({ at: activity.at, kind: activity.type === 'move' ? '移动' : '活动', author: activity.author, cardId: card.id, cardTitle: card.title, text: activity.text });
        });
        (card.comments || []).forEach(function (comment) {
          push({ at: comment.at, kind: '评论', author: comment.author, cardId: card.id, cardTitle: card.title, text: comment.text });
        });
      });
    });
    out.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    return out.slice(0, 100);
  }

  function renderTaskActivity() {
    var el = boardEl();
    el.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 't-activity-wrap';
    el.appendChild(wrap);
    var items = buildActivity();
    if (!items.length) {
      wrap.innerHTML = '<div class="t-thread-empty">暂无活动记录</div>';
      return;
    }
    var list = document.createElement('div');
    list.className = 't-activity-list';
    items.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 't-activity-item';
      var kindClass = item.kind === '评论' ? 't-cm' : item.kind === '手动调整' ? 't-manual' : 't-move';
      row.innerHTML = '<span class="t-thread-time">' + esc(fmtTime(item.at)) + '</span>' +
        '<span class="t-activity-kind ' + kindClass + '">' + esc(item.kind) + '</span>' +
        '<span class="t-activity-who">' + esc(item.author || '') + '</span>' +
        '<span class="t-activity-card">' + esc(item.cardTitle || item.cardId) + '</span>' +
        '<span class="t-activity-text">' + esc(item.text || '') + '</span>';
      row.addEventListener('click', function () {
        var found = findCard(item.cardId);
        if (found) openCardModal(found);
      });
      list.appendChild(row);
    });
    wrap.appendChild(list);
  }

  /* ------------------------------ task board: column ops ------------------------------ */

  function buildColumnFoot(col) {
    var foot = document.createElement('footer');
    foot.className = 't-column-foot';
    foot.innerHTML = '<button class="t-add-card" type="button">＋ 添加卡片</button>' +
      '<div class="t-compose t-hidden"><textarea rows="2" placeholder="输入标题，回车保存（Esc 关闭）"></textarea></div>';
    var addBtn = foot.querySelector('.t-add-card');
    var compose = foot.querySelector('.t-compose');
    var textarea = foot.querySelector('textarea');
    addBtn.addEventListener('click', function () {
      compose.classList.remove('t-hidden');
      textarea.focus();
    });
    textarea.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { compose.classList.add('t-hidden'); return; }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        var title = textarea.value.trim();
        if (!title) return;
        textarea.value = '';
        compose.classList.add('t-hidden');
        post({ type: 'taskCreate', columnId: col.id, title: title });
      }
    });
    return foot;
  }

  function startColumnRename(col, nameEl) {
    var input = document.createElement('input');
    input.className = 't-input';
    input.value = col.name;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    var done = false;
    function commit(save) {
      if (done) return;
      done = true;
      var name = input.value.trim();
      if (save && name && name !== col.name) post({ type: 'columnRename', id: col.id, name: name });
      else renderTaskView();
    }
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); commit(true); }
      if (event.key === 'Escape') commit(false);
    });
    input.addEventListener('blur', function () { commit(true); });
  }

  function deleteColumn(col) {
    askConfirm('删除列「' + col.name + '」？（仅空列可删）').then(function (ok) {
      if (ok) post({ type: 'columnDelete', id: col.id });
    });
  }

  function startAddColumn() {
    var el = boardEl();
    if (!el || el.querySelector('.t-new')) return;
    var tmp = document.createElement('section');
    tmp.className = 't-column t-new';
    tmp.innerHTML = '<input class="t-input t-new-col-input" placeholder="列名称，回车确认（Esc 取消）">';
    el.appendChild(tmp);
    var input = tmp.querySelector('input');
    input.focus();
    var done = false;
    function finish(save) {
      if (done) return;
      done = true;
      var name = input.value.trim();
      tmp.remove();
      if (save && name) post({ type: 'columnAdd', name: name });
    }
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') finish(true);
      if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', function () { finish(true); });
  }

  /* ------------------------------ task board: drag & drop ------------------------------ */

  function wireDrop(columnEl, col) {
    columnEl.addEventListener('dragover', function (event) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      columnEl.classList.add('t-drop-target');
    });
    columnEl.addEventListener('dragleave', function (event) {
      if (!columnEl.contains(event.relatedTarget)) columnEl.classList.remove('t-drop-target');
    });
    columnEl.addEventListener('drop', function (event) {
      event.preventDefault();
      columnEl.classList.remove('t-drop-target');
      var cardId = event.dataTransfer.getData('text/plain');
      if (!cardId) return;
      var targetCardId = null;
      $$('.t-card', columnEl).forEach(function (cardEl) {
        if (targetCardId) return;
        var rect = cardEl.getBoundingClientRect();
        if (event.clientY < rect.top + rect.height / 2) targetCardId = cardEl.dataset.cardId;
      });
      var sourceCol = state.board.columns.find(function (candidate) {
        return candidate.cards.some(function (card) { return card.id === cardId; });
      });
      if (!sourceCol) return;
      var oldIndex = sourceCol.cards.findIndex(function (card) { return card.id === cardId; });
      var pos = targetCardId ? col.cards.findIndex(function (card) { return card.id === targetCardId; }) : col.cards.length;
      if (sourceCol.id === col.id && oldIndex !== -1 && oldIndex < pos) pos -= 1;
      post({ type: 'taskMove', id: cardId, columnId: col.id, position: pos });
    });
  }

  var touchDrag = null;

  function attachTouchDrag(cardEl, card) {
    cardEl.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' || event.button !== 0 || touchDrag) return;
      var drag = {
        cardId: card.id, cardEl: cardEl, startX: event.clientX, startY: event.clientY,
        lastX: event.clientX, lastY: event.clientY, active: false, ghost: null, offsetX: 0, offsetY: 0
      };
      function onMove(moveEvent) {
        drag.lastX = moveEvent.clientX;
        drag.lastY = moveEvent.clientY;
        if (!drag.active) {
          if (Math.abs(moveEvent.clientX - drag.startX) > 10 || Math.abs(moveEvent.clientY - drag.startY) > 10) cancelTouchDrag(drag);
          return;
        }
        moveEvent.preventDefault();
        moveGhost(drag);
        highlightTouchColumn(moveEvent.clientX, moveEvent.clientY);
      }
      function onUp(upEvent) {
        drag.cleanup();
        if (upEvent.type === 'pointercancel' || !drag.active) { cancelTouchDrag(drag); return; }
        finishTouchDrag(drag, upEvent.clientX, upEvent.clientY);
      }
      drag.cleanup = function () {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      drag.timer = setTimeout(function () { activateTouchDrag(drag); }, 260);
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  function activateTouchDrag(drag) {
    if (touchDrag) return;
    touchDrag = drag;
    drag.active = true;
    var rect = drag.cardEl.getBoundingClientRect();
    var ghost = drag.cardEl.cloneNode(true);
    ghost.classList.add('t-drag-ghost');
    ghost.classList.remove('t-dragging');
    ghost.style.width = rect.width + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);
    drag.ghost = ghost;
    drag.offsetX = drag.startX - rect.left;
    drag.offsetY = drag.startY - rect.top;
    drag.cardEl.classList.add('t-dragging');
  }

  function moveGhost(drag) {
    if (!drag.ghost) return;
    drag.ghost.style.left = (drag.lastX - drag.offsetX) + 'px';
    drag.ghost.style.top = (drag.lastY - drag.offsetY) + 'px';
  }

  function highlightTouchColumn(x, y) {
    $$('.t-column.t-drop-target').forEach(function (el) { el.classList.remove('t-drop-target'); });
    var under = document.elementFromPoint(x, y);
    var columnEl = under && under.closest ? under.closest('.t-column') : null;
    if (columnEl && !columnEl.classList.contains('t-new')) columnEl.classList.add('t-drop-target');
    return columnEl;
  }

  function cancelTouchDrag(drag) {
    clearTimeout(drag.timer);
    if (drag.cleanup) drag.cleanup();
    if (drag.ghost) drag.ghost.remove();
    if (drag.cardEl) drag.cardEl.classList.remove('t-dragging');
    if (touchDrag === drag) touchDrag = null;
  }

  function finishTouchDrag(drag, x, y) {
    var columnEl = highlightTouchColumn(x, y);
    var cardId = drag.cardId;
    cancelTouchDrag(drag);
    state.dragJustEnded = Date.now();
    if (!columnEl) return;
    var col = state.board.columns.find(function (candidate) { return candidate.id === columnEl.dataset.columnId; });
    if (!col) return;
    var targetCardId = null;
    $$('.t-card', columnEl).forEach(function (cardEl) {
      if (targetCardId) return;
      var rect = cardEl.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) targetCardId = cardEl.dataset.cardId;
    });
    var sourceCol = state.board.columns.find(function (candidate) {
      return candidate.cards.some(function (card) { return card.id === cardId; });
    });
    if (!sourceCol) return;
    var oldIndex = sourceCol.cards.findIndex(function (card) { return card.id === cardId; });
    var pos = targetCardId ? col.cards.findIndex(function (card) { return card.id === targetCardId; }) : col.cards.length;
    if (sourceCol.id === col.id && oldIndex !== -1 && oldIndex < pos) pos -= 1;
    post({ type: 'taskMove', id: cardId, columnId: col.id, position: pos });
  }

  /* ------------------------------ task board: card modal ------------------------------ */

  function cardModal() {
    return document.getElementById('t-card-modal');
  }

  function openCardModal(card) {
    state.activeCardId = card.id;
    $('#t-f-title').value = card.title || '';
    $('#t-f-desc').value = card.description || '';
    $('#t-f-priority').value = card.priority || 'P2';
    $('#t-f-assignee').value = card.assignee || '';
    $('#t-f-due').value = card.due || '';
    $('#t-f-labels').value = (card.labels || []).join(', ');
    var colSel = $('#t-f-column');
    colSel.innerHTML = '<option value="">（留在原列）</option>' + state.board.columns.map(function (col) {
      return '<option value="' + esc(col.id) + '">' + esc(col.name) + '</option>';
    }).join('');
    colSel.value = '';
    $('#t-comment-text').value = '';
    renderThread(card.id);
    var modal = cardModal();
    if (modal && !modal.open) modal.showModal();
  }

  function renderThread(cardId) {
    var list = $('#t-thread-list');
    if (!list) return;
    var card = findCard(cardId);
    if (!card) { list.innerHTML = ''; return; }
    var items = [];
    (card.activity || []).forEach(function (activity) {
      items.push({
        at: activity.at,
        html: '<div class="t-thread-item t-act"><span class="t-thread-time">' + esc(fmtTime(activity.at)) + '</span> ' +
          esc(activity.text) + (activity.author ? ' <span class="t-thread-time">· ' + esc(activity.author) + '</span>' : '') + '</div>'
      });
    });
    (card.comments || []).forEach(function (comment) {
      items.push({
        at: comment.at,
        html: '<div class="t-thread-item" data-comment-id="' + esc(comment.id) + '">' +
          '<div class="t-thread-head"><b>' + esc(comment.author || '本机用户') + '</b>' +
          '<span class="t-thread-time">' + esc(fmtTime(comment.at)) + '</span>' +
          '<button class="t-thread-del" type="button" title="删除评论">×</button></div>' +
          '<div class="t-thread-body">' + esc(comment.text) + '</div></div>'
      });
    });
    items.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    list.innerHTML = items.length ? items.map(function (item) { return item.html; }).join('') : '<div class="t-thread-empty">暂无评论 / 活动</div>';
    $$('.t-thread-del', list).forEach(function (button) {
      button.addEventListener('click', function () {
        var commentId = button.closest('.t-thread-item').dataset.commentId;
        askConfirm('删除该评论？').then(function (ok) {
          if (ok) post({ type: 'commentDelete', cardId: cardId, commentId: commentId });
        });
      });
    });
  }

  function submitComment() {
    var textarea = $('#t-comment-text');
    var text = textarea.value.trim();
    if (!text || !state.activeCardId) return;
    textarea.value = '';
    post({ type: 'commentAdd', cardId: state.activeCardId, text: text });
  }

  /* ------------------------------ task board: alerts & feedback ------------------------------ */

  function dueBuckets() {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var overdue = [];
    var dueToday = [];
    flattenCards().forEach(function (card) {
      if (!card.due) return;
      var dt = new Date(card.due + 'T00:00:00');
      if (Number.isNaN(dt.getTime())) return;
      var days = Math.round((dt - today) / 86400000);
      if (days < 0) overdue.push(card);
      else if (days === 0) dueToday.push(card);
    });
    return { overdue: overdue, dueToday: dueToday };
  }

  function updateAlerts() {
    if (!state.board) return;
    var chip = $('#t-alert-chip');
    if (!chip) return;
    var buckets = dueBuckets();
    if (!buckets.overdue.length && !buckets.dueToday.length) {
      chip.classList.add('t-hidden');
      return;
    }
    chip.classList.remove('t-hidden');
    chip.textContent = '逾期 ' + buckets.overdue.length + ' · 今日 ' + buckets.dueToday.length;
  }

  var FEEDBACK_SEEN_KEY = 'agent_task_feedback_seen_v1';

  function loadFeedbackSeen() {
    try { return localStorage.getItem(FEEDBACK_SEEN_KEY) || ''; } catch (e) { return ''; }
  }

  function updateFeedbackChip() {
    var chip = $('#t-feedback-chip');
    if (!chip) return;
    if (!state.feedback.length) { chip.classList.add('t-hidden'); return; }
    var seen = loadFeedbackSeen();
    var unseen = state.feedback.filter(function (entry) { return !seen || String(entry.at) > seen; });
    chip.classList.remove('t-hidden');
    chip.textContent = '手动调整 ' + unseen.length;
    chip.classList.toggle('t-on', unseen.length > 0);
  }

  function renderFeedbackList() {
    var list = $('#t-feedback-list');
    if (!list) return;
    if (!state.feedback.length) { list.innerHTML = '<div class="t-thread-empty">暂无手动调整记录</div>'; return; }
    list.innerHTML = state.feedback.slice().reverse().map(function (entry) {
      return '<div class="t-alert-item"><span class="t-thread-time">' + esc(fmtTime(entry.at)) + '</span> ' +
        esc(entry.author || '') + '：' + esc(entry.title || entry.cardId) +
        ' <span class="t-alert-when">从「' + esc(entry.from) + '」移到「' + esc(entry.to) + '」</span></div>';
    }).join('');
  }

  /* ------------------------------ task board: filter presets ------------------------------ */

  var PRESETS_KEY = 'agent_task_presets_v1';

  function loadPresets() {
    try { return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]') || []; } catch (e) { return []; }
  }

  function savePresets(list) {
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
  }

  function renderPresetSelect() {
    var sel = $('#t-preset');
    if (!sel) return;
    var keep = sel.value;
    var list = loadPresets();
    sel.innerHTML = '<option value="">视图预设…</option>' +
      list.map(function (preset) { return '<option value="' + esc(preset.name) + '">' + esc(preset.name) + '</option>'; }).join('') +
      '<option value="__save__">＋ 保存当前视图…</option>';
    sel.value = list.some(function (preset) { return preset.name === keep; }) ? keep : '';
    var del = $('#t-preset-del');
    if (del) del.classList.toggle('t-hidden', !sel.value);
  }

  function markPresetDirty() {
    var sel = $('#t-preset');
    if (!sel) return;
    if (sel.value) sel.value = '';
    var del = $('#t-preset-del');
    if (del) del.classList.add('t-hidden');
  }

  function applyPreset(name) {
    var preset = loadPresets().find(function (item) { return item.name === name; });
    if (!preset) return false;
    state.filters.q = String(preset.q || '');
    state.filters.assignee = String(preset.assignee || '');
    var search = $('#t-search');
    var assignee = $('#t-assignee');
    if (search) search.value = state.filters.q;
    if (assignee) assignee.value = state.filters.assignee;
    setViewMode(preset.view || 'board', true);
    var sel = $('#t-preset');
    if (sel) sel.value = name;
    var del = $('#t-preset-del');
    if (del) del.classList.remove('t-hidden');
    return true;
  }

  function savePreset(name) {
    var trimmed = String(name || '').trim();
    if (!trimmed) return false;
    var list = loadPresets();
    var entry = { name: trimmed, q: state.filters.q, assignee: state.filters.assignee, view: state.viewMode };
    var index = list.findIndex(function (preset) { return preset.name === trimmed; });
    if (index >= 0) list[index] = entry;
    else list.push(entry);
    savePresets(list);
    renderPresetSelect();
    var del = $('#t-preset-del');
    if (del) del.classList.remove('t-hidden');
    return true;
  }

  function deletePreset(name) {
    savePresets(loadPresets().filter(function (preset) { return preset.name !== name; }));
    renderPresetSelect();
  }

  /* ------------------------------ task board: view mode ------------------------------ */

  var VIEW_CYCLE = ['board', 'list', 'calendar', 'issues', 'activity'];
  var VIEW_LABELS = { board: '列表视图', list: '日历视图', calendar: 'Issues 视图', issues: '动态视图', activity: '看板视图' };

  function setViewMode(mode, rerender) {
    state.viewMode = VIEW_CYCLE.includes(mode) ? mode : 'board';
    var toggle = $('#t-view-toggle');
    if (toggle) toggle.textContent = VIEW_LABELS[state.viewMode];
    if (rerender) renderTaskView();
  }

  /* ------------------------------ wire up task board controls ------------------------------ */

  function wireTaskControls() {
    var search = $('#t-search');
    if (search) {
      search.addEventListener('input', function () {
        state.filters.q = search.value.trim();
        renderTaskView();
        markPresetDirty();
      });
    }
    var assignee = $('#t-assignee');
    if (assignee) {
      assignee.addEventListener('change', function () {
        state.filters.assignee = assignee.value;
        renderTaskView();
        markPresetDirty();
      });
    }
    var preset = $('#t-preset');
    if (preset) {
      preset.addEventListener('change', function () {
        var value = preset.value;
        if (value === '__save__') {
          askPrompt('预设名称？（保存当前搜索 / 成员筛选 / 视图）', '').then(function (name) {
            if (name && savePreset(name)) return;
            renderPresetSelect();
          });
          return;
        }
        if (value) applyPreset(value);
        else {
          var del = $('#t-preset-del');
          if (del) del.classList.add('t-hidden');
        }
      });
    }
    var presetDel = $('#t-preset-del');
    if (presetDel) {
      presetDel.addEventListener('click', function () {
        var value = preset.value;
        if (!value) return;
        askConfirm('删除预设「' + value + '」？').then(function (ok) {
          if (ok) deletePreset(value);
        });
      });
    }
    var viewToggle = $('#t-view-toggle');
    if (viewToggle) {
      viewToggle.addEventListener('click', function () {
        var next = VIEW_CYCLE[(VIEW_CYCLE.indexOf(state.viewMode) + 1) % VIEW_CYCLE.length];
        setViewMode(next, true);
        markPresetDirty();
      });
    }
    var addColumn = $('#t-add-column');
    if (addColumn) addColumn.addEventListener('click', startAddColumn);
    var exportBtn = $('#t-export');
    if (exportBtn) exportBtn.addEventListener('click', function () { post({ type: 'boardExport' }); });
    var importBtn = $('#t-import');
    if (importBtn) importBtn.addEventListener('click', function () { post({ type: 'boardImport' }); });
    var syncIssues = $('#t-sync-issues');
    if (syncIssues) {
      syncIssues.addEventListener('click', function () {
        var repoLabel = state.ghRepo ? ('（仓库 ' + state.ghRepo + '）') : '（未配置 agentProgress.githubRepo）';
        askConfirm('从 GitHub' + repoLabel + '导入 open issues 到看板？（已导入的自动跳过）').then(function (ok) {
          if (ok) post({ type: 'ghSync' });
        });
      });
    }
    var scheduleRun = $('#t-schedule-run');
    if (scheduleRun) {
      scheduleRun.addEventListener('click', function () { post({ type: 'boardSchedule' }); });
    }
    var alertChip = $('#t-alert-chip');
    if (alertChip) {
      alertChip.addEventListener('click', function () {
        var buckets = dueBuckets();
        function item(card) {
          return '<div class="t-alert-item" data-card-id="' + esc(card.id) + '">' +
            '<span class="t-chip ' + esc(card.priority || 'P2') + '">' + esc(card.priority || 'P2') + '</span> ' +
            esc(card.title) + ' <span class="t-alert-when">' + esc(card.due) + '</span></div>';
        }
        var list = $('#t-alert-list');
        list.innerHTML =
          (buckets.overdue.length ? '<h3 class="t-alert-group">已逾期（' + buckets.overdue.length + '）</h3>' + buckets.overdue.map(item).join('') : '') +
          (buckets.dueToday.length ? '<h3 class="t-alert-group">今日到期（' + buckets.dueToday.length + '）</h3>' + buckets.dueToday.map(item).join('') : '');
        $$('.t-alert-item', list).forEach(function (row) {
          row.addEventListener('click', function () {
            var found = findCard(row.dataset.cardId);
            var modal = $('#t-alert-modal');
            if (modal) modal.close();
            if (found) openCardModal(found);
          });
        });
        var modal = $('#t-alert-modal');
        if (modal) modal.showModal();
      });
    }
    var alertClose = $('#t-alert-close');
    if (alertClose) alertClose.addEventListener('click', function () { $('#t-alert-modal').close(); });
    var feedbackChip = $('#t-feedback-chip');
    if (feedbackChip) {
      feedbackChip.addEventListener('click', function () {
        renderFeedbackList();
        var modal = $('#t-feedback-modal');
        if (modal) modal.showModal();
      });
    }
    var feedbackClose = $('#t-feedback-close');
    if (feedbackClose) feedbackClose.addEventListener('click', function () { $('#t-feedback-modal').close(); });
    var feedbackRead = $('#t-feedback-read');
    if (feedbackRead) {
      feedbackRead.addEventListener('click', function () {
        var latest = state.feedback.length ? String(state.feedback[state.feedback.length - 1].at) : '';
        if (latest) {
          try { localStorage.setItem(FEEDBACK_SEEN_KEY, latest); } catch (e) { /* ignore */ }
        }
        updateFeedbackChip();
        $('#t-feedback-modal').close();
      });
    }
  }

  function wireCardModal() {
    var form = $('#t-card-form');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var id = state.activeCardId;
        if (!id) return;
        var title = $('#t-f-title').value.trim();
        if (!title) { $('#t-f-title').focus(); return; }
        var patch = {
          title: title,
          description: $('#t-f-desc').value,
          priority: $('#t-f-priority').value,
          assignee: $('#t-f-assignee').value,
          due: $('#t-f-due').value,
          labels: $('#t-f-labels').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean)
        };
        var targetCol = $('#t-f-column').value;
        if (targetCol) patch.columnId = targetCol;
        post({ type: 'taskUpdate', id: id, patch: patch });
        var modal = cardModal();
        if (modal && modal.open) modal.close();
      });
    }
    var cancel = $('#t-cancel-card');
    if (cancel) cancel.addEventListener('click', function () { cardModal().close(); });
    var del = $('#t-delete-card');
    if (del) {
      del.addEventListener('click', function () {
        var id = state.activeCardId;
        if (!id) return;
        askConfirm('删除该卡片？').then(function (ok) {
          if (!ok) return;
          post({ type: 'taskDelete', id: id });
          cardModal().close();
        });
      });
    }
    var push = $('#t-push-issue');
    if (push) {
      push.addEventListener('click', function () {
        if (state.activeCardId) post({ type: 'ghPush', cardId: state.activeCardId });
      });
    }
    var commentSend = $('#t-comment-send');
    if (commentSend) commentSend.addEventListener('click', submitComment);
    var commentText = $('#t-comment-text');
    if (commentText) {
      commentText.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          submitComment();
        }
      });
    }
  }

  /* ------------------------------ message handling ------------------------------ */

  window.addEventListener('message', function (event) {
    var message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'snapshot') {
      applySnapshot(message);
    } else if (message.type === 'taskBoard') {
      state.board = message.board || state.board;
      if (Array.isArray(message.feedback)) state.feedback = message.feedback;
      if (message.schedule) state.schedule = message.schedule;
      if (typeof message.ghRepo === 'string' && message.ghRepo !== state.ghRepo) {
        state.ghRepo = message.ghRepo;
        state.ghData = null;
        state.ghRequested = false;
      }
      updateGhStatus();
      updateScheduleInfo();
      renderRoster();
      renderTaskView();
      updateAlerts();
      updateFeedbackChip();
      var modal = cardModal();
      if (modal && modal.open && state.activeCardId) renderThread(state.activeCardId);
    } else if (message.type === 'ghConfig') {
      var nextGithubRepo = typeof message.repo === 'string' ? message.repo : '';
      var githubRepoChanged = nextGithubRepo !== state.ghRepo;
      state.ghRepo = nextGithubRepo;
      updateGhStatus();
      if (githubRepoChanged || message.reload) {
        state.ghData = null;
        state.ghRequested = false;
        if (state.viewMode === 'issues') renderTaskView();
      }
    } else if (message.type === 'ghIssues') {
      state.ghData = message.data;
      if (state.viewMode === 'issues') renderTaskView();
    } else if (message.type === 'ghError') {
      state.ghData = { error: message.error || 'gh failed' };
      if (state.viewMode === 'issues') renderTaskView();
    } else if (message.type === 'toast') {
      showToast(message.message || '', message.level);
    } else if (message.type === 'switchTab') {
      setTab(message.tab);
    }
  });

  /* ------------------------------ init ------------------------------ */

  function init() {
    var filter = $('#filter');
    if (filter) {
      filter.addEventListener('input', applyProgressFilter);
      if (state.tab === 'progress') filter.focus();
    }
    $$('#refresh, #t-refresh').forEach(function (button) {
      button.addEventListener('click', function () { post({ type: 'refresh' }); });
    });
    var teamToggle = $('#team-toggle');
    if (teamToggle) {
      teamToggle.addEventListener('click', function () {
        state.teamOpen = !state.teamOpen;
        applyTeamView();
      });
    }

    $$('.view-tab').forEach(function (tab) {
      tab.addEventListener('click', function () { setTab(tab.dataset.tab); });
    });

    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
      if (!target) return;
      var action = target.dataset.action;
      if (action === 'open-folder') {
        event.preventDefault();
        post({ type: 'openFolder', path: target.dataset.path || '' });
      } else if (action === 'open-session') {
        event.preventDefault();
        post({
          type: 'openSession',
          sessionId: target.dataset.id || '',
          root: target.dataset.root || '',
          title: target.dataset.title || ''
        });
      } else if (action === 'add-project-task') {
        event.preventDefault();
        post({
          type: 'addProjectTask',
          name: target.dataset.name || '',
          root: target.dataset.root || '',
          sessionTitle: target.dataset.session || ''
        });
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      var target = event.target;
      if (!target || target.dataset === undefined) return;
      if (target.dataset.action === 'open-folder') {
        event.preventDefault();
        post({ type: 'openFolder', path: target.dataset.path || '' });
      }
    });

    wireTaskControls();
    wireCardModal();
    renderRoster();
    renderTaskView();
    updateAlerts();
    updateFeedbackChip();
    updateGhStatus();
    updateScheduleInfo();
    renderPresetSelect();
    applyTeamView();
    applyProgressFilter();
    setTab(state.tab);
    post({ type: 'getBoard' });
  }

  init();
})();
