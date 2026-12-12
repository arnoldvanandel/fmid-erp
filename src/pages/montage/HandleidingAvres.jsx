import { Link } from 'react-router-dom'
import './handleidingAvres.css'

function Stap({ nummer, titel, children, foto, fotoAlt }) {
  return (
    <section className="card card-pad avres-stap" id={`stap-${nummer}`}>
      <div className="avres-stap-kop">
        <span className="avres-stap-nr" aria-hidden="true">
          {nummer}
        </span>
        <h2>{titel}</h2>
      </div>
      <div className={'avres-stap-inhoud' + (foto ? '' : ' zonder-foto')}>
        <div className="avres-stap-tekst">{children}</div>
        {foto && (
          <figure className="avres-stap-foto">
            <img src={foto} alt={fotoAlt || ''} />
          </figure>
        )}
      </div>
    </section>
  )
}

export default function HandleidingAvres() {
  return (
    <div className="content avres-handleiding">
      <div className="page-header">
        <div>
          <h1>Handleiding Avres verpakken</h1>
          <div className="page-header-sub">
            Stap voor stap: zakjes vullen op gewicht, dozen controleren en sessies afsluiten
          </div>
        </div>
        <Link to="/montage" className="btn btn-primary">
          Naar montage
        </Link>
      </div>

      <div className="card card-pad avres-intro">
        <p>
          Onder <strong>Avres verpakken</strong> werk je met de Ohaus Ranger-weegschaal in Chrome of Edge.
          Eerst weeg je het verpakkingsmateriaal (eenmalig), daarna scan je een artikel en vul je zakjes en dozen
          op gewicht. Aan het eind sluit je de montagesessie af.
        </p>
        <nav className="avres-inhoud" aria-label="Inhoud">
          <a href="#stap-1">1. Eenmalig klaarzetten</a>
          <a href="#stap-2">2. Weegschaal verbinden</a>
          <a href="#stap-3">3. Artikel kiezen</a>
          <a href="#stap-4">4. Zakje vullen</a>
          <a href="#stap-5">5. Doos vullen</a>
          <a href="#stap-6">6. Sticker plakken</a>
          <a href="#stap-7">7. Rest en sessie</a>
        </nav>
      </div>

      <Stap nummer={1} titel="Eenmalig klaarzetten">
        <ul>
          <li>
            Vul op het <Link to="/artikelen">artikel</Link> in: stuks per zakje, stuks per doos, soort zakje
            (klein/groot) en gewicht per stuk.
          </li>
          <li>
            Weeg één keer de lege materialen op{' '}
            <Link to="/montage/materiaal">Verpakkingsmateriaal</Link>: klein zakje, groot zakje en de bruine
            doos. Die tarra wordt automatisch meegenomen.
          </li>
          <li>Optioneel: voeg een productfoto toe op Montage of bij Verpakken doos, zodat je ziet welk artikel het is.</li>
        </ul>
      </Stap>

      <Stap
        nummer={2}
        titel="Weegschaal verbinden"
        foto="/handleiding/avres/avres-01-weegschaal.jpg"
        fotoAlt="Weegschaal verbinden met de computer"
      >
        <ul>
          <li>
            Open <Link to="/montage">Montage</Link> in <strong>Chrome</strong> of <strong>Edge</strong> (andere
            browsers kunnen geen weegschaal lezen).
          </li>
          <li>
            Kies het juiste <strong>platform</strong>: 1 (klein) of 2 (groot).
          </li>
          <li>
            Klik op <strong>Weegschaal verbinden</strong> en selecteer de Ohaus Ranger in het browserscherm.
          </li>
          <li>
            Test desgewenst eerst op <Link to="/verpakken/weegschaal">Weegschaal test</Link>.
          </li>
        </ul>
      </Stap>

      <Stap
        nummer={3}
        titel="Artikel kiezen"
        foto="/handleiding/avres/montage-scherm.png"
        fotoAlt="Montagescherm met artikel A106"
      >
        <ul>
          <li>
            Scan de barcode van zakje of doos, of typ het artikelnummer, en klik <strong>Kies</strong>.
          </li>
          <li>Rechts zie je hoeveel zakjes er in de doos horen en hoeveel stuks er al in deze sessie zijn ingepakt.</li>
          <li>
            Scan je een <em>ander</em> artikel terwijl er al werk is, dan vraagt de app of je de huidige
            montagesessie wilt afsluiten.
          </li>
        </ul>
      </Stap>

      <Stap
        nummer={4}
        titel="Zakje vullen tot groen"
        foto="/handleiding/avres/avres-02-zakje.jpg"
        fotoAlt="Zakje vullen tot de status groen is"
      >
        <ul>
          <li>Leg het (lege) zakje op de schaal en vul tot het juiste aantal stuks.</li>
          <li>
            Het grote vlak wordt <strong className="avres-goed">groen</strong> als het gewicht klopt: dan mag je
            sealen.
          </li>
          <li>
            Wordt het <strong className="avres-fout">rood</strong>, dan staat er hoeveel stuks te weinig of te
            veel (of gram te licht/te zwaar). De kleurbalk toont <strong>X / Y stuks</strong>.
          </li>
          <li>Haal het zakje van de schaal: dan telt het mee in de doos.</li>
        </ul>
      </Stap>

      <Stap
        nummer={5}
        titel="Doos vullen en wegen"
        foto="/handleiding/avres/avres-03-doos.jpg"
        fotoAlt="Zakjes in een doos op de weegschaal"
      >
        <ul>
          <li>Vul door tot de doos vol is (bijv. 10 / 10 zakjes).</li>
          <li>Zet de volle doos op de weegschaal. Groen = gewicht klopt; rood = te weinig of te veel stuks.</li>
          <li>
            Klopt het: haal de doos van de schaal. Je kunt ook handmatig <strong>Doos klaar</strong> kiezen.
          </li>
          <li>
            Met <strong>−1 / +1 zakje</strong> of <strong>Doos opnieuw</strong> corrigeer je de teller als iets
            misging.
          </li>
        </ul>
      </Stap>

      <Stap
        nummer={6}
        titel="Sticker op de doos"
        foto="/handleiding/avres/avres-04-sticker.jpg"
        fotoAlt="Sticker plakken op de doos"
      >
        <ul>
          <li>Rechtsonder staat waar de sticker moet: bijv. korte of lange zijde rechts.</li>
          <li>Gebruik de foto als voorbeeld. Hieronder zie je beide locaties.</li>
        </ul>
        <div className="avres-sticker-voorbeelden">
          <figure>
            <img src="/handleiding/avres/sticker-korte-zijde.jpg" alt="Sticker op korte zijde rechts" />
            <figcaption>Korte zijde rechts</figcaption>
          </figure>
          <figure>
            <img src="/handleiding/avres/sticker-lange-zijde.jpg" alt="Sticker op lange zijde rechts" />
            <figcaption>Lange zijde rechts</figcaption>
          </figure>
        </div>
      </Stap>

      <Stap
        nummer={7}
        titel="Rest en sessie afsluiten"
        foto="/handleiding/avres/avres-05-sessie.jpg"
        fotoAlt="Montagesessie afsluiten met overzicht"
      >
        <ul>
          <li>
            <strong>Restzak:</strong> zet “Stuks in dit zakje” lager dan het volle aantal. De weging gebruikt dat
            doel.
          </li>
          <li>
            <strong>Restdoos:</strong> te weinig zakjes voor een volle doos? Klik <strong>Restdoos wegen</strong>.
            Alleen de zakjes die erin zitten worden gecontroleerd.
          </li>
          <li>
            Klaar met dit artikel? Klik <strong>Montagesessie afsluiten</strong>. Bevestig in de dialoog. Dozen,
            stuks, datum en tijd worden opgeslagen.
          </li>
          <li>
            Terugkijken: <Link to="/montage/sessies">Montage sessies</Link> — filter op week of artikel.
          </li>
        </ul>
      </Stap>

      <div className="card card-pad avres-tips">
        <h2>Tips</h2>
        <ul>
          <li>Wacht tot de schaal stilstaat (geen badge “beweegt”) voordat je op groen afgaat.</li>
          <li>Rood bij “10/10” kan betekenen dat het gewicht van de doos niet klopt: er ontbreken stuks, ook al is de zakjesteller vol.</li>
          <li>Zakjes die nog niet in een afgewogen doos zitten, tellen niet mee als je de sessie afsluit — weeg eerst een restdoos.</li>
        </ul>
        <div className="avres-links">
          <Link to="/montage" className="btn btn-primary">
            Montage openen
          </Link>
          <Link to="/montage/materiaal" className="btn btn-secondary">
            Verpakkingsmateriaal
          </Link>
          <Link to="/montage/sessies" className="btn btn-secondary">
            Montage sessies
          </Link>
        </div>
      </div>
    </div>
  )
}
