'use strict';

const { ItemView, Notice, Platform, setIcon } = require('obsidian');
const M = require('../model/belongings');
const { searchIcons, getIconLabel } = require('../model/icons');
const { BelongingsStore } = require('../store');
const { normalizeSettings, resolveTheme, moneyParts, moneyText } = require('../settings');
const { h, clear } = require('../ui/dom');
const { MotionController, DUR, STAGGER, STAGGER_LIMIT } = require('../ui/motion');

const VIEW_TYPE = 'goods-belongings';
const STATUS_CLASS = Object.freeze({
  '使用中': 'use',
  '闲置': 'idle',
  '已转卖': 'sold',
  '已丢弃': 'drop',
});
const EXTRA_FILTER_EXITED = '已离场';
const UNDO_MS = 6000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function safeSetIcon(el, name) {
  if (typeof setIcon === 'function') {
    try {
      setIcon(el, name);
      return;
    } catch (_) {
      // 图标名不存在或宿主不支持时退回文字占位
    }
  }
  el.textContent = '·';
}

function showNotice(message) {
  if (typeof Notice === 'function') new Notice(message);
}

/**
 * 真机移动端：Obsidian 顶栏（标题 + 状态栏）会浮在 .view-content 上方。
 * 量出顶栏底边压住视图的那一段，写成 --guwu-inset-top，由宿主 padding-top 让出来。
 * 平板或桌面顶栏不压内容时算出来为 0，不会凭空多出一块空白。
 */
function fitHostInsets(host, mobile) {
  if (!host || !host.style) return;
  if (!mobile) {
    host.style.removeProperty('--guwu-inset-top');
    return;
  }
  let top = 0;
  try {
    host.style.setProperty('--guwu-inset-top', '0px');
    top = Math.max(0, Math.round(host.getBoundingClientRect().top || 0));
  } catch (_) { top = 0; }
  let chrome = 0;
  try {
    for (const el of document.querySelectorAll('.mobile-navbar, .mobile-header, .view-header')) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.bottom > 0 && r.bottom < 400) chrome = Math.max(chrome, r.bottom);
    }
  } catch (_) { chrome = 0; }
  let inset = chrome > 0 ? Math.max(0, chrome - top) : (top <= 8 ? 96 : 0);
  if (inset > 260) inset = 0;
  host.style.setProperty('--guwu-inset-top', Math.round(inset) + 'px');
}

class BelongingsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.store = plugin.store || new BelongingsStore({ vault: plugin.app.vault });
    this._ownsStore = !plugin.store;
    this.settings = normalizeSettings(plugin.settings || {});
    this.state = {
      filter: this.settings.defaultFilter || '全部',
      query: '',
      year: '全部年份',
      sort: this.settings.defaultSort || 'recent',
      items: [],
      error: null,
      loaded: false,
    };
    this._refs = {};
    this._unwatch = null;
    this._cssRef = null;
    this._now = () => new Date();
    this._overlays = [];
    this._detailEntry = null;
    this._detailId = null;
    this._contextMenu = null;
    this._undoTimer = null;
    this._undoAction = null;
    this._docKeyHandler = null;
    this._docClickHandler = null;
    this._motion = new MotionController();
    this._kpiPrev = null;
    this._kpiSig = '';
    this._didIntro = false;
    this._sortMenuOpen = false;
    this._cardPool = new Map();
    this._toolsYearsKey = null;
    this._toolsSortKey = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return 'goods';
  }

  getIcon() {
    return 'archive';
  }

  async onOpen() {
    if (this.contentEl && this.contentEl.classList) this.contentEl.classList.add('guwu-host');
    this._settingsToState();
    this._buildSkeleton();
    this._fitMobileInsets();
    this._bindEvents();
    this._bindDocumentEvents();
    this._bindHostTheme();
    this._onResize = () => this._fitMobileInsets();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this._onResize);
      window.addEventListener('orientationchange', this._onResize);
    }
    if (typeof this.store.watch === 'function') {
      this._unwatch = this.store.watch((snapshot, err) => this._onExternalChange(snapshot, err));
    }
    await this.reload();
  }

  async onClose() {
    if (this._onResize && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
      this._onResize = null;
    }
    if (this.contentEl && this.contentEl.style) this.contentEl.style.removeProperty('--guwu-inset-top');
    this._clearUndo();
    this._closeSortMenu();
    this._closeContextMenu();
    this._closeAllOverlays();
    this._motion.cancelAll();
    if (this._docKeyHandler) {
      document.removeEventListener('keydown', this._docKeyHandler, true);
      this._docKeyHandler = null;
    }
    if (this._docClickHandler) {
      document.removeEventListener('mousedown', this._docClickHandler, true);
      this._docClickHandler = null;
    }
    if (this._unwatch) {
      this._unwatch();
      this._unwatch = null;
    }
    if (this._cssRef && this.app && this.app.workspace && typeof this.app.workspace.offref === 'function') {
      this.app.workspace.offref(this._cssRef);
      this._cssRef = null;
    }
    if (this._ownsStore && this.store && typeof this.store.close === 'function') this.store.close();
    if (this.contentEl && this.contentEl.classList) this.contentEl.classList.remove('guwu-host');
    clear(this.contentEl);
  }

  _fitMobileInsets() {
    const mobile = !!((Platform && Platform.isMobile) || (this.app && this.app.isMobile));
    fitHostInsets(this.contentEl, mobile);
  }

  _settingsToState() {
    this.settings = normalizeSettings(this.plugin.settings || {});
    this.state.filter = this.settings.defaultFilter;
    this.state.sort = this.settings.defaultSort;
  }

  refreshSettings() {
    this.settings = normalizeSettings(this.plugin.settings || {});
    this.render({ silent: true });
  }

  _buildSkeleton() {
    const root = h('div', { class: 'guwu-root', tabindex: '-1' });
    root.setAttribute('data-guwu-skin', 'C');

    const stampCount = h('div', { class: 'guwu-stamp-count' });
    const stampMeta = h('div', { class: 'guwu-stamp-meta' });
    const mobileHead = h('div', { class: 'guwu-mobile-head' }, stampCount, stampMeta);

    const heroTitle = h('h1', { class: 'guwu-hero-title' });
    const slogan = h('p', { class: 'guwu-slogan' });
    const kpis = h('div', { class: 'guwu-kpis' });
    const hero = h('header', { class: 'guwu-hero' },
      h('div', { class: 'guwu-eyebrow', text: 'goods · BELONGINGS' }),
      heroTitle,
      slogan,
      kpis,
    );

    const chips = h('div', { class: 'guwu-chips', role: 'group', 'aria-label': '状态筛选' });

    const searchIcon = h('span', { class: 'guwu-search-icon', 'aria-hidden': 'true' });
    safeSetIcon(searchIcon, 'search');
    const searchInput = h('input', {
      type: 'search',
      class: 'guwu-search-input',
      placeholder: '搜名称、分类或描述…',
      'aria-label': '搜索物品',
      autocomplete: 'off',
    });
    const searchClear = h('button', {
      type: 'button',
      class: 'guwu-search-clear',
      'aria-label': '清除搜索',
      title: '清除搜索',
      text: '×',
      hidden: true,
    });
    const searchWrap = h('label', { class: 'guwu-search' }, searchIcon, searchInput, searchClear);

    const yearSelect = h('select', { class: 'guwu-select', 'aria-label': '按购入年份筛选' });
    const yearWrap = h('label', { class: 'guwu-field guwu-year' },
      h('span', { class: 'guwu-field-label', text: '年份' }),
      yearSelect,
    );

    const sortWrap = h('div', { class: 'guwu-sort', role: 'group', 'aria-label': '排序方式' });
    const sortTrigger = h('button', {
      type: 'button', class: 'guwu-sort-trigger', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': '排序方式',
    });
    const sortMenu = h('div', { class: 'guwu-sort-menu', role: 'listbox', 'aria-label': '排序方式', hidden: true });
    const mobileSort = h('div', { class: 'guwu-mobile-sort' }, sortTrigger, sortMenu);
    const addBtn = h('button', { type: 'button', class: 'guwu-btn-add', text: '＋ 记一笔' });

    const tools = h('div', { class: 'guwu-tools' }, searchWrap, yearWrap, sortWrap, mobileSort, addBtn);
    const countNote = h('p', { class: 'guwu-count-note' });
    const errorBox = h('div', { class: 'guwu-error', role: 'alert', hidden: true });
    const grid = h('div', { class: 'guwu-grid' });
    const undoBar = h('div', { class: 'guwu-undo-bar', role: 'status', 'aria-live': 'polite', hidden: true });
    const mobileAddBtn = h('button', { type: 'button', class: 'guwu-mobile-add', text: '＋ 记一笔' });

    root.appendChild(mobileHead);
    root.appendChild(hero);
    root.appendChild(chips);
    root.appendChild(tools);
    root.appendChild(countNote);
    root.appendChild(errorBox);
    root.appendChild(grid);
    root.appendChild(undoBar);
    root.appendChild(mobileAddBtn);

    clear(this.contentEl);
    this.contentEl.appendChild(root);

    this._refs = {
      root, mobileHead, stampCount, stampMeta, hero, tools,
      heroTitle, slogan, kpis, chips, searchInput, searchClear, yearSelect, sortWrap,
      mobileSort, sortTrigger, sortMenu, addBtn, mobileAddBtn,
      countNote, errorBox, grid, undoBar,
    };
    this._cardPool = new Map();
    this._kpiSig = '';
    this._toolsYearsKey = null;
    this._toolsSortKey = null;
    this._lastItems = null;
    this._lastSummary = null;
    this._lastYears = null;
    this._lastToday = '';
  }

  _bindEvents() {
    const r = this._refs;

    r.chips.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-filter]') : null;
      if (!btn) return;
      const next = btn.getAttribute('data-filter');
      this.state.filter = this.state.filter === next ? '全部' : next;
      this.render({ flip: true });
    });

    r.kpis.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-kpi-filter]') : null;
      if (!btn) return;
      const target = btn.getAttribute('data-kpi-filter');
      if (!target) return;
      this.state.filter = this.state.filter === target ? '全部' : target;
      this.render({ flip: true });
    });

    r.searchInput.addEventListener('input', () => {
      this.state.query = r.searchInput.value;
      // 搜索只影响列表和计数，不重建 KPI / 标签 / 工具行；打字时不抓卡片位置做 FLIP，避免每键触发整页布局
      this.render({ listOnly: true });
    });

    r.searchClear.addEventListener('click', () => {
      this.state.query = '';
      r.searchInput.value = '';
      r.searchInput.focus();
      this.render({ listOnly: true, flip: true });
    });

    r.yearSelect.addEventListener('change', () => {
      this.state.year = r.yearSelect.value || '全部年份';
      this.render({ listOnly: true, flip: true });
    });

    r.sortWrap.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-sort]') : null;
      if (!btn) return;
      const sort = btn.getAttribute('data-sort');
      if (M.SORTS.includes(sort)) {
        this.state.sort = sort;
        this.render({ listOnly: true, flip: true });
      }
    });

    r.sortTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this._sortMenuOpen) this._closeSortMenu();
      else this._openSortMenu();
    });

    r.sortMenu.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-sort]') : null;
      if (!btn) return;
      const sort = btn.getAttribute('data-sort');
      this._closeSortMenu();
      if (M.SORTS.includes(sort)) {
        this.state.sort = sort;
        this.render({ listOnly: true, flip: true });
      }
    });

    r.addBtn.addEventListener('click', () => this._openForm({ mode: 'add' }));
    r.mobileAddBtn.addEventListener('click', () => this._openForm({ mode: 'add' }));

    r.errorBox.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.guwu-error-reload') : null;
      if (!btn) return;
      this.reload();
    });

    r.grid.addEventListener('click', (e) => {
      const card = e.target && e.target.closest ? e.target.closest('.guwu-card') : null;
      if (!card) return;
      if (typeof card.focus === 'function') card.focus({ preventScroll: true });
      this.openDetail(card.getAttribute('data-id'));
    });

    r.grid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target && e.target.closest ? e.target.closest('.guwu-card') : null;
      if (!card) return;
      e.preventDefault();
      this.openDetail(card.getAttribute('data-id'));
    });

    r.grid.addEventListener('contextmenu', (e) => {
      const card = e.target && e.target.closest ? e.target.closest('.guwu-card') : null;
      if (!card) return;
      e.preventDefault();
      this._openContextMenu(card.getAttribute('data-id'), e);
    });
  }

  _bindDocumentEvents() {
    this._docKeyHandler = (e) => {
      if (e.key !== 'Escape') return;
      if (this._sortMenuOpen) {
        e.preventDefault();
        e.stopPropagation();
        this._closeSortMenu();
        return;
      }
      if (this._contextMenu) {
        e.preventDefault();
        e.stopPropagation();
        this._closeContextMenu();
        return;
      }
      const top = this._topOverlay();
      if (!top) return;
      e.preventDefault();
      e.stopPropagation();
      top.requestClose();
    };
    document.addEventListener('keydown', this._docKeyHandler, true);

    this._docClickHandler = (e) => {
      if (this._sortMenuOpen && this._refs.mobileSort && !this._refs.mobileSort.contains(e.target)) {
        this._closeSortMenu();
      }
      if (!this._contextMenu) return;
      if (this._contextMenu.contains(e.target)) return;
      this._closeContextMenu();
    };
    document.addEventListener('mousedown', this._docClickHandler, true);
  }

  _bindHostTheme() {
    if (this.app && this.app.workspace && typeof this.app.workspace.on === 'function') {
      this._cssRef = this.app.workspace.on('css-change', () => this.applyTheme());
    }
  }

  _hostPrefersDark() {
    const body = document.body;
    const docEl = document.documentElement;
    return !!((body && body.classList.contains('theme-dark')) || (docEl && docEl.classList.contains('theme-dark')));
  }

  applyTheme() {
    if (!this._refs.root) return;
    const theme = resolveTheme(this.settings.theme, this._hostPrefersDark());
    this._refs.root.setAttribute('data-theme', theme);
    this._refs.root.setAttribute('data-guwu-skin', this.settings.skin || 'C');
  }

  async reload() {
    try {
      const snapshot = await this.store.load();
      this.state.items = snapshot.items;
      this.state.error = null;
      this.state.loaded = true;
    } catch (err) {
      this.state.error = err;
      this.state.loaded = true;
    }
    this.render();
  }

  _onExternalChange(snapshot, err) {
    if (err) {
      this.state.error = err;
      this.state.loaded = true;
      this.render({ silent: true });
      return;
    }
    this._clearUndo();
    this.state.items = snapshot.items;
    this.state.error = null;
    this.state.loaded = true;
    this.render({ silent: true });
    if (this._detailEntry) {
      const current = this._findItem(this._detailId);
      if (current) this._renderDetailInto(this._detailEntry, current);
      else this._removeOverlay(this._detailEntry);
    }
  }

  _findItem(id) {
    return this.state.items.find((it) => it.id === id) || null;
  }

  _visibleItems(today) {
    const items = this.state.items;
    let list;
    if (this.state.filter === EXTRA_FILTER_EXITED) {
      list = items.filter((it) => M.isExited(it.current_status));
    } else {
      list = M.filterByStatus(items, this.state.filter);
    }
    list = M.filterBySearch(list, this.state.query);
    list = M.filterByYear(list, this.state.year);
    return M.sortItems(list, this.state.sort, today || M.formatDate(this._now()));
  }

  _viewModel(options = {}) {
    const { listOnly = false } = options;
    const items = this.state.items;
    const today = M.formatDate(this._now());
    const reuse = listOnly && this._lastSummary && this._lastItems === items && this._lastToday === today;
    const years = reuse && this._lastYears ? this._lastYears : M.availableYears(items);
    if (this.state.year !== '全部年份' && !years.includes(this.state.year)) this.state.year = '全部年份';
    const summary = reuse ? this._lastSummary : M.computeSummary(items, today);
    const list = this._visibleItems(today);
    if (!listOnly || !reuse) {
      this._lastItems = items;
      this._lastToday = today;
      this._lastYears = years;
      this._lastSummary = summary;
    }
    return { items, today, years, summary, list, reuse };
  }

  render(options = {}) {
    const { silent = false, flip = false, oldRects = null, listOnly = false } = options;
    const r = this._refs;
    if (!r.root) return;
    const beforeRects = (!silent && flip) ? (oldRects || this._captureCardRects()) : null;
    const intro = !silent && !listOnly && !this._didIntro;
    this.applyTheme();
    const vm = this._viewModel({ listOnly });
    const errorOnly = !!this.state.error && vm.items.length === 0;
    this._setErrorOnly(errorOnly);
    if (errorOnly) {
      this._renderError();
      return;
    }
    // 列表局部渲染的前提是物品列表和日期都没变；跨天或数据变更时退回完整渲染，避免 KPI / 印章头停在旧值
    const mustFull = !listOnly || !vm.reuse;
    if (mustFull) {
      this._renderMobileHead(vm);
      this._renderHero(vm);
      this._renderKpis(vm, { animate: !silent });
      this._renderChips(vm);
      this._renderTools(vm);
      this._renderCountNote(vm);
      this._renderError();
    } else {
      this._renderHero(vm);
      this._renderTools(vm);
      this._renderCountNote(vm);
    }
    this._renderGrid(vm, { silent, intro, flipRects: beforeRects });
    if (intro) this._playTitleIntro();
    this._didIntro = true;
  }

  _captureCardRects() {
    const rects = new Map();
    const grid = this._refs.grid;
    if (!grid) return rects;
    for (const card of grid.children) {
      if (!card.classList || !card.classList.contains('guwu-card')) continue;
      const id = card.getAttribute('data-id');
      if (!id || typeof card.getBoundingClientRect !== 'function') continue;
      const rect = card.getBoundingClientRect();
      rects.set(id, { left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    }
    return rects;
  }

  _playTitleIntro() {
    const title = this._refs.heroTitle;
    if (!title) return;
    this._motion.animate(title, [
      { clipPath: 'inset(0 100% 0 0)' },
      { clipPath: 'inset(0 0 0 0)' },
    ], { duration: DUR.reveal, easing: 'ease-out', fill: 'none' });
  }

  _animateCardIn(card, delay = 0, duration = DUR.shift) {
    if (!card) return;
    this._motion.animate(card, [
      { transform: 'translateY(8px)', boxShadow: '0 0 0 0 var(--guwu-ink)' },
      { transform: 'translateY(0)', boxShadow: '4px 4px 0 0 var(--guwu-ink)' },
    ], { duration, delay, easing: 'ease-out', fill: 'backwards' });
  }

  _bumpCard(id) {
    const card = this._refs.grid ? this._refs.grid.querySelector(`.guwu-card[data-id="${id}"]`) : null;
    if (!card) return;
    this._motion.animate(card, [
      { transform: 'scale(1.02)', boxShadow: '6px 6px 0 0 var(--guwu-ink)' },
      { transform: 'scale(1)', boxShadow: '4px 4px 0 0 var(--guwu-ink)' },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'none' });
  }

  _statusColor(status) {
    return {
      '使用中': 'var(--guwu-ink)',
      '闲置': 'var(--guwu-muted)',
      '已转卖': 'var(--guwu-accent)',
      '已丢弃': 'var(--guwu-line)',
    }[status] || 'var(--guwu-ink)';
  }

  _playStatusMotion(id, oldStatus, newStatus) {
    const card = this._refs.grid ? this._refs.grid.querySelector(`.guwu-card[data-id="${id}"]`) : null;
    if (!card || oldStatus === newStatus || !this._motion.enabled(card)) return;

    const oldColor = this._statusColor(oldStatus);
    const newColor = this._statusColor(newStatus);
    card.classList.add('is-status-wiping');
    card.style.setProperty('--guwu-status-old', oldColor);

    const wipe = document.createElement('span');
    wipe.className = 'guwu-status-wipe';
    wipe.setAttribute('aria-hidden', 'true');
    wipe.style.background = newColor;
    card.appendChild(wipe);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (wipe.parentNode) wipe.parentNode.removeChild(wipe);
      card.classList.remove('is-status-wiping');
      card.style.removeProperty('--guwu-status-old');
    };

    const anim = this._motion.animate(wipe, [
      { transform: 'scaleY(0)' },
      { transform: 'scaleY(1)' },
    ], { duration: DUR.shift, easing: 'ease-out', fill: 'forwards' });
    if (anim) {
      this._motion.wait(anim, DUR.shift).then(cleanup);
    } else {
      cleanup();
      return;
    }

    this._motion.animate(card, [
      { boxShadow: `4px 4px 0 0 ${newColor}` },
      { boxShadow: '4px 4px 0 0 var(--guwu-ink)' },
    ], { duration: DUR.statusShadow, easing: 'ease-out', fill: 'none', replace: false });
  }

  _animateCardExit(card) {
    if (!card || !this._motion.enabled(card)) return Promise.resolve();
    const color = card.classList.contains('off') ? 'var(--guwu-line)' : 'var(--guwu-ink)';
    const anim = this._motion.animate(card, [
      { transform: 'scale(1)', opacity: 1, boxShadow: `4px 4px 0 0 ${color}` },
      { transform: 'scale(0.96)', opacity: 0, boxShadow: `0 0 0 0 ${color}` },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'forwards' });
    return this._motion.wait(anim, DUR.micro);
  }

  _openSortMenu() {
    const { sortMenu, sortTrigger } = this._refs;
    if (!sortMenu || !sortTrigger) return;
    this._sortMenuOpen = true;
    sortMenu.hidden = false;
    sortTrigger.setAttribute('aria-expanded', 'true');
    this._motion.animate(sortMenu, [
      { opacity: '0', transform: 'translateY(-4px)' },
      { opacity: '1', transform: 'translateY(0)' },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'none' });
  }

  _closeSortMenu() {
    const { sortMenu, sortTrigger } = this._refs;
    this._sortMenuOpen = false;
    if (sortMenu) {
      this._motion.cancelWithin(sortMenu);
      sortMenu.hidden = true;
    }
    if (sortTrigger) sortTrigger.setAttribute('aria-expanded', 'false');
  }

  _renderMobileHead(vm) {
    const { stampCount, stampMeta } = this._refs;
    if (!stampCount || !stampMeta) return;
    const summary = vm.summary;
    const unit = this.settings.amountUnit;
    clear(stampCount);
    stampCount.appendChild(document.createTextNode(String(summary.inStockCount)));
    stampCount.appendChild(h('i', { text: '在库' }));
    stampMeta.textContent = `投入 ${moneyText(summary.inStockSum, unit)} · 日均 ${moneyText(summary.dailyCost, unit, { daily: true })}`;
  }

  _renderHero(vm) {
    const { heroTitle, slogan } = this._refs;
    heroTitle.textContent = this.state.filter;
    slogan.textContent = 'goods — NOTHING MORE, NOTHING LESS';
  }

  _renderKpis(vm, { animate = true } = {}) {
    const box = this._refs.kpis;
    const { summary } = vm;
    const unit = this.settings.amountUnit;
    const sig = [summary.inStockCount, summary.inStockSum, summary.dailyCost, summary.exitedCount, summary.recovered, unit].join('|');
    if (this._kpiSig === sig && box.children.length) {
      this._syncKpiPressed();
      if (!animate) {
        // 静默重渲要直接落终态：停掉可能还在滚的数字并写回最终值，不重建 KPI 节点
        this._motion.cancelNumber('count');
        this._motion.cancelNumber('inStockSum');
        this._motion.cancelNumber('dailyCost');
        const nums = box.querySelectorAll('.guwu-kpi-num');
        if (nums[0]) nums[0].textContent = String(summary.inStockCount);
        if (nums[1]) nums[1].textContent = moneyParts(summary.inStockSum, unit).text;
        if (nums[2]) nums[2].textContent = moneyParts(summary.dailyCost, unit, { daily: true }).text;
      }
      this._kpiPrev = {
        count: summary.inStockCount,
        inStockSum: summary.inStockSum,
        dailyCost: summary.dailyCost,
      };
      return;
    }
    clear(box);
    this._kpiSig = sig;
    const prev = this._kpiPrev || { count: 0, inStockSum: 0, dailyCost: 0 };

    if (!animate) {
      for (const key of ['count', 'inStockSum', 'dailyCost']) this._motion.cancelNumber(key);
    }

    const addKpi = ({ label, filter, accent, staticKpi, build }) => {
      const clickable = !!filter && !staticKpi;
      const el = clickable
        ? h('button', { type: 'button', class: 'guwu-kpi is-clickable', 'data-kpi-filter': filter })
        : h('div', { class: 'guwu-kpi' + (staticKpi ? ' is-static' : '') });
      const b = h('b', { class: accent ? 'guwu-us' : null });
      build(b);
      el.appendChild(b);
      el.appendChild(h('span', { class: 'guwu-kpi-label', text: label }));
      if (clickable) {
        const pressed = this.state.filter === filter;
        el.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        el.setAttribute('aria-label', `${label}，点击筛选`);
      }
      box.appendChild(el);
    };

    const setAndRoll = (key, numEl, from, to, format) => {
      numEl.textContent = format(to);
      if (!animate) return;
      this._motion.rollNumber(key, numEl, { from, to, format, duration: DUR.number });
    };

    addKpi({
      label: '在库件数',
      filter: '资产',
      build: (b) => {
        const num = h('span', { class: 'guwu-kpi-num' });
        b.appendChild(num);
        b.appendChild(h('i', { text: '件' }));
        setAndRoll('count', num, prev.count, summary.inStockCount, (v) => String(Math.round(v)));
      },
    });
    addKpi({
      label: '在库投入',
      filter: '资产',
      build: (b) => {
        const parts = moneyParts(summary.inStockSum, unit);
        if (parts.prefix) b.appendChild(h('small', { class: 'guwu-kpi-affix', text: parts.prefix }));
        const num = h('span', { class: 'guwu-kpi-num' });
        b.appendChild(num);
        if (parts.suffix) b.appendChild(h('small', { class: 'guwu-kpi-affix', text: parts.suffix }));
        setAndRoll('inStockSum', num, prev.inStockSum, summary.inStockSum, (v) => moneyParts(v, unit).text);
      },
    });
    addKpi({
      label: '日均成本',
      accent: true,
      staticKpi: true,
      build: (b) => {
        const parts = moneyParts(summary.dailyCost, unit, { daily: true });
        if (parts.prefix) b.appendChild(h('small', { class: 'guwu-kpi-affix', text: parts.prefix }));
        const num = h('span', { class: 'guwu-kpi-num' });
        b.appendChild(num);
        if (parts.suffix) b.appendChild(h('small', { class: 'guwu-kpi-affix', text: parts.suffix }));
        setAndRoll('dailyCost', num, prev.dailyCost, summary.dailyCost, (v) => moneyParts(v, unit, { daily: true }).text);
      },
    });
    addKpi({
      label: '已离场 · 回收',
      filter: EXTRA_FILTER_EXITED,
      build: (b) => {
        b.appendChild(document.createTextNode(String(summary.exitedCount)));
        b.appendChild(h('i', { text: '件' }));
        b.appendChild(document.createTextNode(' · ' + moneyText(summary.recovered, unit)));
      },
    });

    this._kpiPrev = {
      count: summary.inStockCount,
      inStockSum: summary.inStockSum,
      dailyCost: summary.dailyCost,
    };
  }

  _syncKpiPressed() {
    const box = this._refs.kpis;
    if (!box) return;
    for (const el of box.querySelectorAll('[data-kpi-filter]')) {
      const pressed = this.state.filter === el.getAttribute('data-kpi-filter');
      el.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    }
  }

  _renderChips(vm) {
    const box = this._refs.chips;
    clear(box);
    for (const filter of M.FILTERS) {
      const active = this.state.filter === filter;
      const btn = h('button', {
        type: 'button',
        class: 'guwu-chip' + (active ? ' on' : ''),
        'data-filter': filter,
        'aria-pressed': active ? 'true' : 'false',
      }, filter, h('i', { text: String(vm.summary.counts[filter] || 0) }));
      box.appendChild(btn);
    }
  }

  _renderTools(vm) {
    const r = this._refs;
    const yearsKey = vm.years.join('\u0001');
    if (this._toolsYearsKey !== yearsKey) {
      clear(r.yearSelect);
      r.yearSelect.appendChild(h('option', { value: '全部年份', text: '全部年份' }));
      for (const y of vm.years) r.yearSelect.appendChild(h('option', { value: y, text: y }));
      this._toolsYearsKey = yearsKey;
    }
    if (r.yearSelect.value !== this.state.year) r.yearSelect.value = this.state.year;

    if (this._toolsSortKey !== this.state.sort) {
      clear(r.sortWrap);
      for (const sort of M.SORTS) {
        const active = this.state.sort === sort;
        r.sortWrap.appendChild(h('button', {
          type: 'button',
          class: 'guwu-sort-btn' + (active ? ' on' : ''),
          'data-sort': sort,
          'aria-pressed': active ? 'true' : 'false',
          text: M.SORT_LABELS[sort],
        }));
      }

      clear(r.sortMenu);
      for (const sort of M.SORTS) {
        const active = this.state.sort === sort;
        r.sortMenu.appendChild(h('button', {
          type: 'button',
          class: 'guwu-sort-option' + (active ? ' on' : ''),
          role: 'option',
          'aria-selected': active ? 'true' : 'false',
          'data-sort': sort,
          text: M.SORT_LABELS[sort],
        }));
      }
      r.sortTrigger.textContent = `排序：${M.SORT_LABELS[this.state.sort]}`;
      this._toolsSortKey = this.state.sort;
    }
    const expanded = this._sortMenuOpen ? 'true' : 'false';
    if (r.sortTrigger.getAttribute('aria-expanded') !== expanded) r.sortTrigger.setAttribute('aria-expanded', expanded);

    if (r.searchInput.value !== this.state.query) r.searchInput.value = this.state.query;
    const clearHidden = this.state.query === '';
    if (r.searchClear.hidden !== clearHidden) r.searchClear.hidden = clearHidden;
  }

  _renderCountNote(vm) {
    this._refs.countNote.textContent = `${this.state.filter} · ${vm.list.length} 件`;
  }

  _setErrorOnly(on) {
    const r = this._refs;
    if (!r || !r.root) return;
    r.root.classList.toggle('is-error-only', on);
    for (const el of [r.mobileHead, r.hero, r.chips, r.tools, r.countNote, r.grid, r.mobileAddBtn]) {
      if (el) el.hidden = on;
    }
    if (on && r.grid) {
      this._motion.cancelWithin(r.grid);
      clear(r.grid);
    }
  }

  _renderError() {
    const box = this._refs.errorBox;
    const err = this.state.error;
    if (!err) {
      box.hidden = true;
      clear(box);
      return;
    }
    box.hidden = false;
    clear(box);
    const isParse = err.code === 'GUWU_PARSE';
    const message = err && err.message ? err.message : String(err);
    box.appendChild(h('strong', { class: 'guwu-error-title', text: isParse ? '记录文件格式有误' : '记录文件读取失败' }));
    box.appendChild(h('p', { class: 'guwu-error-text', text: message }));
    if (isParse) {
      box.appendChild(h('p', { class: 'guwu-error-text', text: '未写入任何内容，请手动修正后再重新加载。' }));
    }
    box.appendChild(h('button', { type: 'button', class: 'guwu-error-reload', text: '重新加载' }));
  }

  _renderGrid(vm, { silent = false, intro = false, flipRects = null } = {}) {
    const grid = this._refs.grid;
    this._motion.cancelWithin(grid);
    grid.classList.remove('is-empty');

    const pool = this._cardPool || (this._cardPool = new Map());
    const liveIds = new Set(vm.items.map((it) => it.id));
    for (const id of [...pool.keys()]) {
      if (!liveIds.has(id)) pool.delete(id);
    }

    if (vm.items.length === 0) {
      grid.classList.add('is-empty');
      this._replaceGridChildren(grid, this._emptyState('还没有物品'));
      return;
    }
    if (vm.list.length === 0) {
      grid.classList.add('is-empty');
      const emptyHint = this.state.query.trim() !== '' ? '清除搜索或换个筛选条件' : '换个筛选条件';
      this._replaceGridChildren(grid, this._emptyState('没有符合条件的物品', emptyHint));
      return;
    }

    const cards = [];
    for (let idx = 0; idx < vm.list.length; idx += 1) {
      const item = vm.list[idx];
      let card = pool.get(item.id);
      if (!card) {
        card = this._renderCard(item, idx, vm.today);
        pool.set(item.id, card);
      } else {
        this._applyCard(card, item, idx, vm.today);
      }
      cards.push(card);
    }
    const frag = document.createDocumentFragment();
    for (const card of cards) frag.appendChild(card);
    this._replaceGridChildren(grid, frag);

    if (silent) return;

    if (intro) {
      cards.forEach((card, idx) => {
        if (idx < STAGGER_LIMIT) this._animateCardIn(card, idx * STAGGER, DUR.shift);
      });
      return;
    }

    if (flipRects) {
      for (const card of cards) {
        const id = card.getAttribute('data-id');
        const old = flipRects.get(id);
        if (!old) {
          this._animateCardIn(card, 0, DUR.micro);
          continue;
        }
        const rect = card.getBoundingClientRect();
        const dx = old.left - rect.left;
        const dy = old.top - rect.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        this._motion.animate(card, [
          { transform: `translate(${dx}px, ${dy}px)` },
          { transform: 'translate(0, 0)' },
        ], { duration: DUR.shift, easing: 'ease-out', fill: 'none' });
      }
    }
  }

  _replaceGridChildren(grid, node) {
    if (typeof grid.replaceChildren === 'function') {
      grid.replaceChildren(node);
      return;
    }
    clear(grid);
    grid.appendChild(node);
  }

  _emptyState(title, text) {
    const box = h('div', { class: 'guwu-empty' },
      h('div', { class: 'guwu-empty-title', text: title }),
    );
    if (text) box.appendChild(h('p', { class: 'guwu-empty-text', text: text }));
    return box;
  }

  _moneyNode(value, options = {}) {
    const parts = moneyParts(value, this.settings.amountUnit, options);
    const node = document.createDocumentFragment();
    if (parts.prefix) node.appendChild(h('small', { class: 'guwu-money-prefix', text: parts.prefix }));
    node.appendChild(h('span', { class: 'guwu-money-value', text: parts.text }));
    if (parts.suffix) node.appendChild(h('small', { class: 'guwu-money-suffix', text: parts.suffix }));
    return node;
  }

  _renderCard(item, idx, today) {
    const refs = {
      num: h('span', { class: 'guwu-card-num' }),
      status: h('span', { class: 'guwu-st' }),
      icon: h('div', { class: 'guwu-card-icon', 'aria-hidden': 'true' }),
      name: h('h3', { class: 'guwu-card-name' }),
      price: h('div', { class: 'guwu-card-price' }),
      meta: h('div', { class: 'guwu-card-meta' }),
      metaLeft: h('span', { class: 'guwu-card-meta-left' }),
      metaRight: h('span', { class: 'guwu-card-meta-right' }),
    };
    refs.meta.appendChild(refs.metaLeft);
    refs.meta.appendChild(refs.metaRight);
    const card = h('article', {
      class: 'guwu-card',
      'data-id': item.id,
      role: 'button',
      tabindex: '0',
    },
      h('div', { class: 'guwu-card-head' }, refs.num, refs.status),
      refs.icon,
      refs.name,
      refs.price,
      refs.meta,
    );
    card._guwu = {
      ...refs,
      numText: null,
      nameText: null,
      statusKey: null,
      iconKey: null,
      priceKey: null,
      metaKey: null,
      aria: null,
      off: null,
    };
    this._applyCard(card, item, idx, today);
    return card;
  }

  _applyCard(card, item, idx, today) {
    const s = card._guwu;
    if (!s) return;
    const exited = M.isExited(item.current_status);
    const categoryRaw = item.category && item.category.trim ? item.category.trim() : '';
    const iconKey = item.icon
      ? `i:${item.icon}`
      : (categoryRaw ? `c:${Array.from(categoryRaw)[0] || ''}` : 'p:');

    if (s.off !== exited) {
      card.classList.toggle('off', exited);
      s.off = exited;
    }
    const statusKey = `${item.current_status}|${STATUS_CLASS[item.current_status] || 'drop'}`;
    if (s.statusKey !== statusKey) {
      card.setAttribute('data-status', item.current_status);
      s.status.className = `guwu-st guwu-st--${STATUS_CLASS[item.current_status] || 'drop'}`;
      s.status.textContent = item.current_status;
      s.statusKey = statusKey;
    }

    const numText = `NO.${pad2(idx + 1)} — ${M.categoryLabel(item)}`;
    if (s.numText !== numText) {
      s.num.textContent = numText;
      s.num.title = M.categoryLabel(item);
      s.numText = numText;
    }

    if (s.nameText !== item.name) {
      s.name.textContent = item.name;
      s.nameText = item.name;
    }

    if (s.iconKey !== iconKey) {
      clear(s.icon);
      if (item.icon) {
        safeSetIcon(s.icon, item.icon);
      } else if (categoryRaw) {
        s.icon.textContent = Array.from(categoryRaw)[0] || '';
      } else {
        safeSetIcon(s.icon, 'package');
      }
      s.iconKey = iconKey;
    }

    const unit = this.settings.amountUnit;
    const priceKey = `${unit}|${item.purchase_price}`;
    if (s.priceKey !== priceKey) {
      clear(s.price);
      s.price.appendChild(this._moneyNode(item.purchase_price));
      s.priceKey = priceKey;
    }

    const days = M.companionDays(item, today);
    let metaKey;
    if (M.isInStock(item.current_status)) {
      metaKey = `in|${item.purchase_date}|${days}|${moneyText(M.dailyCost(item, today), unit, { daily: true })}`;
    } else {
      metaKey = `out|${item.current_status}|${item.purchase_date}|${days}|${item.exit_date || ''}|${item.sold_price === null || item.sold_price === undefined ? '' : item.sold_price}|${unit}`;
    }
    if (s.metaKey !== metaKey) {
      clear(s.metaLeft);
      clear(s.metaRight);
      if (M.isInStock(item.current_status)) {
        s.metaLeft.textContent = `${item.purchase_date} 起 · ${days} 天`;
        s.metaRight.appendChild(document.createTextNode('日均 '));
        const acc = h('b', { class: 'acc' });
        acc.appendChild(this._moneyNode(M.dailyCost(item, today), { daily: true }));
        s.metaRight.appendChild(acc);
      } else {
        s.metaLeft.appendChild(h('span', {
          class: 'guwu-meta-range',
          text: `${item.purchase_date} 起 · 陪伴 ${days} 天`,
        }));
        s.metaLeft.appendChild(h('span', {
          class: 'guwu-meta-exit',
          text: `至 ${item.exit_date || '—'}`,
        }));
        if (item.current_status === '已转卖' && item.sold_price !== null) {
          s.metaRight.appendChild(document.createTextNode('售出 '));
          const acc = h('b', { class: 'acc' });
          acc.appendChild(this._moneyNode(item.sold_price));
          s.metaRight.appendChild(acc);
        } else if (item.current_status === '已转卖') {
          s.metaRight.textContent = '未记售价';
        }
      }
      s.metaKey = metaKey;
    }

    const aria = `${item.name}，${item.current_status}，${moneyText(item.purchase_price, unit)}`;
    if (s.aria !== aria) {
      card.setAttribute('aria-label', aria);
      s.aria = aria;
    }
  }

  async _syncAfterWrite({ oldRects = null } = {}) {
    const rects = oldRects || this._captureCardRects();
    const snapshot = await this.store.load();
    this.state.items = snapshot.items;
    this.state.error = null;
    this.state.loaded = true;
    this.render({ flip: true, oldRects: rects });
  }

  _clearUndo() {
    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    this._undoAction = null;
    const bar = this._refs.undoBar;
    if (bar) {
      bar.hidden = true;
      clear(bar);
    }
  }

  _showUndo(message, action) {
    this._clearUndo();
    const bar = this._refs.undoBar;
    if (!bar) return;
    bar.appendChild(h('span', { class: 'guwu-undo-text', text: message }));
    const btn = h('button', { type: 'button', class: 'guwu-undo-btn', text: '撤销' });
    btn.addEventListener('click', async () => {
      const act = this._undoAction;
      this._clearUndo();
      if (typeof act !== 'function') return;
      try {
        await act();
      } catch (err) {
        showNotice('没撤销成功：' + (err && err.message ? err.message : String(err)));
        try { await this._syncAfterWrite(); } catch (_) { /* ignore */ }
      }
    });
    bar.appendChild(btn);
    bar.hidden = false;
    this._undoAction = action;
    this._undoTimer = setTimeout(() => this._clearUndo(), UNDO_MS);
  }

  _closeAllOverlays() {
    while (this._overlays.length) {
      const entry = this._overlays.pop();
      entry.destroy();
    }
    this._detailEntry = null;
    this._syncOverlayLayers();
  }

  _focusableIn(panel) {
    if (!panel || typeof panel.querySelectorAll !== 'function') return [];
    return [...panel.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hidden && !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true');
  }

  _focusInitial(entry) {
    if (!entry || !entry.panel) return;
    const list = this._focusableIn(entry.panel);
    if (list.length) list[0].focus();
    else if (typeof entry.panel.focus === 'function') entry.panel.focus();
  }

  _setOverlayInert(el, on) {
    if (!el) return;
    if (on) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      if (el.getAttribute('aria-hidden') === 'true') el.removeAttribute('aria-hidden');
    }
  }

  // 弹窗打开时把背景设为 inert，只有最上层弹窗可交互；撤销条保持可点，避免刚改完状态就点不到撤销
  _syncOverlayLayers() {
    const root = this._refs && this._refs.root;
    if (!root) return;
    const top = this._topOverlay();
    for (const child of [...root.children]) {
      if (!child) continue;
      if (child.classList.contains('guwu-overlay')) {
        this._setOverlayInert(child, !!top && child !== top.overlay);
      } else if (child.classList.contains('guwu-undo-bar')) {
        this._setOverlayInert(child, false);
      } else {
        this._setOverlayInert(child, !!top);
      }
    }
  }

  _restoreOverlayFocus(entry) {
    if (!entry) return;
    const top = this._topOverlay();
    const opener = entry.opener;
    const canFocus = (el) => !!(el && el.isConnected && typeof el.focus === 'function' && el !== document.body);
    if (top) {
      if (canFocus(opener) && top.panel.contains(opener)) opener.focus();
      else if (typeof top.panel.focus === 'function') top.panel.focus();
      return;
    }
    if (canFocus(opener)) {
      opener.focus();
      return;
    }
    const add = this._refs && this._refs.addBtn;
    if (canFocus(add) && !add.closest('[hidden]')) {
      add.focus();
      return;
    }
    const mobileAdd = this._refs && this._refs.mobileAddBtn;
    if (canFocus(mobileAdd) && !mobileAdd.closest('[hidden]')) {
      mobileAdd.focus();
      return;
    }
    const root = this._refs && this._refs.root;
    if (root && typeof root.focus === 'function') root.focus();
  }

  _openOverlay({ overlayClass = '', panelClass = '', ariaLabel = '' } = {}) {
    const active = document.activeElement;
    const opener = active && active !== document.body ? active : null;
    const overlay = h('div', { class: 'guwu-overlay ' + overlayClass });
    const panel = h('div', {
      class: 'guwu-modal-panel ' + panelClass,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': ariaLabel || 'goods 弹窗',
      tabindex: '-1',
    });
    overlay.appendChild(panel);
    const root = this._refs.root;
    root.appendChild(overlay);
    const entry = {
      overlay,
      panel,
      opener,
      requestClose: () => this._removeOverlay(entry),
      focusInitial: () => this._focusInitial(entry),
      destroy: () => { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); },
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) entry.requestClose();
    });
    overlay.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || this._topOverlay() !== entry) return;
      const list = this._focusableIn(panel);
      if (!list.length) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const current = document.activeElement;
      if (!panel.contains(current) || current === panel) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    });
    this._motion.animate(overlay, [
      { opacity: '0' },
      { opacity: '1' },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'none' });
    this._motion.animate(panel, [
      { transform: 'translateY(12px)' },
      { transform: 'translateY(0)' },
    ], { duration: DUR.shift, easing: 'ease-out', fill: 'none', replace: false });
    this._motion.animate(panel, [
      { opacity: '0' },
      { opacity: '1' },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'none', replace: false });
    this._overlays.push(entry);
    this._syncOverlayLayers();
    if (typeof panel.focus === 'function') panel.focus({ preventScroll: true });
    Promise.resolve().then(() => {
      if (!this._overlays.includes(entry) || this._topOverlay() !== entry) return;
      const focused = document.activeElement;
      if (focused && focused !== panel && panel.contains(focused)) return;
      entry.focusInitial();
    });
    return entry;
  }

  _removeOverlay(entry) {
    if (!entry) return;
    const wasTop = this._topOverlay() === entry;
    const idx = this._overlays.indexOf(entry);
    if (idx >= 0) this._overlays.splice(idx, 1);
    if (this._detailEntry === entry) {
      this._detailEntry = null;
      this._detailId = null;
    }
    this._motion.cancelWithin(entry.overlay);
    entry.destroy();
    this._syncOverlayLayers();
    if (wasTop) this._restoreOverlayFocus(entry);
  }

  _topOverlay() {
    return this._overlays[this._overlays.length - 1] || null;
  }

  _closeContextMenu() {
    if (this._contextMenu) {
      this._motion.cancelWithin(this._contextMenu);
      if (this._contextMenu.parentNode) this._contextMenu.parentNode.removeChild(this._contextMenu);
      this._contextMenu = null;
    }
  }

  _openContextMenu(id, event) {
    this._closeContextMenu();
    const item = this._findItem(id);
    if (!item) return;
    const menu = h('div', { class: 'guwu-context-menu', role: 'menu' });

    for (const status of M.STATUSES) {
      if (status === item.current_status) continue;
      menu.appendChild(h('button', {
        type: 'button',
        class: 'guwu-context-item',
        role: 'menuitem',
        'data-action': 'status',
        'data-status': status,
        text: `标记为${status}`,
      }));
    }
    menu.appendChild(h('div', { class: 'guwu-context-sep' }));
    menu.appendChild(h('button', { type: 'button', class: 'guwu-context-item', role: 'menuitem', 'data-action': 'edit', text: '编辑' }));
    menu.appendChild(h('button', { type: 'button', class: 'guwu-context-item is-danger', role: 'menuitem', 'data-action': 'delete', text: '删除' }));

    menu.addEventListener('click', async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      this._closeContextMenu();
      if (action === 'status') {
        await this._changeStatus(id, btn.getAttribute('data-status'));
      } else if (action === 'edit') {
        const current = this._findItem(id) || item;
        this._openForm({ mode: 'edit', item: current });
      } else if (action === 'delete') {
        await this._deleteItem(id);
      }
    });

    const x = event && typeof event.clientX === 'number' ? event.clientX : 0;
    const y = event && typeof event.clientY === 'number' ? event.clientY : 0;
    const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
    menu.style.left = `${Math.max(8, Math.min(x, vw - 208))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, vh - 240))}px`;
    this._refs.root.appendChild(menu);
    this._contextMenu = menu;
    this._motion.animate(menu, [
      { opacity: '0', transform: 'translateY(-4px)' },
      { opacity: '1', transform: 'translateY(0)' },
    ], { duration: DUR.micro, easing: 'ease-out', fill: 'none' });
  }

  async _changeStatus(id, target) {
    const item = this._findItem(id);
    if (!item || item.current_status === target || !M.STATUSES.includes(target)) return;
    const before = { ...item };
    const next = M.transitionItem(item, target, { now: this._now(), today: M.formatDate(this._now()) });
    try {
      await this.store.update(next);
      await this._syncAfterWrite();
      this._playStatusMotion(id, before.current_status, target);
      if (this._detailEntry) {
        const current = this._findItem(id);
        if (current) this._renderDetailInto(this._detailEntry, current);
      }
      this._showUndo(`已标记为「${target}」`, async () => {
        await this.store.update(before);
        await this._syncAfterWrite();
        this._playStatusMotion(id, target, before.current_status);
        if (this._detailEntry) {
          const current = this._findItem(id);
          if (current) this._renderDetailInto(this._detailEntry, current);
        }
      });
    } catch (err) {
      showNotice('没保存成功：' + (err && err.message ? err.message : String(err)));
      try { await this._syncAfterWrite(); } catch (_) { /* ignore */ }
    }
  }

  async _deleteItem(id) {
    const item = this._findItem(id);
    if (!item) return;
    const idx = this.state.items.findIndex((it) => it.id === id);
    const nextId = idx >= 0 && this.state.items[idx + 1] ? this.state.items[idx + 1].id : null;
    const card = this._refs.grid ? this._refs.grid.querySelector(`.guwu-card[data-id="${id}"]`) : null;
    try {
      await this.store.remove(id);
      if (this._detailEntry) {
        const detail = this._detailEntry;
        this._detailId = null;
        this._removeOverlay(detail);
      }
      const oldRects = this._captureCardRects();
      if (card) await this._animateCardExit(card);
      await this._syncAfterWrite({ oldRects });
      this._showUndo(`已删除「${item.name}」`, async () => {
        if (typeof this.store.restore === 'function') await this.store.restore(item, nextId);
        else await this.store.add(item);
        await this._syncAfterWrite();
        this._bumpCard(item.id);
      });
    } catch (err) {
      showNotice('没删除成功：' + (err && err.message ? err.message : String(err)));
      try { await this._syncAfterWrite(); } catch (_) { /* ignore */ }
    }
  }

  openDetail(id) {
    const item = this._findItem(id);
    if (!item) return;
    if (this._detailEntry) this._removeOverlay(this._detailEntry);
    this._detailId = id;
    const entry = this._openOverlay({
      overlayClass: 'guwu-detail-overlay',
      panelClass: 'guwu-detail-panel',
      ariaLabel: '物品详情',
    });
    entry.requestClose = () => this._removeOverlay(entry);
    this._detailEntry = entry;
    this._renderDetailInto(entry, item);
  }

  _field(label, valueNode) {
    const val = h('div', { class: 'guwu-detail-value' });
    if (valueNode && typeof valueNode === 'object' && valueNode.nodeType) val.appendChild(valueNode);
    else val.textContent = String(valueNode);
    return h('div', { class: 'guwu-detail-field' },
      h('div', { class: 'guwu-detail-label', text: label }),
      val,
    );
  }

  _renderDetailInto(entry, item) {
    const panel = entry.panel;
    clear(panel);
    const today = M.formatDate(this._now());
    const days = M.companionDays(item, today);
    const daily = M.dailyCost(item, today);
    const unit = this.settings.amountUnit;
    const inStock = M.isInStock(item.current_status);

    const closeBtn = h('button', { type: 'button', class: 'guwu-modal-close', 'aria-label': '关闭详情', text: '×' });
    closeBtn.addEventListener('click', () => this._removeOverlay(entry));

    const head = h('div', { class: 'guwu-detail-head' },
      h('div', { class: 'guwu-detail-heading' },
        h('div', { class: 'guwu-eyebrow', text: `${M.categoryLabel(item)} · ${item.current_status}` }),
        h('h2', { class: 'guwu-modal-title', text: item.name }),
      ),
      closeBtn,
    );

    const fields = h('div', { class: 'guwu-detail-fields' });
    const priceNode = document.createDocumentFragment();
    priceNode.appendChild(this._moneyNode(item.purchase_price));
    fields.appendChild(this._field('原价', priceNode));
    fields.appendChild(this._field('购入日期', `${item.purchase_date}（${inStock ? '已用' : '陪伴'} ${days} 天）`));

    const dailyNode = document.createDocumentFragment();
    const dailyMoney = h('span', { class: 'guwu-detail-daily', text: moneyText(daily, unit, { daily: true }) });
    dailyNode.appendChild(dailyMoney);
    dailyNode.appendChild(document.createTextNode(inStock ? '/天 · 越用越便宜' : '（不再变化）'));
    fields.appendChild(this._field('日均成本', dailyNode));

    fields.appendChild(this._field('分类', M.categoryLabel(item)));
    const iconValue = document.createDocumentFragment();
    if (item.icon) {
      const iconGlyph = h('span', { class: 'guwu-detail-icon-glyph', 'aria-hidden': 'true' });
      safeSetIcon(iconGlyph, item.icon);
      iconValue.appendChild(iconGlyph);
      iconValue.appendChild(h('span', { class: 'guwu-detail-icon-label', text: getIconLabel(item.icon) }));
    } else {
      const rawCategory = item.category && item.category.trim ? item.category.trim() : '';
      iconValue.appendChild(document.createTextNode(rawCategory ? '自动（分类首字）' : '默认图标'));
    }
    fields.appendChild(this._field('图标', iconValue));
    fields.appendChild(this._field('描述', item.description || '—'));
    fields.appendChild(this._field('出离日期', item.exit_date || '—'));
    if (item.current_status === '已转卖') {
      if (item.sold_price !== null) {
        const soldNode = document.createDocumentFragment();
        soldNode.appendChild(this._moneyNode(item.sold_price));
        fields.appendChild(this._field('转卖售价', soldNode));
      } else {
        fields.appendChild(this._field('转卖售价', '未记售价'));
      }
    } else {
      fields.appendChild(this._field('转卖售价', '—'));
    }
    fields.appendChild(this._field('状态变更', item.status_at || '—'));
    fields.appendChild(this._field('录入时间', item.created_date || '—'));
    fields.appendChild(this._field('更新时间', item.last_updated || '—'));

    const flow = h('div', { class: 'guwu-flow', role: 'group', 'aria-label': '四态流转' });
    for (const status of M.STATUSES) {
      const active = item.current_status === status;
      const btn = h('button', {
        type: 'button',
        class: 'guwu-flow-btn' + (active ? ' on' : ''),
        'data-status': status,
        'aria-pressed': active ? 'true' : 'false',
        text: status,
      });
      btn.addEventListener('click', () => {
        if (status !== item.current_status) this._changeStatus(item.id, status);
      });
      flow.appendChild(btn);
    }

    const editBtn = h('button', { type: 'button', class: 'guwu-btn-plain', text: '编辑' });
    editBtn.addEventListener('click', () => {
      const current = this._findItem(item.id) || item;
      this._openForm({
        mode: 'edit',
        item: current,
        onSaved: (saved) => {
          if (this._detailEntry) this._renderDetailInto(this._detailEntry, saved);
        },
      });
    });
    const deleteBtn = h('button', { type: 'button', class: 'guwu-btn-danger', text: '删除' });
    deleteBtn.addEventListener('click', () => this._deleteItem(item.id));

    panel.appendChild(head);
    panel.appendChild(fields);
    panel.appendChild(h('div', { class: 'guwu-detail-flow-label', text: '状态流转' }));
    panel.appendChild(flow);
    panel.appendChild(h('div', { class: 'guwu-detail-actions' }, editBtn, deleteBtn));
  }

  _categoryHistory() {
    const map = new Map();
    for (const it of this.state.items) {
      const category = it.category && it.category.trim ? it.category.trim() : '';
      if (!category) continue;
      let record = map.get(category);
      if (!record) {
        record = { category, count: 0, lastIcon: null, lastIconAt: '' };
        map.set(category, record);
      }
      record.count += 1;
      if (it.icon && String(it.last_updated || '') >= record.lastIconAt) {
        record.lastIcon = it.icon;
        record.lastIconAt = String(it.last_updated || '');
      }
    }
    return [...map.values()].sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.category.localeCompare(b.category);
    });
  }

  _openDiscardConfirm(formEntry) {
    const confirm = this._openOverlay({
      overlayClass: 'guwu-confirm-overlay',
      panelClass: 'guwu-confirm-panel',
      ariaLabel: '放弃修改确认',
    });
    confirm.requestClose = () => this._removeOverlay(confirm);

    const cancelBtn = h('button', { type: 'button', class: 'guwu-btn-plain', text: '继续编辑' });
    cancelBtn.addEventListener('click', () => this._removeOverlay(confirm));
    const discardBtn = h('button', { type: 'button', class: 'guwu-btn-danger', text: '放弃修改' });
    discardBtn.addEventListener('click', () => {
      this._removeOverlay(confirm);
      this._removeOverlay(formEntry);
    });

    confirm.panel.appendChild(h('h3', { class: 'guwu-modal-title', text: '放弃修改？' }));
    confirm.panel.appendChild(h('p', { class: 'guwu-confirm-text', text: '放弃后，还没保存的内容会丢失。' }));
    confirm.panel.appendChild(h('div', { class: 'guwu-form-actions' }, cancelBtn, discardBtn));
  }

  _openForm({ mode = 'add', item = null, onSaved = null } = {}) {
    const isEdit = mode === 'edit' && !!item;
    const today = M.formatDate(this._now());
    const initial = isEdit ? {
      name: item.name || '',
      category: item.category || '',
      icon: item.icon || '',
      purchase_price: String(item.purchase_price),
      purchase_date: item.purchase_date || today,
      current_status: item.current_status,
      description: item.description || '',
      exit_date: item.exit_date || today,
      sold_price: item.sold_price !== null && item.sold_price !== undefined ? String(item.sold_price) : '',
    } : {
      name: '',
      category: '',
      icon: '',
      purchase_price: '',
      purchase_date: today,
      current_status: this.settings.defaultStatus,
      description: '',
      exit_date: today,
      sold_price: '',
    };

    const history = this._categoryHistory();
    let selectedStatus = initial.current_status;

    const entry = this._openOverlay({
      overlayClass: 'guwu-form-overlay',
      panelClass: 'guwu-form-panel',
      ariaLabel: isEdit ? '编辑物品' : '记一笔',
    });

    const closeBtn = h('button', { type: 'button', class: 'guwu-modal-close', 'aria-label': '关闭表单', text: '×' });
    const title = h('h2', { class: 'guwu-modal-title', text: isEdit ? '编辑物品' : '记一笔' });

    const nameInput = h('input', { type: 'text', class: 'guwu-input', placeholder: '例如：小米手环 10', 'aria-label': '名称', autocomplete: 'off' });
    nameInput.value = initial.name;
    const priceInput = h('input', { type: 'number', class: 'guwu-input', min: '0', step: '0.01', placeholder: '0', 'aria-label': '原价' });
    priceInput.value = initial.purchase_price;
    const dateInput = h('input', { type: 'date', class: 'guwu-input', 'aria-label': '购入日期' });
    dateInput.value = initial.purchase_date;

    const categoryInput = h('input', {
      type: 'text', class: 'guwu-input', placeholder: '可不填，输入可联想历史分类', 'aria-label': '分类', autocomplete: 'off',
    });
    categoryInput.value = initial.category;
    const suggestList = h('div', { class: 'guwu-suggest-list', hidden: true });
    const suggestWrap = h('div', { class: 'guwu-suggest-wrap' }, categoryInput, suggestList);

    let selectedIcon = initial.icon || '';
    const iconPreview = h('span', { class: 'guwu-icon-select-preview', 'aria-hidden': 'true' });
    const iconSelectText = h('span', { class: 'guwu-icon-select-text' });
    const iconSelectBtn = h('button', {
      type: 'button',
      class: 'guwu-icon-select',
      'aria-label': '选择图标',
      'aria-haspopup': 'true',
      'aria-expanded': 'false',
    }, iconPreview, iconSelectText, h('span', { class: 'guwu-icon-select-caret', 'aria-hidden': 'true', text: '▾' }));
    const iconSearch = h('input', {
      type: 'search', class: 'guwu-input guwu-icon-search', placeholder: '搜图标：手环、平板、衣服…', 'aria-label': '搜索图标', autocomplete: 'off',
    });
    const iconAutoBtn = h('button', { type: 'button', class: 'guwu-icon-auto', text: '自动选图标' });
    const iconGrid = h('div', { class: 'guwu-icon-grid', role: 'listbox', 'aria-label': '选择图标' });
    const iconPicker = h('div', { class: 'guwu-icon-picker', hidden: true }, iconSearch, iconAutoBtn, iconGrid);
    const iconControl = h('div', { class: 'guwu-icon-field' }, iconSelectBtn, iconPicker);
    let iconPickerOpen = false;
    const descriptionInput = h('input', { type: 'text', class: 'guwu-input', placeholder: '例如：生日礼物，带保护壳', 'aria-label': '描述', autocomplete: 'off' });
    descriptionInput.value = initial.description;

    const exitDateInput = h('input', { type: 'date', class: 'guwu-input', 'aria-label': '出离日期', max: today });
    exitDateInput.value = initial.exit_date;
    const soldInput = h('input', {
      type: 'number', class: 'guwu-input', min: '0', step: '0.01', placeholder: '留空不记售价', 'aria-label': '转卖售价',
    });
    soldInput.value = initial.sold_price;

    const makeRow = (field, labelText, control) => {
      const error = h('p', { class: 'guwu-field-error', hidden: true });
      return h('label', { class: 'guwu-form-row', 'data-field': field },
        h('span', { class: 'guwu-form-label', text: labelText }),
        control,
        error,
      );
    };

    const nameRow = makeRow('name', '名称', nameInput);
    const priceRow = makeRow('purchase_price', '原价', priceInput);
    const dateRow = makeRow('purchase_date', '购入日期', dateInput);
    const categoryRow = makeRow('category', '分类', suggestWrap);
    // 不用 label 包裹：label 会把点击转发给内部按钮，导致选择器刚打开就被关掉
    const iconRow = h('div', { class: 'guwu-form-row', 'data-field': 'icon' },
      h('span', { class: 'guwu-form-label', text: '图标' }),
      iconControl,
      h('p', { class: 'guwu-field-error', hidden: true }),
    );
    const descRow = makeRow('description', '描述', descriptionInput);
    const exitRow = makeRow('exit_date', '出离日期', exitDateInput);
    const soldRow = makeRow('sold_price', '转卖售价', soldInput);

    const statusButtons = new Map();
    const statusWrap = h('div', { class: 'guwu-status-options', role: 'group', 'aria-label': '状态' });
    for (const status of M.STATUSES) {
      const btn = h('button', {
        type: 'button',
        class: 'guwu-status-option' + (status === selectedStatus ? ' on' : ''),
        'data-status': status,
        'aria-pressed': status === selectedStatus ? 'true' : 'false',
        text: status,
      });
      btn.addEventListener('click', () => {
        selectedStatus = status;
        for (const [s, b] of statusButtons) {
          const active = s === selectedStatus;
          b.classList.toggle('on', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        updateExitVisibility();
      });
      statusButtons.set(status, btn);
      statusWrap.appendChild(btn);
    }

    const exitFields = h('div', { class: 'guwu-exit-fields' }, exitRow, soldRow);
    const statusRow = h('div', { class: 'guwu-form-row', 'data-field': 'current_status' },
      h('span', { class: 'guwu-form-label', text: '状态' }),
      statusWrap,
      h('p', { class: 'guwu-field-error', hidden: true }),
    );

    const updateExitVisibility = () => {
      const exited = M.isExited(selectedStatus);
      exitFields.hidden = !exited;
      exitRow.hidden = !exited;
      soldRow.hidden = selectedStatus !== '已转卖';
      if (exited && !exitDateInput.value) exitDateInput.value = today;
    };
    updateExitVisibility();

    const updateIconSelect = () => {
      clear(iconPreview);
      delete iconPreview.dataset.icon;
      iconSelectBtn.dataset.icon = selectedIcon;
      if (selectedIcon) {
        safeSetIcon(iconPreview, selectedIcon);
        iconPreview.dataset.icon = selectedIcon;
        iconSelectText.textContent = getIconLabel(selectedIcon) || '已选图标';
      } else {
        const raw = categoryInput.value.trim();
        if (raw) iconPreview.textContent = Array.from(raw)[0] || '';
        else safeSetIcon(iconPreview, 'package');
        iconSelectText.textContent = raw ? '自动（分类首字）' : '默认图标';
      }
      iconSelectBtn.setAttribute('aria-label', `选择图标，当前：${iconSelectText.textContent}`);
    };
    const renderIconGrid = () => {
      clear(iconGrid);
      const matches = searchIcons(iconSearch.value);
      if (!matches.length) {
        iconGrid.appendChild(h('div', { class: 'guwu-icon-empty', text: '没有匹配的图标' }));
        return;
      }
      for (const item of matches) {
        const btn = h('button', {
          type: 'button',
          class: 'guwu-icon-option' + (selectedIcon === item.name ? ' on' : ''),
          'data-icon': item.name,
          role: 'option',
          'aria-selected': selectedIcon === item.name ? 'true' : 'false',
          'aria-label': item.label,
        });
        const glyph = h('span', { class: 'guwu-icon-option-glyph', 'aria-hidden': 'true' });
        safeSetIcon(glyph, item.name);
        btn.appendChild(glyph);
        btn.appendChild(h('span', { class: 'guwu-icon-option-label', text: item.label }));
        btn.addEventListener('click', () => {
          selectedIcon = item.name;
          updateIconSelect();
          closeIconPicker();
        });
        iconGrid.appendChild(btn);
      }
    };
    const openIconPicker = () => {
      iconPickerOpen = true;
      iconPicker.hidden = false;
      iconSelectBtn.setAttribute('aria-expanded', 'true');
      iconSearch.value = '';
      renderIconGrid();
      if (typeof iconSearch.focus === 'function') iconSearch.focus();
    };
    const closeIconPicker = () => {
      iconPickerOpen = false;
      iconPicker.hidden = true;
      iconSelectBtn.setAttribute('aria-expanded', 'false');
    };
    iconSelectBtn.addEventListener('click', () => {
      if (iconPickerOpen) closeIconPicker();
      else openIconPicker();
    });
    iconAutoBtn.addEventListener('click', () => {
      selectedIcon = '';
      updateIconSelect();
      closeIconPicker();
    });
    iconSearch.addEventListener('input', renderIconGrid);
    iconSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.preventDefault();
    });
    categoryInput.addEventListener('input', () => {
      if (!selectedIcon) updateIconSelect();
    });
    updateIconSelect();

    const formError = h('p', { class: 'guwu-form-error', hidden: true });
    const cancelBtn = h('button', { type: 'button', class: 'guwu-btn-plain', text: '取消' });
    const submitBtn = h('button', { type: 'submit', class: 'guwu-btn-add', text: '保存' });
    const form = h('form', { class: 'guwu-form', novalidate: true },
      h('div', { class: 'guwu-form-head' }, title, closeBtn),
      h('div', { class: 'guwu-form-body' },
        nameRow,
        priceRow,
        dateRow,
        categoryRow,
        statusRow,
        exitFields,
        iconRow,
        descRow,
        formError,
      ),
      h('div', { class: 'guwu-form-actions' }, cancelBtn, submitBtn),
    );
    entry.panel.appendChild(form);

    const readValues = () => ({
      name: nameInput.value.trim(),
      category: categoryInput.value.trim(),
      icon: selectedIcon,
      purchase_price: priceInput.value.trim(),
      purchase_date: dateInput.value,
      current_status: selectedStatus,
      description: descriptionInput.value.trim(),
      exit_date: exitDateInput.value || today,
      sold_price: selectedStatus === '已转卖' ? soldInput.value.trim() : '',
    });
    const baseline = JSON.stringify(readValues());
    const isDirty = () => JSON.stringify(readValues()) !== baseline;

    entry.requestClose = () => {
      if (iconPickerOpen) {
        closeIconPicker();
        return;
      }
      if (!isDirty()) this._removeOverlay(entry);
      else this._openDiscardConfirm(entry);
    };
    closeBtn.addEventListener('click', () => entry.requestClose());
    cancelBtn.addEventListener('click', () => entry.requestClose());

    const clearErrors = () => {
      for (const row of form.querySelectorAll('.guwu-form-row')) {
        row.classList.remove('has-error');
        const err = row.querySelector('.guwu-field-error');
        if (err) { err.hidden = true; err.textContent = ''; }
        const input = row.querySelector('.guwu-input');
        if (input) input.removeAttribute('aria-invalid');
      }
      formError.hidden = true;
      formError.textContent = '';
    };
    const setError = (field, message) => {
      const row = form.querySelector(`.guwu-form-row[data-field="${field}"]`);
      if (!row) return;
      row.classList.add('has-error');
      const err = row.querySelector('.guwu-field-error');
      if (err) { err.textContent = message; err.hidden = false; }
      const input = row.querySelector('.guwu-input');
      if (input) input.setAttribute('aria-invalid', 'true');
    };

    const hideSuggest = () => {
      this._motion.cancelWithin(suggestList);
      suggestList.hidden = true;
    };
    const renderSuggestions = () => {
      const wasHidden = suggestList.hidden;
      clear(suggestList);
      const q = categoryInput.value.trim().toLowerCase();
      const matches = history
        .filter((hItem) => !q || hItem.category.toLowerCase().includes(q))
        .slice(0, 8);
      if (!matches.length) {
        hideSuggest();
        return;
      }
      for (const hItem of matches) {
        const btn = h('button', { type: 'button', class: 'guwu-suggest-item', 'data-category': hItem.category });
        btn.appendChild(h('span', { text: hItem.category }));
        btn.appendChild(h('small', { text: String(hItem.count) }));
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', () => {
          categoryInput.value = hItem.category;
          if (hItem.lastIcon) {
            selectedIcon = hItem.lastIcon;
            updateIconSelect();
          }
          hideSuggest();
        });
        suggestList.appendChild(btn);
      }
      suggestList.hidden = false;
      if (wasHidden) {
        this._motion.animate(suggestList, [
          { opacity: '0', transform: 'translateY(-4px)' },
          { opacity: '1', transform: 'translateY(0)' },
        ], { duration: DUR.micro, easing: 'ease-out', fill: 'none' });
      }
    };
    categoryInput.addEventListener('focus', renderSuggestions);
    categoryInput.addEventListener('input', renderSuggestions);
    entry.overlay.addEventListener('click', (e) => {
      if (!suggestWrap.contains(e.target)) hideSuggest();
    });

    const focusField = (field) => {
      const map = {
        name: nameInput, purchase_price: priceInput, purchase_date: dateInput,
        exit_date: exitDateInput, sold_price: soldInput,
      };
      const target = map[field];
      if (target && typeof target.focus === 'function') target.focus();
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors();
      const values = readValues();
      const errors = {};

      if (!values.name) errors.name = '请填写名称';
      if (values.purchase_price === '') {
        errors.purchase_price = '请填写原价';
      } else {
        const price = Number(values.purchase_price);
        if (!Number.isFinite(price) || price < 0 || price > M.MAX_PRICE) {
          errors.purchase_price = '请输入 0 到 1 万亿之间的数字';
        }
      }
      if (!M.isValidDate(values.purchase_date)) errors.purchase_date = '请选择日期';
      else if (values.purchase_date > today) errors.purchase_date = '购入日期不能晚于今天';
      if (M.isExited(values.current_status)) {
        if (!M.isValidDate(values.exit_date)) errors.exit_date = '请选择日期';
        else if (M.isValidDate(values.purchase_date) && values.exit_date < values.purchase_date) {
          errors.exit_date = '出离日期不能早于购入日期';
        } else if (values.exit_date > today) {
          errors.exit_date = '出离日期不能晚于今天';
        }
      }
      if (values.current_status === '已转卖' && values.sold_price !== '') {
        const sold = Number(values.sold_price);
        if (!Number.isFinite(sold) || sold < 0 || sold > M.MAX_PRICE) {
          errors.sold_price = '请输入 0 到 1 万亿之间的数字';
        }
      }

      const errorKeys = Object.keys(errors);
      if (errorKeys.length) {
        for (const key of errorKeys) setError(key, errors[key]);
        focusField(errorKeys[0]);
        return;
      }

      submitBtn.disabled = true;
      try {
        let saved;
        let statusChange = null;
        if (isEdit) {
          const nowText = M.formatDateTime(this._now());
          const changedStatus = values.current_status !== item.current_status;
          saved = M.normalizeItem({
            ...item,
            name: values.name,
            category: values.category,
            icon: values.icon || null,
            purchase_price: Number(values.purchase_price),
            purchase_date: values.purchase_date,
            current_status: values.current_status,
            description: values.description,
            last_updated: nowText,
            status_at: changedStatus ? nowText : item.status_at,
            exit_date: M.isExited(values.current_status) ? values.exit_date : null,
            sold_price: values.current_status === '已转卖' && values.sold_price !== '' ? Number(values.sold_price) : null,
          });
          await this.store.update(saved);
          if (changedStatus) statusChange = [saved.id, item.current_status, saved.current_status];
        } else {
          saved = M.createItem({
            name: values.name,
            category: values.category,
            icon: values.icon || null,
            purchase_price: Number(values.purchase_price),
            purchase_date: values.purchase_date,
            current_status: values.current_status,
            description: values.description,
            exit_date: M.isExited(values.current_status) ? values.exit_date : undefined,
            sold_price: values.current_status === '已转卖' && values.sold_price !== '' ? Number(values.sold_price) : null,
          }, { now: this._now(), today });
          await this.store.add(saved);
        }
        await this._syncAfterWrite();
        if (!isEdit && !this._visibleItems().some((it) => it.id === saved.id)) {
          this.state.filter = '全部';
          this.state.query = '';
          this.state.year = '全部年份';
          this.render();
        }
        this._clearUndo();
        this._removeOverlay(entry);
        if (statusChange) this._playStatusMotion(statusChange[0], statusChange[1], statusChange[2]);
        if (!isEdit) this._bumpCard(saved.id);
        if (typeof onSaved === 'function') onSaved(saved);
      } catch (err) {
        submitBtn.disabled = false;
        formError.textContent = err && err.message ? err.message : '没保存成功，请检查后重试';
        formError.hidden = false;
      }
    });

    nameInput.focus();
  }
}

module.exports = { BelongingsView, VIEW_TYPE, fitHostInsets };