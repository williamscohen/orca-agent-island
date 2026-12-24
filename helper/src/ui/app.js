/* Agent Island floating-island UI. Embedded in the helper binary; no network. */
(function () {
  'use strict';

  var SVG_TEMPLATE =
    '<svg class="ring" viewBox="0 0 44 44" aria-hidden="true">' +
    '<circle class="ring-track" cx="22" cy="22" r="19"></circle>' +
    '<circle class="ring-arc" cx="22" cy="22" r="19"></circle>' +
    '</svg>';

  var COLORS = [
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#f97316',
    '#10b981',
    '#06b6d4',
    '#ef4444',
    '#6366f1',
    '#d946ef',
    '#f59e0b'
  ];

  var MAX_CAPSULE_ITEMS = 8;
  var HOVER_ENTER_DELAY_MS = 60;
  var HOVER_LEAVE_DELAY_MS = 150;
  var HEARTBEAT_INTERVAL_MS = 2000;
  var TOAST_DURATION_MS = 2600;
  var DRAG_START_THRESHOLD_PX = 4;

  var shell = document.getElementById('shell');
  var capsule = document.getElementById('capsule');
  var card = document.getElementById('card');
  var toastEl = document.getElementById('toast');

  var state = {
    theme: 'dark',
    dockEdge: 'right',
    expanded: false,
    monitorBot: true,
    visible: false,
    receivedAtLocal: Date.now(),
    snapshot: null
  };

  var seenItems = null;
  var toastTimer = null;
  var hoverEnterTimer = null;
  var hoverLeaveTimer = null;
  var elapsedTimer = null;
  var dragging = false;
  var dragStarted = false;
  var dragPointerId = null;
  var dragStartX = 0;
  var dragStartY = 0;
  var dragStartEdge = null;

  function send(message) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(JSON.stringify(message));
      }
    } catch (err) {
      /* IPC is unavailable during teardown; ignore. */
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function jsLength(s) {
    return s.length;
  }

  function textOr(value, fallback) {
    return typeof value === 'string' && value.length > 0 ? value : fallback;
  }

  function displayName(item) {
    var name = textOr(item.agent, '');
    if (!name) {
      name = textOr(item.botName, '');
    }
    if (!name) {
      name = textOr(item.workspaceName, '');
    }
    if (!name) {
      name = item.kind === 'bot' ? 'Bot' : 'Agent';
    }
    return name;
  }

  function taskTitle(item) {
    var title = textOr(item.title, '');
    if (!title) {
      title = textOr(item.subtitle, '');
    }
    if (!title) {
      title = textOr(item.workspaceName, displayName(item));
    }
    return title;
  }

  function initialOf(name) {
    var chars = Array.from(name.trim());
    if (chars.length === 0) {
      return '?';
    }
    return chars[0].toUpperCase();
  }

  function colorFor(name) {
    var hash = 0;
    for (var i = 0; i < name.length; i += 1) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return COLORS[hash % COLORS.length];
  }

  function isActive(item) {
    return item.state === 'working' || item.state === 'blocked' || item.state === 'waiting';
  }

  function isNeedsYou(item) {
    return item.state === 'blocked' || item.state === 'waiting';
  }

  function isUnreadFinished(item) {
    return item.unread === true && (item.state === 'done' || item.state === 'failed');
  }

  function priorityOf(item) {
    if (isNeedsYou(item)) {
      return 0;
    }
    if (isUnreadFinished(item)) {
      return 1;
    }
    if (item.state === 'working') {
      return 2;
    }
    return 3;
  }

  /* Stable sort by priority; ties keep worker order. */
  function sortedItems(items) {
    var indexed = [];
    for (var i = 0; i < items.length; i += 1) {
      indexed.push({ item: items[i], index: i, priority: priorityOf(items[i]) });
    }
    indexed.sort(function (a, b) {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      return a.index - b.index;
    });
    return indexed.map(function (entry) {
      return entry.item;
    });
  }

  function formatElapsed(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    if (total < 60) {
      return total + 's';
    }
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    if (minutes < 60) {
      return seconds > 0 ? minutes + 'm ' + (seconds < 10 ? '0' : '') + seconds + 's' : minutes + 'm';
    }
    var hours = Math.floor(minutes / 60);
    var remMinutes = minutes % 60;
    if (hours < 24) {
      return remMinutes > 0 ? hours + 'h ' + remMinutes + 'm' : hours + 'h';
    }
    var days = Math.floor(hours / 24);
    var remHours = hours % 24;
    return remHours > 0 ? days + 'd ' + remHours + 'h' : days + 'd';
  }

  function elapsedFor(item) {
    var base = typeof item.elapsedMs === 'number' && isFinite(item.elapsedMs) ? item.elapsedMs : 0;
    if (isActive(item)) {
      var drift = Math.max(0, Date.now() - state.receivedAtLocal);
      return base + drift;
    }
    return base;
  }

  function formatTokens(value) {
    if (typeof value !== 'number' || !isFinite(value) || value < 0) {
      return '';
    }
    if (value >= 1000000) {
      return (value / 1000000).toFixed(1) + 'M';
    }
    if (value >= 1000) {
      return (value / 1000).toFixed(1) + 'k';
    }
    return String(Math.round(value));
  }

  function summaryText(snapshot) {
    var counts = snapshot && isObject(snapshot.counts) ? snapshot.counts : null;
    var items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
    if (!counts) {
      return items.length + ' 项';
    }
    var parts = [];
    var active = (counts.working || 0) + (counts.blocked || 0) + (counts.waiting || 0);
    if (active > 0) {
      parts.push('进行中 ' + active);
    }
    if ((counts.needsYou || 0) > 0) {
      parts.push('需要你 ' + counts.needsYou);
    }
    if ((counts.unreadDone || 0) > 0) {
      parts.push('未读完成 ' + counts.unreadDone);
    }
    if (parts.length === 0) {
      parts.push('共 ' + (counts.total || items.length) + ' 项');
    }
    return parts.join(' · ');
  }

  function jump(id) {
    if (typeof id !== 'string' || id.length === 0) {
      return;
    }
    send({ type: 'jump', id: id });
  }

  function dismiss(id) {
    if (typeof id !== 'string' || id.length === 0) {
      return;
    }
    send({ type: 'dismiss', id: id });
  }

  function dismissAll() {
    send({ type: 'dismiss_all' });
  }

  /* ---------------- Capsule rendering ---------------- */

  function buildSlot(item) {
    var name = displayName(item);
    var slot = el('button', 'slot');
    slot.type = 'button';
    slot.setAttribute('data-id', item.id);
    slot.setAttribute('data-state', item.state);
    slot.setAttribute('data-unread', item.unread ? 'true' : 'false');
    slot.setAttribute('aria-label', name + ' · ' + taskTitle(item));
    slot.title = name + ' · ' + taskTitle(item);
    slot.innerHTML = SVG_TEMPLATE;

    var avatar = el('span', 'avatar', initialOf(name));
    avatar.style.backgroundColor = colorFor(name);
    slot.appendChild(avatar);

    if (item.state === 'done' && item.unread) {
      var check = el('span', 'badge', '✓');
      check.setAttribute('data-kind', 'check');
      slot.appendChild(check);
    } else if (item.state === 'done') {
      var doneDot = el('span', 'badge');
      doneDot.setAttribute('data-kind', 'dot');
      slot.appendChild(doneDot);
    } else if (item.state === 'failed') {
      var fail = el('span', 'badge', '!');
      fail.setAttribute('data-kind', 'fail');
      slot.appendChild(fail);
    } else if (isNeedsYou(item)) {
      var warn = el('span', 'badge');
      warn.setAttribute('data-kind', 'dot');
      slot.appendChild(warn);
    }

    slot.addEventListener('click', function (event) {
      event.stopPropagation();
      jump(item.id);
    });
    return slot;
  }

  function renderCapsule(items) {
    capsule.textContent = '';

    var grip = el('div', 'drag-handle');
    grip.setAttribute('aria-hidden', 'true');
    capsule.appendChild(grip);

    if (items.length === 0) {
      var idle = el('div', 'idle');
      idle.appendChild(el('i'));
      idle.appendChild(el('i'));
      idle.appendChild(el('i'));
      capsule.appendChild(idle);
      return;
    }

    var shown = items.slice(0, MAX_CAPSULE_ITEMS);
    for (var i = 0; i < shown.length; i += 1) {
      capsule.appendChild(buildSlot(shown[i]));
    }
    if (items.length > MAX_CAPSULE_ITEMS) {
      var overflow = el('div', 'overflow', '+' + (items.length - MAX_CAPSULE_ITEMS));
      overflow.title = '还有 ' + (items.length - MAX_CAPSULE_ITEMS) + ' 项，悬停查看';
      capsule.appendChild(overflow);
    }
  }

  /* ---------------- Card rendering ---------------- */

  function buildRow(item) {
    var name = displayName(item);
    var row = el('div', 'row');
    row.setAttribute('data-id', item.id);
    row.setAttribute('data-state', item.state);
    row.setAttribute('data-unread', item.unread ? 'true' : 'false');
    row.setAttribute('data-priority', String(priorityOf(item)));
    row.setAttribute('role', 'button');
    row.tabIndex = 0;

    var avatar = el('div', 'row-avatar', initialOf(name));
    avatar.style.backgroundColor = colorFor(name);
    var dot = el('span', 'row-dot');
    avatar.appendChild(dot);
    row.appendChild(avatar);

    var body = el('div', 'row-body');
    var top = el('div', 'row-top');
    top.appendChild(el('span', 'row-name', name));
    var time = el('span', 'row-time', formatElapsed(elapsedFor(item)));
    top.appendChild(time);
    body.appendChild(top);

    body.appendChild(el('div', 'row-title', taskTitle(item)));

    var question = textOr(item.question, '');
    if (question && (isNeedsYou(item) || item.kind === 'bot')) {
      body.appendChild(el('div', 'row-question', question));
    }

    var metaParts = [];
    var tokens = formatTokens(item.tokens);
    if (tokens) {
      metaParts.push(tokens + ' tokens');
    }
    if (typeof item.messageCount === 'number' && isFinite(item.messageCount) && item.messageCount > 0) {
      metaParts.push(Math.round(item.messageCount) + ' 条消息');
    }
    var subtitle = textOr(item.subtitle, '');
    if (subtitle && subtitle !== taskTitle(item)) {
      metaParts.push(subtitle);
    }
    if (metaParts.length > 0) {
      body.appendChild(el('div', 'row-meta', metaParts.join(' · ')));
    }
    row.appendChild(body);

    if (isUnreadFinished(item)) {
      var dismissBtn = el('button', 'row-dismiss', '×');
      dismissBtn.type = 'button';
      dismissBtn.title = '清除此通知';
      dismissBtn.setAttribute('aria-label', '清除此通知');
      dismissBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        dismiss(item.id);
      });
      row.appendChild(dismissBtn);
    }

    function onActivate(event) {
      if (event.type === 'keydown') {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        event.preventDefault();
      }
      jump(item.id);
    }
    row.addEventListener('click', onActivate);
    row.addEventListener('keydown', onActivate);
    return row;
  }

  function renderCard(snapshot, items) {
    card.textContent = '';

    var head = el('div', 'card-head');
    head.appendChild(el('div', 'card-title', 'Agent Island'));
    head.appendChild(el('div', 'card-summary', summaryText(snapshot)));

    var unreadCount = 0;
    for (var i = 0; i < items.length; i += 1) {
      if (isUnreadFinished(items[i])) {
        unreadCount += 1;
      }
    }
    if (unreadCount > 0) {
      var clear = el('button', 'clear-all', '全部清除');
      clear.type = 'button';
      clear.addEventListener('click', function (event) {
        event.stopPropagation();
        dismissAll();
      });
      head.appendChild(clear);
    }
    card.appendChild(head);

    if (items.length === 0) {
      card.appendChild(el('div', 'card-empty', '暂无进行中的任务'));
    } else {
      var list = el('div', 'card-list');
      for (var j = 0; j < items.length; j += 1) {
        list.appendChild(buildRow(items[j]));
      }
      card.appendChild(list);
    }

    if (!state.monitorBot) {
      card.appendChild(el('div', 'card-foot', 'Bot 监控已关闭（仅提示，不影响 Agent 任务）'));
    }
  }

  /* ---------------- Toast for newly completed items ---------------- */

  function detectNewCompletions(items) {
    if (!seenItems) {
      return [];
    }
    var fresh = [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (item.state === 'done' && item.unread === true) {
        var prev = seenItems[item.id];
        if (!prev || prev.state !== 'done' || prev.unread !== true) {
          fresh.push(item);
        }
      }
    }
    return fresh;
  }

  function showToast() {
    toastEl.hidden = false;
    toastEl.textContent = '已完成';
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
      toastTimer = null;
    }, TOAST_DURATION_MS);
  }

  /* ---------------- Render ---------------- */

  function render() {
    shell.setAttribute('data-theme', state.theme);
    shell.setAttribute('data-edge', state.dockEdge);
    shell.setAttribute('data-expanded', state.expanded ? 'true' : 'false');
    shell.setAttribute('data-visible', state.visible ? 'true' : 'false');

    var snapshot = state.snapshot;
    var items = snapshot && Array.isArray(snapshot.items) ? sortedItems(snapshot.items) : [];

    renderCapsule(items);

    if (state.expanded) {
      card.hidden = false;
      renderCard(snapshot, items);
    } else {
      card.hidden = true;
      card.textContent = '';
    }
  }

  function refreshElapsed() {
    if (!state.expanded) {
      return;
    }
    var snapshot = state.snapshot;
    var items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
    var rows = card.querySelectorAll('.row');
    for (var i = 0; i < items.length; i += 1) {
      if (!isActive(items[i])) {
        continue;
      }
      for (var j = 0; j < rows.length; j += 1) {
        if (rows[j].getAttribute('data-id') !== items[i].id) {
          continue;
        }
        var time = rows[j].querySelector('.row-time');
        if (time) {
          time.textContent = formatElapsed(elapsedFor(items[i]));
        }
        break;
      }
    }
  }

  /* ---------------- State from Rust ---------------- */

  function applyState(payload) {
    if (!isObject(payload)) {
      return;
    }
    var snapshot = isObject(payload.snapshot) ? payload.snapshot : null;
    if (snapshot && !Array.isArray(snapshot.items)) {
      snapshot = null;
    }

    var nextItems = snapshot ? snapshot.items : [];
    var freshDone = detectNewCompletions(nextItems);

    if (payload.theme === 'light' || payload.theme === 'dark') {
      state.theme = payload.theme;
    }
    if (payload.dockEdge === 'left' || payload.dockEdge === 'right' || payload.dockEdge === 'top') {
      // A drag whose settled dock edge changed has completed. State pushes
      // during the gesture (expanded collapse, snapshots) must not cancel a
      // pending pointer press or native drag.
      if (dragging && dragStarted && dragStartEdge !== null && payload.dockEdge !== dragStartEdge) {
        clearDragState();
      }
      state.dockEdge = payload.dockEdge;
    }
    state.expanded = payload.expanded === true;
    state.monitorBot = payload.monitorBot !== false;
    state.visible = payload.visible === true;
    if (typeof payload.receivedAtLocal === 'number' && isFinite(payload.receivedAtLocal)) {
      state.receivedAtLocal = payload.receivedAtLocal;
    }
    state.snapshot = snapshot;

    var map = {};
    for (var i = 0; i < nextItems.length; i += 1) {
      map[nextItems[i].id] = { state: nextItems[i].state, unread: nextItems[i].unread === true };
    }
    seenItems = map;

    render();

    if (freshDone.length > 0 && state.visible) {
      showToast();
    }
  }

  /* ---------------- Hover / drag / heartbeat ---------------- */

  function cancelHoverEnter() {
    if (hoverEnterTimer !== null) {
      clearTimeout(hoverEnterTimer);
      hoverEnterTimer = null;
    }
  }

  function cancelHoverLeave() {
    if (hoverLeaveTimer !== null) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
  }

  function requestExpand() {
    if (dragging || !state.visible) {
      return;
    }
    cancelHoverLeave();
    if (state.expanded) {
      return;
    }
    cancelHoverEnter();
    hoverEnterTimer = setTimeout(function () {
      hoverEnterTimer = null;
      if (!dragging) {
        send({ type: 'hover', hovered: true });
      }
    }, HOVER_ENTER_DELAY_MS);
  }

  function requestCollapse() {
    cancelHoverEnter();
    if (!state.expanded) {
      return;
    }
    cancelHoverLeave();
    hoverLeaveTimer = setTimeout(function () {
      hoverLeaveTimer = null;
      send({ type: 'hover', hovered: false });
    }, HOVER_LEAVE_DELAY_MS);
  }

  function clearDragState() {
    dragging = false;
    dragStarted = false;
    dragPointerId = null;
    dragStartEdge = null;
  }

  function beginDrag(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    dragStarted = false;
    dragPointerId = event.pointerId !== undefined ? event.pointerId : null;
    dragStartX = event.clientX || 0;
    dragStartY = event.clientY || 0;
    dragStartEdge = state.dockEdge;
    cancelHoverEnter();
    cancelHoverLeave();
  }

  function continueDrag(event) {
    if (!dragging || dragStarted) {
      return;
    }
    if (dragPointerId !== null && event.pointerId !== dragPointerId) {
      return;
    }
    var dx = (event.clientX || 0) - dragStartX;
    var dy = (event.clientY || 0) - dragStartY;
    if (dx * dx + dy * dy >= DRAG_START_THRESHOLD_PX * DRAG_START_THRESHOLD_PX) {
      dragStarted = true;
      // Collapse the expanded card only once the press becomes a real drag,
      // immediately before asking the native side to start tracking.
      send({ type: 'hover', hovered: false });
      send({ type: 'drag_start' });
    }
  }

  function endDrag(event) {
    if (!dragging) {
      return;
    }
    if (
      event &&
      dragPointerId !== null &&
      event.pointerId !== undefined &&
      event.pointerId !== dragPointerId
    ) {
      return;
    }
    clearDragState();
  }

  function bindEvents() {
    document.documentElement.addEventListener('mouseenter', requestExpand);
    document.documentElement.addEventListener('mouseleave', requestCollapse);

    capsule.addEventListener('pointerdown', function (event) {
      var target = event.target;
      if (target === capsule || (target && target.classList && target.classList.contains('drag-handle'))) {
        beginDrag(event);
      }
    });

    window.addEventListener('pointermove', continueDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', function () {
      /* Drag can end outside the window; make sure hover state is clean. */
      clearDragState();
    });
  }

  function startTimers() {
    setInterval(function () {
      send({ type: 'heartbeat', ts: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
    elapsedTimer = setInterval(refreshElapsed, 1000);
  }

  window.__agentIsland = {
    applyState: applyState
  };

  bindEvents();
  startTimers();
  send({ type: 'ready' });

  /* Keep the unused helper referenced for older webviews without String.length quirks. */
  void jsLength;
})();
