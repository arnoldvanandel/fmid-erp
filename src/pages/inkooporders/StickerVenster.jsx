import { useEffect, useState } from 'react'
import MailVenster from '../../components/MailVenster'
import Modal from '../../components/Modal'
import { BONFIX, laadStickerBlokken, mailStickers } from '../../lib/stickers'

const TITEL = 'Stickers bestellen bij Bonfix'

// Stickers voor de BON-artikelen van een of meer inkooporders bestellen bij
// Bonfix, in één mail. De aantallen (+20, afgerond op 10) en Bonfix-nummers zijn
// voor deze mail nog aan te passen; Bonfix stuurt de stickers per blok naar de
// leverancier van die orders.
export default function StickerVenster({ inkooporderIds, profile, onKlaar, onVerstuurd }) {
  const [blokken, setBlokken] = useState(null)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)

  useEffect(() => {
    let actief = true
    laadStickerBlokken(inkooporderIds)
      .then((b) => actief && setBlokken(b))
      .catch((err) => actief && setFout(err.message))
    return () => {
      actief = false
    }
    // Eenmalig laden bij openen, zodat aangepaste aantallen niet terugspringen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function wijzigBlok(sleutel, updates) {
    setBlokken((lijst) => lijst.map((b) => (b.sleutel === sleutel ? { ...b, ...updates } : b)))
  }

  function wijzigRegel(blok, index, veld, waarde) {
    wijzigBlok(blok.sleutel, { regels: blok.regels.map((r, i) => (i === index ? { ...r, [veld]: waarde } : r)) })
  }

  async function versturen(ontvangers) {
    const teBestellen = blokken.map((b) => ({ ...b, regels: b.regels.filter((r) => Number(r.aantal) > 0) }))
    const leeg = teBestellen.find((b) => b.regels.length === 0)
    if (leeg) throw new Error(`Er zijn geen stickers om te bestellen voor ${leeg.naam}.`)
    const zonderNummer = teBestellen.flatMap((b) => b.regels).filter((r) => !String(r.bonfixNummer).trim())
    if (zonderNummer.length) {
      throw new Error(`Vul het Bonfix-nummer in bij ${[...new Set(zonderNummer.map((r) => r.artikelnummer))].join(', ')}.`)
    }
    const zonderAdres = teBestellen.find((b) => !b.afleveradres.trim())
    if (zonderAdres) throw new Error(`Vul het afleveradres in voor ${zonderAdres.naam}.`)
    setBezig(true)
    try {
      await mailStickers({
        blokken: teBestellen,
        ontvangers,
        gebruiker: profile?.naam || profile?.email,
        gebruikerEmail: profile?.email,
        handtekening: profile?.handtekening,
      })
      onVerstuurd?.()
      onKlaar()
    } finally {
      setBezig(false)
    }
  }

  if (!blokken) {
    return (
      <Modal title={TITEL} onClose={onKlaar} width={720}>
        {fout ? <div className="banner banner-danger">{fout}</div> : <div className="spinner" style={{ margin: '20px auto' }} />}
      </Modal>
    )
  }

  const eerderBesteld = blokken.flatMap((b) => b.orders).find((o) => o.stickersBesteldOp)
  return (
    <MailVenster
      titel={TITEL}
      standaardAdressen={[BONFIX.email]}
      eerderGemaildOp={eerderBesteld?.stickersBesteldOp}
      gebruikerEmail={profile?.email}
      bezig={bezig}
      width={720}
      buitenTestfase
      onVersturen={versturen}
      onAnnuleren={onKlaar}
    >
      {blokken.map((blok) => (
        <section key={blok.sleutel} style={{ marginBottom: 20 }}>
          <h3 style={{ margin: '0 0 2px' }}>{blok.naam}</h3>
          <p className="hint" style={{ margin: '0 0 8px' }}>
            {blok.orders.map((o) => o.ordernummer).join(', ')}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ marginBottom: 12 }}>
              <thead>
                <tr>
                  <th>Artikel</th>
                  <th>Bonfix nummer</th>
                  <th>Bonfix code</th>
                  <th className="num">Besteld</th>
                  <th className="num">Stickers</th>
                  <th>Eenheid</th>
                </tr>
              </thead>
              <tbody>
                {blok.regels.map((r, i) => (
                  <tr key={`${r.artikelnummer}|${r.eenheid}`} style={{ cursor: 'default' }}>
                    <td>{r.artikelnummer}</td>
                    <td>
                      <input
                        type="text"
                        aria-label={`Bonfix nummer ${r.artikelnummer}`}
                        value={r.bonfixNummer}
                        onChange={(e) => wijzigRegel(blok, i, 'bonfixNummer', e.target.value)}
                        style={{ width: 90 }}
                      />
                    </td>
                    <td>{r.bonfixCode}</td>
                    <td className="num">{r.besteld}</td>
                    <td className="num">
                      <input
                        type="number"
                        min="0"
                        step="10"
                        aria-label={`Aantal stickers ${r.artikelnummer}`}
                        value={r.aantal}
                        onChange={(e) => wijzigRegel(blok, i, 'aantal', e.target.value)}
                        style={{ width: 90, textAlign: 'right' }}
                      />
                    </td>
                    <td>{r.eenheid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={blok.zakjes}
                onChange={(e) => wijzigBlok(blok.sleutel, { zakjes: e.target.checked })}
                style={{ width: 'auto' }}
              />
              Ook een doos zakjes meesturen
            </label>
          </div>
          <div className="field">
            <label htmlFor={`sticker-adres-${blok.sleutel}`}>Afleveradres (Bonfix stuurt de stickers hierheen)</label>
            <textarea
              id={`sticker-adres-${blok.sleutel}`}
              rows={5}
              value={blok.afleveradres}
              onChange={(e) => wijzigBlok(blok.sleutel, { afleveradres: e.target.value })}
            />
            <span className="hint">Geen postbus. Wordt bij deze leverancier onthouden.</span>
          </div>
        </section>
      ))}
      <p className="hint">
        Stickers = besteld aantal + 20, afgerond op 10. Een ontbrekend Bonfix-nummer vul je vast in bij het artikel
        (tabblad Algemeen).
      </p>
    </MailVenster>
  )
}
