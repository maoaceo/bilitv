# Docker 本地构建与部署教程

## 方案说明

使用者从公开 GitHub 仓库下载源码，在自己的服务器构建并启动。**不需要 GitHub 登录、Docker Hub 账号、访问令牌，也不需要维护者先发布业务镜像。** 不提供离线包。构建仍需联网下载官方 Node.js 基础镜像、Debian 软件包和 npm 依赖。

使用仓库当前代码，不会自动迁移现有生产服务器或数据，也不代表已经修复弹幕问题。

## 1. 准备

- Linux amd64 服务器，安装 Git、Docker Engine 和 Compose V2。amd64 已在 CI 验证；其他架构需要自行验证。
- 生产访问建议在同一宿主机配置 Nginx、域名和 TLS 证书。
- 检查 `docker version` 和 `docker compose version`。

## 2. 下载源码、本地构建并启动

```bash
git clone https://github.com/maoaceo/bilitv.git
cd bilitv
docker compose config -q
docker compose build --pull
docker compose up -d --no-build
docker compose ps
```

首次构建会下载依赖，耗时取决于网络与机器性能。`compose.yml` 的 `build: .` 指向仓库 Dockerfile，业务镜像命名为 `bilitv-local:latest`，仅保存在本机；`pull_policy: never` 防止误拉取不存在的业务镜像。`build --pull` 仅用于检查/下载 Dockerfile 的官方基础镜像，不是拉取业务镜像。

Dockerfile 使用 Node.js 22 Debian 多阶段构建，自动安装 `better-sqlite3` 所需依赖。不要将宿主机的 `node_modules` 或真实数据库复制进镜像。

也可用一条命令构建并启动（已有源码后在仓库目录执行）：

```bash
docker compose up -d --build
```

不要同时让原生服务占用宿主机 8601–8606；本教程不会自动停止或迁移原服务。

## 3. 检查状态与初始密码

```bash
docker compose ps
curl --fail http://127.0.0.1:8601/status-api
docker compose logs --tail=50 bilitv
docker compose exec bilitv cat /data/admin-password.txt
```

初始密码仅在自己的服务器查看，勿将密码或日志截图公开。后台改密后密码文件可能只保留提示，不再包含明文。健康检查变成 `healthy` 表示服务可响应，不能替代真实设备播放验证。

数据库、日志和密码文件持久化在命名卷 `bilitv-data`。所有发布端口仅绑定宿主机 `127.0.0.1`，因此远程浏览器不能直接用公网 IP 加端口打开，需按下一节配置反向代理。容器内监听 `0.0.0.0` 用于 Docker 转发，不代表宿主机端口暴露公网。容器默认非 root、无特权、没有宿主机 Docker socket。

## 4. 域名、HTTPS 和 Nginx

将以下域名解析到服务器（示例，必须改成自己的）：

- `api.example.com` → 8601
- `app.example.com` → 8602
- `passport.example.com` → 8603
- `account.example.com` → 8604
- `bangumi.example.com` → 8605
- `member.example.com` → 8606
- `panel.example.com` → 8601（管理入口）

使用 [Nginx 示例](../deploy/nginx.example.conf)。该示例面向**宿主机 Nginx**，不是另一个 Nginx 容器。替换全部 `example.com` 和证书路径后，放到 Nginx 的 conf.d 中；确认没有冲突的默认站点，再执行：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

示例默认 HTTP 跳 HTTPS，未知 Host/SNI 拒绝。需要 HTTP 兼容旧电视时，单独评估并配置 TV 接口/授权页，管理面板继续强制 HTTPS，不要为兼容直接开放所有端口。若套 Cloudflare，多级域名的证书覆盖需要单独核实。

- 后台：`https://panel.example.com/panel`
- 授权页：`https://app.example.com/auth`
- 状态页：`https://panel.example.com/status`

电视 App 必须指向这些新域名。只部署服务器或设置 DNS，不会自动替换 App 写死的接口地址。

反向代理必须覆盖客户端伪造的来源头；示例已覆盖。若使用 Cloudflare 代理，请只信任 Cloudflare 地址段并正确恢复真实来源，不能直接信任任意客户端传来的 `CF-Connecting-IP`。

## 5. 代理出口与封禁

- 可在后台配置 HTTP/HTTPS/SOCKS 代理；`127.0.0.1` 在容器内指容器自身，不是宿主机。使用容器可达的代理地址，不把代理认证提交仓库。
- 本配置不提供 `NET_ADMIN`，因此不支持修改宿主机 nftables 的“内核封禁”。使用应用层设备/IP 黑名单即可。不要为了让内核封禁按钮生效直接改成 privileged。
- `/status-api` 健康只表示服务可响应，不表示真实电视授权、上游取流、弹幕或播放端到端已经验证。

## 6. 更新与回滚

先按第 7 节备份数据。已有本地修改时先妥善保留，再拉取源码并重新构建：

```bash
git pull --ff-only
docker compose build --pull
docker compose up -d --no-build
docker compose ps
```

更新前记录 `git rev-parse HEAD`。回滚时在没有未保存修改的工作区切回之前的提交，再执行 `docker compose build` 和 `docker compose up -d --no-build`；返回主分支可用 `git switch main`。镜像回滚不等于数据库格式回滚；有存储迁移时需先核对兼容性。不要运行 `docker compose down -v`，它会删除数据库所在的数据卷。

## 7. 一致性备份与恢复

简单可靠的方法是短暂停机复制整个 `/data`，避免在线只复制 WAL 数据库主文件：

```bash
mkdir -p backups
chmod 700 backups
docker compose stop bilitv
CID=$(docker compose ps -aq bilitv)
docker cp "$CID":/data "backups/data-$(date +%Y%m%d-%H%M%S)"
docker compose start bilitv
```

备份包含会员 Cookie、设备与管理配置，必须私密保存，**不能上传 GitHub、公开下载目录或镜像构建上下文**。在线不停机备份请使用 SQLite backup API，不能只拷贝 `data.sqlite3`。

恢复到已创建容器的持久卷前先停止服务，保留现有数据的额外备份，再将所选备份目录内容复制回 `/data`；确认属主为镜像中的 `node` 用户（UID/GID 1000），然后启动并检查健康、账号及设备。恢复流程应先在隔离环境演练。

## 排错

- 基础镜像下载失败：确认能访问 Docker Hub 的 `node:22-bookworm-slim`；本方案只需下载官方基础镜像，不需要存在 `lusean23/bilitv`。
- SQLite 写入失败：检查数据卷权限、磁盘和只读挂载，禁止删除数据库来“修复”。
- 后台访问不到：先检查 `docker compose ps`，再从宿主机请求 `http://127.0.0.1:8601/status-api`，最后查 Nginx、证书和域名；不能因只绑定回环就改成公网裸露端口。
- 弹幕不显示：仍需定位实际弹幕下载接口与客户端渲染。容器化本身不会修复弹幕。
