#!/usr/bin/env python3
"""Zet één of meer artikelen uit Axapta over naar FMID ERP.

Leest het artikel uit INVENTTABLE, INVENTTABLEMODULE en INVENTITEMBARCODE
(alleen SELECT) en maakt het aan in de collectie `artikelen`, of werkt het bij
als het artikelnummer al bestaat. Bij bijwerken blijft staan wat alleen in FMID
wordt ingevuld (klantkoppeling, labels, staffels, minimumvoorraad, afmetingen,
Bonfix-nummer, …). Is een prijs, gewicht of levertijd in Axapta leeg terwijl
FMID er wel een heeft, dan blijft de FMID-waarde staan.

Gebruik op een Windows-pc in het netwerk van FMID (vanuit de hoofdmap van de repo):

    python koppeling/artikel_overzetten.py DUT102515            # overzetten
    python koppeling/artikel_overzetten.py DUT102515 A10612     # meerdere
    python koppeling/artikel_overzetten.py DUT102515 --proef    # alleen tonen

Nodig (eenmalig), gelijk aan leverancier_overzetten.py:
  - pip install pyodbc
  - koppeling/.env met de SQL-login (zie .env.example) en AX_SQL_DRIVER=SQL Server
  - ingelogd met `npx firebase login` (zelfde account als voor het deployen)

Voorraad en tekeningen komen via de gewone sync (axapta_sync.py); een nieuw
artikel telt daar mee na de nachtrun of na `axapta_sync.py --volledig`.
"""
from __future__ import annotations

import re
import sys
from datetime import datetime

import axapta_sync as ax
from leverancier_overzetten import BASIS, PROJECT, firestore

# Enums uit Axapta 3.0 (zie ook migratie/axapta-artikelen.py).
ARTIKELTYPE = {0: 'Artikel', 1: 'Stuklijst', 2: 'Dienst'}
MODULE = {0: 'voorraad', 1: 'inkoop', 2: 'verkoop'}
EENHEID = {'stuks': 'Stuks', 'kg': 'Kg', 'm': 'Meter', 'l': 'Liter', 'm2': 'm²', 'doos': 'Doos'}
BTW = {'hoog': 'Hoog', 'laag': 'Laag'}

# Velden waarbij een lege Axapta-waarde (0 / leeg) een FMID-waarde niet overschrijft.
ALLEEN_ALS_GEVULD = (
    'inkoopprijs', 'verkoopprijs', 'kostprijs', 'levertijd', 'gewicht', 'hoofdleverancier',
    'artikelgroep', 'zoeknaam', 'stuksPerDoos', 'stuksPerZak',
)
# Prijshoeveelheid en -datum horen bij hun prijs.
HOORT_BIJ = {
    'inkoopprijsHoeveelheid': 'inkoopprijs', 'inkoopprijsDatum': 'inkoopprijs',
    'verkoopprijsHoeveelheid': 'verkoopprijs', 'verkoopprijsDatum': 'verkoopprijs',
    'kostprijsHoeveelheid': 'kostprijs',
}


# --- Zoektermen, gelijk aan zoekTermen() in src/lib/artikelZoeken.js --------

MAX_TERM = 20
_SCHEIDING = re.compile(r"[\s,;:()/\\+*\"'\[\]{}]+|(?<=\D)\.|\.(?=\D)")


def woorden(waarde):
    uit = []
    for w in _SCHEIDING.split(str(waarde or '').lower()):
        uit += [w, *w.split('-')]
    return [w.strip() for w in uit if w.strip()]


def zoek_termen(artikel):
    termen = []
    gezien = set()

    def voeg_toe(woord):
        w = woord[:MAX_TERM]
        for i in range(1, len(w) + 1):
            if w[:i] not in gezien:
                gezien.add(w[:i])
                termen.append(w[:i])

    voeg_toe(str(artikel.get('artikelnummer') or '').lower().strip())
    labeltekst = []
    for label in artikel.get('labels') or []:
        if isinstance(label, dict):
            labeltekst += [label.get(k) for k in ('artNr', 'id', 'barcode', 'type', 'nl1')]
    bronnen = [artikel.get(k) for k in (
        'artikelnummer', 'naam', 'zoeknaam', 'barcode', 'barcodeDoos', 'barcodeZak', 'klantArtikelnummer',
    )] + labeltekst
    for bron in bronnen:
        for w in woorden(bron):
            voeg_toe(w)
    # Losse barcodes (handmatig of Bonfix) blijven vindbaar, zoals in de sync.
    for code in artikel.get('barcodeCodes') or []:
        laag = str(code).lower().strip()
        if laag and laag not in gezien:
            gezien.add(laag)
            termen.append(laag)
    return termen


# --- Firestore --------------------------------------------------------------

