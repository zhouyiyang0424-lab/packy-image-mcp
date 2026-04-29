# Packy Image MCP 部署说明

这是一个给 Codex 使用的全局图片生成 MCP 服务，底层调用 PackyAPI 的 `gpt-image-2` 接口，适合网站配图、产品图、首屏 Hero 图和普通内容区块配图。

## 包内文件

- `server.mjs`
  MCP 服务主程序。
- `package.json`
  Node 依赖定义。
- `package-lock.json`
  锁定依赖版本，降低安装漂移。
- `config.example.toml`
  Codex 的 MCP 配置示例。

## 功能列表

- `packy_generate_image`
  通用图片生成。
- `packy_generate_hero_image`
  官网首屏 Hero 图。
- `packy_generate_section_image`
  官网普通内容区块配图。
- `packy_generate_product_scene`
  产品/设备展示图与场景图。

## 前置要求

1. 已安装 Node.js 18 或更高版本。
2. 已安装并可使用 Codex CLI。
3. 已有可用的 PackyAPI 图片生成令牌。

## 推荐安装路径

建议安装到：

```text
C:\Users\你的用户名\.codex\tools\packy-image-mcp
```

## 部署步骤

### 方案 A：推荐方案

适合普通用户，直接复制到全局 Codex 目录。

1. 把整个 `packy-image-mcp-package` 文件夹复制到：

```text
C:\Users\你的用户名\.codex\tools\packy-image-mcp
```

2. 在该目录下运行：

```powershell
npm install
```

3. 在你的 `C:\Users\你的用户名\.codex\config.toml` 里追加下面这段：

```toml
[mcp_servers.packy_image]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\Users\你的用户名\.codex\tools\packy-image-mcp\server.mjs']
startup_timeout_sec = 120
```

4. 准备 API Key，任选一种方式：

- 方式 1：设置环境变量 `PACKY_IMAGE_API_KEY`
- 方式 2：设置环境变量 `PACKY_SORA_API_KEY`
- 方式 3：设置环境变量 `OPENAI_API_KEY`
- 方式 4：在 `C:\Users\你的用户名\.codex\packy-image.key` 中写入 token

推荐方式：

```text
C:\Users\你的用户名\.codex\packy-image.key
```

文件内容只放 token 本身，不要额外加说明文字。

5. 重启 Codex 会话。

### 方案 B：项目级方案

如果你不想做成全局工具，也可以把目录放在某个项目里，然后把 `config.toml` 的 `args` 改成对应项目路径。

优点：

- 不影响全局环境
- 每个项目可以维护不同版本

缺点：

- 复用性差
- 多项目时重复配置

## 调用示例

### 通用图片

```text
调用 packy_generate_image
prompt="一只可爱的狗，卡通插画风格，浅色背景，无文字"
output_path="public/dog.png"
size="1024x1024"
quality="high"
output_format="png"
```

## 输出规则

- `output_path` 必须位于当前项目目录内。
- 推荐输出到项目的 `public/` 目录。
- 多图生成时可用 `{index}` 占位，例如：

```text
public/hero/banner-{index}.png
```

## 常见问题

### 1. 提示找不到 API Key

检查以下四种来源是否至少存在一种：

- `PACKY_IMAGE_API_KEY`
- `PACKY_SORA_API_KEY`
- `OPENAI_API_KEY`
- `~/.codex/packy-image.key`

### 2. 提示 401 或权限不足

通常是 token 不对，或者不是支持图片模型的分组令牌。优先换成 PackyAPI 文档里说明可用于图片接口的 token。

### 3. MCP 工具没有出现在 Codex 里

依次检查：

1. `npm install` 是否完成
2. `config.toml` 路径是否写对
3. `node.exe` 路径是否正确
4. 是否重启了 Codex 会话

### 4. 图片生成成功但没保存到预期位置

检查 `output_path` 是否为当前项目内的相对路径。这个服务默认禁止把图片直接写到项目目录外。

## 升级方式

后续如果你更新了 `server.mjs`，只需要：

1. 用新文件替换旧的 `server.mjs`
2. 如有依赖变化，再运行一次 `npm install`
3. 重启 Codex 会话

## 适用场景建议

推荐：

- 官网首屏
- 解决方案页
- 产品详情页
- 服务介绍页
- 营销落地页

不推荐直接依赖它生成：

- 严格品牌规范 Logo
- 法务证照扫描件
- 高真实性人像证件图
- 必须精确还原某真实产品外观的法务敏感素材
