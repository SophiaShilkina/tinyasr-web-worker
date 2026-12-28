import {controller} from './controller.ts'
import {load} from './assets.ts'

declare const BUILD: string
declare const self: DedicatedWorkerGlobalScope

// Throw from a task so the owner receives an ErrorEvent even for async init.
function fatal() {
    setTimeout(() => {
        try {
            throw new Error('Worker protocol failure')
        } finally {
            self.close()
        }
    }, 0)
}

const receive = controller(
    BUILD,
    (signal) => load(BUILD, signal),
    (msg) => self.postMessage(msg),
    fatal,
)
self.onmessage = (event) => receive(event.data)
self.onmessageerror = () => receive(null)
