#!/usr/bin/env python3
"""PNG naar Toshiba B-472 over COM via TPCL-lijncommando's (LC).

SG (bitmap) geeft SG ERROR op deze B-472; LC werkt wel.
- Meerdere kopieën: LC-data één keer, XS met aantal (printer herhaalt uit buffer).
- Cache: dezelfde PNG wordt niet opnieuw omgezet.
- Lijnen met gelijke runs worden verticaal samengevoegd (minder data, sneller).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import serial

try:
    from PIL import Image
except ImportError:
    print("Pillow ontbreekt: pip install pillow", file=sys.stderr)
    sys.exit(1)

PITCH = "1050"
MEDIA_W = "1000"
MEDIA_H = "1000"
ORIG_X = 20
ORIG_Y = 20


def esc(cmd: str) -> bytes:
    return b"\x1b" + cmd.encode("ascii") + b"\x0a\x00"


def cache_map() -> Path:
    basis = Path.home() / "AppData" / "Local" / "FMID" / "toshiba-cache"
    basis.mkdir(parents=True, exist_ok=True)
    return basis


def schrijf_met_flow(ser: serial.Serial, data: bytes, chunk: int = 512) -> None:
    i = 0
    gepauzeerd = False
    # Brug 6↔20 zit vaak alleen op de printer-DB25: de PC ziet DSR dan altijd
    # False. Alleen op DSR wachten als die bij start al High is (volle kabel).
    wacht_op_dsr = bool(ser.dsr)
    while i < len(data):
        if ser.in_waiting:
            buf = ser.read(ser.in_waiting)
            if 0x13 in buf:
                gepauzeerd = True
            if 0x11 in buf:
                gepauzeerd = False
        if gepauzeerd or (wacht_op_dsr and not ser.dsr):
            time.sleep(0.02)
            continue
        n = min(chunk, len(data) - i)
        ser.write(data[i : i + n])
        i += n


def rij_runs(pix, rij: int, kolommen: int, drempel: int) -> tuple[tuple[int, int], ...]:
    runs = []
    x = 0
    while x < kolommen:
        while x < kolommen and pix[x, rij] >= drempel:
            x += 1
        if x >= kolommen:
            break
        x1 = x
        while x < kolommen and pix[x, rij] < drempel:
            x += 1
        runs.append((x1, x))
    return tuple(runs)


def png_naar_lc(
    png_pad: Path,
    breedte_mm: float,
    hoogte_mm: float,
    stap_01mm: int = 2,
    drempel: int = 160,
) -> list[str]:
    """PNG → LC. Identieke opeenvolgende rijen worden één dikkere lijn."""
    stap = max(1, min(9, int(stap_01mm)))
    w01 = max(10, int(round(breedte_mm * 10)))
    h01 = max(10, int(round(hoogte_mm * 10)))
    kolommen = w01
    rijen = max(1, (h01 + stap - 1) // stap)

    img = Image.open(png_pad).convert("L").resize((kolommen, rijen), Image.Resampling.LANCZOS)
    pix = img.load()
    alle = [rij_runs(pix, rij, kolommen, drempel) for rij in range(rijen)]

    cmds: list[str] = []
    i = 0
    while i < rijen:
        runs = alle[i]
        dikte = stap
        j = i + 1
        while j < rijen and alle[j] == runs and dikte + stap <= 9:
            dikte += stap
            j += 1
        y = ORIG_Y + i * stap + (dikte // 2)
        if y > 9999:
            break
        for x1, x2 in runs:
            sx = min(9999, ORIG_X + x1)
            ex = min(9999, ORIG_X + max(x1 + 1, x2))
            cmds.append(f"LC;{sx:04d},{y:04d},{ex:04d},{y:04d},0,{dikte}")
        i = j
    return cmds


def bouw_beeld(lc_cmds: list[str]) -> bytes:
    """Alles behalve XS — herbruikbaar bij cache + wisselend kopie-aantal."""
    delen = [
        esc(f"D{PITCH},{MEDIA_W},{MEDIA_H}"),
        esc("C"),
    ]
    for cmd in lc_cmds:
        delen.append(esc(cmd))
    return b"".join(delen)


def bouw_job(beeld: bytes, kopieen: int) -> bytes:
    n = max(1, min(500, kopieen))
    return beeld + esc(f"XS;I,{n:04d},0002C3200")


def cache_sleutel(png: bytes, breedte_mm: float, hoogte_mm: float, stap: int) -> str:
    h = hashlib.sha256()
    h.update(png)
    h.update(f"|{breedte_mm}|{hoogte_mm}|{stap}|v2".encode())
    return h.hexdigest()[:40]


def laad_of_bouw_beeld(
    png_pad: Path, breedte_mm: float, hoogte_mm: float, stap: int
) -> tuple[bytes, int, bool]:
    png = png_pad.read_bytes()
    sleutel = cache_sleutel(png, breedte_mm, hoogte_mm, stap)
    cache_bestand = cache_map() / f"{sleutel}.bin"
    meta = cache_map() / f"{sleutel}.json"
    if cache_bestand.exists():
        beeld = cache_bestand.read_bytes()
        aantal = json.loads(meta.read_text(encoding="utf-8")).get("lijnen", 0) if meta.exists() else 0
        return beeld, aantal, True

    cmds = png_naar_lc(png_pad, breedte_mm, hoogte_mm, stap_01mm=stap)
    beeld = bouw_beeld(cmds)
    cache_bestand.write_bytes(beeld)
    meta.write_text(json.dumps({"lijnen": len(cmds)}), encoding="utf-8")
    return beeld, len(cmds), False


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--com", default="COM5")
    p.add_argument("--png", required=True)
    p.add_argument("--copies", type=int, default=1)
    p.add_argument("--width-mm", type=float, default=96)
    p.add_argument("--height-mm", type=float, default=98)
    p.add_argument("--baud", type=int, default=9600, help="19200 als DIP SW2 beide ON (2× sneller)")
    p.add_argument("--stap", type=int, default=2, help="0,1 mm: 1=scherp/traag, 2=normaal, 3=snel/grover")
    args = p.parse_args()

    t0 = time.perf_counter()
    beeld, lijnen, uit_cache = laad_of_bouw_beeld(
        Path(args.png), args.width_mm, args.height_mm, args.stap
    )
    job = bouw_job(beeld, args.copies)
    print(
        f"lc-lijnen={lijnen} job={len(job)}B copies={args.copies} "
        f"cache={'ja' if uit_cache else 'nee'} baud={args.baud} "
        f"bouw={time.perf_counter()-t0:.2f}s",
        flush=True,
    )

    ser = serial.Serial(
        args.com,
        baudrate=args.baud,
        bytesize=8,
        parity="N",
        stopbits=1,
        timeout=1,
        write_timeout=120,
        rtscts=False,
        xonxoff=False,
        dsrdtr=False,
    )
    ser.dtr = True
    ser.rts = True
    time.sleep(0.15)
    t1 = time.perf_counter()
    try:
        schrijf_met_flow(ser, job)
        # Kopieën print de printer zelf; kort wachten op start
        time.sleep(0.3 + 0.4 * max(1, args.copies))
        print(
            f"ok send={time.perf_counter()-t1:.1f}s cts={ser.cts} dsr={ser.dsr} resp={ser.read(64)!r}",
            flush=True,
        )
    finally:
        ser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
