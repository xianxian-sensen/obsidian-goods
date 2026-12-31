'use strict';

const {
  STATUSES,
  MAX_PRICE,
  isExited,
  isValidDate,
  normalizeItem,
} = require('./model/belongings');

const DATA_FOLDER = '记录';
const DATA_PATH = '记录/goods.md';
const LEGACY_DATA_PATH = '记录/归物.md';
const FILE_HEADER = '# 归物';
const FIELD_KEYS = Object.freeze([
  '原价',
  '购入日期',
  '状态',
  '状态变更',
  '出离日期',
  '转卖售价',
  '分类',
  '图标',
  '描述',
  '建档',
  '更新',
]);
const KNOWN_FIELD_SET = new Set(FIELD_KEYS);

class BelongingsParseError extends Error {
  constructor(errors) {
    const list = Array.isArray(errors) ? errors : [];
    const first = list[0];
    super(first ? `归物文件第 ${first.line} 行：${first.message}` : '归物文件解析失败');
    this.name = 'BelongingsParseError';
    this.code = 'GUWU_PARSE';
    this.line = first ? first.line : null;
    this.errors = list;
  }
}

class BelongingsConflictError extends Error {
  constructor(message = '文件已被外部修改，请重新加载后再试') {
    super(message);
    this.name = 'BelongingsConflictError';
    this.code = 'GUWU_CONFLICT';
  }
}

class BelongingsNotFoundError extends Error {
  constructor(id) {
    super(`未找到物品：${id}`);
    this.name = 'BelongingsNotFoundError';
    this.code = 'GUWU_NOT_FOUND';
    this.id = id;
  }
}

class BelongingsWriteError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BelongingsWriteError';
    this.code = 'GUWU_WRITE';
  }
}

function scanLines(content) {
  const lines = [];
  let i = 0;
  while (i < content.length) {
    const nl = content.indexOf('\n', i);
    if (nl === -1) {
      let text = content.slice(i);
      let end = content.length;
      if (text.endsWith('\r')) {
        text = text.slice(0, -1);
        end -= 1;
      }
      lines.push({ text, start: i, end, eol: '' });
      break;
    }
    let text = content.slice(i, nl);
    let eol = '\n';
    if (text.endsWith('\r')) {
      text = text.slice(0, -1);
      eol = '\r\n';
    }
    lines.push({ text, start: i, end: nl - (eol === '\r\n' ? 1 : 0), eol });
    i = nl + 1;
  }
  return lines;
}

function isValidDateTime(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return false;
  if (!isValidDate(m[1])) return false;
  return Number(m[2]) < 24 && Number(m[3]) < 60;
}

function parseMoney(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return NaN;
  const cleaned = s.replace(/[¥￥$元,，\s]/g, '');
  if (!/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(cleaned)) return NaN;
  return Number(cleaned);
}

function formatAmount(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) throw new Error('金额不是有效数字');
  const sign = value < 0 ? '-' : '';
  const s = Math.abs(value).toString();
  if (/e/i.test(s)) return sign + s;
  const parts = s.split('.');
  const grouped = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return sign + grouped + (parts[1] ? '.' + parts[1] : '');
}

function getEol(content) {
  return String(content || '').includes('\r\n') ? '\r\n' : '\n';
}

function findItemStart(text) {
  const m = /^- (.+?)\s+<!--\s*归物\s*:\s*([^\s>]+)\s*-->\s*$/.exec(text);
  if (!m) return null;
  return { name: m[1].trim(), id: m[2].trim() };
}

function isKnownFieldLine(text) {
  const m = /^  - ([^：:]+?)[：:](.*)$/.exec(text);
  if (!m) return false;
  return KNOWN_FIELD_SET.has(m[1].trim());
}

