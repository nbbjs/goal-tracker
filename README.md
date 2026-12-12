# 目标打卡（nbbjs.goal-tracker）

面向 Nowen Note 1.5.3+ 的 V3 应用页面插件：在左侧导航「目标」入口打开独立打卡页，支持**多目标管理**、目标设置（可直接填持续天数或快捷预设）、正计时、目标倒计时、今日剩余倒计时、每日打卡、打卡备注、累计/连续/最长统计、月历/列表双视图、可选主题色与备份导入导出。数据存于插件专属 KV，个人空间按插件/用户隔离，工作区按插件/工作区隔离，禁用与重启后保留。

## 功能

| 模块 | 说明 |
| --- | --- |
| 多目标管理 | 可新建多个独立目标，顶部下拉切换；支持编辑、删除（二次确认）；各目标起止时间与打卡记录互不串扰 |
| 目标设置 | 目标名称、开始时间、持续天数；天数与目标时间双向自动换算；提供 7/30/90/180/365 天快捷预设 |
| 正计时 | 未开始显示 0；进行中累计已坚持时长；到达目标时间后锁定总时长停表 |
| 目标倒计时 | 按真实自然日（大小月/闰年由 Date 处理）显示剩余天数 + 当日剩余时分秒；未开始/已结束分别提示 |
| 今日剩余 | 到当日 23:59:59 的打卡倒计时 |
| 打卡备注 | 当日打卡或补卡时可填备注；日历格子与列表视图展示备注，**仅当该日有备注时**格子下方才显示圆点提示（无备注不占位）；点击已打卡格子可查看备注并取消打卡 |
| 统计面板 | 累计打卡（含补卡）、当前连续、历史最长连续、周期完成率、本月打卡数；另附周期时间进度条 |
| 补卡规则 | 可补卡区间为「目标开始日 ~ 昨天」，区间内可跳着补、不限顺序；开始日之前与未来日期禁用、不可点击、不显示标记；正常打卡与补卡用不同标记区分 |
| 双视图 | 月历网格与全周期列表两种样式，顶部按钮随时切换，偏好持久保存；列表按时间正序覆盖开始日到结束日全部自然日，打开定位到今天，上滑看历史、下滑看未来，列表内部滚动 |
| 日历设置 | 一周开头可选周一 / 周日；可开关是否允许补卡、补卡前是否弹确认 |
| 备份导入导出 | 在弹窗内展示完整备份 JSON（含目标、记录与偏好），可一键复制保存；导入时粘贴 JSON 即可恢复。注：V3 应用页沙箱未授予本地文件下载权限，备份以文本复制/粘贴方式流转，不直接落盘成文件 |
| 主题色 | 青 / 蓝 / 紫 / 橙 / 红 五色可选，选中色持久保存，跟随宿主明暗主题 |

## 目录结构

```
goal-tracker/
├── manifest.json          # 插件清单（id / 权限 / appPages / uiAssets 哈希）
├── ui/
│   ├── index.html         # 应用页面结构
│   ├── app.js             # 计时、打卡、月历与存储交互逻辑
│   └── style.css          # 明暗双态样式
├── scripts/
│   ├── refresh-hashes.mjs  # 计算 uiAssets SHA-256 并回填 manifest
│   └── check-sanitize.mjs # 模拟宿主清洗，校验标签/元素兼容性
└── dist/                  # 打包产物 .nowen-plugin
```

## 安装

1. 在 Nowen 管理端进入「扩展中心 / 应用管理」，上传 `dist/nbbjs.goal-tracker-2.0.3.nowen-plugin`（或直接拖入页面）。
2. 在「审核并启用」中确认 `plugin-storage:read`、`plugin-storage:write` 权限并启用。
3. 在应用目录把「目标」固定到左侧导航。

> V3 应用页面在 Web 与同源 Desktop 运行；原生 Android / iOS 客户端当前不加载 V3 UI。

## 重新打包

修改 `ui/` 后，必须先回填哈希再打包（CLI 只校验、不自动重算）：

```bash
# 1. 清洗兼容性校验（模拟宿主 sanitize-html，确认标签/元素不被剥离）
node scripts/check-sanitize.mjs

# 2. 回填 uiAssets SHA-256
node scripts/refresh-hashes.mjs

# 3. 校验 / 医生检查 / 打包（CLI 位于 nowen-note 仓库）
node ../repo/packages/nowen-plugin-cli/bin/nowen-plugin.mjs validate
node ../repo/packages/nowen-plugin-cli/bin/nowen-plugin.mjs doctor
node ../repo/packages/nowen-plugin-cli/bin/nowen-plugin.mjs pack
```

产物：`dist/nbbjs.goal-tracker-2.0.3.nowen-plugin`。

### 宿主清洗兼容要点

后端会按白名单清洗插件 HTML，`dialog / form / section / header / main` 等标签会被剥离。本插件因此：
- 全部使用 `div / span / p / ul / li / h1 / h2 / button / input / label` 等白名单标签；
- 弹窗用 `div` 遮罩 + 卡片实现，不用 `<dialog>`、`<form>` 或 `showModal()`；
- 提交用按钮 `click` 事件，不依赖表单 `submit`；
- 所有 DOM 取值判空，单个元素缺失不会中断其余按钮的事件绑定。

## 存储格式

目标数据 KV key：`goal-tracker`（version 2，旧版单目标会自动迁移为仅含一项的数组）

```json
{
  "version": 2,
  "activeId": "gxxx",
  "goals": [
    {
      "id": "gxxx",
      "name": "30 天早起打卡",
      "startTime": "2026-12-06T07:45:00.000Z",
      "targetTime": "2027-01-05T07:45:00.000Z",
      "durationDays": 30,
      "checkIns": {
        "2026-12-12": { "checkedAt": "2026-12-12T07:50:00.000Z", "note": "早起完成" }
      },
      "createdAt": "2026-12-06T07:45:00.000Z",
      "archived": false
    }
  ]
}
```

界面偏好 KV key：`goal-tracker-prefs`

```json
{
  "view": "calendar",
  "themeColor": "teal",
  "weekStart": "mon",
  "allowBackfill": true,
  "confirmBackfill": true
}
```

- `view`：`calendar`（月历）/ `list`（列表）
- `themeColor`：`teal` / `blue` / `violet` / `orange` / `rose`
- `weekStart`：`mon`（周一）/ `sun`（周日）
- `allowBackfill`：是否允许补卡；`confirmBackfill`：补卡前是否弹确认

## 合规边界

- 页面运行在仅带 `sandbox="allow-scripts"` 的隔离 iframe，不读取宿主 DOM、登录凭据或 localStorage。
- 不发起任何网络请求，不引用外部资源、字体或图片。
- 数据访问全部经宿主 Bridge 的 `storage.get/set`，权限由宿主统一裁决。