def zoek_artikel(nummer):
    """Bestaande artikel(en) met dit nummer: lijst van (doc_id, velden)."""
    antwoord = firestore('POST', f'{BASIS}:runQuery', {
        'structuredQuery': {
            'from': [{'collectionId': 'artikelen'}],
            'where': {'fieldFilter': {
                'field': {'fieldPath': 'artikelnummer'}, 'op': 'EQUAL', 'value': {'stringValue': nummer},
            }},
            'limit': 5,
        }
    })
    return [
        (item['document']['name'].rsplit('/', 1)[-1], ax.velden_van(item['document'].get('fields')))
        for item in antwoord if item.get('document')
    ]


# --- Axapta ----------------------------------------------------------------

def getal(waarde, standaard=0.0):
    try:
        g = float(waarde) if waarde not in (None, '') else standaard
    except (TypeError, ValueError):
        return standaard
    return int(g) if g == int(g) else g


def datum(waarde):
    if isinstance(waarde, datetime) and waarde.year >= 1950:
        return waarde.strftime('%Y-%m-%d')
    return ''


def ja(waarde):
    return str(waarde).strip() not in ('', '0', 'None', 'Nee')


def lees_artikel(conn, bedrijf, nummer):
    cursor = conn.cursor()
    cursor.execute(
        'SELECT * FROM INVENTTABLE WHERE LTRIM(RTRIM(DATAAREAID)) = ? AND LTRIM(RTRIM(ITEMID)) = ?',
        (bedrijf, nummer),
    )
    gevonden = ax.rijen(cursor)
    if not gevonden:
        return None
    artikel = {k.upper(): v for k, v in gevonden[0].items()}

    cursor.execute(
        'SELECT * FROM INVENTTABLEMODULE WHERE LTRIM(RTRIM(DATAAREAID)) = ? AND LTRIM(RTRIM(ITEMID)) = ?',
        (bedrijf, nummer),
    )
    modules = {}
    for rij in ax.rijen(cursor):
        rij = {k.upper(): v for k, v in rij.items()}
        soort = MODULE.get(int(rij.get('MODULETYPE') or 0))
        if soort:
            modules[soort] = rij

    cursor.execute(
        """
        SELECT LTRIM(RTRIM(BARCODESETUPID)) AS soort, LTRIM(RTRIM(ITEMBARCODE)) AS code, QTY AS aantal
        FROM INVENTITEMBARCODE
        WHERE LTRIM(RTRIM(DATAAREAID)) = ? AND LTRIM(RTRIM(ITEMID)) = ?
          AND ITEMBARCODE IS NOT NULL AND LTRIM(RTRIM(ITEMBARCODE)) <> ''
        """,
        (bedrijf, nummer),
    )
    barcodes = {'doos': '', 'zak': '', 'stuksPerDoos': None, 'stuksPerZak': None}
    for rij in ax.rijen(cursor):
        soort = ax.tekst(rij['soort']).upper()
        if soort not in ('DOOS', 'ZAK'):
            continue
        veld = soort.lower()
        if not barcodes[veld]:
            barcodes[veld] = ax.tekst(rij['code'])
        aantal = getal(rij['aantal'])
        sleutel = 'stuksPerDoos' if soort == 'DOOS' else 'stuksPerZak'
        if aantal > 0 and barcodes[sleutel] is None:
            barcodes[sleutel] = aantal
    return artikel, modules, barcodes


def naar_fmid(artikel, modules, barcodes):
    voorraad, inkoop, verkoop = (modules.get(s) or {} for s in ('voorraad', 'inkoop', 'verkoop'))

    eenheid_axapta = ax.tekst(voorraad.get('UNITID') or inkoop.get('UNITID') or 'Stuks')
    eenheid = EENHEID.get(eenheid_axapta.lower(), eenheid_axapta or 'Stuks')
    btw = ax.tekst(voorraad.get('TAXITEMGROUPID') or inkoop.get('TAXITEMGROUPID')).lower()
    nummer = ax.tekst(artikel.get('ITEMID'))

    data = {
        'artikelnummer': nummer,
        'naam': ax.tekst(artikel.get('ITEMNAME')) or nummer,
        'zoeknaam': ax.tekst(artikel.get('NAMEALIAS')),
        'artikeltype': ARTIKELTYPE.get(int(artikel.get('ITEMTYPE') or 0), 'Artikel'),
        'artikelgroep': ax.tekst(artikel.get('ITEMGROUPID')),
        'hoofdleverancier': ax.tekst(artikel.get('PRIMARYVENDORID')),
        'eenheid': eenheid,
        'inkoopprijs': getal(inkoop.get('PRICE')),
        'inkoopprijsHoeveelheid': getal(inkoop.get('PRICEUNIT'), 1) or 1,
        'inkoopprijsDatum': datum(inkoop.get('PRICEDATE')) if getal(inkoop.get('PRICE')) else '',
        'verkoopprijs': getal(verkoop.get('PRICE')),
        'verkoopprijsHoeveelheid': getal(verkoop.get('PRICEUNIT'), 1) or 1,
        'verkoopprijsDatum': datum(verkoop.get('PRICEDATE')) if getal(verkoop.get('PRICE')) else '',
        'kostprijs': getal(voorraad.get('PRICE')),
        'kostprijsHoeveelheid': getal(voorraad.get('PRICEUNIT'), 1) or 1,
        'btwGroep': BTW.get(btw, 'Hoog'),
        'levertijd': getal(inkoop.get('DELIVERYTIME')),
        'geblokkeerd': ja(voorraad.get('BLOCKED')),
        'inkoopGeblokkeerd': ja(inkoop.get('BLOCKED')),
        'verkoopGeblokkeerd': ja(verkoop.get('BLOCKED')),
        'gewicht': getal(artikel.get('NETWEIGHT')) or None,
        'axaptaRecId': int(artikel.get('RECID') or 0) or None,
    }
    # Barcodes alleen meenemen als Axapta ze heeft; anders blijven die van FMID staan.
    if barcodes['doos'] or barcodes['zak']:
        data.update(ax.barcode_payload(barcodes))
    return data


