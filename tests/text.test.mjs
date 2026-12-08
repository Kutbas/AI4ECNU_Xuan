import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compactText,
  excerptAround,
  hardFacts,
  normalizeText,
  queryPhrases,
  splitSentences,
  tokenize,
} from '../packages/writing-assistant/lib/core/text.js'

test('normalizeText：全角归一化 + 小写 + 空白压缩', () => {
  assert.equal(normalizeText('  华东师大　 ＡＢＣ  '), '华东师大 abc')
})

test('tokenize：中文产生一元与二元组，ASCII 与数字单独成词', () => {
  const tokens = tokenize('示范模式 3 项')
  assert.ok(tokens.includes('b:示范'))
  assert.ok(tokens.includes('b:范模'))
  assert.ok(tokens.includes('u:示'))
  assert.ok(tokens.includes('w:3'))
  assert.ok(tokens.includes('w:模式') === false) // 中文不应被当成 ASCII 词
})

test('queryPhrases：长短语优先且包含子片段', () => {
  const phrases = queryPhrases('示范模式的新做法')
  assert.ok(phrases.includes('示范模式的新做法'))
  assert.ok(phrases.includes('示范'))
  assert.ok(phrases.length > 3)
})

test('excerptAround：超长文本保留命中片段且加省略号', () => {
  const text = `${'前'.repeat(300)}示范工作模式${'后'.repeat(300)}`
  const excerpt = excerptAround(text, ['示范工作模式'], 100)
  assert.ok(excerpt.includes('示范工作模式'))
  assert.ok(excerpt.length <= 102)
  assert.ok(excerpt.startsWith('…'))
  assert.ok(excerpt.endsWith('…'))
})

test('excerptAround：短文本原样返回', () => {
  assert.equal(excerptAround('短句', ['短'], 100), '短句')
})

test('hardFacts：识别年份、数量、引文、机构、荣誉', () => {
  const facts = hardFacts('2021年，示范大学示范学院获评省级示范单位，覆盖 12 个学科，提出“以文化人”的育人理念。')
  const values = facts.map(fact => fact.value)
  assert.ok(values.includes('2021年'))
  assert.ok(values.some(value => value.startsWith('12')))
  assert.ok(values.includes('以文化人'))
  assert.ok(values.some(value => value.includes('示范大学')))
  assert.ok(facts.some(fact => fact.kind === 'award'))
})

test('hardFacts：评价性表达不产生硬事实', () => {
  const facts = hardFacts('学校持续推进相关工作，取得显著成效，社会反响热烈。')
  assert.equal(facts.length, 0)
})

test('compactText：用于短语原样比对', () => {
  assert.equal(compactText(' 示范 模式\n示例 '), '示范模式示例')
})

test('splitSentences：中文句末标点切分且保留标点', () => {
  const sentences = splitSentences('第一句。第二句！第三句？')
  assert.equal(sentences.length, 3)
  assert.ok(sentences[0].endsWith('。'))
})
