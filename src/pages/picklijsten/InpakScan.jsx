import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { formatDateTime, formatNumber } from '../../lib/format'
import { haalArtikelOpBarcode, haalArtikelOpNummer } from '../../lib/artikelZoeken'
import { maakInpaklijst } from '../../lib/picklijst'
import { leesAantal, schrijfInpakrapportLokaal, slaInpakrapportOp } from '../../lib/inpakrapport'
import {
  VERPAKKINGEN,
  beoordeelScan,
  bewaarRegistratie,
  bouwScanInpakrapport,
  doosMarge,
  doosVerwachtKg,
  ingepaktVan,
  leesScanVoortgang,
  scanArtikel,
  schrijfScanVoortgang,
  slaStukgewichtOp,
  startRegistratie,
  stukgewichtUitWeging,
  stuksVoorVerpakking,
  verpakkingVanCode,
  verwachtScanKg,
  wisScanVoortgang,
} from '../../lib/inpakScan'
import { omdoosVanMateriaal, useVerpakkingsmateriaal } from '../../lib/verpakkingsmateriaal'
import { rangerOndersteund, useRanger } from '../../lib/useRanger'
import { toonMeting } from '../../lib/rangerLezen'
import '../montage/montage.css'
import './inpakScan.css'

const PLATFORM_SLEUTEL = 'fmid-erp:inpakscan-platform'

function leesPlatform() {
  try {
    // Inpakstation: platform 2 (groot). Zelfde Ranger-verbinding als Weegschaal test.
    return localStorage.getItem(PLATFORM_SLEUTEL) === '1' ? 1 : 2
  } catch {
    return 2
  }
}

function aantal(v) {
  return formatNumber(v, Number.isInteger(Number(v)) ? 0 : 2)
}

function gram(kg) {
  if (kg == null || !Number.isFinite(kg)) return '—'
  const g = Math.round(kg * 1000 * 10) / 10
  if (Math.abs(g) >= 1000) {
    return `${(g / 1000).toLocaleString('nl-NL', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg`
  }
  return `${g.toLocaleString('nl-NL', { maximumFractionDigits: 1 })} g`
}

function nu() {
  return new Date().toISOString()
}

function orderTekst(lijn) {
  const nums = (lijn?.ordernummers || [lijn?.ordernummer]).filter(Boolean)
  return nums.length ? nums.join(' · ') : '—'
}

function volgendDoosnummer(dozen) {
  const nummers = (dozen || []).map((d) => parseInt(d.doos, 10)).filter((n) => Number.isFinite(n))
  return String((nummers.length ? Math.max(...nummers) : 0) + 1)
}

