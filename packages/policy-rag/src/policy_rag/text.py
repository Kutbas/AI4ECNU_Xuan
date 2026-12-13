"""把爬虫归档的一篇文档转成入库用的文本：元数据头 + 正文段落。"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from pypdf import PdfReader

from .config import BODY_SUFFIX

#: 行末出现这些符号，就认为这一行是段落的最后一行
_PARAGRAPH_END = re.compile(r"[。！？；：”」』）)]$")
#: 达到这个长度的行多半是排版折行，而不是段落结尾
_WRAPPED_LINE_MIN = 28


def find_body_pdf(doc_dir: Path) -> Path | None:
    """返回正文 PDF（页面转成的那个）；没有则返回 None。"""
    for path in sorted(doc_dir.iterdir()):
        if (
            path.is_file()
            and path.suffix.lower() == ".pdf"
            and path.name.endswith(BODY_SUFFIX)
        ):
            return path
    return None


def extract_pdf_text(path: Path) -> str:
    """提取 PDF 的文字；文件损坏或是没有文字层的扫描件时返回空串。"""
    try:
        reader = PdfReader(str(path))
        return "".join(page.extract_text() or "" for page in reader.pages)
    except Exception:  # noqa: BLE001 - 单个文件解析失败不应中断整批入库
        return ""


def normalize_paragraphs(raw: str) -> str:
    """把 PDF 提取出的换行还原成段落。

    页面转成的 PDF 里，排版折行和段落结尾都是单个换行。折行处的上一行通常占满整行、
    且不以句末标点结尾；按这个特征把它们拼回去，其余换行保留为段落分隔。
    """
    paragraphs: list[str] = []
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        previous = paragraphs[-1] if paragraphs else ""
        if (
            previous
            and len(previous) >= _WRAPPED_LINE_MIN
            and not _PARAGRAPH_END.search(previous)
        ):
            paragraphs[-1] += line
        else:
            paragraphs.append(line)
    return "\n".join(paragraphs)


def title_of(row: sqlite3.Row) -> str:
    """文档标题：优先取归档目录名里的详情页标题（列表页的标题会被截断）。"""
    dir_path = row["dir_path"] or ""
    if "_" in dir_path:
        return dir_path.split("_", 1)[1]
    return row["title"] or dir_path


def build_document_text(row: sqlite3.Row, files_dir: Path) -> str:
    """拼出入库文本；没有正文 PDF、或正文提不出文字时返回空串。"""
    if not row["dir_path"]:
        return ""
    body = find_body_pdf(files_dir / row["dir_path"])
    if body is None:
        return ""
    content = normalize_paragraphs(extract_pdf_text(body))
    if not content:
        return ""
    header = (
        f"标题：{title_of(row)}",
        f"发文字号：{row['wenhao'] or '无'}",
        f"发布日期：{row['publish_date'] or '未知'}",
        f"来源：教育部政府门户网站 {row['url']}",
    )
    return "\n".join(header) + "\n\n" + content
