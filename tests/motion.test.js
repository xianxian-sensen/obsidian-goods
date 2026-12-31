'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MotionController, prefersReducedMotion, DUR } = require('../src/ui/motion');

function fakeAnim(finished) {
  const anim = {
    canceled: false,
    cancel() { anim.canceled = true; },
    finished: finished || Promise.resolve(),
  };
  return anim;
}

function fakeElement() {
  const el = {
    textContent: '',
    calls: [],
    animateCalls: [],
    animate(keyframes, options) {
      const anim = fakeAnim();
      el.animateCalls.push({ keyframes, options, anim });
      return anim;
    },
  };
  return el;
}

test('prefersReducedMotion：有 matchMedia 时读 reduce，没有时默认 false', () => {
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: true }) }), true);
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(prefersReducedMotion({}), false);
  assert.equal(prefersReducedMotion(null), false);
});

test('减少动态效果 / 不支持 WAAPI：animate 返回 null，数字直接落终态', () => {
  const reduced = new MotionController({ reducedMotion: true, waapi: true });
  const el = fakeElement();
  assert.equal(reduced.enabled(el), false);
  assert.equal(reduced.animate(el, [{ opacity: '0' }, { opacity: '1' }], { duration: 120 }), null);
  assert.equal(el.animateCalls.length, 0);

  reduced.rollNumber('k', el, { from: 0, to: 1234.5, format: (v) => v.toFixed(2), duration: DUR.number });
  assert.equal(el.textContent, '1234.50');

  const noWaapi = new MotionController({ reducedMotion: false, waapi: false });
  const plain = { textContent: '' };
  assert.equal(noWaapi.animate(plain, [{ opacity: 0 }, { opacity: 1 }]), null);
  noWaapi.rollNumber('k', plain, { from: 0, to: 100, format: (v) => `¥${Math.round(v)}` });
  assert.equal(plain.textContent, '¥100');
});

test('animate：同元素默认取消上一段，replace:false 时允许多段并存，cancelAll 全部取消', () => {
  const motion = new MotionController({ reducedMotion: false });
  const el = fakeElement();

  const first = motion.animate(el, [{ opacity: '0' }, { opacity: '1' }], { duration: 120 });
  assert.ok(first);
  assert.equal(el.animateCalls.length, 1);
  assert.equal(el.animateCalls[0].options.duration, 120);

  // 不替换：面板的位移与淡入可同时进行
  const second = motion.animate(el, [{ transform: 'translateY(12px)' }, { transform: 'translateY(0)' }], { duration: 180, replace: false });
  assert.ok(second);
  assert.equal(first.canceled, false);
  assert.equal(el.animateCalls.length, 2);

  // 默认替换：取消该元素上已有动画
  const third = motion.animate(el, [{ opacity: '0' }, { opacity: '1' }], { duration: 120 });
  assert.ok(third);
  assert.equal(first.canceled, true);
  assert.equal(second.canceled, true);

  // cancelAll 取消所有在途动画且不再启动新动画
  motion.cancelAll();
  assert.equal(third.canceled, true);
  assert.equal(motion.animate(el, [{ opacity: '0' }, { opacity: '1' }], { duration: 120 }), null);
});

test('rollNumber：起滚首帧写起点、按缓动递增、末帧写回精确终态，新滚动取消旧滚动', () => {
  let clock = 0;
  let nextId = 1;
  const queue = new Map();
  const motion = new MotionController({
    reducedMotion: false,
    now: () => clock,
    raf: (cb) => { const id = nextId++; queue.set(id, cb); return id; },
    cancelRaf: (id) => { queue.delete(id); },
  });
  const el = fakeElement();
  const format = (v) => `¥${Math.round(v).toLocaleString('en-US')}`;

  const step = (ms) => {
    clock = ms;
    const pending = [...queue.entries()];
    queue.clear();
    for (const [, cb] of pending) cb();
  };

  motion.rollNumber('inStockSum', el, { from: 0, to: 100, format, duration: 320 });
  assert.equal(el.textContent, '¥0');
  step(80); // t=0.25 → easeOutCubic 0.578125 → 57.8125 → ¥58
  assert.equal(el.textContent, '¥58');
  step(160);
  assert.ok(el.textContent.startsWith('¥') && el.textContent !== '¥100');
  step(320);
  assert.equal(el.textContent, '¥100');
  assert.equal(queue.size, 0);

  // 二次滚动从旧值滚到新值，并取消上一次
  clock = 0;
  const el2 = fakeElement();
  motion.rollNumber('inStockSum', el2, { from: 100, to: 200, format, duration: 320 });
  assert.equal(el2.textContent, '¥100');
  assert.equal(queue.size, 1);
  const oldRafId = [...queue.keys()][0];
  motion.rollNumber('inStockSum', el2, { from: 200, to: 300, format, duration: 320 });
  assert.equal(el2.textContent, '¥200');
  assert.equal(queue.has(oldRafId), false);
  step(320);
  assert.equal(el2.textContent, '¥300');
  motion.cancelAll();
});

test('rollNumber：两端相同直接落终态，不启动 RAF', () => {
  let rafCount = 0;
  const motion = new MotionController({
    reducedMotion: false,
    raf: () => { rafCount += 1; return 1; },
    cancelRaf: () => {},
  });
  const el = fakeElement();
  motion.rollNumber('dailyCost', el, { from: 12.3, to: 12.3, format: (v) => v.toFixed(2) });
  assert.equal(el.textContent, '12.30');
  assert.equal(rafCount, 0);
});

test('wait：动画结束即返回，cancelAll 会清理等待中的定时器并放行', async () => {
  const motion = new MotionController({ reducedMotion: false });
  const el = fakeElement();
  const anim = motion.animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
  await motion.wait(anim, 120);

  const stuck = { cancel() {}, finished: new Promise(() => {}) };
  let resolved = false;
  const p = motion.wait(stuck, 180).then(() => { resolved = true; });
  motion.cancelAll();
  await p;
  assert.equal(resolved, true);
});
