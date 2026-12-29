import awsLambdaFastify from '@fastify/aws-lambda'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'

const app = buildApp(loadConfig(process.env))

export const handler = awsLambdaFastify(app, {
  // Answer when the response is ready. Otherwise Lambda waits until the idle database connections close,
  // which adds ten seconds to every request.
  callbackWaitsForEmptyEventLoop: false,
  // Sent base64-encoded; everything else the API serves is text.
  binaryMimeTypes: [
    'image/png',
    'image/jpeg',
    'image/x-icon',
    'image/vnd.microsoft.icon',
    'font/woff',
    'font/woff2',
    'application/octet-stream',
  ],
})
