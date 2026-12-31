'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LEGACY_DATA_PATH,
  DATA_PATH,
  FILE_HEADER,
  BelongingsParseError,
  BelongingsConflictError,
  BelongingsNotFoundError,
  parseBelongings,
  serializeItem,
  patchAdd,
  patchInsertBefore,
  patchUpdate,
  patchRemove,
  sameItems,
  BelongingsStore,
} = require('../src/store');

function keyboard(over = {}) {
  return {
    id: 'b-k7x2m9',
    name: '机械键盘',
    category: '数码',
    icon: 'keyboard',
    purchase_price: 599,
    purchase_date: '2026-06-20',
    current_status: '使用中',
    description: '第一把机械键盘',
    created_date: '2026-06-20',
    last_updated: '2026-12-27 21:30',
    exit_date: null,
    sold_price: null,
    status_at: '2026-06-20 09:12',
    ...over,
  };
}

function switchItem(over = {}) {
  return {
    id: 'b-p3q8d1',
    name: 'Switch',
    category: '数码',
    icon: null,
    purchase_price: 2099,
    purchase_date: '2023-06-18',
    current_status: '已转卖',
    description: '塞尔达限定机',
    created_date: '2023-06-18',
    last_updated: '2026-11-02 20:05',
    exit_date: '2026-11-02',
    sold_price: 1500,
    status_at: '2026-11-02 20:05',
    ...over,
  };
}

function fileWith(...items) {
  const blocks = items.map((it) => serializeItem(it)).join('\n\n');
  return `${FILE_HEADER}\n\n${blocks}\n`;
}

class FakeVault {
  constructor() {
    this.files = new Map();
    this.folders = new Set();
    this.listeners = new Map();
    this.failNextModify = false;
  }

  getAbstractFileByPath(path) {
    if (this.files.has(path)) return this.files.get(path);
    if (this.folders.has(path)) return { path, isFolder: true };
    return null;
  }

  async read(file) {
    if (!this.files.has(file.path)) throw new Error('文件不存在：' + file.path);
    return this.files.get(file.path).content;
  }

  async create(path, data) {
    if (this.files.has(path)) throw new Error('文件已存在：' + path);
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir && !this.folders.has(dir)) throw new Error('父文件夹不存在：' + dir);
    const file = { path, content: data };
    this.files.set(path, file);
    this._emit('create', file);
    return file;
  }

  async modify(file, data) {
    if (this.failNextModify) {
      this.failNextModify = false;
      throw new Error('模拟写盘失败');
    }
    if (!this.files.has(file.path)) throw new Error('文件不存在：' + file.path);
    const target = this.files.get(file.path);
    target.content = data;
    this._emit('modify', target);
  }

  async createFolder(path) {
    if (this.folders.has(path)) throw new Error('文件夹已存在：' + path);
    this.folders.add(path);
  }

  async delete(file) {
    this.files.delete(file.path);
    this._emit('delete', file);
  }

  async rename(file, newPath) {
    const current = this.files.get(file.path);
    if (!current) throw new Error('文件不存在：' + file.path);
    if (this.files.has(newPath)) throw new Error('目标文件已存在：' + newPath);
    const oldPath = file.path;
    this.files.delete(oldPath);
    current.path = newPath;
    this.files.set(newPath, current);
    this._emit('rename', current, oldPath);
  }

  externalWrite(path, content) {
    let file = this.files.get(path);
    if (!file) {
      file = { path, content };
      this.files.set(path, file);
    } else {
      file.content = content;
    }
    this._emit('modify', file);
  }

  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
  }

  off(name, fn) {
    if (this.listeners.has(name)) this.listeners.get(name).delete(fn);
  }

  _emit(name, file, ...rest) {
    for (const fn of [...(this.listeners.get(name) || [])]) fn(file, ...rest);
  }
}

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('serializeItem：在库物品格式与方案样例一致，空的可选字段不写行', () => {
  const text = serializeItem(keyboard());
  assert.equal(text, [
    '- 机械键盘 <!-- 归物:b-k7x2m9 -->',
    '  - 原价：¥599',
    '  - 购入日期：2026-06-20',
    '  - 状态：使用中',
    '  - 状态变更：2026-06-20 09:12',
    '  - 分类：数码',
    '  - 图标：keyboard',
    '  - 描述：第一把机械键盘',
    '  - 建档：2026-06-20',
    '  - 更新：2026-12-27 21:30',
  ].join('\n'));

  const minimal = serializeItem(keyboard({
    category: '',
    icon: null,
    description: '',
    purchase_price: 1000,
  }));
  assert.ok(!minimal.includes('  - 分类：'));
  assert.ok(!minimal.includes('  - 图标：'));
  assert.ok(!minimal.includes('  - 描述：'));
  assert.ok(minimal.includes('  - 原价：¥1,000'));
});

