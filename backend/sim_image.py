"""Procedural fixture image, never presented as a physical camera observation."""
import struct
import zlib

def demo_png():
    w,h=320,200
    rows=[]
    for y in range(h):
        row=bytearray([0])
        for x in range(w):
            border=x<8 or x>w-9 or y<8 or y>h-9
            grid=x%32==0 or y%20==0
            row.extend((235,174,79) if border else (65,95,110) if grid else (17+int(x/16),29+int(y/10),40))
        rows.append(bytes(row))
    def chunk(kind,data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(rows)))+chunk(b'IEND',b'')
