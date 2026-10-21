/**
 * Appels à l'API Enable Banking (accès DSP2 en lecture seule). Chaque appel est signé d'un
 * jeton JWT (RS256) avec la clé privée de l'application, qui ne quitte jamais le serveur : elle
 * vit dans `ENABLE_BANKING_PRIVATE_KEY`, l'identifiant de l'application dans
 * `ENABLE_BANKING_APP_ID`.
 */

const BASE_URL = 'https://api.enablebanking.com'
const TIMEOUT_MS = 30_000

/** Erreur de l'API ; `expired` : l'accès à la banque est fini, il faut le renouveler. */
export class BankApiError extends Error {
  readonly status: number
  readonly expired: boolean

  constructor(message: string, status: number, expired = false) {
    super(message)
    this.name = 'BankApiError'
    this.status = status
    this.expired = expired
  }
}

export function bankApiConfigured(): boolean {
  return Boolean(process.env.ENABLE_BANKING_APP_ID && process.env.ENABLE_BANKING_PRIVATE_KEY)
}

function credentials(): { appId: string; pem: string } {
  const appId = process.env.ENABLE_BANKING_APP_ID
  const pem = process.env.ENABLE_BANKING_PRIVATE_KEY
  if (!appId || !pem) {
    throw new BankApiError(
      "Enable Banking n'est pas configuré : les variables ENABLE_BANKING_APP_ID et ENABLE_BANKING_PRIVATE_KEY manquent.",
      0,
    )
  }
  return { appId, pem }
}

const base64url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

const utf8 = (text: string) => new TextEncoder().encode(text)

/** Longueur DER d'un élément ASN.1. */
function derLength(length: number): number[] {
  if (length < 0x80) return [length]
  const bytes: number[] = []
  for (let n = length; n > 0; n >>= 8) bytes.unshift(n & 0xff)
  return [0x80 | bytes.length, ...bytes]
}

/** Une clé « BEGIN RSA PRIVATE KEY » (PKCS#1), enveloppée en PKCS#8, seul format que Web Crypto importe. */
function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = [0x02, 0x01, 0x00]
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]
  const octets = [0x04, ...derLength(pkcs1.length), ...pkcs1]
  const body = [...version, ...rsaAlgorithm, ...octets]
  return Uint8Array.from([0x30, ...derLength(body.length), ...body])
}

async function signingKey(pem: string): Promise<CryptoKey> {
  // Une variable d'environnement saisie sur une ligne garde ses retours à la ligne en « \n ».
  const text = pem.replace(/\\n/g, '\n')
  const der: Uint8Array<ArrayBuffer> = Uint8Array.from(atob(text.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')), (c) => c.charCodeAt(0))
  const pkcs8 = text.includes('BEGIN RSA PRIVATE KEY') ? pkcs1ToPkcs8(der) : der
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
}

/** Jeton d'une heure, signé avec la clé de l'application. */
export async function bankApiToken(now = Date.now()): Promise<string> {
  const { appId, pem } = credentials()
  const iat = Math.floor(now / 1000)
  const header = base64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId })))
  const payload = base64url(utf8(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 })))
  const key = await signingKey(pem)
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, utf8(`${header}.${payload}`))
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`
}

/** Message lisible d'une réponse en erreur, et si elle dit que l'accès est fini. */
function failure(status: number, body: unknown): BankApiError {
  const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const detail = [fields.error, fields.message, fields.detail].find((x): x is string => typeof x === 'string')
  const text = `${detail ?? ''} ${typeof body === 'string' ? body : JSON.stringify(body ?? '')}`
  const expired = /expired|closed|revoked|invalid_session|session.*(not found|invalid)/i.test(text)
  if (expired) return new BankApiError("L'accès à la banque a expiré : il faut le renouveler.", status, true)
  if (status === 429) {
    return new BankApiError('La banque limite les lectures en arrière-plan (4 par jour) : nouvel essai au prochain passage.', status)
  }
  if (status === 401 || status === 403) {
    return new BankApiError(`Enable Banking refuse l'accès (${status}) : vérifier l'identifiant et la clé de l'application.`, status)
  }
  return new BankApiError(`Enable Banking a répondu ${status}${detail ? ` : ${detail}` : ''}.`, status)
}

export async function bankApi<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await bankApiToken()}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (error instanceof BankApiError) throw error
    throw new BankApiError(
      controller.signal.aborted ? "Enable Banking n'a pas répondu à temps." : `Enable Banking injoignable : ${String(error)}`,
      0,
    )
  } finally {
    clearTimeout(timer)
  }
  if (!response.ok) {
    const raw = await response.text().catch(() => '')
    let parsed: unknown = raw
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Réponse en texte brut : gardée telle quelle.
    }
    throw failure(response.status, parsed)
  }
  // Une suppression (`DELETE /sessions/…`) peut répondre sans corps.
  const text = await response.text()
  return (text ? JSON.parse(text) : null) as T
}