def leeg(waarde):
    return waarde in (None, '', 0, [])


# --- Overzetten -------------------------------------------------------------

def zet_over(conn, bedrijf, nummer, proef):
    gelezen = lees_artikel(conn, bedrijf, nummer)
    if not gelezen:
        print(f'{nummer}: niet gevonden in Axapta (bedrijf {bedrijf}).')
        return False
    data = naar_fmid(*gelezen)
    bestaand = zoek_artikel(data['artikelnummer'])
    if len(bestaand) > 1:
        print(f'{nummer}: staat {len(bestaand)} keer in FMID ERP. Ruim eerst de dubbele op; niets gewijzigd.')
        return False

    print(f'\n{data["artikelnummer"]} - {data["naam"]}')
    if bestaand:
        doc_id, oud = bestaand[0]
        bewaard = {
            k for k in ALLEEN_ALS_GEVULD if leeg(data.get(k)) and not leeg(oud.get(k))
        }
        bewaard |= {k for k, prijs in HOORT_BIJ.items() if prijs in bewaard}
        schrijf = {k: v for k, v in data.items() if k not in bewaard}
        schrijf['zoek'] = zoek_termen({**oud, **schrijf})
        # Een ontbrekend veld en een lege waarde gelden als gelijk.
        wijzigingen = {
            k: v for k, v in schrijf.items()
            if oud.get(k) != v and not (k not in oud and v in (None, ''))
        }
        if not wijzigingen:
            print('  Staat al in FMID ERP en is gelijk aan Axapta.')
            return True
        print('  Bestaat al in FMID ERP; wordt bijgewerkt:')
        for k, v in wijzigingen.items():
            if k != 'zoek':
                print(f'    {k}: {oud.get(k)!r} -> {v!r}')
        for k in sorted(bewaard):
            print(f'    {k}: leeg in Axapta, FMID-waarde {oud.get(k)!r} blijft staan')
        masker = list(wijzigingen)
    else:
        doc_id = None
        schrijf = {
            'barcodeDoos': '', 'barcodeZak': '', 'barcode': '', 'barcodeCodes': [],
            'inkoopkorting': 0, 'verkoopkorting': 0, 'minVoorraad': 0,
            'hoogte': None, 'breedte': None, 'diepte': None,
            **data,
        }
        schrijf['zoek'] = zoek_termen(schrijf)
        print('  Nieuw in FMID ERP:')
        for k, v in data.items():
            print(f'    {k}: {v!r}')

    if proef:
        print('  (proef: niets geschreven)')
        return True

    velden = {k: ax.naar_veld(v) for k, v in schrijf.items()}
    if doc_id:
        firestore('POST', f'{BASIS}:commit', {'writes': [{
            'update': {'name': f'projects/{PROJECT}/databases/(default)/documents/artikelen/{doc_id}',
                       'fields': {k: velden[k] for k in masker}},
            'updateMask': {'fieldPaths': masker},
        }]})
        print('  Bijgewerkt.')
    else:
        velden['createdAt'] = {'timestampValue': datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ')}
        nieuw = firestore('POST', f'{BASIS}/artikelen', {'fields': velden})
        print(f'  Aangemaakt ({nieuw["name"].rsplit("/", 1)[-1]}).')
    return True


def main():
    argumenten = sys.argv[1:]
    proef = '--proef' in argumenten
    nummers = [a.strip() for a in argumenten if not a.startswith('--') and a.strip()]
    if not nummers:
        nummers = [n.strip() for n in input('Artikelnummer(s) in Axapta: ').replace(',', ' ').split() if n.strip()]
    if not nummers:
        raise SystemExit('Geen artikelnummer opgegeven.')

    ax.laad_env()
    bedrijf = ax.vereist('AX_DATAAREAID')
    conn = ax.verbind()
    try:
        gelukt = [zet_over(conn, bedrijf, nummer, proef) for nummer in nummers]
    finally:
        conn.close()
    if not all(gelukt):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
