'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/model/belongings');

const TODAY = '2026-12-31';

function item(overrides = {}) {
  return {
    id: 'b-a',
    name: '测试物品',
    category: '数码',
    icon: null,
    purchase_price: 1000,
    purchase_date: '2026-12-01',
    current_status: '使用中',
    description: '',
    created_date: '2026-12-01',
    last_updated: '2026-12-01 10:00',
    exit_date: null,
    sold_price: null,
    status_at: '2026-12-01 10:00',
    ...overrides,
  };
}

test('四态分类与分类兜底', () => {
  assert.deepEqual(M.STATUSES, ['使用中', '闲置', '已转卖', '已丢弃']);
  assert.equal(M.isInStock('使用中'), true);
  assert.equal(M.isInStock('闲置'), true);
  assert.equal(M.isInStock('已转卖'), false);
  assert.equal(M.isExited('已转卖'), true);
  assert.equal(M.isExited('已丢弃'), true);
  assert.equal(M.categoryLabel({ category: ' 数码 ' }), '数码');
  assert.equal(M.categoryLabel({ category: '' }), '未分类');
  assert.equal(M.categoryLabel({ category: null }), '未分类');
});

test('日期校验与日历日差（跨年、闰年、非法日期）', () => {
  assert.equal(M.isValidDate('2026-12-31'), true);
  assert.equal(M.isValidDate('2026-02-30'), false);
  assert.equal(M.isValidDate('2026-13-01'), false);
  assert.equal(M.isValidDate(''), false);
  assert.equal(M.calendarDaysBetween('2026-12-01', '2026-12-31'), 30);
  assert.equal(M.calendarDaysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(M.calendarDaysBetween('2025-02-28', '2025-03-01'), 1);
  assert.equal(M.calendarDaysBetween('2025-12-31', '2026-01-01'), 1);
  assert.equal(M.calendarDaysBetween('bad', '2026-01-01'), 0);
});

test('formatDate / formatDateTime 使用本地字段', () => {
  assert.equal(M.formatDate(new Date(2026, 0, 5, 9, 7)), '2026-01-05');
  assert.equal(M.formatDateTime(new Date(2026, 11, 27, 21, 3)), '2026-12-27 21:03');
});

test('陪伴天数：在库按今天，离场按出离日，未来/非法归 0', () => {
  assert.equal(M.companionDays(item(), TODAY), 30);
  assert.equal(M.companionDays(item({ purchase_date: '2026-12-31' }), TODAY), 0);
  assert.equal(M.companionDays(item({ purchase_date: '2027-01-01' }), TODAY), 0);
  assert.equal(M.companionDays(item({ purchase_date: '' }), TODAY), 0);

  const sold = item({ current_status: '已转卖', purchase_date: '2025-01-01', exit_date: '2025-01-11', sold_price: 600 });
  assert.equal(M.companionDays(sold, TODAY), 10);
  const discarded = item({ current_status: '已丢弃', purchase_date: '2025-01-01', exit_date: '2025-01-05' });
  assert.equal(M.companionDays(discarded, TODAY), 4);
  // 离场但缺出离日时兜底到今天，不崩
  assert.equal(M.companionDays(item({ current_status: '已丢弃', exit_date: null }), TODAY), 30);
});

test('单卡日均：在库、已转卖、已丢弃、当天购入', () => {
  assert.equal(M.dailyCost(item(), TODAY), 1000 / 30);
  assert.equal(M.dailyCost(item({ purchase_price: 1000, current_status: '已转卖', sold_price: 600, purchase_date: '2026-12-01', exit_date: '2026-12-11' }), TODAY), 40);
  assert.equal(M.dailyCost(item({ purchase_price: 1000, current_status: '已转卖', sold_price: null, purchase_date: '2026-12-01', exit_date: '2026-12-11' }), TODAY), 100);
  assert.equal(M.dailyCost(item({ purchase_price: 1000, current_status: '已丢弃', purchase_date: '2026-12-01', exit_date: '2026-12-11' }), TODAY), 100);
  assert.equal(M.dailyCost(item({ purchase_price: 1000, current_status: '已转卖', sold_price: 1500, purchase_date: '2026-12-01', exit_date: '2026-12-11' }), TODAY), 0);
  assert.equal(M.dailyCost(item({ purchase_date: '2026-12-31', purchase_price: 599 }), TODAY), 0);
});

test('筛选：全部、资产（使用中+闲置）、四态', () => {
  const items = [
    item({ id: '1', current_status: '使用中' }),
    item({ id: '2', current_status: '闲置' }),
    item({ id: '3', current_status: '已转卖', exit_date: '2026-12-10', sold_price: 500 }),
    item({ id: '4', current_status: '已丢弃', exit_date: '2026-12-10' }),
  ];
  const ids = (filter) => M.filterByStatus(items, filter).map((x) => x.id);
  assert.deepEqual(ids('全部'), ['1', '2', '3', '4']);
  assert.deepEqual(ids('资产'), ['1', '2']);
  assert.deepEqual(ids('使用中'), ['1']);
  assert.deepEqual(ids('闲置'), ['2']);
  assert.deepEqual(ids('已转卖'), ['3']);
  assert.deepEqual(ids('已丢弃'), ['4']);
  assert.deepEqual(ids('不存在'), []);
});

test('搜索命中名称、分类、描述，忽略大小写和首尾空白', () => {
  const items = [
    item({ id: '1', name: '机械键盘', category: '数码', description: '青轴' }),
    item({ id: '2', name: 'Switch', category: '游戏机', description: '塞尔达限定' }),
    item({ id: '3', name: '台灯', category: '家居', description: '' }),
  ];
  const ids = (q) => M.filterBySearch(items, q).map((x) => x.id);
  assert.deepEqual(ids('键盘'), ['1']);
  assert.deepEqual(ids('数码'), ['1']);
  assert.deepEqual(ids('青轴'), ['1']);
  assert.deepEqual(ids(' switch '), ['2']);
  assert.deepEqual(ids('限定'), ['2']);
  assert.deepEqual(ids(''), ['1', '2', '3']);
  assert.deepEqual(ids('不存在'), []);
});

test('年份筛选与可选年份列表', () => {
  const items = [
    item({ id: '1', purchase_date: '2026-06-20' }),
    item({ id: '2', purchase_date: '2025-01-10' }),
    item({ id: '3', purchase_date: '2026-01-01' }),
    item({ id: '4', purchase_date: '' }),
  ];
  assert.deepEqual(M.filterByYear(items, '2026').map((x) => x.id), ['1', '3']);
  assert.equal(M.filterByYear(items, '全部年份').length, 4);
  assert.equal(M.filterByYear(items, null).length, 4);
  assert.deepEqual(M.availableYears(items), ['2026', '2025']);
});

test('排序：最近购入、投入最高、日均最高；同值有稳定回退', () => {
  const items = [
    item({ id: 'b', purchase_date: '2026-01-01', purchase_price: 500, created_date: '2026-01-01' }),
    item({ id: 'a', purchase_date: '2026-06-01', purchase_price: 2000, created_date: '2026-06-01' }),
    item({ id: 'c', purchase_date: '2025-01-01', purchase_price: 2000, created_date: '2025-01-01' }),
  ];
  assert.deepEqual(M.sortItems(items, 'recent', TODAY).map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(M.sortItems(items, 'price', TODAY).map((x) => x.id), ['a', 'c', 'b']);
  assert.deepEqual(M.sortItems(items, 'daily', TODAY).map((x) => x.id), ['a', 'c', 'b']);

  // 最近购入同一天，按建档日再按 id
  const sameDay = [
    item({ id: 'z', purchase_date: '2026-12-01', created_date: '2026-12-01' }),
    item({ id: 'y', purchase_date: '2026-12-01', created_date: '2026-12-02' }),
    item({ id: 'x', purchase_date: '2026-12-01', created_date: '2026-12-02' }),
  ];
  assert.deepEqual(M.sortItems(sameDay, 'recent', TODAY).map((x) => x.id), ['x', 'y', 'z']);
});

test('queryItems 组合筛选、搜索、年份、排序，不改原数组', () => {
  const items = [
    item({ id: '1', name: '键盘', category: '数码', purchase_date: '2026-06-20', purchase_price: 599 }),
    item({ id: '2', name: '耳机', category: '数码', purchase_date: '2025-05-20', purchase_price: 1899 }),
    item({ id: '3', name: '机械键盘旧', category: '数码', purchase_date: '2026-01-05', purchase_price: 399, current_status: '闲置' }),
    item({ id: '4', name: '台灯', category: '家居', purchase_date: '2026-01-10', purchase_price: 199 }),
  ];
  const snapshot = items.map((x) => ({ ...x }));
  const out = M.queryItems(items, { filter: '资产', query: '键盘', year: '2026', sort: 'price', today: TODAY });
  assert.deepEqual(out.map((x) => x.id), ['1', '3']);
  assert.deepEqual(items, snapshot);
});

test('汇总：在库、离场、回收、全局日均口径', () => {
  const items = [
    item({ id: '1', current_status: '使用中', purchase_price: 1000, purchase_date: '2026-12-01' }), // 30 天
    item({ id: '2', current_status: '闲置', purchase_price: 500, purchase_date: '2026-12-21' }), // 10 天
    item({ id: '3', current_status: '已转卖', purchase_price: 2000, purchase_date: '2026-11-01', exit_date: '2026-12-01', sold_price: 1500 }), // 30 天
    item({ id: '4', current_status: '已丢弃', purchase_price: 800, purchase_date: '2026-11-01', exit_date: '2026-11-21' }), // 20 天
  ];
  const s = M.computeSummary(items, TODAY);
  assert.equal(s.totalCount, 4);
  assert.equal(s.inStockCount, 2);
  assert.equal(s.inStockSum, 1500);
  assert.equal(s.exitedCount, 2);
  assert.equal(s.soldCount, 1);
  assert.equal(s.discardedCount, 1);
  assert.equal(s.recovered, 1500);
  assert.equal(s.totalPurchase, 4300);
  assert.equal(s.totalDays, 90);
  assert.equal(s.netSpend, 2800);
  assert.equal(s.dailyCost, 2800 / 90);
  assert.deepEqual(s.counts, { '全部': 4, '资产': 2, '使用中': 1, '闲置': 1, '已转卖': 1, '已丢弃': 1 });
});

test('汇总：丢弃不计回收，已转卖但售价为空/0 不计回收，空库全为 0', () => {
  const s = M.computeSummary([
    item({ id: '1', current_status: '已转卖', sold_price: null, purchase_date: '2026-12-01', exit_date: '2026-12-11' }),
    item({ id: '2', current_status: '已转卖', sold_price: 0, purchase_date: '2026-12-01', exit_date: '2026-12-11' }),
    item({ id: '3', current_status: '已丢弃', sold_price: 999, purchase_date: '2026-12-01', exit_date: '2026-12-11' }),
  ], TODAY);
  assert.equal(s.recovered, 0);
  assert.equal(s.netSpend, 3000);
  assert.equal(s.exitedCount, 3);

  const empty = M.computeSummary([], TODAY);
  assert.equal(empty.totalCount, 0);
  assert.equal(empty.dailyCost, 0);
  assert.equal(empty.inStockSum, 0);
});

test('normalizeItem 规范字段并清掉非转卖售价/在库出离信息', () => {
  const out = M.normalizeItem({
    id: ' b-1 ',
    name: ' 键盘 ',
    category: ' 数码 ',
    icon: ' keyboard ',
    purchase_price: '¥1,299',
    purchase_date: '2026-06-20',
    current_status: '使用中',
    exit_date: '2026-12-01',
    sold_price: 500,
    description: ' 描述 ',
    status_at: '2026-06-20 09:12',
  });
  assert.equal(out.id, 'b-1');
  assert.equal(out.name, '键盘');
  assert.equal(out.purchase_price, 1299);
  assert.equal(out.exit_date, null);
  assert.equal(out.sold_price, null);
  assert.equal(out.icon, 'keyboard');
  assert.equal(out.description, '描述');

  const unknown = M.normalizeItem({ purchase_price: -10, current_status: '奇怪' });
  assert.equal(unknown.current_status, '使用中');
  assert.equal(unknown.purchase_price, 0);
  assert.equal(unknown.exit_date, null);
});

test('createItem 默认值、ID、时间与校验', () => {
  const now = new Date(2026, 11, 27, 21, 3);
  const created = M.createItem(
    { name: '机械键盘', purchase_price: 599, category: ' 数码 ', description: '第一把' },
    { now, today: '2026-12-27', random: () => 0 },
  );
  assert.equal(created.name, '机械键盘');
  assert.equal(created.purchase_price, 599);
  assert.equal(created.category, '数码');
  assert.equal(created.current_status, '使用中');
  assert.equal(created.purchase_date, '2026-12-27');
  assert.equal(created.created_date, '2026-12-27');
  assert.equal(created.last_updated, '2026-12-27 21:03');
  assert.equal(created.status_at, '2026-12-27 21:03');
  assert.equal(created.exit_date, null);
  assert.equal(created.sold_price, null);
  assert.match(created.id, /^b-[0-9a-z]+$/);

  assert.throws(() => M.createItem({ name: '   ', purchase_price: 1 }), /名称不能为空/);
  assert.throws(() => M.createItem({ name: 'x', purchase_price: -1 }), /原价/);
  assert.throws(() => M.createItem({ name: 'x', purchase_price: M.MAX_PRICE + 1 }), /原价/);
  assert.throws(() => M.createItem({ name: 'x', purchase_price: 1, purchase_date: '2027-01-01' }, { today: '2026-12-31' }), /不能晚于今天/);
  assert.throws(() => M.createItem({ name: 'x', purchase_price: 1, current_status: '已转卖', purchase_date: '2026-12-20', exit_date: '2026-12-01' }), /不能早于/);
  assert.throws(() => M.createItem(
    { name: 'x', purchase_price: 1, current_status: '已转卖', purchase_date: '2026-12-20', exit_date: '2027-01-01' },
    { today: '2026-12-31' },
  ), /不能晚于今天/);
});

test('createItem 直接建已转卖/已丢弃时带出离信息', () => {
  const sold = M.createItem(
    { name: 'Switch', purchase_price: 2099, current_status: '已转卖', purchase_date: '2025-06-18', exit_date: '2026-11-02', sold_price: 1500 },
    { now: new Date(2026, 10, 2, 20, 5), today: '2026-11-02' },
  );
  assert.equal(sold.exit_date, '2026-11-02');
  assert.equal(sold.sold_price, 1500);

  const discarded = M.createItem(
    { name: '旧杯子', purchase_price: 50, current_status: '已丢弃', purchase_date: '2026-01-01', sold_price: 20 },
    { now: new Date(2026, 11, 1, 10, 0), today: '2026-12-31' },
  );
  assert.equal(discarded.exit_date, '2026-12-31');
  assert.equal(discarded.sold_price, null);
});

test('transitionItem：在库→闲置/转卖/丢弃，回场清字段，同态不变', () => {
  const base = item({ id: 'b-1', purchase_date: '2026-06-20', current_status: '使用中' });
  const now = new Date(2026, 11, 31, 15, 30);
  const opts = { now, today: '2026-12-31' };

  const idle = M.transitionItem(base, '闲置', opts);
  assert.equal(idle.current_status, '闲置');
  assert.equal(idle.status_at, '2026-12-31 15:30');
  assert.equal(idle.last_updated, '2026-12-31 15:30');
  assert.equal(idle.exit_date, null);
  assert.equal(idle.sold_price, null);

  const sold = M.transitionItem(idle, '已转卖', opts);
  assert.equal(sold.current_status, '已转卖');
  assert.equal(sold.exit_date, '2026-12-31');
  assert.equal(sold.sold_price, null);

  const soldWithPrice = { ...sold, sold_price: 800 };
  const discarded = M.transitionItem(soldWithPrice, '已丢弃', opts);
  assert.equal(discarded.current_status, '已丢弃');
  assert.equal(discarded.exit_date, '2026-12-31');
  assert.equal(discarded.sold_price, null);

  const back = M.transitionItem({ ...soldWithPrice, exit_date: '2026-12-20' }, '使用中', opts);
  assert.equal(back.current_status, '使用中');
  assert.equal(back.exit_date, null);
  assert.equal(back.sold_price, null);
  assert.equal(back.status_at, '2026-12-31 15:30');

  // 同态不变
  const same = M.transitionItem(base, '使用中', opts);
  assert.equal(same.status_at, base.status_at);
  assert.equal(same.last_updated, base.last_updated);

  assert.throws(() => M.transitionItem(base, '不存在', opts), /未知状态/);
});

test('transitionItem 不修改原对象', () => {
  const base = item();
  const copy = { ...base };
  const next = M.transitionItem(base, '闲置', { now: new Date(2026, 11, 31, 10, 0), today: '2026-12-31' });
  assert.deepEqual(base, copy);
  assert.notEqual(next, base);
});

test('makeId 带时间戳和随机尾，且可注入随机数', () => {
  const a = M.makeId(1798725600000, () => 0);
  const b = M.makeId(1798725600000, () => 0.5);
  assert.match(a, /^b-[0-9a-z]+$/);
  assert.match(b, /^b-[0-9a-z]+$/);
  assert.notEqual(a, b);
  assert.equal(a, M.makeId(1798725600000, () => 0));
});
