// Seriële I/O naar Toshiba B-472 (RS-232), zonder Python.
import { SerialPort } from 'serialport'

export function esc(cmd) {
  return Buffer.concat([Buffer.from([0x1b]), Buffer.from(String(cmd), 'latin1'), Buffer.from([0x0a, 0x00])])
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Open COM-poort; DTR/RTS hoog (nodig als de kabel pin 20 van de printer voedt). */
export async function openCom(com, baud = 19200) {
  const path = String(com || 'COM5').toUpperCase().match(/^COM\d+$/i)
    ? String(com).toUpperCase()
    : `COM${String(com).replace(/\D/g, '') || '5'}`
  const ser = new SerialPort({
    path,
    baudRate: Number(baud) || 19200,
    dataBits: 8,
    parity: 'none',
    stopBits: 1,
    rtscts: false,
    xonxoff: false,
    autoOpen: false,
  })
  await new Promise((resolve, reject) => {
    ser.open((err) => (err ? reject(err) : resolve()))
  })
  await new Promise((resolve, reject) => {
    ser.set({ dtr: true, rts: true }, (err) => (err ? reject(err) : resolve()))
  })
  await sleep(150)
  return ser
}

/**
 * Schrijf met XON/XOFF. Brug 6↔20 zit vaak alleen op de printer-DB25: de PC ziet
 * DSR dan altijd False. Alleen op DSR wachten als die bij start al High is.
 */
export async function schrijfMetFlow(ser, data, chunk = 512) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  let i = 0
  let gepauzeerd = false
  let wachtOpDsr = false
  try {
    wachtOpDsr = Boolean(ser.dsr)
  } catch {
    wachtOpDsr = false
  }

  while (i < buf.length) {
    const wachtend = ser.readableLength || 0
    if (wachtend > 0) {
      const binnen = ser.read(wachtend) || Buffer.alloc(0)
      if (binnen.includes(0x13)) gepauzeerd = true
      if (binnen.includes(0x11)) gepauzeerd = false
    }
    let dsrHoog = true
    if (wachtOpDsr) {
      try {
        dsrHoog = Boolean(ser.dsr)
      } catch {
        dsrHoog = true
      }
    }
    if (gepauzeerd || !dsrHoog) {
      await sleep(20)
      continue
    }
    const n = Math.min(chunk, buf.length - i)
    const stuk = buf.subarray(i, i + n)
    await new Promise((resolve, reject) => {
      ser.write(stuk, (err) => (err ? reject(err) : resolve()))
    })
    i += n
  }
  await new Promise((resolve, reject) => {
    ser.drain((err) => (err ? reject(err) : resolve()))
  })
}

export async function stuurJob(com, baud, job) {
  const ser = await openCom(com, baud)
  const t0 = Date.now()
  try {
    await schrijfMetFlow(ser, job)
    return { bytes: job.length, ms: Date.now() - t0 }
  } finally {
    await new Promise((resolve) => ser.close(() => resolve()))
  }
}
