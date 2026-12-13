"""把爬虫归档的一篇文档转成入库用的文本：元数据头 + 正文段落。

正文有两种来源：正常归档里页面转成的 PDF；转换接口失败的老页面，爬虫改存了详情页快照
（page.html），从快照里取。
"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from bs4 import BeautifulSoup
from pypdf import PdfReader

from .config import BODY_SUFFIX

#: 兜底归档里详情页快照的文件名，以及页面上放正文内容的容器
PAGE_SNAPSHOT = "page.html"
CONTENT_SELECTOR = "#downloadContent"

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


def extract_page_html_text(doc_dir: Path) -> str:
    """从兜底归档的页面快照里取正文；没有快照或页面结构不符时返回空串。

    正文在 #downloadContent 里：标题一个 h1，其余按段落，一个块一行。
    """
    page = doc_dir / PAGE_SNAPSHOT
    if not page.is_file():
        return ""
    try:
        soup = BeautifulSoup(
            page.read_text(encoding="utf-8", errors="replace"), "html.parser"
        )
    except Exception:  # noqa: BLE001 - 单个文件解析失败不应中断整批入库
        return ""
    container = soup.select_one(CONTENT_SELECTOR)
    if container is None:
        return ""
    for tag in container.find_all(["script", "style"]):
        tag.decompose()
    blocks = []
    for tag in container.find_all(["h1", "p"]):
        # 标题里的 <br> 和段落里的 <FONT> 不该把文字隔开，所以不留空隙地拼
        text = "".join(tag.stripped_strings)
        if text:
            blocks.append(text)
    return "\n".join(blocks)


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
    """拼出入库文本；既没有正文 PDF、快照里也取不到正文时返回空串。"""
    if not row["dir_path"]:
        return ""
    doc_dir = files_dir / row["dir_path"]
    body = find_body_pdf(doc_dir)
    if body is not None:
        content = normalize_paragraphs(extract_pdf_text(body))
    else:
        content = extract_page_html_text(doc_dir)
    if not content:
        return ""
    header = (
        f"标题：{title_of(row)}",
        f"发文字号：{row['wenhao'] or '无'}",
        f"发布日期：{row['publish_date'] or '未知'}",
        f"来源：教育部政府门户网站 {row['url']}",
    )
    return "\n".join(header) + "\n\n" + content