test('serializeItem：已转卖格式、千分位与出离/售价顺序', () => {
  const text = serializeItem(switchItem());
  assert.equal(text, [
    '- Switch <!-- 归物:b-p3q8d1 -->',
    '  - 原价：¥2,099',
    '  - 购入日期：2023-06-18',
    '  - 状态：已转卖',
    '  - 状态变更：2026-11-02 20:05',
    '  - 出离日期：2026-11-02',
    '  - 转卖售价：¥1,500',
    '  - 分类：数码',
    '  - 描述：塞尔达限定机',
    '  - 建档：2023-06-18',
    '  - 更新：2026-11-02 20:05',
  ].join('\n'));

  const discarded = serializeItem(switchItem({
    id: 'b-d1', current_status: '已丢弃', sold_price: null,
  }));
  assert.ok(!discarded.includes('转卖售价'));
  assert.ok(discarded.includes('  - 出离日期：2026-11-02'));
});

test('serializeItem：小数金额保持原值、货币前缀可换、缺字段与换行报错', () => {
  assert.ok(serializeItem(keyboard({ purchase_price: 599.5 })).includes('原价：¥599.5'));
  assert.ok(serializeItem(keyboard({ purchase_price: 0.05 })).includes('原价：¥0.05'));
  assert.ok(serializeItem(keyboard(), { currency: '$' }).includes('原价：$599'));
  assert.ok(serializeItem(keyboard(), { currency: '' }).includes('原价：599'));
  assert.throws(() => serializeItem(keyboard({ name: 'a\nb' })), /不能包含换行/);
  assert.throws(() => serializeItem(keyboard({ description: 'a\r\nb' })), /不能包含换行/);
  assert.throws(() => serializeItem(switchItem({ exit_date: null })), /缺少出离日期/);
  assert.throws(() => serializeItem(keyboard({ id: 'bad id' })), /id 无效/);
});

test('parseBelongings：整文件解析与序列化往返一致', () => {
  const content = fileWith(keyboard(), switchItem());
  const parsed = parseBelongings(content);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.blocks.length, 2);
  assert.equal(sameItems(parsed.items, [keyboard(), switchItem()]), true);
  assert.equal(parsed.blocks[0].startLine, 3);
  assert.equal(parsed.blocks[0].endLine, 12);
  assert.equal(parsed.blocks[1].startLine, 14);
  assert.equal(parsed.blocks[0].raw, serializeItem(keyboard()));
  assert.equal(parsed.blocks[1].raw, serializeItem(switchItem()));
});

test('parseBelongings：容忍手动改的货币符号、千分位和英文冒号', () => {
  const content = [
    '# 归物',
    '',
    '- 旧耳机 <!-- 归物:b-old -->',
    '  - 原价: ￥1,299',
    '  - 购入日期: 2025-05-20',
    '  - 状态: 已转卖',
    '  - 状态变更: 2026-11-02 20:05',
    '  - 出离日期: 2026-11-02',
    '  - 转卖售价: $800',
    '  - 分类: 数码',
    '  - 建档: 2025-05-20',
    '  - 更新: 2026-11-02 20:05',
    '',
  ].join('\n');
  const parsed = parseBelongings(content);
  assert.equal(parsed.items.length, 1);
  const it = parsed.items[0];
  assert.equal(it.purchase_price, 1299);
  assert.equal(it.sold_price, 800);
  assert.equal(it.current_status, '已转卖');
  assert.equal(it.category, '数码');
  assert.equal(it.icon, null);
  assert.equal(it.description, '');
});

test('parseBelongings：空文件和只有标题的文件返回空列表', () => {
  assert.deepEqual(parseBelongings('').items, []);
  assert.deepEqual(parseBelongings(`${FILE_HEADER}\n`).items, []);
  assert.deepEqual(parseBelongings('# 归物\n\n一些自己的文字\n').items, []);
});

test('parseBelongings：无 id 注释的自定义列表不误判为物品', () => {
  const content = `# 归物\n\n- 购物清单\n  - 牛奶\n  - 面包\n\n${serializeItem(keyboard())}\n`;
  const parsed = parseBelongings(content);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, 'b-k7x2m9');
});

