import assert from 'node:assert/strict'
import { createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import { connect } from 'node:tls'
import { Duplex } from 'node:stream'
import { pathToFileURL } from 'node:url'

export async function findTestRoom(code, address) {
  code = code.replaceAll('-', '')
  const derive = purpose => createHash('sha256').update('ManaTeca Duelli LAN v2').update(purpose).update(code).digest()
  const probe = Buffer.concat([Buffer.from('MDQ2'), randomBytes(16)])
  const packet = Buffer.concat([probe, createHmac('sha256', derive('query')).update(probe).digest()])
  const socket = createSocket('udp4')
  const timer = setTimeout(() => socket.close(), 6000)
  try {
    socket.bind(0)
    await once(socket, 'listening')
    socket.send(packet, 47644, address)
    const [response] = await Promise.race([
      once(socket, 'message'),
      once(socket, 'close').then(() => { throw Error('LAN discovery did not respond') }),
    ])
    assert.equal(response.subarray(0, 4).toString(), 'MDR2')
    const decipher = createDecipheriv('aes-256-gcm', derive('reply'), response.subarray(4, 16))
    decipher.setAAD(packet)
    decipher.setAuthTag(response.subarray(-16))
    return Buffer.concat([decipher.update(response.subarray(16, -16)), decipher.final()])
  } finally {
    clearTimeout(timer)
    try { socket.close() } catch { /* Already closed on timeout. */ }
  }
}

function read(socket, count) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(Error('TLS read timeout')), 5000)
    const closed = () => finish(Error('TLS connection closed'))
    function finish(error, value) {
      clearTimeout(timer)
      socket.off('readable', ready)
      socket.off('error', finish)
      socket.off('end', closed)
      if (error) reject(error)
      else resolve(value)
    }
    function ready() {
      const data = socket.read(count)
      if (data) finish(null, data)
    }
    socket.on('readable', ready)
    socket.once('error', finish)
    socket.once('end', closed)
    ready()
  })
}

export async function openTestGuest(code, playwrightPath, origin, serverPort, proxyPort) {
  const invite = JSON.parse(Buffer.from(code.slice('manateca-xmage-1.'.length), 'base64url'))
  const [host, port] = invite.address.split(':')
  return openGuest(invite, playwrightPath, origin, serverPort, proxyPort,
    async () => ({ host, port: Number(port) }))
}

export async function openRelayTestGuest(code, endpoint, playwrightPath, origin, serverPort, proxyPort) {
  const { WebSocket, createWebSocketStream } = await import(pathToFileURL(join(dirname(playwrightPath), '..', 'ws', 'wrapper.mjs')).href)
  const traffic = { connections: 0, binarySent: 0, binaryReceived: 0, bytesSent: 0, bytesReceived: 0 }
  const short = !code.startsWith('MTI-')
  let [id, secret] = short ? [code] : code.slice(4).split('.')
  async function request(signal, retain = false) {
    const socket = new WebSocket(endpoint, { handshakeTimeout: 8000, headers: { 'x-manateca-room': id } })
    try {
      await once(socket, 'open')
      traffic.connections++
      socket.send(JSON.stringify(signal))
      const [message] = await once(socket, 'message')
      const result = JSON.parse(message.toString())
      if (result.type === 'error') throw Error(result.message)
      return retain ? [result, socket] : result
    } catch (error) {
      socket.terminate()
      throw error
    } finally {
      if (!retain) socket.close()
    }
  }
  const resolved = await request({ type: short ? 'resolve_short' : 'resolve', code: id })
  if (short) {
    assert.equal(resolved.type, 'resolved_short')
    id = resolved.room
    secret = resolved.invite_key
  }
  const { invitation, resume } = resolved
  const sealed = Buffer.from(invitation, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(secret, 'base64url'), sealed.subarray(0, 12))
  decipher.setAAD(Buffer.from(id))
  decipher.setAuthTag(sealed.subarray(-16))
  const invite = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]))
  const guest = await openGuest(invite, playwrightPath, origin, serverPort, proxyPort, async () => {
    const { ticket } = await request({ type: 'resume', resume })
    const [paired, pipe] = await request({ type: 'guest', ticket }, true)
    assert.match(paired.type, /^paired(_flow)?$/)
    return { socket: paired.type === 'paired_flow' ? flowStream(pipe, traffic) : createWebSocketStream(pipe) }
  })
  return { ...guest, traffic }
}

