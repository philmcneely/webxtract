"""Prepare labeled WebMainBench pages for body.mjs without running an extractor."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

import fasttext
from lxml import html


def unmark(source):
    source = re.sub(r'<style id="cc-extraStyle".*?</style>', "", source, flags=re.S)
    source = re.sub(r"</?marked-(?:text|tail)\b[^>]*>", "", source)
    source = re.sub(
        r'\s(?:cc-select|data-anno-uid|cc-label|cc-type|data-cc-[\w-]+)="[^"]*"',
        "",
        source,
    )
    return re.sub(r"\bmark-selected\b", "", source)


def prepare(path, model, language):
    # Exclude publishers in the separate Chinese financial news evaluation.
    news = (
        "caijing.com.cn hexun.com eeo.com.cn nbd.com.cn people.com.cn "
        "qq.com sina.com.cn 163.com xinhuanet.com yicai.com"
    ).split()
    han = re.compile(r"[\u4e00-\u9fff]")
    with path.open(encoding="utf-8") as rows:
        for line in rows:
            page = json.loads(line)
            if language == "en":
                reference = page["groundtruth_content"]
                field = "markdown"
            else:
                host = urlsplit(page["url"]).hostname or ""
                if any(host == d or host.endswith("." + d) for d in news):
                    continue
                region = page["main_html"]
                if not region or not han.search(region):
                    continue
                root = html.fromstring(region)
                for node in root.xpath("//script|//style|//noscript|//template"):
                    node.drop_tree()
                reference = " ".join(" ".join(root.itertext()).split())
                if not han.search(reference):
                    continue
                field = "body"

            # Use the native binding to avoid converting probabilities to NumPy.
            prediction = model.f.predict(" ".join(reference.split()), 1, 0.0, "strict")
            if prediction and prediction[0][1] == "__label__" + language:
                yield {"url": page["url"], "html": unmark(page["html"]), field: reference}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("language", choices=["en", "zh"])
    parser.add_argument("corpus", type=Path)
    parser.add_argument("lid", help="Path to fastText lid.176.ftz")
    args = parser.parse_args()
    for row in prepare(args.corpus, fasttext.load_model(args.lid), args.language):
        print(json.dumps(row, ensure_ascii=False))
