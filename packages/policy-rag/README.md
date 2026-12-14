# policy-rag

基于 [LightRAG](https://github.com/HKUDS/LightRAG) 的政策文件检索问答模块。数据来自同仓的
[`policy-documents-scraper`](../policy-documents-scraper/)：把爬虫归档的公文做成知识图谱，
提供 REST API 和网页界面。两个模块之间只通过爬虫的数据目录衔接，约定见
[`docs/DATA_CONTRACT.md`](../../docs/DATA_CONTRACT.md)。

## 组成

| 部分 | 作用 | 怎么跑 |
|---|---|---|
| LightRAG API Server | 官方镜像。负责入库流水线、检索问答、网页界面（`/webui` 管理端、`/workspace` 问答端）和接口文档（`/docs`） | `docker compose up -d` |
| PostgreSQL（pgvector） | 承担全部四种存储。LightRAG 默认的四种存储都在内存里，只适合测试 | 同上 |
| 入库脚本 `policy-rag-ingest` | 读爬虫的状态库和归档目录，把正文文本提交给服务，并记录进度 | `uv run policy-rag-ingest …` |

运行数据在 `data/`，不入库到 git。本服务器上它是指向移动硬盘的软链接
（`/mnt/toshiba2t/AI4ECNU_Xuan/policy-rag`），里面有 `rag_storage/`、`inputs/` 和入库进度库
`ingest_state.db`。数据库卷 `policy-rag_pgdata` 在根盘：NTFS 挂载的属主和权限是写死的，
放不了 PostgreSQL 的数据目录。

## 入库了什么

每篇文档的**正文**，前面加四行元数据。正文有两个来源：正常归档是页面转成的 PDF；
少数老页面的转换接口永久失败，爬虫改存了详情页快照（`page.html`），这时从快照里取。

```text
标题：…
发文字号：…
发布日期：…
来源：教育部政府门户网站 <详情页地址>

正文段落…
```

- 附件暂不入库。附件占全部文字量的 85%，名单、表格类居多。
- LightRAG 的文本入库接口只有 `text` 和 `file_source` 两个字段，没有结构化的元数据，所以元数据写在正文开头。
- `file_source` 用归档目录名，唯一且稳定，同一篇文档不会被重复入库。

## 使用

```bash
cp .env.example .env        # 首次：填模型、密钥、数据库密码
docker compose up -d        # 启动 LightRAG 和 PostgreSQL
uv sync                     # 入库脚本的依赖

uv run policy-rag-ingest dry-run --limit 50 --show   # 只看会入库什么，不联网
uv run policy-rag-ingest run --limit 50              # 先入 50 篇
uv run policy-rag-ingest status                      # 入库进度和服务端的处理状态
uv run policy-rag-ingest run                         # 其余全部入库；可随时中断，重跑即接着入
```

- 爬虫定时抓到的新文档**不会自动入库**。要收进去就再跑一次 `policy-rag-ingest run`：
  它只提交状态库里还没提交过的文档。
- 网页界面：`http://127.0.0.1:9621/webui`（管理端，账号在 `.env` 的 `AUTH_ACCOUNTS` 里），
  `/workspace` 是只有问答的界面，`/docs` 是接口文档。
- 程序调用带请求头 `X-API-Key: <LIGHTRAG_API_KEY>`。
- 服务只监听 `127.0.0.1:9621`，对外访问经 1Panel 的 OpenResty 反代（HTTPS 域名加端口）。
  反代要满足三点，否则页面跳转和长问答会出问题：`Host` 头用 `$http_host`（带端口）、
  信任 `X-Forwarded-Proto`（容器里设了 `FORWARDED_ALLOW_IPS=*`）、`proxy_read_timeout` 不低于 300 秒。

## 模型与成本

模型走 DMXAPI 的 OpenAI 兼容接口，按角色分工：

| 角色 | 模型 | 说明 |
|---|---|---|
| 抽取、关键词 | `deepseek-v4.1-flash` | 关掉思考。对每个文本块调用两次（首次 + 继续抽取） |
| 回答 | `deepseek-v4-pro` | 允许思考 |
| 嵌入 | `text-embedding-v4` | 1024 维；DMXAPI 限制每批最多 10 条 |

试入库 20 篇（34 个文本块）的实测：抽出 908 个实体、972 条关系，模型调用是 68 次抽取加 7 次合并摘要，
费用约 ¥0.37。按抽样统计的篇幅外推，全量正文（约 12,800 篇）的抽取费用在 ¥200 左右，
另加跨文档的实体合并，合并次数会随图谱变大而增加，总量估计 ¥100–200。

## 几条硬性约束

- **嵌入模型入库后不能换**，换要重建全部向量。现在是 `text-embedding-v4`，1024 维。
- **DMXAPI 对 `text-embedding-v4` 限制每批最多 10 条**，所以 `EMBEDDING_BATCH_NUM=10`，别改回默认的 32。
- `SUMMARY_LANGUAGE=Chinese` 要在入库前设好，之后改会让已有的抽取缓存失效。
- 抽取对每个文本块调用一次模型，用 `LLM_MODEL` 并通过 `OPENAI_LLM_EXTRA_BODY` 关掉思考；
  回答用强一档的 `QUERY_LLM_MODEL`。
