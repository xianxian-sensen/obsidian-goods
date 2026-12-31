'use strict';

const { ItemView } = require('obsidian');

const VIEW_TYPE = 'guwu-belongings';

class BelongingsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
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
    const root = this.contentEl.createDiv({ cls: 'guwu-root' });
    root.createEl('h1', { cls: 'guwu-placeholder-title', text: '归物本' });
    root.createEl('p', { cls: 'guwu-placeholder-text', text: '视图骨架已就绪，下一步接入物品模型与数据。' });
  }

  async onClose() {
    this.contentEl.empty();
  }
}

module.exports = { BelongingsView, VIEW_TYPE };