function parseBelongings(content, options = {}) {
  const strict = options.strict !== false;
  const text = typeof content === 'string' ? content : '';
  const lines = scanLines(text);
  const items = [];
  const blocks = [];
  const errors = [];
  const seenIds = new Map();
  let i = 0;

  const addError = (line, message) => errors.push({ line, message });

  while (i < lines.length) {
    const line = lines[i];
    const start = findItemStart(line.text);

    if (!start) {
      // 顶行写了归物注释但格式不对
      if (/^-\s/.test(line.text) && /<!--\s*归物\s*:/.test(line.text)) {
        addError(i + 1, '物品块顶行格式应为「- 名称 <!-- 归物:id -->」');
        i += 1;
        continue;
      }
      // 顶行像物品但漏了 id 注释，且下面有已知字段行
      if (line.text.startsWith('- ')) {
        let k = i + 1;
        let hasField = false;
        while (k < lines.length && lines[k].text.startsWith('  ')) {
          if (isKnownFieldLine(lines[k].text)) { hasField = true; break; }
          k += 1;
        }
        if (hasField) {
          addError(i + 1, '物品块顶行缺少 <!-- 归物:id --> 注释');
        }
      }
      i += 1;
      continue;
    }

    const blockStartLine = i + 1;
    const blockStartOffset = line.start;
    const fields = new Map();
    let j = i + 1;

    while (j < lines.length && lines[j].text.startsWith('  ')) {
      const child = lines[j].text;
      const m = /^  - ([^：:]+?)[：:](.*)$/.exec(child);
      if (!m) {
        addError(j + 1, '字段行格式应为「  - 字段：值」');
        j += 1;
        continue;
      }
      const key = m[1].trim();
      const value = m[2].trim();
      if (!KNOWN_FIELD_SET.has(key)) {
        addError(j + 1, `无法识别的字段「${key}」`);
      } else if (fields.has(key)) {
        addError(j + 1, `字段「${key}」重复`);
      } else {
        fields.set(key, { value, line: j + 1 });
      }
      j += 1;
    }

    // 块后面紧跟单个空格或 Tab 缩进，视为漏了两格缩进
    if (j < lines.length && lines[j].text !== '' && /^[ \t]/.test(lines[j].text)) {
      addError(j + 1, '字段缩进应为两格');
    }

    const blockEndOffset = lines[j - 1].end;
    const raw = text.slice(blockStartOffset, blockEndOffset);
    const block = {
      id: start.id,
      startLine: blockStartLine,
      endLine: j,
      startOffset: blockStartOffset,
      endOffset: blockEndOffset,
      raw,
    };

    const blockErrorsBefore = errors.length;

    if (!start.name) addError(blockStartLine, '物品名称不能为空');
    if (!/^[A-Za-z0-9_-]+$/.test(start.id)) {
      addError(blockStartLine, '物品 id 只能包含字母、数字、- 和 _');
    }

    if (seenIds.has(start.id)) {
      addError(blockStartLine, `物品 id 重复：${start.id}（首次出现在第 ${seenIds.get(start.id)} 行）`);
    } else {
      seenIds.set(start.id, blockStartLine);
    }

    const requireField = (key) => {
      const f = fields.get(key);
      if (!f) {
        addError(blockStartLine, `缺少必填字段「${key}」`);
        return null;
      }
      return f;
    };

    const priceField = requireField('原价');
    let price = 0;
    if (priceField) {
      price = parseMoney(priceField.value);
      if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
        addError(priceField.line, '原价格式无效或超出 0–1 万亿');
      }
    }

    const purchaseField = requireField('购入日期');
    if (purchaseField && !isValidDate(purchaseField.value)) {
      addError(purchaseField.line, '购入日期应为 YYYY-MM-DD');
    }

    const statusField = requireField('状态');
    let status = null;
    if (statusField) {
      if (!STATUSES.includes(statusField.value)) {
        addError(statusField.line, `状态只能是：${STATUSES.join(' / ')}`);
      } else {
        status = statusField.value;
      }
    }

    const statusAtField = requireField('状态变更');
    if (statusAtField && !isValidDateTime(statusAtField.value)) {
      addError(statusAtField.line, '状态变更时间应为 YYYY-MM-DD HH:mm');
    }

    const createdField = requireField('建档');
    if (createdField && !isValidDate(createdField.value)) {
      addError(createdField.line, '建档日期应为 YYYY-MM-DD');
    }

    const updatedField = requireField('更新');
    if (updatedField && !isValidDateTime(updatedField.value)) {
      addError(updatedField.line, '更新时间应为 YYYY-MM-DD HH:mm');
    }

    const exitField = fields.get('出离日期');
    const soldField = fields.get('转卖售价');
    let exitDate = null;
    let soldPrice = null;

    if (status && isExited(status)) {
      if (!exitField) {
        addError(blockStartLine, `${status}的物品必须写「出离日期」`);
      } else if (!isValidDate(exitField.value)) {
        addError(exitField.line, '出离日期应为 YYYY-MM-DD');
      } else {
        exitDate = exitField.value;
        if (purchaseField && isValidDate(purchaseField.value) && exitDate < purchaseField.value) {
          addError(exitField.line, '出离日期不能早于购入日期');
        }
      }
    } else if (status) {
      if (exitField) addError(exitField.line, '在库物品不能写「出离日期」');
      if (soldField) addError(soldField.line, '在库物品不能写「转卖售价」');
    }

    if (soldField) {
      if (status && status !== '已转卖') {
        addError(soldField.line, '「转卖售价」只适用于已转卖');
      } else {
        soldPrice = parseMoney(soldField.value);
        if (!Number.isFinite(soldPrice) || soldPrice < 0 || soldPrice > MAX_PRICE) {
          addError(soldField.line, '转卖售价格式无效或超出 0–1 万亿');
        }
      }
    }

    if (errors.length === blockErrorsBefore) {
      const item = normalizeItem({
        id: start.id,
        name: start.name,
        category: fields.get('分类') ? fields.get('分类').value : '',
        icon: fields.get('图标') ? fields.get('图标').value : null,
        purchase_price: price,
        purchase_date: purchaseField.value,
        current_status: status,
        description: fields.get('描述') ? fields.get('描述').value : '',
        created_date: createdField.value,
        last_updated: updatedField.value,
        exit_date: exitDate,
        sold_price: soldPrice,
        status_at: statusAtField.value,
      });
      items.push(item);
      blocks.push(block);
    }

    i = j;
  }

  if (errors.length && strict) throw new BelongingsParseError(errors);
  return { items, blocks, errors, lineCount: lines.length };
}

