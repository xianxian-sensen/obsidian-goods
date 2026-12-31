'use strict';

// 归物本图标库：只给中文标签和稳定的 lucide 图标名，用户通过点选使用，不需要手写图标名。
const ICONS = Object.freeze([
  { name: 'package', label: '默认', keywords: '其他 杂项 包裹 默认' },
  { name: 'archive', label: '收纳', keywords: '收纳 归档 盒子 整理' },
  { name: 'lamp', label: '台灯', keywords: '灯 照明 家居' },
  { name: 'armchair', label: '座椅', keywords: '椅子 沙发 家具 家居' },
  { name: 'bed', label: '床', keywords: '卧室 家具 家居' },
  { name: 'sofa', label: '沙发', keywords: '客厅 家具 家居' },
  { name: 'tv', label: '电视', keywords: '屏幕 家电 影视' },
  { name: 'speaker', label: '音箱', keywords: '音响 音乐 家电' },
  { name: 'coffee', label: '咖啡', keywords: '咖啡机 杯子 厨房' },
  { name: 'utensils', label: '餐具', keywords: '厨具 吃饭 厨房' },
  { name: 'cooking-pot', label: '锅具', keywords: '做饭 厨房 家电' },
  { name: 'refrigerator', label: '冰箱', keywords: '厨房 家电' },
  { name: 'shirt', label: '衣服', keywords: '上衣 服饰 穿搭' },
  { name: 'footprints', label: '鞋', keywords: '鞋子 足迹 穿搭' },
  { name: 'glasses', label: '眼镜', keywords: '配饰 穿搭' },
  { name: 'watch', label: '手表', keywords: '配饰 时间 穿搭' },
  { name: 'backpack', label: '背包', keywords: '包 出行 穿搭' },
  { name: 'umbrella', label: '雨伞', keywords: '雨具 出行' },
  { name: 'smartphone', label: '手机', keywords: '数码 电子' },
  { name: 'laptop', label: '电脑', keywords: '笔记本 数码 办公' },
  { name: 'keyboard', label: '键盘', keywords: '外设 数码 电脑' },
  { name: 'mouse', label: '鼠标', keywords: '外设 数码 电脑' },
  { name: 'headphones', label: '耳机', keywords: '音乐 数码' },
  { name: 'camera', label: '相机', keywords: '摄影 数码' },
  { name: 'gamepad-2', label: '游戏机', keywords: '手柄 游戏 娱乐' },
  { name: 'monitor', label: '显示器', keywords: '屏幕 电脑 数码' },
  { name: 'book', label: '书', keywords: '阅读 学习 书库' },
  { name: 'book-open', label: '阅读', keywords: '书本 阅读 学习' },
  { name: 'pencil', label: '文具', keywords: '笔 手写 学习' },
  { name: 'palette', label: '绘画', keywords: '美术 颜料 画笔' },
  { name: 'music-2', label: '音乐', keywords: '乐器 娱乐' },
  { name: 'film', label: '电影', keywords: '影视 娱乐' },
  { name: 'ticket', label: '票券', keywords: '门票 收藏 娱乐' },
  { name: 'dumbbell', label: '健身', keywords: '运动 器材' },
  { name: 'bicycle', label: '自行车', keywords: '骑行 运动 出行' },
  { name: 'car', label: '汽车', keywords: '出行 交通' },
  { name: 'plane', label: '飞机', keywords: '旅行 出行' },
  { name: 'tent', label: '露营', keywords: '帐篷 户外 旅行' },
  { name: 'compass', label: '指南针', keywords: '旅行 出行' },
  { name: 'wrench', label: '工具', keywords: '维修 五金' },
  { name: 'hammer', label: '锤子', keywords: '工具 五金' },
  { name: 'scissors', label: '剪刀', keywords: '手工 文具' },
  { name: 'sparkles', label: '美妆', keywords: '护肤 清洁 装饰' },
  { name: 'heart', label: '收藏', keywords: '喜爱 礼物 收藏品' },
  { name: 'pill', label: '药品', keywords: '健康 医疗' },
  { name: 'droplets', label: '洗护', keywords: '护肤 液体 清洁' },
  { name: 'thermometer', label: '体温计', keywords: '健康 医疗' },
  { name: 'dog', label: '狗狗', keywords: '宠物 狗' },
  { name: 'cat', label: '猫咪', keywords: '宠物 猫' },
  { name: 'baby', label: '母婴', keywords: '婴儿 宝宝' },
  { name: 'gift', label: '礼物', keywords: '礼品 收藏' },
  { name: 'briefcase', label: '办公', keywords: '公文包 工作' },
  { name: 'graduation-cap', label: '学习', keywords: '毕业 课程 文具' },
  { name: 'calculator', label: '计算器', keywords: '财务 学习' },
  { name: 'credit-card', label: '卡片', keywords: '银行卡 证件 财务' },
  { name: 'key', label: '钥匙', keywords: '门禁 配件' },
  { name: 'shopping-bag', label: '包袋', keywords: '购物袋 穿搭' },
  { name: 'box', label: '盒子', keywords: '杂物 收纳' },
  { name: 'flower', label: '花', keywords: '绿植 装饰 植物' },
  { name: 'leaf', label: '植物', keywords: '绿植 叶子' },
  { name: 'sun', label: '防晒', keywords: '日光 护肤' },
  { name: 'moon', label: '夜间', keywords: '睡眠 夜晚' },
  { name: 'clock', label: '时钟', keywords: '计时 时间' },
  { name: 'map', label: '地图', keywords: '出行 旅行' },
]);

function searchIcons(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return ICONS;
  return ICONS.filter((item) => (
    item.label.toLowerCase().includes(q)
    || item.name.toLowerCase().includes(q)
    || item.keywords.toLowerCase().includes(q)
  ));
}

function getIconLabel(name) {
  const found = ICONS.find((item) => item.name === name);
  return found ? found.label : (name || '');
}

module.exports = { ICONS, searchIcons, getIconLabel };
