# BiliTV Relay

面向电视/盒子客户端的 B 站接口中转服务，提供设备授权、账号池、画质选择、分地区代理出口、管理面板和公开状态页。

> 本仓库只包含可公开的程序代码。生产数据、会员 Cookie、设备信息、管理密码、日志和 TLS 私钥不会提交。

## 功能

- 多端口上游分流：`api / app / passport / account / bangumi / member`
- 设备授权：手动放行、自助授权码、自动放行和黑名单
- 会员账号池：扫码、短信和 Cookie 导入
- 游客、隐藏身份、完整身份三种共享模式
- 4K、1080P和客户端跟随画质模式
- CN/HK/TW/TH/默认五组 HTTP、HTTPS、SOCKS 代理出口
- 请求、设备、账号和缓存限流
- 管理面板、设备授权页和公开只读状态页
- 日志轮转与敏感查询参数脱敏

## 运行要求

- Node.js 20或更高版本
- Nginx（生产环境推荐）
- Linux/systemd（可选）

## Docker 部署

已提供 [Dockerfile](Dockerfile)、[Compose 配置](compose.yml) 和 [中文 Docker 部署教程](docs/docker.md)。使用者直接克隆公开源码，在自己的服务器本地构建，无需登录 GitHub 或发布 Docker Hub 业务镜像。默认仅发布宿主机回环端口，持久化 SQLite、日志和初始密码，不改变现有原生部署。

```bash
git clone https://github.com/maoaceo/bilitv.git
cd bilitv
docker compose up -d --build
```

## 快速开始

```bash
git clone https://github.com/maoaceo/bilitv.git
cd bilitv
npm ci
BIND=127.0.0.1 PORT=8601 npm start
```

首次启动会在项目目录生成：

- `data.sqlite3`：SQLite主数据库，使用WAL和事务，包含设备、账号、黑名单及配置

- `admin-password.txt`：初始后台密码
- `logs/`：运行日志

SQLite数据库权限为 `0600`，保留WAL、FULL同步和最多5份间隔历史快照。这些文件已在 `.gitignore` 中排除，请将目录权限设为仅服务用户可读。可用 `STATE_DB=/path/to/data.sqlite3` 覆盖数据库路径。

仅使用SQLite：不读取、创建、更新或回退到 `data.json`。空数据库按默认配置初始化；已有数据库读取 `app_state`。请确认生产 `STATE_DB` 路径正确，错误的新路径会初始化空状态，不会从旧JSON恢复。仅有JSON的旧部署须先另行完成迁移再运行本版本。

SQLite保存失败会记录错误并立即以状态码1退出（包括HTTP和定时任务），不再继续提供未持久化状态；停机保存/关闭失败也以1退出。应配置systemd自动重启，例如 `Restart=always` / `RestartSec=3`。重启仅恢复最后已提交的状态，**未提交写入会丢弃，并非无损恢复**；进行中的请求可能断连。现有惰性保存仍按1.5秒节流，节流期间的内存变化也可能丢失。持续存储故障会持续重启，须修复磁盘/权限问题。

本机测试：

```bash
npm test
```

## 端口

默认端口映射：

```text
8601 -> api
8602 -> app
8603 -> passport
8604 -> account
8605 -> bangumi
8606 -> member
```

可通过环境变量覆盖：

```bash
PORT=8601
BIND=127.0.0.1
PORT_MAP=8601:api,8602:app,8603:passport,8604:account,8605:bangumi,8606:member
```

完整示例见 `.env.example`。

## 页面

服务启动后：

- 管理面板：`/panel`
- 设备授权页：`/auth`
- 公开状态页：`/status`
- 状态JSON：`/status-api`

公开状态接口只返回请求数、授权设备数、上游延迟和运行时间等汇总指标，不返回设备标识、IP、账号或 Cookie。

## 取流失败日志

`quality` 运维日志对每次失败的上游清晰度尝试分别记录：`request=<随机请求ID> account=<内部账号ID> uid=<数字UID> qn=<尝试画质> HTTP=<状态码> code=<数字业务码>`。网络异常记录 `network_error`，无合法业务码/非JSON失败记录 `invalid_response`，不输出上游 message、异常文本、账号昵称、Cookie、令牌或请求URL。自动画质模式记录请求中的数字 qn/quality，无法安全识别时为 `auto`。

账号仅取本次请求已经选定的 `ctx.acc`（UID 优先 `mid`，其次数字 `dedeUserId`），不读取轮转指针，也不猜测账号池首项。关闭共享或本次未注入池账号时为 `account=none uid=unknown`，这不代表客户端必然未登录；无效账号ID/UID也分别使用 `none`/`unknown`。同一请求的失败与降档汇总共用请求ID，便于并发时关联。原有每分钟最多一次的降档汇总保留并附账号与请求ID，**不会抑制逐次失败日志**；成功尝试不新增失败日志，重试和播放响应不变。日志含内部账号ID与UID，应仅供授权运维查看。

这些字段仅对更新后的请求生效。历史日志若未记录请求与账号的关联，无法通过当前轮转位置、账号顺序或映射可靠还原具体账号。

## 生产部署

1. 创建专用服务用户：

```bash
sudo useradd --system --home /opt/bili-relay --shell /usr/sbin/nologin bili-relay
sudo mkdir -p /opt/bili-relay
sudo chown -R bili-relay:bili-relay /opt/bili-relay
```

2. 将代码部署到 `/opt/bili-relay` 并执行：

```bash
sudo -u bili-relay npm ci --omit=dev
```

3. 安装 `deploy/bili-relay.service`，按需调整路径后启用：

```bash
sudo cp deploy/bili-relay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bili-relay
```

4. 参考 `deploy/nginx.example.conf` 配置域名和TLS证书。

生产环境请保持Node只监听 `127.0.0.1`，不要直接把8601～8606暴露到公网。

## 数据备份

需要备份的生产文件：

```text
data.sqlite3
admin-password.txt
```

`data.sqlite3` 是唯一权威存储。在线备份请使用SQLite备份API（需安装 `sqlite3` CLI），不要在checkpoint后直接在线 `cp` 主库：并发写入可能仍在WAL中。

```bash
umask 077
sqlite3 "${STATE_DB:-data.sqlite3}" ".backup '/secure/backup/data.sqlite3'"
sqlite3 /secure/backup/data.sqlite3 'PRAGMA quick_check;'
```

先创建仅服务用户可访问的备份目录，确认命令成功且检查返回 `ok`。恢复时先停服务，保留故障现场，再用备份恢复正确的 `STATE_DB` 路径；不要让旧的 `-wal` / `-shm` 文件混入恢复库。库内历史快照不是独立备份。备份含会员Cookie和设备信息，必须加密保存，禁止上传到Git仓库或公开网盘。旧 `data.json` 不再维护，确认独立备份有效后可人工清理。

## 安全说明

- 不要提交 `data.json`、数据库、日志、密码文件和TLS私钥。
- 仅通过Nginx向公网提供80/443端口。
- 管理面板建议使用独立域名并限制访问来源。
- 代理配置可包含账号密码，分享配置前务必清理。
- 修改代码后运行 `npm test` 和 `node --check server.js`。

## 项目结构

```text
server.js                  主服务
proxy-routing.js           分地区代理选择与凭据脱敏
device-identity.js         设备身份合并辅助逻辑
status-metrics.js          公开状态指标净化
public/index.html          管理面板
public/auth.html           设备授权页
public/status.html         公开状态页
deploy/                    systemd和Nginx示例
test/                      Node内置测试
```

## License

[ISC](LICENSE)
