"""Copy only the frozen article, title and date forests, then install four new trees."""

import struct, sys
from pathlib import Path


def checkpoint(body, author, cut=0.49, byline=0.50):
    data = Path("../v2-tiny-v7/tiny.bin").read_bytes()
    off = 16

    def visit():
        nonlocal off
        mark = struct.unpack_from("<H", data, off)[0]
        off += 2
        if mark < 32768:
            off += 2
            visit()
            visit()

    for _ in range(3):
        n = struct.unpack_from("<H", data, off + 4)[0]
        off += 6
        for i in range(n):
            visit()
    out = bytearray(data[:off])
    struct.pack_into("<f", out, 4, cut)
    struct.pack_into("<f", out, 12, byline)
    for name in [body, author + "rank", author + "rerank", author + "presence"]:
        out.extend(Path("fit/" + name + ".bin").read_bytes())
    Path("tiny.bin").write_bytes(out)


if __name__ == "__main__":
    checkpoint(*sys.argv[1:3], *map(float, sys.argv[3:]))