function serializeItem(rawItem, options = {}) {
  const eol = options.eol === '\r\n' ? '\r\n' : '\n';
  const item = normalizeItem(rawItem);
  const currency = options.currency !== undefined ? String(options.currency) : '¥';

  if (!item.id || !/^[A-Za-z0-9_-]+$/.test(item.id)) throw new Error('无法写入：物品 id 无效');
  if (!item.name) throw new Error('无法写入：物品名称不能为空');
  for (const field of ['name', 'category', 'icon', 'description']) {
    if (item[field] && /[\r\n]/.test(item[field])) throw new Error('无法写入：物品字段不能包含换行');
  }
  if (!item.purchase_date || !isValidDate(item.purchase_date)) throw new Error('无法写入：购入日期无效');
  if (!item.created_date || !isValidDate(item.created_date)) throw new Error('无法写入：建档日期无效');
  if (!item.last_updated || !isValidDateTime(item.last_updated)) throw new Error('无法写入：更新时间无效');
  if (!item.status_at || !isValidDateTime(item.status_at)) throw new Error('无法写入：状态变更时间无效');
  if (isExited(item.current_status) && !item.exit_date) throw new Error('无法写入：离场物品缺少出离日期');

  const lines = [
    `- ${item.name} <!-- 归物:${item.id} -->`,
    `  - 原价：${currency}${formatAmount(item.purchase_price)}`,
    `  - 购入日期：${item.purchase_date}`,
    `  - 状态：${item.current_status}`,
    `  - 状态变更：${item.status_at}`,
  ];
  if (isExited(item.current_status) && item.exit_date) {
    lines.push(`  - 出离日期：${item.exit_date}`);
  }
  if (item.current_status === '已转卖' && item.sold_price !== null) {
    lines.push(`  - 转卖售价：${currency}${formatAmount(item.sold_price)}`);
  }
  if (item.category) lines.push(`  - 分类：${item.category}`);
  if (item.icon) lines.push(`  - 图标：${item.icon}`);
  if (item.description) lines.push(`  - 描述：${item.description}`);
  lines.push(`  - 建档：${item.created_date}`);
  lines.push(`  - 更新：${item.last_updated}`);
  return lines.join(eol);
}

function assertUniqueId(items, item) {
  if (items.some((it) => it.id === item.id)) throw new Error(`已存在相同 id：${item.id}`);
}

function patchAdd(content, item, options = {}) {
  const text = typeof content === 'string' ? content : '';
  const parsed = parseBelongings(text);
  const normalized = normalizeItem(item);
  assertUniqueId(parsed.items, normalized);

  const eol = options.eol || getEol(text) || '\n';
  const block = serializeItem(normalized, { ...options, eol });

  if (!text.trim()) {
    return `${FILE_HEADER}${eol}${eol}${block}${eol}`;
  }

  let prefix = text;
  if (!prefix.endsWith(eol)) prefix += eol;
  if (!prefix.endsWith(eol + eol)) prefix += eol;
  return prefix + block + eol;
}

