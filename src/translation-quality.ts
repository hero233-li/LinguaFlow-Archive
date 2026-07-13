export type TranslationMode = 'page' | 'social-comment' | 'comment' | 'subtitle' | undefined

export function translationNeedsQualityUpgrade(
  source: string,
  translated: string,
  targetLanguage: string,
) {
  const sourceText = stripTranslationMarkup(source)
  const targetText = stripTranslationMarkup(translated)
  if (!targetText || targetText === sourceText) return true

  const normalizeNumber = (value: string) => value.replace(/,/g, '')
  const sourceNumbers = (sourceText.match(/\d+(?:[.,]\d+)*/g) ?? []).map(normalizeNumber)
  const targetNumbers = new Set(
    (targetText.match(/\d+(?:[.,]\d+)*/g) ?? []).map(normalizeNumber),
  )
  if (sourceNumbers.some((number) => !targetNumbers.has(number))) return true

  const sourceLength = Array.from(sourceText).length
  const targetLength = Array.from(targetText).length
  if (sourceLength >= 30 && targetLength < Math.max(5, sourceLength * 0.14)) return true

  if (targetLanguage.toLowerCase().startsWith('zh')) {
    const sourceLetters = sourceText.match(/[A-Za-z]/g)?.length ?? 0
    const targetHan = targetText.match(/\p{Script=Han}/gu)?.length ?? 0
    if (sourceLetters >= 12 && targetHan < 2) return true
  }
  return /\uFFFD|\[object Object\]|undefined|null/i.test(targetText)
}

