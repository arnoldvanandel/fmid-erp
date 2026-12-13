import { useCallback, useEffect, useRef, useState } from 'react'
import { RANGER_INSTELLING, leesRangerRegel, maakRegelStroom, stuurRanger } from './rangerLezen'

export const rangerOndersteund = typeof navigator !== 'undefined' && 'serial' in navigator

const NAAR_KILO = { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125 }

function wacht(ms) {
  return new Promise((klaar) => setTimeout(klaar, ms))
}

// Volgende regel, of null als de schaal niet op tijd antwoordt.
async function regel(stroom) {
  try {
    return await stroom.volgende()
  } catch (e) {
    if (e.message === 'timeout') return null
    throw e
  }
}

// Schakelt naar `platform`. Met Auto Print aan kunnen er nog gewichtsregels
// voor de `OK!` binnenkomen; die slaan we over.
async function schakel(stroom, port, platform) {
  stroom.leeg()
  await stuurRanger(port, `SNS ${platform}`)
  for (let i = 0; i < 20; i += 1) {
    const antwoord = await regel(stroom)
    if (antwoord === null) return false
    if (antwoord === 'OK!') return true
  }
  return false
}

// Leest één platform van de Ranger 7000 zo vaak als de schaal antwoordt
// (SNS bij het wisselen, daarna steeds IP). `meting.kg` is het brutogewicht
// op de schaal (of netto + schaaltarra), `meting.stabiel` is false zolang
// de schaal een '?' stuurt.
export function useRanger(platform) {
  const [meting, setMeting] = useState(null)
  const [verbonden, setVerbonden] = useState(false)
  const [fout, setFout] = useState(null)
  const sessie = useRef(null)
  const gewenst = useRef(platform)

  useEffect(() => {
    gewenst.current = platform
  }, [platform])

  const verbreek = useCallback(async () => {
    const s = sessie.current
    if (!s) return
    s.stop = true
    await s.stroom.sluit()
    await s.port.close().catch(() => {})
  }, [])

  const lees = useCallback(async (s) => {
    let actief = null
    try {
      while (!s.stop) {
        if (gewenst.current !== actief) {
          setMeting(null)
          if (!(await schakel(s.stroom, s.port, gewenst.current))) {
            setFout(`Platform ${gewenst.current} antwoordt niet.`)
            await wacht(500)
            continue
          }
          actief = gewenst.current
        }
        s.stroom.leeg()
        await stuurRanger(s.port, 'IP')
        const antwoord = await regel(s.stroom)
        if (s.stop) break
        if (antwoord === null) {
          setFout('Geen antwoord van de weegschaal.')
          continue
        }
        const m = leesRangerRegel(antwoord)
        if (m.soort !== 'gewicht') continue
        // Bruto = wat er fysiek op de schaal ligt. Netto is al zonder eventuele
        // schaaltarra; montage/inpak trekken zelf zakje/doos af. Bij actieve
        // schaaltarra zou netto + software-tarra dubbel aftrekken (~zakgewicht te licht).
        const naarKg = (deel) => {
          if (!deel) return null
          const f = NAAR_KILO[deel.eenheid]
          return f ? deel.waarde * f : null
        }
        const brutoKg = naarKg(m.bruto)
        const nettoKg = naarKg(m.netto)
        const schaalTarraKg = naarKg(m.tarra)
        let kg = brutoKg
        if (kg == null && nettoKg != null) {
          kg = schaalTarraKg != null ? nettoKg + schaalTarraKg : nettoKg
        }
        if (kg == null) {
          setFout('Zet de weegschaal op kg of g (niet op stuks tellen).')
          continue
        }
        setFout(null)
        setMeting({
          kg,
          weergave: m.bruto || m.netto,
          stabiel: !antwoord.includes('?'),
          platform: actief,
        })
      }
    } catch {
      if (!s.stop) setFout('De verbinding met de weegschaal is verbroken.')
    } finally {
      await s.stroom.sluit().catch(() => {})
      await s.port.close().catch(() => {})
      if (sessie.current === s) sessie.current = null
      setVerbonden(false)
      setMeting(null)
    }
  }, [])

  const open = useCallback(
    async (port) => {
      if (sessie.current) return
      await port.open(RANGER_INSTELLING)
      const s = { port, stroom: maakRegelStroom(port), stop: false }
      sessie.current = s
      setFout(null)
      setVerbonden(true)
      lees(s)
    },
    [lees]
  )

  // Eerder gekozen poort meteen weer openen.
  useEffect(() => {
    if (!rangerOndersteund) return undefined
    let weg = false
    navigator.serial
      .getPorts()
      .then((ports) => (!weg && ports.length === 1 ? open(ports[0]) : null))
      .catch(() => {
        if (!weg) setFout('De weegschaal is niet te openen. Is een ander venster of programma ermee verbonden?')
      })
    return () => {
      weg = true
      verbreek()
    }
  }, [open, verbreek])

  async function verbind() {
    setFout(null)
    try {
      await open(await navigator.serial.requestPort())
    } catch (e) {
      if (e.name !== 'NotFoundError') {
        setFout('De weegschaal is niet te openen. Is een ander venster of programma ermee verbonden?')
      }
    }
  }

  return { meting, verbonden, fout, verbind, verbreek }
}