function patchInsertBefore(content, item, beforeId, options = {}) {
  const text = typeof content === 'string' ? content : '';
  const parsed = parseBelongings(text);
  const normalized = normalizeItem(item);
  assertUniqueId(parsed.items, normalized);
  if (!beforeId) return patchAdd(text, normalized, options);

  const block = findBlock(parsed, beforeId);
  const eol = options.eol || getEol(text) || '\n';
  const blockText = serializeItem(normalized, { ...options, eol });
  const at = block.startOffset;
  return text.slice(0, at) + blockText + eol + eol + text.slice(at);
}

function findBlock(parsed, id) {
  const block = parsed.blocks.find((b) => b.id === id);
  if (!block) throw new BelongingsNotFoundError(id);
  return block;
}

function patchUpdate(content, item, options = {}) {
  const text = typeof content === 'string' ? content : '';
  const parsed = parseBelongings(text);
  const normalized = normalizeItem(item);
  const block = findBlock(parsed, normalized.id);
  const eol = options.eol || getEol(text) || '\n';
  const blockText = serializeItem(normalized, { ...options, eol });
  return text.slice(0, block.startOffset) + blockText + text.slice(block.endOffset);
}

function patchRemove(content, id) {
  const text = typeof content === 'string' ? content : '';
  const parsed = parseBelongings(text);
  const block = findBlock(parsed, id);
  let start = block.startOffset;
  let end = block.endOffset;

  if (text.startsWith('\r\n', end)) end += 2;
  else if (text[end] === '\n') end += 1;

  let before = text.slice(0, start);
  let after = text.slice(end);

  // 删掉块后留下的一个分隔空行
  if (after.startsWith('\r\n')) after = after.slice(2);
  else if (after.startsWith('\n')) after = after.slice(1);

  // 删的是最后一块时，不留下文件末尾的空行
  if (after === '') {
    if (before.endsWith('\r\n\r\n')) before = before.slice(0, -2);
    else if (before.endsWith('\n\n')) before = before.slice(0, -1);
  }
  return before + after;
}

const WATCH_EVENTS = Object.freeze(['modify', 'create', 'delete', 'rename']);

function cloneItem(item) {
  return { ...item };
}

function sameItems(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const keys = [
    'id', 'name', 'category', 'icon', 'purchase_price', 'purchase_date',
    'current_status', 'description', 'created_date', 'last_updated',
    'exit_date', 'sold_price', 'status_at',
  ];
  for (let i = 0; i < a.length; i += 1) {
    for (const key of keys) {
      if (a[i][key] !== b[i][key]) return false;
    }
  }
  return true;
}

class BelongingsStore {
  constructor({ vault, path = DATA_PATH } = {}) {
    if (!vault) throw new Error('BelongingsStore 需要 Obsidian vault');
    this.vault = vault;
    this.path = path;
    this.folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    this.content = '';
    this.items = [];
    this.blocks = [];
    this.loaded = false;
    this.closed = false;
    this._queue = Promise.resolve();
    this._pendingContent = null;
    this._watchHandler = null;
    this._onChange = null;
    this._migrating = false;
  }

  snapshot() {
    return { items: this.items.map(cloneItem), content: this.content };
  }

  getItems() {
    return this.items.map(cloneItem);
  }

  async load() {
    let file = this.vault.getAbstractFileByPath(this.path);
    if (!file && this.path === DATA_PATH) {
      await this._migrateLegacyFile();
      file = this.vault.getAbstractFileByPath(this.path);
    }
    if (!file) {
      this.content = '';
      this.items = [];
      this.blocks = [];
      this.loaded = true;
      return this.snapshot();
    }
    const content = await this.vault.read(file);
    const parsed = parseBelongings(content);
    this.content = content;
    this.items = parsed.items;
    this.blocks = parsed.blocks;
    this.loaded = true;
    return this.snapshot();
  }