test('parseBelongings：各类错误带行号，不擅自修', () => {
  const cases = [
    {
      content: '# 归物\n\n- 机械键盘\n  - 原价：¥599\n',
      line: 3,
      msg: /缺少.*归物:id/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard()).replace('  - 原价：¥599', '  - 原价 ¥599')}\n`,
      line: 4,
      msg: /字段行格式/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard()).replace('  - 分类：数码', '  - 颜色：黑')}\n`,
      line: 8,
      msg: /无法识别的字段/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard()).replace('  - 原价：¥599', '  - 原价：abc')}\n`,
      line: 4,
      msg: /原价格式无效/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard()).replace('  - 状态：使用中', '  - 状态：送人')}\n`,
      line: 6,
      msg: /状态只能是/,
    },
    {
      content: `# 归物\n\n${serializeItem(switchItem()).replace('  - 出离日期：2026-11-02\n', '')}\n`,
      line: 3,
      msg: /必须写「出离日期」/,
    },
    {
      content: `# 归物\n\n${serializeItem(switchItem()).replace('  - 状态：已转卖', '  - 状态：已丢弃')}\n`,
      line: 9,
      msg: /只适用于已转卖/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard())}\n\n${serializeItem(keyboard({ name: '第二个' }))}\n`,
      line: 14,
      msg: /id 重复/,
    },
    {
      content: `# 归物\n\n${serializeItem(keyboard()).replace('  - 分类：数码', '  - 分类：数码\n   - 图标：keyboard')}\n`,
      line: 9,
      msg: /字段缩进应为两格|字段行格式/,
    },
  ];

  for (const c of cases) {
    assert.throws(() => parseBelongings(c.content), (err) => {
      assert.ok(err instanceof BelongingsParseError);
      assert.equal(err.code, 'GUWU_PARSE');
      assert.equal(err.line, c.line, `期望行号 ${c.line}，实际 ${err.line}：${err.message}`);
      assert.match(err.message, c.msg);
      return true;
    });
  }
});

test('parseBelongings：strict:false 返回全部错误并保留可解析的物品', () => {
  const bad = serializeItem(keyboard()).replace('  - 原价：¥599', '  - 原价：abc');
  const content = `# 归物\n\n${bad}\n\n${serializeItem(switchItem())}\n`;
  const parsed = parseBelongings(content, { strict: false });
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.errors[0].line, 4);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, 'b-p3q8d1');
});

test('patchUpdate：只替换目标块，前后文字与其他块逐字节保留', () => {
  const b1 = serializeItem(keyboard());
  const b2 = serializeItem(switchItem());
  const prefix = '# 归物\n\n<!-- 我的备注 -->\n\n';
  const suffix = '\n\n自由文字保留。\n';
  const content = prefix + b1 + '\n\n' + b2 + suffix;
  const before = parseBelongings(content);
  const updated = keyboard({
    name: '机械键盘 Pro',
    purchase_price: 699,
    description: '换过轴',
    last_updated: '2026-12-31 16:30',
  });
  const out = patchUpdate(content, updated);
  assert.ok(out.startsWith(prefix));
  assert.ok(out.endsWith(`\n\n${b2}${suffix}`));
  assert.ok(out.includes(serializeItem(updated)));
  assert.ok(!out.includes(b1));
  const parsed = parseBelongings(out);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].name, '机械键盘 Pro');
  assert.equal(parsed.items[0].purchase_price, 699);
  assert.equal(sameItems(parsed.items.slice(1), [switchItem()]), true);
  assert.equal(parsed.blocks[1].raw, before.blocks[1].raw);
});

test('patchUpdate：CRLF 文件保持 CRLF，其他块逐字节保留', () => {
  const content = (`${FILE_HEADER}\n\n${serializeItem(keyboard())}\n\n${serializeItem(switchItem())}\n`).replace(/\n/g, '\r\n');
  const before = parseBelongings(content);
  const out = patchUpdate(content, keyboard({ purchase_price: 700 }), { eol: '\r\n' });
  assert.ok(out.includes(before.blocks[1].raw));
  assert.equal(out.replace(/\r\n/g, '').includes('\n'), false);
  assert.equal(parseBelongings(out).items[0].purchase_price, 700);
});

