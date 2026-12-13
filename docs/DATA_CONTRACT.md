# 数据约定：爬虫产出 → RAG 入库

本文固定 `policy-documents-scraper`（下称爬虫）的产出形态，是它和 `policy-rag`（下称 RAG）
之间唯一的衔接点。爬虫一侧改了这里列出的内容，要同步更新本文。

## 1. 位置

爬虫的数据目录默认是运行目录下的 `data/`，用 `--data-dir PATH` 可以改到别处：

```text
<data-dir>/
├── state.db          # SQLite 状态库（WAL 模式）
├── files/            # 归档根目录，每篇文档一个独立子目录
│   └── <dir_path>/
│       ├── <标题> - ....pdf         # 正文
│       └── <附件>.docx / .pdf / …
├── zips/             # 仅 --keep-zip 时保留的原始 zip
└── logs/scraper.log  # 滚动日志
```

全量数据约 10~40 GiB，不入库到 git。放在仓库之外时，RAG 一侧用环境变量 `SCRAPER_DATA_DIR`
指到这个目录（或者做一个软链接指过去），**只读，不要往里写**。
本仓库在服务器上的实际位置是 `/mnt/toshiba2t/AI4ECNU_Xuan/policy-documents-scraper/`。

## 2. 状态库 `documents` 表

以 `url` 为主键，一篇文档一行：

| 字段 | 含义 |
|---|---|
| `url` | 详情页地址，主键，文档的唯一身份 |
| `doc_id` | 从详情页地址里取的数字 ID（`t20260916_1451040.html` → `1451040`）；取不到时是 `id_` 加 URL 的 md5 前 10 位 |
| `title` | 列表页的标题。详情页解析出的完整标题只用于归档目录名，不回写这一列 |
| `publish_date` | 发布日期 |
| `opertime` | 详情页 `#opertime` 的值，下载接口要用的发布时间 |
| `wenhao` | 发文字号 |
| `status` | `pending` / `done` / `failed` / `missing` / `external` |
| `dir_path` | 归档子目录名（相对 `files/`），只有 `done` 的文档才有值 |
| `size_bytes` | 归档文件的字节数 |
| `zip_path` | 原始 zip 的路径，仅 `--keep-zip` 时有值 |
| `attempts` | 已尝试的次数 |
| `last_error` | 最近一次失败的原因 |
| `first_seen_at` / `last_attempt_at` | 首次发现、最近一次处理的时间 |

另有 `runs` 表记录每轮抓取的统计，与入库无关。

## 3. 可入库的文档

判定条件与爬虫自己的 `repair` 命令一致：

```sql
SELECT url, doc_id, dir_path FROM documents
WHERE status = 'done' AND dir_path IS NOT NULL;
```

文件在 `files/<dir_path>/` 下。归档有两种形态，入库时都要认：

- **正常**：转换接口返回的 zip 解压出的正文 PDF 和全部附件；
- **兜底**：老页面的转换接口永久失败时，存的是 `page.html`（详情页快照）加页面上能直接下载到的
  附件。这种形态没有转换出来的正文 PDF。

## 4. 入库时要留意

- **`done` 不是永远不变**：`repair` 发现归档目录缺失或为空时，会把文档重置为 `pending`，
  下次抓取重新下载，目录内容可能和原来不同。RAG 一侧的入库进度要能按 `url` 定位并覆盖旧内容。
- **WAL 模式**：`state.db` 以 WAL 方式打开。爬虫运行期间读取是安全的（读写互不阻塞），
  但读连接要能在该目录创建 `-shm` 文件——把目录以只读方式挂进容器再读会失败。
  爬虫没在运行时，可以用 `file:<路径>/state.db?mode=ro&immutable=1` 读。
- **文件名**：zip 里的 GBK 文件名已经重解码，落盘是正常的 UTF-8 中文；
  路径段里的 `<>:"/\|?*` 已替换为空格，Windows 保留设备名加了下划线前缀。