  /**
   * 旧版本数据文件叫 记录/归物.md；升级后改为 记录/goods.md。
   * 仅当新文件不存在且旧文件存在时改名迁移，已有新文件时绝不动旧文件。
   */
  async _migrateLegacyFile() {
    if (this.path !== DATA_PATH) return;
    if (this.vault.getAbstractFileByPath(this.path)) return;
    const legacy = this.vault.getAbstractFileByPath(LEGACY_DATA_PATH);
    if (!legacy || legacy.isFolder) return;
    this._migrating = true;
    try {
      await this._ensureFolder();
      if (typeof this.vault.rename === 'function') {
        try {
          await this.vault.rename(legacy, this.path);
          return;
        } catch (_) {
          // 宿主不支持改名时退回“复制内容再删旧文件”
        }
      }
      try {
        const content = await this.vault.read(legacy);
        if (!this.vault.getAbstractFileByPath(this.path)) await this.vault.create(this.path, content);
        const oldFile = this.vault.getAbstractFileByPath(LEGACY_DATA_PATH);
        if (oldFile && !oldFile.isFolder && typeof this.vault.delete === 'function') await this.vault.delete(oldFile);
      } catch (_) {
        // 迁移失败不覆盖任何内容，留待下次打开再试
      }
    } finally {
      this._migrating = false;
    }
  }

  async _readDisk() {
    const file = this.vault.getAbstractFileByPath(this.path);
    if (!file) return { exists: false, file: null, content: null };
    const content = await this.vault.read(file);
    return { exists: true, file, content };
  }

  async _assertBaseUnchanged() {
    const current = await this._readDisk();
    if (!current.exists) {
      if (this.content !== '') throw new BelongingsConflictError();
      return current;
    }
    if (current.content !== this.content) throw new BelongingsConflictError();
    return current;
  }

  _verifyContent(content, expectedItems) {
    const parsed = parseBelongings(content);
    if (!sameItems(parsed.items, expectedItems)) {
      throw new BelongingsWriteError('写入校验失败：重新解析结果与内存数据不一致');
    }
    return parsed;
  }

  async _ensureFolder() {
    if (!this.folder) return;
    if (this.vault.getAbstractFileByPath(this.folder)) return;
    try {
      await this.vault.createFolder(this.folder);
    } catch (err) {
      if (!this.vault.getAbstractFileByPath(this.folder)) throw err;
    }
  }

  async _commit(newContent, expectedItems, current) {
    const previousContent = this.content;
    const previousItems = this.items;
    const previousBlocks = this.blocks;
    const wasLoaded = this.loaded;
    this._pendingContent = newContent;
    let createdFile = null;

    try {
      if (current.exists) {
        await this.vault.modify(current.file, newContent);
      } else {
        await this._ensureFolder();
        createdFile = await this.vault.create(this.path, newContent);
      }

      const afterFile = this.vault.getAbstractFileByPath(this.path);
      const readBack = afterFile ? await this.vault.read(afterFile) : '';
      const reparsed = this._verifyContent(readBack, expectedItems);

      if (readBack !== newContent) {
        throw new BelongingsWriteError('写入校验失败：磁盘内容与待写内容不一致');
      }

      this.content = newContent;
      this.items = expectedItems.map(cloneItem);
      this.blocks = reparsed.blocks;
      this.loaded = true;
    } catch (err) {
      // 写盘失败或落盘校验不一致时尽量还原旧内容，内存保持原状
      try {
        if (current.exists) {
          const file = this.vault.getAbstractFileByPath(this.path);
          if (file) {
            const disk = await this.vault.read(file);
            if (disk !== previousContent) await this.vault.modify(file, previousContent);
          }
        } else if (createdFile || this.vault.getAbstractFileByPath(this.path)) {
          const file = createdFile || this.vault.getAbstractFileByPath(this.path);
          if (typeof this.vault.delete === 'function') await this.vault.delete(file);
        }
      } catch (_) {
        // 还原失败不掩盖原始错误
      }
      this.content = previousContent;
      this.items = previousItems;
      this.blocks = previousBlocks;
      this.loaded = wasLoaded;
      throw err;
    } finally {
      this._pendingContent = null;
    }
  }

  _enqueue(task) {
    const run = this._queue.catch(() => {}).then(task);
    this._queue = run.catch(() => {});
    return run;
  }

  async add(item) {
    return this._enqueue(async () => {
      if (!this.loaded) await this.load();
      const current = await this._assertBaseUnchanged();
      const normalized = normalizeItem(item);
      if (this.items.some((it) => it.id === normalized.id)) {
        throw new Error(`已存在相同 id：${normalized.id}`);
      }
      const expected = [...this.items, normalized];
      const eol = this.content ? getEol(this.content) : '\n';
      const newContent = patchAdd(this.content, normalized, { eol });
      this._verifyContent(newContent, expected);
      await this._commit(newContent, expected, current);
      return cloneItem(normalized);
    });
  }