test('patchAdd：空内容创建带标题的文件；已有内容只追加不改旧字节', () => {
  const fresh = patchAdd('', keyboard());
  assert.ok(fresh.startsWith(`${FILE_HEADER}\n\n- 机械键盘`));
  assert.ok(fresh.endsWith('\n'));
  assert.equal(parseBelongings(fresh).items.length, 1);

  const existing = `# 归物\n\n我的说明\n${serializeItem(keyboard())}\n`;
  const out = patchAdd(existing, switchItem());
  assert.ok(out.startsWith(existing));
  assert.ok(out.endsWith(serializeItem(switchItem()) + '\n'));
  assert.equal(parseBelongings(out).items.length, 2);

  const noTrailingNl = serializeItem(keyboard());
  const out2 = patchAdd(noTrailingNl, switchItem());
  assert.ok(out2.startsWith(noTrailingNl));
  assert.equal(parseBelongings(out2).items.length, 2);
  assert.throws(() => patchAdd(existing, keyboard()), /相同 id/);
});

test('patchRemove：删中间块清掉相邻空行，删最后块不留文件尾空行', () => {
  const content = `# 归物\n\n${serializeItem(keyboard())}\n\n${serializeItem(switchItem())}\n`;
  const out = patchRemove(content, 'b-k7x2m9');
  assert.equal(out, `# 归物\n\n${serializeItem(switchItem())}\n`);
  assert.equal(parseBelongings(out).items.length, 1);

  const out2 = patchRemove(out, 'b-p3q8d1');
  assert.equal(out2, '# 归物\n');
  assert.equal(parseBelongings(out2).items.length, 0);

  const onlyBlock = serializeItem(keyboard());
  assert.equal(patchRemove(onlyBlock, 'b-k7x2m9'), '');

  assert.throws(() => patchRemove(content, 'b-missing'), (err) => {
    assert.ok(err instanceof BelongingsNotFoundError);
    assert.equal(err.code, 'GUWU_NOT_FOUND');
    return true;
  });
});

test('BelongingsStore：首次 load 不建文件；第一次 add 才建 记录/ 和 记录/goods.md', async () => {
  const vault = new FakeVault();
  const store = new BelongingsStore({ vault });
  const snap = await store.load();
  assert.deepEqual(snap.items, []);
  assert.equal(vault.files.size, 0);
  assert.equal(vault.folders.size, 0);

  await store.add(keyboard());
  assert.equal(vault.folders.has('记录'), true);
  assert.equal(vault.files.has(DATA_PATH), true);
  const content = vault.files.get(DATA_PATH).content;
  assert.ok(content.startsWith(`${FILE_HEADER}\n\n`));
  assert.equal(parseBelongings(content).items.length, 1);

  const store2 = new BelongingsStore({ vault });
  const loaded = await store2.load();
  assert.equal(sameItems(loaded.items, [keyboard()]), true);
});

test('BelongingsStore：add / update / remove 落盘并跨实例读回', async () => {
  const vault = new FakeVault();
  const store = new BelongingsStore({ vault });
  await store.load();
  await store.add(keyboard());
  await store.add(switchItem());

  const updated = keyboard({ name: '机械键盘 Pro', purchase_price: 699, last_updated: '2026-12-31 16:40' });
  await store.update(updated);
  assert.equal(store.getItems().length, 2);
  assert.equal(store.getItems()[0].purchase_price, 699);

  const removed = await store.remove('b-p3q8d1');
  assert.equal(removed.id, 'b-p3q8d1');
  assert.equal(store.getItems().length, 1);

  const fresh = new BelongingsStore({ vault });
  const loaded = await fresh.load();
  assert.equal(sameItems(loaded.items, [updated]), true);
  assert.equal(vault.files.get(DATA_PATH).content.includes('Switch'), false);
});

test('BelongingsStore：写前发现外部改动时拒写，文件保持外部版本', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  await vault.create(DATA_PATH, fileWith(keyboard()));
  const store = new BelongingsStore({ vault });
  await store.load();

  const external = fileWith(keyboard({ name: '外部改的名字' }));
  vault.externalWrite(DATA_PATH, external);

  await assert.rejects(() => store.add(switchItem()), (err) => {
    assert.ok(err instanceof BelongingsConflictError);
    assert.equal(err.code, 'GUWU_CONFLICT');
    return true;
  });
  assert.equal(vault.files.get(DATA_PATH).content, external);
  assert.equal(store.getItems()[0].name, '机械键盘');

  // 重新 load 后才接受外部内容
  const reloaded = await store.load();
  assert.equal(reloaded.items[0].name, '外部改的名字');
  await store.add(switchItem());
  assert.equal(parseBelongings(vault.files.get(DATA_PATH).content).items.length, 2);
});

