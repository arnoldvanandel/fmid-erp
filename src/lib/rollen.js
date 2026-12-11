import { matchPath } from 'react-router-dom'

// Rollen van gebruikers (users/{uid}.role). De echte afscherming staat in
// firestore.rules, storage.rules en functions/; houd die gelijk aan dit bestand.
export const ROL_LABELS = {
  wachtend: 'Wacht op goedkeuring',
  magazijn: 'Magazijn',
  invoer: 'Invoer',
  admin: 'Beheerder',
}

const ACTIEVE_ROLLEN = ['magazijn', 'invoer', 'admin']

// De enige schermen voor de rol "magazijn". Het menu (Layout) en de routes
// (ProtectedRoute) gebruiken allebei deze lijst: een scherm dat hier niet in
// staat, is voor het magazijn dicht.
const MAGAZIJN_SCHERMEN = [
  '/',
  '/picklijsten',
  '/picklijsten/rapporten',
  '/picklijsten/rapport/:rapportId',
  '/picklijsten/:klantId',
  '/picklijsten/:klantId/mobiel',
  '/picklijsten/:klantId/rapport',
  '/picklijsten/:klantId/inpakken',
  '/picklijsten/:klantId/inpakken-scan',
  '/picklijsten/:klantId/inpaklijst',
  '/picklijsten/:klantId/inpakrapport',
  '/palletbonnen',
  '/palletbonnen/:id',
  '/palletbonnen/:id/afdruk',
  '/voorraad',
  '/voorraad/mutaties',
  '/voorraad/inboeken',
  '/voorraad/op-voorraad',
  '/voorraad/op-voorraad/rapport',
  '/inkooporders/ontvangst',
  '/inkooporders/ontvangst/rapporten',
  '/inkooporders/ontvangst/rapport/:id',
  '/verkooporders/openstaand',
  '/montage',
  '/montage/sessies',
  '/montage/materiaal',
  '/montage/handleiding',
  '/verpakken',
  '/verpakken/weegschaal',
  '/verpakken/voorschriften',
  '/verpakken/voorschriften/nieuw',
  '/labels',
  '/postnl',
  '/locaties',
  '/looproute',
]

export function isActieveRol(rol) {
  return ACTIEVE_ROLLEN.includes(rol)
}

export function magScherm(rol, pad) {
  if (rol !== 'magazijn') return true
  return MAGAZIJN_SCHERMEN.some((patroon) => matchPath(patroon, pad))
}

export function startScherm(rol) {
  return rol === 'magazijn' ? '/picklijsten' : '/inkooporders'
}