export function shouldUseDeepSeekForQuality(
  text: string,
  mode: TranslationMode,
  context = '',
) {
  const value = stripTranslationMarkup(text)
  let risk = 0
  const length = Array.from(value).length
  const contextualTitle = /(?:^|[;\n])type:(?:social-post-title|article-title|heading)(?:;|$)/i.test(context)
  const semanticContentTitle = /(?:^|[;\n])type:(?:social-post-title|article-title)(?:;|$)/i.test(
    context,
  )
  const semanticTaxonomyLabel = /(?:^|[;\n])type:social-post-flair(?:;|$)/i.test(context)
  const hasDomainEvidence = /(?:^|[;\n])(?:community|url_topic|media_alt|article_label|section|post_title):/i.test(context)
  const likelyProperNoun = hasLikelyProperNoun(value)
  const ambiguousDomainTerm = hasAmbiguousDomainTerm(value)
  if (mode === 'social-comment' && isGamingSocialCommentContext(context)) return true
  if (mode === 'page' && semanticContentTitle) return true
  if (mode === 'page' && semanticTaxonomyLabel) return true
  if (mode === 'page' && length >= 240) risk += 3
  else if (length >= 100) risk += 2
  else if (length >= 55) risk += 1

  if (/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/.test(value)) risk += mode === 'page' ? 1 : 3
  if (/\b(?:Central Perk|Friends)\b/i.test(value)) risk += 3
  if (/\b(?:ain't|gonna|wanna|gotta|kinda|sorta|dunno|y'all|low-key|high-key)\b/i.test(value)) risk += 2
  if (/\b(?:dawg|bro|bruh|lol|lmao|overcapped?|crit(?:ical)?(?:\s+(?:rate|damage))?|circlet|constellation)\b/i.test(value)) risk += 2
  if (/\b(?:cr|cd|def|em|c\d|a\d)\b/i.test(value)) risk += 2
  if (/\b(?:would have|could have|should have|can't believe|fighting for|give me a break|you know what)\b/i.test(value)) risk += 2
  if (
    mode !== 'page' &&
    /\b(?:master|sensei|sifu|mentor|coach|chief|boss|captain|commander|doctor|professor|sir|madam)\b/i.test(value)
  ) risk += 3
  if (/^(?:>>\s*)?[A-Z][A-Za-z'-]{2,20}\s*[,!:]/.test(value)) risk += 1
  if (/["“”‘’]|\.{3}|…|[!?]{2,}/.test(value)) risk += 1
  if (mode === 'page' && contextualTitle) {
    if (likelyProperNoun) risk += 4
    if (ambiguousDomainTerm) risk += 3
    if (hasDomainEvidence) risk += 1
  } else if (mode === 'page' && hasDomainEvidence && likelyProperNoun && ambiguousDomainTerm) {
    risk += 5
  }

  const clauseMarkers = value.match(/[,;:，；：]|\b(?:but|because|although|while|unless|even if|so that|which|who)\b/gi)?.length ?? 0
  if (clauseMarkers >= (mode === 'page' ? 3 : 2)) risk += 1
  if (
    /\b(?:it|they|them|this|that|he|she|one)\b/i.test(value) &&
    context &&
    (mode !== 'page' || length >= 80)
  ) risk += 1
  if (mode === 'subtitle' && !/[.!?。！？]["”’']?$/.test(value)) risk += 1

  const threshold = mode === 'comment' || mode === 'social-comment' ? 2 : mode === 'subtitle' ? 3 : 5
  return risk >= threshold
}

export function isGamingSocialCommentContext(context: string) {
  return /(?:^|[;\n])domain:game(?:;|$)/i.test(context) ||
    /(?:^|[;\n])community:[^;\n]*(?:genshin|honkai|starrail|zenless|gaming|mains?|impact)/i.test(context)
}

export function inferAutomaticProtectedTerms(text: string, context: string) {
  const value = stripTranslationMarkup(text)
  const contextualTitle = /(?:^|[;\n])type:(?:social-post-title|article-title|heading)(?:;|$)/i.test(
    context,
  )
  const evidence = context
    .split(';')
    .filter((part) => /^(?:community|url_topic|media_alt|article_label|section|post_title):/i.test(part.trim()))
    .join(' ')
    .toLowerCase()
  const identifierValues = context
    .split(';')
    .filter((part) => /^identifier:/i.test(part.trim()))
    .map((part) => part.slice(part.indexOf(':') + 1).trim())
    .filter((identifier) => /^[A-Za-z0-9_.-]{2,}$/.test(identifier))
  const identifiers = new Set(identifierValues.map((identifier) => identifier.toLowerCase()))
  const commonSentenceStarts = new Set([
    'a', 'an', 'and', 'are', 'can', 'could', 'did', 'do', 'does', 'for', 'from', 'has', 'have',
    'he', 'her', 'here', 'how', 'i', 'if', 'in', 'is', 'it', 'its', 'my', 'new', 'of', 'on',
    'she', 'so', 'that', 'the', 'their', 'there', 'these', 'they', 'this', 'those', 'today',
    'was', 'we', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you',
    'your',
  ])
  const candidates = [
    ...(value.match(/[#@]?[A-Za-z][A-Za-z0-9_.+#-]*/g) ?? []).map((term) =>
      term.replace(/[.-]+$/, ''),
    ),
    ...identifierValues.filter((identifier) =>
      value.toLowerCase().includes(identifier.toLowerCase()),
    ),
  ]
  return Array.from(new Set(candidates)).filter((term) => {
    const bare = term.replace(/^[#@]/, '')
    const normalized = bare.toLowerCase()
    if (bare.length < 2) return false
    if (identifiers.has(normalized)) return true
    if (commonSentenceStarts.has(normalized)) return false
    if (/^[#@]/.test(term)) return true
    if (/^(?:[A-Za-z]\+\+|[A-Za-z]#|[A-Z]?[A-Za-z]+(?:\.[A-Za-z0-9]+)+)$/.test(bare)) return true
    if (/^[A-Z]{2,}(?:[-.]?\d[\w.-]*)?$/.test(bare)) return true
    if (/^[a-z]+[A-Z][A-Za-z0-9]*$/.test(bare) || /^[A-Z][a-z]+[A-Z][A-Za-z0-9]*$/.test(bare)) return true
    if (/[A-Za-z]/.test(bare) && /\d/.test(bare)) return true
    return contextualTitle && /^[A-Z][a-z]{2,}$/.test(bare) && evidence.includes(normalized)
  })
}

export function createTermPattern(source: string) {
  const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const useAsciiBoundaries = /^[#@A-Za-z0-9_][A-Za-z0-9_.+#@-]*$/.test(source)
  const suffixBoundary = source.endsWith('+')
    ? '[A-Za-z0-9_+]'
    : source.endsWith('#')
      ? '[A-Za-z0-9_#]'
      : '[A-Za-z0-9_]'
  return new RegExp(
    useAsciiBoundaries ? `(?<![A-Za-z0-9_#@])${escaped}(?!${suffixBoundary})` : escaped,
    'gi',
  )
}

function hasLikelyProperNoun(value: string) {
  const commonSentenceStarts = new Set([
    'A', 'An', 'And', 'Are', 'Can', 'Could', 'Did', 'Do', 'Does', 'For', 'From', 'Has', 'Have',
    'He', 'Her', 'Here', 'How', 'I', 'If', 'In', 'Is', 'It', 'Its', 'My', 'New', 'Of', 'On',
    'She', 'So', 'That', 'The', 'Their', 'There', 'These', 'They', 'This', 'Those', 'Today',
    'Was', 'We', 'What', 'When', 'Where', 'Which', 'Who', 'Why', 'Will', 'With', 'Would', 'You',
    'Your',
  ])
  const tokens =
    value.match(/[#@]?[A-Za-z][A-Za-z0-9]*(?:\+\+|#)|\b[A-Za-z][A-Za-z0-9.+#-]*\b/g) ?? []
  return tokens.some((token, index) => {
    if (/^(?:[A-Za-z]\+\+|[A-Za-z]#|[A-Z]?[A-Za-z]+(?:\.[A-Za-z0-9]+)+)$/.test(token)) return true
    if (/^[A-Z]{2,}(?:[-.]?\d[\w.-]*)?$/.test(token)) return true
    if (/^[A-Za-z]+[A-Z][A-Za-z0-9]*$/.test(token)) return true
    if (/^[A-Za-z]*\d+(?:\.\d+)+[A-Za-z-]*$/.test(token)) return true
    if (!/^[A-Z][a-z]{2,}$/.test(token)) return false
    return index > 0 || !commonSentenceStarts.has(token)
  })
}

function hasAmbiguousDomainTerm(value: string) {
  return /\b(?:bug|bugs|buff(?:ed|s|ing)?|nerf(?:ed|s|ing)?|skin(?:s)?|leak(?:ed|s|ing)?|banner|pulls?|rerun|kit|build|mains?|meta|proc|rolls?|drops?|tank|carry|support|patch|overcapped?|crit(?:ical)?|circlet|constellation|reset|cache|cached|curl|tokens?|prompt|reasoning|thinking|model|agent|commit|branch|release|security|option|futures?|shares?|equity|bond|yield|margin|claim|appeal|case|charge|draft|issue|trial|clinical|review|paper|framework|library|runtime)\b/i.test(
    value,
  )
}

function stripTranslationMarkup(value: string) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
