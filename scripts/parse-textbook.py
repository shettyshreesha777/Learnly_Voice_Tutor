import json
import math
import sys
from contextlib import closing
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image
from mineru.parser import parse
from mineru.parser.writer import FileBasedDataWriter


def has_page_text(page):
    with closing(page.get_textpage()) as text:
        return any(char.isalnum() for char in text.get_text_bounded())


def crop_pdf_figure(document, page_index, bbox):
    if not isinstance(bbox, list) or len(bbox) != 4:
        return None
    if not all(isinstance(value, (float, int)) and math.isfinite(value) for value in bbox):
        return None
    left, top, right, bottom = bbox
    if not (0 <= left < right <= 1 and 0 <= top < bottom <= 1):
        return None
    with closing(document[page_index]) as page:
        width, height = page.get_size()
        margin = 0.025
        crop = (
            max(0, left - margin) * width,
            max(0, 1 - bottom - margin) * height,
            max(0, 1 - right - margin) * width,
            max(0, top - margin) * height,
        )
        with closing(page.render(scale=2.5, crop=crop)) as bitmap:
            return bitmap.to_pil().copy()


def figure_asset(block, output):
    image_source = block.get("image_source")
    if not isinstance(image_source, str):
        return None
    asset = (output / image_source).resolve()
    if not asset.is_relative_to(output) or not asset.is_file():
        return None
    with Image.open(asset) as image:
        return image.copy()


def block_text(block):
    # Structured content retains equations and table structure as text.
    content = block.get("content")
    pieces = [content] if isinstance(content, str) else []
    for field in ("captions", "footnotes"):
        for item in block.get(field) or []:
            caption = item.get("content") if isinstance(item, dict) else item
            if isinstance(caption, str):
                pieces.append(caption)
    return "\n".join(piece.strip() for piece in pieces if piece.strip())


def collect_passages(result, output, document):
    result.save(FileBasedDataWriter(str(output)))
    structured = json.loads((output / "structured_content.json").read_text(encoding="utf-8"))
    passages = []
    heading = ""
    figure_count = 0
    missing_figures = 0
    for page in structured["pages"]:
        page_index = page["page_idx"]
        page_number = page_index + 1 if document is not None else None
        previous_paragraph = None
        for block in page["blocks"]:
            kind = block["type"]
            if kind in {"page_header", "page_footer", "page_number", "header", "footer", "page_footnote"}:
                continue
            text = block_text(block)
            figures = []
            if kind in {"image", "chart"}:
                figure = crop_pdf_figure(document, page_index, block.get("bbox")) if document is not None else None
                if figure is None:
                    figure = figure_asset(block, output)
                if figure is None:
                    missing_figures += 1
                else:
                    figure_count += 1
                    name = f"figure-{figure_count}.webp"
                    if figure.mode not in ("RGB", "RGBA"):
                        figure = figure.convert("RGB")
                    figure.save(output / name, "WEBP", lossless=True)
                    figures.append(name)
            if kind in {"doc_title", "paragraph_title", "title"} and text:
                heading = text
            if figures and previous_paragraph is not None:
                previous_paragraph["figures"].extend(figures)
            if text or (figures and previous_paragraph is None):
                passage = {
                    "page": page_number,
                    "heading": heading,
                    "kind": kind,
                    "text": text,
                    "figures": [] if previous_paragraph is not None else figures,
                }
                passages.append(passage)
                if kind in {"text", "list"}:
                    previous_paragraph = passage
                elif kind not in {"image", "chart"}:
                    previous_paragraph = None
    return passages, missing_figures


def convert(source, output):
    is_pdf = source.suffix == ".pdf"
    empty_pages = 0
    document = pdfium.PdfDocument(source) if is_pdf else None
    try:
        if document is not None:
            for index in range(len(document)):
                with closing(document[index]) as page:
                    empty_pages += not has_page_text(page)
            if empty_pages == len(document):
                return {"error": "This PDF has no selectable text. Upload a text-based PDF or a DOCX."}
        options = {"tier": "basic", "ocr_mode": "txt"} if is_pdf else {"tier": "flash"}
        result = parse(str(source), **options)
        passages, missing_figures = collect_passages(result, output, document)
        if not any(passage["text"] for passage in passages):
            return {"error": "MinerU found no searchable textbook text."}
        warnings = []
        if empty_pages:
            warnings.append(f"{empty_pages} PDF page(s) have no selectable text. Check those pages before publishing.")
        if missing_figures:
            warnings.append(f"{missing_figures} detected figure(s) could not be saved. Check the textbook before publishing.")
        return {"passages": passages, "message": " ".join(warnings) or None, "missing_figures": missing_figures}
    finally:
        if document is not None:
            document.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        sys.exit(0)
    source, output = (Path(value).resolve() for value in sys.argv[1:])
    (output / "learnly-result.json").write_text(
        json.dumps(convert(source, output), ensure_ascii=False), encoding="utf-8"
    )
