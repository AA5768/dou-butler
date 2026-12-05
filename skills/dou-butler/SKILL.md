---
name: dou-butler
description: 安装、启动和使用「AI 抖管家」——基于抖音官方 douyin-open-cli 的本地网页工作台：看自己抖音作品的数据和趋势、让 AI 复盘自己的视频（口播全文 + 数据）、从抖音收藏里找选题灵感。用户说"装抖管家""打开抖管家""复盘我的抖音视频""看看我的抖音数据""从收藏里找选题"，或者发来这个 Skill 的链接要求安装时使用。
---

# AI 抖管家

一个只在用户自己电脑上运行的网页（http://127.0.0.1:5178）。数据来自抖音**官方**开放 CLI `douyin-open-cli`，用户扫码授权；AI 复盘调用用户电脑上已登录的 Codex 或 Claude Code。没有服务器，数据存在 `~/.dou-butler`。

项目地址：https://github.com/AA5768/dou-butler

## 跟用户说话的方式

- 用中文，说人话。用户多半不写代码，每一步告诉他"现在在做什么、需要他做什么"。
- 结果先说结论，命令和技术细节只在用户问起或排错时再讲。
- 不要打印、复制或分享任何登录凭据（token、密钥）。

## 第一步：检查环境

1. **Node.js**：运行 `node -v`，需要 20 或以上。没有的话，告诉用户去 https://nodejs.org 下载 LTS 版安装，装完再继续（不要替用户用管理员权限装系统软件）。
2. **官方 CLI**：运行 `douyin-open-cli --version`。
   - 没有：读取官方安装指南 https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md ，**先把安装脚本下载下来读一遍再执行**，按指南完成安装（脚本会校验 SHA256）。macOS / Linux 装在 `~/.local/bin`，不在 PATH 里时按指南加上。
   - 有：继续。官方 CLI 每 24 小时会自动升级，不用管。

## 第二步：下载抖管家

- 默认放在 `~/dou-butler`（不要放进 iCloud / OneDrive 同步的桌面文件夹）。
- 有 git：`git clone https://github.com/AA5768/dou-butler.git ~/dou-butler`
- 没有 git：下载 https://github.com/AA5768/dou-butler/archive/refs/heads/main.zip ，解压到 `~/dou-butler`。
- 已经下载过：进入目录 `git pull` 更新（解压版重新下载覆盖，不会影响 `~/.dou-butler` 里的数据）。
- **不需要 `npm install`**，项目没有任何第三方依赖。

## 第三步：启动

在 `~/dou-butler` 里运行 `npm start`（作为后台进程，保持运行），看到"AI 抖管家已启动"后，让用户用浏览器打开 http://127.0.0.1:5178 。

- 端口被占用：`PORT=5179 npm start`，网址也改成 5179。
- 想确认服务正常：`curl -s -H "Host: 127.0.0.1:5178" http://127.0.0.1:5178/api/health`

## 第四步：扫码登录

两种方式任选：

- **网页里**：打开「连接与设置」，点「扫码登录」，二维码显示在网页上，扫完点「我扫好了」。
- **对话里**：运行 `douyin-open-cli auth login --begin`，把返回的 `qr_image_path` 那张 PNG **直接作为图片发给用户**（只说"扫上面"不算），并附上：

  > 请用抖音「扫一扫」扫描下方二维码，完成登录。使用前请阅读[抖音CLI使用说明](https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html)并知悉可能风险，完成后回复「已确认」。

  用户回复后运行 `douyin-open-cli auth login --complete` 核对；还是 `pending` 就按 `retry_after_seconds` 等一会儿再查，不要重复发码。

注意这几种常见情况：

- 用户在**手机上**看对话时，同一部手机扫不了屏幕上的码：让他长按保存二维码，打开抖音「扫一扫」→ 右上角「相册」选这张图。
- 用户说"二维码过期/失效了"：扫过的码会立刻作废，**先 `--complete` 查一次**，往往其实已经登录成功了。确实过期了再 `--begin` 重新发。
- 登录令牌约 6 小时有效，业务命令会自动续期（实测隔天也能续）。续不上时才需要重新扫码。

## 第五步：带用户用起来

登录后先让用户在「连接与设置」里**选赛道**（可多选），再按需介绍：

| 页面 | 用法 |
|---|---|
| 作品看板 | 自己公开作品的赞、评论、分享、收藏，每天自动记快照、画趋势。比率都以点赞为分母 |
| 作品复盘 | 选一条自己的作品，点「用 Codex / Claude 复盘这条」，30～60 秒出结果，存在 `~/.dou-butler/reviews/<作品ID>.md` |
| 收藏灵感库 | 用户在抖音里收藏的视频，按赛道归类、按收藏率排；「让 AI 总结我收藏的共同点」给出可借鉴的选题 |

AI 复盘需要用户电脑上有**已登录**的 Codex（ChatGPT 桌面版自带）或 Claude Code（命令行版）。在「连接与设置 → AI 设置」里选；都没有的话这两个 AI 功能用不了，其他功能正常。

用户也可以直接让你读 `~/.dou-butler` 里的文件帮他分析：

- `snapshots/works.jsonl`：每条作品每天一行（date, id, likes, comments, shares, collects）
- `reviews/*.md`：每条作品的 AI 复盘
- `profile.json`：用户选的赛道

## 官方能力会变

抖音开放 CLI 是**实验性**的。2026-12-04 上线后不到两天，官方陆续下线了评论回复、投稿、搜索、账号资料、AI 分身等接口，v1.0.12 只剩：登录、我的作品（列表和文本）、我的收藏。

- 抖管家启动时会检测官方 CLI 还剩哪些命令，用不了的页面自动隐藏；接口报 `28001056`「该能力API已下线」时，页面显示统一说明。
- 用户问"为什么没有评论回复 / 粉丝数 / 搜索"：如实说明是官方下线了，不要尝试用抓包、Cookie、第三方接口等方式绕过。
- 想知道当前官方还支持什么：`douyin-open-cli -h`，以及 `douyin-open-cli self update --check`。

## 规矩

- 只用官方 CLI 和抖管家自带的功能，不用非官方接口去操作用户的抖音账号。
- 任何会改动账号的操作（目前官方版本里已经没有了；如果官方恢复评论回复、分身等能力），都必须在网页上让用户逐条确认，抖管家本身也会拦着。
- 遵守《抖音CLI开放接口使用说明》：不批量营销、不刷量刷评、不冒充他人。
- 关闭抖管家：停止 `npm start` 那个进程即可。卸载：删掉 `~/dou-butler`；数据在 `~/.dou-butler`，用户想删再删（先问）。

## 出问题时

| 现象 | 处理 |
|---|---|
| 网页打不开 | 确认 `npm start` 还在运行；换端口试试 |
| 页面提示"没有找到 douyin-open-cli" | 回到第一步装官方 CLI；装在 `~/.local/bin` 但找不到时，可以设环境变量 `DOU_BUTLER_CLI=<完整路径>` 再启动 |
| 一直提示需要扫码 | 运行 `douyin-open-cli auth status` 看原因，按第四步重新登录 |
| AI 复盘报"没登录" | Codex：打开 ChatGPT 桌面版登录；Claude Code：让用户自己在终端运行 `claude auth login`（登录要用户本人操作） |
| 作品看板是空的 | 官方只列公开作品；私密和定时中的不显示 |
