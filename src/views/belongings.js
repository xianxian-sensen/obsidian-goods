'use strict';

const { ItemView, Modal, Notice, setIcon } = require('obsidian');
const M = require('../model/belongings');
const { BelongingsStore } = require('../store');
const { normalizeSettings, resolveTheme, moneyParts, moneyText } = require('../settings');
const { h, clear } = require('../ui/dom');

const VIEW_TYPE = 'guwu-belongings';
const STATUS_CLASS = Object.freeze({
  '使用中': 'use',
  '闲置': 'idle',
  '已转卖': 'sold',
  '已丢弃': 'drop',
});
const EXTRA_FILTER_EXITED = '已离场';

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

class QuickAddModal extends Modal {
  constructor(app, options = {}) {
    super(app);
    this.options = options;
  }

  onOpen() {
    const content = this.contentEl;
    clear(content);
    content.classList.add('guwu-quick-add');
    const today = this.options.today || M.formatDate(new Date());

    const nameInput = h('input', { type: 'text', class: 'guwu-input', placeholder: '物品名称', 'aria-label': '名称' });
    const priceInput = h('input', { type: 'number', class: 'guwu-input', min: '0', step: '0.01', placeholder: '0', 'aria-label': '原价' });
    const categoryInput = h('input', { type: 'text', class: 'guwu-input', placeholder: '可不填', 'aria-label': '分类' });
    const dateInput = h('input', { type: 'date', class: 'guwu-input', value: today, 'aria-label': '购入日期' });
    const errorBox = h('p', { class: 'guwu-form-error', hidden: true });
    const submitBtn = h('button', { type: 'submit', class: 'guwu-btn-add', text: '保存' });
    const cancelBtn = h('button', { type: 'button', class: 'guwu-btn-plain', text: '取消' });
    cancelBtn.addEventListener('click', () => this.close());

    const field = (label, input) => h('label', { class: 'guwu-form-row' }, h('span', { class: 'guwu-form-label', text: label }), input);
    const form = h('form', { class: 'guwu-form' },
      h('h2', { class: 'guwu-form-title', text: '记一笔' }),
      field('名称', nameInput),
      field('原价', priceInput),
      field('分类', categoryInput),
      field('购入日期', dateInput),
      errorBox,
      h('div', { class: 'guwu-form-actions' }, cancelBtn, submitBtn),
    );

    const showError = (msg) => {
      errorBox.textContent = msg;
      errorBox.hidden = false;
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        showError('名称不能为空');
        nameInput.focus();
        return;
      }
      const rawPrice = priceInput.value.trim();
      if (rawPrice === '') {
        showError('请填写原价');
        priceInput.focus();
        return;
      }
      const price = Number(rawPrice);
      if (!Number.isFinite(price) || price < 0 || price > M.MAX_PRICE) {
        showError('原价需为 0 到 1 万亿之间的数字');
        priceInput.focus();
        return;
      }
      submitBtn.disabled = true;
      try {
        await this.options.onSubmit({
          name,
          purchase_price: price,
          category: categoryInput.value,
          purchase_date: dateInput.value || today,
        });
        this.close();
      } catch (err) {
        showError(err && err.message ? err.message : '保存失败');
        submitBtn.disabled = false;
      }
    });

    content.appendChild(form);
    nameInput.focus();
  }

  onClose() {
    clear(this.contentEl);
  }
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
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return '归物本';
  }

  getIcon() {
    return 'archive';
  }

  async onOpen() {
    this._settingsToState();
    this._buildSkeleton();
    this._bindEvents();
    this._bindHostTheme();
    if (typeof this.store.watch === 'function') {
      this._unwatch = this.store.watch((snapshot, err) => this._onExternalChange(snapshot, err));
    }
    await this.reload();
  }

  async onClose() {
    if (this._unwatch) {
      this._unwatch();
      this._unwatch = null;
    }
    if (this._cssRef && this.app && this.app.workspace && typeof this.app.workspace.offref === 'function') {
      this.app.workspace.offref(this._cssRef);
      this._cssRef = null;
    }
    if (this._ownsStore && this.store && typeof this.store.close === 'function') this.store.close();
    clear(this.contentEl);
  }

  _settingsToState() {
    this.settings = normalizeSettings(this.plugin.settings || {});
    this.state.filter = this.settings.defaultFilter;
    this.state.sort = this.settings.defaultSort;
  }

  refreshSettings() {
    this.settings = normalizeSettings(this.plugin.settings || {});
    this.render();
  }

  _buildSkeleton() {
    const root = h('div', { class: 'guwu-root' });
    root.setAttribute('data-guwu-skin', 'C');

    const heroTitle = h('h1', { class: 'guwu-hero-title' });
    const slogan = h('p', { class: 'guwu-slogan' });
    const kpis = h('div', { class: 'guwu-kpis' });
    const hero = h('header', { class: 'guwu-hero' },
      h('div', { class: 'guwu-eyebrow', text: '归物本 · BELONGINGS' }),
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
    const addBtn = h('button', { type: 'button', class: 'guwu-btn-add', text: '＋ 记一笔' });

    const tools = h('div', { class: 'guwu-tools' }, searchWrap, yearWrap, sortWrap, addBtn);
    const countNote = h('p', { class: 'guwu-count-note' });
    const errorBox = h('div', { class: 'guwu-error', role: 'alert', hidden: true });
    const grid = h('div', { class: 'guwu-grid' });

    root.appendChild(hero);
    root.appendChild(chips);
    root.appendChild(tools);
    root.appendChild(countNote);
    root.appendChild(errorBox);
    root.appendChild(grid);

    clear(this.contentEl);
    this.contentEl.appendChild(root);

    this._refs = {
      root, heroTitle, slogan, kpis, chips, searchInput, searchClear, yearSelect, sortWrap, addBtn, countNote, errorBox, grid,
    };
  }

  _bindEvents() {
    const r = this._refs;

    r.chips.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-filter]') : null;
      if (!btn) return;
      const next = btn.getAttribute('data-filter');
      this.state.filter = this.state.filter === next ? '全部' : next;
      this.render();
    });

    r.kpis.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-kpi-filter]') : null;
      if (!btn) return;
      const target = btn.getAttribute('data-kpi-filter');
      if (!target) return;
      this.state.filter = this.state.filter === target ? '全部' : target;
      this.render();
    });

    r.searchInput.addEventListener('input', () => {
      this.state.query = r.searchInput.value;
      this.render();
    });

    r.searchClear.addEventListener('click', () => {
      this.state.query = '';
      r.searchInput.value = '';
      r.searchInput.focus();
      this.render();
    });

    r.yearSelect.addEventListener('change', () => {
      this.state.year = r.yearSelect.value || '全部年份';
      this.render();
    });

    r.sortWrap.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-sort]') : null;
      if (!btn) return;
      const sort = btn.getAttribute('data-sort');
      if (M.SORTS.includes(sort)) {
        this.state.sort = sort;
        this.render();
      }
    });

    r.addBtn.addEventListener('click', () => this.openQuickAdd());

    r.errorBox.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.guwu-error-reload') : null;
      if (!btn) return;
      this.reload();
    });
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
    this.state.items = snapshot.items;
    this.state.error = null;
    this.state.loaded = true;
    this.render({ silent: true });
  }

  _visibleItems() {
    const items = this.state.items;
    let list;
    if (this.state.filter === EXTRA_FILTER_EXITED) {
      list = items.filter((it) => M.isExited(it.current_status));
    } else {
      list = M.filterByStatus(items, this.state.filter);
    }
    list = M.filterBySearch(list, this.state.query);
    list = M.filterByYear(list, this.state.year);
    return M.sortItems(list, this.state.sort, M.formatDate(this._now()));
  }

  _viewModel() {
    const items = this.state.items;
    const today = M.formatDate(this._now());
    const years = M.availableYears(items);
    if (this.state.year !== '全部年份' && !years.includes(this.state.year)) this.state.year = '全部年份';
    const summary = M.computeSummary(items, today);
    const list = this._visibleItems();
    return { items, today, years, summary, list };
  }

  render() {
    const r = this._refs;
    if (!r.root) return;
    this.applyTheme();
    const vm = this._viewModel();
    this._renderHero(vm);
    this._renderKpis(vm);
    this._renderChips(vm);
    this._renderTools(vm);
    this._renderCountNote(vm);
    this._renderError();
    this._renderGrid(vm);
  }

  _renderHero(vm) {
    const { heroTitle, slogan } = this._refs;
    heroTitle.textContent = this.state.filter;
    const isFiltered = this.state.filter !== '全部'
      || this.state.query.trim() !== ''
      || this.state.year !== '全部年份';
    if (!isFiltered) {
      slogan.textContent = '归物本 — NOTHING MORE, NOTHING LESS';
    } else {
      slogan.textContent = `归物本 — ${vm.list.length} 件在列 · FILTERED VIEW`;
    }
  }

  _renderKpis(vm) {
    const box = this._refs.kpis;
    clear(box);
    const { summary } = vm;
    const unit = this.settings.amountUnit;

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

    addKpi({
      label: '在库件数',
      filter: '资产',
      build: (b) => {
        b.appendChild(document.createTextNode(String(summary.inStockCount)));
        b.appendChild(h('i', { text: '件' }));
      },
    });
    addKpi({
      label: '在库投入',
      filter: '资产',
      build: (b) => { b.textContent = moneyText(summary.inStockSum, unit); },
    });
    addKpi({
      label: '日均成本',
      accent: true,
      staticKpi: true,
      build: (b) => { b.textContent = moneyText(summary.dailyCost, unit, { daily: true }); },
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
    clear(r.yearSelect);
    r.yearSelect.appendChild(h('option', { value: '全部年份', text: '全部年份' }));
    for (const y of vm.years) r.yearSelect.appendChild(h('option', { value: y, text: y }));
    r.yearSelect.value = this.state.year;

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

    if (r.searchInput.value !== this.state.query) r.searchInput.value = this.state.query;
    r.searchClear.hidden = this.state.query === '';
  }

  _renderCountNote(vm) {
    this._refs.countNote.textContent = `${this.state.filter} · ${vm.list.length} 件`;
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
    box.appendChild(h('strong', { class: 'guwu-error-title', text: isParse ? '归物文件解析失败' : '归物文件读取失败' }));
    box.appendChild(h('p', { class: 'guwu-error-text', text: message }));
    if (isParse) {
      box.appendChild(h('p', { class: 'guwu-error-text', text: '未写入任何内容，请手动修正后再重新加载。' }));
    }
    box.appendChild(h('button', { type: 'button', class: 'guwu-error-reload', text: '重新加载' }));
  }

  _renderGrid(vm) {
    const grid = this._refs.grid;
    clear(grid);
    grid.classList.remove('is-empty');

    if (vm.items.length === 0) {
      grid.classList.add('is-empty');
      grid.appendChild(this._emptyState('这里还没有物品', '点「记一笔」登记第一个物品'));
      return;
    }
    if (vm.list.length === 0) {
      grid.classList.add('is-empty');
      grid.appendChild(this._emptyState('没有符合条件的物品', '换个筛选条件，或清除搜索'));
      return;
    }

    vm.list.forEach((item, idx) => {
      grid.appendChild(this._renderCard(item, idx, vm.today));
    });
  }

  _emptyState(title, text) {
    return h('div', { class: 'guwu-empty' },
      h('div', { class: 'guwu-empty-title', text: title }),
      h('p', { class: 'guwu-empty-text', text: text }),
    );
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
    const exited = M.isExited(item.current_status);
    const statusCls = STATUS_CLASS[item.current_status] || 'drop';
    const days = M.companionDays(item, today);

    const icon = h('div', { class: 'guwu-card-icon', 'aria-hidden': 'true' });
    const categoryRaw = item.category && item.category.trim ? item.category.trim() : '';
    if (item.icon) {
      safeSetIcon(icon, item.icon);
    } else if (categoryRaw) {
      icon.textContent = Array.from(categoryRaw)[0] || '';
    } else {
      safeSetIcon(icon, 'package');
    }

    const price = h('div', { class: 'guwu-card-price' });
    price.appendChild(this._moneyNode(item.purchase_price));

    const metaLeft = h('span', { class: 'guwu-card-meta-left' });
    const metaRight = h('span', { class: 'guwu-card-meta-right' });

    if (M.isInStock(item.current_status)) {
      metaLeft.textContent = `${item.purchase_date} 起 · ${days} 天`;
      metaRight.appendChild(document.createTextNode('日均 '));
      const acc = h('b', { class: 'acc' });
      acc.appendChild(this._moneyNode(M.dailyCost(item, today), { daily: true }));
      metaRight.appendChild(acc);
    } else {
      metaLeft.textContent = `${item.purchase_date} 起 · 陪伴 ${days} 天 → ${item.exit_date || '—'}`;
      if (item.current_status === '已转卖' && item.sold_price !== null) {
        metaRight.appendChild(document.createTextNode('售出 '));
        const acc = h('b', { class: 'acc' });
        acc.appendChild(this._moneyNode(item.sold_price));
        metaRight.appendChild(acc);
      } else if (item.current_status === '已转卖') {
        metaRight.textContent = '未记售价';
      } else {
        metaRight.textContent = '已丢弃';
      }
    }

    const card = h('article', {
      class: 'guwu-card' + (exited ? ' off' : ''),
      'data-id': item.id,
      'data-status': item.current_status,
    },
      h('div', { class: 'guwu-card-head' },
        h('span', { class: 'guwu-card-num', text: `NO.${pad2(idx + 1)} — ${M.categoryLabel(item)}` }),
        h('span', { class: `guwu-st guwu-st--${statusCls}`, text: item.current_status }),
      ),
      icon,
      h('h3', { class: 'guwu-card-name', text: item.name }),
      price,
      h('div', { class: 'guwu-card-meta' }, metaLeft, metaRight),
    );
    return card;
  }

  _buildQuickAddItem(input, today) {
    return M.createItem({
      name: input.name,
      purchase_price: input.purchase_price,
      category: input.category,
      purchase_date: input.purchase_date,
      current_status: this.settings.defaultStatus,
    }, { now: this._now(), today });
  }

  openQuickAdd() {
    const today = M.formatDate(this._now());
    const modal = new QuickAddModal(this.app, {
      today,
      onSubmit: async (input) => {
        const item = this._buildQuickAddItem(input, today);
        await this.store.add(item);
        const snapshot = await this.store.load();
        this.state.items = snapshot.items;
        this.state.error = null;
        if (!this._visibleItems().some((it) => it.id === item.id)) {
          this.state.filter = '全部';
          this.state.query = '';
          this.state.year = '全部年份';
        }
        this.render();
        showNotice('已记一笔');
      },
    });
    modal.open();
    return modal;
  }
}

module.exports = { BelongingsView, VIEW_TYPE, QuickAddModal };