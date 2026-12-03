import { formatNumber } from '../../lib/format'
import { dozenVanRegel, stuksVanRegel, totaalDozen } from '../../lib/palletbonnen'
import { datumLang } from '../inkooporders/bedrijf'
import Briefpapier from '../inkooporders/Briefpapier'
import { Veld } from '../inkooporders/documentDelen'
import '../inkooporders/afdruk.css'

function aantal(v) {
  if (v === '' || v === null || v === undefined) return ''
  return formatNumber(v, Number.isInteger(Number(v)) ? 0 : 2)
}

// Palletbon (verzendformulier SOP-FM-008) op het FMID-briefpapier: wat er op
// één pallet staat, per artikel volle dozen, aantal per doos en rest-doos.
export default function PalletbonDocument({ bon }) {
  const regels = bon.regels || []
  const dozen = totaalDozen(regels)
  return (
    <Briefpapier>
      <div className="doc-kop">
        <div className="doc-titelblok">
          <h1 className="doc-titel">Palletbon</h1>
          <div className="doc-nummer">{bon.palletnummer}</div>
          <div className="doc-datum">{datumLang(bon.datum)}</div>
        </div>
      </div>

      <div className="doc-gegevens">
        <Veld label="Pallet nummer">{bon.palletnummer}</Veld>
        <Veld label="Datum">{datumLang(bon.datum)}</Veld>
        <Veld label="Klant">{[bon.klantcode, bon.klantNaam].filter(Boolean).join(' — ')}</Veld>
        <Veld label="FMI order nr.">{bon.ordernummer}</Veld>
        <Veld label="Totaal aantal dozen">{String(dozen)}</Veld>
        <Veld label="Geteld op de pallet">
          {bon.getelDozen === null || bon.getelDozen === undefined || bon.getelDozen === '' ? '' : String(bon.getelDozen)}
        </Veld>
        <Veld label="Pakbon gemaakt">{bon.pakbonGemaakt ? 'Ja' : 'Nee'}</Veld>
        <Veld label="Status">{bon.status === 'afgerond' ? 'Afgerond' : 'Open'}</Veld>
      </div>

      <table className="doc-regels">
        <thead>
          <tr>
            <th className="doc-pos">Nr.</th>
            <th>Artikelnummer</th>
            <th>Omschrijving</th>
            <th className="num">Volle dozen</th>
            <th className="num">Per volle doos</th>
            <th className="num">Rest doos</th>
            <th className="num">Dozen regel</th>
            <th className="num">Stuks</th>
          </tr>
        </thead>
        <tbody>
          {regels.map((r, i) => (
            <tr key={r.sleutel || i}>
              <td className="doc-pos">{i + 1}</td>
              <td className="doc-artikelnummer doc-nowrap">{r.artikelnummer}</td>
              <td>{r.artikelnaam}</td>
              <td className="num">{aantal(Math.floor(Number(r.volleDozen) || 0))}</td>
              <td className="num">{aantal(r.perDoos)}</td>
              <td className="num">{Number(r.rest) > 0 ? aantal(r.rest) : ''}</td>
              <td className="num doc-artikelnummer">{dozenVanRegel(r)}</td>
              <td className="num">{Number(r.perDoos) > 0 || Number(r.rest) > 0 ? aantal(stuksVanRegel(r)) : ''}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td></td>
            <td colSpan={5} className="doc-klein">
              Totaal aantal dozen
            </td>
            <td className="num doc-artikelnummer">{dozen}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </Briefpapier>
  )
}
