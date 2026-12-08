import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCorpus } from '../packages/writing-assistant/lib/core/corpus.js'
import { buildIndex } from '../packages/writing-assistant/lib/core/search.js'
import { loadMethods, recommendMethods } from '../packages/writing-assistant/lib/core/methods.js'
import { libraryTest, corpusRoot } from './helpers.mjs'

async function setup() {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  const methods = await loadMethods(corpusRoot)
  return { corpus, index, methods }
}

libraryTest('loadMethods：读取三类方法并带 Skill 名称', async () => {
  const { methods } = await setup()
  assert.equal(methods.length, 3)
  const ids = methods.map(method => method.method_id).sort()
  assert.deepEqual(ids, ['experience-summary', 'pattern-case', 'problem-driven'])
  for (const method of methods) {
    assert.match(method.skill, /^ecnu-/)
    assert.ok(method.required_evidence.length > 0)
  }
})

libraryTest('路由：问题导向需求命中 problem-driven', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '我们要写一篇关于思政课一体化改革的经验材料，重点是破解师资不足的瓶颈、逐项对应举措和效果。',
    documentType: '问题导向改革经验',
    selectedSourceIds: ['S002'],
    corpus,
    index,
    methods,
  })
  assert.equal(result.candidates[0].method_id, 'problem-driven')
  assert.ok(result.candidates[0].reason.length > 0)
  assert.ok(result.candidates[0].score > 0)
})

libraryTest('路由：模式凝练需求命中 pattern-case', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '总结学院"一体两翼"的育人工作模式，写清机制组成、实施载体和成效。',
    documentType: '工作模式总结',
    selectedSourceIds: ['S001'],
    corpus,
    index,
    methods,
  })
  assert.equal(result.candidates[0].method_id, 'pattern-case')
})

libraryTest('路由：经验案例需求命中 experience-summary', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '一个典型的经验案例，希望提炼可复制的启示。',
    documentType: '经验案例总结',
    selectedSourceIds: ['S003'],
    corpus,
    index,
    methods,
  })
  assert.equal(result.candidates[0].method_id, 'experience-summary')
})

libraryTest('路由：不匹配时追加未验证的通用模式并给出警告', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '量子计算实验室建设新闻稿',
    corpus,
    index,
    methods,
  })
  const generic = result.candidates.find(candidate => candidate.method_id === 'generic-model')
  assert.ok(generic, '应给出通用模式候选')
  assert.ok(generic.scope_warning.some(warning => warning.includes('没有经过样本验证')))
})

libraryTest('路由：计划态需求对"经验型"方法降分并给出反例提示', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '我们计划开展某个项目，尚未实施，想先写经验总结。',
    documentType: '经验案例总结',
    selectedSourceIds: ['S003'],
    corpus,
    index,
    methods,
  })
  const experience = result.candidates.find(candidate => candidate.method_id === 'experience-summary')
  assert.ok(experience)
  assert.ok(experience.scope_warning.some(warning => warning.includes('未落地')))
})

libraryTest('路由：候选都带证据覆盖与缺失清单', async () => {
  const { corpus, index, methods } = await setup()
  const result = recommendMethods({
    request: '工作模式总结',
    selectedSourceIds: ['S001'],
    corpus,
    index,
    methods,
  })
  for (const candidate of result.candidates) {
    assert.ok(Array.isArray(candidate.evidence_checks))
    assert.ok(Array.isArray(candidate.missing_evidence))
    assert.ok(Array.isArray(candidate.contraindications))
  }
})

libraryTest('方法库可扩充：methods.json 里自带 rules 的新方法无需改代码即可参与打分', async () => {
  const { corpus, index, methods } = await setup()
  const custom = {
    method_id: 'news-release',
    name: '新闻通稿型',
    slots: ['导语', '事实主体', '背景与意义'],
    when_to_use: ['需要有对外发布的简短通稿'],
    do_not_use: ['只有口号没有事实'],
    required_evidence: ['时间地点人物', '可引用的直接引语'],
    skill: null,
    rules: {
      strong: ['新闻通稿', '发布会', '对外发布'],
      weak: ['新闻', '通稿'],
      evidence: [{ label: '时间地点人物', probes: ['举行', '召开', '发布'] }],
      avoid_when: ['没有现场事实'],
      needs_facts: ['时间', '地点', '人物'],
    },
  }
  const result = recommendMethods({
    request: '写一篇科技成果发布会的新闻通稿，对外发布在校园网首页。',
    documentType: '新闻通稿',
    corpus,
    index,
    methods: [...methods, custom],
  })
  const hit = result.candidates.find(candidate => candidate.method_id === 'news-release')
  assert.ok(hit, '自定义方法应出现在候选里')
  assert.ok(hit.score > 0, '自带 rules 的方法应能按自己的关键词打分')
  assert.ok(hit.evidence_checks.length > 0, '自带 evidence 探针应生效')
})

libraryTest('方法库可扩充：没有 rules 的新方法靠文体名匹配进入候选', async () => {
  const { corpus, index, methods } = await setup()
  const bare = {
    method_id: 'speech',
    name: '讲话稿型',
    slots: ['开场', '主体', '结束'],
    when_to_use: ['领导讲话'],
    do_not_use: [],
    required_evidence: ['场合与对象'],
  }
  const result = recommendMethods({
    request: '写一篇开学典礼讲话稿',
    documentType: '讲话稿',
    corpus,
    index,
    methods: [...methods, bare],
    limit: 5,
  })
  const hit = result.candidates.find(candidate => candidate.method_id === 'speech')
  assert.ok(hit, '没有 rules 的自定义方法也应通过文体名匹配进入候选')
  assert.equal(hit.evidence_checks.length, 0, '没有 rules 就没有证据探针')
  assert.ok(hit.reason.some(reason => reason.includes('文体')), '应说明是靠文体名匹配进来的')
})
