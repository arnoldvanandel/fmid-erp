#!/usr/bin/env python3
"""Snel ANBO-label (familie klassiek) naar Toshiba B-472 over COM.

Tekst gaat met de lettertypes van de printer (PC = Helvetica Medium,
PV = Helvetica Bold), streepjescode en lijnen als losse LC-lijnen en alleen de
tekening als raster. Een label is daardoor een paar kilobyte in plaats van
±240 KB.

Coördinaten in mm vanaf linksboven van het etiket, uitgemeten op 100×100 mm
ANBO-etiketten. LC/PC/PV werken in 0,1 mm vanaf ORIG.

Gebruik: toshiba-label.py --json label.json [--com COM5] [--baud 19200] [--copies 1]
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
from datetime import date
from pathlib import Path

import serial
from PIL import Image, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FOTO_MAP = ROOT / "public" / "labels" / "foto"

ORIG = 20  # 2 mm, gelijk aan toshiba-com-print.py
PITCH, MEDIA_W, MEDIA_H = "1050", "1000", "1000"

# Plaats van de hele inhoud (uitgemeten). Positief X = rechts, positief Y = omlaag.
OX = 4.0 - 11.6 - 0.3
OY = -2.2
ADRES_EXTRA_X = 9.5
# Waarden (type, artikelnummer, aantal) en de omschrijvingsregels.
KOLOM_EXTRA_X = 11.0

# Dunne tekst: printerletter Helvetica Medium (G), breedte 1×, hoogte 1,5×.
# Op 1× is de hoofdletter 1,6 mm (gemeten), dus hier ±2,4 mm hoog.
KLEIN_VERGROTING = "1,15"
KLEIN_MM = 1.6 * 1.5
KLEIN_BREED_MM = 1.6  # hoofdletterhoogte die bij de breedte hoort, voor centreren
# Vette tekst, hoofdletterhoogte in mm.
GROOT_MM = 3.0

# Streepjescode: breedte inclusief stille zones (10 modules per kant),
# zodat de streepjes zelf ±81 mm breed zijn.
BARCODE_MM = 81.0 * (198 / 178)

DENSITY = 7
# Grijswaarde (0–255) waaronder een pixel van de tekening zwart wordt; lager = fijnere lijnen.
TEKENING_DREMPEL = 120

# KLAS-raster uit temp3.xlsm (rijhoogtes in pt), zelfde als LabelVel.jsx.
Y = [0.0]
for _pt in (18, 19.5, 24, 6, 15.75, 15.75, 15.75, 18.75, 12.75, 12.75, 12.75, 12.75, 12.75, 12.75, 10.5, 27.75, 10.5):
    Y.append(Y[-1] + _pt * 25.4 / 72)

ADRES = "Loswal 5 4271 BA Dussen Tel: +31 (0)416-392233 Email: Info@fmid.nl"

PATROON = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
]


def laad_com_module():
    spec = importlib.util.spec_from_file_location("tcp", Path(__file__).parent / "toshiba-com-print.py")
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def esc(cmd: str) -> bytes:
    return b"\x1b" + cmd.encode("cp850", errors="replace") + b"\x0a\x00"


def d01(mm: float) -> int:
    """mm op het etiket → 0,1 mm-coördinaat voor de printer."""
    return max(0, min(9999, int(round(ORIG + mm * 10))))


def schoon(tekst) -> str:
    # LF/NUL en ; zouden het commando afbreken.
    return str(tekst or "").replace("\n", " ").replace("\x00", "").strip()


def arial(cap_mm: float, bold: bool = False):
    """Arial waarvan de hoofdletter ≈ cap_mm hoog is (8 px/mm), voor meten."""
    pad = Path("C:/Windows/Fonts") / ("arialbd.ttf" if bold else "arial.ttf")
    doel = cap_mm * 8
    size = max(4, int(doel))
    while True:
        f = ImageFont.truetype(str(pad), size)
        b = f.getbbox("H")
        if b[3] - b[1] >= doel or size > 200:
            return f
        size += 1


class Job:
    def __init__(self) -> None:
        self.delen: list[bytes] = []
        self.pc = 0
        self.pv = 0

    def lijn(self, x1: float, y1: float, x2: float, y2: float, dikte01: int) -> None:
        self.delen.append(esc(f"LC;{d01(x1):04d},{d01(y1):04d},{d01(x2):04d},{d01(y2):04d},0,{max(1, min(9, dikte01))}"))

    def tekst(self, x: float, top: float, tekst: str, *, extra_klein: bool = False) -> None:
        """Helvetica Medium (bitmap G); top = bovenkant hoofdletter in mm."""
        tekst = schoon(tekst)
        if not tekst:
            return
        mag = "1,1" if extra_klein else KLEIN_VERGROTING
        cap = 1.6 if extra_klein else KLEIN_MM
        basis = top + cap
        self.delen.append(esc(f"PC{self.pc:03d};{d01(x):04d},{d01(basis):04d},{mag},G,00,B={tekst}"))
        self.pc += 1

    def vet(self, x: float, top: float, tekst: str, cap_mm: float) -> None:
        """Helvetica Bold (outline B, proportioneel)."""
        tekst = schoon(tekst)
        if not tekst:
            return
        hoogte = int(round(cap_mm / 0.745 * 10))  # tekenhoogte ≈ em (gemeten: 0,72 gaf 3,1 i.p.v. 3,0 mm)
        basis = top + cap_mm
        self.delen.append(
            esc(f"PV{self.pv:02d};{d01(x):04d},{d01(basis):04d},{hoogte:04d},{hoogte:04d},B,00,B={tekst}")
        )
        self.pv += 1

    def bytes(self) -> bytes:
        return b"".join(self.delen)


def code128(tekst: str):
    codes = [104]
    for ch in tekst:
        v = ord(ch) - 32
        if not 0 <= v <= 95:
            raise ValueError(f"Teken niet in Code 128-B: {ch}")
        codes.append(v)
    som = codes[0] + sum(c * i for i, c in enumerate(codes[1:], start=1))
    codes += [som % 103, 106]
    modules = [(False, 1)] * 10
    for c in codes:
        modules += [(i % 2 == 0, int(w)) for i, w in enumerate(PATROON[c])]
    return modules + [(False, 1)] * 10


def streepjescode(job: Job, waarde: str, x0: float, top: float, breedte: float, hoogte: float) -> None:
    mods = code128(waarde)
    module = breedte / sum(w for _, w in mods)
    x = x0
    for zwart, w in mods:
        bw = w * module
        if zwart:
            # LC-dikte is max. 0,9 mm: brede streep in stroken tekenen.
            links, rest = x, bw
            while rest > 0.01:
                stuk = min(0.9, rest)
                mid = links + stuk / 2
                job.lijn(mid, top, mid, top + hoogte, int(round(stuk * 10)))
                links += stuk
                rest -= stuk
        x += bw


def tekening(job: Job, pad: Path, x0: float, top: float, breedte: float, hoogte: float) -> None:
    """Lijntekening op 0,1 mm als zo min mogelijk horizontale én verticale LC-stukken."""
    if not pad.exists():
        return
    import numpy as np

    kol, rij = int(round(breedte * 10)), int(round(hoogte * 10))
    img = Image.open(pad).convert("L").resize((kol, rij), Image.Resampling.LANCZOS)
    a = np.array(img) < TEKENING_DREMPEL
    ys, xs = np.nonzero(a)
    for y, x in zip(ys.tolist(), xs.tolist()):
        if not a[y, x]:
            continue
        xe = x
        while xe < kol and a[y, xe]:
            xe += 1
        ye = y
        while ye < rij and a[ye, x]:
            ye += 1
        if xe - x >= ye - y:
            t = 1
            while t < 9 and y + t < rij and a[y + t, x:xe].all():
                t += 1
            a[y : y + t, x:xe] = False
            ym = top + (y + t / 2) / 10
            job.lijn(x0 + x / 10, ym, x0 + xe / 10, ym, t)
        else:
            t = 1
            while t < 9 and x + t < kol and a[y:ye, x + t].all():
                t += 1
            a[y:ye, x : x + t] = False
            xm = x0 + (x + t / 2) / 10
            job.lijn(xm, top + y / 10, xm, top + ye / 10, t)


def bouw_klassiek(label: dict) -> bytes:
    job = Job()
    ox, oy = OX, OY

    job.tekst(ox + 1 + ADRES_EXTRA_X, Y[2] + oy, ADRES)

    for i, (naam, waarde) in enumerate(
        (("Type:", label.get("type")), ("Artikel nr.:", label.get("artNr")), ("Qty.:", label.get("aantal")))
    ):
        top = Y[4 + i] + 0.4 + oy
        job.vet(ox + 8, top, naam, GROOT_MM)
        job.vet(ox + 36 + KOLOM_EXTRA_X, top, waarde, GROOT_MM)

    foto = schoon(label.get("foto"))
    if foto and foto != "0":
        foto_top = Y[7] + 4.0
        tekening(job, FOTO_MAP / foto, ox + 10, foto_top + oy, 26.0, Y[13] + 0.9 - foto_top)

    # Batch: jaar-maand van de afdruk, klein links onder de tekening, boven de barcode.
    job.tekst(ox + 10, Y[13] + 1.0 + oy, f"BN {date.today().strftime('%y-%m')}", extra_klein=True)

    for i, sleutel in enumerate(("nl1", "nl2", "en1", "en2", "de1", "de2")):
        job.tekst(ox + 40 + KOLOM_EXTRA_X, Y[8 + i] + 0.3 + oy, label.get(sleutel))

    job.lijn(ox + 6, Y[14] + 1.6 + oy, ox + 90, Y[14] + 1.6 + oy, 2)
    barcode = schoon(label.get("barcode"))
    if barcode:
        streepjescode(job, barcode, ox + (92 - BARCODE_MM) / 2, Y[15] + 0.3 + oy, BARCODE_MM, Y[16] - Y[15] - 1.0)
    job.lijn(ox + 6, Y[16] + 3.4 + oy, ox + 90, Y[16] + 3.4 + oy, 2)
    if barcode:
        f = arial(KLEIN_BREED_MM)
        b = f.getbbox(barcode)
        breedte_mm = (b[2] - b[0]) / 8
        job.tekst(ox + 48 - breedte_mm / 2, Y[16] + 0.5 + oy, barcode)

    return job.bytes()


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--json", required=True, help="Bestand met het label (velden zoals in labelgegevens.json)")
    p.add_argument("--com", default="COM5")
    p.add_argument("--baud", type=int, default=19200)
    p.add_argument("--copies", type=int, default=1)
    p.add_argument("--density", type=int, default=DENSITY)
    args = p.parse_args()

    label = json.loads(Path(args.json).read_text(encoding="utf-8"))
    n = max(1, min(500, args.copies))
    dens = max(0, min(10, args.density))
    job = (
        esc(f"D{PITCH},{MEDIA_W},{MEDIA_H}")
        + esc(f"AY;+{dens:02d},0")
        + esc("C")
        + bouw_klassiek(label)
        + esc(f"XS;I,{n:04d},0002C3200")
    )

    com = laad_com_module()
    ser = serial.Serial(
        args.com, baudrate=args.baud, bytesize=8, parity="N", stopbits=1,
        timeout=1, write_timeout=120, rtscts=False, xonxoff=False, dsrdtr=False,
    )
    ser.dtr = True
    ser.rts = True
    time.sleep(0.15)
    t0 = time.perf_counter()
    try:
        com.schrijf_met_flow(ser, job)
        ser.flush()
        print(f"ok job={len(job)}B copies={n} baud={args.baud} send={time.perf_counter() - t0:.1f}s", flush=True)
    finally:
        ser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
