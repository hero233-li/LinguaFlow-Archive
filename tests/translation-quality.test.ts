import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createTermPattern,
  inferAutomaticProtectedTerms,
  isGamingSocialCommentContext,
  shouldUseDeepSeekForQuality,
  translationNeedsQualityUpgrade,
} from '../src/translation-quality.ts'

test('routes semantic social and article titles through the quality provider', () => {
  const cases = [
    {
      text: 'I love this bug so much',
      context:
        'type:social-post-title;community:Genshin_Impact;url_topic:i love this bug so much',
    },
    {
      text: 'Xiao buff and skin leaks',
      context: 'type:social-post-title;community:XiaoMains;url_topic:xiao buff and skin leaks',
    },
    {
      text: 'Himeko Makes an Appearance',
      context: 'type:article-title;section:Honkai Star Rail',
    },
    {
      text: 'GPT-5.6 prompt caching appears broken',
      context: 'type:social-post-title;community:OpenAICodex',
    },
    {
      text: 'Fluff',
      context:
        'type:social-post-flair;community:Genshin_Impact;post_title:I love this bug so much',
    },
  ]

  for (const { text, context } of cases) {
    assert.equal(shouldUseDeepSeekForQuality(text, 'page', context), true, text)
  }
})

test('keeps ordinary navigation and plain short copy on the low-cost provider', () => {
  assert.equal(shouldUseDeepSeekForQuality('Home', 'page'), false)
  assert.equal(shouldUseDeepSeekForQuality('This is a simple sentence.', 'page'), false)
})

test('routes slang-heavy comments through the quality provider', () => {
  assert.equal(
    shouldUseDeepSeekForQuality(
      "I ain't gonna believe they did this...",
      'comment',
      'video:Genshin Impact',
    ),
    true,
  )
})

test('routes Reddit gaming reply chains through the social comment quality path', () => {
  const context =
    'type:social-comment;platform:reddit;community:Genshin_Impact;domain:game;depth:2;' +
    'parent:You are sitting at 130 crit rate dawg;post_title:Zibai build discussion'
  const comments = [
    "You're MASSIVELY overcapped on Crit rate. By like over 30%",
    "You're sitting at 130 crit rate dawg 😭 replace that circlet with a crit damage one",
    "How is it 130? It's overcapped but how is it 130? NightSky gives 30, Harbinger gives 28.",
    "C6 Illuga gives 10 cr so it's 127cr. But saying 130cr feels better lol",
    'C6 Illuga gives 10 crit actually, the values stated in the description replace the old values of the A6.',
    "WHAT SO MY ZIBAI'S BEEN RUNNING ON 95 CR THIS WHOLE TIME?? 😭😭😭",
  ]

  assert.equal(isGamingSocialCommentContext(context), true)
  for (const comment of comments) {
    assert.equal(shouldUseDeepSeekForQuality(comment, 'social-comment', context), true, comment)
  }
})

test('recognizes game abbreviations as high-risk social comment language', () => {
  assert.equal(
    shouldUseDeepSeekForQuality(
      'Swap to a CD circlet; it only needs DEF and EM.',
      'social-comment',
      'type:social-comment;platform:reddit',
    ),
    true,
  )
})

test('protects only structurally safe or context-confirmed proper nouns', () => {
  const technical = inferAutomaticProtectedTerms(
    'OpenAI shipped GPT-5.6 support for C++, Node.js and @codex.',
    '',
  )
  for (const term of ['OpenAI', 'GPT-5.6', 'C++', 'Node.js', '@codex']) {
    assert.equal(technical.includes(term), true, term)
  }

  const contextual = inferAutomaticProtectedTerms(
    'Xiao will be buffed today',
    'type:social-post-title;community:XiaoMains;url_topic:xiao buff',
  )
  assert.equal(contextual.includes('Xiao'), true)
  assert.equal(contextual.includes('Today'), false)
  assert.equal(contextual.includes('The'), false)

  assert.equal(inferAutomaticProtectedTerms('Apple released an update', '').includes('Apple'), false)
  assert.equal(
    inferAutomaticProtectedTerms(
      'Apple released an update',
      'type:article-title;url_topic:apple released an update',
    ).includes('Apple'),
    true,
  )

  assert.equal(
    inferAutomaticProtectedTerms(
      'hyrulia',
      'type:user-identifier;identifier:hyrulia;community:Genshin_Impact',
    ).includes('hyrulia'),
    true,
  )
  assert.equal(
    inferAutomaticProtectedTerms(
      'Bapi_Khadanga',
      'type:user-identifier;identifier:Bapi_Khadanga;community:Genshin_Impact',
    ).includes('Bapi_Khadanga'),
    true,
  )
  assert.equal(
    inferAutomaticProtectedTerms(
      'u/__Cavalier__',
      'type:user-identifier;identifier:__Cavalier__;community:Genshin_Impact',
    ).includes('__Cavalier__'),
    true,
  )
})

test('matches glossary terms safely across CJK and punctuation-heavy names', () => {
  assert.equal(createTermPattern('魈').test('这次魈获得了加强'), true)
  assert.equal(createTermPattern('C++').test('Use C++ for this module'), true)
  assert.equal(createTermPattern('C++').test('Use C++++ for this module'), false)
})

test('quality gate rejects incomplete output without rejecting a sound translation', () => {
  assert.equal(translationNeedsQualityUpgrade('Hello world', 'Hello world', 'zh-CN'), true)
  assert.equal(
    translationNeedsQualityUpgrade('The project has 12 tests.', '这个项目有 11 个测试。', 'zh-CN'),
    true,
  )
  assert.equal(
    translationNeedsQualityUpgrade('The project has 12 tests.', '这个项目有 12 个测试。', 'zh-CN'),
    false,
  )
  assert.equal(translationNeedsQualityUpgrade('Valid source', 'undefined', 'zh-CN'), true)
})
