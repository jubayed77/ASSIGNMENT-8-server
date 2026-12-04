import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'

async function withServer(app, fn) {
    const server = app.listen(0)
    await once(server, 'listening')
    try {
        const address = server.address()
        const port = typeof address === 'object' && address ? address.port : 0
        return await fn(`http://127.0.0.1:${port}`)
    } finally {
        await new Promise((resolve) => server.close(resolve))
    }
}

test('app can be imported without crashing (no DB needed at import time)', async () => {
    const { default: app } = await import('../index.js')
    assert.ok(app, 'default export should be the Express app')
})

test('health check GET / responds 200 without a database', async () => {
    const { default: app } = await import('../index.js')

    await withServer(app, async (base) => {
        const res = await fetch(`${base}/`)
        assert.equal(res.status, 200)

        const body = await res.json()
        assert.equal(body.message, 'Server is running fine!')
    })
})
