# policy-rag

基于 [LightRAG](https://github.com/HKUDS/LightRAG) 的政策文件检索问答模块，
数据来自同仓的 [`policy-documents-scraper`](../policy-documents-scraper/)。

> **规划中，尚未实现。** 目前只预留了位置。

## 已定下的约定

- **输入**：爬虫的数据目录，通过环境变量 `SCRAPER_DATA_DIR` 指定（或者用一个软链接指过去），
  只读。可入库文档的判定、`documents` 表字段、归档目录的形态见
  [`docs/DATA_CONTRACT.md`](../../docs/DATA_CONTRACT.md)。
- **输出**：索引和入库进度放在本模块的数据目录，同样在仓库之外，不入库到 git。
- **环境**：独立的 uv 项目（自己的 `pyproject.toml` 和 `uv.lock`），不和爬虫共用虚拟环境——
  LightRAG 的依赖比爬虫重得多。
- **凭据**：模型和嵌入的 API Key 放本目录的 `.env`（已被忽略），仓库里只留 `.env.example`。

## 待定

- 用官方 Docker 镜像（`lightrag-server` + 向量库）还是当 Python 库用；
- LLM 和嵌入后端选哪家；
- 向量存储与图存储的选型。
