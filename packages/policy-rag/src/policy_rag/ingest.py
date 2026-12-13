"""命令行入口：把爬虫归档的公文正文入库到 LightRAG，并跟踪进度。

    policy-rag-ingest status               查看入库进度和服务状态
    policy-rag-ingest dry-run [--limit N]  只提取文本、打印统计，不联网
    policy-rag-ingest run [--limit N]      入库（只处理还没入过的文档）

入库文本 = 元数据头（标题、发文字号、发布日期、来源链接）+ 正文段落，
见 text.py。LightRAG 的文本入库接口没有结构化的元数据字段，所以元数据写在正文开头。
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

from . import __version__
from .config import Config, load_config
from .text import build_document_text

#: 入库失败后最多再试的次数
_MAX_ATTEMPTS = 6
#: 不再重试的本地状态
_SETTLED = ("submitted", "skipped_empty", "conflict")

_DONE_SQL = (
    "SELECT url, doc_id, title, publish_date, wenhao, dir_path FROM documents"
    " WHERE status = 'done' AND dir_path IS NOT NULL"
    " ORDER BY publish_date DESC, url"
)


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


# ------------------------------------------------------------------
# 爬虫的状态库与入库进度库
# ------------------------------------------------------------------


def open_scraper_db(db_path: Path) -> sqlite3.Connection:
    """只读打开爬虫的状态库。

    它是 WAL 模式：爬虫在运行时 WAL 的共享内存文件还在，可以直接只读打开；
    爬虫停下来之后这些文件会被清掉，只读打开会失败，这时没有并发写入，改用
    immutable 方式读。
    """
    uri = f"file:{db_path.as_posix()}?mode=ro"
    conn = None
    try:
        conn = sqlite3.connect(uri, uri=True, timeout=10)
        conn.execute("SELECT count(*) FROM documents").fetchone()
    except sqlite3.OperationalError:
        if conn is not None:
            conn.close()
        conn = sqlite3.connect(uri + "&immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def open_ingest_db(db_path: Path) -> sqlite3.Connection:
    """打开（必要时创建）入库进度库。"""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ingest (
            url         TEXT PRIMARY KEY,
            dir_path    TEXT NOT NULL,
            track_id    TEXT,
            status      TEXT NOT NULL,
            chars       INTEGER NOT NULL DEFAULT 0,
            error       TEXT,
            updated_at  TEXT NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def _settled_urls(conn: sqlite3.Connection) -> set[str]:
    placeholders = ",".join("?" for _ in _SETTLED)
    rows = conn.execute(
        f"SELECT url FROM ingest WHERE status IN ({placeholders})", _SETTLED
    )
    return {row[0] for row in rows}


def pending_docs(scraper: sqlite3.Connection, ingest: sqlite3.Connection, limit: int | None):
    """还没入库的文档，按发布日期从新到旧。"""
    settled = _settled_urls(ingest)
    picked = []
    for row in scraper.execute(_DONE_SQL):
        if row["url"] in settled:
            continue
        picked.append(row)
        if limit is not None and len(picked) >= limit:
            break
    return picked


# ------------------------------------------------------------------
# LightRAG 的 HTTP 接口
# ------------------------------------------------------------------


def _request(
    config: Config, path: str, body: dict | None = None, timeout: int = 120
) -> tuple[int, dict, float]:
    """调用 LightRAG 接口，返回 (状态码, 响应体, Retry-After 秒数)。"""
    request = urllib.request.Request(
        config.lightrag_url + path,
        data=json.dumps(body).encode() if body is not None else None,
        method="POST" if body is not None else "GET",
        headers={"X-API-Key": config.lightrag_api_key, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
            return response.status, (json.loads(raw) if raw else {}), 0.0
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = {"detail": raw[:300]}
        retry_after = exc.headers.get("Retry-After", "") if exc.headers else ""
        try:
            wait = float(retry_after)
        except ValueError:
            wait = 0.0
        return exc.code, payload, wait


def _detail(payload: dict) -> str:
    detail = payload.get("detail", payload) if isinstance(payload, dict) else payload
    return json.dumps(detail, ensure_ascii=False)[:300]


def submit(config: Config, text: str, file_source: str) -> tuple[str | None, str, str]:
    """提交一篇文本，返回 (track_id, 状态, 说明)。

    服务端队列满了会回 429 并带 Retry-After，按它等；临时性故障退避重试；
    同名来源冲突（409）和其它 4xx 不重试。
    """
    for attempt in range(1, _MAX_ATTEMPTS + 1):
        status, payload, retry_after = _request(
            config, "/documents/text", {"text": text, "file_source": file_source}
        )
        if status in (200, 201):
            track_id = payload.get("track_id") if isinstance(payload, dict) else None
            return (str(track_id) if track_id else None), "submitted", ""
        if status == 409:
            return None, "conflict", _detail(payload)
        if status == 429 or status >= 500:
            wait = retry_after or min(2**attempt * 5, 60)
            if attempt < _MAX_ATTEMPTS:
                time.sleep(wait)
                continue
        return None, "failed", f"HTTP {status} {_detail(payload)}"
    return None, "failed", "重试次数用尽"


# ------------------------------------------------------------------
# 子命令
# ------------------------------------------------------------------


def cmd_status(config: Config, ingest: sqlite3.Connection, scraper: sqlite3.Connection) -> int:
    print("=" * 56)
    print(f"爬虫数据目录：{config.scraper_data_dir}")
    print(f"LightRAG    ：{config.lightrag_url}")
    archived = scraper.execute(
        "SELECT count(*) FROM documents WHERE status = 'done' AND dir_path IS NOT NULL"
    ).fetchone()[0]
    print(f"爬虫已归档  ：{archived}")
    counts = dict(
        ingest.execute("SELECT status, count(*) FROM ingest GROUP BY status").fetchall()
    )
    submitted = counts.get("submitted", 0)
    print(
        f"入库进度    ：已提交 {submitted}，跳过（无正文）{counts.get('skipped_empty', 0)}，"
        f"来源冲突 {counts.get('conflict', 0)}，失败 {counts.get('failed', 0)}"
    )
    if archived > submitted:
        print(f"尚未入库    ：{archived - submitted}")
    if config.lightrag_api_key:
        for path, title in (
            ("/documents/pipeline_status", "服务端流水线"),
            ("/documents/status_counts", "服务端文档状态"),
        ):
            status, payload, _ = _request(config, path, timeout=30)
            print("-" * 56)
            print(f"{title}（HTTP {status}）")
            if status == 200 and isinstance(payload, dict):
                print(json.dumps(payload, ensure_ascii=False, indent=2)[:1800])
            else:
                print(_detail(payload))
    print("=" * 56)
    return 0


def cmd_dry_run(config: Config, ingest: sqlite3.Connection, scraper: sqlite3.Connection, limit: int | None, show: bool) -> int:
    docs = pending_docs(scraper, ingest, limit)
    if not docs:
        print("没有待入库的文档")
        return 0
    lengths: list[int] = []
    empty = 0
    for index, row in enumerate(docs, 1):
        text = build_document_text(row, config.files_dir)
        if not text:
            empty += 1
            continue
        lengths.append(len(text))
        if show and index == 1:
            print(f"===== 样例：{row['dir_path']} =====")
            print(text[:1500])
            print("===== （样例截断）=====\n")
    lengths.sort()
    print(f"待入库文档：{len(docs)} 篇；能提出正文 {len(lengths)} 篇，提不出 {empty} 篇")
    if lengths:
        middle = lengths[len(lengths) // 2]
        print(
            f"入库文本字数：中位数 {middle}，P90 {lengths[int(len(lengths) * 0.9)]}，"
            f"最大 {lengths[-1]}，合计 {sum(lengths):,}"
        )
    return 0


def cmd_run(config: Config, ingest: sqlite3.Connection, scraper: sqlite3.Connection, limit: int | None, interval: float) -> int:
    if not config.lightrag_api_key:
        print("缺少 LIGHTRAG_API_KEY：请在 .env 里填写后再入库", file=sys.stderr)
        return 2
    docs = pending_docs(scraper, ingest, limit)
    if not docs:
        print("没有待入库的文档")
        return 0
    print(f"待入库 {len(docs)} 篇，开始于 {_now()}")
    stats = {"submitted": 0, "skipped_empty": 0, "conflict": 0, "failed": 0}
    started = time.monotonic()
    try:
        for index, row in enumerate(docs, 1):
            text = build_document_text(row, config.files_dir)
            if not text:
                track_id, state, note = None, "skipped_empty", "正文提不出文字"
            else:
                track_id, state, note = submit(config, text, row["dir_path"])
            with ingest:
                ingest.execute(
                    "INSERT INTO ingest (url, dir_path, track_id, status, chars, error, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT(url) DO UPDATE SET track_id = excluded.track_id,"
                    " status = excluded.status, chars = excluded.chars, error = excluded.error,"
                    " updated_at = excluded.updated_at",
                    (row["url"], row["dir_path"], track_id, state, len(text), note or None, _now()),
                )
            stats[state] += 1
            if state == "failed":
                print(f"  失败 [{row['doc_id']}] {note}")
            if index % 20 == 0 or index == len(docs):
                elapsed = time.monotonic() - started
                print(
                    f"  {index}/{len(docs)}  已提交 {stats['submitted']}  跳过 {stats['skipped_empty']}"
                    f"  冲突 {stats['conflict']}  失败 {stats['failed']}  用时 {elapsed:.0f}s"
                )
            if state == "submitted" and interval > 0:
                time.sleep(interval)
    except KeyboardInterrupt:
        print("\n收到中断，进度已保存；重新运行同一命令即可接着入库")
        return 130
    print(
        f"结束：已提交 {stats['submitted']}，跳过 {stats['skipped_empty']}，"
        f"冲突 {stats['conflict']}，失败 {stats['failed']}，用时 {time.monotonic() - started:.0f}s"
    )
    print("服务端在后台处理，用 policy-rag-ingest status 查看处理进度")
    return 0 if stats["failed"] == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="policy-rag-ingest",
        description="把 policy-documents-scraper 归档的公文正文入库到 LightRAG",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    def add_limit(target: argparse.ArgumentParser) -> None:
        target.add_argument("--limit", type=int, default=None, help="最多处理 N 篇")

    add_limit(sub.add_parser("run", help="入库（只处理还没入过的文档）"))
    sub.choices["run"].add_argument(
        "--interval",
        type=float,
        default=3.0,
        help="相邻两次提交之间间隔的秒数（默认 3.0，让服务端的队列不至于排太长；0 = 不等）",
    )
    add_limit(sub.add_parser("dry-run", help="只提取文本、打印统计，不联网"))
    sub.choices["dry-run"].add_argument("--show", action="store_true", help="打印第一篇的入库文本")
    sub.add_parser("status", help="查看入库进度和服务状态")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    config = load_config()
    if not config.scraper_data_dir.is_dir():
        print(f"爬虫数据目录不存在：{config.scraper_data_dir}", file=sys.stderr)
        return 2
    scraper = open_scraper_db(config.scraper_data_dir / "state.db")
    try:
        ingest = open_ingest_db(config.ingest_db)
        try:
            if args.command == "status":
                return cmd_status(config, ingest, scraper)
            if args.command == "dry-run":
                return cmd_dry_run(config, ingest, scraper, args.limit, args.show)
            return cmd_run(config, ingest, scraper, args.limit, args.interval)
        finally:
            ingest.close()
    finally:
        scraper.close()


if __name__ == "__main__":
    sys.exit(main())
