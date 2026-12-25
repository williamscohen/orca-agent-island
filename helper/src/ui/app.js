/* Agent Island floating-island UI. Embedded in the helper binary; no network. */
(function () {
  'use strict';

  var SVG_TEMPLATE =
    '<svg class="ring" viewBox="0 0 44 44" aria-hidden="true">' +
    '<circle class="ring-track" cx="22" cy="22" r="19"></circle>' +
    '<circle class="ring-arc" cx="22" cy="22" r="19"></circle>' +
    '</svg>';

  var BRAND_ICONS = {
    claude: {
      bg: '#D97757',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M12 3v4.6M12 16.4V21M3 12h4.6M16.4 12H21M5.64 5.64l3.25 3.25M15.11 15.11l3.25 3.25M18.36 5.64l-3.25 3.25M8.89 15.11l-3.25 3.25"/>' +
        '<circle fill="currentColor" cx="12" cy="12" r="2.1"/></svg>'
    },
    codex: {
      bg: '#10A37F',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<g fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round">' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5"/>' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5" transform="rotate(60 12 12)"/>' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5" transform="rotate(120 12 12)"/>' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5" transform="rotate(180 12 12)"/>' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5" transform="rotate(240 12 12)"/>' +
        '<ellipse cx="12" cy="7.6" rx="3.2" ry="5" transform="rotate(300 12 12)"/>' +
        '</g></svg>'
    },
    deepseek: {
      bg: '#4D6BFE',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="currentColor" fill-rule="evenodd" d="M2.7 13.4c2.2-4.2 6.1-6.3 10-5.5 1.8.4 3.3 1.4 4.4 2.9 1.1-1.3 2.2-2 3.2-2.2.3 1.6-.2 2.9-1.4 4 .8 3.6-2.3 6.3-6.6 6.3-4.1 0-8-1.9-9.6-5.5zM15.4 10.9a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z"/>' +
        '</svg>'
    },
    antigravity: {
      bg: '#2563EB',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4.2 19.3c2.1-5.2 4.7-10.3 7.8-15.5 3.1 5.2 5.7 10.3 7.8 15.5"/>' +
        '<path fill="currentColor" d="M9.5 15.8h5l1.1 2.6h-7.2z"/></svg>'
    },
    gemini: {
      bg: '#4285F4',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="currentColor" d="M12 2.2c.7 5.1 4.7 9.1 9.8 9.8-5.1.7-9.1 4.7-9.8 9.8-.7-5.1-4.7-9.1-9.8-9.8 5.1-.7 9.1-4.7 9.8-9.8z"/>' +
        '</svg>'
    },
    cursor: {
      bg: '#18181B',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M12 2.8l7.8 4.5v9.4L12 21.2l-7.8-4.5V7.3z"/>' +
        '<path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" d="M4.4 7.4L12 11.9l7.6-4.5M12 11.9v9"/>' +
        '</svg>'
    },
    opencode: {
      bg: '#334155',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<rect x="3" y="4.5" width="18" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.9"/>' +
        '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M7.4 9.6l3 2.4-3 2.4M12.4 15.1h4.2"/>' +
        '</svg>'
    },
    hermes: {
      bg: '#D97706',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="currentColor" d="M3 14.2c3.3.1 6.1 1.3 8.2 3.3l1.2 1.2-1.2 1.2-1.2-1.2c-1.7-1.7-3.9-2.7-6.7-3v-1.5zm3.1-4.9c3.5.3 6.5 1.7 8.8 4.2l1 1.1-1.1.9-.9-1c-2-2.2-4.6-3.4-7.8-3.7V9.3zm3.6-4.1c3 .4 5.5 1.7 7.4 4l1 1.2-1.1.8-.9-1c-1.7-1.9-3.9-3-6.4-3.4V5.2zm4.7-2.3c1.8.5 3.4 1.5 4.7 2.9l1 1.1-1.1.8-.9-1c-1.1-1.1-2.3-1.8-3.7-2.2V2.9z"/>' +
        '</svg>'
    },
    copilot: {
      bg: '#24292F',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M5.2 8.2C6.3 6 8.7 4.6 12 4.6s5.7 1.4 6.8 3.6c1 2.1.4 4.4-.9 6.3l-1.2 2c-.7 1.2-2 1.9-3.4 1.9H10.7c-1.4 0-2.7-.7-3.4-1.9l-1.2-2c-1.3-1.9-1.9-4.2-.9-6.3z"/>' +
        '<circle fill="currentColor" cx="9.2" cy="11.2" r="1.25"/><circle fill="currentColor" cx="14.8" cy="11.2" r="1.25"/>' +
        '<path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M9.7 15.2c1.5.8 3.1.8 4.6 0"/></svg>'
    },
    kimi: {
      bg: '#0EA5E9',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="currentColor" d="M14.8 3.1a8.8 8.8 0 1 0 6.1 9.5 6.8 6.8 0 0 1-6.1-9.5z"/>' +
        '<path fill="currentColor" d="M17.4 4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/></svg>'
    },
    qwen: {
      bg: '#6366F1',
      svg:
        '<svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" d="M18.4 8.2A8 8 0 1 0 19.1 13"/>' +
        '<path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" d="M14.1 14.1l5.4 5.4"/></svg>'
    }
  };

  var DEFAULT_AVATAR_BG = '#b3dbf4';
  var MAX_AVATAR_KEY_CHARS = 128;
  var MAX_AVATAR_EMOJI_CHARS = 16;
  var MAX_AVATAR_DATA_URI_CHARS = 220 * 1024;
  var AVATAR_KEY_RE = /^[A-Za-z0-9:._-]+$/;
  var AVATAR_BG_RE = /^#[0-9a-fA-F]{6}$/;
  var AVATAR_URI_RE = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/;

  var DEFAULT_METRICS = {
    capsuleThickness: 48,
    capsulePad: 8,
    slot: 36,
    avatar: 28,
    idleSlot: 30,
    badge: 13,
    shadowPad: 16,
    cardGap: 6,
    edgeMargin: 8,
    cardWidth: 286,
    cardHeight: 286,
    cardScale: 0.85
  };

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
    cardSide: 'left',
    expanded: false,
    monitorBot: true,
    visible: false,
    receivedAtLocal: Date.now(),
    position: null,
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
  var dragStartPosition = null;
  var suppressNextClick = false;
  var capsuleScrollOffset = 0;
  var avatarCache = Object.create(null);
  var failedAvatars = Object.create(null);

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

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

  function hasCachedAvatar(item) {
    var key = isValidAvatarKey(item.avatarKey) ? item.avatarKey : null;
    if (!key || failedAvatars[key]) {
      return false;
    }
    return isValidAvatarDataUri(avatarCache[key]);
  }

  function displayName(item) {
    var name;
    var preferBotName =
      item.kind === 'bot' ||
      (typeof item.botName === 'string' && item.botName.length > 0 && hasCachedAvatar(item));
    if (preferBotName) {
      name = textOr(item.botName, '');
      if (!name) {
        name = textOr(item.agent, '');
      }
      if (!name) {
        name = textOr(item.workspaceName, '');
      }
      return name || 'Bot';
    }
    name = textOr(item.agent, '');
    if (!name) {
      name = textOr(item.botName, '');
    }
    if (!name) {
      name = textOr(item.workspaceName, '');
    }
    return name || 'Agent';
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

  /* ---------------- Avatar validation and painting ---------------- */

  function isValidAvatarKey(key) {
    return (
      typeof key === 'string' &&
      key.length > 0 &&
      key.length <= MAX_AVATAR_KEY_CHARS &&
      AVATAR_KEY_RE.test(key)
    );
  }

  function isValidAvatarBg(bg) {
    return typeof bg === 'string' && AVATAR_BG_RE.test(bg);
  }

  function isValidAvatarEmoji(value) {
    return (
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= MAX_AVATAR_EMOJI_CHARS &&
      !/[\u0000-\u001f\u007f]/.test(value)
    );
  }

  function isValidAvatarDataUri(uri) {
    return (
      typeof uri === 'string' &&
      uri.length > 0 &&
      uri.length <= MAX_AVATAR_DATA_URI_CHARS &&
      AVATAR_URI_RE.test(uri)
    );
  }

  function normalizeAgent(agent) {
    return typeof agent === 'string' ? agent.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  }

  function brandSvgFor(agent) {
    var normalized = normalizeAgent(agent);
    if (!normalized) {
      return null;
    }
    if (normalized === 'dsh' || normalized === 'reasonix' || normalized.indexOf('deepseek') !== -1) {
      return BRAND_ICONS.deepseek;
    }
    if (normalized === 'agy' || normalized.indexOf('antigravity') !== -1) {
      return BRAND_ICONS.antigravity;
    }
    if (normalized === 'openai' || normalized.indexOf('codex') !== -1) {
      return BRAND_ICONS.codex;
    }
    if (normalized.indexOf('claude') !== -1) {
      return BRAND_ICONS.claude;
    }
    var keys = ['gemini', 'cursor', 'opencode', 'hermes', 'copilot', 'kimi', 'qwen'];
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      if (normalized.indexOf(key) !== -1) {
        return BRAND_ICONS[key];
      }
    }
    return null;
  }

  function avatarMode(item, name) {
    var key = isValidAvatarKey(item.avatarKey) ? item.avatarKey : null;
    if (key && !failedAvatars[key]) {
      var uri = avatarCache[key];
      if (isValidAvatarDataUri(uri)) {
        return {
          kind: 'image',
          key: key,
          uri: uri,
          bg: isValidAvatarBg(item.avatarBg) ? item.avatarBg : DEFAULT_AVATAR_BG
        };
      }
    }
    if (isValidAvatarEmoji(item.avatarEmoji)) {
      return { kind: 'emoji', text: item.avatarEmoji };
    }
    var brand = brandSvgFor(item.agent);
    if (brand) {
      return { kind: 'brand', svg: brand.svg, bg: brand.bg };
    }
    return { kind: 'initial', text: initialOf(name), bg: colorFor(name) };
  }

  function paintAvatar(container, item, name, isRow) {
    var dot = isRow ? container.querySelector('.row-dot') : null;
    container.textContent = '';
    var baseClass = isRow ? 'row-avatar' : 'avatar';
    container.className = baseClass;
    var mode = avatarMode(item, name);
    if (mode.kind === 'image') {
      container.setAttribute('data-avatar-key', mode.key);
      container.style.backgroundColor = mode.bg;
      var img = el('img', 'avatar-img');
      img.setAttribute('src', mode.uri);
      img.setAttribute('alt', '');
      img.setAttribute('draggable', 'false');
      img.addEventListener('error', function () {
        failedAvatars[mode.key] = true;
        paintAvatar(container, item, name, isRow);
      });
      container.appendChild(img);
    } else if (mode.kind === 'emoji') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-emoji';
      container.style.backgroundColor = 'transparent';
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    } else if (mode.kind === 'brand') {
      container.setAttribute('data-avatar-key', '');
      container.className = baseClass + ' avatar-brand';
      container.style.backgroundColor = mode.bg;
      var brand = el('span', 'avatar-glyph');
      brand.innerHTML = mode.svg;
      container.appendChild(brand);
    } else {
      container.setAttribute('data-avatar-key', '');
      container.style.backgroundColor = mode.bg;
      container.appendChild(el('span', 'avatar-glyph', mode.text));
    }
    container.__avatarInfo = { item: item, name: name, isRow: isRow };
    if (dot) {
      container.appendChild(dot);
    }
  }

  function repaintAvatarsFor(key) {
    var nodes = [];
    var slots = shell.querySelectorAll('.avatar');
    var rows = shell.querySelectorAll('.row-avatar');
    for (var i = 0; i < slots.length; i += 1) {
      nodes.push(slots[i]);
    }
    for (var j = 0; j < rows.length; j += 1) {
      nodes.push(rows[j]);
    }
    for (var k = 0; k < nodes.length; k += 1) {
      var info = nodes[k].__avatarInfo;
      if (!info) {
        continue;
      }
      if (info.item && info.item.avatarKey === key) {
        var newName = displayName(info.item);
        paintAvatar(nodes[k], info.item, newName, info.isRow);
        var nameEl = nodes[k].__rowNameEl;
        if (nameEl) {
          nameEl.textContent = newName;
        }
        var slotHost = nodes[k].__slotHost;
        if (slotHost) {
          var label = newName + ' · ' + taskTitle(info.item);
          slotHost.setAttribute('aria-label', label);
          slotHost.title = label;
        }
      }
    }
  }

  function setAvatar(key, dataUri) {
    if (!isValidAvatarKey(key) || !isValidAvatarDataUri(dataUri)) {
      return false;
    }
    avatarCache[key] = dataUri;
    delete failedAvatars[key];
    repaintAvatarsFor(key);
    return true;
  }

  /* ---------------- Layout scale and card side ---------------- */

  function setCssVar(name, value) {
    if (shell.style && typeof shell.style.setProperty === 'function') {
      shell.style.setProperty(name, value);
    } else if (shell.style) {
      shell.style[name] = value;
    }
  }

  function metricNumber(metrics, names, fallback) {
    for (var i = 0; i < names.length; i += 1) {
      if (hasOwn(metrics, names[i])) {
        var value = metrics[names[i]];
        if (typeof value === 'number' && isFinite(value) && value > 0 && value <= 4000) {
          return value;
        }
      }
    }
    return fallback;
  }

  function applyMetrics(payload) {
    var metrics = isObject(payload.metrics) ? payload.metrics : {};
    var thickness = metricNumber(metrics, ['capsuleThickness', 'capsule_thickness'], DEFAULT_METRICS.capsuleThickness);
    var pad = metricNumber(metrics, ['capsulePad', 'capsule_pad'], DEFAULT_METRICS.capsulePad);
    var slot = metricNumber(metrics, ['slot', 'slotSize', 'slot_size'], DEFAULT_METRICS.slot);
    var avatar = metricNumber(metrics, ['avatar', 'avatarSize', 'avatar_size'], DEFAULT_METRICS.avatar);
    var idleSlot = metricNumber(metrics, ['idleSlot', 'idle_slot'], DEFAULT_METRICS.idleSlot);
    var badge = metricNumber(metrics, ['badge', 'badgeSize', 'badge_size'], DEFAULT_METRICS.badge);
    var shadowPad = metricNumber(metrics, ['shadowPad', 'shadow_pad'], DEFAULT_METRICS.shadowPad);
    var cardGap = metricNumber(metrics, ['cardGap', 'card_gap'], DEFAULT_METRICS.cardGap);
    var edgeMargin = metricNumber(metrics, ['edgeMargin', 'edge_margin'], DEFAULT_METRICS.edgeMargin);
    var cardWidth = metricNumber(metrics, ['cardWidth', 'card_width'], DEFAULT_METRICS.cardWidth);
    var cardHeight = metricNumber(metrics, ['cardHeight', 'card_height'], DEFAULT_METRICS.cardHeight);
    var cardScale = metricNumber(metrics, ['cardScale', 'card_scale'], DEFAULT_METRICS.cardScale);
    setCssVar('--capsule-thickness', thickness + 'px');
    setCssVar('--capsule-pad', pad + 'px');
    setCssVar('--slot-size', slot + 'px');
    setCssVar('--avatar-size', avatar + 'px');
    setCssVar('--idle-slot', idleSlot + 'px');
    setCssVar('--badge-size', badge + 'px');
    setCssVar('--shadow-pad', shadowPad + 'px');
    setCssVar('--card-gap', cardGap + 'px');
    setCssVar('--edge-margin', edgeMargin + 'px');
    setCssVar('--card-width', cardWidth + 'px');
    setCssVar('--card-height', cardHeight + 'px');
    setCssVar('--card-scale', String(cardScale));
  }

  function defaultCardSide(edge) {
    if (edge === 'left') {
      return 'right';
    }
    if (edge === 'top') {
      return 'bottom';
    }
    if (edge === 'bottom') {
      return 'top';
    }
    return 'left';
  }

  function validCardSide(value) {
    return value === 'left' || value === 'right' || value === 'top' || value === 'bottom';
  }

  function safePosition(value) {
    if (
      isObject(value) &&
      typeof value.x === 'number' &&
      typeof value.y === 'number' &&
      isFinite(value.x) &&
      isFinite(value.y) &&
      Math.abs(value.x) <= 100000 &&
      Math.abs(value.y) <= 100000
    ) {
      return { x: value.x, y: value.y };
    }
    return null;
  }

  function positionKey(position) {
    if (!position) {
      return 'null';
    }
    return position.x + ',' + position.y;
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

    var avatar = el('span', 'avatar');
    paintAvatar(avatar, item, name, false);
    avatar.__slotHost = slot;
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
      if (suppressNextClick) {
        suppressNextClick = false;
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        return;
      }
      jump(item.id);
    });
    return slot;
  }

  function capsuleMaxOffset(itemCount) {
    return Math.max(0, itemCount - MAX_CAPSULE_ITEMS);
  }

  function clampCapsuleOffset(itemCount) {
    if (!isFinite(capsuleScrollOffset)) {
      capsuleScrollOffset = 0;
    }
    capsuleScrollOffset = Math.max(0, Math.min(capsuleMaxOffset(itemCount), Math.round(capsuleScrollOffset)));
    return capsuleScrollOffset;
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
      clampCapsuleOffset(0);
      return;
    }

    clampCapsuleOffset(items.length);
    var shown = items.slice(capsuleScrollOffset, capsuleScrollOffset + MAX_CAPSULE_ITEMS);
    for (var i = 0; i < shown.length; i += 1) {
      capsule.appendChild(buildSlot(shown[i]));
    }
    if (items.length > MAX_CAPSULE_ITEMS) {
      var atBottom = capsuleScrollOffset >= capsuleMaxOffset(items.length);
      var remaining = items.length - (capsuleScrollOffset + MAX_CAPSULE_ITEMS);
      var overflow = el('button', 'overflow', atBottom ? '▲' : '+' + remaining);
      overflow.type = 'button';
      var overflowLabel = atBottom
        ? '已到底部，点击展开全部详情'
        : '还有 ' + remaining + ' 项，点击展开全部详情';
      overflow.title = overflowLabel;
      overflow.setAttribute('aria-label', overflowLabel);
      overflow.addEventListener('click', function (event) {
        if (typeof event.stopPropagation === 'function') {
          event.stopPropagation();
        }
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        if (suppressNextClick) {
          suppressNextClick = false;
          return;
        }
        cancelHoverEnter();
        cancelHoverLeave();
        send({ type: 'hover', hovered: !state.expanded });
      });
      capsule.appendChild(overflow);
    }
  }

  function currentSortedItems() {
    var snapshot = state.snapshot;
    return snapshot && Array.isArray(snapshot.items) ? sortedItems(snapshot.items) : [];
  }

  function scrollCapsule(deltaY, deltaX) {
    var items = currentSortedItems();
    if (items.length <= MAX_CAPSULE_ITEMS) {
      return false;
    }
    var delta = typeof deltaY === 'number' && deltaY !== 0 ? deltaY : deltaX;
    if (typeof delta !== 'number' || delta === 0 || !isFinite(delta)) {
      return false;
    }
    var next = Math.max(
      0,
      Math.min(capsuleMaxOffset(items.length), capsuleScrollOffset + (delta > 0 ? 1 : -1))
    );
    if (next === capsuleScrollOffset) {
      return false;
    }
    capsuleScrollOffset = next;
    renderCapsule(items);
    return true;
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

    var avatar = el('div', 'row-avatar');
    var dot = el('span', 'row-dot');
    avatar.appendChild(dot);
    paintAvatar(avatar, item, name, true);
    row.appendChild(avatar);

    var body = el('div', 'row-body');
    var top = el('div', 'row-top');
    var nameEl = el('span', 'row-name', name);
    avatar.__rowNameEl = nameEl;
    top.appendChild(nameEl);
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
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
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
        var prev = hasOwn(seenItems, item.id) ? seenItems[item.id] : null;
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
    shell.setAttribute('data-card-side', state.cardSide);
    shell.setAttribute('data-expanded', state.expanded ? 'true' : 'false');
    shell.setAttribute('data-visible', state.visible ? 'true' : 'false');

    var snapshot = state.snapshot;
    var items = snapshot && Array.isArray(snapshot.items) ? sortedItems(snapshot.items) : [];
    clampCapsuleOffset(items.length);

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

    applyMetrics(payload);

    if (payload.theme === 'light' || payload.theme === 'dark') {
      state.theme = payload.theme;
    }
    var edgeChangedDuringDrag = false;
    if (
      payload.dockEdge === 'left' ||
      payload.dockEdge === 'right' ||
      payload.dockEdge === 'top' ||
      payload.dockEdge === 'bottom'
    ) {
      // A drag whose settled dock edge changed has completed. State pushes
      // during the gesture (expanded collapse, snapshots) must not cancel a
      // pending pointer press or native drag.
      if (dragging && dragStarted && dragStartEdge !== null && payload.dockEdge !== dragStartEdge) {
        edgeChangedDuringDrag = true;
      }
      state.dockEdge = payload.dockEdge;
    }

    var hasPosition = hasOwn(payload, 'position');
    var nextPosition = hasPosition ? safePosition(payload.position) : state.position;
    var positionChangedDuringDrag =
      dragging &&
      dragStarted &&
      dragStartPosition !== null &&
      hasPosition &&
      positionKey(nextPosition) !== dragStartPosition;
    if (edgeChangedDuringDrag || positionChangedDuringDrag) {
      clearDragState();
    }
    state.position = nextPosition;

    state.cardSide = validCardSide(payload.cardSide)
      ? payload.cardSide
      : defaultCardSide(state.dockEdge);
    state.expanded = payload.expanded === true;
    state.monitorBot = payload.monitorBot !== false;
    state.visible = payload.visible === true;
    if (typeof payload.receivedAtLocal === 'number' && isFinite(payload.receivedAtLocal)) {
      state.receivedAtLocal = payload.receivedAtLocal;
    }
    state.snapshot = snapshot;
    clampCapsuleOffset(nextItems.length);

    var map = Object.create(null);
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
    dragStartPosition = null;
  }

  function beginDrag(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    suppressNextClick = false;
    dragging = true;
    dragStarted = false;
    dragPointerId = event.pointerId !== undefined ? event.pointerId : null;
    dragStartX = event.clientX || 0;
    dragStartY = event.clientY || 0;
    dragStartEdge = state.dockEdge;
    dragStartPosition = positionKey(state.position);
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
      suppressNextClick = true;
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

    capsule.addEventListener('pointerenter', requestExpand);

    // Any press inside the capsule (background, drag grip, or a slot) can
    // become a drag; releases below the 4px threshold still act as clicks.
    capsule.addEventListener('pointerdown', beginDrag);
    capsule.addEventListener('wheel', function (event) {
      if (dragging) {
        return;
      }
      var handled = scrollCapsule(event.deltaY, event.deltaX);
      if (handled && typeof event.preventDefault === 'function') {
        event.preventDefault();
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
    applyState: applyState,
    setAvatar: setAvatar
  };

  bindEvents();
  startTimers();
  send({ type: 'ready' });

  /* Keep the unused helper referenced for older webviews without String.length quirks. */
  void jsLength;
})();
