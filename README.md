# DubheFlow

**DubheFlow** 是一款轻量级多人实时在线白板 MVP，面向团队头脑风暴、架构设计与可视化协作，内置严格的图元数据结构版本控制、规范化 Canvas 2D 渲染引擎、三级协作权限与分支/PR 合并工作流。

## 核心特性

- **无限画布与流畅绘制**：原生 HTML5 Canvas 2D 渲染层与 Vue 响应式完全解耦，支持无限平移缩放、手绘笔迹（`perfect-freehand`）、便签、基础图形（矩形、椭圆、菱形、三角形）、文本、图片上传与智能锚点连线。
- **多人实时协作**：基于 **Yjs + Hocuspocus** 实现 CRDT 无冲突状态同步、实时多人光标（Awareness）与本地/协作撤销重做（`Y.UndoManager`）。
- **图元版本控制与规范化渲染**：`@dubheflow/shared` 定义严格的 `schemaVersion` 图元数据模型与确定性迁移/归一化管线（像素对齐、固定基线与行高比例、标准几何锚点），保证版本迭代后历史图元与新图元的外观和对齐完全一致。
- **免费商用中文字体、FontPixel 像素字体与 Unifont（共 22 款）**：
  - **大陆免费商用简体中文字体（10 款）**：思源黑体（Noto Sans SC）、思源宋体（Noto Serif SC）、霞鹜文楷（LXGW WenKai）、得意黑（Smiley Sans）、鸿蒙黑体（HarmonyOS Sans SC）、阿里巴巴普惠体 3.0、更纱黑体（Sarasa Gothic SC）、站酷快乐体（ZCOOL KuaiLe）、站酷庆科黄油体（ZCOOL QingKe HuangYou）、马善政毛笔楷书（Ma Shan Zheng）。
  - **来自 [FontPixel](https://fontpixel.com/) 的开源像素中英文字体（11 款）**：缝合像素体 12px（Fusion Pixel 12px）、缝合粗像素体（Fusion Bold Pixel）、长坂点宋（ChangBanDianSong）、寒蝉点阵体（Chill Bitmap）、人偶仿宋 16（RenOuFangSong 16）、ISAS 仿宋（ISAS FangSong）、ISAS 宋体（ISAS Song）、初宋点阵（ChuSung）、天王星像素（Uranus Pixel）、方舟像素体 12px（Ark Pixel 12px）、Press Start 2P。
  - **通用全字符点阵字体（1 款）**：GNU Unifont。
- **国际化与主题切换**：内置 `vue-i18n`（简体中文 / English）与暗黑/浅色模式无缝切换。
- **账号系统与三级权限治理**：
  - 支持邮箱注册/登录，以及由管理员在界面动态配置的 **GitHub OAuth** 登录。
  - 提供 **只读 (`read`)**、**可编辑含分叉 (`edit`)**、**可分叉建分支与 PR 合并 (`fork`)** 三级权限控制。
  - 支持基于画布快照创建独立分支（Branch），可视化查看图元变更 Diff，并发起 PR 合并回主分支。
- **画布导出与对象存储**：支持高保真 **PNG / SVG** 导出，图片资源支持对接 **S3 / 阿里云 OSS / Cloudflare R2**（未配置时自动降级到本地存储）。

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 前端框架 | Vue 3 + TypeScript + Vite + Naive UI + Tailwind CSS + Pinia + VueUse + Vue I18n |
| 渲染引擎 | 原生 HTML5 Canvas 2D + `perfect-freehand`（与 Vue 响应式解耦） |
| 实时协作 | Yjs + Hocuspocus (`@hocuspocus/server` & `@hocuspocus/provider`) |
| 服务端 | Node.js + TypeScript + Fastify + PostgreSQL + AWS S3 SDK (S3/OSS/R2) |
| 容器与 CI/CD | Multi-stage Dockerfile + Docker Compose + GitHub Actions → GHCR |

## 快速启动

### 1. Docker Compose 一键启动（推荐）

```bash
cp .env.example .env
docker compose up -d --build
```

启动后访问 `http://localhost:3000`。默认管理员账号可在 `.env` 中配置（默认 `admin@dubheflow.local` / `ChangeMe123!`）。

### 2. 本地开发

```bash
# 安装所有工作区依赖
npm install

# 拉取免费商用中文字体、FontPixel 像素字体与 Unifont 到 frontend/public/fonts/
npm run fonts:fetch

# 先构建共享 schema 包
npm run build:shared

# 启动后端（API + Hocuspocus WebSocket）
npm run dev:backend

# 新终端启动前端 Vite 开发服务器
npm run dev:frontend
```

## GitHub Actions 自动发布至 GHCR

仓库已内置 `.github/workflows/docker-publish.yml`。每次向任意分支或标签 `git push` 时，工作流会自动构建多阶段 Docker 镜像并推送至 `ghcr.io/<owner>/<repo>`。

## 开源协议

本项目采用 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源协议。
