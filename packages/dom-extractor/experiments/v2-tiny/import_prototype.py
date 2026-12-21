"""Repack the prior prototype's trees into the smaller split format."""

import struct
import sys
from pathlib import Path

src = Path(sys.argv[1]).read_bytes()
pos = 0


def read(fmt):
    global pos
    value = struct.unpack_from("<" + fmt, src, pos)[0]
    pos += struct.calcsize("<" + fmt)
    return value


def node(b):
    f = read("H")
    if f >= 32768:
        b.extend(struct.pack("<H", f))
        return
    u = read("I") >> 10
    b.extend(struct.pack("<HH", f | ((u >> 16) << 9), u & 65535))
    node(b)
    node(b)


parts = {}
for name in ("article", "title", "date", "a", "b", "body"):
    assert read("B") == 0
    bias, n = read("f"), read("H")
    b = bytearray(struct.pack("<fH", bias, n))
    for _ in range(n):
        node(b)
    parts[name] = b
assert pos == len(src)
Path(".work/prototype.bin").write_bytes(
    struct.pack("<ffff", 0.5, 0.55, 0.74, 0.55)
    + b"".join(parts[k] for k in ("article", "title", "date", "body", "a", "b"))
)
