import json
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from decimal import Decimal


def inspect_workbook(filename):
    """独立使用标准库核对行列、渠道/性别分布及三列合计。
    @param filename: 用户授权读取的源工作簿绝对路径。
    @return: 不含明细或标识符的统计字典。
    @throws: ZIP/XML无效或预期字段缺失时抛出异常。
    """
    ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(filename) as book:
        strings = ["".join(t.text or "" for t in item.findall(".//s:t", ns))
                   for item in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        rows = 0
        sums = {key: Decimal(0) for key in ["G", "AD", "AE"]}
        counts = {key: Counter() for key in ["C", "H"]}
        header = None
        # 单独遍历实际sheet2，避免与生产解析器共享表头、数值和聚合实现。
        with book.open("xl/worksheets/sheet2.xml") as stream:
            for _, element in ET.iterparse(stream, events=["end"]):
                if element.tag.rsplit("}", 1)[-1] != "row":
                    continue
                values = {}
                for cell in element:
                    value = cell.find("s:v", ns)
                    if value is None or value.text is None:
                        continue
                    text = strings[int(value.text)] if cell.attrib.get("t") == "s" else value.text
                    key = "".join(c for c in cell.attrib["r"] if c.isalpha())
                    values[key] = text
                if values:
                    if header is None:
                        header = values
                    else:
                        rows += 1
                        for key in sums:
                            sums[key] += Decimal(values[key])
                        for key in counts:
                            counts[key][values[key]] += 1
                element.clear()
    return {"rows": rows, "columns": len(header), "sums": {key: str(value) for key, value in sums.items()},
            "counts": {key: dict(value) for key, value in counts.items()}}


if __name__ == "__main__":
    print(json.dumps(inspect_workbook(sys.argv[1]), ensure_ascii=False))
