import {check, Failure, record, type Word} from './protocol.ts'

function words(input: unknown): Word[] {
    check(Array.isArray(input), 'ENGINE')
    return Array.from(input, (item) => {
        check(record(item), 'ENGINE')
        const {text, start, end, join} = item
        check(
            typeof text === 'string' &&
            text.length > 0 &&
            typeof start === 'number' &&
            typeof end === 'number' &&
            Number.isFinite(start) &&
            Number.isFinite(end) &&
            start >= 0 &&
            end >= start &&
            (!('join' in item) || join === true),
            'ENGINE',
        )
        return join ? {text, start, end, join: true} : {text, start, end}
    })
}

// Build a new snapshot privately. A malformed suffix invalidates the entire call.
export function normalize(events: unknown, previous: Word[], final = false) {
    check(Array.isArray(events), 'ENGINE')
    let draft = previous
    const commits: Word[][] = []
    for (const event of events) {
        check(record(event) && typeof event.type === 'string', 'ENGINE')
        switch (event.type) {
            case 'partial':
                draft = words(event.open).concat(words(event.tail))
                break
            case 'commit': {
                const group = words(event.words)
                draft = []
                if (group.length) commits.push(group)
                break
            }
            case 'eou':
                check(Number.isFinite(event.at) && Number.isFinite(event.p), 'ENGINE')
                break
            default:
                throw new Failure('INCOMPATIBLE')
        }
    }
    return {commits, draft: final ? [] : draft}
}