  async restore(item, beforeId = null) {
    return this._enqueue(async () => {
      if (!this.loaded) await this.load();
      const current = await this._assertBaseUnchanged();
      const normalized = normalizeItem(item);
      if (this.items.some((it) => it.id === normalized.id)) {
        throw new Error(`已存在相同 id：${normalized.id}`);
      }
      let expected;
      if (beforeId) {
        const idx = this.items.findIndex((it) => it.id === beforeId);
        if (idx < 0) throw new BelongingsNotFoundError(beforeId);
        expected = [...this.items.slice(0, idx), normalized, ...this.items.slice(idx)].map(cloneItem);
      } else {
        expected = [...this.items, normalized].map(cloneItem);
      }
      const eol = this.content ? getEol(this.content) : '\n';
      const newContent = patchInsertBefore(this.content, normalized, beforeId, { eol });
      this._verifyContent(newContent, expected);
      await this._commit(newContent, expected, current);
      return cloneItem(normalized);
    });
  }

  async update(item) {
    return this._enqueue(async () => {
      if (!this.loaded) await this.load();
      const current = await this._assertBaseUnchanged();
      const normalized = normalizeItem(item);
      const idx = this.items.findIndex((it) => it.id === normalized.id);
      if (idx < 0) throw new BelongingsNotFoundError(normalized.id);
      const expected = this.items.map((it, i) => (i === idx ? normalized : cloneItem(it)));
      const eol = getEol(this.content);
      const newContent = patchUpdate(this.content, normalized, { eol });
      this._verifyContent(newContent, expected);
      await this._commit(newContent, expected, current);
      return cloneItem(normalized);
    });
  }

  async remove(id) {
    return this._enqueue(async () => {
      if (!this.loaded) await this.load();
      const current = await this._assertBaseUnchanged();
      const idx = this.items.findIndex((it) => it.id === id);
      if (idx < 0) throw new BelongingsNotFoundError(id);
      const removed = cloneItem(this.items[idx]);
      const expected = this.items.filter((it) => it.id !== id);
      const newContent = patchRemove(this.content, id);
      this._verifyContent(newContent, expected);
      await this._commit(newContent, expected, current);
      return removed;
    });
  }

  async _handleModify() {
    if (this.closed || this._migrating) return;
    let content;
    const file = this.vault.getAbstractFileByPath(this.path);
    if (!file) {
      // 文件被外部删除或移走：界面同步为空，不在内存里保留已经不存在的数据
      if (this.content === '' && this.items.length === 0) return;
      this.content = '';
      this.items = [];
      this.blocks = [];
      this.loaded = true;
      if (this._onChange) this._onChange(this.snapshot(), null);
      return;
    }
    try {
      content = await this.vault.read(file);
    } catch (_) {
      return;
    }
    if (content === this.content || content === this._pendingContent) return;
    try {
      const parsed = parseBelongings(content);
      this.content = content;
      this.items = parsed.items;
      this.blocks = parsed.blocks;
      this.loaded = true;
      if (this._onChange) this._onChange(this.snapshot(), null);
    } catch (err) {
      // 外部改动解析失败：保留旧内存数据，不擅自修
      if (this._onChange) this._onChange(null, err);
    }
  }

  watch(onChange) {
    this.unwatch();
    this._onChange = typeof onChange === 'function' ? onChange : null;
    this._watchHandler = (file, oldPath) => {
      if (this.closed || this._migrating || !file) return;
      if (file.path !== this.path && oldPath !== this.path) return;
      this._handleModify().catch(() => {});
    };
    for (const evt of WATCH_EVENTS) this.vault.on(evt, this._watchHandler);
    return () => this.unwatch();
  }

  unwatch() {
    if (this._watchHandler) {
      for (const evt of WATCH_EVENTS) this.vault.off(evt, this._watchHandler);
      this._watchHandler = null;
    }
    this._onChange = null;
  }

  close() {
    this.closed = true;
    this.unwatch();
  }
}

module.exports = {
  DATA_FOLDER,
  DATA_PATH,
  LEGACY_DATA_PATH,
  FILE_HEADER,
  FIELD_KEYS,
  BelongingsParseError,
  BelongingsConflictError,
  BelongingsNotFoundError,
  BelongingsWriteError,
  parseBelongings,
  serializeItem,
  patchAdd,
  patchInsertBefore,
  patchUpdate,
  patchRemove,
  sameItems,
  BelongingsStore,
};