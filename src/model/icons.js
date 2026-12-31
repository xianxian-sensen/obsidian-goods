'use strict';

// goods图标库：只给中文标签和稳定的 lucide 图标名，用户通过点选或搜索使用，不需要手写图标名。
const ICONS = Object.freeze([
  // 基础 / 收纳
  { name: 'package', label: '默认图标', keywords: '其他 杂项 包裹 默认 默认图标' },
  { name: 'archive', label: '收纳', keywords: '收纳 归档 盒子 整理' },
  { name: 'box', label: '盒子', keywords: '杂物 收纳' },

  // 家居 / 家电 / 厨卫
  { name: 'lamp', label: '台灯', keywords: '灯 照明 家居' },
  { name: 'lamp-ceiling', label: '吊灯', keywords: '灯 吊灯 照明 家居' },
  { name: 'lightbulb', label: '灯泡', keywords: '灯 照明 灯泡 耗材' },
  { name: 'armchair', label: '座椅', keywords: '椅子 沙发 家具 家居' },
  { name: 'rocking-chair', label: '摇椅', keywords: '椅子 摇椅 家具 家居' },
  { name: 'bed', label: '床', keywords: '卧室 家具 家居' },
  { name: 'sofa', label: '沙发', keywords: '客厅 家具 家居' },
  { name: 'tv', label: '电视', keywords: '屏幕 家电 影视' },
  { name: 'speaker', label: '音箱', keywords: '音响 音乐 家电' },
  { name: 'coffee', label: '咖啡', keywords: '咖啡机 杯子 厨房' },
  { name: 'glass-water', label: '水杯', keywords: '杯子 水杯 保温杯 厨房' },
  { name: 'cup-soda', label: '饮料', keywords: '饮料 奶茶 杯子 冰箱' },
  { name: 'utensils', label: '餐具', keywords: '厨具 吃饭 厨房' },
  { name: 'cooking-pot', label: '锅具', keywords: '做饭 厨房 家电' },
  { name: 'refrigerator', label: '冰箱', keywords: '厨房 家电' },
  { name: 'microwave', label: '微波炉', keywords: '厨房 家电 加热' },
  { name: 'washing-machine', label: '洗衣机', keywords: '家电 洗衣 清洁' },
  { name: 'air-vent', label: '空调', keywords: '家电 制冷 暖气' },
  { name: 'fan', label: '风扇', keywords: '家电 电扇 降温' },
  { name: 'heater', label: '取暖器', keywords: '家电 暖气 取暖' },
  { name: 'bath', label: '浴缸', keywords: '浴室 洗澡 卫浴' },
  { name: 'shower-head', label: '淋浴', keywords: '浴室 花洒 洗澡 卫浴' },
  { name: 'toilet', label: '马桶', keywords: '卫浴 厕所' },
  { name: 'frame', label: '画框', keywords: '装饰 挂画 相框 家居' },
  { name: 'door-open', label: '门', keywords: '门 家居 装修' },
  { name: 'sprout', label: '盆栽', keywords: '绿植 植物 盆栽 家居' },
  { name: 'flower', label: '花', keywords: '绿植 装饰 植物' },
  { name: 'leaf', label: '植物', keywords: '绿植 叶子' },
  { name: 'wine', label: '酒', keywords: '红酒 酒水 饮品' },
  { name: 'beer', label: '啤酒', keywords: '酒水 饮品' },
  { name: 'milk', label: '牛奶', keywords: '饮品 奶 冰箱' },
  { name: 'spray-can', label: '喷雾', keywords: '洗手液 消毒 喷雾 清洁 洗护' },
  { name: 'droplets', label: '洗护', keywords: '护肤 液体 清洁' },

  // 数码 / 电子
  { name: 'smartphone', label: '手机', keywords: '数码 电子 手机' },
  { name: 'tablet', label: '平板', keywords: '平板 平板电脑 ipad 大屏 数码' },
  { name: 'activity', label: '手环', keywords: '手环 智能手环 运动手环 腕带 步数 心率' },
  { name: 'watch', label: '手表', keywords: '配饰 时间 穿搭 腕表' },
  { name: 'laptop', label: '电脑', keywords: '笔记本 数码 办公' },
  { name: 'keyboard', label: '键盘', keywords: '外设 数码 电脑' },
  { name: 'mouse', label: '鼠标', keywords: '外设 数码 电脑' },
  { name: 'monitor', label: '显示器', keywords: '屏幕 电脑 数码' },
  { name: 'headphones', label: '耳机', keywords: '音乐 数码' },
  { name: 'mic', label: '麦克风', keywords: '录音 唱歌 直播 音频' },
  { name: 'camera', label: '相机', keywords: '摄影 数码' },
  { name: 'video', label: '摄像机', keywords: '录像 视频 摄像 摄影' },
  { name: 'gamepad-2', label: '游戏机', keywords: '手柄 游戏 娱乐' },
  { name: 'printer', label: '打印机', keywords: '打印 办公 数码' },
  { name: 'projector', label: '投影仪', keywords: '投影 电影 办公' },
  { name: 'router', label: '路由器', keywords: '路由 网络 wifi 数码' },
  { name: 'usb', label: 'U盘', keywords: 'u盘 移动存储 usb 数码' },
  { name: 'memory-stick', label: '存储卡', keywords: '内存卡 存储卡 tf卡 sd卡 数码' },
  { name: 'hard-drive', label: '硬盘', keywords: '硬盘 移动硬盘 存储 数码' },
  { name: 'plug', label: '充电器', keywords: '插头 充电器 电源 配件' },
  { name: 'battery-charging', label: '充电宝', keywords: '充电宝 电池 移动电源 配件' },
  { name: 'cable', label: '数据线', keywords: '数据线 充电线 线材 配件' },
  { name: 'microchip', label: '芯片', keywords: '处理器 显卡 cpu 数码' },
  { name: 'image', label: '相册', keywords: '照片 相片 回忆 纪念' },

  // 服饰 / 出行
  { name: 'shirt', label: '衣服', keywords: '上衣 服饰 穿搭' },
  { name: 'footprints', label: '鞋', keywords: '鞋子 足迹 穿搭' },
  { name: 'glasses', label: '眼镜', keywords: '配饰 穿搭' },
  { name: 'hard-hat', label: '帽子', keywords: '帽子 帽 遮阳 穿搭' },
  { name: 'gem', label: '首饰', keywords: '项链 戒指 手链 首饰 配饰' },
  { name: 'crown', label: '头饰', keywords: '发饰 头饰 皇冠 配饰' },
  { name: 'backpack', label: '背包', keywords: '包 出行 穿搭' },
  { name: 'shopping-bag', label: '包袋', keywords: '购物袋 穿搭 手提包' },
  { name: 'wallet', label: '钱包', keywords: '卡包 钱夹 配饰' },
  { name: 'luggage', label: '行李箱', keywords: '箱包 旅行 出行' },
  { name: 'umbrella', label: '雨伞', keywords: '雨具 出行' },
  { name: 'key', label: '钥匙', keywords: '门禁 配件' },
  { name: 'car', label: '汽车', keywords: '出行 交通' },
  { name: 'bike', label: '自行车', keywords: '骑行 运动 出行' },
  { name: 'bus', label: '公交', keywords: '公交 巴士 出行 交通' },
  { name: 'train-front', label: '火车', keywords: '高铁 火车 火车票 出行' },
  { name: 'plane', label: '飞机', keywords: '旅行 出行' },
  { name: 'ship', label: '轮船', keywords: '船 游轮 出行' },
  { name: 'sailboat', label: '帆船', keywords: '船 帆船 水上运动' },
  { name: 'tent', label: '露营', keywords: '帐篷 户外 旅行' },
  { name: 'mountain', label: '登山', keywords: '山 登山 户外 徒步' },
  { name: 'compass', label: '指南针', keywords: '旅行 出行' },
  { name: 'map', label: '地图', keywords: '出行 旅行' },

  // 学习 / 文娱 / 运动
  { name: 'book', label: '书', keywords: '阅读 学习 书库' },
  { name: 'book-open', label: '阅读', keywords: '书本 阅读 学习' },
  { name: 'notebook-pen', label: '笔记本', keywords: '记事本 笔记 手账 学习' },
  { name: 'pencil', label: '文具', keywords: '笔 手写 学习' },
  { name: 'eraser', label: '橡皮', keywords: '文具 擦 学习' },
  { name: 'ruler', label: '尺子', keywords: '文具 测量 学习' },
  { name: 'brush', label: '画笔', keywords: '毛笔 画笔 书法 绘画' },
  { name: 'paintbrush', label: '刷子', keywords: '油漆 刷子 手工' },
  { name: 'palette', label: '绘画', keywords: '美术 颜料 画笔' },
  { name: 'scissors', label: '剪刀', keywords: '手工 文具' },
  { name: 'calculator', label: '计算器', keywords: '财务 学习' },
  { name: 'graduation-cap', label: '学习', keywords: '毕业 课程 文具' },
  { name: 'microscope', label: '显微镜', keywords: '实验 科学 学习' },
  { name: 'file-music', label: '音乐', keywords: '乐器 娱乐 歌曲' },
  { name: 'guitar', label: '吉他', keywords: '乐器 弹唱 音乐' },
  { name: 'piano', label: '钢琴', keywords: '乐器 键盘 音乐' },
  { name: 'drum', label: '鼓', keywords: '乐器 架子鼓 音乐' },
  { name: 'film', label: '电影', keywords: '影视 娱乐' },
  { name: 'clapperboard', label: '影视', keywords: '场记 拍摄 影视 电影' },
  { name: 'theater', label: '演出', keywords: '戏剧 话剧 演出 舞台' },
  { name: 'ticket', label: '票券', keywords: '门票 收藏 娱乐' },
  { name: 'dice-5', label: '桌游', keywords: '骰子 桌游 游戏' },
  { name: 'puzzle', label: '拼图', keywords: '拼图 益智 玩具' },
  { name: 'trophy', label: '奖杯', keywords: '奖杯 奖品 荣誉' },
  { name: 'medal', label: '奖牌', keywords: '奖牌 勋章 荣誉' },
  { name: 'dumbbell', label: '健身', keywords: '运动 器材' },
  { name: 'volleyball', label: '球类', keywords: '运动 球 篮球 足球 排球' },

  // 健康 / 宠物
  { name: 'pill', label: '药品', keywords: '健康 医疗' },
  { name: 'pill-bottle', label: '保健品', keywords: '药瓶 保健品 维生素 健康' },
  { name: 'thermometer', label: '体温计', keywords: '健康 医疗' },
  { name: 'stethoscope', label: '听诊器', keywords: '健康 医疗 体检' },
  { name: 'heart-pulse', label: '心率', keywords: '健康 心率 运动 监测' },
  { name: 'bandage', label: '创可贴', keywords: '绷带 创可贴 急救 医疗' },
  { name: 'dog', label: '狗狗', keywords: '宠物 狗' },
  { name: 'cat', label: '猫咪', keywords: '宠物 猫' },
  { name: 'bird', label: '小鸟', keywords: '宠物 鸟' },
  { name: 'fish', label: '鱼', keywords: '宠物 鱼 水族' },
  { name: 'rabbit', label: '兔子', keywords: '宠物 兔' },
  { name: 'paw-print', label: '宠物', keywords: '爪印 宠物用品 猫狗' },
  { name: 'bone', label: '骨头', keywords: '宠物零食 骨头 狗' },
  { name: 'baby', label: '母婴', keywords: '婴儿 宝宝' },

  // 美妆 / 工具 / 其他
  { name: 'sparkles', label: '美妆', keywords: '护肤 清洁 装饰' },
  { name: 'sun', label: '防晒', keywords: '日光 护肤' },
  { name: 'moon', label: '夜间', keywords: '睡眠 夜晚' },
  { name: 'wrench', label: '工具', keywords: '维修 五金' },
  { name: 'hammer', label: '锤子', keywords: '工具 五金' },
  { name: 'drill', label: '电钻', keywords: '工具 五金 装修' },
  { name: 'flashlight', label: '手电筒', keywords: '照明 户外 应急' },
  { name: 'lock', label: '锁', keywords: '锁 安全 门锁' },
  { name: 'gift', label: '礼物', keywords: '礼品 收藏' },
  { name: 'heart', label: '收藏', keywords: '喜爱 礼物 收藏品' },
  { name: 'star', label: '星星', keywords: '星星 周边 收藏 装饰' },
  { name: 'coins', label: '硬币', keywords: '硬币 纪念币 钱币 收藏' },
  { name: 'vault', label: '保险柜', keywords: '保险柜 保管箱 贵重物品' },
  { name: 'briefcase', label: '办公', keywords: '公文包 工作' },
  { name: 'credit-card', label: '卡片', keywords: '银行卡 证件 财务' },
  { name: 'clock', label: '时钟', keywords: '计时 时间' },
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
