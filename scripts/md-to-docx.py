#!/usr/bin/env python3
"""Turn one brief's markdown into a Word document.

    md-to-docx.py <input.md> <output.docx> [document title]

This exists so Anthony can read Sunday's briefs in the Google Drive app on his
phone. The markdown in digests/ stays the committed source of truth; this is a
generated copy and is safe to delete and regenerate at any time.

python-docx 1.2.0 is installed on this Mac and pandoc is not (see the
docx-reports skill), so the markdown subset the briefs actually use is handled
here by hand: headings, bullets, bold, italic, inline links, horizontal rules.
Anything it does not recognise is written through as plain text rather than
dropped — a brief losing a sentence to a formatting quirk would be worse than a
stray asterisk.
"""
import re
import sys

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.shared import Pt, RGBColor

# **bold** | *italic* or _italic_ | `code` | [text](url)
# Underscore emphasis needs a non-word character (or line edge) on both outer
# sides, so identifiers such as CLAUDE_CODE_OAUTH_TOKEN keep their underscores.
INLINE = re.compile(
    r"(\*\*.+?\*\*|(?<!\*)\*[^*\n]+?\*(?!\*)|(?<!\w)_[^_\n]+?_(?!\w)|`[^`\n]+?`|\[[^\]\n]+?\]\([^)\s]+?\))"
)
LINK = re.compile(r"^\[([^\]]+)\]\(([^)\s]+)\)$")
# A line is italic as a whole only when it is one *...* span with no other asterisk inside.
WHOLLY_ITALIC = re.compile(r"^\*([^*\n]+)\*$")


def is_wholly_italic(line):
    """True for '*text*' but not for '*Note:* see *this*'."""
    return WHOLLY_ITALIC.match(line) is not None


def add_hyperlink(paragraph, text, url):
    """python-docx has no hyperlink API; this is the documented oxml route."""
    part = paragraph.part
    r_id = part.relate_to(
        url,
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
        is_external=True,
    )
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    props = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "1155CC")
    props.append(color)
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    props.append(underline)
    run.append(props)
    text_el = OxmlElement("w:t")
    text_el.text = text
    run.append(text_el)
    link.append(run)
    paragraph._p.append(link)


def write_inline(paragraph, text, *, italic=False):
    """Split one line into runs, honouring the inline markdown the briefs use."""
    for piece in INLINE.split(text):
        if not piece:
            continue
        link = LINK.match(piece)
        if link:
            add_hyperlink(paragraph, link.group(1), link.group(2))
            continue
        if piece.startswith("**") and piece.endswith("**") and len(piece) > 4:
            run = paragraph.add_run(piece[2:-2])
            run.bold = True
        elif piece.startswith("`") and piece.endswith("`") and len(piece) > 2:
            run = paragraph.add_run(piece[1:-1])
            run.font.name = "Menlo"
            run.font.size = Pt(10)
        elif (
            (piece.startswith("*") and piece.endswith("*"))
            or (piece.startswith("_") and piece.endswith("_"))
        ) and len(piece) > 2:
            run = paragraph.add_run(piece[1:-1])
            run.italic = True
        else:
            run = paragraph.add_run(piece)
        if italic:
            run.italic = True


def build(markdown, out_path, title):
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.paragraph_format.space_after = Pt(8)

    lines = markdown.split("\n")
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        i += 1

        if not line.strip():
            continue

        if line.strip() in ("---", "***", "___"):
            rule = doc.add_paragraph()
            rule.alignment = WD_ALIGN_PARAGRAPH.CENTER
            run = rule.add_run("• • •")
            run.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
            continue

        heading = re.match(r"^(#{1,6})\s+(.*)$", line)
        if heading:
            level = len(heading.group(1))
            para = doc.add_heading("", level=min(level, 4))
            write_inline(para, heading.group(2))
            continue

        bullet = re.match(r"^\s*([-*+]|\d+\.)\s+(.*)$", line)
        if bullet:
            style = "List Number" if bullet.group(1).endswith(".") else "List Bullet"
            para = doc.add_paragraph(style=style)
            write_inline(para, bullet.group(2))
            # An indented continuation line belongs to the bullet above it.
            while i < len(lines) and re.match(r"^\s{2,}\S", lines[i]) and not re.match(r"^\s*([-*+]|\d+\.)\s", lines[i]):
                para.add_run(" ")
                write_inline(para, lines[i].strip())
                i += 1
            continue

        para = doc.add_paragraph()
        wholly_italic = is_wholly_italic(line)
        write_inline(para, line[1:-1] if wholly_italic else line, italic=wholly_italic)

    doc.core_properties.title = title
    doc.save(out_path)


def main(argv):
    if len(argv) < 3:
        sys.stderr.write("usage: md-to-docx.py <input.md> <output.docx> [title]\n")
        return 2
    with open(argv[1], "r", encoding="utf-8") as handle:
        markdown = handle.read()
    build(markdown, argv[2], argv[3] if len(argv) > 3 else "Docs Scout")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
