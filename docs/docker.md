# Docker 部署教程

## 范围与状态

本方案使用 Docker Hub 在线镜像 `lusean23/bilitv`，不提供离线镜像包。仓库包含 Dockerfile、Compose 和 GitHub Actions 构建/测试/可选发布流程。**提交这些文件不代表镜像已发布**：首次部署前，仓库维护者必须完成下面的镜像发布步骤。此文档不会自动迁移现有服务器或数据，也没有修复尚待定位的弹幕问题。

使用仓库当前代码构建，不自动从生产机器复制文件。生产服务器可能有尚未合并进仓库的变更；部署前应确认需要的后端修复已进入代码，不要把“UI 已同步”当作“完整生产代码快照”。

## 1. 准备

- Linux amd64 服务器，已安装 Docker Engine 和 Compose V2；本工作流默认只构建 amd64。
- 同一台宿主机安装 Nginx，准备域名和覆盖所有域名的有效 TLS 证书。
- GitHub 仓库已公开，直接执行 `git clone https://github.com/maoaceo/bilitv.git`，无需登录。
- 检查：`docker version`、`docker compose version`。不能用旧版 `docker-compose` 命令代替而不检查兼容性。

## 2. 构建与发布镜像（维护者）

有两种方式：在自己的构建机执行下面的命令，或使用后面的 GitHub Actions。**构建发生在维护者的机器/CI，业务部署机仍从 Docker Hub 在线拉取**，不需要制作离线包。

### 方式 A：从源码手动构建

以下命令用于 Linux amd64 构建机。新机器先安装 Git、Docker Engine 和 Compose V2，然后确认 Docker daemon 正常。

```bash
# 公开仓库直接克隆，无需 GitHub 登录
git clone https://github.com/maoaceo/bilitv.git
cd bilitv

# 已有仓库则进入该目录后执行，不要重复 clone
# 工作区有本地修改时先保留并处理，不要强制覆盖
git pull --ff-only

docker version
docker compose version

# 在仓库根目录执行，末尾的点不能省略
export BILITV_TAG=v2.0.0
docker build --pull -t lusean23/bilitv:$BILITV_TAG .
docker image inspect lusean23/bilitv:$BILITV_TAG --format '{{.Id}} {{.Architecture}}'
```

版本号只是示例，后续更新换成新的固定版本。Dockerfile 使用 Node.js 22 Debian 多阶段构建，自动编译/安装 `better-sqlite3` 所需依赖；不要把 Windows/macOS 的 `node_modules` 复制进镜像。

### 本地隔离测试（不碰生产数据）

以下容器仅用于测试，使用独立临时数据卷和回环测试端口 `18601`。若名称已被占用，请先检查，不要删除别人的容器。

```bash
docker run -d --name bilitv-build-check \
  --mount type=volume,source=bilitv-build-check-data,target=/data \
  -p 127.0.0.1:18601:8601 \
  lusean23/bilitv:$BILITV_TAG

# 启动后等待健康检查变为 healthy，再继续发布
docker inspect bilitv-build-check --format '{{.State.Health.Status}}'
curl --fail http://127.0.0.1:18601/status-api
docker exec bilitv-build-check node -e "const db=require('better-sqlite3')('/data/data.sqlite3');console.log(db.pragma('integrity_check'));db.close()"
```

若不是 `healthy`，先看 `docker logs --tail=50 bilitv-build-check`；日志可能包含初始管理信息，不要直接公开粘贴。检查后只清理这两个测试资源：

```bash
docker rm -f bilitv-build-check
docker volume rm bilitv-build-check-data
```

### 推送并从 Docker Hub 回拉验证

先在 Docker Hub 创建 `lusean23/bilitv`，用有目标仓库写权限的账号登录。公开镜像会暴露其中的源代码；需保密时创建私有镜像仓库。

