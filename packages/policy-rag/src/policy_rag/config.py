"""入库脚本的配置：从包目录的 .env 读取，已有的环境变量优先。"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import dotenv_values

#: packages/policy-rag
PACKAGE_DIR = Path(__file__).resolve().parents[2]

#: 爬虫给每篇文档转的正文 PDF 的文件名后缀
BODY_SUFFIX = "中华人民共和国教育部政府门户网站.pdf"

#: 爬虫数据目录的默认位置（本服务器上在移动硬盘）
DEFAULT_SCRAPER_DATA_DIR = "/mnt/toshiba2t/AI4ECNU_Xuan/policy-documents-scraper"


@dataclass(frozen=True)
class Config:
    """入库脚本需要的几项设置。"""

    scraper_data_dir: Path
    lightrag_url: str
    lightrag_api_key: str
    rag_data_dir: Path

    @property
    def files_dir(self) -> Path:
        """爬虫的归档根目录，每篇文档一个子目录。"""
        return self.scraper_data_dir / "files"

    @property
    def ingest_db(self) -> Path:
        """入库进度库，放在本模块自己的数据目录里。"""
        return self.rag_data_dir / "ingest_state.db"


def load_config() -> Config:
    """读取配置：先取 .env，再用已有的环境变量覆盖。"""
    values = {
        key: value
        for key, value in dotenv_values(PACKAGE_DIR / ".env").items()
        if value is not None
    }
    values.update(os.environ)
    return Config(
        scraper_data_dir=Path(
            values.get("SCRAPER_DATA_DIR") or DEFAULT_SCRAPER_DATA_DIR
        ),
        lightrag_url=(values.get("LIGHTRAG_URL") or "http://127.0.0.1:9621").rstrip(
            "/"
        ),
        lightrag_api_key=values.get("LIGHTRAG_API_KEY") or "",
        rag_data_dir=Path(values.get("RAG_DATA_DIR") or PACKAGE_DIR / "data"),
    )
