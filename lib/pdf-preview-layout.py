"""Optional native PDF layout reader. Original PDF is opened read-only.

Unlike OCR Markdown, ruled cell rectangles preserve merged-cell ownership.
Only return a page when every cell in its native grid can be accounted for.
Scanned pages, overlapping tables and ambiguous grids fall back to the index.
"""
import json
import sys

import pdfplumber


def table_block(table):
    # Coordinates originate from the actual PDF ruling lines, not model guesses.
    def key(value):
        return round(value, 3)

    xs = sorted({key(cell[i]) for cell in table.cells for i in (0, 2)})
    ys = sorted({key(cell[i]) for cell in table.cells for i in (1, 3)})
    width, height = len(xs) - 1, len(ys) - 1
    if not 1 <= width <= 30 or not 2 <= height <= 500:
        return None
    values = table.extract()
    rows = [[] for _ in range(height)]
    filled = set()
    nonempty = 0
    for row, texts in zip(table.rows, values):
        for bbox, value in zip(row.cells, texts):
            if bbox is None:
                continue
            x0, y0, x1, y1 = map(key, bbox)
            x, right, y, bottom = xs.index(x0), xs.index(x1), ys.index(y0), ys.index(y1)
            if x >= right or y >= bottom:
                return None
            space = {(i, j) for i in range(y, bottom) for j in range(x, right)}
            if filled.intersection(space):
                return None
            filled.update(space)
            text = str(value or '').strip()
            nonempty += bool(text)
            rows[y].append((x, {'text': text, 'rowspan': bottom-y, 'colspan': right-x}))
    if len(filled) != width * height or nonempty < 2:
        return None
    rows = [[cell for _, cell in sorted(row)] for row in rows]
    # Only mark a clearly labelled first row as a header, not a continuation
    # such as the D-grade row appearing on the following page.
    labels = ('分级', '类别', '等级', '名称', '成果', '分值', '标准', '项目', '金额', '比例', '序号', '时间', '部门', '内容', '单位', '条件')
    header = len(rows[0]) > 1 and sum(any(label in cell['text'] for label in labels) for cell in rows[0]) >= 2 and all(cell['rowspan'] == 1 for cell in rows[0])
    return {'type': 'table', 'rows': rows, 'widths': [round(xs[i+1]-xs[i], 3) for i in range(width)], 'header': header}


def page_blocks(page):
    tables = sorted(page.find_tables(), key=lambda table: (table.bbox[1], table.bbox[0]))
    if not tables or not page.chars:
        return None
    blocks = []
    left, start, right, end = page.bbox

    def band(top, bottom):
        if bottom-top > 0.5:
            text = page.crop((left, top, right, bottom)).extract_text() or ''
            if text.strip():
                blocks.append({'type': 'text', 'text': text.strip()})

    for table in tables:
        x0, top, x1, bottom = table.bbox
        if top < start-0.5 or bottom > end+0.5:
            return None
        block = table_block(table)
        if block is None:
            return None
        # A side-by-side paragraph would be lost if we replaced the vertical
        # region with a table only. In that case keep the ordinary evidence.
        for char in page.chars:
            cx = (char['x0']+char['x1'])/2
            cy = (char['top']+char['bottom'])/2
            if top+1 < cy < bottom-1 and not x0-1 <= cx <= x1+1 and char.get('text', '').strip():
                return None
        band(start, top)
        blocks.append(block)
        start = bottom
    band(start, end)
    return blocks


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    filename, requested = sys.argv[1:3]
    wanted = set(json.loads(requested))
    result = []
    with pdfplumber.open(filename) as pdf:
        for number in sorted(wanted):
            if not isinstance(number, int) or not 1 <= number <= len(pdf.pages):
                continue
            page = pdf.pages[number-1]
            try:
                blocks = page_blocks(page)
                if blocks:
                    result.append({'page': number, 'blocks': blocks})
            except Exception:
                # A single irregular page must not invalidate other pages.
                continue
            finally:
                page.close()
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