```bash
docker login --username lusean23
# 在交互提示里输入 Docker Hub 访问令牌，不要把令牌写在命令参数中

docker tag lusean23/bilitv:$BILITV_TAG lusean23/bilitv:latest
docker push lusean23/bilitv:$BILITV_TAG
docker push lusean23/bilitv:latest

# 必须在没有容器依赖这两个标签的构建机上操作；不使用 -f
# 删除本地标签后回拉，避免把本地旧缓存误认为发布成功
docker image rm lusean23/bilitv:$BILITV_TAG lusean23/bilitv:latest
docker pull lusean23/bilitv:$BILITV_TAG
docker image inspect lusean23/bilitv:$BILITV_TAG --format '{{json .RepoDigests}}'
```

回拉后可再次执行上面的隔离测试，确认远端镜像同样健康，再到业务机器按第 3 节部署。`docker build` 只生成本地镜像，`docker push` 才会更新 Docker Hub；已有业务容器还需要 `docker compose pull` 和 `docker compose up -d` 才会切换。

### 方式 B：GitHub Actions 自动构建并发布

1. 在 Docker Hub 创建 `lusean23/bilitv` 仓库。GitHub 源码已公开；镜像可按需要设置公开或私有。无论哪种方式，都不要将生产数据、Cookie、密码或私钥打入镜像。
2. 在 GitHub 仓库 Settings → Secrets and variables → Actions 添加：
   - `DOCKERHUB_USERNAME`：有该仓库写权限的 Docker Hub 用户名。
   - `DOCKERHUB_TOKEN`：对应 Docker Hub 访问令牌，至少有目标仓库读写权限。不要写进 YAML 或提交 Git。
3. Actions → **Docker build and optional publish** → Run workflow，勾选 `publish`，输入固定版本，例如 `v2.0.0`。
4. 工作流先构建镜像、检查 Compose，并在 CI 的临时容器里验证健康、SQLite 及授权页，再推送固定版本和 `latest`。普通 push 只构建测试，不发布。
5. 在部署机确认能重新拉取，并记录摘要：

```bash
# 私有镜像先执行 docker login；公开镜像不需要
# 仅在上面的发布成功后执行
export BILITV_TAG=v2.0.0
docker pull lusean23/bilitv:$BILITV_TAG
docker image inspect lusean23/bilitv:$BILITV_TAG --format '{{json .RepoDigests}}'
```

`v2.0.0` 是首次发布示例，不是已经存在的镜像承诺。后续发布使用新的版本号，避免覆盖已有固定标签。

## 3. 安装并启动

```bash
cd bilitv
printf 'BILITV_TAG=v2.0.0\n' > .env
docker compose config -q
docker compose pull
docker compose up -d
docker compose ps
docker compose logs --tail=50 bilitv
```

Compose 使用 Docker Hub 镜像，不在部署机编译。不要同时运行原生服务占用 8601–8606；本教程不自动停止原服务。

所有发布端口只绑定宿主机 `127.0.0.1`，不能直接用公网 IP 访问。容器内监听 `0.0.0.0` 是为了 Docker 端口转发，**不代表宿主机暴露公网监听**。默认非 root，移除全部 capabilities，不使用特权模式，也不挂载宿主机 Docker socket。

初始密码只在部署机查看，勿截图或公开日志：

```bash
docker compose exec bilitv cat /data/admin-password.txt
```

密码文件、SQLite 和日志都在持久卷 `bilitv-data` 中。后台改密后该文件可能只保留改密提示，不再包含明文密码。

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

先备份，再把 `.env` 中的 `BILITV_TAG` 改成已经发布并验证的新固定版本：

```bash
docker compose pull
docker compose up -d
docker compose ps
```

回滚时把版本改回上一固定标签，再执行相同命令。镜像回滚不等于数据库格式回滚；有存储迁移时需先核对兼容性。不要运行 `docker compose down -v`，它会删除数据库所在的数据卷。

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

- 拉取出现 `pull access denied`：检查镜像是否已发布、是否私有、Docker Hub 登录及标签拼写。
- SQLite 写入失败：检查数据卷权限、磁盘和只读挂载，禁止删除数据库来“修复”。
- 后台访问不到：先检查 `docker compose ps`，再从宿主机请求 `http://127.0.0.1:8601/status-api`，最后查 Nginx、证书和域名；不能因只绑定回环就改成公网裸露端口。
- 弹幕不显示：仍需定位实际弹幕下载接口与客户端渲染。容器化本身不会修复弹幕。
