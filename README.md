# AI4ECNU_Xuan

单仓多模块：每个模块放在 `packages/<模块名>/` 下，自带构建配置、依赖锁和说明，可以独立运行。
仓库根目录本身不是可安装、可运行的单元。

## 模块

| 模块 | 说明 | 状态 |
|---|---|---|
| [`policy-documents-scraper`](packages/policy-documents-scraper/) | 教育部政府门户网站"教育部文件"频道政策文件增量爬虫：列表抓取 → zip 下载解压 → SQLite 状态管理 | 可用 |
| [`policy-rag`](packages/policy-rag/) | 基于 LightRAG 的政策文件检索问答：把爬虫归档的公文做成知识图谱，提供 API 和网页界面；数据来自上面的爬虫 | 可用 |

## 数据流向

```text
policy-documents-scraper ──写入──▶ 政策文件库（仓库之外） ──只读──▶ policy-rag ──▶ 索引数据（仓库之外）
```

- 政策文件库就是爬虫的数据目录（状态库 `state.db` + 归档 `files/`），全量约 10~40 GiB；
- 它不入库到 git，放在仓库之外的大盘上，由爬虫的 `--data-dir` 指定；
- 两个模块之间只通过这个数据目录衔接，字段和判定条件见
  [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md)；
- 各模块的运行数据一律不入库，本地试跑产生的 `data/`、`.venv/`、`.env` 都已被忽略。

## 快速开始

每个模块的环境和命令见各自的 README。以爬虫为例：

```bash
cd packages/policy-documents-scraper
uv sync                                        # 创建虚拟环境并安装依赖
uv run scraper run --max-pages 1 --max-docs 3  # 试运行：抓 1 页列表、下载 3 篇
uv run scraper status                          # 查看抓取状态
```

以上没有带 `--data-dir`，数据写在模块自己的 `data/` 下，只适合本地试跑。
长期运行时用定时任务每 6 小时跑一轮增量，部署方法见爬虫 README 的「Linux 服务器部署」。
