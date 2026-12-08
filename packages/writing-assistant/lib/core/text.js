/**
 * 文本归一化、中文检索分词与「硬事实」识别。
 *
 * 设计约束（对应技术方案 §8.1）：
 * - 不使用 jieba / SQLite FTS：发行环境没有这些依赖，也没有构建工具链。
 * - 中文按「一元组 + 二元组」建索引；二元组负责短语级召回（如「某某模式」这类自造提法），
 *   一元组兜底单字查询，避免生僻词完全搜不到。
 * - 检索分数只用于召回排序，**绝不能**被当成「事实可信度」。
 */

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

/** 归一化：NFKC（全角→半角）、小写、压缩空白。 */
export function normalizeText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
}

/** 去掉所有空白，用于「短语是否原样出现」的判断。 */
export function compactText(input) {
  return normalizeText(input).replace(/ /g, '')
}

/**
 * 分词。输出带前缀的 token：`w:`（ASCII 词/数字）、`u:`（汉字）、`b:`（汉字二元组）。
 * @param {string} input 原始文本
 * @returns {string[]} token 列表（可重复，供词频统计）
 */
export function tokenize(input) {
  const text = normalizeText(input)
  const tokens = []
  for (const match of text.matchAll(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g)) tokens.push(`w:${match[0]}`)

  let run = ''
  const flush = () => {
    if (run === '') return
    const chars = [...run]
    for (let i = 0; i < chars.length; i += 1) {
      tokens.push(`u:${chars[i]}`)
      if (i + 1 < chars.length) tokens.push(`b:${chars[i]}${chars[i + 1]}`)
    }
    run = ''
  }
  for (const ch of text) {
    if (CJK_RE.test(ch)) run += ch
    else flush()
  }
  flush()
  return tokens
}

/** 词频表。 */
export function termFrequencies(tokens) {
  const tf = new Map()
  for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1)
  return tf
}

/** 查询词（用于摘要定位与匹配说明）：只保留 2 字以上中文片段与 ASCII 词。 */
export function queryPhrases(input) {
  const text = normalizeText(input)
  const phrases = new Set()
  for (const match of text.matchAll(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g)) {
    if (match[0].length >= 2) phrases.add(match[0])
  }
  for (const match of text.matchAll(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,}/g)) {
    const run = match[0]
    // 完整片段始终作为短语（专有名词往往长于 6 字，如机构全称）
    phrases.add(run)
    for (let len = Math.min(6, run.length); len >= 2; len -= 1) {
      for (let i = 0; i + len <= run.length; i += 1) phrases.add(run.slice(i, i + len))
    }
  }
  return [...phrases]
}

/**
 * 从段落中截取包含命中词的窗口，尽量不截断命中片段。
 * @param {string} text 段落原文
 * @param {string[]} phrases 查询短语（长短语优先）
 * @param {number} maxChars 上限
 */
export function excerptAround(text, phrases, maxChars = 600) {
  const source = String(text ?? '')
  if (source.length <= maxChars) return source

  const compact = source.normalize('NFKC').toLowerCase()
  let hit = -1
  let hitLen = 0
  for (const phrase of [...phrases].sort((a, b) => b.length - a.length)) {
    const at = compact.indexOf(phrase)
    if (at >= 0) {
      hit = at
      hitLen = phrase.length
      break
    }
  }
  if (hit < 0) return `${source.slice(0, maxChars)}…`

  // 命中点居中，且保证命中片段完整保留
  const half = Math.max(0, Math.floor((maxChars - hitLen) / 2))
  let start = Math.max(0, hit - half)
  const end = Math.min(source.length, Math.max(start + maxChars, hit + hitLen))
  start = Math.max(0, Math.min(start, end - maxChars))
  const head = start > 0 ? '…' : ''
  const tail = end < source.length ? '…' : ''
  return `${head}${source.slice(start, end)}${tail}`
}

const YEAR_RE = /(?:19|20)\d{2}\s*年/g
const NUMBER_RE = /(\d+(?:\.\d+)?)\s*(?:个|项|人|名|位|次|篇|部|所|家|支|门|场|届|年|天|余|万|亿|%|％|人次|余人|余项|余个)/g
const QUOTE_RE = /[“"]([^”"]{2,80})[”"]/g
const ORG_RE = /[\u4e00-\u9fff]{2,18}(?:大学|学院|学校|中学|小学|中心|研究院|研究所|委员会|党支部|党总支|党委|团委|宣传部|博物馆|纪念馆|图书馆|基地|平台|课程组)/g
const AWARD_RE = /(荣获|获评|获批|入选|被评为|获得|获)[\u4e00-\u9fff0-9“”"]{2,30}?(?:奖|称号|荣誉|立项|认定|批准|学院|基地|中心|单位|项目|团队|专业|课程|平台|示范点)/g

/**
 * 抽取「硬事实」：年份、数量、直接引文、机构名、获奖与认定。
 * 这些是审核规则能机器比对的锚点；评价性表达（"持续推进""成果显著"）不算硬事实。
 * @param {string} text
 * @returns {{kind: string, value: string}[]}
 */
export function hardFacts(text) {
  const source = String(text ?? '')
  const facts = []
  const push = (kind, value) => {
    const v = String(value).replace(/\s+/g, '')
    if (v.length === 0) return
    if (!facts.some(f => f.kind === kind && f.value === v)) facts.push({ kind, value: v })
  }

  for (const match of source.matchAll(YEAR_RE)) push('year', match[0])
  for (const match of source.matchAll(NUMBER_RE)) push('number', match[0])
  for (const match of source.matchAll(QUOTE_RE)) push('quote', match[1])
  for (const match of source.matchAll(ORG_RE)) push('org', match[0])
  for (const match of source.matchAll(AWARD_RE)) push('award', match[0])

  // 机构名常被 ORG_RE 过度切分（如"华东师范大学党委宣传部"），保留最长匹配用于比对
  return facts
}

/** 评价性 / 不可机验的表达。这些不是事实，也不能被机检标为"已核实"。 */
const EVALUATIVE_RE = /(显著|大幅|明显|有力|充分|广泛|深入|持续|不断|扎实|有效|切实|进一步|全面提升|跨越式|高度评价|广泛好评|社会反响)/

export function evaluativeSpans(text) {
  return [...new Set([...String(text ?? '').matchAll(new RegExp(EVALUATIVE_RE.source, 'g'))].map(m => m[0]))]
}

/** 分句（保留标点，便于回填标记与清洗）。 */
export function splitSentences(text) {
  const source = String(text ?? '')
  const parts = source.split(/(?<=[。！？!?；;\n])/)
  return parts.filter(part => part.trim() !== '')
}

/** 把文本切成定长块（导出用，避免超长行）。 */
export function chunkText(text, size = 1000) {
  const source = String(text ?? '')
  const out = []
  for (let i = 0; i < source.length; i += size) out.push(source.slice(i, i + size))
  return out
}
