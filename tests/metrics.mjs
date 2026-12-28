// Use a separate DevTools session on the dedicated worker, not the page heap.
export async function collect(browser, page, profile) {
    const worker = page.workers().at(-1)
    const client = await browser.newBrowserCDPSession()
    try {
        const {targetInfos} = await client.send('Target.getTargets')
        const target = targetInfos.find((t) => t.type === 'worker' && t.url === worker.url())
        if (!target) throw Error('Missing dedicated worker target')
        const {sessionId} = await client.send('Target.attachToTarget', {targetId: target.targetId})
        const heap = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Missing heap sample')), 5000)
            client.on('Target.receivedMessageFromTarget', (event) => {
                if (event.sessionId !== sessionId) return
                const msg = JSON.parse(event.message)
                if (msg.id !== 1) return
                clearTimeout(timer)
                if (msg.error) reject(Error(msg.error.message))
                else resolve(msg.result)
            })
        })
        await client.send('Target.sendMessageToTarget', {
            sessionId,
            message: JSON.stringify({id: 1, method: 'Runtime.getHeapUsage'}),
        })
        const {usedSize, totalSize, backingStorageSize} = await heap
        const details = profile ? await worker.evaluate(() => self.measure()) : {}
        return {jsHeapUsed: usedSize, jsHeapCapacity: totalSize, backingStorageSize, ...details}
    } finally {
        await client.detach()
    }
}
