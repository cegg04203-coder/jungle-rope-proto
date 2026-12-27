# 婆罗浮屠 · 灵绳同行 (`jungle-rope-proto`)

2D 横版双人动作合作 **「单屏手感试验场」** 原型，主题为 **东南亚热带丛林 · 婆罗浮屠（Borobudur）遗迹**，核心机制为 **发光弹力绳索牵引与互救**。

## 技术栈
- **Vite + TypeScript + HTML5 Canvas**
- **Verlet 多段弹力绳索物理 + 120Hz 固定子步长**
- **Web Audio 程序化音效**（爪哇甘美兰五声调式弦音 / 铜钟 / 跳跃 / 互救和弦）
- **双模联机预留**：Cloudflare Workers WebSocket（兼容 `villia-relay` 占位）+ 原生 WebRTC P2P DataChannel + 远端线性插值平滑

## 美术资源 (`public/assets/`)
- `bg-far.jpg`：远景晨雾与婆罗浮屠剪影（16:9）
- `bg-mid.png`：中景藤蔓与火山岩残垣（带中心透明通道，透出远景晨光）
- `ground-stone.jpg`：可平铺火山安山岩地面纹理

若缺少任意贴图，渲染器会自动降级为程序化晨雾渐变、远山佛塔剪影、垂落藤蔓与安山岩砌块。

## 操控方式
- **单人双控（默认）**：
  - P1（琥珀金披风）：`A` / `D` 移动，`W` / `Space` 跳跃，`S` 锚定 / 拉拽
  - P2（翠玉青披风）：`←` / `→` 移动，`↑` 跳跃，`↓` 锚定 / 拉拽
  - `Tab`：切换 AI 助手（自动跟随、深渊边锚定并拉起队友、协助弹射石球）
  - `O` / 点击「投石球」：投放测试石球，拉直绳索可弹射
  - `R`：重置关卡
- **手机端触控**：左下角 `←` / `→`，右下角 `跳` + `锚定/拉绳` 大按钮，全局禁用长按选中与右键菜单。

## 本地运行与构建
```bash
npm install
npm run dev
npx tsc --noEmit
npm run build
```

## 联机配置说明
点击顶部 **「联机测试」** 切换模式，填入你的 Cloudflare Workers WebSocket 房间地址（例如 `wss://villia-relay.<subdomain>.workers.dev/ws`）及房间号，两侧分别选择 `P1` / `P2` 即可连接。协议默认每 15s 发送 `{"type":"__ping"}` 保活并自动尝试 WebRTC P2P 升级。