// Inpakken op het inpakstation: barcode scannen en controleren met de weegschaal.
export default function InpakScan() {
  const { klantId } = useParams()
  const { profile } = useAuth()
  const gebruiker = profile?.naam || profile?.email || ''
  const { materiaal } = useVerpakkingsmateriaal()
  const omdoosKg = omdoosVanMateriaal(materiaal)
  const [platform, setPlatform] = useState(leesPlatform)
  const ranger = useRanger(platform)

  const [lijst, setLijst] = useState(null)
  const [artikelen, setArtikelen] = useState({})
  const [error, setError] = useState(null)
  const [voortgang, setVoortgang] = useState(() => leesScanVoortgang(klantId))
  const [verpakking, setVerpakking] = useState('zak')
  const [losAantal, setLosAantal] = useState('')
  const [code, setCode] = useState('')
  const [bezig, setBezig] = useState(false)
  const [wacht, setWacht] = useState(null)
  const [melding, setMelding] = useState(null)
  const [klaar, setKlaar] = useState(null)
  const [opslagFout, setOpslagFout] = useState(null)
  const [afdruk, setAfdruk] = useState(null)
  const [gewichtInvoer, setGewichtInvoer] = useState('')
  const [gewichtBezig, setGewichtBezig] = useState(false)
  const invoer = useRef(null)

  const kg = ranger.meting?.kg ?? null
  const stabiel = Boolean(ranger.meting?.stabiel)
  const { dozen, scans, huidigeDoos } = voortgang

  useEffect(() => {
    let actief = true
    maakInpaklijst(klantId)
      .then(async (l) => {
        if (!actief) return
        setLijst(l)
        const nummers = [...new Set(l.lijnen.map((x) => x.artikelnummer).filter(Boolean))]
        const gevonden = await Promise.all(nummers.map((n) => haalArtikelOpNummer(n).catch(() => null)))
        if (!actief) return
        setArtikelen(Object.fromEntries(nummers.map((n, i) => [n, gevonden[i]])))
      })
      .catch((err) => actief && setError(err.message))
    return () => {
      actief = false
    }
  }, [klantId])

  useEffect(() => {
    if (lijst?.klant) document.title = `Inpakken (scan) ${lijst.klant.klantcode}`
  }, [lijst])

  useEffect(() => {
    try {
      localStorage.setItem(PLATFORM_SLEUTEL, String(platform))
    } catch {
      // niets
    }
  }, [platform])

  useEffect(() => {
    if (!klaar) schrijfScanVoortgang(klantId, voortgang)
  }, [klantId, voortgang, klaar])

  // Elke wijziging ook in Firestore, zodat vastligt wat wanneer in welke doos ging.
  useEffect(() => {
    if (!voortgang.registratieId || klaar) return undefined
    const t = setTimeout(() => {
      bewaarRegistratie(voortgang.registratieId, {
        dozen: [...voortgang.dozen, ...(voortgang.huidigeDoos ? [{ ...voortgang.huidigeDoos, open: true }] : [])],
        scans: voortgang.scans,
        extra: { correcties: voortgang.correcties || [] },
      })
        .then(() => setOpslagFout(null))
        .catch((err) => setOpslagFout(err.message))
    }, 400)
    return () => clearTimeout(t)
  }, [voortgang, klaar])

  const infoPerSleutel = useMemo(() => {
    const map = {}
    for (const lijn of lijst?.lijnen || []) {
      map[lijn.sleutel] = scanArtikel(artikelen[lijn.artikelnummer] || { artikelnummer: lijn.artikelnummer }, materiaal)
    }
    return map
  }, [lijst, artikelen, materiaal])

  const lijnen = lijst?.lijnen || []
  const restVan = (lijn) => Math.max(0, (Number(lijn.aantal) || 0) - ingepaktVan(scans, lijn.sleutel))
  const allesIngepakt = lijnen.length > 0 && lijnen.every((l) => restVan(l) <= 1e-6)
  const scansInDoos = huidigeDoos ? scans.filter((s) => String(s.doos) === String(huidigeDoos.doos)) : []
  const basisKg = scansInDoos.length ? scansInDoos[scansInDoos.length - 1].gemetenKg : huidigeDoos?.tarraKg ?? null
  const totaalStuks = lijnen.reduce((s, l) => s + (Number(l.aantal) || 0), 0)
  const ingepaktStuks = scans.reduce((s, sc) => s + (Number(sc.stuks) || 0), 0)

  const controle =
    wacht && kg != null && basisKg != null && wacht.verwachtKg != null
      ? beoordeelScan({ kg, basisKg, verwachtKg: wacht.verwachtKg, info: infoPerSleutel[wacht.sleutel] })
      : null

  // Klopt het gewicht en staat de schaal stil, dan telt de scan mee.
  useEffect(() => {
    if (!wacht || !controle?.klopt || !stabiel) return
    voegScanToe({ gemetenKg: kg, gewogen: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wacht, controle?.klopt, stabiel, kg])

  function focus() {
    window.requestAnimationFrame(() => invoer.current?.focus())
  }

  function wijzig(fn) {
    setVoortgang((v) => fn(v))
  }

  function voegScanToe({ gemetenKg, gewogen }) {
    if (!wacht) return
    const lijn = lijnen.find((l) => l.sleutel === wacht.sleutel)
    const scan = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tijd: nu(),
      doos: String(huidigeDoos.doos),
      sleutel: wacht.sleutel,
      artikelnummer: lijn?.artikelnummer || '',
      artikelnaam: lijn?.artikelnaam || '',
      barcode: wacht.code,
      verpakking: wacht.verpakking,
      stuks: wacht.stuks,
      verwachtKg: gewogen ? wacht.verwachtKg : Math.max(0, gemetenKg - basisKg),
      gemetenKg,
      gewogen,
      door: gebruiker,
    }
    wijzig((v) => ({ ...v, scans: [...v.scans, scan] }))
    setWacht(null)
    setLosAantal('')
    setMelding({
      soort: 'goed',
      tekst: `${scan.stuks} × ${scan.artikelnummer} in doos ${scan.doos}${gewogen ? '' : ' (niet gewogen)'}.`,
    })
    focus()
  }

  async function startDoos() {
    setMelding(null)
    let registratieId = voortgang.registratieId
    if (!registratieId && lijst?.klant) {
      try {
        registratieId = await startRegistratie({ klant: lijst.klant, gebruiker })
      } catch (err) {
        setOpslagFout(err.message)
      }
    }
    const nummer = volgendDoosnummer(voortgang.dozen)
    wijzig((v) => ({
      ...v,
      registratieId: registratieId || v.registratieId,
      gestartOp: v.gestartOp || nu(),
      huidigeDoos: {
        doos: nummer,
        tarraKg: omdoosKg ?? null,
        tarraBron: omdoosKg != null ? 'vast' : null,
        geopendOp: nu(),
        door: gebruiker,
      },
    }))
    if (omdoosKg != null) {
      setMelding({ soort: 'info', tekst: `Doos ${nummer}: zet de lege omdoos op de schaal en scan het eerste artikel.` })
    }
    focus()
  }

  async function bewaarStukgewicht(gram, bron) {
    const lijn = lijnen.find((l) => l.sleutel === wacht?.sleutel)
    const artikel = lijn ? artikelen[lijn.artikelnummer] : null
    if (!artikel?.id) {
      setMelding({
        soort: 'fout',
        tekst: `${lijn?.artikelnummer || 'Artikel'} staat niet in de artikelen; gewicht kan niet worden opgeslagen.`,
      })
      return
    }
    setGewichtBezig(true)
    try {
      await slaStukgewichtOp(artikel.id, gram, gebruiker)
      const bijgewerkt = { ...artikel, gewicht: gram }
      setArtikelen((a) => ({ ...a, [lijn.artikelnummer]: bijgewerkt }))
      const info = scanArtikel(bijgewerkt, materiaal)
      setWacht((w) => (w ? { ...w, verwachtKg: verwachtScanKg(info, w.verpakking, w.stuks) } : w))
      wijzig((v) => ({
        ...v,
        correcties: [
          ...(v.correcties || []),
          { tijd: nu(), door: gebruiker, actie: 'stukgewicht opgeslagen', artikelnummer: lijn.artikelnummer, gram, bron },
        ],
      }))
      setGewichtInvoer('')
      setMelding({
        soort: 'goed',
        tekst: `Stukgewicht ${lijn.artikelnummer} opgeslagen: ${gram.toLocaleString('nl-NL')} g. Vanaf nu wordt dit artikel gewogen.`,
      })
    } catch (err) {
      setMelding({ soort: 'fout', tekst: `Gewicht niet opgeslagen: ${err.message}` })
    } finally {
      setGewichtBezig(false)
      focus()
    }
  }

  function legeDoosGewogen() {
    if (kg == null || !stabiel) return
    wijzig((v) => ({ ...v, huidigeDoos: { ...v.huidigeDoos, tarraKg: Math.max(0, kg), tarraBron: 'gewogen' } }))
    setMelding({ soort: 'info', tekst: `Lege doos ${huidigeDoos.doos}: ${gram(Math.max(0, kg))}. Scan het eerste artikel.` })
    focus()
  }

  async function verwerkScan(e) {
    e?.preventDefault()
    const waarde = code.trim()
    setCode('')
    if (!waarde) return
    if (wacht) {
      setMelding({ soort: 'fout', tekst: 'Leg eerst het vorige artikel in de doos, of annuleer die scan.' })
      return focus()
    }
    if (!huidigeDoos || huidigeDoos.tarraKg == null) {
      setMelding({ soort: 'fout', tekst: 'Zet eerst een lege omdoos op de weegschaal en start de doos.' })
      return focus()
    }
    setBezig(true)
    try {
      const klein = waarde.toLowerCase()
      let lijn = lijnen.find((l) => {
        const info = infoPerSleutel[l.sleutel]
        return info?.codes.includes(waarde) || String(l.artikelnummer).toLowerCase() === klein
      })
      let gevondenNummer = lijn?.artikelnummer || null
      if (!lijn) {
        const artikel = await haalArtikelOpBarcode(waarde).catch(() => null)
        gevondenNummer = artikel?.artikelnummer || null
        if (gevondenNummer) lijn = lijnen.find((l) => l.artikelnummer === gevondenNummer)
      }
      if (!lijn) {
        setMelding({
          soort: 'fout',
          groot: true,
          tekst: gevondenNummer
            ? `Verkeerd artikel: ${gevondenNummer} staat niet op deze picklijst. Niet inpakken.`
            : `Onbekende barcode ${waarde}. Niet inpakken.`,
        })
        return
      }
      const info = infoPerSleutel[lijn.sleutel]
      const rest = restVan(lijn)
      if (rest <= 1e-6) {
        setMelding({
          soort: 'fout',
          groot: true,
          tekst: `${lijn.artikelnummer} is al helemaal ingepakt (${aantal(lijn.aantal)} ${lijn.eenheid || 'stuks'}). Dit is te veel.`,
        })
        return
      }
      const soort = verpakkingVanCode(info, waarde) || verpakking
      let stuks
      if (soort === 'los') {
        stuks = losAantal.trim() ? leesAantal(losAantal) : rest
        if (!(stuks > 0)) {
          setMelding({ soort: 'fout', tekst: 'Vul bij Los een aantal stuks in.' })
          return
        }
      } else {
        stuks = stuksVoorVerpakking(info, soort)
        if (!stuks) {
          setMelding({
            soort: 'fout',
            tekst: `Onbekend hoeveel stuks er in een ${soort} ${lijn.artikelnummer} zitten. Kies Los en vul het aantal in, of vul het in bij het artikel.`,
          })
          return
        }
      }
      if (stuks > rest + 1e-6) {
        setMelding({
          soort: 'fout',
          groot: true,
          tekst: `Te veel: er zijn nog ${aantal(rest)} ${lijn.eenheid || 'stuks'} ${lijn.artikelnummer} nodig, een ${soort} bevat ${aantal(stuks)}. Kies Los en vul ${aantal(rest)} in.`,
        })
        return
      }
      if (soort !== verpakking && soort !== 'los') setVerpakking(soort)
      setMelding(null)
      setGewichtInvoer('')
      setWacht({ sleutel: lijn.sleutel, code: waarde, verpakking: soort, stuks, verwachtKg: verwachtScanKg(info, soort, stuks) })
    } finally {
      setBezig(false)
      focus()
    }
  }

  function annuleerScan() {
    setWacht(null)
    setMelding({ soort: 'info', tekst: 'Scan geannuleerd. Haal het artikel weer uit de doos.' })
    focus()
  }

  function laatsteUitDoos() {
    const laatste = scansInDoos[scansInDoos.length - 1]
    if (!laatste) return
    if (!window.confirm(`${laatste.stuks} × ${laatste.artikelnummer} uit doos ${laatste.doos} halen?`)) return
    wijzig((v) => ({
      ...v,
      scans: v.scans.filter((s) => s.id !== laatste.id),
      correcties: [...(v.correcties || []), { tijd: nu(), door: gebruiker, actie: 'uit doos', scan: laatste }],
    }))
    setMelding({ soort: 'info', tekst: `Haal ${laatste.stuks} × ${laatste.artikelnummer} uit de doos.` })
    focus()
  }

  const doosCheck = (() => {
    if (!huidigeDoos || huidigeDoos.tarraKg == null || !scansInDoos.length || kg == null) return null
    const verwacht = doosVerwachtKg(huidigeDoos, scansInDoos)
    const marge = doosMarge(scansInDoos, infoPerSleutel)
    return { verwacht, marge, afwijking: kg - verwacht, klopt: Math.abs(kg - verwacht) <= marge }
  })()

  function sluitDoos(forceer = false) {
    if (!huidigeDoos || !scansInDoos.length || !doosCheck) return
    if (!stabiel) {
      setMelding({ soort: 'fout', tekst: 'Wacht tot de schaal stilstaat.' })
      return
    }
    if (!doosCheck.klopt && !forceer) return
    if (
      forceer &&
      !window.confirm(
        `Het gewicht van doos ${huidigeDoos.doos} wijkt ${gram(Math.abs(doosCheck.afwijking))} af. Toch sluiten? Dit wordt vastgelegd.`
      )
    ) {
      return
    }
    const gesloten = {
      ...huidigeDoos,
      eindKg: kg,
      verwachtKg: doosCheck.verwacht,
      geslotenOp: nu(),
      door: gebruiker,
      afwijkingGeaccepteerd: !doosCheck.klopt,
    }
    wijzig((v) => ({ ...v, dozen: [...v.dozen, gesloten], huidigeDoos: null }))
    setAfdruk(gesloten.doos)
    setMelding({ soort: 'goed', tekst: `Doos ${gesloten.doos} gesloten. Plak de doosbon op deze doos.` })
  }

  useEffect(() => {
    if (!afdruk) return undefined
    document.body.classList.add('doosbon-actief')
    const t = setTimeout(() => window.print(), 150)
    return () => {
      clearTimeout(t)
      document.body.classList.remove('doosbon-actief')
    }
  }, [afdruk])

  useEffect(() => {
    const klaarMetPrinten = () => setAfdruk(null)
    window.addEventListener('afterprint', klaarMetPrinten)
    return () => window.removeEventListener('afterprint', klaarMetPrinten)
  }, [])

  async function afronden() {
    if (huidigeDoos && scansInDoos.length) {
      setMelding({ soort: 'fout', tekst: `Sluit eerst doos ${huidigeDoos.doos} (op de weegschaal).` })
      return
    }
    const tekorten = lijnen
      .filter((l) => restVan(l) > 1e-6)
      .map((l) => ({ artikelnummer: l.artikelnummer, tekort: restVan(l), eenheid: l.eenheid || '' }))
    if (tekorten.length) {
      const lijstTekst = tekorten.map((t) => `${t.artikelnummer}: ${aantal(t.tekort)} ${t.eenheid}`).join('\n')
      if (!window.confirm(`Nog niet alles is ingepakt:\n${lijstTekst}\n\nToch afronden? Het tekort wordt vastgelegd.`)) return
    }
    const rapport = bouwScanInpakrapport({
      klant: lijst.klant,
      lijnen,
      scans,
      dozen,
      gebruiker,
      registratieId: voortgang.registratieId,
      tekorten,
      pickrapportId: lijst.pickrapportId,
      pickGepicktOp: lijst.gepicktOp,
    })
    schrijfInpakrapportLokaal(rapport)
    try {
      await slaInpakrapportOp(rapport)
      if (voortgang.registratieId) {
        await bewaarRegistratie(voortgang.registratieId, {
          dozen,
          scans,
          status: 'afgerond',
          extra: { tekorten, correcties: voortgang.correcties || [] },
        })
      }
      wisScanVoortgang(klantId)
      setKlaar({ dozen: dozen.length, stuks: ingepaktStuks, tekorten })
    } catch (err) {
      setOpslagFout(err.message)
    }
  }

  function opnieuw() {
    if (!window.confirm('Alles van deze inpakronde wissen en opnieuw beginnen?')) return
    if (voortgang.registratieId) {
      bewaarRegistratie(voortgang.registratieId, { dozen, scans, extra: { status: 'gewist' } }).catch(() => {})
    }
    wisScanVoortgang(klantId)
    setVoortgang(leesScanVoortgang(klantId))
    setWacht(null)
    setMelding(null)
  }

  if (error) {
    return (
      <div className="inpakscan">
        <Kop />
        <div className="inpakscan-inhoud">
          <div className="banner banner-danger">{error}</div>
        </div>
      </div>
    )
  }
  if (!lijst) {
    return (
      <div className="inpakscan">
        <Kop />
        <div className="inpakscan-inhoud">
          <div className="spinner" />
        </div>
      </div>
    )
  }

  if (klaar) {
    return (
      <div className="inpakscan">
        <Kop klant={lijst.klant} />
        <div className="inpakscan-inhoud">
          <div className="card card-pad inpakscan-klaar">
            <h1>Ingepakt</h1>
            <p>
              {klaar.dozen} {klaar.dozen === 1 ? 'doos' : 'dozen'}, {aantal(klaar.stuks)} stuks voor {lijst.klant.klantcode}
              {lijst.klant.naam ? ` — ${lijst.klant.naam}` : ''}.
            </p>
            {klaar.tekorten.length > 0 && (
              <div className="banner banner-warning">
                Afgerond met tekort: {klaar.tekorten.map((t) => `${t.artikelnummer} (${aantal(t.tekort)})`).join(', ')}.
              </div>
            )}
            <div className="inpakscan-knoppen">
              <Link className="btn btn-primary" to={`/picklijsten/${encodeURIComponent(klantId)}/inpakrapport`}>
                PDF inpakrapport
              </Link>
              <Link className="btn btn-secondary" to="/picklijsten/inpakrapporten">
                Inpakrapporten
              </Link>
              <Link className="btn btn-secondary" to={`/picklijsten/${encodeURIComponent(klantId)}/inpaklijst`}>
                Inpaklijst
              </Link>
              <Link className="btn btn-secondary" to="/picklijsten">
                Terug naar picklijsten
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (lijst.alIngepakt) {
    const r = lijst.inpakrapport
    return (
      <div className="inpakscan">
        <Kop klant={lijst.klant} />
        <div className="inpakscan-inhoud">
          <div className="card card-pad inpakscan-klaar">
            <h1>Al ingepakt</h1>
            <p>
              Deze pickronde is al ingepakt
              {r?.ingepaktOp ? ` op ${formatDateTime(r.ingepaktOp)}` : ''}
              {r?.gebruiker ? ` door ${r.gebruiker}` : ''}. Opnieuw inpakken kan pas als er een nieuwe picklijst is
              gemaakt en daarop is geboekt.
            </p>
            <div className="inpakscan-knoppen">
              <Link
                className="btn btn-primary"
                to={
                  r?.id
                    ? `/picklijsten/inpakrapport/${encodeURIComponent(r.id)}`
                    : `/picklijsten/${encodeURIComponent(klantId)}/inpakrapport`
                }
              >
                Inpakrapport bekijken
              </Link>
              <Link className="btn btn-secondary" to="/picklijsten/inpakrapporten">
                Inpakrapporten
              </Link>
              <Link className="btn btn-secondary" to="/picklijsten">
                Terug naar picklijsten
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (lijst.lijnen.length === 0) {
    return (
      <div className="inpakscan">
        <Kop klant={lijst.klant} />
        <div className="inpakscan-inhoud">
          <div className="card card-pad inpakscan-klaar">
            <h1>{lijst.zonderPick ? 'Eerst picken' : 'Niets in te pakken'}</h1>
            <p>
              {lijst.zonderPick
                ? 'Inpakken kan alleen met wat op de picklijst is afgevinkt. Loop de picklijst eerst af.'
                : 'Er is niets gepickt dat nog ingepakt moet worden.'}
            </p>
            <Link className="btn btn-primary" to="/picklijsten">
              Terug naar picklijsten
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const wachtLijn = wacht ? lijnen.find((l) => l.sleutel === wacht.sleutel) : null
  const wachtInfo = wacht ? infoPerSleutel[wacht.sleutel] : null
  const status = (() => {
    if (!ranger.verbonden) return { kleur: '', kop: 'Verbind de weegschaal' }
    if (!huidigeDoos) return { kleur: '', kop: 'Start een nieuwe doos', sub: 'Pak een lege omdoos' }
    if (huidigeDoos.tarraKg == null) {
      return { kleur: '', kop: `Zet de lege doos ${huidigeDoos.doos} op de schaal`, sub: 'Klik daarna op "Lege doos gewogen"' }
    }
    if (!wacht && !scansInDoos.length && kg != null) {
      const verschil = kg - huidigeDoos.tarraKg
      if (Math.abs(verschil) > Math.max(0.02, 0.05 * huidigeDoos.tarraKg)) {
        return {
          kleur: '',
          kop: `Zet de lege omdoos ${huidigeDoos.doos} op de schaal`,
          sub: `Verwacht ${gram(huidigeDoos.tarraKg)}, nu ${gram(kg)}. Niet tarreren.`,
        }
      }
    }
    if (wacht) {
      const tekst = `${wacht.stuks} × ${wachtLijn?.artikelnummer} (${wacht.verpakking})`
      if (wacht.verwachtKg == null) {
        return { kleur: 'fout', kop: tekst, sub: 'Geen gewicht bekend bij dit artikel: controle met de weegschaal kan niet' }
      }
      if (!controle) return { kleur: '', kop: `Leg ${tekst} in de doos` }
      if (controle.klopt) return { kleur: stabiel ? 'goed' : '', kop: tekst, sub: stabiel ? 'Klopt' : 'Wacht tot de schaal stilstaat' }
      if (Math.abs(controle.erbij) < Math.max(controle.marge, 0.002)) {
        return { kleur: '', kop: `Leg ${tekst} in de doos`, sub: `Verwacht + ${gram(wacht.verwachtKg)}` }
      }
      const teLicht = controle.afwijking < 0
      return {
        kleur: 'fout',
        kop: controle.stuksAfwijking
          ? `${Math.abs(controle.stuksAfwijking)} stuks te ${teLicht ? 'weinig' : 'veel'}`
          : `${gram(Math.abs(controle.afwijking))} te ${teLicht ? 'licht' : 'zwaar'}`,
        sub: `Erbij ${gram(controle.erbij)}, verwacht ${gram(wacht.verwachtKg)}`,
      }
    }
    if (doosCheck && !doosCheck.klopt && stabiel) {
      return {
        kleur: 'fout',
        kop: `Doos ${huidigeDoos.doos}: gewicht klopt niet`,
        sub: `${gram(Math.abs(doosCheck.afwijking))} te ${doosCheck.afwijking < 0 ? 'licht' : 'zwaar'} — is er iets uit of bij gekomen zonder scan?`,
      }
    }
    return { kleur: '', kop: 'Scan het volgende artikel', sub: `Doos ${huidigeDoos.doos}` }
  })()

  const gesloten = [...dozen].reverse()

  return (
    <div className="inpakscan">
      <Kop klant={lijst.klant} ingepakt={ingepaktStuks} totaal={totaalStuks} />
      <div className="inpakscan-inhoud">
        <div className="inpakscan-balk">
          <label className="montage-platform">
            Platform
            <select value={platform} onChange={(e) => setPlatform(Number(e.target.value))}>
              <option value={2}>2 (inpakken)</option>
              <option value={1}>1 (klein)</option>
            </select>
          </label>
          {platform !== 2 && (
            <span className="badge badge-warning">Inpakken gebruikt normaal platform 2</span>
          )}
          {!rangerOndersteund ? (
            <span className="badge badge-warning">Gebruik Chrome of Edge voor de weegschaal</span>
          ) : ranger.verbonden ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={ranger.verbreek}>
              Weegschaal loskoppelen
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" onClick={ranger.verbind}>
              Weegschaal verbinden
            </button>
          )}
          <Link className="btn btn-ghost btn-sm" to={`/picklijsten/${encodeURIComponent(klantId)}/inpaklijst`}>
            Inpaklijst
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" onClick={opnieuw}>
            Opnieuw beginnen
          </button>
        </div>

        {ranger.fout && <div className="inpakscan-waarschuwing inpakscan-waarschuwing-oranje" role="alert">{ranger.fout}</div>}
        {opslagFout && (
          <div className="inpakscan-waarschuwing" role="alert">
            Registratie niet opgeslagen: {opslagFout}
          </div>
        )}

        <div className="inpakscan-raster">
          <div className="card card-pad inpakscan-hoofd">
            {melding?.soort === 'fout' && (
              <div className="inpakscan-waarschuwing" role="alert" aria-live="assertive">
                {melding.tekst}
              </div>
            )}

            <div className={`montage-licht ${status.kleur}`} role="status" aria-live="polite">
              <div className="montage-licht-kop">{status.kop}</div>
              {status.sub && <div className="montage-licht-sub">{status.sub}</div>}
            </div>
            <div className="montage-gewicht">
              <span>Op de schaal · platform {platform}</span>
              <strong>{ranger.meting ? toonMeting(ranger.meting.weergave) : '—'}</strong>
              {ranger.meting && !stabiel && <span className="badge badge-warning">beweegt</span>}
            </div>

            {melding && melding.soort !== 'fout' && (
              <div className={`banner ${melding.soort === 'goed' ? 'banner-info' : 'banner-info'} inpakscan-melding`}>
                {melding.tekst}
              </div>
            )}

            <form className="inpakscan-scan" onSubmit={verwerkScan}>
              <div className="field">
                <label htmlFor="inpakscan-code">Scan barcode van zak of doos</label>
                <input
                  id="inpakscan-code"
                  ref={invoer}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                  autoComplete="off"
                  disabled={bezig}
                  placeholder="Barcode of artikelnummer"
                />
              </div>
              <div className="field">
                <span className="inpakscan-label">Verpakking</span>
                <div className="inpakscan-keuze" role="radiogroup" aria-label="Verpakking">
                  {VERPAKKINGEN.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={verpakking === v.id}
                      className={`btn btn-secondary${verpakking === v.id ? ' inpakscan-keuze-actief' : ''}`}
                      onClick={() => {
                        setVerpakking(v.id)
                        focus()
                      }}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
              {verpakking === 'los' && (
                <div className="field inpakscan-los">
                  <label htmlFor="inpakscan-los">Aantal stuks</label>
                  <input
                    id="inpakscan-los"
                    value={losAantal}
                    onChange={(e) => setLosAantal(e.target.value)}
                    inputMode="decimal"
                    placeholder="leeg = rest"
                  />
                </div>
              )}
            </form>
            <p className="hint inpakscan-uitleg">
              Zijn de barcodes van zak en doos gelijk (zoals bij Bonfix), kies dan eerst Zak of Doos. Zijn ze verschillend,
              dan kiest de app zelf.
            </p>

            {wacht && (
              <div className="inpakscan-wacht">
                <div>
                  <strong>
                    {wacht.stuks} × {wachtLijn?.artikelnummer}
                  </strong>{' '}
                  · {wacht.verpakking}
                  {wachtLijn?.artikelnaam ? <div className="hint">{wachtLijn.artikelnaam}</div> : null}
                  {wacht.verwachtKg != null && (
                    <div className="hint">
                      Verwacht + {gram(wacht.verwachtKg)} (± {gram(controle?.marge ?? null)})
                    </div>
                  )}
                </div>
                <div className="inpakscan-knoppen">
                  {(wacht.verwachtKg == null || wachtInfo?.stukKg == null) && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={kg == null || !stabiel}
                      onClick={() => voegScanToe({ gemetenKg: kg, gewogen: false })}
                    >
                      Toevoegen zonder weging
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost" onClick={annuleerScan}>
                    Scan annuleren
                  </button>
                </div>
                {wachtInfo?.stukKg == null && (
                  <StukgewichtInvoer
                    voorstel={
                      stabiel && kg != null && basisKg != null
                        ? stukgewichtUitWeging(wachtInfo, wacht.verpakking, wacht.stuks, kg - basisKg)
                        : null
                    }
                    stuks={wacht.stuks}
                    verpakking={wacht.verpakking}
                    waarde={gewichtInvoer}
                    onWaarde={setGewichtInvoer}
                    bezig={gewichtBezig}
                    onOpslaan={bewaarStukgewicht}
                  />
                )}
              </div>
            )}
          </div>

          <div className="card card-pad inpakscan-doos">
            {!huidigeDoos ? (
              <>
                <h3>Geen open doos</h3>
                <p className="hint">
                  Pak een lege omdoos en zet die op de weegschaal.
                  {omdoosKg != null ? ` Vast omdoosgewicht: ${gram(omdoosKg)}.` : ''}
                </p>
                <div className="inpakscan-knoppen">
                  <button type="button" className="btn btn-primary" onClick={startDoos} disabled={allesIngepakt}>
                    Nieuwe doos {volgendDoosnummer(dozen)}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={afronden} disabled={dozen.length === 0}>
                    Inpakken afronden
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3>Doos {huidigeDoos.doos}</h3>
                {huidigeDoos.tarraKg == null ? (
                  <>
                    <p className="hint">
                      Zet de lege omdoos op de weegschaal. Stel het vaste omdoosgewicht in bij{' '}
                      <Link to="/montage/materiaal">Verpakkingsmateriaal</Link>, dan is wegen niet meer nodig.
                    </p>
                    <button type="button" className="btn btn-primary" disabled={kg == null || !stabiel} onClick={legeDoosGewogen}>
                      Lege doos gewogen
                    </button>
                  </>
                ) : (
                  <>
                    <div className="inpakscan-doos-gegevens">
                      <span>
                        Omdoos {gram(huidigeDoos.tarraKg)}
                        {huidigeDoos.tarraBron === 'vast' ? ' (vast)' : ' (gewogen)'}
                      </span>
                      {doosCheck && <span>Verwacht nu {gram(doosCheck.verwacht)}</span>}
                    </div>
                    {scansInDoos.length === 0 ? (
                      <p className="hint">Nog leeg. Scan het eerste artikel.</p>
                    ) : (
                      <ul className="inpakscan-inhoudlijst">
                        {scansInDoos.map((s) => (
                          <li key={s.id}>
                            <strong>
                              {aantal(s.stuks)} × {s.artikelnummer}
                            </strong>
                            <span>
                              {s.verpakking}
                              {s.gewogen ? '' : ' · niet gewogen'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="inpakscan-knoppen">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!scansInDoos.length || !!wacht || !doosCheck?.klopt || !stabiel}
                        onClick={() => sluitDoos(false)}
                      >
                        Doos sluiten + doosbon
                      </button>
                      {doosCheck && !doosCheck.klopt && scansInDoos.length > 0 && !wacht && (
                        <button type="button" className="btn btn-secondary" onClick={() => sluitDoos(true)}>
                          Toch sluiten
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={!scansInDoos.length || !!wacht}
                        onClick={laatsteUitDoos}
                      >
                        Laatste uit doos
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {gesloten.length > 0 && (
              <div className="inpakscan-gesloten">
                <h4>Gesloten dozen</h4>
                {gesloten.map((d) => {
                  const inhoud = scans.filter((s) => String(s.doos) === String(d.doos))
                  return (
                    <div key={d.doos} className="inpakscan-gesloten-doos">
                      <div>
                        <strong>Doos {d.doos}</strong> · {gram(d.eindKg)}
                        {d.afwijkingGeaccepteerd ? <span className="badge badge-warning">afwijking</span> : null}
                        <div className="hint">
                          {inhoud.map((s) => `${aantal(s.stuks)}× ${s.artikelnummer}`).join(', ')}
                        </div>
                      </div>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAfdruk(d.doos)}>
                        Doosbon
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <table className="data-table">
            <thead>
              <tr>
                <th>Artikel</th>
                <th>Order</th>
                <th>Verpakking</th>
                <th className="num">Ingepakt</th>
                <th style={{ width: '28%' }}>Voortgang</th>
              </tr>
            </thead>
            <tbody>
              {lijnen.map((l) => {
                const info = infoPerSleutel[l.sleutel]
                const klaarStuks = ingepaktVan(scans, l.sleutel)
                const pct = Math.min(100, Math.round((klaarStuks / (Number(l.aantal) || 1)) * 100))
                const vol = restVan(l) <= 1e-6
                return (
                  <tr key={l.sleutel} className={wacht?.sleutel === l.sleutel ? 'inpakscan-actief' : undefined}>
                    <td>
                      <strong>{l.artikelnummer}</strong>
                      {l.artikelnaam ? <div className="hint">{l.artikelnaam}</div> : null}
                      {!info?.stukKg && <span className="badge badge-danger">geen gewicht</span>}
                    </td>
                    <td className="doc-nowrap">{orderTekst(l)}</td>
                    <td className="hint">
                      {info?.stuksPerZak ? `zak ${info.stuksPerZak}` : 'zak ?'} · {info?.stuksPerDoos ? `doos ${info.stuksPerDoos}` : 'doos ?'}
                    </td>
                    <td className="num">
                      {aantal(klaarStuks)} / {aantal(l.aantal)}
                    </td>
                    <td>
                      <div className="inpakscan-voortgang">
                        <div className={`inpakscan-voortgang-vulling${vol ? ' vol' : ''}`} style={{ width: `${pct}%` }} />
                      </div>
                      {vol ? <span className="badge badge-success">compleet</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {afdruk &&
        createPortal(
          <Doosbon
            klant={lijst.klant}
            doos={dozen.find((d) => String(d.doos) === String(afdruk))}
            scans={scans.filter((s) => String(s.doos) === String(afdruk))}
            lijnen={lijnen}
          />,
          document.body
        )}
    </div>
  )
}

// Stukgewicht vastleggen voor een artikel zonder gewicht: wegen of intypen.
function StukgewichtInvoer({ voorstel, stuks, verpakking, waarde, onWaarde, bezig, onOpslaan }) {
  const ingevuld = leesAantal(waarde)
  return (
    <div className="inpakscan-stukgewicht">
      <strong>Stukgewicht vastleggen voor de volgende keer</strong>
      <p className="hint">
        Leg de {stuks} stuks{verpakking === 'los' ? '' : ` (in de ${verpakking})`} in de doos en sla het gewogen gewicht op,
        of vul het stukgewicht in.
      </p>
      <div className="inpakscan-knoppen">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={bezig || !voorstel}
          onClick={() => onOpslaan(voorstel, 'gewogen')}
        >
          {voorstel ? `Gewogen opslaan: ${voorstel.toLocaleString('nl-NL')} g per stuk` : 'Gewogen opslaan (wacht op weging)'}
        </button>
      </div>
      <form
        className="inpakscan-stukgewicht-rij"
        onSubmit={(e) => {
          e.preventDefault()
          if (ingevuld > 0) onOpslaan(Math.round(ingevuld * 100) / 100, 'ingevoerd')
        }}
      >
        <div className="field">
          <label htmlFor="inpakscan-stukgewicht">Gewicht per stuk (gram)</label>
          <input
            id="inpakscan-stukgewicht"
            value={waarde}
            onChange={(e) => onWaarde(e.target.value)}
            inputMode="decimal"
            placeholder="bijv. 12,5"
          />
        </div>
        <button type="submit" className="btn btn-secondary" disabled={bezig || !(ingevuld > 0)}>
          Opslaan
        </button>
      </form>
    </div>
  )
}

function Kop({ klant, ingepakt = 0, totaal = 0 }) {
  return (
    <header className="pick-mobiel-kop">
      <Link to="/picklijsten">Stoppen</Link>
      <div className="pick-mobiel-kop-midden">
        {klant ? (
          <>
            <strong>
              Inpakken met scan · {klant.klantcode}
            </strong>
            <span>{klant.naam}</span>
          </>
        ) : (
          <strong>Inpakken met scan</strong>
        )}
      </div>
      <div className="pick-mobiel-teller">{totaal > 0 ? `${aantal(ingepakt)} / ${aantal(totaal)} stuks` : ''}</div>
    </header>
  )
}

function Doosbon({ klant, doos, scans, lijnen }) {
  if (!doos) return null
  const orders = [
    ...new Set(
      scans.flatMap((s) => {
        const lijn = lijnen.find((l) => l.sleutel === s.sleutel)
        return (lijn?.ordernummers || [lijn?.ordernummer]).filter(Boolean)
      })
    ),
  ]
  const perArtikel = new Map()
  for (const s of scans) {
    const bestaand = perArtikel.get(s.artikelnummer)
    if (bestaand) bestaand.stuks += Number(s.stuks) || 0
    else perArtikel.set(s.artikelnummer, { artikelnummer: s.artikelnummer, artikelnaam: s.artikelnaam, stuks: Number(s.stuks) || 0 })
  }
  return (
    <div className="doosbon-print">
      <div className="doosbon">
        <div className="doosbon-kop">
          <img src="/fmid-logo.png" alt="FMID" />
          <div className="doosbon-nummer">Doos {doos.doos}</div>
        </div>
        <div className="doosbon-klant">
          <strong>{klant.klantcode}</strong>
          {klant.naam ? ` — ${klant.naam}` : ''}
        </div>
        {orders.length > 0 && <div className="doosbon-regel">Order: {orders.join(' · ')}</div>}
        <table className="doosbon-tabel">
          <thead>
            <tr>
              <th>Artikel</th>
              <th>Omschrijving</th>
              <th className="num">Aantal</th>
            </tr>
          </thead>
          <tbody>
            {[...perArtikel.values()].map((r) => (
              <tr key={r.artikelnummer}>
                <td>{r.artikelnummer}</td>
                <td>{r.artikelnaam || ''}</td>
                <td className="num">{aantal(r.stuks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="doosbon-voet">
          Gewogen {gram(doos.eindKg)} · {formatDateTime(doos.geslotenOp)}
          {doos.door ? ` · ${doos.door}` : ''}
        </div>
      </div>
    </div>
  )
}