test('BelongingsStore：已加载的文件被外部删除后也按冲突处理', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  await vault.create(DATA_PATH, fileWith(keyboard()));
  const store = new BelongingsStore({ vault });
  await store.load();
  const file = vault.files.get(DATA_PATH);
  await vault.delete(file);

  await assert.rejects(() => store.update(keyboard({ name: 'x' })), BelongingsConflictError);
  assert.equal(vault.files.has(DATA_PATH), false);
  assert.equal(store.getItems().length, 1);
});

test('BelongingsStore：写盘失败回滚内存，磁盘保持旧内容', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const original = fileWith(keyboard());
  await vault.create(DATA_PATH, original);
  const store = new BelongingsStore({ vault });
  await store.load();

  vault.failNextModify = true;
  await assert.rejects(() => store.update(keyboard({ name: '会失败', purchase_price: 1 })), /模拟写盘失败/);
  assert.equal(vault.files.get(DATA_PATH).content, original);
  assert.equal(sameItems(store.getItems(), [keyboard()]), true);
});

test('BelongingsStore：序列化校验失败（字段含换行）不写盘', async () => {
  const vault = new FakeVault();
  const store = new BelongingsStore({ vault });
  await store.load();

  await assert.rejects(() => store.add(keyboard({ description: '第一行\n第二行' })), /不能包含换行/);
  assert.equal(vault.files.size, 0);
  assert.equal(store.getItems().length, 0);
});

test('BelongingsStore：并发两次 add 走串行队列，两次都成功落盘', async () => {
  const vault = new FakeVault();
  const store = new BelongingsStore({ vault });
  await store.load();
  await Promise.all([
    store.add(keyboard()),
    store.add(switchItem({ id: 'b-p3q8d1', current_status: '使用中', exit_date: null, sold_price: null, name: '第二件' })),
  ]);
  assert.equal(store.getItems().length, 2);
  const parsed = parseBelongings(vault.files.get(DATA_PATH).content);
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(parsed.items.map((x) => x.id), ['b-k7x2m9', 'b-p3q8d1']);
});

test('BelongingsStore：不存在的 id 更新/删除抛 NotFound 且不动文件', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const original = fileWith(keyboard());
  await vault.create(DATA_PATH, original);
  const store = new BelongingsStore({ vault });
  await store.load();

  await assert.rejects(() => store.update(keyboard({ id: 'b-nope' })), BelongingsNotFoundError);
  await assert.rejects(() => store.remove('b-nope'), BelongingsNotFoundError);
  assert.equal(vault.files.get(DATA_PATH).content, original);
});

test('BelongingsStore：watch 外部改动自动重载并回调，自己写入短路，unwatch 后不再响应', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  await vault.create(DATA_PATH, fileWith(keyboard()));
  const store = new BelongingsStore({ vault });
  await store.load();

  const calls = [];
  const unwatch = store.watch((snapshot, err) => calls.push({ snapshot, err }));
  await tick();
  assert.equal(calls.length, 0);

  // 自己写入不应触发回调
  await store.add(switchItem());
  await tick();
  assert.equal(calls.length, 0);

  // 外部改动触发重载（内容必须与上次写入不同）
  const external = fileWith(keyboard(), switchItem({ name: '外部 Switch' }));
  vault.externalWrite(DATA_PATH, external);
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].err, null);
  assert.equal(calls[0].snapshot.items.length, 2);
  assert.equal(calls[0].snapshot.items[1].name, '外部 Switch');

  unwatch();
  vault.externalWrite(DATA_PATH, fileWith(keyboard()));
  await tick();
  assert.equal(calls.length, 1);
});

test('BelongingsStore：watch 处理外部创建、删除与重命名', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const store = new BelongingsStore({ vault });
  await store.load();

  const calls = [];
  const unwatch = store.watch((snapshot, err) => calls.push({ snapshot, err }));

  await vault.create(DATA_PATH, fileWith(keyboard()));
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].snapshot.items.length, 1);

  // 外部把文件移走：内存同步为空，不能继续显示旧数据
  await vault.rename(vault.files.get(DATA_PATH), '记录/别处.md');
  await tick();
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].snapshot.items.length, 0);

  // 外部把文件改回 goods.md：重新读回内容
  await vault.rename(vault.files.get('记录/别处.md'), DATA_PATH);
  await tick();
  await tick();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].snapshot.items.length, 1);

  // 外部删除：同样清空
  await vault.delete(vault.files.get(DATA_PATH));
  await tick();
  await tick();
  assert.equal(calls.length, 4);
  assert.equal(calls[3].snapshot.items.length, 0);

  unwatch();
  await vault.create(DATA_PATH, fileWith(keyboard()));
  await tick();
  await tick();
  assert.equal(calls.length, 4);
});

