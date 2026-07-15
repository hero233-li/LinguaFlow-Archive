export function findLongPageScrollContainers(root: ParentNode = document, limit = 12) {
    const elements = Array.from(root.querySelectorAll<HTMLElement>('*')).slice(0, 5_000)
    const result: HTMLElement[] = []
    for (const element of elements) {
        if (element.scrollHeight <= element.clientHeight + 80) continue
        const overflowY = getComputedStyle(element).overflowY
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue
        result.push(element)
    }
    return sortLongPageScrollContainers(result, limit)
}

export function sortLongPageScrollContainers(candidates: HTMLElement[], limit = 12) {
    return [...candidates]
        .sort(
            (left, right) =>
                right.scrollHeight - right.clientHeight -
                (left.scrollHeight - left.clientHeight),
        )
        .slice(0, limit)
}

export function getPrimaryLongPageScrollTarget() {
    const scrollingElement = document.scrollingElement as HTMLElement | null
    const candidates = [
        ...(scrollingElement ? [scrollingElement] : []),
        ...findLongPageScrollContainers(document, 12),
    ]
    return selectPrimaryLongPageScrollTarget(candidates, window.innerHeight) ?? document.documentElement
}

export function selectPrimaryLongPageScrollTarget(
    candidates: HTMLElement[],
    viewportHeight: number,
) {
    return Array.from(new Set(candidates))
        .sort(
            (left, right) =>
                right.scrollHeight - Math.max(right.clientHeight, viewportHeight) -
                (left.scrollHeight - Math.max(left.clientHeight, viewportHeight)),
        )[0]
}
