import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { formatDateTime, formatNumber } from '../../lib/format'
import { dozenVanRapport, laadInpakrapport, laadInpakrapportOpId } from '../../lib/inpakrapport'
import '../inkooporders/afdruk.css'

function aantal(v) {
  return formatNumber(v, Number.isInteger(Number(v)) ? 0 : 2)
}

function orderTekst(regel) {
  const nums = (regel?.ordernummers || [regel?.ordernummer]).filter(Boolean)
  return nums.length ? nums.join(' · ') : '—'
}

function kgTekst(kg) {
  const n = Number(kg)
  if (!Number.isFinite(n) || n <= 0) return ''
  return `${n.toLocaleString('nl-NL', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg`
}

function DoosGewicht({ info }) {
  if (!info?.eindKg) return null
  return (
    <span style={{ fontWeight: 400, fontSize: '0.85em', marginLeft: 8 }}>
      · gewogen {kgTekst(info.eindKg)}
      {info.geslotenOp ? ` · ${formatDateTime(info.geslotenOp)}` : ''}
      {info.door ? ` · ${info.door}` : ''}
      {info.afwijkingGeaccepteerd ? ' · gewichtsafwijking geaccepteerd' : ''}
    </span>
  )
}

// Overzicht van wat ingepakt is: per doos, met picklocatie en verkooporder(s).
export default function InpakrapportAfdruk() {
  const { klantId: klantIdUitPad, rapportId } = useParams()
  const [rapport, setRapport] = useState(null)
  const klantId = klantIdUitPad || rapport?.klantId || ''
  const [error, setError] = useState(null)
  const [pdfFout, setPdfFout] = useState(null)
  const [pdfBezig, setPdfBezig] = useState(false)

  async function downloadPdf() {
    const pagina = document.querySelector('.ontvangst-pagina')
    if (!pagina || pdfBezig) return
    setPdfBezig(true)
    setPdfFout(null)
    const schaduw = pagina.style.boxShadow
    pagina.style.boxShadow = 'none'
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
      await Promise.all(
        [...pagina.querySelectorAll('img')].map((img) => (img.complete ? null : img.decode().catch(() => null)))
      )
      await document.fonts?.ready
      const canvas = await html2canvas(pagina, { scale: 2, backgroundColor: '#ffffff', useCORS: true })
      const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
      const paginaHoogtePx = Math.round((canvas.width * 297) / 210)
      const stuk = document.createElement('canvas')
      stuk.width = canvas.width
      stuk.height = paginaHoogtePx
      const ctx = stuk.getContext('2d')
      for (let y = 0; y < canvas.height - 2; y += paginaHoogtePx) {
        if (y > 0) pdf.addPage()
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, stuk.width, stuk.height)
        ctx.drawImage(canvas, 0, -y)
        pdf.addImage(stuk.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297)
      }
      const naam = `Inpakrapport ${rapport.klantcode || ''}`.trim().replace(/[/:]+/g, '-')
      pdf.save(`${naam}.pdf`)
    } catch (err) {
      setPdfFout(err.message || 'De PDF kon niet worden gemaakt.')
    } finally {
      pagina.style.boxShadow = schaduw
      setPdfBezig(false)
    }
  }

  useEffect(() => {
    let actief = true
    setError(null)
    ;(rapportId ? laadInpakrapportOpId(rapportId) : laadInpakrapport(klantIdUitPad))
      .then((r) => {
        if (!actief) return
        if (!r || !(r.regels || []).length) {
          setError('Er is nog geen inpakrapport. Pak eerst in op de telefoon.')
        } else setRapport(r)
      })
      .catch((err) => actief && setError(err.message))
    return () => {
      actief = false
    }
  }, [klantIdUitPad, rapportId])

  useEffect(() => {
    if (rapport?.klantcode) document.title = `Inpakrapport ${rapport.klantcode}`
  }, [rapport])

  const dozen = useMemo(() => dozenVanRapport(rapport?.regels || []), [rapport])
  const ordernummers = useMemo(() => {
    const set = new Set()
    for (const r of rapport?.regels || []) {
      for (const n of r.ordernummers || [r.ordernummer]) {
        if (n) set.add(n)
      }
    }
    return [...set].sort((a, b) => String(a).localeCompare(String(b), 'nl', { numeric: true }))
  }, [rapport])

  if (error) {
    return (
      <div className="center-screen">
        <div className="banner banner-danger">{error}</div>
        <Link className="btn btn-secondary" to="/picklijsten" style={{ marginTop: 12 }}>
          Terug naar picklijsten
        </Link>
      </div>
    )
  }
  if (!rapport) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    )
  }

  return (
    <div className="afdruk-scherm magazijn-afdruk ontvangst-afdruk">
      <div className="afdruk-toolbar" style={{ gap: 8 }}>
        <Link className="btn btn-secondary" to="/picklijsten">
          Terug
        </Link>
        <Link className="btn btn-secondary" to="/picklijsten/inpakrapporten">
          Inpakrapporten
        </Link>
        {!rapportId && (
          <Link className="btn btn-secondary" to={`/picklijsten/${encodeURIComponent(klantId)}/inpaklijst`}>
            Inpaklijst
          </Link>
        )}
        <button type="button" className="btn btn-primary" onClick={downloadPdf} disabled={pdfBezig}>
          {pdfBezig ? 'PDF…' : 'PDF'}
        </button>
      </div>
      {pdfFout && (
        <div className="banner banner-danger" style={{ maxWidth: '210mm', margin: '0 auto 12px' }}>
          {pdfFout}
        </div>
      )}

      <div className="ontvangst-pagina">
        <div className="doc-kop">
          <div className="doc-titelblok">
            <h1 className="doc-titel">Inpakrapport</h1>
            <div className="doc-nummer">
              {rapport.klantcode}
              {rapport.klantNaam ? ` — ${rapport.klantNaam}` : ''}
            </div>
            <div className="doc-datum">
              Ingepakt {formatDateTime(rapport.ingepaktOp)}
              {rapport.gebruiker ? ` · ${rapport.gebruiker}` : ''}
              {` · ${dozen.length} ${dozen.length === 1 ? 'doos' : 'dozen'}`}
              {rapport.methode === 'scan' ? ' · gescand en gewogen' : ''}
            </div>
          </div>
          <img src="/fmid-logo.png" alt="FMID" className="ontvangst-logo" />
        </div>

        <p className="doc-instructie">
          Wat in welke doos zit, vanaf welke picklocatie, voor welke verkooporder.
          {ordernummers.length ? ` Orders: ${ordernummers.join(' · ')}.` : ''}
        </p>

        {(rapport.tekorten || []).length > 0 && (
          <p className="doc-instructie">
            <strong>Afgerond met tekort:</strong>{' '}
            {rapport.tekorten.map((t) => `${t.artikelnummer} ${aantal(t.tekort)} ${t.eenheid || ''}`.trim()).join(' · ')}
          </p>
        )}

        {dozen.length === 0 ? (
          <p className="doc-instructie">Er staat nog niets in een doos.</p>
        ) : (
          dozen.map(([doos, regels]) => (
            <section key={doos} className="inpakrapport-doos">
              <h2 className="pick-kop">
                Doos {doos}
                <DoosGewicht info={(rapport.dozenInfo || []).find((d) => String(d.doos) === String(doos))} />
              </h2>
              <table className="ontvangst-tabel">
                <thead>
                  <tr>
                    <th>Locatie</th>
                    <th>Verkooporder</th>
                    <th>Artikelnr.</th>
                    <th>Omschrijving</th>
                    <th className="num">Aantal</th>
                    <th>Eenh.</th>
                  </tr>
                </thead>
                <tbody>
                  {regels.map((r, i) => (
                    <tr key={`${r.artikelnummer}-${i}`}>
                      <td className="ontvangst-locatie pickrapport-locatie">{r.locatieCode || '—'}</td>
                      <td className="doc-nowrap">{orderTekst(r)}</td>
                      <td>
                        <div className="ontvangst-nummer">{r.artikelnummer}</div>
                      </td>
                      <td>{r.artikelnaam || ''}</td>
                      <td className="num">{aantal(r.aantal)}</td>
                      <td className="doc-nowrap">{r.eenheid || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
