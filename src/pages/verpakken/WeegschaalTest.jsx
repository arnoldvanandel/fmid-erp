import { useEffect, useRef, useState } from 'react'
import {
  RANGER_ANTWOORD_MS,
  RANGER_INSTELLING,
  leesRangerRegel,
  maakRegelStroom,
  stuurRanger,
  toonMeting,
} from '../../lib/rangerLezen'
import { weegschaalOndersteund } from '../../lib/weegschaal'
import './verpakken.css'

const LEEG = { meting: null, msIp: null, msSns: null, rauw: '', schakel: '', toen: null }
const HISTORIE = 12

function statusKlasse(status) {
  if (!status) return 'badge-neutral'
  if (/accept/i.test(status)) return 'badge-success'
  if (/under/i.test(status)) return 'badge-warning'
  if (/over/i.test(status)) return 'badge-danger'
  return 'badge-neutral'
}

function PlatformKaart({ nummer, stand }) {
  const meting = stand.meting?.soort === 'gewicht' ? stand.meting : null
  return (
    <div className="card card-pad">
      <h3>Platform {nummer}</h3>
      <div className="verpak-gewicht">
        <strong>{meting ? toonMeting(meting.netto) : '—'}</strong>
        <span className="hint">netto</span>
      </div>
      <div className="weeg-test-meta">
        {meting?.status ? <span className={`badge ${statusKlasse(meting.status)}`}>{meting.status}</span> : null}
        <span>Bruto {toonMeting(meting?.bruto)}</span>
        <span>Tarra {toonMeting(meting?.tarra)}</span>
      </div>
      <div className="weeg-test-meta">
        <span>Schakelen {stand.msSns == null ? '—' : `${stand.msSns} ms`}</span>
        <span>Gewicht {stand.msIp == null ? '—' : `${stand.msIp} ms`}</span>
        <span>SNS {stand.schakel || '—'}</span>
      </div>
      <p className="hint weeg-test-ruw">{stand.ruw || 'Nog geen antwoord'}</p>
    </div>
  )
}

export default function WeegschaalTest() {
  const [verbonden, setVerbonden] = useState(false)
  const [fout, setFout] = useState(null)
  const [stap, setStap] = useState('')
  const [standen, setStanden] = useState({ 1: LEEG, 2: LEEG })
  const [rondes, setRondes] = useState([])
  const [nu, setNu] = useState(Date.now())
  const sessie = useRef(null)

  useEffect(() => {
    const timer = setInterval(() => setNu(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => () => {
    sessie.current?.stop()
  }, [])

  async function antwoord(stroom) {
    try {
      return await stroom.volgende(RANGER_ANTWOORD_MS)
    } catch (e) {
      if (e.message === 'timeout') return null
      throw e
    }
  }

  async function lus(port, stroom, vlag) {
    let nr = 0
    while (!vlag.stop) {
      nr += 1
      const ronde = { nr, ms1: null, ms2: null, w1: '—', w2: '—' }
      for (const platform of [1, 2]) {
        if (vlag.stop) return
        setStap(`SNS ${platform}`)
        stroom.leeg()
        const tSns = performance.now()
        await stuurRanger(port, `SNS ${platform}`)
        const schakel = await antwoord(stroom)
        const msSns = Math.round(performance.now() - tSns)
        setStap(`IP ${platform}`)
        stroom.leeg()
        const tIp = performance.now()
        await stuurRanger(port, 'IP')
        const rauw = await antwoord(stroom)
        const msIp = Math.round(performance.now() - tIp)
        const meting = rauw ? leesRangerRegel(rauw) : null
        ronde[`ms${platform}`] = msSns + msIp
        ronde[`w${platform}`] = meting?.soort === 'gewicht' ? toonMeting(meting.netto) : rauw || 'geen antwoord'
        setStanden((huidig) => ({
          ...huidig,
          [platform]: {
            meting,
            msIp,
            msSns,
            rauw: rauw || '(geen antwoord)',
            schakel: schakel || '(geen antwoord)',
            toen: Date.now(),
          },
        }))
      }
      ronde.totaal = (ronde.ms1 || 0) + (ronde.ms2 || 0)
      setRondes((huidig) => [ronde, ...huidig].slice(0, HISTORIE))
      setFout(null)
    }
  }

  async function verbind() {
    setFout(null)
    try {
      const port = await navigator.serial.requestPort()
      await port.open(RANGER_INSTELLING)
      const stroom = maakRegelStroom(port)
      const vlag = { stop: false }
      sessie.current = {
        stop: async () => {
          vlag.stop = true
          await stroom.sluit()
          await port.close().catch(() => {})
          if (sessie.current?.vlag === vlag) sessie.current = null
          setVerbonden(false)
          setStap('')
        },
        vlag,
      }
      setVerbonden(true)
      lus(port, stroom, vlag).catch(() => {
        if (vlag.stop) return
        setFout('De verbinding met de weegschaal is verbroken.')
        sessie.current?.stop()
      })
    } catch (e) {
      if (e.name !== 'NotFoundError') {
        setFout('De weegschaal is niet te openen. Is een ander programma nog met COM34 verbonden?')
      }
    }
  }

  const beideVers = standen[1].toen && standen[2].toen ? nu - Math.max(standen[1].toen, standen[2].toen) : null

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Weegschaal test</h1>
          <div className="page-header-sub">
            Vraagt continu platform 1 en 2 op via SNS en IP, 19200 baud
          </div>
        </div>
        {weegschaalOndersteund && (
          verbonden ? (
            <button type="button" className="btn btn-secondary" onClick={() => sessie.current?.stop()}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={verbind}>
              Verbind
            </button>
          )
        )}
      </div>

      {fout && <div className="banner banner-danger">{fout}</div>}
      {!weegschaalOndersteund && (
        <div className="banner banner-warning">Deze browser kan geen weegschaal lezen. Gebruik Chrome of Edge.</div>
      )}

      <div className="weeg-test-meta verpak-blok">
        <span>{verbonden ? `Bezig: ${stap || 'starten'}` : 'Niet verbonden'}</span>
        <span>
          Laatste meting {beideVers == null ? '—' : `${beideVers} ms geleden`}
        </span>
      </div>

      <div className="verpak-kolommen verpak-blok">
        <PlatformKaart nummer={1} stand={standen[1]} />
        <PlatformKaart nummer={2} stand={standen[2]} />
      </div>

      <div className="card card-pad">
        <h3>Laatste rondes</h3>
        {rondes.length === 0 ? (
          <p className="hint">Nog geen meting. Verbind met de weegschaal op COM34.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th className="num">Ronde</th>
                <th className="num">Totaal</th>
                <th>Platform 1</th>
                <th className="num">Tijd</th>
                <th>Platform 2</th>
                <th className="num">Tijd</th>
              </tr>
            </thead>
            <tbody>
              {rondes.map((r) => (
                <tr key={r.nr}>
                  <td className="num">{r.nr}</td>
                  <td className="num">{r.totaal} ms</td>
                  <td>{r.w1}</td>
                  <td className="num">{r.ms1} ms</td>
                  <td>{r.w2}</td>
                  <td className="num">{r.ms2} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