function flowStream(pipe, traffic) {
  let waiting
  const socket = new Duplex({
    read() { pipe.resume() },
    write(data, _encoding, callback) {
      let offset = 0
      function next() {
        if (offset === data.length) return callback()
        const frame = data.subarray(offset, offset + 32768)
        offset += frame.length
        traffic.binarySent++
        traffic.bytesSent += frame.length
        waiting = { bytes: frame.length, next, callback }
        pipe.send(frame, error => { if (error) socket.destroy(error) })
      }
      next()
    },
    destroy(error, callback) {
      pipe.terminate()
      const pending = waiting
      waiting = undefined
      pending?.callback(error ?? Error('Relay disconnected'))
      callback(error)
    },
  })
  pipe.on('message', (data, binary) => {
    if (binary) {
      traffic.binaryReceived++
      traffic.bytesReceived += data.length
      const accepted = socket.push(data)
      pipe.send(JSON.stringify({ type: 'ack', bytes: data.length }))
      if (!accepted) pipe.pause()
    } else if (waiting) {
      const ack = JSON.parse(data)
      if (ack.type !== 'ack' || ack.bytes !== waiting.bytes) return socket.destroy(Error('Invalid relay acknowledgement'))
      const { next } = waiting
      waiting = undefined
      next()
    }
  })
  pipe.on('close', () => socket.destroy())
  pipe.on('error', error => socket.destroy(error))
  return socket
}

async function openGuest(invite, playwrightPath, origin, serverPort, proxyPort, transport) {
  const { WebSocket } = await import(pathToFileURL(join(dirname(playwrightPath), '..', 'ws', 'wrapper.mjs')).href)
  const cert = Buffer.from(invite.certificate).toString('base64')
  const ca = `-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----`
  async function authorize(mode) {
    const socket = connect({ ...await transport(), servername: 'manateca-xmage.local', ca })
    socket.setTimeout(6000, () => socket.destroy())
    try {
      await once(socket, 'secureConnect')
      const challenge = await read(socket, 32)
      const tag = createHmac('sha256', Buffer.from(invite.secret)).update(Buffer.from([mode])).update(challenge).digest()
      socket.write(Buffer.concat([Buffer.from([mode]), tag]))
      assert.equal((await read(socket, 1))[0], 0x4d)
      socket.setTimeout(0)
      return socket
    } catch (error) {
      socket.destroy()
      throw error
    }
  }
  const probe = await authorize(0)
  let token
  try { token = (await read(probe, 64)).toString('ascii') } finally { probe.destroy() }
  const connection = await authorize(1)
  const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/manateca`, { origin, createConnection: () => connection, handshakeTimeout: 8000 })
  const events = []
  const pending = new Map()
  let id = 0
  ws.on('message', raw => {
    const event = JSON.parse(raw.toString())
    events.push(event)
    pending.get(String(event.requestId))?.(event)
  })
  const send = (action, args = {}) => new Promise((resolve, reject) => {
    const requestId = String(++id)
    const timer = setTimeout(() => {
      pending.delete(requestId)
      reject(Error(`XMage command timed out: ${action}`))
    }, 10000)
    pending.set(requestId, result => {
      clearTimeout(timer)
      pending.delete(requestId)
      if (result.ok) resolve(result.data)
      else reject(Error(`XMage rejected ${action}: ${result.error ?? result.errorCode}`))
    })
    ws.send(JSON.stringify({ requestId, action, args }))
  })
  try {
    await once(ws, 'open')
    ws.send(JSON.stringify({ action: 'authenticate', token }))
    await send('connect', { host: '127.0.0.1', port: serverPort, username: 'TestOspite', password: '' })
    return { send, events, invite, close: () => ws.terminate() }
  } catch (error) {
    ws.terminate()
    throw error
  }
}
