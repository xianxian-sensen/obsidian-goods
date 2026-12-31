'use strict';

const { Plugin } = require('obsidian');
const { BelongingsView, VIEW_TYPE } = require('./views/belongings');

class GuwuPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE, (leaf) => new BelongingsView(leaf, this));

    this.addRibbonIcon('archive', '打开归物本', () => this.activateView());

    this.addCommand({
      id: 'open-belongings',
      name: '归物：打开归物本',
      callback: () => this.activateView(),
    });
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activateView() {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) || workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
    return leaf;
  }
}

module.exports = GuwuPlugin;