// Prints a new set of secrets as JSON. deploy.sh writes it to a private temporary file, stores it in
// Secrets Manager once, and deletes the file.
import { randomBytes } from 'node:crypto'
import { calculateJwkThumbprint, exportJWK, generateKeyPair } from 'jose'

// base64url needs no escaping inside a connection string and is accepted by RDS.
const password = () => randomBytes(24).toString('base64url')

const { privateKey } = await generateKeyPair('ES256', { extractable: true })
const jwk = await exportJWK(privateKey)
const kid = await calculateJwkThumbprint(jwk)

process.stdout.write(
  JSON.stringify({
    dbOwnerPassword: password(),
    dbAppPassword: password(),
    dbIngestPassword: password(),
    // CloudFront sends it to the API, which refuses requests that did not come that way.
    originSecret: password(),
    jwtPrivateJwk: JSON.stringify({ ...jwk, kid, alg: 'ES256', use: 'sig' }),
  }),
)
