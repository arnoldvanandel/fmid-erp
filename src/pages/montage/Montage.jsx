import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { doc, getDoc, onSnapshot } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import Modal from '../../components/Modal'
import { haalArtikelOpBarcode, haalArtikelOpNummer, zoekArtikelen } from '../../lib/artikelZoeken'
import { fotoSleutel, uploadVerpakkingFoto } from '../../lib/verpakken'
import { locatieUrl, zoekLabelgegevens } from '../../lib/labels'
import { sessieSamenvatting, slaInpaksessieOp } from '../../lib/inpaksessies'
import {
  doosAfgerond,
  legeVoortgang,
  leesVoortgang,
  montageGegevens,
  schaalLeeg,
  schrijfVoortgang,
  soortZakLabel,
  stickerLocatie,
  leesMontageMargeKg,
  telDoos,
  telZakje,
  zakGewicht,
} from '../../lib/montage'
import { useInstellingen } from '../../hooks/useInstellingen'
import { useVerpakkingsmateriaal } from '../../lib/verpakkingsmateriaal'
import { rangerOndersteund, useRanger } from '../../lib/useRanger'
import { toonMeting } from '../../lib/rangerLezen'
import './montage.css'

let labelCatalogus = null
async function labelLijst() {
  if (labelCatalogus) return labelCatalogus
  const { default: labels } = await import('../../../scripts/labelgegevens.json')
  labelCatalogus = labels || []
  return labelCatalogus
}

const PLATFORM_SLEUTEL = 'fmid-erp:montage-platform'

function leesPlatform() {
  try {
    return localStorage.getItem(PLATFORM_SLEUTEL) === '2' ? 2 : 1
  } catch {
    return 1
  }
}

function gewichtTekst(kg) {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '—'
  if (Math.abs(kg) < 1) {
    return `${(kg * 1000).toLocaleString('nl-NL', { maximumFractionDigits: 2, useGrouping: false })} g`
  }
  return `${kg.toLocaleString('nl-NL', { minimumFractionDigits: 3, maximumFractionDigits: 3, useGrouping: false })} kg`
}

function gramTekst(kg) {
  if (!Number.isFinite(kg)) return '—'
  const g = Math.round(kg * 1000 * 10) / 10
  return `${g.toLocaleString('nl-NL', { maximumFractionDigits: 1, useGrouping: false })} g`
}

function datumTijdTekst(d) {
  if (!d) return '—'
  const datum = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(datum.getTime())) return '—'
  return datum.toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' })
}

function Gegeven({ label, waarde }) {
  return (
    <div className="montage-gegeven">
      <span>{label}</span>
      <strong>{waarde ?? '—'}</strong>
    </div>
  )
}