test('BelongingsStore：watch 遇到外部坏文件时回调错误，旧内存数据保留', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  await vault.create(DATA_PATH, fileWith(keyboard()));
  const store = new BelongingsStore({ vault });
  await store.load();

  const calls = [];
  store.watch((snapshot, err) => calls.push({ snapshot, err }));
  vault.externalWrite(DATA_PATH, '# 归物\n\n- 坏块 <!-- 归物:b-bad -->\n  - 原价：abc\n');
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].snapshot, null);
  assert.equal(calls[0].err.code, 'GUWU_PARSE');
  assert.equal(calls[0].err.line, 4);
  assert.equal(sameItems(store.getItems(), [keyboard()]), true);
  store.close();
});

test('patchInsertBefore：按指定条目之前插入，保留其余块顺序', () => {
  const a = keyboard();
  const b = switchItem({ id: 'b-second', name: '第二件' });
  const restored = keyboard({ id: 'b-restored', name: '恢复件' });
  const content = fileWith(a, b);
  const next = patchInsertBefore(content, restored, b.id);
  const parsed = parseBelongings(next);
  assert.deepEqual(parsed.items.map((x) => x.id), [a.id, restored.id, b.id]);
  assert.equal(parsed.items[1].name, '恢复件');
});

test('BelongingsStore.restore：按原位置写回，保留 id 冲突校验与旧块顺序', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const a = keyboard();
  const b = switchItem();
  const c = keyboard({ id: 'b-third', name: '第三件', purchase_date: '2026-08-01' });
  await vault.create(DATA_PATH, fileWith(a, b, c));
  const store = new BelongingsStore({ vault });
  await store.load();

  await store.remove(b.id);
  assert.deepEqual(store.getItems().map((x) => x.id), [a.id, c.id]);
  await store.restore(b, c.id);
  assert.deepEqual(store.getItems().map((x) => x.id), [a.id, b.id, c.id]);
  const parsed = parseBelongings(vault.files.get(DATA_PATH).content);
  assert.deepEqual(parsed.items.map((x) => x.id), [a.id, b.id, c.id]);

  await assert.rejects(() => store.restore(a, null), /已存在相同 id/);
  await assert.rejects(() => store.restore(keyboard({ id: 'b-missing-next' }), 'b-nope'), BelongingsNotFoundError);
});

test('数据文件改名为 记录/goods.md：打开旧 记录/归物.md 时自动改名迁移，内容与后续写入都落到新文件', async () => {
  assert.equal(DATA_PATH, '记录/goods.md');
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const original = fileWith(keyboard());
  await vault.create(LEGACY_DATA_PATH, original);
  const store = new BelongingsStore({ vault });
  const snap = await store.load();
  assert.equal(vault.files.has(LEGACY_DATA_PATH), false);
  assert.equal(vault.files.get(DATA_PATH).content, original);
  assert.deepEqual(snap.items.map((x) => x.id), [keyboard().id]);
  await store.add(switchItem());
  const parsed = parseBelongings(vault.files.get(DATA_PATH).content);
  assert.deepEqual(parsed.items.map((x) => x.id), [keyboard().id, switchItem().id]);
  assert.equal(vault.files.has(LEGACY_DATA_PATH), false);
  store.close();
});

test('新旧文件同时存在时优先读 记录/goods.md，不覆盖也不动旧的 记录/归物.md', async () => {
  const vault = new FakeVault();
  await vault.createFolder('记录');
  const legacyContent = fileWith(keyboard({ name: '旧文件物品' }));
  const newContent = fileWith(switchItem({ name: '新文件物品' }));
  await vault.create(LEGACY_DATA_PATH, legacyContent);
  await vault.create(DATA_PATH, newContent);
  const store = new BelongingsStore({ vault });
  const snap = await store.load();
  assert.deepEqual(snap.items.map((x) => x.name), ['新文件物品']);
  assert.equal(vault.files.get(LEGACY_DATA_PATH).content, legacyContent);
  assert.equal(vault.files.get(DATA_PATH).content, newContent);
  store.close();
});
