/**
 * 检索索引与 BM25 打分。
 *
 * 明确的设计取舍（技术方案 §8.1）：
 * - 分数只表示「关键词相关性」，不是可信度、不是通过审核的证据。
 * - 中文用一元 + 二元组；不假装做了词法分析。
 * - 命中整段原文短语时给显著加成，因为中文专有名词（如「某某模式」这类自造提法）是检索主场景。
 */

import { compactText, excerptAround, queryPhrases, termFrequencies, tokenize } from './text.js'

const K1 = 1.2
const B = 0.75

/**
 * 为整个素材库建索引。
 * @param {Awaited<ReturnType<import('./corpus.js').loadCorpus>>} corpus
 */
export function buildIndex(corpus) {
  const docs = []
  const postings = new Map()
  let totalLength = 0

  for (const [sourceId, entry] of corpus.sources) {
    for (const paragraph of entry.paragraphs) {
      const text = paragraph.text ?? ''
      if (text.trim() === '') continue
      const tokens = tokenize(text)
      if (tokens.length === 0) continue
      const tf = termFrequencies(tokens)
      const docIndex = docs.length
      docs.push({
        docIndex,
        sourceId,
        paragraphId: paragraph.paragraph_id,
        heading: Boolean(paragraph.heading),
        level: paragraph.level ?? 0,
        title: entry.material.title,
        approvalStatus: entry.material.approval_status,
        text,
        compact: compactText(text),
        length: tokens.length,
      })
      totalLength += tokens.length
      for (const [term, count] of tf) {
        let bucket = postings.get(term)
        if (!bucket) {
          bucket = new Map()
          postings.set(term, bucket)
        }
        bucket.set(docIndex, count)
      }
    }
  }

  const documentCount = docs.length
  const avgLength = documentCount === 0 ? 0 : totalLength / documentCount

  return {
    docs,
    postings,
    documentCount,
    avgLength,
    builtAt: new Date().toISOString(),
    stats: {
      ...corpus.stats,
      indexedDocuments: documentCount,
      vocabulary: postings.size,
    },
  }
}

function idf(postings, term, documentCount) {
  const df = postings.get(term)?.size ?? 0
  if (df === 0) return 0
  return Math.log(1 + (documentCount - df + 0.5) / (df + 0.5))
}

/**
 * 检索。
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} query
 * @param {{sourceIds?: string[], limit?: number, minScore?: number, excerptChars?: number}} options
 */
export function searchIndex(index, query, options = {}) {
  const {
    sourceIds,
    limit = 8,
    minScore = 0.01,
    excerptChars = 600,
  } = options

  const trimmed = String(query ?? '').trim()
  if (trimmed === '' || index.documentCount === 0) {
    return { query: trimmed, results: [], matchedDocuments: 0, terms: [] }
  }

  const allowedSources = Array.isArray(sourceIds) && sourceIds.length > 0 ? new Set(sourceIds) : null
  const allTerms = [...new Set(tokenize(trimmed))]
  // 多字查询时只用二元组/整词计分：单个汉字的命中（"子""文"）几乎全是噪声，
  // 会让"量子纠缠"这类完全无关的查询也召回一堆段落。
  const strongTerms = allTerms.filter(term => term.startsWith('b:') || term.startsWith('w:'))
  const terms = strongTerms.length > 0 ? strongTerms : allTerms
  const phrases = queryPhrases(trimmed)
  const compactQuery = compactText(trimmed)
  const scores = new Map()
  const matchedTerms = new Map()

  for (const term of terms) {
    const bucket = index.postings.get(term)
    if (!bucket) continue
    const weight = idf(index.postings, term, index.documentCount)
    if (weight === 0) continue
    for (const [docIndex, tf] of bucket) {
      const doc = index.docs[docIndex]
      if (allowedSources && !allowedSources.has(doc.sourceId)) continue
      const denominator = tf + K1 * (1 - B + (B * doc.length) / (index.avgLength || 1))
      const score = (weight * (tf * (K1 + 1))) / (denominator || 1)
      scores.set(docIndex, (scores.get(docIndex) ?? 0) + score)
      if (!matchedTerms.has(docIndex)) matchedTerms.set(docIndex, new Set())
      matchedTerms.get(docIndex).add(term)
    }
  }

  // 原文短语加成：中文专有名词 / 完整标题的强信号
  if (compactQuery.length >= 2) {
    const bonus = 2 + Math.min(8, compactQuery.length / 3)
    for (const doc of index.docs) {
      if (allowedSources && !allowedSources.has(doc.sourceId)) continue
      if (doc.compact.includes(compactQuery)) {
        scores.set(doc.docIndex, (scores.get(doc.docIndex) ?? 0) + bonus)
      } else if (compactQuery.length >= 4) {
        // 长查询部分命中：按最长共同前缀/片段给小幅加成，避免漏掉换行造成的断裂
        const head = compactQuery.slice(0, Math.ceil(compactQuery.length / 2))
        if (doc.compact.includes(head)) {
          scores.set(doc.docIndex, (scores.get(doc.docIndex) ?? 0) + bonus / 3)
        }
      }
    }
  }

  const results = [...scores.entries()]
    .filter(([, score]) => score >= minScore)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([docIndex, score]) => {
      const doc = index.docs[docIndex]
      return {
        source_id: doc.sourceId,
        paragraph_id: doc.paragraphId,
        document_title: doc.title,
        heading: doc.heading,
        excerpt: excerptAround(doc.text, phrases, excerptChars),
        retrieval_score: Number(score.toFixed(3)),
        matched_terms: [...(matchedTerms.get(docIndex) ?? [])].slice(0, 12),
        approval_status: doc.approvalStatus,
        origin: `${doc.sourceId}:${doc.paragraphId}`,
      }
    })

  return { query: trimmed, results, matchedDocuments: results.length, terms: terms.slice(0, 20) }
}

/**
 * 证据探测：判断某组「证据关键词」在给定素材范围内是否有材料支撑。
 * 用于方法路由的 required_evidence 覆盖判断（显式规则，不做黑箱打分）。
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string[]} keywords
 * @param {{sourceIds?: string[], limit?: number}} options
 */
export function probeEvidence(index, keywords, options = {}) {
  const hits = []
  for (const keyword of keywords) {
    const { results } = searchIndex(index, keyword, {
      sourceIds: options.sourceIds,
      limit: options.limit ?? 3,
      excerptChars: 120,
      minScore: 0.2,
    })
    if (results.length > 0) {
      hits.push({ keyword, top: results[0] })
    }
  }
  return hits
}