function VoortgangBalk({ nu, doel, kleur }) {
  if (!(doel > 0)) return null
  const pct = Math.max(0, Math.min(100, Math.round((Math.max(0, nu) / doel) * 100)))
  return (
    <div className="montage-balk">
      <div className="montage-balk-kop">
        <strong>
          {nu} / {doel} stuks
        </strong>
        <span>{pct}%</span>
      </div>
      <div className="montage-balk-spoor" aria-hidden="true">
        <div className={`montage-balk-vulling ${kleur || ''}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function beoordeel({ gegevens, fase, kg, stabiel, verbonden, gezien, tarraZak, doelStuks, inhouden, restDoos, margeKg }) {
  if (!gegevens) return { kleur: '', kop: 'Scan een zakje of kies een artikel', stuksNu: 0, stuksDoel: 0 }
  if (gegevens.ontbreekt.length) {
    return { kleur: '', kop: 'Artikelgegevens zijn niet compleet', stuksNu: 0, stuksDoel: 0 }
  }
  if (!verbonden) return { kleur: '', kop: 'Verbind de weegschaal', stuksNu: 0, stuksDoel: 0 }
  if (kg === null || kg === undefined) return { kleur: '', kop: 'Wacht op de weegschaal…', stuksNu: 0, stuksDoel: 0 }
  const { gewichtPerProduct, aantalPerZak, zakkenPerDoos, tarraDoos } = gegevens
  const doel = doelStuks || aantalPerZak
  const restzak = doel < aantalPerZak

  if (fase === 'zak') {
    const zakTekst = soortZakLabel(gegevens.soortZak) || 'zakje'
    if (schaalLeeg(kg, gewichtPerProduct)) {
      return {
        kleur: '',
        kop: `Vul ${zakTekst.toLowerCase()}`,
        sub: restzak ? `Restzak: ${doel} stuks` : `${doel} stuks`,
        stuksNu: 0,
        stuksDoel: doel,
      }
    }
    const t = telZakje({ kg, tarraZak, gewichtPerProduct, aantalPerZak, doelStuks: doel, margeKg })
    if (t.klopt) {
      if (!stabiel) {
        return { kleur: '', kop: `${t.aantal} stuks`, sub: 'Wacht tot de schaal stilstaat', stuksNu: t.aantal, stuksDoel: doel }
      }
      return {
        kleur: 'goed',
        kop: restzak ? `${t.aantal} stuks · restzak sealen` : `${t.aantal} stuks · sealen`,
        sub: gezien ? 'Haal het zakje van de schaal, dan telt het mee' : '',
        stuksNu: t.aantal,
        stuksDoel: doel,
      }
    }
    const verwachtOpSchaal = doel * gewichtPerProduct + tarraZak
    if (t.aantal === doel) {
      const teLicht = t.afwijking < 0
      return {
        kleur: 'fout',
        kop: teLicht ? `${gramTekst(-t.afwijking)} te licht` : `${gramTekst(t.afwijking)} te zwaar`,
        sub: `Verwacht op de schaal ${gramTekst(verwachtOpSchaal)} (product + zakje)`,
        stuksNu: t.aantal,
        stuksDoel: doel,
      }
    }
    const verschil = t.aantal - doel
    return {
      kleur: 'fout',
      kop: `${t.aantal} van ${doel}`,
      sub: verschil < 0 ? `${-verschil} stuks te weinig` : `${verschil} stuks te veel`,
      stuksNu: t.aantal,
      stuksDoel: doel,
    }
  }

  const doelStuksDoos = (inhouden || []).reduce((som, n) => som + (Number(n) || 0), 0)
  if (tarraDoos === null) {
    return {
      kleur: '',
      kop: restDoos ? 'Restdoos' : 'Doos vol',
      sub: 'Weeg eerst de standaard bruine doos bij verpakkingsmateriaal',
      stuksNu: 0,
      stuksDoel: doelStuksDoos,
    }
  }
  if (schaalLeeg(kg, gewichtPerProduct)) {
    return {
      kleur: '',
      kop: restDoos ? 'Restdoos' : 'Doos vol',
      sub: `Zet de doos op de weegschaal (${inhouden.length} zakje${inhouden.length === 1 ? '' : 's'}, ${doelStuksDoos} stuks)`,
      stuksNu: 0,
      stuksDoel: doelStuksDoos,
    }
  }
  const perZak = zakGewicht({ tarraZak, gewichtPerProduct, aantalPerZak })
  const t = telDoos({
    kg,
    tarraDoos,
    perZak,
    zakkenPerDoos,
    inhouden,
    tarraZak,
    gewichtPerProduct,
  })
  if (t.klopt) {
    if (!stabiel) {
      return {
        kleur: '',
        kop: `${t.doelZakken} zakjes`,
        sub: 'Wacht tot de schaal stilstaat',
        stuksNu: t.gemetenStuks,
        stuksDoel: t.doelStuks,
      }
    }
    return {
      kleur: 'goed',
      kop: restDoos ? `Restdoos klopt · ${t.doelStuks} stuks` : `Doos klopt · ${t.doelStuks} stuks`,
      sub: gezien ? 'Haal de doos van de schaal · plak de sticker' : 'Plak de sticker op de doos',
      stuksNu: t.gemetenStuks,
      stuksDoel: t.doelStuks,
    }
  }
  const stuksVerschil = t.gemetenStuks - t.doelStuks
  const teWeinig = stuksVerschil < 0
  return {
    kleur: 'fout',
    kop: teWeinig
      ? `${-stuksVerschil} stuks te weinig`
      : stuksVerschil > 0
        ? `${stuksVerschil} stuks te veel`
        : 'Doos: gewicht klopt niet',
    sub: teWeinig
      ? `Gemeten ≈ ${t.gemetenStuks} van ${t.doelStuks} stuks (${t.doelZakken} zakjes)`
      : `Verwacht ${gramTekst(t.verwacht + tarraDoos)} op de schaal`,
    stuksNu: t.gemetenStuks,
    stuksDoel: t.doelStuks,
  }
}

export default function Montage() {
  const [platform, setPlatform] = useState(leesPlatform)
  const ranger = useRanger(platform)
  const { materiaal } = useVerpakkingsmateriaal()
  const { instellingen } = useInstellingen()
  const { profile } = useAuth()
  const gebruiker = profile?.naam || profile?.email || ''
  const [term, setTerm] = useState('')
  const [lijst, setLijst] = useState([])
  const [artikel, setArtikel] = useState(null)
  const [bron, setBron] = useState(null)
  const [gegevens, setGegevens] = useState(null)
  const [voortgang, setVoortgang] = useState(legeVoortgang)
  const [afsluiten, setAfsluiten] = useState(null)
  const [opslaan, setOpslaan] = useState(false)
  const [melding, setMelding] = useState(null)
  const [fotoDoc, setFotoDoc] = useState(null)
  const [fotoBezig, setFotoBezig] = useState(false)
  const [doelStuks, setDoelStuks] = useState(null)
  const [restDoos, setRestDoos] = useState(false)
  const [gezien, setGezien] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const [ontbreekt, setOntbreekt] = useState(null)
  const invoer = useRef(null)

  const artikelnummer = artikel?.artikelnummer || ''
  const margeInfo = leesMontageMargeKg(instellingen, artikel)
  const margeKg = margeInfo.kg
  const compleet = Boolean(gegevens && gegevens.ontbreekt.length === 0)
  const inhouden = voortgang.inhouden || []
  const sessieActief = Boolean(artikel && (voortgang.dozen > 0 || inhouden.length > 0))
  const samenvatting = sessieSamenvatting({ voortgang, aantalPerDoos: gegevens?.aantalPerDoos || 0 })
  const fase =
    compleet && (restDoos || voortgang.zakjes >= gegevens.zakkenPerDoos) && inhouden.length > 0 ? 'doos' : 'zak'
  const kg = ranger.meting?.kg ?? null
  const stabiel = Boolean(ranger.meting?.stabiel)
  const tarraZak = gegevens?.tarraZak ?? 0
  const doel = doelStuks || gegevens?.aantalPerZak || 0
  const sticker = stickerLocatie(bron?.labels)
  const stickerFoto = locatieUrl(sticker)

  useEffect(() => {
    if (!bron) return
    const gegevensNu = montageGegevens({ ...bron, materiaal })
    setGegevens(gegevensNu)
    if (gegevensNu.aantalPerZak > 0) {
      setDoelStuks((huidig) => (huidig == null || huidig > gegevensNu.aantalPerZak ? gegevensNu.aantalPerZak : huidig))
    }
    if (gegevensNu.ontbreekt.length) {
      setOntbreekt(bron.artikel?.artikelnummer || null)
      setFout(`Ontbreekt voor ${bron.artikel?.artikelnummer}: ${gegevensNu.ontbreekt.join(', ')}.`)
    } else {
      setOntbreekt(null)
      setFout(null)
    }
  }, [bron, materiaal])

  useEffect(() => {
    try {
      localStorage.setItem(PLATFORM_SLEUTEL, String(platform))
    } catch {
      // niets
    }
  }, [platform])

  useEffect(() => {
    if (artikelnummer) schrijfVoortgang(artikelnummer, voortgang)
  }, [artikelnummer, voortgang])

  useEffect(() => {
    setFotoDoc(null)
    if (!artikelnummer) return undefined
    return onSnapshot(
      doc(db, 'verpakkingFotos', fotoSleutel(artikelnummer)),
      (snap) => setFotoDoc(snap.exists() ? snap.data() : null),
      () => setFotoDoc(null)
    )
  }, [artikelnummer])

  useEffect(() => {
    let weg = false
    const t = setTimeout(async () => {
      try {
        const gevonden = await zoekArtikelen(term, { max: 20 })
        if (!weg) setLijst(gevonden)
      } catch {
        // Suggesties zijn een hulpje; zonder werkt scannen ook.
      }
    }, 250)
    return () => {
      weg = true
      clearTimeout(t)
    }
  }, [term])

  useEffect(() => {
    if (!compleet || kg === null) return
    const { gewichtPerProduct, aantalPerZak, zakkenPerDoos, tarraDoos } = gegevens
    let klopt
    if (fase === 'zak') {
      klopt = telZakje({
        kg,
        tarraZak,
        gewichtPerProduct,
        aantalPerZak,
        doelStuks: doel,
        margeKg,
      }).klopt
    } else if (tarraDoos !== null) {
      const perZak = zakGewicht({ tarraZak, gewichtPerProduct, aantalPerZak })
      klopt = telDoos({
        kg,
        tarraDoos,
        perZak,
        zakkenPerDoos,
        inhouden,
        tarraZak,
        gewichtPerProduct,
      }).klopt
    } else {
      return
    }
    if (klopt && stabiel) {
      if (!gezien) setGezien(true)
      return
    }
    if (gezien && schaalLeeg(kg, gewichtPerProduct)) {
      setGezien(false)
      if (fase === 'zak') {
        setVoortgang((v) => ({
          ...v,
          zakjes: v.zakjes + 1,
          inhouden: [...(v.inhouden || []), doel],
          gestartOp: v.gestartOp || new Date().toISOString(),
        }))
        setDoelStuks(aantalPerZak)
      } else {
        setVoortgang(doosAfgerond)
        setRestDoos(false)
        setDoelStuks(aantalPerZak)
      }
    }
  }, [compleet, gegevens, fase, kg, stabiel, gezien, tarraZak, doel, inhouden, margeKg])

  async function kies(e) {
    e?.preventDefault()
    const code = term.trim()
    if (!code) return
    setBezig(true)
    setFout(null)
    setOntbreekt(null)
    try {
      const gevonden =
        (await haalArtikelOpBarcode(code).catch(() => null)) ||
        (await haalArtikelOpNummer(code).catch(() => null))
      if (!gevonden) {
        setFout(`Artikel niet gevonden: ${code}.`)
        return
      }
      const nummer = gevonden.artikelnummer
      const [voorschriftSnap, catalogus] = await Promise.all([
        getDoc(doc(db, 'verpakkingen', fotoSleutel(nummer))).catch(() => null),
        labelLijst().catch(() => []),
      ])
      const voorschrift = voorschriftSnap?.exists() ? voorschriftSnap.data() : null
      const labels =
        gevonden.labels?.length > 0
          ? gevonden.labels
          : zoekLabelgegevens(nummer, catalogus)[0] || zoekLabelgegevens(code, catalogus)[0] || []
      const nieuw = { gevonden, voorschrift, labels }
      setTerm('')
      if (nummer === artikelnummer) return
      if (sessieActief) {
        setAfsluiten({ nieuw })
        return
      }
      laadArtikel(nieuw)
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
      invoer.current?.focus()
    }
  }

  function laadArtikel({ gevonden, voorschrift, labels }) {
    const nummer = gevonden.artikelnummer
    setArtikel({ id: gevonden.id, artikelnummer: nummer, naam: gevonden.naam || '' })
    setBron({ artikel: gevonden, voorschrift, labels })
    setVoortgang(leesVoortgang(nummer))
    setRestDoos(false)
    setDoelStuks(null)
    setGezien(false)
  }

  function sluitZonderOpslaan() {
    setArtikel(null)
    setBron(null)
    setGegevens(null)
    setFout(null)
    setOntbreekt(null)
    setVoortgang(legeVoortgang())
    setRestDoos(false)
    setDoelStuks(null)
    setGezien(false)
  }

  async function bevestigAfsluiten() {
    if (!afsluiten) return
    setOpslaan(true)
    setFout(null)
    try {
      const resultaat = await slaInpaksessieOp({
        artikel,
        voortgang,
        aantalPerDoos: gegevens?.aantalPerDoos || 0,
        gebruiker,
        platform,
      })
      schrijfVoortgang(artikelnummer, legeVoortgang())
      setMelding({ artikel: artikelnummer, ...resultaat })
      const { nieuw } = afsluiten
      setAfsluiten(null)
      if (nieuw) laadArtikel(nieuw)
      else sluitZonderOpslaan()
    } catch (err) {
      setFout(`Montagesessie niet opgeslagen: ${err.message}`)
    } finally {
      setOpslaan(false)
      invoer.current?.focus()
    }
  }

  async function kiesFoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !artikelnummer) return
    setFotoBezig(true)
    setFout(null)
    try {
      await uploadVerpakkingFoto({ artikelnummer, file, gebruiker })
    } catch (err) {
      setFout(err.message)
    } finally {
      setFotoBezig(false)
    }
  }

  function pasZakjesAan(delta) {
    setGezien(false)
    setRestDoos(false)
    setVoortgang((v) => {
      const inhoudenNu = [...(v.inhouden || [])]
      if (delta > 0) {
        const stuks = gegevens?.aantalPerZak || 0
        if (inhoudenNu.length >= (gegevens?.zakkenPerDoos || 99)) return v
        inhoudenNu.push(stuks)
      } else if (inhoudenNu.length) {
        inhoudenNu.pop()
      }
      return {
        ...v,
        zakjes: inhoudenNu.length,
        inhouden: inhoudenNu,
        gestartOp: v.gestartOp || (delta > 0 ? new Date().toISOString() : null),
      }
    })
  }

  function restDoosWegen() {
    if (inhouden.length < 1) return
    setGezien(false)
    setRestDoos(true)
  }

  function doosKlaar() {
    setGezien(false)
    setRestDoos(false)
    setVoortgang(doosAfgerond)
    if (gegevens?.aantalPerZak) setDoelStuks(gegevens.aantalPerZak)
  }

  const status = beoordeel({
    gegevens,
    fase,
    kg,
    stabiel,
    verbonden: ranger.verbonden,
    gezien,
    tarraZak,
    doelStuks: doel,
    inhouden,
    restDoos,
    margeKg,
  })
  const zakkenPerDoos = compleet ? gegevens.zakkenPerDoos : 0
  const mistMateriaal = gegevens?.ontbreekt?.some(
    (t) => t.includes('gewicht klein zakje') || t.includes('gewicht groot zakje') || t.includes('bruine doos')
  )

  return (
    <div className="content montage">
      <div className="page-header">
        <div>
          <h1>Montage</h1>
          <div className="page-header-sub">Zakjes vullen op gewicht en de volle doos controleren</div>
        </div>
        <div className="montage-schaal">
          <Link to="/montage/handleiding" className="btn btn-ghost btn-sm">
            Handleiding
          </Link>
          <Link to="/montage/sessies" className="btn btn-ghost btn-sm">
            Montage sessies
          </Link>
          <Link to="/montage/materiaal" className="btn btn-ghost btn-sm">
            Verpakkingsmateriaal
          </Link>
          <label className="montage-platform">
            Platform
            <select value={platform} onChange={(e) => setPlatform(Number(e.target.value))}>
              <option value={1}>1 (klein)</option>
              <option value={2}>2 (groot)</option>
            </select>
          </label>
          {!rangerOndersteund ? null : ranger.verbonden ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={ranger.verbreek}>
              Weegschaal loskoppelen
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" onClick={ranger.verbind}>
              Weegschaal verbinden
            </button>
          )}
        </div>
      </div>

      {!rangerOndersteund && (
        <div className="banner banner-warning">Deze browser kan geen weegschaal lezen. Gebruik Chrome of Edge.</div>
      )}
      {ranger.fout && <div className="banner banner-warning">{ranger.fout}</div>}
      {melding && (
        <div className="banner banner-info montage-melding">
          <span>
            Montagesessie <strong>{melding.artikel}</strong> afgesloten op {datumTijdTekst(melding.afgeslotenOp)}:{' '}
            <strong>
              {melding.dozen} {melding.dozen === 1 ? 'doos' : 'dozen'}, {melding.stuks} stuks
            </strong>
            {melding.restDozen > 0 ? ` (waarvan ${melding.restDozen} restdoos)` : ''}
            {melding.openZakjes > 0
              ? `; ${melding.openZakjes} zakje${melding.openZakjes === 1 ? '' : 's'} (${melding.openStuks} stuks) niet in een doos`
              : ''}
            .
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMelding(null)}>
            Sluiten
          </button>
        </div>
      )}
      {fout && (
        <div className="banner banner-danger">
          {fout}
          {ontbreekt && (
            <>
              {' '}
              {mistMateriaal ? (
                <>
                  Weeg eerst het <Link to="/montage/materiaal">verpakkingsmateriaal</Link>
                  {gegevens?.ontbreekt?.some(
                    (t) =>
                      !t.includes('gewicht klein zakje') &&
                      !t.includes('gewicht groot zakje') &&
                      !t.includes('bruine doos')
                  )
                    ? ' en vul daarna op het artikel ook de ontbrekende gegevens in'
                    : ''}
                  .
                </>
              ) : (
                <>
                  Vul op het artikel <Link to="/artikelen">stuks per zakje/doos, soort zakje en gewicht</Link> in
                  {gegevens?.ontbreekt?.includes('gewicht per product') ? (
                    <>
                      , of maak een{' '}
                      <Link to={`/verpakken/voorschriften/nieuw?artikel=${encodeURIComponent(ontbreekt)}&terug=montage`}>
                        verpakkingsvoorschrift
                      </Link>
                    </>
                  ) : null}
                  .
                </>
              )}
            </>
          )}
        </div>
      )}

      <form className="card card-pad montage-kies" onSubmit={kies}>
        <div className="field">
          <label htmlFor="montage-artikel">Scan of typ artikel</label>
          <input
            id="montage-artikel"
            ref={invoer}
            type="text"
            list="montage-artikelen"
            autoComplete="off"
            autoFocus
            value={term}
            disabled={bezig}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Barcode zakje/doos of artikelnummer"
          />
          <datalist id="montage-artikelen">
            {lijst.map((a) => (
              <option key={a.id} value={a.artikelnummer}>
                {a.naam}
              </option>
            ))}
          </datalist>
        </div>
        <button type="submit" className="btn btn-primary" disabled={bezig || !term.trim()}>
          Kies
        </button>
        {artikel && (
          <div className="montage-artikel">
            {fotoDoc?.url && <img src={fotoDoc.url} alt="" className="montage-artikel-foto" />}
            <div>
              <strong>{artikel.artikelnummer}</strong>
              <span>{artikel.naam}</span>
            </div>
          </div>
        )}
      </form>

      <div className="montage-raster">
        <div className="card card-pad montage-hoofd">
          <div className={`montage-licht ${status.kleur}`} role="status" aria-live="polite">
            <div className="montage-licht-kop">{status.kop}</div>
            {status.sub && <div className="montage-licht-sub">{status.sub}</div>}
            {status.stuksDoel > 0 && (
              <VoortgangBalk nu={status.stuksNu || 0} doel={status.stuksDoel} kleur={status.kleur} />
            )}
          </div>
          <div className="montage-gewicht">
            <span>Op de schaal</span>
            <strong>{ranger.meting ? toonMeting(ranger.meting.weergave) : '—'}</strong>
            {ranger.meting && !stabiel && <span className="badge badge-warning">beweegt</span>}
          </div>
          {compleet && fase === 'zak' && (
            <div className="montage-doel">
              <label htmlFor="montage-doel">
                Stuks in dit zakje
                {doel < gegevens.aantalPerZak ? <span className="badge badge-warning">restzak</span> : null}
              </label>
              <input
                id="montage-doel"
                type="number"
                min={1}
                max={gegevens.aantalPerZak}
                value={doel}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(gegevens.aantalPerZak, Number(e.target.value) || 1))
                  setGezien(false)
                  setDoelStuks(n)
                }}
              />
              <span className="hint">vol = {gegevens.aantalPerZak}</span>
            </div>
          )}
          {compleet && (
            <p className="hint montage-rest-hint">
              Rest: zet het aantal stuks lager voor een restzak. Zijn er te weinig zakjes voor een volle doos,
              klik dan <strong>Restdoos wegen</strong>.
            </p>
          )}
        </div>

        <div className="card card-pad montage-voortgang">
          <h3>{fase === 'doos' ? (restDoos ? 'Restdoos' : 'Doos vol') : 'Zakjes in deze doos'}</h3>
          <div className="montage-teller">
            {voortgang.zakjes}
            <span> / {zakkenPerDoos || '—'}</span>
          </div>
          {zakkenPerDoos > 0 && (
            <div className="montage-blokjes" aria-hidden="true">
              {Array.from({ length: zakkenPerDoos }, (_, i) => (
                <span
                  key={i}
                  className={
                    'montage-blokje' +
                    (i < voortgang.zakjes ? ' vol' : '') +
                    (i < voortgang.zakjes && inhouden[i] != null && inhouden[i] < gegevens.aantalPerZak
                      ? ' rest'
                      : '')
                  }
                  title={inhouden[i] != null ? `${inhouden[i]} stuks` : ''}
                />
              ))}
            </div>
          )}
          <div className="montage-dozen">
            Stuks in deze doos:{' '}
            <strong>
              {inhouden.reduce((som, n) => som + (Number(n) || 0), 0)}
              {gegevens?.aantalPerDoos ? ` / ${gegevens.aantalPerDoos}` : ''}
            </strong>
          </div>
          <div className="montage-dozen">
            Ingepakt deze sessie:{' '}
            <strong>
              {samenvatting.dozen} {samenvatting.dozen === 1 ? 'doos' : 'dozen'} · {samenvatting.stuks} stuks
            </strong>
            {voortgang.gestartOp && <div className="hint">Gestart {datumTijdTekst(voortgang.gestartOp)}</div>}
          </div>
          <div className="montage-knoppen">
            <button type="button" className="btn btn-secondary btn-sm" disabled={!compleet} onClick={() => pasZakjesAan(-1)}>
              −1 zakje
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!compleet} onClick={() => pasZakjesAan(1)}>
              +1 zakje
            </button>
            {fase === 'zak' && inhouden.length > 0 && inhouden.length < zakkenPerDoos && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={restDoosWegen}>
                Restdoos wegen
              </button>
            )}
            {fase === 'doos' && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={doosKlaar}>
                Doos klaar
              </button>
            )}
            {restDoos && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setRestDoos(false)
                  setGezien(false)
                }}
              >
                Verder vullen
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!compleet}
              onClick={() => {
                setGezien(false)
                setRestDoos(false)
                setVoortgang((v) => ({ ...v, zakjes: 0, inhouden: [] }))
                if (gegevens?.aantalPerZak) setDoelStuks(gegevens.aantalPerZak)
              }}
            >
              Doos opnieuw
            </button>
            {artikel && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => (sessieActief ? setAfsluiten({ nieuw: null }) : sluitZonderOpslaan())}
              >
                Montagesessie afsluiten
              </button>
            )}
          </div>
        </div>
      </div>

      {gegevens && (
        <div className="montage-onder">
          <div className="card card-pad montage-info">
            <Gegeven label="Soort zakje" waarde={soortZakLabel(gegevens.soortZak)} />
            <Gegeven label="Aantal per zakje" waarde={gegevens.aantalPerZak ? `${gegevens.aantalPerZak} stuks` : null} />
            <Gegeven
              label="Zakjes per doos"
              waarde={
                gegevens.zakkenPerDoos
                  ? `${gegevens.zakkenPerDoos}${gegevens.aantalPerDoos ? ` (${gegevens.aantalPerDoos} stuks)` : ''}`
                  : null
              }
            />
            <Gegeven label="Gewicht per stuk" waarde={gewichtTekst(gegevens.gewichtPerProduct)} />
            <Gegeven
              label="Foutmarge"
              waarde={
                margeInfo.diameter
                  ? `± ${margeInfo.gram} g (diameter ${margeInfo.diameter})`
                  : `± ${margeInfo.gram} g (standaard)`
              }
            />
            <Gegeven label="Tarra zakje" waarde={gegevens.tarraZak == null ? null : gewichtTekst(gegevens.tarraZak)} />
            <Gegeven label="Tarra doos" waarde={gegevens.tarraDoos == null ? null : gewichtTekst(gegevens.tarraDoos)} />
          </div>

          <div className="card card-pad montage-sticker">
            <h3>Product</h3>
            {fotoDoc?.url ? (
              <a href={fotoDoc.url} target="_blank" rel="noreferrer">
                <img src={fotoDoc.url} alt={`Product ${artikelnummer}`} />
              </a>
            ) : (
              <p className="hint">Nog geen foto van dit product.</p>
            )}
            <label className={`btn btn-ghost btn-sm montage-foto-knop${fotoBezig ? ' disabled' : ''}`}>
              {fotoBezig ? 'Bezig…' : fotoDoc ? 'Foto vervangen' : 'Foto toevoegen'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                hidden
                disabled={fotoBezig}
                onChange={kiesFoto}
              />
            </label>
          </div>

          <div className="card card-pad montage-sticker">
            <h3>Sticker op de doos</h3>
            {stickerFoto ? (
              <>
                <p className="montage-sticker-waar">
                  Plak de sticker op de <strong>{sticker}</strong>.
                </p>
                <img src={stickerFoto} alt={`Stickerlocatie: ${sticker}`} />
              </>
            ) : (
              <p className="hint">Geen stickerlocatie bekend voor dit artikel.</p>
            )}
          </div>
        </div>
      )}

      {afsluiten && (
        <Modal title="Montagesessie afsluiten" onClose={() => !opslaan && setAfsluiten(null)} width={480}>
          <div className="banner banner-warning">
            U sluit de montagesessie van <strong>{artikelnummer}</strong> af. Weet u dit zeker?
          </div>
          {afsluiten.nieuw && (
            <p>
              U heeft een ander artikel gescand: <strong>{afsluiten.nieuw.gevonden.artikelnummer}</strong>
              {afsluiten.nieuw.gevonden.naam ? ` (${afsluiten.nieuw.gevonden.naam})` : ''}. Daarmee gaat u verder na
              het afsluiten.
            </p>
          )}
          <table className="data-table montage-afsluit-tabel">
            <tbody>
              <tr>
                <td>Dozen ingepakt</td>
                <td className="num">
                  {samenvatting.dozen}
                  {samenvatting.restDozen > 0 ? ` (waarvan ${samenvatting.restDozen} restdoos)` : ''}
                </td>
              </tr>
              <tr>
                <td>Stuks ingepakt</td>
                <td className="num">{samenvatting.stuks}</td>
              </tr>
              <tr>
                <td>Gestart</td>
                <td className="num">{datumTijdTekst(voortgang.gestartOp)}</td>
              </tr>
              <tr>
                <td>Afgesloten</td>
                <td className="num">{datumTijdTekst(new Date())}</td>
              </tr>
            </tbody>
          </table>
          {samenvatting.openZakjes > 0 && (
            <div className="banner banner-danger">
              Er {samenvatting.openZakjes === 1 ? 'is' : 'zijn'} nog {samenvatting.openZakjes} zakje
              {samenvatting.openZakjes === 1 ? '' : 's'} ({samenvatting.openStuks} stuks) niet in een afgewogen doos.
              Deze tellen niet mee als ingepakt. Weeg eerst een restdoos als ze ook mee moeten.
            </div>
          )}
          <div className="montage-afsluit-knoppen">
            <button type="button" className="btn btn-secondary" disabled={opslaan} onClick={() => setAfsluiten(null)}>
              Annuleren
            </button>
            <button type="button" className="btn btn-primary" disabled={opslaan} onClick={bevestigAfsluiten}>
              {opslaan ? 'Opslaan…' : 'Ja, sessie afsluiten'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
