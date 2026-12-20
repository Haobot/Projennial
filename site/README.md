# Projennial · 年轮 — 介绍与下载页

线上地址：**<https://dl.davenger.cloud/projennial/>**

一份零依赖、无 CDN 的静态页面：品牌介绍 + 功能概览 + 界面截图 + 软件下载 + 安装说明 + FAQ。
参考 [AntiMusic 的下载页](https://dl.davenger.cloud/antimusic/)：单页讲清「是什么 / 怎么用 / 去哪下 / 怎么校验」。

## 文件

```
site/
├── index.html               单页（CSS / JS 内联）
├── assets/
│   ├── screen-dashboard.webp   总览界面（2880×2000，2x）
│   ├── screen-tasks.webp       任务调度（2880×1280）
│   ├── screen-memory.webp      记忆中心（2880×2000）
│   ├── og.jpg                  1200×630 分享图
│   ├── icon.svg / icon-512.png / favicon.ico / apple-touch-icon.png
└── README.md                本文件（不上传 COS）
```

截图来自 v2.0.1 的真实界面（隔离数据目录 + 内置示例数据），只做了 WebP 压缩。页面文案以
[../README.md](../README.md) 与 [../docs/](../docs/) 为准；当前页面版本 **v2.0.1**。

## 线上路径（腾讯云 COS）

- 桶：`voicestick-dl-1329978361`（ap-shanghai）→ 公有域名 `https://dl.davenger.cloud`
- 页面：`projennial/index.html` → <https://dl.davenger.cloud/projennial/>
- 静态资源：`projennial/assets/<name>`
- 发布文件：`projennial/v2.0.1/<filename>`，与 GitHub Release
  [`Haobot/Projennial v2.0.1`](https://github.com/Haobot/Projennial/releases/tag/v2.0.1) 的附件同名、同字节

## 发布 / 更新

```bash
# 1) 只同步页面 + assets（不碰安装包）
python3 tools/publish_download_page.py --site-only

# 2) 页面 + v<version> 下的全部安装包（--assets-dir 需先放齐文件与 SHA256SUMS.txt）
python3 tools/publish_download_page.py --assets-dir /path/to/release-files

# 只看清单，不触发上传
python3 tools/publish_download_page.py --plan-only --site-only
```

流程：本机列清单 → 在 GitHub Actions 上由 `cos_presign.yml` 签发预签名 PUT URL
（`Content-Type` / `Cache-Control` 签进 URL）→ 本机 curl 直传 → 对公有域名 HEAD 校验
→ 全量 GET 回读 SHA-256。凭据只存在 GitHub Secrets，不落本机。

> 本仓库的 Actions Secrets 为空，因此默认复用同一个 bucket 的
> [`Haobot/AntiMusic/.github/workflows/cos_presign.yml`](https://github.com/Haobot/AntiMusic/blob/main/.github/workflows/cos_presign.yml)。
> 若以后在 Projennial 仓库配上 `TENCENT_COS_SECRET_ID` / `TENCENT_COS_SECRET_KEY`，
> 可把 `PROJENNIAL_COS_PRESIGN_REPO` 设为 `Haobot/Projennial` 并复制同一份 workflow。

`--assets-dir` 里应有（`version = 2.0.1` 时）：

```
Projennial-Setup-2.0.1.exe
Projennial-2.0.1-arm64.dmg / .zip
Projennial-2.0.1-x64.dmg  / .zip
dsh-projennial-2.0.1.tgz
Projennial-2.0.1-source.zip
SHA256SUMS.txt
每个文件 + 同名 .sha256
```

安装包由 `npm run dist`、`npm run dist:mac`、`npm run dist:mac:x64` 产出；
DSH 插件的 `tgz` 从 GitHub Release 取；source zip 为 GitHub 的 v2.0.1 tag 源码归档。
`SHA256SUMS.txt` 必须与里面各文件的真实 SHA-256 一致（脚本会先校验）。

## 改版注意

- 页面把版本号、大小、SHA-256 与下载链接**写死在 HTML 里**（利于无 JS 可用 / 可被搜索引擎读）。
  升版本时要同步：`package.json` 的 version、页面里的 `v2.0.1`、文件名、大小、SHA-256 表、
  `og.jpg` 的版本字样、`site/index.html` 的 `softwareVersion` JSON-LD。
- 改完跑 `node tests/site-check.js`（会检查本地 assets 是否存在、内部锚点、链接和校验值格式）。
- 页面缓存：`index.html` 签的是 `Cache-Control: no-cache`；assets 以长缓存写回，改名 / 换文件名可破缓存。
- 同版本重打包：COS 对 `v<version>/` 下的同名文件返回 `Cache-Control: max-age=31536000`，浏览器会继续用旧包。此时要给 `site/index.html` 的所有下载链接统一加 `?rev=YYYYMMDD`（当前 `?rev=20261221b`，并与 `tests/site-check.js` 的 `DL_REV` 同步），再 `--site-only` 发布。
