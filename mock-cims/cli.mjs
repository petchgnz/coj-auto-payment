import { startMockCimsServer } from './server.ts'

const port = Number(process.env['MOCK_CIMS_PORT'] ?? 4567)

const instance = await startMockCimsServer({ port })
console.log(`Mock CIMS Server running at ${instance.paymentPageUrl}`)
console.log('Press Ctrl+C to stop.')

const shutdown = async () => {
  await instance.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
