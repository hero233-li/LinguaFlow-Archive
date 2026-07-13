export type PdfExportOptions = {
    autoLoad?: boolean
    expandComments?: boolean
}
export type PdfExportResult = {
    documentHeight: number
    expandedControls: number
    loadSteps: number
    completedFully: boolean
    capturedFloorCount: number
    expectedFloorCount?: number
    capturedReplyCount: number
    contentImageCount: number
    replyExpansion?: PdfReplyExpansionSummary
}
export type PdfScrollPosition = {
    element: HTMLElement
    scrollTop: number
    scrollLeft: number
}
export type PdfCapturedSection = {
    key: string
    order: number
    node: HTMLElement
}
export type PdfFloorSnapshot = {
    floorId: string
    floorNumber: number
    authorName: string
    avatarUrl: string
    avatarSourcePath: string
    createdAt: string
    location: string
    content: string
    contentImages: string[]
    contentFingerprint: string
}
export type TiebaContentBlock = {
    type: 'paragraph' | 'line' | 'list-item' | 'blockquote'
    text: string
    sourcePath: string
    preserveWhitespace: boolean
}
export type TiebaAuthorResult = {
    name: string
    source: 'author-node' | 'avatar-alt' | 'other'
}
export type PdfCaptureSession = {
    tieba: boolean
    sections: Map<string, PdfCapturedSection>
    coveredFloors: Set<number>
    expectedFloorCount?: number
    scrollWindows: Array<{
        step: number;
        scrollTop: number;
        mountedFloorNumbers: number[];
        newlyCapturedFloorNumbers: number[];
        allCapturedFloorNumbers: number[]
    }>
    unexpandedReplyNotices: Array<{ floorNumber: number | null; label: string; reason: string }>
    baseFloorSnapshots: Map<number, PdfFloorSnapshot>
    floorNumbersBeforeExpansion: number[]
    floorNumbersAfterExpansion: number[]
    endMarkerVisibleBeforeExpansion: boolean
    endMarkerVisibleAfterExpansion: boolean
    avatarChangedFloors: number[]
    contentChangedFloors: number[]
    floorLoadingCompleted: boolean
    exhaustedReplyFloors: Set<number | null>
}
export type PdfOwnershipType = 'floor-author' | 'floor-metadata' | 'floor-content' | 'floor-image' |
    'reply-author' | 'reply-metadata' | 'reply-content' | 'reply-image'
export type PdfReplyExpansionSummary = {
    rounds: number
    expandableCountBefore: number
    expandedCount: number
    failedCount: number
    expandableCountAfter: number
    replyCountBefore: number
    replyCountAfter: number
    floors: Array<{
        floorNumber: number | null
        buttonText: string
        replyCountBefore: number
        replyCountAfter: number
        expandableButtonRemaining: number
        success: boolean
        timeout: boolean
    }>
}
