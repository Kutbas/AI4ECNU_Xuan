/**
 * 宣传材料智能写作工作台 · Client 插件
 *
 * 形态与官方客户端产物一致：由 __ModuleLoader__ 装载的模块工厂。
 * 注册四处 UI：
 *   1. `tool.call.toolview`（key `writing_workbench`）——对话内的五页签工作台卡片；
 *   2. `sidebar.panellist`（id `writing-workbench`）——侧栏图标（入口）；
 *   3. `main`（key `writing-workbench`）——整页工作区：左写作会话 / 中可嵌入的原生对话 /
 *      右审查。还没选会话时中列是欢迎页，照原生新会话首屏排（logo + 大字标题 +
 *      副标题 + 轻量两行），不再铺五步卡片；
 *   4. `conversation.input.dock`——会话里常驻的工作台面板（顶部五步进度条），
 *      仅在「宣传写作专家」会话出现；新会话（还没有快照）只留一行说明。
 *
 * 中列不是复制的对话：它把 `conversation.content` factory 转交给原生，空白会话给
 * `phase: 'hero'` + `hero: true`，于是新建出来的那一篇就是原生首屏（logo + 大字标题 +
 * 输入框居中）——「欢迎页」由原生画，插件只补一句副标题式说明。
 *
 * 进入会话走 `ctx.get('uiWorkspace')`：优先复用空白写作会话，否则
 * `startSession(..., { agentPreset: 'ecnu-writing' })` 新建，由 preset 的 persona
 * 在首轮自动调用 `writing_workbench`。客户端不读 Host 文件、不发起自定义 RPC。
 *
 * 本文件是手写 ESM 工厂（无 JSX、无构建步骤）：发行环境没有 tsdown/rolldown，
 * 因此只用 React.createElement 与内联样式。
 */

window.__ModuleLoader__.load({
  id: '@ecnu/dsh-writing-assistant',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useMemo } = React
    /** 离线单测的 React 替身没有 useEffect：降级为不注册副作用。 */
    const useEffect = typeof React.useEffect === 'function' ? React.useEffect : () => {}
    /** 同理：替身没有 useRef 时给一个只在本轮渲染内有效的假 ref。 */
    const useRef = typeof React.useRef === 'function' ? React.useRef : (initial) => ({ current: initial })
    /**
     * 内嵌原生对话时，输入框上方那条工作台（`conversation.input.dock` 的条目）
     * 拿不到会话作用域里的 `sessionId`/投影，会自己把自己藏起来。我们在外面
     * 用一层 context 把「当前嵌的是哪一篇」传下去，工作台据此照常显示。
     */
    const EMBED_SESSION_CONTEXT = typeof React.createContext === 'function'
      ? React.createContext(null)
      : { Provider: (props) => (props ? props.children : null) }
    function embedSessionId(fallback) {
      const value = typeof React.useContext === 'function' ? React.useContext(EMBED_SESSION_CONTEXT) : null
      return typeof value === 'string' && value !== '' ? value : fallback
    }

    const LOCALE_NS = 'writingWorkbench'

    /** 界面文案（zh 为键集基准，en 与之对齐）。 */
    const dictionaries = {
      zh: {
        title: '宣传材料写作工作台',
        loading: '正在生成工作台…',
        failed: '未能解析工作台数据',
        rawFallback: '原始输出',
        materials: '素材',
        methods: '方法',
        outline: '提纲',
        draft: '草稿',
        audit: '审稿',
        paragraphs: '段',
        images: '图',
        noTask: '还没有写作任务',
        noOutline: '尚未生成提纲',
        noDraft: '尚未保存草稿',
        noAudit: '尚未做证据审计',
        outlineApproved: '已确认',
        outlinePending: '待人工确认',
        next: '下一步',
        copy: '复制',
        copied: '已复制',
        status: '状态',
        chars: '字',
        claims: '条主张',
        warnings: '素材库告警',
        disclaimerTitle: '使用边界',
        emptyMaterials: '素材库为空',
        onboardingTitle: '素材库还是空的：材料由你自己提供',
        onboardingChat: '把文件拖进对话框，然后说「导入这篇」',
        onboardingPaste: '把正文粘贴进来，说「存成素材」',
        onboardingInbox: '把文件放进导入箱文件夹，说「导入导入箱」',
        libraryRoot: '素材库',
        inboxDir: '导入箱',
        emptyDockHint: '空库 · 展开看怎么加材料',
        noSourcesTask: '未引用素材',
        scope: '素材范围',
        method: '写法',
        approvedBy: '批准人',
        exports: '已导出',
        panelLabel: '宣传写作专家',
        entering: '正在进入写作会话…',
        enterFailed: '打不开写作会话：界面服务还没就绪，请稍后重试。',
        retry: '重试',
        dockTitle: '宣传写作工作台',
        dockExpand: '展开工作台',
        dockCollapse: '收起工作台',
        newArticle: '＋ 新建一篇（新会话）',
        newArticleHint: '另开一个写作会话写另一篇：一篇 = 一个会话，点完会进入新会话的对话页面（当前这篇不受影响）',
        newArticleFailed: '现在开不了新会话，稍后再试',
        othersToggle: '在写的文章',
        othersEmpty: '只有这一篇在写。',
        othersOpen: '打开',
        othersUnbound: '未绑定会话',
    adoptHint: '这几篇是 0.4.0 之前建的，还没绑会话：',
    adoptHowTo: '在对话里说「接着写 <任务号>」就能接过来',
        openSessionFailed: '打不开那个会话',
        lastSnapshot: '上次的工作台快照',
        noSnapshot: '还没有快照。在对话里说「打开写作工作台」就会生成。',
        snapshotAt: '记录于',
        // ── 欢迎页（照原生新会话首屏：logo + 大字标题 + 副标题 + 输入框）──
        homeTitle: '今天你需要写作什么材料？',
        homeSub: '素材由你提供，提纲经你确认后才会起草。',
        // 五步与素材提示收成轻量两行，不再铺成卡片列表。
        welcomeHint: '五步：明确任务 → 收集素材 → 拟定提纲 → 撰写初稿 → 征求意见 · 第 1、3、5 步由人确认',
        welcomeCollect: '素材直接发到输入框即可；要指定文体就在单独一行写「形式：通知」。',
        homeNew: '新建写作会话',
        homeNewHint: '开一个新会话写另一篇；当前这篇不受影响',
        homeResume: '继续上次这篇',
        homeResumeHint: '回到最近在写的那个写作会话',
        homeResumeFailed: '没有可回去的写作会话，点「新建写作会话」开一篇',
        homeNewFailed: '没建成新会话：界面服务还没就绪，稍等一下再点一次',
        homeRevalidate: '重新校验资源',
        homeRevalidateHint: '清掉本地快照缓存，让工作台下次重新取一次',
        homeRevalidateDone: '已清空本地快照缓存。要让 Host 重新校验素材，在对话里说「重新校验素材」。',
        homeRevalidateFailed: '清缓存失败：浏览器存储不可用，先刷新页面再试',
        homeFoot: '一篇 = 一个会话；会话里挂着同一套素材库。',
        // 新会话（空白）时贴在原生输入框上方的那一行说明。
        heroHint: '素材由你提供 · 提纲经你确认才会起草 · 第 1、3、5 步由人确认',
        // ── 整页工作区（左会话 / 中首页 / 右审查）──
        wsSessions: '写作会话',
        wsSessionsEmpty: '还没有写作会话：点上面的「＋ 新建」开一篇。',
        wsNewShort: '＋ 新建',
        wsFold: '收起',
        wsFoldHint: '把左边这列收起来，让对话区占满',
        wsUnfold: '展开写作会话',
        wsUnfoldHint: '展开左边的写作会话列表',
        wsResize: '拖动调整宽度（双击恢复默认；聚焦后可用 ← / →）',
        wsArchive: '归档',
        wsArchiveHint: '归档这一篇：从列表里收起来，随时可以撤销',
        wsArchiveDone: '已归档',
        wsUndo: '撤销',
        wsUndoHint: '把刚归档的那篇放回列表',
        wsArchived: '已归档',
        wsClearBlank: '清掉空会话',
        wsWorkspaceLabel: '目录',
        wsWorkspaceNone: '（未指定目录）',
        wsWorkspaceHint: '新开的一篇放在这个目录里。会话本身不能换目录，所以选另一个目录会另开一篇空会话。',
        wsClearBlankHint: '把「空白（还没写）」的会话归档：它们只是开出来还没写过字，系统会话列表的「已归档」里能找回',
        wsArchiveFailed: '归档没成功：这篇可能还在跑，先让它停下来，或到系统会话列表里归档',
        wsArchiveUnavailable: '当前宿主不支持归档（uiWorkspace.archiveSession 不可用）',
        wsPending: '在写',
        wsBlank: '空白（还没写）',
        wsUnbound: '未绑定会话的旧任务',
        wsUnboundHint: '0.4.0 之前建的；在对话里说「接着写 T…」就把它接过来。',
        // ── 五步进度条 ──
        stepLabel: '步骤',
        stepName1: '明确任务',
        stepName2: '收集素材',
        stepName3: '拟定提纲',
        stepName4: '撰写初稿',
        stepName5: '征求意见',
        stepDesc1: '命题作文：什么场合、给谁看、写多少。',
        stepDesc2: 'AI 自找素材，逐条挂到素材库，带出处。',
        stepDesc3: '2~3 级，先给带引用的大致提纲，再落细。',
        stepDesc4: '初稿始终是待修订、待审查的材料。',
        stepDesc5: '向人与向 AI 双向核查，数据交叉验证。',
        stepWho1: '人 + AI',
        stepWho2: 'AI 找 · 人核',
        stepWho3: '人确认才放行',
        stepWho4: 'AI 起草',
        stepWho5: '人多智能体审',
        stepGate: 'Host 门禁 · 不可跳步',
        stepDone: '已完成',
        stepNow: '当前',
        stepLocked: '未到',
        // ── 右栏三入口 ──
        entryKb: '知识库',
        entryKbSub: '素材与范文',
        entryAudit: '审查报告',
        entryAuditSub: '待核实条目',
        entryPref: '个性化指令',
        entryPrefSub: '文风与禁忌',
        kbTitle: '知识库',
        prefTitle: '个性化指令',
        prefEmpty: '个性化指令还没接入：现在文风与禁忌写在对话里，Host 按会话记住。接入后这里按人保存。',
        prefHint: '写在这里的要求会进系统提示词：模型每次写宣传材料时都照此执行。它只约束「怎么写」，事实仍以素材库为准。',
        prefPlaceholder: '例如：\n- 口吻正式、平实，不用网络语和夸张形容词；\n- 领导首次出现写「职务 + 姓名」，之后只写姓名；\n- 不用破折号，少用「不仅…而且…」这类句式；\n- 篇幅 1200 字左右，开头一句话说清这件事。',
        prefSave: '保存',
        prefSaving: '保存中…',
        prefSaved: '已保存，下一个步骤就生效',
        prefCleared: '已清空（提示词里不再带这段）',
        prefClear: '清空',
        prefChars: '字',
        prefLoading: '读取中…',
        prefWhere: '存在素材库里：',
        prefUpdatedAt: '最后修改：',
        kbUpload: '上传素材',
        kbImporting: '正在导入…',
        kbUploadHint: '支持 .docx / .md / .txt，单篇不超过 50 MB；导入后素材检索立刻能用。原件只读保存，不会改动你的文件。',
        kbPaste: '粘贴正文',
        kbPasteClose: '收起',
        kbPasteTitle: '标题（必填）',
        kbPasteBody: '正文，一行一段（可直接从 Word 里贴过来）',
        kbSave: '存进素材库',
        kbSaveHint: '保存后按内容去重；没有原件可对照，引用前仍需本人复核。',
        kbImportOk: '已入库',
        kbImportDup: '内容已存在，未重复入库',
        apiUnavailable: '工作台服务没连上：插件刚更新过的话，重启 EduWork 后就能用。',
        apiFailed: '请求没成功，请稍后再试。',
        // ── 素材引用上拉框 ──
        citeTitle: '素材出处',
        citeMachine: '来源为机器定位，必须人工确认',
        citeFound: '这一段没有待核实项',
        citeNoText: '客户端只有引用锚点，没有原文段落',
        citeHowTo: '要看原文，在对话里说',
        citeCopy: '复制锚点',
        citeCopied: '已复制',
        citeClose: '关闭',
        citeCount: '这一段待核实',
        citeHint: '文中角标是素材出处，点开可看这一段对应的待核实项；标黄表示这一段有硬问题。',
        // ── 待核实条目（右侧栏面板 + 审稿页）──
        verifyTitle: '待核实条目',
        verifyCount: '待核实',
        verifyOpen: '在右侧栏查看',
        verifyOpenShort: '右侧栏',
        verifyFilterAll: '全部',
        verifyConflict: '冲突待裁定',
        verifyUnsupported: '无出处',
        verifyPartial: '部分缺证',
        verifyNeedsHuman: '需人工确认',
        verifyIssue: '其他问题',
        verifyEvidence: '证据摘录',
        verifyMissing: '未检出的硬事实',
        verifySources: '来源',
        verifyAutoLocated: '来源为机器定位，必须人工确认',
        verifyTipConflict: '两处材料时间/数字不一致：请回原文，由人裁定用哪个',
        verifyTipUnsupported: '引用段落里查不到这条事实：补出处，或删掉/改写',
        verifyTipPartial: '部分硬事实没在引用段落里出现：逐项核对，必要时换来源段落',
        verifyTipNeedsHuman: '评价性/推断性表达，机器无法核实：请编辑确认是否成立且不过度',
        verifyTipIssue: '按问题说明处理',
        verifyAdvice: '怎么处理',
        verifyFooter: '机器定位的来源必须人工确认；审核通过只表示程序检查完成，不等于对外发布批准。',
        verifyEmptyNoTask: '还没有写作任务：先在对话里建任务、起草、做证据审计。',
        verifyEmptyNoAudit: '尚未做证据审计：在对话里说「做一次证据审计」，条目会出现在这里。',
        verifyEmptyClean: '这一版没有待核实项（仍需人工终审）。',
        verifyNoSnapshot: '还没有快照：在对话里说「打开写作工作台」就会生成。',
        verifyUnavailable: '右侧栏现在打不开：已就地展开审稿页。',
        verifyAuditedAt: '审计于',
        verifyTaskLabel: '任务',
        verifyTruncated: '只显示前 25 条，其余见审查稿',
        verifyOpenHint: '点一条可展开证据与来源',
        verifyCollapse: '收起',
        verifyExpand: '展开',
        verifyReviewPending: '待处理',
        verifyReviewConfirmed: '已确证',
        verifyReviewFlagged: '仍存疑',
        verifyReviewIgnored: '已忽略',
        verifyHowToUpdate: '要改一条的结论，在对话里说「第 2 条确证」「这条忽略」，我会记进这一篇。',
        flowTitle: '流程',
        flowDone: '五步走完',
        flowStep: '第',
        flowStepTail: '步',
        flowNoFlow: '这条结果里没有流程信息，按原文显示。',
      },
      en: {
        title: 'Writing workbench',
        loading: 'Building workbench…',
        failed: 'Could not parse workbench data',
        rawFallback: 'Raw output',
        materials: 'Materials',
        methods: 'Methods',
        outline: 'Outline',
        draft: 'Draft',
        audit: 'Audit',
        paragraphs: '¶',
        images: 'img',
        noTask: 'No writing task yet',
        noOutline: 'No outline yet',
        noDraft: 'No draft yet',
        noAudit: 'No audit yet',
        outlineApproved: 'Approved',
        outlinePending: 'Awaiting approval',
        next: 'Next step',
        copy: 'Copy',
        copied: 'Copied',
        status: 'Status',
        chars: 'chars',
        claims: 'claims',
        warnings: 'Corpus warnings',
        disclaimerTitle: 'Boundaries',
        emptyMaterials: 'Empty corpus',
        onboardingTitle: 'Your corpus is empty: you supply the material',
        onboardingChat: 'Drop a file into the conversation, then say “import this”',
        onboardingPaste: 'Paste the text and say “save as material”',
        onboardingInbox: 'Put files in the inbox folder and say “import the inbox”',
        libraryRoot: 'Corpus',
        inboxDir: 'Inbox',
        emptyDockHint: 'Empty corpus · expand to add material',
        noSourcesTask: 'No sources',
        scope: 'Sources',
        method: 'Method',
        approvedBy: 'Approved by',
        exports: 'Exports',
        panelLabel: 'Writing expert',
        entering: 'Opening the writing session…',
        enterFailed: 'Could not open a writing session: the UI service is not ready yet. Try again shortly.',
        retry: 'Retry',
        dockTitle: 'Writing workbench',
        dockExpand: 'Expand the workbench',
        dockCollapse: 'Collapse the workbench',
        newArticle: '+ New article (new session)',
        newArticleHint: 'Start another article in its own session: one article = one session. This one is untouched.',
        newArticleFailed: 'Could not start a new session right now',
        othersToggle: 'Articles in progress',
        othersEmpty: 'Only this one is in progress.',
        othersOpen: 'Open',
        othersUnbound: 'No session bound',
    adoptHint: 'Created before 0.4.0, not bound to any session yet:',
    adoptHowTo: 'Say in the chat: continue <task id> — that attaches it to this session',
        openSessionFailed: 'Could not open that session',
        lastSnapshot: 'Last workbench snapshot',
        noSnapshot: 'No snapshot yet. Say “open the writing workbench” in the conversation.',
        snapshotAt: 'Recorded',
        // ── Welcome (mirrors the native new-session hero: mark + headline + subtitle + composer) ──
        homeTitle: 'What are you writing today?',
        homeSub: 'You supply the material; drafting starts only after you approve the outline.',
        // The five steps and the material hint collapse into two light lines, no card grid.
        welcomeHint: 'Five steps: frame the task → collect material → outline → first draft → feedback · steps 1, 3 and 5 need a person',
        welcomeCollect: 'Send material straight into the composer; add a line “form: notice” to state the genre.',
        homeNew: 'New writing session',
        homeNewHint: 'Start another article in a new session; this one is untouched',
        homeResume: 'Resume the last one',
        homeResumeHint: 'Go back to the most recent writing session',
        homeResumeFailed: 'No writing session to resume — use “New writing session”',
        homeNewFailed: 'Could not create a session — the UI service is not ready yet; try again in a moment',
        homeRevalidate: 'Recheck resources',
        homeRevalidateHint: 'Clear the local snapshot cache so the workbench fetches it again',
        homeRevalidateDone: 'Local snapshot cleared. To recheck the corpus on the Host, say “recheck the materials” in the conversation.',
        homeRevalidateFailed: 'Could not clear the cache: browser storage is unavailable. Reload the page and retry.',
        homeFoot: 'One article = one session; every session shares the same corpus.',
        // One line shown above the native composer in a brand-new (blank) session.
        heroHint: 'You supply the material · drafting starts after your outline approval · steps 1, 3 and 5 need a person',
        // ── Full-page workspace (sessions / home / review) ──
        wsSessions: 'Writing sessions',
        wsSessionsEmpty: 'No writing session yet — use “＋ New” above.',
        wsNewShort: '＋ New',
        wsFold: 'Hide',
        wsFoldHint: 'Hide this column to give the conversation more room',
        wsUnfold: 'Show writing sessions',
        wsUnfoldHint: 'Show the writing-session list again',
        wsResize: 'Drag to resize (double-click resets; focus and use ← / →)',
        wsArchive: 'archive',
        wsArchiveHint: 'Archive this article: hides it from the list, undo anytime',
        wsArchiveDone: 'Archived',
        wsUndo: 'undo',
        wsUndoHint: 'Put the archived article back in the list',
        wsArchived: 'archived',
        wsClearBlank: 'Clear blank sessions',
        wsWorkspaceLabel: 'Folder',
        wsWorkspaceNone: '(no folder)',
        wsWorkspaceHint: 'New sessions are created in this folder. A session cannot move between folders, so picking another folder opens a new blank session there.',
        wsClearBlankHint: 'Archive the blank sessions that were opened but never written in; find them under Archived in the system session list',
        wsArchiveFailed: 'Archive failed: the session may still be running — stop it first, or archive from the system session list',
        wsArchiveUnavailable: 'This host cannot archive sessions (uiWorkspace.archiveSession unavailable)',
        wsPending: 'in progress',
        wsBlank: 'blank (nothing written yet)',
        wsUnbound: 'Older tasks with no session',
        wsUnboundHint: 'Created before 0.4.0; say “continue T…” in the conversation to attach one.',
        // ── Step progress bar ──
        stepLabel: 'Step',
        stepName1: 'Set the task',
        stepName2: 'Collect materials',
        stepName3: 'Draft the outline',
        stepName4: 'Write the first draft',
        stepName5: 'Ask for review',
        stepDesc1: 'Assignment, audience, length — settle them first.',
        stepDesc2: 'AI finds materials and files each with its source.',
        stepDesc3: 'Two or three levels, cited, then refined.',
        stepDesc4: 'A first draft is always material awaiting revision.',
        stepDesc5: 'People and AI both review; numbers get cross-checked.',
        stepWho1: 'person + AI',
        stepWho2: 'AI finds · person checks',
        stepWho3: 'person approves',
        stepWho4: 'AI drafts',
        stepWho5: 'people + multi-agent review',
        stepGate: 'Host gate · no skipping',
        stepDone: 'done',
        stepNow: 'current',
        stepLocked: 'locked',
        // ── Right panel entries ──
        entryKb: 'Knowledge base',
        entryKbSub: 'Materials and models',
        entryAudit: 'Review report',
        entryAuditSub: 'Items to verify',
        entryPref: 'House instructions',
        entryPrefSub: 'Voice and no-gos',
        kbTitle: 'Knowledge base',
        prefTitle: 'House instructions',
        prefEmpty: 'House instructions are not wired up yet: today the voice and no-go rules live in the conversation and the Host remembers them per session. Later they will be stored per person here.',
        prefHint: 'What you write here goes into the system prompt: the model follows it whenever it writes publicity material. It constrains HOW to write only — facts still come from the material library.',
        prefPlaceholder: '- Formal, plain voice; no slang or hype adjectives.\n- Name a leader as role + name on first mention, plain name afterwards.\n- Do not use em dashes; avoid "not only ... but also" patterns.\n- Around 1200 characters; open with one sentence that says what happened.',
        prefSave: 'Save',
        prefSaving: 'Saving...',
        prefSaved: 'Saved — effective from the next step',
        prefCleared: 'Cleared (no longer in the prompt)',
        prefClear: 'Clear',
        prefChars: 'characters',
        prefLoading: 'Loading...',
        prefWhere: 'Stored in the library:',
        prefUpdatedAt: 'Last changed:',
        kbUpload: 'Upload',
        kbImporting: 'Importing...',
        kbUploadHint: 'Accepts .docx / .md / .txt, up to 50 MB each. Usable for search right after import. The original is stored read-only; your file is not modified.',
        kbPaste: 'Paste text',
        kbPasteClose: 'Collapse',
        kbPasteTitle: 'Title (required)',
        kbPasteBody: 'Body text, one paragraph per line (paste straight from Word)',
        kbSave: 'Add to library',
        kbSaveHint: 'Deduplicated by content; there is no original to compare against, so a person must review before quoting.',
        kbImportOk: 'Imported',
        kbImportDup: 'Already present, not imported twice',
        apiUnavailable: 'The workbench service is not reachable: if the plugin was just updated, restart EduWork.',
        apiFailed: 'The request failed. Please try again.',
        // ── Citation sheet ──
        citeTitle: 'Material source',
        citeMachine: 'The source was located by the machine and must be confirmed by a person',
        citeFound: 'Nothing to verify in this paragraph',
        citeNoText: 'The client only has the anchor, not the paragraph text',
        citeHowTo: 'To read the original, say in the conversation',
        citeCopy: 'Copy anchor',
        citeCopied: 'Copied',
        citeClose: 'Close',
        citeCount: 'To verify here',
        citeHint: 'The markers in the text are material anchors: open one to see what needs verifying for that paragraph; amber means a hard problem.',
        // ── Items to verify (right-sidebar panel + audit pane) ──
        verifyTitle: 'Items to verify',
        verifyCount: 'To verify',
        verifyOpen: 'Open in the side panel',
        verifyOpenShort: 'Side panel',
        verifyFilterAll: 'All',
        verifyConflict: 'Conflicts',
        verifyUnsupported: 'No source',
        verifyPartial: 'Partly sourced',
        verifyNeedsHuman: 'Needs an editor',
        verifyIssue: 'Other issues',
        verifyEvidence: 'Evidence quote',
        verifyMissing: 'Facts not found',
        verifySources: 'Sources',
        verifyAutoLocated: 'The source was located by the machine and must be confirmed by a person',
        verifyTipConflict: 'Two materials disagree on a date or number: check the originals and decide by hand',
        verifyTipUnsupported: 'The cited paragraph does not contain this fact: add a source, or cut or rewrite it',
        verifyTipPartial: 'Some hard facts are missing from the cited paragraph: check each one, and cite another paragraph if needed',
        verifyTipNeedsHuman: 'An evaluative or inferred statement that no machine can check: an editor must confirm it holds and is not overstated',
        verifyTipIssue: 'Handle it as the issue describes',
        verifyAdvice: 'What to do',
        verifyFooter: 'Machine-located sources need human confirmation; a completed review is not publication approval.',
        verifyEmptyNoTask: 'No writing task yet: create one, draft, and run an evidence audit in the conversation.',
        verifyEmptyNoAudit: 'No evidence audit yet: say “run an evidence audit” in the conversation and the items appear here.',
        verifyEmptyClean: 'Nothing to verify in this version (a person still has the final say).',
        verifyNoSnapshot: 'No snapshot yet: say “open the writing workbench” in the conversation.',
        verifyUnavailable: 'The side panel cannot open right now: the audit pane was expanded in place.',
        verifyAuditedAt: 'Audited',
        verifyTaskLabel: 'Task',
        verifyTruncated: 'Showing the first 25 only; the rest is in the review export',
        verifyOpenHint: 'Select an item to see its evidence and sources',
        verifyCollapse: 'Collapse',
        verifyExpand: 'Expand',
        verifyReviewPending: 'open',
        verifyReviewConfirmed: 'confirmed',
        verifyReviewFlagged: 'still doubtful',
        verifyReviewIgnored: 'ignored',
        verifyHowToUpdate: 'To change a verdict, say “confirm item 2” or “ignore this one” in the conversation; it is recorded on this article.',
        flowTitle: 'Flow',
        flowDone: 'All five steps done',
        flowStep: 'Step',
        flowStepTail: '',
        flowNoFlow: 'This result carries no flow info; showing the raw text.',
      },
    }

    const TOOL_NAME = 'writing_workbench'
    /** 会改任务状态的工具：它们的输出带 `<writing_flow>`，各挂一个流程卡片。 */
    const FLOW_TOOLS = ['writing_task', 'draft_save', 'draft_validate', 'writing_verification', 'draft_export']
    const PANEL_ID = 'writing-workbench'
    const PRESET_ID = 'ecnu-writing'
    const CACHE_KEY = 'ecnu-writing-workbench:snapshot'
    /** 最近一次待过的写作会话：点笔时先回到它，而不是凭空开一个新的。 */
    const LAST_SESSION_KEY = 'ecnu-writing-workbench:last-session'
    /** 整页工作区里当前选中的那篇（左列点谁就是谁）。 */
    const SELECTED_KEY = 'ecnu-writing-workbench:selected'
    /** 确定是写作会话的名单（工作台兜底判定用，最多 24 条）。 */
    const WRITING_SESSIONS_KEY = 'ecnu-writing-workbench:writing-sessions'
    /** 左右两列的宽度：拖得动，也记得住。 */
    const LEFT_WIDTH_KEY = 'ecnu-writing-workbench:left-width'
    const RIGHT_WIDTH_KEY = 'ecnu-writing-workbench:right-width'
    /** 左栏收起来时只剩下一条窄轨（放展开按钮与篇数）。 */
    const LEFT_COLLAPSED_KEY = 'ecnu-writing-workbench:left-collapsed'
    const LEFT_RAIL = 48
    const LEFT_WIDTH = { min: 176, max: 460, def: 244 }
    const RIGHT_WIDTH = { min: 240, max: 560, def: 316 }
    const SNAPSHOT_EVENT = 'ecnu-writing-workbench:snapshot'
    /** 本插件自己的子 slot：里面挂的是原生 Conversation 的 content factory。 */
    const CONV_SLOT = 'writing-workbench.conversation'
    /** 借出 Session binding 时登记的来源（只用于 retain 计数与调试）。 */
    const REF_SOURCE = 'writing-workbench'
    const STYLE_ID = 'ecnu-writing-workspace-style'
    /**
     * 原生 Conversation 的外层 root 只由 `main.conversation` 提供；我们把
     * `conversation.content` factory 嵌进自己的页面时拿不到那层 root，于是
     * `[data-phase=active]` 的布局规则不生效、Composer 会停在消息流中间。
     * 这里按类名补回一层 root（类名从原生样式里找，换版本也能对上）。
     */
    const NATIVE_ROOT_CLASS_FALLBACK = 'wSkVaW_root'
    const CONV_STYLES = `
[data-writing-workspace] [data-conversation-content] { min-height: 0; }
[data-writing-workspace] [data-conversation-scroll] {
  position: relative;
  justify-content: flex-start !important;
  overflow-y: auto !important;
}
[data-writing-workspace] [data-composer-seat] {
  position: sticky !important;
  bottom: 0 !important;
  margin-top: auto !important;
  z-index: 40 !important;
  overflow: visible !important;
  pointer-events: auto !important;
  background: var(--dsw-alias-bg-base, #fff) !important;
}
[data-writing-workspace] [data-approval-key] {
  position: relative !important;
  z-index: 60 !important;
  pointer-events: auto !important;
}
[data-writing-workspace] [data-ws-conv] {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  isolation: isolate;
}
[data-writing-workspace] [data-ws-conv-root] {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
/* 新会话（空白）照原生首屏：整组居中，输入框跟着标题走，不贴底。 */
[data-writing-workspace] [data-ws-conv-root][data-phase="hero"] [data-conversation-scroll] {
  justify-content: center !important;
  overflow-y: auto !important;
}
[data-writing-workspace] [data-ws-conv-root][data-phase="hero"] [data-composer-seat] {
  position: static !important;
  bottom: auto !important;
  margin-top: 0 !important;
  background: transparent !important;
}
/* 首屏那行里的「工作区」选择器要藏起来：它走的是原生 openWorkspace——会新建一个会话
   并把主视图切到原生会话页，于是从插件里被踢出去。工作区跟着写作会话走（左列选哪篇
   就在哪个目录），预设标签与右边的选项照旧显示。 */
[data-writing-workspace] [data-ws-conv-root][data-phase="hero"] [class*="heroWorkspaceRow"] > button:first-of-type {
  display: none !important;
}
`
    /** 找出原生 Conversation root 的类名：样式表里跟着 --dsw-alias-bg-base 的那条。 */
    let nativeRootClassCache = ''
    function nativeRootClass() {
      if (nativeRootClassCache !== '') return nativeRootClassCache
      try {
        const sheetText = Array.from(window.document.querySelectorAll('style'))
          .map(node => node.textContent || '')
          .join('\n')
        const hit = /\.([A-Za-z][\w-]*)_root\{background:var\(--dsw-alias-bg-base\)/.exec(sheetText)
        nativeRootClassCache = hit ? hit[1] + '_root' : NATIVE_ROOT_CLASS_FALLBACK
      } catch {
        nativeRootClassCache = NATIVE_ROOT_CLASS_FALLBACK
      }
      return nativeRootClassCache
    }
    /** 把上面那段兜底样式插进 document 一次（组件卸载不收，重挂载时复用）。 */
    function ensureWorkspaceStyles(doc) {
      if (!doc || !doc.head) return
      if (doc.getElementById(STYLE_ID)) return
      const node = doc.createElement('style')
      node.id = STYLE_ID
      node.textContent = CONV_STYLES
      doc.head.appendChild(node)
    }
    const PAYLOAD_RE = /<writing_workbench>\s*([\s\S]*?)\s*<\/writing_workbench>/

    /** 右侧栏页签：kind 只在本插件内使用，id 同时是 slot key（页签类型契约）。 */
    const VERIFY_KIND = 'writingVerification'
    const VERIFY_TAB_ID = '@ecnu/dsh-writing-assistant/verification'

    /** 从工具调用块中取出文本内容（运行中为 argsRaw）。 */
    function blockText(block) {
      if (!block) return ''
      if (Array.isArray(block.content)) {
        return block.content
          .map(item => (item && item.type === 'text' ? item.text : ''))
          .filter(Boolean)
          .join('\n')
      }
      return ''
    }

    /** 解析工具输出里嵌入的状态快照；解析失败返回 null，由调用方降级展示。 */
    function parseState(block) {
      const text = blockText(block)
      const match = PAYLOAD_RE.exec(text)
      if (!match) return null
      try {
        const parsed = JSON.parse(match[1])
        if (!parsed || parsed.kind !== 'writing-workbench') return null
        return parsed
      } catch {
        return null
      }
    }

    const FLOW_RE = /<writing_flow>\s*([\s\S]*?)\s*<\/writing_flow>/

    /** 解析「会改状态」的工具结果里的流程块；没有就返回 null。 */
    function parseFlow(block) {
      const match = FLOW_RE.exec(blockText(block))
      if (!match) return null
      try {
        const parsed = JSON.parse(match[1])
        if (!parsed || parsed.kind !== 'writing-flow') return null
        return parsed
      } catch {
        return null
      }
    }

    /**
     * 把流程块并进本会话缓存的快照，并广播一次刷新事件。
     *
     * 这是「步骤条一直停在第一步」「出稿后还停在征求意见」的修法：
     * 0.7.0 之前只有 writing_workbench 的结果会进缓存，模型在起草、审计、导出时
     * 不再调用工作台，步骤条就停在上一次快照上。现在每个改状态的工具结果都带
     * step / status / 待核实条数，收到即写回快照，输入框上方的面板立刻跟着走。
     */
    function applyFlow(flow, sessionId) {
      if (!flow || typeof flow !== 'object') return false
      const scope = typeof sessionId === 'string' && sessionId !== '' ? sessionId : ''
      const cached = scope ? loadSnapshot(scope) : loadSnapshot()
      if (!cached || !cached.state) return false
      const state = cached.state
      const task = state.task
      if (!task || typeof task !== 'object') return false
      if (flow.task_id && task.id && String(task.id) !== String(flow.task_id)) return false
      if (typeof flow.status === 'string') task.status = flow.status
      if (typeof flow.status_label === 'string') task.status_label = flow.status_label
      if (Number.isInteger(flow.step)) task.step = flow.step
      if (typeof flow.step_name === 'string') task.step_name = flow.step_name
      if (flow.verification && task.verification && typeof task.verification === 'object') {
        const next = flow.verification
        if (Number.isFinite(Number(next.pending))) task.verification.total = Number(next.pending)
        if (Number.isFinite(Number(next.all))) task.verification.all = Number(next.all)
        const counts = task.verification.counts && typeof task.verification.counts === 'object'
          ? task.verification.counts
          : {}
        if (Number.isFinite(Number(next.confirmed))) counts.confirmed = Number(next.confirmed)
        if (Number.isFinite(Number(next.ignored))) counts.ignored = Number(next.ignored)
        task.verification.counts = counts
      }
      saveSnapshot(state, scope)
      return true
    }

    /**
     * 快照缓存：工具卡片在对话里渲染时写一份，会话里的工作台面板据此显示。     * 同时广播事件，让同一个页面上的面板不用轮询就能刷新。
     *
     * 一篇 = 一个会话：快照按会话分开存。工具卡片拿不到 sessionId 时，
     * 用 Host 写在 payload 里的 state.session_id 落键，保证两篇文章不会互相覆盖。
     */
    function saveSnapshot(state, sessionId) {
      const scope = typeof sessionId === 'string' && sessionId
        ? sessionId
        : (state && typeof state.session_id === 'string' ? state.session_id : '')
      const payload = JSON.stringify({ at: Date.now(), state })
      try {
        window.localStorage.setItem(CACHE_KEY, payload)
        if (scope) window.localStorage.setItem(`${CACHE_KEY}:${scope}`, payload)
      } catch {
        /* 无存储权限时静默降级：只影响面板的历史快照。 */
        return
      }
      try {
        window.dispatchEvent(new Event(SNAPSHOT_EVENT))
      } catch {
        /* 老环境没有 Event 时忽略：面板仍会在下次挂载时读到缓存。 */
      }
    }

    function loadSnapshot(sessionId) {
      const read = (key) => {
        try {
          const raw = window.localStorage.getItem(key)
          if (!raw) return null
          const parsed = JSON.parse(raw)
          if (!parsed || !parsed.state || parsed.state.kind !== 'writing-workbench') return null
          return parsed
        } catch {
          return null
        }
      }
      if (typeof sessionId === 'string' && sessionId) {
        const own = read(`${CACHE_KEY}:${sessionId}`)
        if (own) return own
        // 兼容只写了全局键的快照：只有当它明确属于本会话时才用，
        // 否则会把另一篇文章的工作台显示到这个会话里。
        const global = read(CACHE_KEY)
        if (global && global.state.session_id === sessionId) return global
        return null
      }
      return read(CACHE_KEY)
    }

    /** 打开右侧栏「待核实」页签的入口；apply() 时注入，供各处组件调用。 */
    const runtime = { openVerify: null }

    // ── 工作台的 Host 接口 ───────────────────────────────────────────────────
    // 上传素材、读写个性化指令、按会话取最新快照，这三件事都要落盘，客户端写不了文件，
    // 所以走插件 Host 半边开在 webServer 上的四条路由（见 lib/core/api.js）。
    // 工具与这里共用同一份实现：导入都调 core/import.js。
    const API_PREFIX = '/writing-assistant/api'

    /** 调一条工作台路由；非 2xx 或 {ok:false} 一律抛出带人话说明的 Error。 */
    async function apiCall(path, init) {
      let response
      try {
        response = await fetch(`${API_PREFIX}${path}`, init)
      } catch {
        const error = new Error('workbench api unreachable')
        error.code = 'unreachable'
        throw error
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const reason = payload && typeof payload.error === 'string' ? payload.error : ''
        const error = new Error(reason || `HTTP ${response.status}`)
        error.status = response.status
        if (response.status === 404 || response.status === 405) error.code = 'unreachable'
        throw error
      }
      return payload
    }

    /** 失败原因翻成人话：Host 半边还没生效时，提示重启而不是说「HTTP 404」。 */
    function apiReason(error, t) {
      if (error && error.code === 'unreachable') return t('apiUnavailable')
      const message = error && typeof error.message === 'string' ? error.message : ''
      return message === '' ? t('apiFailed') : message
    }

    /** 各处点「待核实」都走这里：成功返回 true，右侧栏不可用返回 false 交给调用方降级。 */
    function openVerifyFor(sessionId, claimId) {
      const opener = runtime.openVerify
      if (typeof opener !== 'function') return false
      try {
        return opener(sessionId, claimId) === true
      } catch {
        return false
      }
    }

    const VERIFY_KINDS = ['conflict', 'unsupported', 'partial', 'needs_external_verification', 'issue']

    const VERIFY_LABEL = {
      conflict: 'verifyConflict',
      unsupported: 'verifyUnsupported',
      partial: 'verifyPartial',
      needs_external_verification: 'verifyNeedsHuman',
      issue: 'verifyIssue',
    }

    /** 人工处理结论 → 小标签（由 writing_verification 写入 task.verification_reviews）。 */
    const REVIEW_LABEL = {
      pending: 'verifyReviewPending',
      confirmed: 'verifyReviewConfirmed',
      flagged: 'verifyReviewFlagged',
      ignored: 'verifyReviewIgnored',
    }

    const VERIFY_TIP = {
      conflict: 'verifyTipConflict',
      unsupported: 'verifyTipUnsupported',
      partial: 'verifyTipPartial',
      needs_external_verification: 'verifyTipNeedsHuman',
      issue: 'verifyTipIssue',
    }

    /** 每个类别一个颜色：冲突/无出处是硬问题，部分缺证与需人工确认是提醒。 */
    function verifyTone(kind) {
      if (kind === 'conflict' || kind === 'unsupported') return 'var(--dsw-alias-state-error-primary, #c0424f)'
      if (kind === 'partial') return 'var(--dsw-alias-state-warn-primary, #b07a1e)'
      if (kind === 'needs_external_verification') return 'var(--dsw-alias-state-business-primary, #2f6feb)'
      return 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))'
    }

    function kindOf(item) {
      const support = item && typeof item.support === 'string' ? item.support : 'unsupported'
      return VERIFY_KINDS.includes(support) ? support : 'issue'
    }

    /**
     * 从快照里取「待核实」数据。
     * v2 快照用 task.verification；v1 快照只有 task.audit.issues，就地映射成同样的形状，
     * 保证老会话（升级前生成的快照）也能看。
     */
    function verificationOf(state) {
      const task = state && state.task ? state.task : null
      if (!task) return null

      const raw = task.verification
      if (raw && typeof raw === 'object' && Array.isArray(raw.items)) {
        return {
          total: typeof raw.total === 'number' ? raw.total : raw.items.length,
          all: typeof raw.all === 'number' ? raw.all : raw.items.length,
          counts: raw.counts && typeof raw.counts === 'object' ? raw.counts : countByKind(raw.items),
          audited_at: raw.audited_at ?? null,
          summary: raw.summary ?? null,
          items: raw.items,
          truncated: raw.truncated === true,
          legacy: false,
        }
      }

      const audit = task.audit && typeof task.audit === 'object' ? task.audit : null
      const issues = audit && Array.isArray(audit.issues) ? audit.issues : []
      const items = issues.map(issue => ({
        id: '',
        support: issue.severity === 'blocking' ? 'unsupported' : 'partial',
        text: String(issue.span ?? ''),
        reason: `${issue.kind}：${issue.message ?? ''}`,
        evidence: '',
        facts_missing: [],
        sources: [],
        auto_located: false,
      }))
      return {
        total: items.length,
        all: items.length,
        counts: countByKind(items),
        audited_at: null,
        summary: audit && audit.summary ? audit.summary : null,
        items,
        truncated: false,
        legacy: true,
      }
    }

    function countByKind(items) {
      const counts = { conflict: 0, unsupported: 0, partial: 0, needs_external_verification: 0, issue: 0 }
      for (const item of Array.isArray(items) ? items : []) counts[kindOf(item)] += 1
      return counts
    }

    /** 徽标数字：有 verification 用它的总数，没有就按当前类别统计。 */
    function verifyTotal(state) {
      const ver = verificationOf(state)
      if (!ver) return 0
      if (typeof ver.total === 'number') return ver.total
      return ver.items.length
    }

    const S = {
      card: {
        border: '1px solid rgba(128,128,128,0.28)',
        borderRadius: 10,
        background: 'rgba(128,128,128,0.06)',
        padding: '10px 12px',
        fontSize: 13,
        lineHeight: 1.6,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
      headerRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      title: { fontWeight: 600, fontSize: 13 },
      pill: {
        borderRadius: 999,
        padding: '1px 8px',
        fontSize: 11,
        border: '1px solid rgba(128,128,128,0.35)',
        whiteSpace: 'nowrap',
      },
      muted: { color: 'rgba(128,128,128,1)', fontSize: 11 },
      tabs: { display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid rgba(128,128,128,0.2)', paddingBottom: 6 },
      tab: (active) => ({
        cursor: 'pointer',
        border: 'none',
        background: active ? 'rgba(47,111,235,0.14)' : 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '3px 9px',
        fontSize: 12,
        fontWeight: active ? 600 : 400,
      }),
      pane: { display: 'flex', flexDirection: 'column', gap: 6 },
      onboard: {
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: '8px 10px',
        borderRadius: 8,
        background: 'rgba(47,111,235,0.07)',
        border: '1px solid rgba(47,111,235,0.22)',
      },
      row: {
        display: 'flex',
        gap: 8,
        alignItems: 'baseline',
        padding: '4px 0',
        borderBottom: '1px dashed rgba(128,128,128,0.18)',
      },
      badge: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
        background: 'rgba(47,111,235,0.12)',
        borderRadius: 4,
        padding: '0 5px',
        whiteSpace: 'nowrap',
      },
      chip: {
        fontSize: 11,
        borderRadius: 4,
        padding: '0 5px',
        background: 'rgba(128,128,128,0.14)',
        whiteSpace: 'nowrap',
      },
      grow: { flex: 1, minWidth: 0 },
      pre: {
        margin: 0,
        padding: 8,
        borderRadius: 6,
        background: 'rgba(128,128,128,0.10)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontFamily: 'inherit',
        fontSize: 12,
        maxHeight: 260,
        overflow: 'auto',
      },
      button: {
        cursor: 'pointer',
        border: '1px solid rgba(128,128,128,0.35)',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '2px 8px',
        fontSize: 11,
      },
      primary: {
        cursor: 'pointer',
        border: '1px solid #2f6feb',
        background: '#2f6feb',
        color: '#fff',
        borderRadius: 8,
        padding: '9px 16px',
        fontSize: 13,
        fontWeight: 600,
      },
      page: {
        height: '100%',
        overflow: 'auto',
        padding: '28px 32px 48px',
        display: 'flex',
        justifyContent: 'center',
      },
      pageInner: { width: '100%', maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 14 },
      pageTitle: { fontSize: 20, fontWeight: 700, margin: 0 },
      pageDesc: { fontSize: 13, lineHeight: 1.75, margin: 0, color: 'rgba(128,128,128,1)' },
      panelBox: {
        border: '1px solid rgba(128,128,128,0.28)',
        borderRadius: 10,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
      list: { margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 2 },
      issue: (severity) => ({
        fontSize: 12,
        paddingLeft: 6,
        borderLeft: `2px solid ${severity === 'blocking' ? '#c0424f' : 'rgba(200,150,60,0.9)'}`,
      }),
      /** 进入会话时的占位页：只出现一瞬，不承载任何操作。 */
      entry: {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        padding: 24,
        color: 'rgba(128,128,128,1)',
        fontSize: 13,
      },
      /** 会话内常驻的工作台面板：整宽、贴输入框上方。 */
      dock: {
        border: '1px solid rgba(128,128,128,0.28)',
        borderRadius: 10,
        background: 'rgba(128,128,128,0.06)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '6px 10px',
        fontSize: 12,
      },
      dockBar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      dockToggle: {
        cursor: 'pointer',
        border: '1px solid rgba(128,128,128,0.35)',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '1px 8px',
        fontSize: 11,
      },
      dockBody: {
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        maxHeight: '46vh',
        overflow: 'auto',
        paddingTop: 2,
      },
      /** 「在写的文章」列表里的一行：id / 状态 / 标题 / 打开。 */
      othersRow: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '3px 0',
        borderTop: '1px dashed rgba(128,128,128,0.18)',
      },
      othersTitle: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      /** 「待核实 N」按钮：徽标样式，点击开右侧栏。 */
      verifyChip: (tone) => ({
        cursor: 'pointer',
        border: `1px solid ${tone}`,
        background: 'transparent',
        color: tone,
        borderRadius: 999,
        padding: '1px 9px',
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }),
      /** 右侧栏页签容器：撑满、自己滚动。 */
      verifyPanel: {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px 0',
        boxSizing: 'border-box',
        fontSize: 12,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      verifyHead: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
      verifyScroll: {
        flex: '1 1 auto',
        minHeight: 0,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        paddingBottom: 10,
      },
      verifyFilters: { display: 'flex', gap: 4, flexWrap: 'wrap' },
      verifyFilter: (active) => ({
        cursor: 'pointer',
        border: `1px solid ${active ? 'var(--dsw-alias-border-l4, rgba(128,128,128,0.5))' : 'var(--dsw-alias-border-l3, rgba(128,128,128,0.25))'}`,
        background: active ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14))' : 'transparent',
        color: 'inherit',
        borderRadius: 999,
        padding: '1px 8px',
        fontSize: 11,
        fontWeight: active ? 600 : 400,
      }),
      verifyItem: (tone, highlighted) => ({
        border: `1px solid ${highlighted ? tone : 'var(--dsw-alias-border-l3, rgba(128,128,128,0.25))'}`,
        borderLeft: `3px solid ${tone}`,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        background: highlighted ? 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.08))' : 'transparent',
        padding: '6px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }),
      verifyItemHead: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
      verifyKind: (tone) => ({
        color: tone,
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }),
      verifyText: { fontSize: 12, lineHeight: 1.65 },
      verifyReason: { fontSize: 11, color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))' },
      verifyLabel: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
      verifyQuote: {
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 11,
        lineHeight: 1.6,
        margin: 0,
        padding: '4px 6px',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.1))',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      verifyFooter: {
        flex: '0 0 auto',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
        padding: '6px 0 8px',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      verifyEmpty: {
        padding: '18px 6px',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        fontSize: 12,
        lineHeight: 1.8,
      },
      verifyTitleText: { fontSize: 12, fontWeight: 600 },

      // ── 知识库加素材 / 个性化指令 ──────────────────────────────
      kbUpload: {
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        paddingBottom: 8,
        marginBottom: 6,
        borderBottom: '1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
      },
      kbUploadBar: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
      kbForm: { display: 'flex', flexDirection: 'column', gap: 6 },
      kbInput: {
        width: '100%',
        boxSizing: 'border-box',
        font: 'inherit',
        fontSize: 12.5,
        padding: '5px 8px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
      },
      kbTextarea: {
        width: '100%',
        boxSizing: 'border-box',
        minHeight: 96,
        resize: 'vertical',
        font: 'inherit',
        fontSize: 12.5,
        lineHeight: 1.6,
        padding: '6px 8px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
      },
      kbLines: { display: 'flex', flexDirection: 'column', gap: 3 },
      kbLine: tone => ({
        fontSize: 11.5,
        lineHeight: 1.6,
        color: tone === 'err'
          ? 'var(--dsw-alias-label-danger, #c0392b)'
          : tone === 'dup'
            ? 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))'
            : 'var(--dsw-alias-label-primary, inherit)',
      }),
      prefBody: { display: 'flex', flexDirection: 'column', gap: 8 },
      prefTextarea: {
        width: '100%',
        boxSizing: 'border-box',
        minHeight: 200,
        resize: 'vertical',
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 12.5,
        lineHeight: 1.65,
        padding: '8px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.06))',
        color: 'inherit',
      },

      // ── 首页（写作会话入口）：整页三栏 ────────────────────────
      // 左 = 写作会话，中 = 今天写什么，右 = 审查。外层铺满，左右各自滚动。
      workspace: {
        height: '100%',
        minHeight: 0,
        display: 'flex',
        alignItems: 'stretch',
        boxSizing: 'border-box',
        paddingTop: 'var(--dsh-frame-top-clearance, 0px)',
      },
      wsLeft: {
        flexShrink: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      },
      wsLeftHead: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '14px 12px 8px 14px',
      },
      wsLeftTitle: { fontSize: 12.5, fontWeight: 600, letterSpacing: '0.02em' },
      wsLeftCount: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
      wsLeftNew: {
        marginLeft: 'auto',
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '2px 8px',
        fontSize: 11.5,
        whiteSpace: 'nowrap',
      },
      wsLeftList: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '2px 8px 10px' },
      /** 左列第二行：新开的一篇放在哪个目录（原生那个「工作区」下拉会跳出去，这里自己做）。 */
      wsLeftPick: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '0 12px 8px 14px',
        minWidth: 0,
      },
      wsLeftPickLabel: {
        flexShrink: 0,
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsLeftPickSelect: {
        flex: '1 1 auto',
        minWidth: 0,
        maxWidth: '100%',
        cursor: 'pointer',
        border: '1px solid transparent',
        background: 'transparent',
        color: 'inherit',
        fontSize: 11.5,
        padding: '1px 2px',
        borderRadius: 5,
        textOverflow: 'ellipsis',
      },
      /** 收起后的一条窄轨：一个展开按钮 + 竖排标题 + 篇数。 */
      wsRail: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        padding: '14px 0 10px',
        height: '100%',
        boxSizing: 'border-box',
        borderRight: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.18))',
      },
      wsRailBtn: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '2px 6px',
        fontSize: 12,
        lineHeight: 1.2,
      },
      wsRailText: {
        writingMode: 'vertical-rl',
        fontSize: 11.5,
        letterSpacing: '0.08em',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        userSelect: 'none',
      },
      wsFoldBtn: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 6,
        padding: '1px 6px',
        fontSize: 11,
        lineHeight: 1.4,
      },
      /** 会改状态的工具在对话里显示的一行流程卡片。 */
      flowCard: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: '7px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.22))',
        background: 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.06))',
        fontSize: 12,
      },
      flowLabel: {
        fontSize: 10.5,
        letterSpacing: '0.08em',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      flowStep: { fontWeight: 600 },
      flowRaw: {
        margin: 0,
        padding: '8px 10px',
        fontSize: 11.5,
        lineHeight: 1.7,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        maxHeight: 220,
        overflow: 'auto',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
      /** 一行 = 会话按钮 + 右侧「归档」小按钮（按钮不能套按钮，所以外面套一层定位容器）。 */
      wsRowWrap: { position: 'relative', display: 'flex', alignItems: 'stretch' },
      // 归档是每行的常驻按钮（0.8.0 起给了边框与底色，不再只是灰字，免得看不见）。
      wsRowArchive: {
        position: 'absolute',
        right: 4,
        top: 4,
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.28))',
        background: 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.06))',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        fontSize: 10.5,
        lineHeight: 1.4,
        padding: '1px 5px',
        borderRadius: 4,
        opacity: 0.95,
      },
      wsLeftUndo: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
      },
      wsLeftUndoBtn: {
        cursor: 'pointer',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-state-info-primary, #2f6fd0)',
        fontSize: 10.5,
        padding: '1px 4px',
        borderRadius: 4,
      },
      wsLeftArchived: {
        marginTop: 2,
        fontSize: 10,
        color: 'var(--dsw-alias-label-quaternary, rgba(128,128,128,0.8))',
      },
      /** 左列底部：把还没写过字的空会话收起来（归档，可找回）。 */
      wsLeftClear: {
        marginTop: 2,
        cursor: 'pointer',
        border: 'none',
        background: 'transparent',
        padding: 0,
        textAlign: 'left',
        fontSize: 10,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        textDecoration: 'underline dotted',
      },
      wsRow: (active) => ({
        cursor: 'pointer',
        textAlign: 'left',
        width: '100%',
        border: 'none',
        background: active
          ? 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.12))'
          : 'transparent',
        color: 'inherit',
        borderRadius: 8,
        padding: '7px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
        minWidth: 0,
      }),
      wsRowTitle: {
        fontSize: 12.5,
        lineHeight: 1.45,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      wsRowMeta: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 10.5,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsLeftEmpty: {
        padding: '10px 8px',
        fontSize: 11.5,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsLeftFoot: {
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18))',
        padding: '8px 12px 10px',
        fontSize: 10.5,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsUnbound: { padding: '4px 8px 6px' },
      wsUnboundRow: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 0',
        fontSize: 10.5,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsCenter: { flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' },
      wsRight: {
        flexShrink: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      },
      /** 两列之间的拖拽条：6px 命中区 + 1px 竖线，双击恢复默认宽度。 */
      wsDivider: (active) => ({
        flex: '0 0 6px',
        width: 6,
        cursor: 'col-resize',
        background: active
          ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.18))'
          : 'transparent',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'stretch',
        padding: 0,
        border: 'none',
        touchAction: 'none',
      }),
      wsDividerLine: (active) => ({
        width: 1,
        background: active
          ? 'var(--dsw-alias-label-tertiary, rgba(128,128,128,0.7))'
          : 'var(--dsw-alias-border-l2, rgba(128,128,128,0.22))',
      }),
      /**
       * 欢迎页：照原生新会话首屏的比例居中排：logo + 大字标题（26/32、500）+ 副标题，
       * 下面是轻量两行提示与按钮。不做卡片列表（五步不再铺成五个框）。
       */
      welcome: {
        flex: '1 1 auto',
        minHeight: 0,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 24px 32px',
        boxSizing: 'border-box',
      },
      welcomeStack: {
        width: '100%',
        maxWidth: 560,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
        textAlign: 'center',
      },
      welcomeMark: {
        color: 'var(--dsw-alias-state-error-primary, #9d2b3d)',
        display: 'block',
        lineHeight: 0,
      },
      welcomeTitle: {
        margin: 0,
        fontSize: 26,
        fontWeight: 500,
        lineHeight: '32px',
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      welcomeSub: {
        margin: 0,
        fontSize: 13.5,
        lineHeight: 1.7,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      welcomeActions: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        marginTop: 4,
        flexWrap: 'wrap',
      },
      welcomeCta: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-state-error-primary, #9d2b3d)',
        background: 'var(--dsw-alias-state-error-primary, #9d2b3d)',
        color: '#fff',
        borderRadius: 10,
        padding: '8px 18px',
        fontSize: 13,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      },
      welcomeHint: {
        margin: 0,
        fontSize: 11.5,
        lineHeight: 1.7,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      welcomeCollect: {
        margin: 0,
        fontSize: 11,
        lineHeight: 1.7,
        color: 'var(--dsw-alias-label-quaternary, rgba(128,128,128,0.8))',
      },
      welcomeFoot: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        flexWrap: 'wrap',
        marginTop: 6,
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      /** 空白会话里贴在原生输入框上方的那一行（只一行，不占位）。 */
      heroHint: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        flexWrap: 'wrap',
        padding: '2px 8px 0',
        fontSize: 11.5,
        lineHeight: 1.6,
        textAlign: 'center',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      homeGhost: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'transparent',
        color: 'inherit',
        borderRadius: 7,
        padding: '5px 11px',
        fontSize: 12,
        whiteSpace: 'nowrap',
      },
      homePrimary: {
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-state-error-primary, #9d2b3d)',
        background: 'var(--dsw-alias-state-error-primary, #9d2b3d)',
        color: '#fff',
        borderRadius: 7,
        padding: '5px 13px',
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      },
      homeNotice: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))' },
      homeError: { fontSize: 11.5, color: 'var(--dsw-alias-state-error-primary, #c0424f)' },

      // ── 五步进度条（dock 顶部）──────────────────────────────
      stepBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexWrap: 'wrap',
        paddingTop: 2,
      },
      stepLab: {
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 9.5,
        letterSpacing: '0.08em',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        marginRight: 1,
      },
      stepItem: (state) => ({
        cursor: state === 'locked' ? 'default' : 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        border: '1px solid transparent',
        background: state === 'now'
          ? 'var(--dsw-alias-state-business-bg, rgba(47,111,235,0.10))'
          : 'transparent',
        borderRadius: 5,
        padding: '0 5px',
        fontSize: 11,
        fontWeight: state === 'now' ? 600 : 400,
        opacity: state === 'locked' ? 0.55 : 1,
        color: state === 'now' ? 'inherit' : 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        whiteSpace: 'nowrap',
      }),
      stepDot: (state) => ({
        width: 14,
        height: 14,
        borderRadius: '50%',
        display: 'grid',
        placeItems: 'center',
        fontSize: 9.5,
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        border: `1px solid ${state === 'done'
          ? 'var(--dsw-alias-state-success-primary, #2f8f5b)'
          : state === 'now'
            ? 'var(--dsw-alias-state-business-primary, #2f6feb)'
            : 'var(--dsw-alias-border-l3, rgba(128,128,128,0.4))'}`,
        background: state === 'now' ? 'var(--dsw-alias-state-business-primary, #2f6feb)' : 'transparent',
        color: state === 'now'
          ? '#fff'
          : state === 'done'
            ? 'var(--dsw-alias-state-success-primary, #2f8f5b)'
            : 'inherit',
      }),
      stepGate: {
        marginLeft: 'auto',
        fontSize: 10,
        color: 'var(--dsw-alias-state-error-primary, #9d2b3d)',
        border: '1px solid var(--dsw-alias-state-error-primary, rgba(157,43,61,0.3))',
        borderRadius: 999,
        padding: '0 7px',
        whiteSpace: 'nowrap',
      },

      // ── 右栏三入口 ──────────────────────────────────────
      entries: {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: 6,
        paddingBottom: 8,
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
      },
      entry: (active, disabled) => ({
        cursor: disabled ? 'not-allowed' : 'pointer',
        border: `1px solid ${active
          ? 'var(--dsw-alias-state-error-primary, rgba(157,43,61,0.35))'
          : 'var(--dsw-alias-border-l2, rgba(128,128,128,0.25))'}`,
        background: active ? 'var(--dsw-alias-state-error-bg, rgba(157,43,61,0.06))' : 'transparent',
        color: 'inherit',
        borderRadius: 8,
        padding: '6px 7px',
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        textAlign: 'left',
        opacity: disabled ? 0.6 : 1,
        minWidth: 0,
      }),
      entryName: { fontSize: 11.5, fontWeight: 600 },
      entrySub: {
        fontSize: 10,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },

      // ── 素材引用 chip + 上拉框 ───────────────────────────
      citeChip: (warn) => ({
        cursor: 'pointer',
        font: 'inherit',
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 10.5,
        lineHeight: 1.5,
        padding: '0 4px',
        margin: '0 1px',
        borderRadius: 4,
        border: `1px solid ${warn
          ? 'var(--dsw-alias-state-warn-primary, rgba(176,122,30,0.45))'
          : 'var(--dsw-alias-state-business-primary, rgba(47,111,235,0.35))'}`,
        background: warn
          ? 'var(--dsw-alias-state-warn-bg, rgba(176,122,30,0.10))'
          : 'var(--dsw-alias-state-business-bg, rgba(47,111,235,0.10))',
        color: warn
          ? 'var(--dsw-alias-state-warn-primary, #b07a1e)'
          : 'var(--dsw-alias-state-business-primary, #2f6feb)',
        verticalAlign: 'baseline',
      }),
      sheetWrap: {
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      },
      sheetMask: { position: 'absolute', inset: 0, background: 'rgba(12,14,18,0.38)' },
      sheet: {
        position: 'relative',
        width: 'min(860px, 94vw)',
        maxHeight: '72vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.3))',
        borderBottom: 'none',
        borderRadius: '12px 12px 0 0',
        boxShadow: '0 -8px 28px rgba(16,24,40,0.18)',
        overflow: 'hidden',
      },
      sheetHead: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: '9px 13px 7px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
      },
      sheetTitle: { fontSize: 12.5, fontWeight: 600 },
      sheetAnchor: {
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 11,
        color: 'var(--dsw-alias-state-business-primary, #2f6feb)',
      },
      sheetTerm: {
        margin: '10px 13px',
        padding: '9px 11px',
        borderRadius: 8,
        background: '#14161a',
        color: '#d7dbe0',
        border: '1px solid #22252b',
        fontFamily: 'var(--dsw-font-markdown-code-font-family, ui-monospace, Consolas, monospace)',
        fontSize: 11.5,
        lineHeight: 1.75,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        overflow: 'auto',
        flex: '1 1 auto',
        minHeight: 0,
        maxHeight: '46vh',
      },
      sheetFoot: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: '0 13px 12px',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
    }

    const STATUS_TONE = {
      CREATED: 'rgba(128,128,128,1)',
      SOURCES_SELECTED: '#2f6feb',
      METHOD_SELECTED: '#2f6feb',
      OUTLINE_PENDING: '#b07a1e',
      OUTLINE_APPROVED: '#2f8f5b',
      DRAFT_PENDING: '#2f6feb',
      REVIEW_REQUIRED: '#b07a1e',
      APPROVED: '#2f8f5b',
      EXPORTED: '#6b5bd2',
      CANCELLED: 'rgba(128,128,128,1)',
    }

    function pillTone(status, style) {
      const tone = STATUS_TONE[status] ?? 'rgba(128,128,128,1)'
      return { ...style, color: tone, borderColor: tone }
    }

    /** 复制按钮：无剪贴板权限时静默降级，不影响阅读。 */
    function CopyButton({ text, label, copiedLabel }) {
      const [copied, setCopied] = useState(false)
      const copy = () => {
        const finish = () => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).then(finish).catch(() => {})
        }
      }
      return h('button', { type: 'button', style: S.button, onClick: copy }, copied ? copiedLabel : label)
    }

    /** 空库首启引导：路径全部来自快照，客户端不拼路径。 */
    function OnboardingBlock({ onboard, t }) {
      const channels = Array.isArray(onboard.channels) ? onboard.channels : []
      const labelOf = (id) => {
        if (id === 'chat') return t('onboardingChat')
        if (id === 'paste') return t('onboardingPaste')
        if (id === 'inbox') return t('onboardingInbox')
        return ''
      }
      const pathRow = (key, label, value) => (value
        ? h('div', { key, style: S.muted }, `${label}：${value}`)
        : null)
      return h('div', { style: S.onboard, 'data-writing-onboard': '' }, [
        h('div', { key: 't', style: { fontWeight: 600, paddingBottom: 4 } }, t('onboardingTitle')),
        h('div', { key: 'list', style: S.pane }, channels.map(channel => h('div', { key: channel.id, style: S.row }, [
          h('span', { key: 'n', style: S.badge }, labelOf(channel.id) || channel.title),
          h('div', { key: 'h', style: { ...S.muted, ...S.grow } }, channel.hint),
        ]))),
        pathRow('root', t('libraryRoot'), onboard.library_root),
        pathRow('inbox', t('inboxDir'), onboard.inbox_dir),
      ])
    }

    function MaterialsPane({ state, t }) {
      const materials = Array.isArray(state.materials) ? state.materials : []
      const onboard = state.onboarding && state.onboarding.isEmpty ? state.onboarding : null
      if (materials.length === 0) {
        return onboard
          ? h(OnboardingBlock, { onboard, t })
          : h('div', { style: S.muted }, t('emptyMaterials'))
      }
      return h('div', { style: S.pane }, [
        onboard ? h(OnboardingBlock, { key: 'onboard', onboard, t }) : null,
        ...materials.map(material => h('div', { key: material.id, style: S.row }, [
          h('span', { key: 'id', style: S.badge }, material.id),
          h('div', { key: 'body', style: S.grow }, [
            h('div', { key: 't', style: { fontWeight: 500 } }, material.title),
            h('div', { key: 'm', style: S.muted }, [
              material.category || '—',
              ` · ${material.paragraphs} ${t('paragraphs')}${material.images ? ` · ${material.images} ${t('images')}` : ''}`,
              material.method ? ` · ${material.method}` : '',
            ].join('')),
          ]),
          h('span', { key: 's', style: S.chip }, material.status),
        ])),
      ])
    }

    /**
     * 「知识库」页签里的加素材块：选文件上传，或者直接粘一段正文。
     *
     * 浏览器不能往素材库里写文件，所以这里只负责把字节/文本 POST 给插件的 Host 半边
     * （`/writing-assistant/api/materials/*`），由它调与工具相同的 `importDocument` /
     * `importText`。导入成功后让上层按会话重取快照，列表立刻更新——不用再让模型帮一句。
     */
    function MaterialUploader({ t, onImported, initialPaste }) {
      const [busy, setBusy] = useState(false)
      const [lines, setLines] = useState([])
      // 预览与单测里直接把「粘贴正文」摊开；平时默认收起，不占知识库的地方。
      const [pasteOpen, setPasteOpen] = useState(initialPaste === true)
      const [title, setTitle] = useState('')
      const [text, setText] = useState('')
      const [saving, setSaving] = useState(false)
      const fileInput = useRef(null)

      const describe = (report) => {
        if (!report) return ''
        if (report.status === 'duplicate') return `${t('kbImportDup')} ${report.source_id || ''}`.trim()
        const material = report.material && typeof report.material === 'object' ? report.material : {}
        const id = report.source_id || material.source_id || ''
        const paragraphs = report.report && Number.isFinite(report.report.paragraphs) ? report.report.paragraphs : null
        return `${t('kbImportOk')} ${id}${material.title ? ` · ${material.title}` : ''}`
          + (paragraphs === null ? '' : `（${paragraphs} ${t('paragraphs')}）`)
      }

      const uploadFiles = async (fileList) => {
        const files = Array.from(fileList || [])
        if (files.length === 0) return
        setBusy(true)
        const next = []
        let failed = false
        for (const file of files) {
          try {
            const buffer = await file.arrayBuffer()
            const payload = await apiCall(`/materials/file?name=${encodeURIComponent(file.name)}`, {
              method: 'POST',
              headers: {
                'content-type': 'application/octet-stream',
                'x-writing-filename': encodeURIComponent(file.name),
              },
              body: buffer,
            })
            const duplicate = payload.report && payload.report.status === 'duplicate'
            next.push({ tone: duplicate ? 'dup' : 'ok', text: `${file.name}：${describe(payload.report)}` })
          } catch (error) {
            failed = true
            next.push({ tone: 'err', text: `${file.name}：${apiReason(error, t)}` })
          }
        }
        setLines(next)
        setBusy(false)
        if (!failed && typeof onImported === 'function') onImported()
      }

      const pick = () => {
        const input = fileInput.current
        if (!input || typeof input.click !== 'function') return
        try {
          input.click()
        } catch {
          setLines([{ tone: 'err', text: t('apiFailed') }])
        }
      }

      const saveText = async () => {
        if (saving) return
        setSaving(true)
        try {
          const payload = await apiCall('/materials/text', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title, text }),
          })
          const duplicate = payload.report && payload.report.status === 'duplicate'
          setLines([{ tone: duplicate ? 'dup' : 'ok', text: describe(payload.report) }])
          setTitle('')
          setText('')
          setPasteOpen(false)
          if (typeof onImported === 'function') onImported()
        } catch (error) {
          setLines([{ tone: 'err', text: apiReason(error, t) }])
        } finally {
          setSaving(false)
        }
      }

      return h('div', { style: S.kbUpload, 'data-kb-upload': '' }, [
        h('div', { key: 'bar', style: S.kbUploadBar }, [
          h('button', {
            key: 'pick',
            type: 'button',
            style: S.dockToggle,
            disabled: busy,
            'data-kb-pick': '',
            onClick: pick,
          }, busy ? t('kbImporting') : t('kbUpload')),
          h('button', {
            key: 'paste',
            type: 'button',
            style: S.dockToggle,
            'data-kb-paste': '',
            onClick: () => setPasteOpen(open => !open),
          }, pasteOpen ? t('kbPasteClose') : t('kbPaste')),
          h('input', {
            key: 'file',
            type: 'file',
            multiple: true,
            accept: '.docx,.md,.markdown,.txt',
            ref: fileInput,
            style: { display: 'none' },
            'data-kb-file': '',
            onChange: event => {
              const files = event && event.target ? event.target.files : null
              if (files) uploadFiles(files)
            },
          }),
        ]),
        pasteOpen
          ? h('div', { key: 'form', style: S.kbForm }, [
            h('input', {
              key: 'title',
              type: 'text',
              value: title,
              placeholder: t('kbPasteTitle'),
              style: S.kbInput,
              'data-kb-title': '',
              onChange: event => setTitle(event && event.target ? event.target.value : ''),
            }),
            h('textarea', {
              key: 'text',
              value: text,
              placeholder: t('kbPasteBody'),
              style: S.kbTextarea,
              'data-kb-text': '',
              onChange: event => setText(event && event.target ? event.target.value : ''),
            }),
            h('div', { key: 'row', style: S.kbUploadBar }, [
              h('button', {
                key: 'save',
                type: 'button',
                style: S.dockToggle,
                disabled: saving,
                'data-kb-save': '',
                onClick: saveText,
              }, saving ? t('kbImporting') : t('kbSave')),
              h('span', { key: 'hint', style: S.verifyLabel }, t('kbSaveHint')),
            ]),
          ])
          : null,
        h('div', { key: 'hint', style: S.verifyLabel }, t('kbUploadHint')),
        lines.length > 0
          ? h('div', { key: 'lines', style: S.kbLines }, lines.map((line, index) => h('div', {
            key: `${index}-${line.tone}`,
            style: S.kbLine(line.tone),
            'data-kb-line': line.tone,
          }, line.text)))
          : null,
      ])
    }

    /**
     * 「个性化指令」页签：用户写「以后汇报都用这个口吻」「不要用破折号」这类要求。
     *
     * 存在素材库的 `runtime/preferences.md` 里，Host 每装配一次系统提示词就读一次，
     * 所以保存之后下一个模型步骤就生效。这里只说「怎么写」，不提供任何事实。
     */
    function PreferencesEditor({ t }) {
      const [text, setText] = useState('')
      const [loaded, setLoaded] = useState(false)
      const [where, setWhere] = useState('')
      const [updatedAt, setUpdatedAt] = useState(null)
      const [busy, setBusy] = useState(false)
      const [saved, setSaved] = useState('')
      const [error, setError] = useState('')

      useEffect(() => {
        let alive = true
        apiCall('/preferences')
          .then((payload) => {
            if (!alive) return
            setText(typeof payload.text === 'string' ? payload.text : '')
            setWhere(typeof payload.path === 'string' ? payload.path : '')
            setUpdatedAt(typeof payload.updatedAt === 'number' ? payload.updatedAt : null)
            setLoaded(true)
          })
          .catch((failure) => {
            if (!alive) return
            setError(apiReason(failure, t))
            setLoaded(true)
          })
        return () => {
          alive = false
        }
      }, [])

      const save = async (value) => {
        if (busy) return
        setBusy(true)
        setError('')
        setSaved('')
        try {
          const payload = await apiCall('/preferences', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: String(value ?? '') }),
          })
          setText(typeof payload.text === 'string' ? payload.text : '')
          setWhere(typeof payload.path === 'string' ? payload.path : where)
          setUpdatedAt(typeof payload.updatedAt === 'number' ? payload.updatedAt : null)
          setSaved((typeof payload.text === 'string' ? payload.text : '').trim() === '' ? t('prefCleared') : t('prefSaved'))
        } catch (failure) {
          setError(apiReason(failure, t))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: S.prefBody, 'data-pref-body': '' }, [
        h('div', { key: 'hint', style: S.verifyLabel }, t('prefHint')),
        h('textarea', {
          key: 'text',
          value: text,
          placeholder: t('prefPlaceholder'),
          style: S.prefTextarea,
          'data-pref-input': '',
          onChange: event => setText(event && event.target ? event.target.value : ''),
        }),
        h('div', { key: 'row', style: S.kbUploadBar }, [
          h('button', {
            key: 'save',
            type: 'button',
            style: S.dockToggle,
            disabled: busy,
            'data-pref-save': '',
            onClick: () => save(text),
          }, busy ? t('prefSaving') : t('prefSave')),
          h('button', {
            key: 'clear',
            type: 'button',
            style: S.dockToggle,
            disabled: busy,
            'data-pref-clear': '',
            onClick: () => save(''),
          }, t('prefClear')),
          h('span', { key: 'g', style: S.grow }),
          h('span', {
            key: 'st',
            style: S.verifyLabel,
            'data-pref-state': error ? 'error' : saved ? 'saved' : loaded ? 'idle' : 'loading',
          }, error || saved || (loaded ? `${text.length} ${t('prefChars')}` : t('prefLoading'))),
        ]),
        where !== ''
          ? h('div', { key: 'where', style: S.verifyLabel }, `${t('prefWhere')} ${where}`)
          : null,
        updatedAt !== null
          ? h('div', { key: 'when', style: S.verifyLabel }, `${t('prefUpdatedAt')} ${new Date(updatedAt).toLocaleString()}`)
          : null,
      ])
    }

    function MethodsPane({ state }) {
      const methods = Array.isArray(state.methods) ? state.methods : []
      if (methods.length === 0) return h('div', { style: S.muted }, '—')
      return h('div', { style: S.pane }, methods.map(method => h('div', { key: method.id, style: { paddingBottom: 6 } }, [
        h('div', { key: 'h', style: { display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' } }, [
          h('strong', { key: 'n' }, method.name),
          h('span', { key: 'id', style: S.badge }, method.id),
          method.skill ? h('span', { key: 'sk', style: S.chip }, method.skill) : null,
        ]),
        method.slots && method.slots.length > 0
          ? h('div', { key: 'slots', style: S.muted }, method.slots.join(' → '))
          : null,
        method.avoid && method.avoid.length > 0
          ? h('div', { key: 'avoid', style: { ...S.muted, color: '#b07a1e' } }, `不适用：${method.avoid.join('；')}`)
          : null,
      ])))
    }

    function OutlinePane({ state, t, onCite }) {
      const task = state.task
      if (!task) return h('div', { style: S.muted }, t('noTask'))
      if (!task.outline || !task.outline.preview) return h('div', { style: S.muted }, t('noOutline'))
      const warnFor = (sourceId, paragraphId) => citeWarnOf(state, sourceId, paragraphId)
      return h('div', { style: S.pane }, [
        h('div', { key: 'meta', style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
          h('span', { key: 'v', style: S.chip }, `v${task.outline.version}`),
          h('span', { key: 'a', style: pillTone(task.outline.approved ? 'APPROVED' : 'OUTLINE_PENDING', S.pill) },
            task.outline.approved ? t('outlineApproved') : t('outlinePending')),
          h('span', { key: 'sp', style: S.grow }),
          h(CopyButton, { key: 'c', text: task.outline.preview, label: t('copy'), copiedLabel: t('copied') }),
        ]),
        h('pre', { key: 'pre', style: S.pre }, renderCitations(task.outline.preview, onCite, 'outline', warnFor, t)),
      ])
    }

    function DraftPane({ state, t, onCite }) {
      const task = state.task
      if (!task) return h('div', { style: S.muted }, t('noTask'))
      if (!task.draft) return h('div', { style: S.muted }, t('noDraft'))
      const warnFor = (sourceId, paragraphId) => citeWarnOf(state, sourceId, paragraphId)
      return h('div', { style: S.pane }, [
        h('div', { key: 'meta', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } }, [
          h('span', { key: 'v', style: S.chip }, `v${task.draft.version}`),
          h('span', { key: 'c', style: S.chip }, `${task.draft.chars} ${t('chars')}`),
          h('span', { key: 'cl', style: S.chip }, `${task.draft.claims} ${t('claims')}`),
          h('span', { key: 'sp', style: S.grow }),
          h(CopyButton, { key: 'cp', text: task.draft.preview, label: t('copy'), copiedLabel: t('copied') }),
        ]),
        h('pre', { key: 'pre', style: S.pre }, renderCitations(task.draft.preview, onCite, 'draft', warnFor, t)),
        onCite ? h('div', { key: 'hint', style: S.verifyLabel }, t('citeHint')) : null,
      ])
    }

    /** 一条待核实项：点「展开」看证据与来源；被点进来的那一条默认展开。 */
    function VerifyItem({ item, t, highlighted, compact }) {
      const [open, setOpen] = useState(highlighted === true && compact !== true)
      const kind = kindOf(item)
      const tone = verifyTone(kind)
      const details = []
      if (item.reason) details.push(h('div', { key: 'r', style: S.verifyReason }, item.reason))
      // 处理过的条目把理由常显出来（很短），不用展开也看得见是谁凭什么定的。
      if (item.review && item.review.note) {
        details.push(h('div', { key: 'rvn', style: S.verifyLabel }, `${t(REVIEW_LABEL[item.review.status] ?? 'verifyReviewPending')}：${item.review.note}`))
      }
      if (open && !compact) {
        details.push(h('div', { key: 'tip', style: S.verifyLabel }, `${t('verifyAdvice')}：${t(VERIFY_TIP[kind])}`))
        if (item.evidence) {
          details.push(h('div', { key: 'ev' }, [
            h('div', { key: 'l', style: S.verifyLabel }, t('verifyEvidence')),
            h('pre', { key: 'q', style: S.verifyQuote }, item.evidence),
          ]))
        }
        if (Array.isArray(item.facts_missing) && item.facts_missing.length > 0) {
          details.push(h('div', { key: 'm', style: S.verifyLabel }, `${t('verifyMissing')}：${item.facts_missing.join('、')}`))
        }
        if (Array.isArray(item.sources) && item.sources.length > 0) {
          details.push(h('div', { key: 's', style: S.verifyItemHead }, [
            h('span', { key: 'l', style: S.verifyLabel }, t('verifySources')),
            ...item.sources.map((ref, index) => h('span', { key: String(index), style: S.badge }, String(ref))),
          ]))
        }
        if (item.auto_located) details.push(h('div', { key: 'a', style: S.verifyLabel }, t('verifyAutoLocated')))
      }
      return h('div', { style: S.verifyItem(tone, highlighted), 'data-verify-item': item.id || '' }, [
        h('div', { key: 'h', style: S.verifyItemHead }, [
          item.id ? h('span', { key: 'id', style: S.badge }, item.id) : null,
          h('span', { key: 'k', style: S.verifyKind(tone) }, t(VERIFY_LABEL[kind])),
          // 人工结论：待处理不占地方，处理过的那条标出来（已确证 / 仍存疑 / 已忽略）。
          item.review && REVIEW_LABEL[item.review.status] && item.review.status !== 'pending'
            ? h('span', {
              key: 'rv',
              style: S.chip,
              'data-verify-review': item.review.status,
              title: item.review.note || '',
            }, t(REVIEW_LABEL[item.review.status]))
            : null,
          compact ? null : h('span', { key: 'g', style: S.grow }),
          compact ? null : h('button', {
            key: 't',
            type: 'button',
            style: S.dockToggle,
            onClick: () => setOpen(value => !value),
          }, open ? t('verifyCollapse') : t('verifyExpand')),
        ]),
        h('div', { key: 'x', style: S.verifyText }, item.text || '—'),
        ...details,
      ])
    }

    /** 待核实清单：dock/卡片用紧凑版（前几条），右侧栏用带筛选的完整版。 */
    function VerifyList({ items, t, focusId, compact, limit }) {
      const list = Array.isArray(items) ? items : []
      const shown = typeof limit === 'number' ? list.slice(0, limit) : list
      if (shown.length === 0) return h('div', { style: S.muted }, t('verifyEmptyClean'))
      return h('div', { style: S.pane }, shown.map((item, index) => h(VerifyItem, {
        key: `${item.id || 'x'}-${index}`,
        item,
        t,
        compact: compact === true,
        highlighted: Boolean(focusId) && item.id === focusId,
      })))
    }

    function AuditPane({ state, t, onOpenVerify }) {
      const task = state.task
      const ver = task ? verificationOf(state) : null
      if (!ver) return h('div', { style: S.muted }, t('noAudit'))
      const summary = ver.summary ?? {}
      const counters = [
        ['supported', summary.supported],
        ['partial', summary.partial],
        ['unsupported', summary.unsupported],
        ['conflict', summary.conflict],
        ['待人工', summary.needs_external_verification],
      ].filter(([, value]) => typeof value === 'number')
      const blocking = typeof ver.counts.blocking_issues === 'number' ? ver.counts.blocking_issues : 0
      return h('div', { style: S.pane }, [
        h('div', { key: 'c', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          counters.map(([label, value]) => h('span', { key: label, style: S.chip }, `${label} ${value}`))),
        h('div', { key: 'row', style: S.headerRow }, [
          h('span', { key: 'n', style: { ...S.verifyKind(verifyTone(blocking > 0 ? 'unsupported' : 'partial')), fontSize: 12 } },
            ver.total > 0 ? `${t('verifyCount')} ${ver.total}` : t('verifyEmptyClean')),
          h('span', { key: 'g', style: S.grow }),
          typeof onOpenVerify === 'function'
            ? h('button', {
              key: 'open',
              type: 'button',
              style: S.dockToggle,
              onClick: () => onOpenVerify(null),
            }, `${t('verifyOpen')}${ver.total > 0 ? `（${ver.total}）` : ''}`)
            : null,
        ]),
        h(VerifyList, { key: 'list', items: ver.items, t, compact: true, limit: 5 }),
      ])
    }

    function StatusCard({ t, message, raw }) {
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: S.headerRow }, [
          h('span', { key: 't', style: S.title }, t('title')),
          h('span', { key: 'p', style: S.muted }, t('failed')),
        ]),
        message ? h('div', { key: 'm', style: S.muted }, message) : null,
        raw ? h('pre', { key: 'r', style: { ...S.pre, maxHeight: 120 } }, raw.slice(0, 600)) : null,
      ])
    }

    /** 工作台主体：卡片与召唤页共用。tab 可由外层接管（dock 需要就地切到审稿页）。 */
    function WorkbenchBody(props) {
      const { state, t, compact } = props
      const task = state.task
      const ver = task ? verificationOf(state) : null
      const pending = ver ? ver.total : 0
      const initialTab = useMemo(() => {
        if (!task) return 'materials'
        if (pending > 0) return 'audit'
        if (task.draft) return 'draft'
        if (task.outline && task.outline.preview) return 'outline'
        return 'materials'
      }, [state])
      const [ownTab, setOwnTab] = useState(initialTab)
      const tab = typeof props.tab === 'string' ? props.tab : ownTab
      const setTab = typeof props.setTab === 'function' ? props.setTab : setOwnTab

      const tabs = [
        { id: 'materials', label: `${t('materials')} ${state.materials ? state.materials.length : 0}` },
        { id: 'methods', label: `${t('methods')} ${state.methods ? state.methods.length : 0}` },
        { id: 'outline', label: t('outline') },
        { id: 'draft', label: t('draft') },
        { id: 'audit', label: pending > 0 ? `${t('audit')} ${pending}` : t('audit') },
      ]

      const body = {
        materials: () => h(MaterialsPane, { state, t }),
        methods: () => h(MethodsPane, { state, t }),
        outline: () => h(OutlinePane, { state, t, onCite: props.onCite }),
        draft: () => h(DraftPane, { state, t, onCite: props.onCite }),
        audit: () => h(AuditPane, { state, t, onOpenVerify: props.onOpenVerify }),
      }[tab] ?? (() => null)

      const warnings = state.corpus && Array.isArray(state.corpus.warnings) ? state.corpus.warnings : []
      const guidance = Array.isArray(state.guidance) ? state.guidance : []
      const disclaimer = Array.isArray(state.disclaimer) ? state.disclaimer : []

      return h('div', { key: 'body', style: S.pane }, [
        h('div', { key: 'tabs', style: S.tabs }, tabs.map(item => h('button', {
          key: item.id,
          type: 'button',
          style: S.tab(tab === item.id),
          onClick: () => setTab(item.id),
        }, item.label))),
        h('div', { key: 'pane' }, body()),
        props.notice ? h('div', { key: 'notice', style: { fontSize: 11, color: 'var(--dsw-alias-state-warn-primary, #b07a1e)' } }, props.notice) : null,
        !compact && ver && tab !== 'audit'
          ? h('div', { key: 'badge', style: { fontSize: 11, color: pending > 0 ? 'var(--dsw-alias-state-warn-primary, #b07a1e)' : 'var(--dsw-alias-state-success-primary, #2f8f5b)' } },
            pending > 0 ? `${t('verifyCount')} ${pending}，右侧栏可逐条核对` : '审稿：无机器可判定的待核实项')
          : null,
        warnings.length > 0
          ? h('div', { key: 'warn' }, [
            h('div', { key: 'wt', style: S.muted }, t('warnings')),
            h('ul', { key: 'wl', style: S.list }, warnings.map((warning, index) => h('li', { key: index, style: { fontSize: 11, color: '#b07a1e' } }, warning))),
          ])
          : null,
        !compact && guidance.length > 0
          ? h('div', { key: 'guide' }, [
            h('div', { key: 'gt', style: S.muted }, t('next')),
            h('ul', { key: 'gl', style: S.list }, guidance.map((item, index) => h('li', { key: index, style: { fontSize: 12 } }, item))),
          ])
          : null,
        !compact && disclaimer.length > 0
          ? h('div', { key: 'disc' }, [
            h('div', { key: 'dt', style: S.muted }, t('disclaimerTitle')),
            h('ul', { key: 'dl', style: S.list }, disclaimer.map((item, index) => h('li', { key: index, style: { fontSize: 11, color: 'rgba(128,128,128,1)' } }, item))),
          ])
          : null,
      ])
    }

    /**
     * 会改任务状态的工具在对话里的小卡片：writing_task / draft_save /
     * draft_validate / writing_verification / draft_export。
     *
     * 它做两件事：把「现在第几步、状态叫什么、待核实几条」写成一行给人看；
     * 同时把流程块写回本会话的快照（上面 applyFlow），输入框上方的面板因此不再等
     * 下一次手工刷新。流程块缺失时退回显示原文，不吞信息。
     */
    function FlowCard(props) {
      const block = props.block
      const flow = useMemo(() => parseFlow(block), [block])
      const sessionId = embedSessionId(props.sessionId)
      const signature = flow
        ? `${flow.task_id}|${flow.status}|${flow.step}|${flow.draft_version}|${flow.verification ? flow.verification.pending : ''}`
        : ''
      useEffect(() => {
        if (flow) applyFlow(flow, sessionId)
      }, [signature, sessionId])

      const tr = translateOf(props)
      const t = (key) => {
        const value = tr(key)
        return typeof value === 'string' ? value : key
      }

      if (!flow) return h('pre', { style: S.flowRaw }, blockText(block))

      const pending = flow.verification ? Number(flow.verification.pending) || 0 : 0
      const stepText = Number(flow.step) >= 6
        ? t('flowDone')
        : `${t('flowStep')} ${flow.step}${t('flowStepTail') === '' ? '' : ` ${t('flowStepTail')}`} · ${flow.step_name || ''}`
      return h('div', {
        style: S.flowCard,
        'data-writing-flow': flow.task_id || '',
        'data-flow-step': String(flow.step ?? ''),
      }, [
        h('span', { key: 'lab', style: S.flowLabel }, t('flowTitle')),
        h('span', { key: 'step', style: S.flowStep }, stepText),
        flow.status_label ? h('span', { key: 'st', style: S.chip }, flow.status_label) : null,
        flow.draft_version > 0 ? h('span', { key: 'd', style: S.muted }, `v${flow.draft_version}`) : null,
        pending > 0
          ? h('span', { key: 'v', style: S.verifyChip('var(--dsw-alias-state-warn-primary, #b07a1e)') }, `${t('verifyCount')} ${pending}`)
          : h('span', { key: 'ok', style: S.muted }, `${t('verifyCount')} 0`),
        flow.task_id ? h('span', { key: 'id', style: S.badge }, flow.task_id) : null,
      ])
    }

    /**
     * 工具调用卡片。
     * props 由 slot 提供：block（调用块）、t（本地化）、phase（preparing 表示仍在执行）。
     */
    function WorkbenchCard(props) {
      const block = props.block
      const state = useMemo(() => parseState(block), [block])
      const phase = props.phase

      // 缓存最近一次快照，供会话里的常驻面板显示。
      useEffect(() => {
        if (state) saveSnapshot(state, props.sessionId)
      }, [state, props.sessionId])

      const tr = typeof props.t === 'function'
        ? props.t
        : (typeof props.t === 'object' && props.t !== null && typeof props.t.t === 'function'
          ? props.t.t
          : (key) => key)
      const t = (key) => {
        const value = tr(key)
        return typeof value === 'string' ? value : key
      }

      const cite = useCiteSheet(state, t)

      if (phase === 'preparing') return h(StatusCard, { t, message: t('loading'), raw: '' })
      if (!state) return h(StatusCard, { t, message: '', raw: blockText(block) })

      const task = state.task
      const pending = task ? verifyTotal(state) : 0

      const header = h('div', { key: 'head', style: S.headerRow }, [
        h('span', { key: 'title', style: S.title }, t('title')),
        task
          ? h('span', { key: 'status', style: pillTone(task.status, S.pill) }, task.status)
          : h('span', { key: 'status', style: S.pill }, t('noTask')),
        pending > 0
          ? h('button', {
            key: 'verify',
            type: 'button',
            style: S.verifyChip('var(--dsw-alias-state-warn-primary, #b07a1e)'),
            title: t('verifyOpen'),
            onClick: () => openVerifyFor(props.sessionId, null),
          }, `${t('verifyCount')} ${pending}`)
          : null,
        h('span', { key: 'stats', style: S.muted },
          `${state.corpus.materials} ${t('materials')} · ${state.corpus.paragraphs} ${t('paragraphs')} · ${state.corpus.images} ${t('images')}`),
        task ? h('span', { key: 'id', style: S.badge }, task.id) : null,
      ])

      return h('div', { style: S.card, 'data-tool': TOOL_NAME }, [
        header,
        h(WorkbenchBody, {
          key: 'b',
          state,
          t,
          compact: false,
          onOpenVerify: claimId => openVerifyFor(props.sessionId, claimId),
          onCite: cite.openCite,
          // 允许外部指定先看哪一页（默认仍按任务状态挑）
          ...(typeof props.tab === 'string' ? { tab: props.tab } : {}),
        }),
        cite.element,
      ])
    }

    /**
     * 五步（会议口径）：明确任务 → 收集素材 → 拟定提纲 → 撰写初稿 → 征求意见。
     * 顺序不可对调；第 1、3、5 步必须由人确认，所以标了 gate。
     * pane 是「点这一步看哪一页」：素材/提纲/草稿/审稿都已有对应面板。
     */
    const STEPS = [
      { id: 1, name: 'stepName1', desc: 'stepDesc1', who: 'stepWho1', gate: true, pane: 'materials' },
      { id: 2, name: 'stepName2', desc: 'stepDesc2', who: 'stepWho2', gate: false, pane: 'materials' },
      { id: 3, name: 'stepName3', desc: 'stepDesc3', who: 'stepWho3', gate: true, pane: 'outline' },
      { id: 4, name: 'stepName4', desc: 'stepDesc4', who: 'stepWho4', gate: false, pane: 'draft' },
      { id: 5, name: 'stepName5', desc: 'stepDesc5', who: 'stepWho5', gate: true, pane: 'audit' },
    ]

    /**
     * 任务状态 → 当前是第几步。
     * Host 目前不单独下发 step，只能用 task.status 映射；返回 6 表示五步都走完了。
     */
    function stepIndexOf(status) {
      switch (status) {
        case 'CREATED': return 1
        case 'SOURCES_SELECTED': return 2
        case 'METHOD_SELECTED': return 3
        case 'OUTLINE_PENDING': return 3
        case 'OUTLINE_APPROVED': return 4
        case 'DRAFT_PENDING': return 4
        case 'REVIEW_REQUIRED': return 5
        case 'APPROVED': return 6
        case 'EXPORTED': return 6
        default: return 1
      }
    }

    /** 五步进度条：已完成打勾、当前步高亮、未到的置灰；右端常驻「Host 门禁」。 */
    function StepBar({ step, t, onPick }) {
      const nodes = [h('span', { key: 'lab', style: S.stepLab }, t('stepLabel'))]
      STEPS.forEach((entry, index) => {
        const state = entry.id < step ? 'done' : entry.id === step ? 'now' : 'locked'
        nodes.push(h('button', {
          key: entry.id,
          type: 'button',
          style: S.stepItem(state),
          'data-step': entry.id,
          'data-step-state': state,
          title: `${t(entry.name)} · ${state === 'done' ? t('stepDone') : state === 'now' ? t('stepNow') : t('stepLocked')}`,
          onClick: typeof onPick === 'function' && entry.pane ? () => onPick(entry.pane) : undefined,
        }, [
          h('span', { key: 'd', style: S.stepDot(state) }, state === 'done' ? '✓' : String(entry.id)),
          h('span', { key: 'n' }, t(entry.name)),
        ]))
      })
      nodes.push(h('span', { key: 'gate', style: S.stepGate }, t('stepGate')))
      return h('div', { style: S.stepBar, 'data-step-bar': String(step) }, nodes)
    }

    /** 引用锚点：`S001:P0007` / `S001·P7` 都认，转成可点的 chip。 */
    const CITE_RE = /([A-Z]\d{3})\s*[:：·]\s*(P\d{3,4})/g

    /**
     * 把正文里的引用锚点渲染成可点的 chip。
     * 没有 onCite（或文本里没有锚点）时原样返回字符串，保持 <pre> 的阅读感。
     */
    function renderCitations(text, onCite, keyPrefix, warnFor, t) {
      if (typeof text !== 'string' || text === '' || typeof onCite !== 'function') return text
      const out = []
      let last = 0
      let match
      CITE_RE.lastIndex = 0
      while ((match = CITE_RE.exec(text)) !== null) {
        if (match.index > last) out.push(text.slice(last, match.index))
        const sourceId = match[1]
        const paragraphId = match[2]
        const warn = typeof warnFor === 'function' ? warnFor(sourceId, paragraphId) === true : false
        out.push(h('button', {
          key: `${keyPrefix}-${match.index}`,
          type: 'button',
          style: S.citeChip(warn),
          'data-cite': `${sourceId}:${paragraphId}`,
          title: warn ? t('citeCount') : t('citeTitle'),
          onClick: (event) => {
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
            onCite(sourceId, paragraphId)
          },
        }, `${sourceId}·${paragraphId}`))
        last = match.index + match[0].length
      }
      if (out.length === 0) return text
      out.push(text.slice(last))
      return out
    }

    /**
     * 展开一条 sources 写法：`S001:P0007`、`S001:P0007,P0008`、`S001:P7`、纯 `S001` 都认。
     * `S001:P0007,P0008` 的第二段沿用前一个素材号。
     */
    function expandRef(ref) {
      const parts = String(ref).split(',').map(part => part.trim()).filter(Boolean)
      const out = []
      let source = null
      for (const part of parts) {
        const full = part.match(/^([A-Z]\d{3})\s*[:：·]\s*(P\d{3,4})$/)
        if (full) {
          source = full[1]
          out.push(`${full[1]}:${full[2]}`)
          continue
        }
        if (/^P\d{3,4}$/.test(part) && source) {
          out.push(`${source}:${part}`)
          continue
        }
        if (/^[A-Z]\d{3}$/.test(part)) source = part
        out.push(part)
      }
      return out
    }

    /**
     * 锚点 → 待核实条目。
     * 命中条件：展开后的引用里有同一个锚点，或者只写到素材号、覆盖了这一段的引用。
     */
    function itemsForCite(state, sourceId, paragraphId) {
      const task = state ? state.task : null
      const ver = task ? verificationOf(state) : null
      const items = ver && Array.isArray(ver.items) ? ver.items : []
      const wanted = `${sourceId}:${paragraphId}`
      return items.filter((item) => {
        const refs = Array.isArray(item.sources) ? item.sources.map(String) : []
        return refs.some(ref => expandRef(ref).some(part => part === wanted || part === sourceId))
      })
    }

    /** 这一段有没有待核实项：有就标黄，让正文里的风险点一眼看得见。 */
    function citeWarnOf(state, sourceId, paragraphId) {
      return itemsForCite(state, sourceId, paragraphId).length > 0
    }

    /**
     * 素材引用上拉框（终端式）：显示锚点、这一段对应的待核实条目与证据。
     * 客户端拿不到原文段落，所以只给锚点 + 让人怎么取原文，不伪造正文。
     */
    function CiteSheet({ open, state, t, onClose }) {
      const anchor = `${open.sourceId}:${open.paragraphId}`
      const matched = itemsForCite(state, open.sourceId, open.paragraphId)
      const lines = [`$ open ${anchor}`, '──────────────────────────']
      if (matched.length === 0) {
        lines.push(`✓ ${t('citeFound')}`)
        lines.push('')
        lines.push(`! ${t('citeNoText')}`)
        lines.push(`  ${t('citeHowTo')}：读 ${open.sourceId} 第 ${String(open.paragraphId).replace(/^P0*/, '') || '?'} 段`)
      } else {
        matched.forEach((item) => {
          const kind = kindOf(item)
          lines.push(`[${t(VERIFY_LABEL[kind])}] ${item.text || '—'}`)
          if (item.reason) lines.push(`  理由：${item.reason}`)
          if (item.evidence) {
            String(item.evidence).split('\n').forEach((line) => { lines.push(`  > ${line}`) })
          }
          if (Array.isArray(item.facts_missing) && item.facts_missing.length > 0) {
            lines.push(`  未检出的硬事实：${item.facts_missing.join('、')}`)
          }
        })
        lines.push('')
        lines.push(`共 ${matched.length} 条 · ${t('citeCount')}`)
      }
      lines.push('──────────────────────────')
      lines.push(t('citeMachine'))

      return h('div', { style: S.sheetWrap, 'data-cite-sheet': anchor }, [
        h('div', { key: 'mask', style: S.sheetMask, onClick: onClose }),
        h('div', { key: 'sheet', style: S.sheet }, [
          h('div', { key: 'head', style: S.sheetHead }, [
            h('span', { key: 'tt', style: S.sheetTitle }, t('citeTitle')),
            h('span', { key: 'a', style: S.sheetAnchor }, anchor),
            h('span', { key: 'g', style: S.grow }),
            h('button', { key: 'x', type: 'button', style: S.dockToggle, onClick: onClose }, t('citeClose')),
          ]),
          h('div', { key: 'term', style: S.sheetTerm }, lines.join('\n')),
          h('div', { key: 'foot', style: S.sheetFoot }, [
            h(CopyButton, {
              key: 'copy',
              text: anchor,
              label: t('citeCopy'),
              copiedLabel: t('citeCopied'),
            }),
            h('span', { key: 'hint' }, t('citeNoText')),
          ]),
        ]),
      ])
    }

    /** 宿主组件里调用：拿到 openCite 与要挂的浮层元素（useState 必须在组件顶层调用）。 */
    function useCiteSheet(state, t) {
      const [open, setOpen] = useState(null)
      const openCite = (sourceId, paragraphId) => setOpen({ sourceId, paragraphId })
      const element = open
        ? h(CiteSheet, { open, state, t, onClose: () => setOpen(null) })
        : null
      return { openCite, element }
    }

    /** 侧栏图标：一支笔。尺寸与选中态由侧栏给出。 */
    function PanelIcon(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 20
      const opacity = props.active ? 1 : 0.72
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { opacity, display: 'block' },
        'aria-hidden': 'true',
      }, [
        h('path', { key: 'pen', d: 'M4 20l3.2-.7 10.4-10.4a2 2 0 0 0 0-2.8l-1.7-1.7a2 2 0 0 0-2.8 0L2.7 14.8 2 18l.9 2z' }),
        h('path', { key: 'tip', d: 'M13.5 6.5l4 4' }),
      ])
    }

    /** 从 slot props 里取本地化函数：既支持 t 函数，也支持 { t } 形态。 */
    function translateOf(props) {
      const tr = props ? props.t : undefined
      if (typeof tr === 'function') return tr
      if (tr && typeof tr === 'object' && typeof tr.t === 'function') return tr.t
      return (key) => key
    }

    /**
     * 左列：写作会话。
     * 只列 `agentPreset === 'ecnu-writing'` 的会话（普通聊天不混进来），点一行进那一篇。
     * 这是 2026-11-27 会议「左侧栏」的落地：篇目按会话排，一篇 = 一个会话。
     */
    function SessionsColumn({ rows, unbound, t, onNew, onOpen, selectedId, width, onArchive, undo, onUndo, archivedCount, blankCount, onClearBlank, workspaces, currentWorkspaceId, onPickWorkspace, collapsed, onToggle }) {
      // 收起状态：只留一条窄轨（展开按钮 + 竖排标题 + 篇数），把宽度让给对话区。
      if (collapsed === true) {
        return h('div', {
          key: 'left',
          style: { ...S.wsLeft, width: width || LEFT_RAIL },
          'data-ws-column': 'sessions',
          'data-ws-collapsed': 'true',
        }, [
          h('div', { key: 'rail', style: S.wsRail }, [
            h('button', {
              key: 'unfold',
              type: 'button',
              style: S.wsRailBtn,
              title: t('wsUnfoldHint'),
              'data-ws-unfold': '',
              onClick: () => {
                if (typeof onToggle === 'function') onToggle()
              },
            }, '»'),
            h('span', { key: 'n', style: S.wsRailText }, `${t('wsSessions')} ${rows.length}`),
          ]),
        ])
      }
      const items = rows.length > 0
        ? rows.map(row => h('div', {
          key: row.id,
          style: S.wsRowWrap,
          'data-ws-row': row.id,
        }, [
          h('button', {
            key: 'row',
            type: 'button',
            style: S.wsRow(selectedId === row.id),
            'data-ws-session': row.id,
            'data-active': selectedId === row.id ? 'true' : 'false',
            title: row.displayTitle || row.id,
            onClick: () => {
              if (typeof onOpen === 'function') onOpen(row.id)
            },
          }, [
            h('span', { key: 't', style: S.wsRowTitle }, row.displayTitle || row.id),
            h('span', { key: 'm', style: S.wsRowMeta }, [
              row.status ? h('span', { key: 's', style: pillTone(row.status, S.pill) }, row.status) : null,
              h('span', { key: 'b' }, row.blank ? t('wsBlank') : (row.when || t('wsPending'))),
            ]),
          ]),
          typeof onArchive === 'function'
            ? h('button', {
              key: 'archive',
              type: 'button',
              style: S.wsRowArchive,
              title: t('wsArchiveHint'),
              'data-ws-archive': row.id,
              onClick: (event) => {
                if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                onArchive(row.id)
              },
            }, t('wsArchive'))
            : null,
        ]))
        : [h('div', { key: 'empty', style: S.wsLeftEmpty }, t('wsSessionsEmpty'))]

      return h('div', {
        key: 'left',
        style: width ? { ...S.wsLeft, width } : S.wsLeft,
        'data-ws-column': 'sessions',
      }, [
        h('div', { key: 'head', style: S.wsLeftHead }, [
          h('button', {
            key: 'fold',
            type: 'button',
            style: S.wsFoldBtn,
            title: t('wsFoldHint'),
            'data-ws-fold': '',
            onClick: () => {
              if (typeof onToggle === 'function') onToggle()
            },
          }, '«'),
          h('span', { key: 'ti', style: S.wsLeftTitle }, t('wsSessions')),
          h('span', { key: 'n', style: S.wsLeftCount }, String(rows.length)),
          h('button', {
            key: 'new',
            type: 'button',
            style: S.wsLeftNew,
            title: t('homeNewHint'),
            onClick: () => {
              if (typeof onNew === 'function') onNew()
            },
          }, t('wsNewShort')),
        ]),
        Array.isArray(workspaces) && workspaces.length > 0 && typeof onPickWorkspace === 'function'
          ? h('div', { key: 'pick', style: S.wsLeftPick }, [
            h('span', { key: 'l', style: S.wsLeftPickLabel }, t('wsWorkspaceLabel')),
            h('select', {
              key: 's',
              style: S.wsLeftPickSelect,
              title: t('wsWorkspaceHint'),
              'data-ws-workspace-pick': '',
              value: currentWorkspaceId || '',
              onChange: (event) => {
                const next = event && event.target ? event.target.value : ''
                if (next) onPickWorkspace(next)
              },
            }, [
              currentWorkspaceId ? null : h('option', { key: '', value: '' }, t('wsWorkspaceNone')),
              ...workspaces.map(workspace => h('option', {
                key: workspace.id,
                value: workspace.id,
                title: workspace.path,
              }, workspace.title || workspace.path || workspace.id)),
            ]),
          ])
          : null,
        h('div', { key: 'list', style: S.wsLeftList }, items),
        unbound.length > 0
          ? h('div', { key: 'unbound', style: S.wsUnbound }, [
            h('div', { key: 'h', style: S.homeSectionTitle }, `${t('wsUnbound')} ${unbound.length}`),
            ...unbound.slice(0, 3).map(task => h('div', { key: task.id, style: S.wsUnboundRow }, [
              h('span', { key: 'i', style: S.badge }, task.id),
              h('span', {
                key: 't',
                style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
              }, task.title || '—'),
            ])),
            h('div', {
              key: 'hint',
              style: { fontSize: 10.5, lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
            }, t('wsUnboundHint')),
          ])
          : null,
        h('div', { key: 'foot', style: S.wsLeftFoot }, [
          undo
            ? h('div', { key: 'undo', style: S.wsLeftUndo, 'data-ws-undo': undo }, [
              h('span', { key: 'm', style: S.grow }, t('wsArchiveDone')),
              h('button', {
                key: 'b',
                type: 'button',
                style: S.wsLeftUndoBtn,
                title: t('wsUndoHint'),
                onClick: () => {
                  if (typeof onUndo === 'function') onUndo(undo)
                },
              }, t('wsUndo')),
            ])
            : null,
          archivedCount > 0
            ? h('div', { key: 'archived', style: S.wsLeftArchived }, `${archivedCount} ${t('wsArchived')}`)
            : null,
          blankCount > 0 && typeof onClearBlank === 'function'
            ? h('button', {
              key: 'clear-blank',
              type: 'button',
              style: S.wsLeftClear,
              title: t('wsClearBlankHint'),
              'data-ws-clear-blank': String(blankCount),
              onClick: onClearBlank,
            }, `${t('wsClearBlank')}（${blankCount}）`)
            : null,
        ]),
      ])
    }

    /**
     * 沉浸式：进首页先收起系统左栏、关掉右侧栏，让工作区占满整窗。
     * 平台只给了 layout.toggleSidebar()（盲切），所以先用「窗口宽 - 工作区宽」判断
     * 侧栏是不是展开的，展开才切；记一笔，离开时按情况还给用户。
     */
    const immersion = { collapsed: false, timer: 0 }

    function layoutOf(props) {
      const ctx = props && props.ctx
      if (!ctx || typeof ctx.get !== 'function') return null
      try {
        return ctx.get('layout') || null
      } catch {
        return null
      }
    }

    /** 侧栏占掉的宽度（窗口宽 - 我们自己工作区宽）。量不到就返回 0。 */
    function workspaceRoomWidth(doc) {
      const root = doc ? doc.querySelector('[data-writing-workspace]') : null
      if (!root) return 0
      let width = 0
      try {
        width = root.getBoundingClientRect().width
      } catch {
        width = 0
      }
      if (!width) return 0
      return Math.max(0, window.innerWidth - width)
    }

    /** 当前主视图是不是某个写作会话（用来决定「离开首页后要不要把侧栏还回去」）。 */
    function writingSessionInView(props) {
      const ctx = props && props.ctx
      if (!ctx || typeof ctx.get !== 'function') return false
      try {
        const sessions = ctx.get('sessions')
        const list = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : null
        if (!list || !Array.isArray(list.ids)) return false
        return list.ids.some((id) => {
          const row = (list.byId && list.byId[id]) || {}
          const retained = row.retainedBy && ((row.retainedBy.mainView ?? 0) > 0)
          const preset = row.projectionValues && row.projectionValues.agentPreset
          return retained && preset === PRESET_ID
        })
      } catch {
        return false
      }
    }

    function useImmersiveWorkspace(props) {
      useEffect(() => {
        const layout = layoutOf(props)
        if (!layout) return undefined
        if (typeof layout.closeRightbar === 'function') {
          try {
            layout.closeRightbar()
          } catch {
            /* 没有右侧栏服务时忽略。 */
          }
        }
        const schedule = typeof window.requestAnimationFrame === 'function'
          ? (fn) => window.requestAnimationFrame(fn)
          : (fn) => window.setTimeout(fn, 16)
        let frame = 0
        try {
          frame = schedule(() => {
            if (workspaceRoomWidth(window.document) <= 120) return
            if (typeof layout.toggleSidebar !== 'function') return
            try {
              layout.toggleSidebar()
              immersion.collapsed = true
            } catch {
              /* 宿主不接受时保持原样。 */
            }
          })
        } catch {
          frame = 0
        }

        return () => {
          try {
            if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
          } catch {
            /* 忽略。 */
          }
          if (!immersion.collapsed) return
          // 离开时侧栏已经被用户自己展开了：别再去动它，交还被用户接管。
          if (workspaceRoomWidth(window.document) > 120) {
            immersion.collapsed = false
            return
          }
          // 等一拍再判断：进写作会话时保持沉浸，去别处才把系统左栏还回去。
          try {
            immersion.timer = window.setTimeout(() => {
              immersion.timer = 0
              if (writingSessionInView(props)) return
              const service = layoutOf(props)
              if (!service || typeof service.toggleSidebar !== 'function') return
              try {
                service.toggleSidebar()
                immersion.collapsed = false
              } catch {
                /* 忽略。 */
              }
            }, 600)
          } catch {
            /* 没有定时器环境时保持现状。 */
          }
        }
      }, [])
    }

    /**
     * 整页工作区：左「写作会话」、中「今天你需要写作什么材料？」、右「审查」。
     * 会话本身由 DSH 原生渲染（插件不能把原生对话搬进自己的页面），所以这里只做
     * 首页/大厅这一层；点新建或继续之后进入会话，中间就是真对话 + 底部输入框。
     */
    /** 注册失败的告警只打一次：宿主版本不认某个 slot 时，别每次刷新都刷屏。 */
    const warnedScopes = new Set()
    function warnOnce(scope, error) {
      const key = String(scope)
      if (warnedScopes.has(key)) return
      warnedScopes.add(key)
      try {
        const detail = error && error.message ? error.message : String(error)
        console.warn(`[writing-workbench] ${key} 注册失败：${detail}`)
      } catch {
        /* 没有 console 时忽略。 */
      }
    }

    /**
     * 新建写作会话时沿用的目录：优先取「真写过字」的那一篇的 cwd——空白会话可能是前几版
     * 遗留的（目录落在 profile 里），拿它当参照会把新会话也带沟里。
     */
    function workspaceCwdOf(rows) {
      if (!Array.isArray(rows)) return ''
      const real = rows.find(row => row && row.blank !== true && typeof row.cwd === 'string' && row.cwd)
      if (real) return real.cwd
      for (const row of rows) {
        if (row && typeof row.cwd === 'string' && row.cwd) return row.cwd
      }
      return ''
    }

    /** 这一篇挂在哪个工作区；认不出返回空串。 */
    function workspaceOwnerOf(snapshot, sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return ''
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      const hit = items.find(item => item && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId))
      return hit && typeof hit.workspaceId === 'string' ? hit.workspaceId : ''
    }

    /** 比较目录：大小写、斜杠方向、末尾斜杠都不算差别。 */
    function normalizePath(value) {
      if (typeof value !== 'string' || value === '') return ''
      return value.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    /** 这个目录对应的那个工作区；没有返回空串。 */
    function workspaceIdOfPath(snapshot, path) {
      const wanted = normalizePath(path)
      if (!wanted) return ''
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      const hit = items.find(item => item && normalizePath(item.path) === wanted)
      return hit && typeof hit.workspaceId === 'string' ? hit.workspaceId : ''
    }

    /**
     * 新会话挂到哪个工作区：先沿用当前选中的那一篇所在的、再沿用最近写的那篇所在的，
     * 再不然找跟那篇同目录的工作区。跟原生 `startSession` 的 `currentWorkspaceId ?? recent`
     * 一个意思——但**不瞎猜**：认不出就不挂（退回 cwd）。乱挂的后果很实在：新会话跑到
     * 别的目录里，那一篇能读到的素材就跟着不对了。
     */
    function targetWorkspaceId(snapshot, rows, selectedId) {
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      if (items.length === 0) return ''
      const selected = workspaceOwnerOf(snapshot, selectedId)
      if (selected) return selected
      // 参照「最近真写过字」的那一篇：空白会话可能是别处遗留的，别拿它定目录。
      const recent = (Array.isArray(rows) ? rows.find(row => row && row.blank !== true) : null)
        || (Array.isArray(rows) && rows.length > 0 ? rows[0] : null)
      if (!recent) return ''
      return workspaceOwnerOf(snapshot, recent.id) || workspaceIdOfPath(snapshot, recent.cwd)
    }

    /**
     * 原生首屏只在「这一篇确实挂在一个有名字的工作区里」时才用：那时它自己会画出
     * 「工作区」标签，输入框是可用的。认不出来（还没挂、工作区表没加载、那篇的 cwd
     * 只是默认目录）原生会把输入框禁成「选择工作区」——宁可不摆首屏，也不能摆一个
     * 打不了字的框上来，所以这种情况留在 active：输入框贴底但能直接打字。
     */
    function heroComposerReady(row, snapshot) {
      if (!row) return false
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      const owner = items.find(item => item && Array.isArray(item.sessionIds) && item.sessionIds.includes(row.id))
      if (!owner) return false
      return typeof owner.title === 'string' && owner.title !== ''
    }

    /**
     * 原生对话的挂载点：只转交 factory，消息流、输入框、附件、草稿、审批都还是
     * DSH 原生的——插件不自己画，也画不出来（2026-11-27 纪要要求用原生能力）。
     *
     * `welcome` 为真时（刚开出来的空白会话）转交 `phase: 'hero'` + `hero: true`，
     * 让原生按自己的首屏渲染：logo + 大字标题 + 输入框居中，而不是一条空对话。
     */
    function ConversationHost(props) {
      const renderFactorySlot = props && props.renderFactorySlot
      if (typeof renderFactorySlot !== 'function') return null
      const welcome = props.welcome === true
      return renderFactorySlot('conversation.content', {
        variant: 'main',
        phase: welcome ? 'hero' : 'active',
        hero: welcome,
      })
    }

    /**
     * 整页工作区：左「写作会话」、中「原生对话（含输入框）」或首页、右「审查」。
     * 中列挂的是 `conversation.content` factory：真对话、真输入框，不复制一份。
     */
    function WorkspaceView(props) {
      const t = (key) => {
        const value = translateOf(props)(key)
        return typeof value === 'string' ? value : key
      }
      const [notice, setNotice] = useState('')
      const [error, setError] = useState('')
      const [attempt, setAttempt] = useState(0)
      // 同步判断界面服务是否就绪：没就绪直接给出可重试的提示，不假装能开会话。
      const ready = typeof props.ready === 'function' ? props.ready() !== false : true

      // 能不能把原生对话嵌进来：需要 slot 给的 SessionProvider + renderSlot，
      // 以及 sessions 服务（借出 binding）。少一样就退回「点一篇跳过去」的老路。
      const canEmbed = typeof props.SessionProvider === 'function'
        && typeof props.renderSlot === 'function'
        && typeof props.ctx === 'object' && props.ctx !== null
      const [selectedId, setSelectedId] = useState(() => selectedWritingSession())
      const referenceRef = useRef(null)
      const [reference, setReference] = useState(null)
      const [previousReference, setPreviousReference] = useState(null)

      const sessionsOf = () => {
        const ctx = props.ctx
        if (!ctx || typeof ctx.get !== 'function') return null
        try {
          return ctx.get('sessions') || null
        } catch {
          return null
        }
      }

      useEffect(() => {
        ensureWorkspaceStyles(typeof window === 'undefined' ? undefined : window.document)
      }, [])

      // 选中一篇 → 借出那一篇的 Session binding，交给下面的 SessionProvider。
      useEffect(() => {
        if (!canEmbed || !selectedId) {
          const previous = referenceRef.current
          referenceRef.current = null
          if (previous) setPreviousReference(previous)
          setReference(null)
          return undefined
        }
        const sessions = sessionsOf()
        if (!sessions || typeof sessions.retain !== 'function') return undefined
        let next
        try {
          next = sessions.retain(selectedId, { source: REF_SOURCE })
        } catch {
          setError(t('openSessionFailed'))
          setSelectedId(null)
          rememberSelected(null)
          return undefined
        }
        const previous = referenceRef.current
        referenceRef.current = next
        if (previous && previous !== next) setPreviousReference(previous)
        setReference(next)
        rememberSession(selectedId)
        if (next && next.ready && typeof next.ready.catch === 'function') {
          next.ready.catch(() => setError(t('openSessionFailed')))
        }
        return undefined
      }, [selectedId, canEmbed])

      // 新引用已经交给 SessionProvider 之后再释放旧的，避免切换瞬间读到已释放的 binding。
      useEffect(() => {
        if (!previousReference || previousReference === reference) return undefined
        const timer = window.setTimeout(() => {
          try {
            previousReference.release()
          } catch {
            /* 已释放则忽略。 */
          }
        }, 200)
        return () => window.clearTimeout(timer)
      }, [previousReference, reference])

      useEffect(() => () => {
        try {
          if (referenceRef.current) referenceRef.current.release()
        } catch {
          /* 已释放则忽略。 */
        }
        referenceRef.current = null
      }, [])

      // 左右两列的宽度：默认值可以拖，拖完记住。
      /** 刚归档的那篇：左列底部给一个「撤销」，不用跑去系统会话列表。 */
      const [archivedUndo, setArchivedUndo] = useState(null)
      const [leftWidth, setLeftWidth] = useState(() => readWidth(LEFT_WIDTH_KEY, LEFT_WIDTH))
      const [rightWidth, setRightWidth] = useState(() => readWidth(RIGHT_WIDTH_KEY, RIGHT_WIDTH))
      // 左栏收起 / 展开：默认展开，选过一次就记住（下次进来还是你上次的样子）。
      const [leftCollapsed, setLeftCollapsed] = useState(() => readFlag(LEFT_COLLAPSED_KEY))
      const [dragging, setDragging] = useState('')
      const dragRef = useRef(null)

      useEffect(() => {
        if (!dragging) return undefined
        const doc = typeof window === 'undefined' ? null : window.document
        if (!doc || typeof doc.addEventListener !== 'function') return undefined
        const onMove = (event) => {
          const start = dragRef.current
          if (!start || start.side !== dragging) return
          const delta = Number(event.clientX) - start.startX
          if (dragging === 'left') setLeftWidth(clampWidth(start.startWidth + delta, LEFT_WIDTH))
          else setRightWidth(clampWidth(start.startWidth - delta, RIGHT_WIDTH))
        }
        const onUp = () => {
          dragRef.current = null
          setDragging('')
        }
        doc.addEventListener('mousemove', onMove)
        doc.addEventListener('mouseup', onUp)
        try {
          doc.body.style.userSelect = 'none'
          doc.body.style.cursor = 'col-resize'
        } catch {
          /* 没有 body 时忽略。 */
        }
        return () => {
          doc.removeEventListener('mousemove', onMove)
          doc.removeEventListener('mouseup', onUp)
          try {
            doc.body.style.userSelect = ''
            doc.body.style.cursor = ''
          } catch {
            /* 忽略。 */
          }
        }
      }, [dragging])

      // 只在不拖的时候落盘：拖拽过程中每帧都写 localStorage 没必要。
      useEffect(() => {
        if (!dragging) writeWidth(LEFT_WIDTH_KEY, leftWidth)
      }, [leftWidth, dragging])

      useEffect(() => {
        if (!dragging) writeWidth(RIGHT_WIDTH_KEY, rightWidth)
      }, [rightWidth, dragging])

      useEffect(() => {
        writeFlag(LEFT_COLLAPSED_KEY, leftCollapsed)
      }, [leftCollapsed])

      const beginDrag = (side) => (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        dragRef.current = {
          side,
          startX: Number(event && event.clientX) || 0,
          startWidth: side === 'left' ? leftWidth : rightWidth,
        }
        setDragging(side)
      }

      const nudgeWidth = (side, step) => {
        if (side === 'left') setLeftWidth(clampWidth(leftWidth + step, LEFT_WIDTH))
        else setRightWidth(clampWidth(rightWidth - step, RIGHT_WIDTH))
      }

      const resetWidth = (side) => {
        if (side === 'left') setLeftWidth(LEFT_WIDTH.def)
        else setRightWidth(RIGHT_WIDTH.def)
      }

      const divider = (side) => h('div', {
        key: `divider-${side}`,
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': t('wsResize'),
        title: t('wsResize'),
        'data-ws-divider': side,
        tabIndex: 0,
        style: S.wsDivider(dragging === side),
        onMouseDown: beginDrag(side),
        onDoubleClick: () => resetWidth(side),
        onKeyDown: (event) => {
          const key = event && event.key
          if (key !== 'ArrowLeft' && key !== 'ArrowRight') return
          if (typeof event.preventDefault === 'function') event.preventDefault()
          nudgeWidth(side, key === 'ArrowRight' ? 16 : -16)
        },
      }, [h('span', { key: 'line', style: S.wsDividerLine(dragging === side) })])

      const cached = loadSnapshot()
      const state = props.state && typeof props.state === 'object'
        ? props.state
        : (cached ? cached.state : null)
      const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
      const unbound = tasks.filter(task => task && task.id && !task.session_id)
      const onOpenSession = typeof props.onOpenSession === 'function' ? props.onOpenSession : null

      const statusOf = (sessionId) => {
        const hit = tasks.find(task => task && task.session_id === sessionId)
        return hit ? hit.status : null
      }
      const list = props.sessionList
      let rows = []
      if (Array.isArray(props.rows)) {
        rows = props.rows
      } else if (list && Array.isArray(list.ids)) {
        rows = list.ids
          .map(id => ({ id, ...((list.byId && list.byId[id]) || {}) }))
          .filter(row => row && (row.projectionValues && row.projectionValues.agentPreset) === PRESET_ID && row.origin !== 'subagent')
          .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))
          .map(row => ({
            id: row.id,
            displayTitle: row.displayTitle || row.title || row.id,
            blank: row.blank === true,
            cwd: typeof row.cwd === 'string' ? row.cwd : undefined,
            status: statusOf(row.id),
            when: row.updatedAt ? new Date(Number(row.updatedAt)).toLocaleDateString() : '',
          }))
      } else {
        // 没有会话钩子时（离线预览/单测）退回任务表：任务里挂着会话 id 的照样能点开。
        rows = tasks
          .filter(task => task && task.session_id)
          .map(task => ({
            id: task.session_id,
            displayTitle: task.title || task.id,
            blank: false,
            status: task.status,
            when: '',
          }))
      }

      // 归档过的会话不进左列（归档是「从列表收起来」，不是删除；可撤销）。
      const archivedSet = Array.isArray(props.archivedIds) ? new Set(props.archivedIds) : null
      let archivedCount = 0
      if (archivedSet !== null) {
        const kept = rows.filter(row => !archivedSet.has(row.id))
        archivedCount = rows.length - kept.length
        rows = kept
      }

      const uiWorkspaceOf = () => {
        const ctx = props.ctx
        if (!ctx || typeof ctx.get !== 'function') return null
        try {
          return ctx.get('uiWorkspace') || null
        } catch {
          return null
        }
      }

      const archiveSession = (sessionId) => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        const ui = uiWorkspaceOf()
        if (!ui || typeof ui.archiveSession !== 'function') {
          setError(t('wsArchiveUnavailable'))
          return
        }
        setError('')
        Promise.resolve(ui.archiveSession(sessionId))
          .then(() => {
            setArchivedUndo(sessionId)
            if (selectedId === sessionId) {
              setSelectedId(null)
              rememberSelected(null)
            }
          })
          .catch(() => setError(t('wsArchiveFailed')))
      }

      const undoArchive = (sessionId) => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        const ui = uiWorkspaceOf()
        if (!ui || typeof ui.unarchiveSession !== 'function') {
          setError(t('wsArchiveUnavailable'))
          return
        }
        setError('')
        Promise.resolve(ui.unarchiveSession(sessionId))
          .then(() => setArchivedUndo(null))
          .catch(() => setError(t('wsArchiveFailed')))
      }

      /**
       * 把「空白（还没写）」的会话一次性归档：这类会话只是开出来还没写过字，
       * 连点几次「＋ 新建」就会攒一堆。归档不是删除，系统会话列表的「已归档」里能找回。
       */
      const clearBlankSessions = () => {
        const ui = uiWorkspaceOf()
        if (!ui || typeof ui.archiveSession !== 'function') {
          setError(t('wsArchiveUnavailable'))
          return
        }
        const victims = rows
          .filter(row => row && row.blank === true && row.id !== selectedId)
          .map(row => row.id)
        if (victims.length === 0) return
        setError('')
        Promise.all(victims.map(sessionId => Promise.resolve()
          .then(() => ui.archiveSession(sessionId))
          .then(() => true)
          .catch(() => false)))
          .then((results) => {
            const failed = results.filter(ok => ok !== true).length
            if (failed > 0) setError(t('wsArchiveFailed'))
          })
      }

      const selectSession = (sessionId) => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        setError('')
        if (!canEmbed) {
          if (!onOpenSession || !onOpenSession(sessionId)) setError(t('openSessionFailed'))
          return
        }
        setSelectedId(sessionId)
        rememberSelected(sessionId)
        rememberSession(sessionId)
        rememberWritingSession(sessionId)
      }

      /**
       * 在指定目录里开一篇（或在同一目录里接着用已有的空会话）。
       *
       * `＋ 新建` 与左列的「目录」下拉共用这一条路：两条都是「在某个目录里要一篇能写字的
       * 空会话」，区别只是目录从哪来。宿主一 create 就把会话落盘，所以能复用就复用；
       * 只认同一个目录里的那一篇——别的目录里遗留的空会话不去碰，免得新文章又落到那个目录。
       */
      const openBlankIn = (target) => {
        const sessions = sessionsOf()
        if (!sessions || typeof sessions.create !== 'function') {
          setError(t('enterFailed'))
          return
        }
        setError('')
        const recentCwd = workspaceCwdOf(rows)
        const blanks = rows.filter(row => row && row.blank === true)
        const blankRow = target
          ? blanks.find(row => workspaceOwnerOf(props.workspaceSnapshot, row.id) === target)
          : blanks.find(row => normalizePath(row.cwd) === normalizePath(recentCwd))
        if (blankRow) {
          selectSession(blankRow.id)
          return
        }
        // 优先挂到工作区里（原生 `startSession` 就是这么建的）：挂着工作区，输入框才认
        // 得出目录、小标题才显示得出来，新会话也能照原生首屏渲染。
        // 没有工作区表时退回「带上当前写作会话的目录」——不带的话宿主会落到默认目录
        // （本机是 profile 目录），新会话就跟这一篇不在一块儿了。
        const options = { agentPreset: PRESET_ID }
        if (target) {
          options.workspaceId = target
        } else if (recentCwd) {
          options.cwd = recentCwd
        }
        Promise.resolve(sessions.create(options))
          .then((id) => {
            if (typeof id === 'string' && id !== '') selectSession(id)
            else setError(t('homeNewFailed'))
          })
          .catch(() => setError(t('homeNewFailed')))
      }

      const createSession = () => {
        if (!canEmbed) {
          if (!ready || typeof props.onNew !== 'function') {
            setError(t('enterFailed'))
            return
          }
          let ok = false
          try {
            ok = props.onNew() !== false
          } catch {
            ok = false
          }
          if (!ok) setError(t('enterFailed'))
          return
        }
        openBlankIn(targetWorkspaceId(props.workspaceSnapshot, rows, selectedId))
      }

      const resumeLast = () => {
        if (!canEmbed) {
          // 嵌不进原生对话时（老宿主/预览），退回「跳过去」的老路：由 uiWorkspace 打开那一篇。
          if (!ready || typeof props.onResume !== 'function') {
            setError(t('homeResumeFailed'))
            return
          }
          let ok = false
          try {
            ok = props.onResume() !== false
          } catch {
            ok = false
          }
          if (!ok) setError(t('homeResumeFailed'))
          return
        }
        const remembered = rememberedSession()
        const hit = remembered ? rows.find(row => row.id === remembered) : null
        const recent = hit || rows.find(row => row.blank !== true) || rows[0] || null
        if (!recent) {
          setNotice(t('homeRecentEmpty'))
          return
        }
        selectSession(recent.id)
      }

      // 左列「目录」下拉：新开的一篇放在哪个目录。原生首屏那个「工作区」标签走
      // `openWorkspace`（会新建会话并把主视图切走），所以那个藏掉，改用这个。
      const workspaceOptions = (props.workspaceSnapshot && Array.isArray(props.workspaceSnapshot.items)
        ? props.workspaceSnapshot.items
        : [])
        .filter(item => item && typeof item.workspaceId === 'string')
        .map(item => ({
          id: item.workspaceId,
          title: typeof item.title === 'string' ? item.title : '',
          path: typeof item.path === 'string' ? item.path : '',
        }))
      const currentWorkspaceId = targetWorkspaceId(props.workspaceSnapshot, rows, selectedId)

      // 一进来就停在上一篇（原型里点进去就是对话）：没记住就落到最近一篇。
      useEffect(() => {
        if (selectedId || !canEmbed) return
        if (!Array.isArray(rows) || rows.length === 0) return
        const recent = rows.find(row => row.blank !== true) || rows[0]
        if (!recent) return
        setSelectedId(recent.id)
        rememberSelected(recent.id)
      }, [selectedId, canEmbed, rows.length])

      const revalidate = () => {
        try {
          window.localStorage.removeItem(CACHE_KEY)
          setNotice(t('homeRevalidateDone'))
        } catch {
          setNotice(t('homeRevalidateFailed'))
        }
      }

      // 没有选中会话时（第一次进来 / 全归档了）：照原生首屏排一版欢迎页。
      // 五步与素材提示收成轻量两行，不再铺成卡片列表。
      const welcomeCenter = h('div', { key: 'center', style: S.wsCenter }, [
        h('div', { key: 'welcome', style: S.welcome, 'data-writing-home': '', 'data-writing-welcome': '' }, [
          h('div', { key: 'stack', style: S.welcomeStack }, [
            h('span', { key: 'mark', style: S.welcomeMark, 'aria-hidden': true }, h(PanelIcon, { size: 30, active: true })),
            h('h1', { key: 'h', style: S.welcomeTitle }, t('homeTitle')),
            h('p', { key: 'sub', style: S.welcomeSub }, t('homeSub')),
            h('div', { key: 'actions', style: S.welcomeActions }, [
              h('button', {
                key: 'resume',
                type: 'button',
                style: S.homeGhost,
                title: t('homeResumeHint'),
                onClick: resumeLast,
              }, t('homeResume')),
              h('button', {
                key: 'new',
                type: 'button',
                style: S.welcomeCta,
                title: t('homeNewHint'),
                onClick: createSession,
              }, t('homeNew')),
            ]),
            h('p', { key: 'hint', style: S.welcomeHint }, t('welcomeHint')),
            h('p', { key: 'collect', style: S.welcomeCollect }, t('welcomeCollect')),
            notice ? h('div', { key: 'notice', style: S.homeNotice }, notice) : null,
            error ? h('div', { key: 'error', style: S.homeError }, error) : null,
            h('div', { key: 'foot', style: S.welcomeFoot }, [
              h('button', {
                key: 'revalidate',
                type: 'button',
                style: S.homeGhost,
                title: t('homeRevalidateHint'),
                onClick: revalidate,
              }, t('homeRevalidate')),
              h('span', { key: 'note', style: S.welcomeCollect }, t('homeFoot')),
            ]),
            ready
              ? null
              : h('div', { key: 'foot-fail', style: S.welcomeFoot }, [
                h('span', { key: 'm', style: S.homeError }, t('enterFailed')),
                h('button', {
                  key: 'retry',
                  type: 'button',
                  style: S.homeGhost,
                  onClick: () => setAttempt(value => value + 1),
                }, t('retry')),
              ]),
          ]),
        ]),
      ])

      // 空白会话 = 刚「＋ 新建」出来的那一篇：中列照原生首屏渲染（logo + 大字标题 +
      // 输入框居中），而不是一条什么都没有的对话。工作区没挂上时原生会禁用输入框，
      // 这种情况下留在 active（输入框贴底但能直接打字），不摆一个不能输入的框上来。
      const selectedRow = selectedId ? (rows.find(row => row && row.id === selectedId) || null) : null
      const welcomeMode = Boolean(selectedRow && selectedRow.blank === true)
        && heroComposerReady(selectedRow, props.workspaceSnapshot)

      // 中列：选中了会话就是原生对话（空白会话走首屏），否则是欢迎页。
      let center = welcomeCenter
      if (canEmbed && reference) {
        center = h('div', { key: 'conv', style: S.wsCenter, 'data-ws-conv': '' }, [
          // 把「现在嵌的是哪一篇」传下去：输入框上方那条工作台靠它认会话。
          h(EMBED_SESSION_CONTEXT.Provider, { key: 'session', value: selectedId },
            h(props.SessionProvider, { key: selectedId, session: reference },
              h('div', {
                key: 'native',
                className: nativeRootClass(),
                'data-ws-conv-root': '',
                'data-phase': welcomeMode ? 'hero' : 'active',
              }, props.renderSlot(CONV_SLOT, welcomeMode ? { welcome: true } : {})))),
        ])
      }

      const right = h('div', { key: 'right', style: { ...S.wsRight, width: rightWidth }, 'data-ws-column': 'review' }, [
        h(VerificationPanel, { key: 'pane', sessionId: selectedId || props.paneSessionId, t }),
      ])

      return h('div', {
        style: S.workspace,
        'data-writing-workspace': '',
        'data-home-attempt': attempt,
        'data-ws-selected': selectedId || '',
        'data-ws-dragging': dragging || '',
      }, [
        h(SessionsColumn, {
          key: 'sessions',
          rows,
          unbound,
          t,
          selectedId,
          width: leftCollapsed ? LEFT_RAIL : leftWidth,
          collapsed: leftCollapsed,
          onToggle: () => setLeftCollapsed(value => !value),
          onNew: createSession,
          onOpen: selectSession,
          onArchive: archiveSession,
          undo: archivedUndo,
          onUndo: undoArchive,
          archivedCount,
          blankCount: rows.filter(row => row && row.blank === true && row.id !== selectedId).length,
          onClearBlank: clearBlankSessions,
          workspaces: workspaceOptions,
          currentWorkspaceId: currentWorkspaceId,
          onPickWorkspace: (workspaceId) => {
            if (typeof workspaceId === 'string' && workspaceId !== '') openBlankIn(workspaceId)
          },
        }),
        // 收起时不需要拖拽把手：那 6px 宽度留给对话区，展开按钮就在窄轨顶部。
        leftCollapsed ? null : divider('left'),
        center,
        divider('right'),
        right,
      ])
    }

    /** 有 useSessions 钩子时（真机）用它取会话表，跟着会话列表刷新。 */
    /** 没有 useWorkspaces 钩子时用它顶上：不取快照，但保证 hook 调用顺序稳定。 */
    function useNoSnapshot() {
      return null
    }

    function WorkspaceLive(props) {
      const list = props.useSessions(snapshot => snapshot)
      // 归档集合在 workspace 快照里（会话表本身不带归档标记）。
      const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : useNoSnapshot
      const workspaceSnapshot = useWorkspaces(snapshot => snapshot)
      const archivedIds = workspaceSnapshot && Array.isArray(workspaceSnapshot.archivedSessionIds)
        ? workspaceSnapshot.archivedSessionIds
        : null
      // 工作区表也给中列看一眼：空白会话要走原生首屏时，得先确认输入框不会是禁用的。
      return h(WorkspaceView, { ...props, sessionList: list, archivedIds, workspaceSnapshot })
    }

    /** 没有钩子时（离线预览/单测）用快照里的任务表兜底。 */
    function WorkspaceStatic(props) {
      return h(WorkspaceView, props)
    }

    /**
     * 整页工作区入口：侧栏那支笔选中时，整块 main 面板就是它。
     * 左列选一篇，中列就是那一篇的原生对话（含输入框），右列是审查。
     */
    function WorkspacePage(props) {
      useImmersiveWorkspace(props)
      const Inner = typeof props.useSessions === 'function' ? WorkspaceLive : WorkspaceStatic
      return h(Inner, props)
    }

    /** 兼容旧名字（预览脚本与单测按 HomePanel 取组件）。 */
    function HomePanel(props) {
      return h(WorkspacePage, props)
    }

    /**
     * 会话里的常驻工作台：贴在输入框上方的整宽面板。
     * 只在「宣传写作专家」会话出现，默认收起；展开后可看素材/方法/提纲/草稿/审稿。
     */
    function WorkbenchDock(props) {
      const t = (key) => {
        const value = translateOf(props)(key)
        return typeof value === 'string' ? value : key
      }
      const useProjection = props.useProjection
      // 会话 id 优先取外层（我们内嵌对话时传下来的）——内嵌时 slot 作用域可能不给。
      const sessionId = embedSessionId(props.sessionId)
      const preset = typeof useProjection === 'function' ? useProjection('agentPreset') : undefined
      const [cached, setCached] = useState(() => loadSnapshot(sessionId))
      const [open, setOpen] = useState(false)
      const [tab, setTab] = useState(null)
      const [notice, setNotice] = useState('')

      useEffect(() => {
        const refresh = () => setCached(loadSnapshot(sessionId))
        try {
          window.addEventListener(SNAPSHOT_EVENT, refresh)
        } catch {
          /* 没有事件环境时只依赖挂载时读取。 */
        }
        refresh()
        if (preset === PRESET_ID) rememberSession(sessionId)
        return () => {
          try {
            window.removeEventListener(SNAPSHOT_EVENT, refresh)
          } catch {
            /* 同上。 */
          }
        }
      }, [sessionId, preset])

      // 写作会话才显示。preset 投影暂不可用时，退回到「本会话有工作台快照」或
      // 「本插件记下的写作会话」这两条证据——内嵌原生对话时投影可能还没到。
      const knownWriting = isKnownWritingSession(sessionId)
      if (
        preset !== PRESET_ID
        && !((preset === undefined || preset === null) && (cached || knownWriting))
      ) return null

      const state = cached ? cached.state : null
      const task = state ? state.task : null
      const corpus = state && state.corpus ? state.corpus : null
      const pending = state ? verifyTotal(state) : 0
      // 其他在写的文章：Host 在 v3 payload 里带 session_id，才能一键跳回那个会话。
      // 直接列出来（最多 3 条），不做折叠——用户要的就是「像会话一样切换」。
      const othersAll = state && Array.isArray(state.tasks) ? state.tasks : []
      const unbound = othersAll.filter(entry => !entry.session_id)
      const others = othersAll.slice(0, 3)
      const onNew = typeof props.onNew === 'function' ? props.onNew : null
      const onOpenSession = typeof props.onOpenSession === 'function' ? props.onOpenSession : null

      // 点「待核实 N」：优先开右侧栏；打不开就地展开审稿页，并说明原因。
      const showVerification = (claimId) => {
        if (openVerifyFor(sessionId, claimId)) {
          setNotice('')
          return
        }
        setOpen(true)
        setTab('audit')
        setNotice(t('verifyUnavailable'))
      }

      // 点步骤条上的一步：展开工作台并切到那一步的产物。第 1 步没有单独的面板，
      // 落到素材页（「明确任务」的产物就是素材范围与文体）。
      const openStep = (pane) => {
        if (!pane) return
        setOpen(true)
        setTab(pane)
      }

      const cite = useCiteSheet(state, t)
      // 步骤以 Host 给的 task.step 为准；旧快照没有这个字段才退回按状态推算。
      const step = task && Number.isInteger(task.step) ? task.step : stepIndexOf(task ? task.status : undefined)

      // 新会话（刚「＋ 新建」出来、还没有任何快照）：输入框上方只留一行说明，
      // 不摆五步条与空面板——那一屏要的就是原生首屏（logo + 大字标题 + 输入框）。
      if (!state) {
        return h('div', { style: S.heroHint, 'data-writing-dock': '', 'data-dock-blank': '' }, [
          h('span', { key: 'hint' }, t('heroHint')),
        ])
      }

      return h('div', { style: S.dock, 'data-writing-dock': '' }, [
        h(StepBar, { key: 'steps', step, t, onPick: openStep }),
        h('div', { key: 'bar', style: S.dockBar }, [
          h('span', { key: 'title', style: S.title }, t('dockTitle')),
          task
            ? h('span', { key: 'status', style: pillTone(task.status, S.pill) }, task.status_label || task.status)
            : h('span', { key: 'status', style: S.pill }, t('noTask')),
          pending > 0
            ? h('button', {
              key: 'verify',
              type: 'button',
              style: S.verifyChip('var(--dsw-alias-state-warn-primary, #b07a1e)'),
              title: t('verifyOpen'),
              onClick: () => showVerification(null),
            }, `${t('verifyCount')} ${pending}`)
            : null,
          corpus && corpus.materials === 0
            ? h('span', { key: 'stats', style: S.muted }, t('emptyDockHint'))
            : (corpus
              ? h('span', { key: 'stats', style: S.muted },
                `${corpus.materials} ${t('materials')} · ${corpus.paragraphs} ${t('paragraphs')} · ${corpus.images} ${t('images')}`)
              : null),
          task && task.no_sources
            ? h('span', { key: 'nosrc', style: S.chip }, t('noSourcesTask'))
            : null,
          task ? h('span', { key: 'id', style: S.badge }, task.id) : null,
          othersAll.length > 0
            ? h('span', { key: 'others', style: S.chip }, `${t('othersToggle')} ${othersAll.length}`)
            : null,
          onNew
            ? h('button', {
              key: 'new',
              type: 'button',
              style: S.dockToggle,
              title: t('newArticleHint'),
              onClick: () => {
                if (!onNew()) setNotice(t('newArticleFailed'))
              },
            }, t('newArticle'))
            : null,
          h('span', { key: 'grow', style: S.grow }),
          h('button', {
            key: 'toggle',
            type: 'button',
            style: S.dockToggle,
            onClick: () => setOpen(value => !value),
          }, open ? t('dockCollapse') : t('dockExpand')),
        ]),
        notice ? h('div', { key: 'notice', style: S.muted }, notice) : null,
        !task && unbound.length > 0
          ? h('div', { key: 'adopt', style: S.muted, 'data-adopt-hint': unbound.map(entry => entry.id).join(',') },
            `${t('adoptHint')} ${unbound.map(entry => entry.id).join('、')}（${t('adoptHowTo')}）`)
          : null,
        others.length > 0
          ? h('div', { key: 'others', style: S.dockBody }, others.map(entry => h('div', {
            key: entry.id,
            style: S.othersRow,
            'data-other-task': entry.id,
          }, [
            h('span', { key: 'id', style: S.badge }, entry.id),
            h('span', { key: 'status', style: pillTone(entry.status, S.pill) }, entry.status),
            h('span', { key: 'title', style: S.othersTitle, title: entry.title }, entry.title || '—'),
            h('span', { key: 'grow', style: S.grow }),
            entry.session_id && onOpenSession
              ? h('button', {
                key: 'open',
                type: 'button',
                style: S.dockToggle,
                onClick: () => {
                  if (!onOpenSession(entry.session_id)) setNotice(t('openSessionFailed'))
                },
              }, t('othersOpen'))
              : h('span', { key: 'unbound', style: S.muted }, t('othersUnbound')),
          ])))
          : null,
        open
          ? h('div', { key: 'body', style: S.dockBody }, [
            state
              ? h(WorkbenchBody, {
                key: 'wb',
                state,
                t,
                compact: true,
                ...(tab ? { tab } : {}),
                ...(tab ? { setTab } : {}),
                ...(notice ? { notice } : {}),
                onOpenVerify: showVerification,
                onCite: cite.openCite,
              })
              : h('div', { key: 'none', style: S.muted }, t('noSnapshot')),
            cached
              ? h('div', { key: 'at', style: S.muted }, `${t('snapshotAt')} ${new Date(cached.at).toLocaleString()}`)
              : null,
          ])
          : null,
        cite.element,
      ])
    }

    /** 必需服务：slot 注册表与本地化字典。 */
    const inject = ['slots', 'locale', 'sessions']

    /**
     * 右侧栏「待核实条目」面板（`sidebar.right.pane.tab` 的 body）。
     *
     * 数据来自本会话最近一次工作台快照（与 dock 同一份缓存），不读 Host 文件、
     * 不发自定义 RPC；快照刷新时面板自动跟着刷新。
     */
    function VerificationPanel(props) {
      const t = (key) => {
        const value = translateOf(props)(key)
        return typeof value === 'string' ? value : key
      }
      const sessionId = props.sessionId
      const [cached, setCached] = useState(() => loadSnapshot(sessionId))
      const [filter, setFilter] = useState('all')
      // 右栏三入口：默认停在「审查报告」，和会前行为一致；可被外部指定（离线预览/深链接）。
      const [pane, setPane] = useState(() => (typeof props.initialPane === 'string' ? props.initialPane : 'audit'))

      useEffect(() => {
        const refresh = () => setCached(loadSnapshot(sessionId))
        try {
          window.addEventListener(SNAPSHOT_EVENT, refresh)
        } catch {
          /* 没有事件环境时只依赖挂载时读取。 */
        }
        refresh()
        return () => {
          try {
            window.removeEventListener(SNAPSHOT_EVENT, refresh)
          } catch {
            /* 同上。 */
          }
        }
      }, [sessionId])

      // 上传/粘贴完就按会话重取一份快照：素材列表与页签数字立刻更新，
      // 不用等模型下一轮调 writing_workbench。
      const refreshFromHost = () => {
        const query = typeof sessionId === 'string' && sessionId
          ? `?session=${encodeURIComponent(sessionId)}`
          : ''
        apiCall(`/state${query}`)
          .then((payload) => {
            if (payload && payload.state) saveSnapshot(payload.state, sessionId)
          })
          .catch(() => {
            /* 刷新失败不影响这次导入的结果：列表下次进页签时再读。 */
          })
      }

      // 打开页签时带的 params.focus：点某一条进来就高亮那一条。
      let focusId = null
      if (typeof props.useTabInfo === 'function') {
        try {
          const info = props.useTabInfo()
          const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null
          if (params && typeof params.focus === 'string') focusId = params.focus
        } catch {
          focusId = null
        }
      }

      const state = cached ? cached.state : null
      const task = state ? state.task : null
      const ver = task ? verificationOf(state) : null
      const items = ver ? ver.items : []
      // 筛选计数按**实际列出的条目**统计：Host 的 counts 是审计口径（分母是全部主张），
      // 与这里能展开的条目不是一回事，混用会出现「chip 显示 0 条、下面却列着 3 条」。
      const valueOf = (kind) => items.filter(item => kindOf(item) === kind).length

      const filters = [
        // 「全部」是本版审计列出的总条数；右边那个红色数字才是「还没处理完的」。
        { id: 'all', label: t('verifyFilterAll'), count: ver === null || ver === undefined ? 0 : (typeof ver.all === 'number' ? ver.all : ver.total) },
        ...VERIFY_KINDS.map(kind => ({
          id: kind,
          label: t(VERIFY_LABEL[kind]),
          count: valueOf(kind),
        })),
      ]

      const head = h('div', { key: 'head', style: S.verifyHead }, [
        h('span', { key: 'title', style: S.verifyTitleText },
          pane === 'kb' ? t('kbTitle') : pane === 'pref' ? t('prefTitle') : t('verifyTitle')),
        pane === 'audit' && ver && ver.total > 0
          ? h('span', { key: 'n', style: S.verifyChip(verifyTone(valueOf('conflict') > 0 ? 'conflict' : 'partial')) }, String(ver.total))
          : null,
        pane === 'kb' && state && Array.isArray(state.materials)
          ? h('span', { key: 'm', style: S.verifyChip(verifyTone('issue')) }, String(state.materials.length))
          : null,
        task ? h('span', { key: 'task', style: S.badge }, task.id) : null,
        task ? h('span', { key: 'st', style: pillTone(task.status, S.pill) }, task.status_label || task.status) : null,
        h('span', { key: 'grow', style: S.grow }),
      ])

      const meta = [
        ver && ver.audited_at ? `${t('verifyAuditedAt')} ${new Date(ver.audited_at).toLocaleString()}` : null,
        cached ? `${t('snapshotAt')} ${new Date(cached.at).toLocaleString()}` : null,
      ].filter(Boolean)

      // 右栏三个入口：知识库（素材与范文）/ 审查报告（待核实条目）/ 个性化指令。
      // 2026-11-27 会议：三个入口放在同一个页签里，不各占一个页签，免得右栏被挤满。
      const entriesRow = h('div', { key: 'entries', style: S.entries }, [
        h('button', {
          key: 'kb',
          type: 'button',
          style: S.entry(pane === 'kb', false),
          'data-entry': 'kb',
          onClick: () => setPane('kb'),
        }, [
          h('span', { key: 'n', style: S.entryName }, t('entryKb')),
          h('span', { key: 's', style: S.entrySub }, t('entryKbSub')),
        ]),
        h('button', {
          key: 'audit',
          type: 'button',
          style: S.entry(pane === 'audit', false),
          'data-entry': 'audit',
          onClick: () => setPane('audit'),
        }, [
          h('span', { key: 'n', style: S.entryName }, t('entryAudit')),
          h('span', { key: 's', style: S.entrySub }, ver && ver.total > 0 ? `${t('entryAuditSub')} ${ver.total}` : t('entryAuditSub')),
        ]),
        h('button', {
          key: 'pref',
          type: 'button',
          style: S.entry(pane === 'pref', false),
          'data-entry': 'pref',
          onClick: () => setPane('pref'),
        }, [
          h('span', { key: 'n', style: S.entryName }, t('entryPref')),
          h('span', { key: 's', style: S.entrySub }, t('entryPrefSub')),
        ]),
      ])

      const frame = children => h('div', { style: S.verifyPanel }, [entriesRow, ...children])

      if (pane === 'kb') {
        return frame([
          head,
          h('div', { key: 'body', style: S.verifyScroll }, [
            // 加素材放在列表上面：知识库这一页的第一件事就是「怎么把材料放进来」。
            h(MaterialUploader, {
              key: 'up',
              t,
              onImported: refreshFromHost,
              initialPaste: props.initialPaste === true,
            }),
            state
              ? h(MaterialsPane, { key: 'm', state, t })
              : h('div', { key: 'e', style: S.verifyEmpty }, t('verifyNoSnapshot')),
          ]),
          h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
        ])
      }

      if (pane === 'pref') {
        return frame([
          head,
          h('div', { key: 'body', style: S.verifyScroll }, [
            h(PreferencesEditor, { key: 'pref', t }),
          ]),
          h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
        ])
      }

      if (!state) {
        return frame([
          head,
          h('div', { key: 'empty', style: S.verifyEmpty }, t('verifyNoSnapshot')),
          h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
        ])
      }

      if (!task) {
        return frame([
          head,
          h('div', { key: 'empty', style: S.verifyEmpty }, t('verifyEmptyNoTask')),
          h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
        ])
      }

      if (!ver) {
        return frame([
          head,
          h('div', { key: 'empty', style: S.verifyEmpty }, t('verifyEmptyNoAudit')),
          h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
        ])
      }

      const visible = filter === 'all' ? items : items.filter(item => kindOf(item) === filter)

      return frame([
        head,
        meta.length > 0 ? h('div', { key: 'meta', style: S.verifyLabel }, meta.join(' · ')) : null,
        h('div', { key: 'filters', style: S.verifyFilters }, filters
          .filter(item => item.id === 'all' || item.count > 0)
          .map(item => h('button', {
            key: item.id,
            type: 'button',
            style: S.verifyFilter(filter === item.id),
            onClick: () => setFilter(item.id),
          }, `${item.label} ${item.count}`))),
        h('div', { key: 'list', style: S.verifyScroll }, [
          visible.length > 0
            ? h(VerifyList, { key: 'l', items: visible, t, focusId })
            : h('div', { key: 'e', style: S.verifyEmpty }, ver.total === 0 ? t('verifyEmptyClean') : t('verifyOpenHint')),
          ver.truncated ? h('div', { key: 'tr', style: S.verifyLabel }, t('verifyTruncated')) : null,
          ver.legacy ? h('div', { key: 'lg', style: S.verifyLabel }, t('verifyEmptyNoAudit')) : null,
        ]),
        h('div', { key: 'how', style: S.verifyLabel }, t('verifyHowToUpdate')),
        h('div', { key: 'foot', style: S.verifyFooter }, t('verifyFooter')),
      ])
    }

    /** 右侧栏页签标题：`待核实条目 · N`，跟着快照变。 */
    function VerificationTitle(props) {
      const t = (key) => {
        const value = translateOf(props)(key)
        return typeof value === 'string' ? value : key
      }
      const [cached, setCached] = useState(() => loadSnapshot(props.sessionId))

      useEffect(() => {
        const refresh = () => setCached(loadSnapshot(props.sessionId))
        try {
          window.addEventListener(SNAPSHOT_EVENT, refresh)
        } catch {
          /* 同上。 */
        }
        return () => {
          try {
            window.removeEventListener(SNAPSHOT_EVENT, refresh)
          } catch {
            /* 同上。 */
          }
        }
      }, [props.sessionId])

      const state = cached ? cached.state : null
      const total = state ? verifyTotal(state) : 0
      return h('span', { style: S.verifyTitleText }, total > 0 ? `${t('verifyTitle')} · ${total}` : t('verifyTitle'))
    }

    /** 记住「最近待过的写作会话」，点笔时优先回到它。 */
    function rememberSession(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      try {
        window.localStorage.setItem(LAST_SESSION_KEY, sessionId)
      } catch {
        /* 无存储权限时只影响下次进入的默认选择。 */
      }
    }

    function rememberedSession() {
      try {
        const value = window.localStorage.getItem(LAST_SESSION_KEY)
        return typeof value === 'string' && value !== '' ? value : null
      } catch {
        return null
      }
    }

    /** 把宽度收进允许区间；读不出数字就用默认值。 */
    function clampWidth(value, range) {
      const number = Number(value)
      if (!Number.isFinite(number)) return range.def
      return Math.min(range.max, Math.max(range.min, Math.round(number)))
    }

    function readWidth(key, range) {
      try {
        return clampWidth(window.localStorage.getItem(key), range)
      } catch {
        return range.def
      }
    }

    function writeWidth(key, value) {
      try {
        window.localStorage.setItem(key, String(value))
      } catch {
        /* 无存储权限时只影响下次进入的宽度。 */
      }
    }

    /** 布尔偏好（左栏收起没有）：读不到就当 false，别让界面开成收起的。 */
    function readFlag(key) {
      try {
        return window.localStorage.getItem(key) === '1'
      } catch {
        return false
      }
    }

    function writeFlag(key, value) {
      try {
        window.localStorage.setItem(key, value ? '1' : '0')
      } catch {
        /* 无存储权限时只影响下次进入的状态。 */
      }
    }

    /** 整页工作区里当前选中的那篇：重开窗口还停在上一篇。 */
    function selectedWritingSession() {
      try {
        const value = window.localStorage.getItem(SELECTED_KEY)
        return typeof value === 'string' && value !== '' ? value : null
      } catch {
        return null
      }
    }

    function rememberSelected(id) {
      try {
        if (typeof id === 'string' && id !== '') window.localStorage.setItem(SELECTED_KEY, id)
        else window.localStorage.removeItem(SELECTED_KEY)
      } catch {
        /* 无存储权限时只影响下次进入的默认选择。 */
      }
    }

    /**
     * 记下「这些会话确定是写作会话」。内嵌原生对话时，输入框上方那条工作台
     * 靠的是 `agentPreset` 投影；投影一时拿不到时，用这份名单兜底，
     * 免得写作会话里工作台整条消失。
     */
    function rememberWritingSession(id) {
      if (typeof id !== 'string' || id === '') return
      try {
        const raw = window.localStorage.getItem(WRITING_SESSIONS_KEY)
        const list = raw ? String(raw).split(',').filter(Boolean) : []
        const next = [id, ...list.filter(entry => entry !== id)].slice(0, 24)
        window.localStorage.setItem(WRITING_SESSIONS_KEY, next.join(','))
      } catch {
        /* 无存储权限时只影响兜底判定。 */
      }
    }

    function isKnownWritingSession(id) {
      if (typeof id !== 'string' || id === '') return false
      try {
        const raw = window.localStorage.getItem(WRITING_SESSIONS_KEY)
        return raw ? String(raw).split(',').includes(id) : false
      } catch {
        return false
      }
    }

    /**
     * 进入写作会话。一篇 = 一个会话，所以顺序是：
     *   1. 当前正打开的会话就是写作会话 → 什么都不做（不要另开一个）；
     *   2. 上次待过的写作会话还在 → 回到它；
     *   3. 最近更新的非空写作会话 → 打开它；
     *   4. 有空白写作会话 → 复用它；
     *   5. 都没有 → 新建。
     * 返回 false 表示 uiWorkspace 还没就绪，由首页给出可重试的提示。
     */
    function openWritingSession(ctx) {
      const uiWorkspace = ctx.get ? ctx.get('uiWorkspace') : undefined
      if (!uiWorkspace || typeof uiWorkspace.startSession !== 'function') return false

      const sessions = ctx.get ? ctx.get('sessions') : undefined
      let rows = []
      try {
        const list = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : null
        if (list && Array.isArray(list.ids)) {
          rows = list.ids
            .map(id => ({ id, ...((list.byId && list.byId[id]) || {}) }))
        }
      } catch {
        rows = []
      }

      const writingRows = rows.filter((row) => {
        const preset = row.projectionValues && row.projectionValues.agentPreset
        return preset === PRESET_ID && row.origin !== 'subagent'
      })
      const idOf = row => (typeof row.sessionId === 'string' && row.sessionId ? row.sessionId : row.id)
      const open = (id) => {
        if (!id || typeof uiWorkspace.openSession !== 'function') return false
        uiWorkspace.openSession(id)
        return true
      }

      // 1) 用户已经在这篇里：不要把他弹到别的会话去。
      const current = rows.find(row => row.retainedBy && (row.retainedBy.mainView ?? 0) > 0)
      if (current && writingRows.some(row => idOf(row) === idOf(current))) return true

      // 2) 上次待过的那篇。
      const remembered = rememberedSession()
      if (remembered && writingRows.some(row => idOf(row) === remembered)) {
        if (open(remembered)) return true
      }

      // 3) 最近更新的非空写作会话（这才是「我那篇文章」）。
      const nonBlank = writingRows
        .filter(row => row.blank !== true)
        .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))
      if (nonBlank.length > 0 && open(idOf(nonBlank[0]))) return true

      // 4) 空白写作会话：复用它，别制造一堆空会话。
      const blank = writingRows.find(row => row.blank === true)
      if (blank && open(idOf(blank))) return true

      // 不传 workspaceId：沿用当前/最近的工作区，避免额外的访问校验。
      //
      // 注意：这里**不能**再调用 layout.selectPanel()。openWorkspaceSession 会先用
      // layout.beginNavigation() 取导航信号，等会话创建完才 replaceMain 并
      // selectPanel(null) 切回对话；中途任何一次 selectPanel 都会 abort 那次
      // 导航，结果是「新会话已建好却没被打开」，界面退回上一个会话。
      uiWorkspace.startSession(undefined, { agentPreset: PRESET_ID, whenDraftExists: 'keep' })
      return true
    }

    /** 新建一篇：永远开一个新会话，不复用、不清空当前会话。 */
    function startNewArticle(ctx) {
      const uiWorkspace = ctx.get ? ctx.get('uiWorkspace') : undefined
      if (!uiWorkspace || typeof uiWorkspace.startSession !== 'function') return false
      try {
        uiWorkspace.startSession(undefined, { agentPreset: PRESET_ID, whenDraftExists: 'keep' })
        return true
      } catch {
        return false
      }
    }

    /** 跳到另一篇文章所在的会话（一篇 = 一个会话）。 */
    function openArticleSession(ctx, sessionId) {
      const uiWorkspace = ctx.get ? ctx.get('uiWorkspace') : undefined
      if (!uiWorkspace || typeof uiWorkspace.openSession !== 'function') return false
      if (typeof sessionId !== 'string' || sessionId === '') return false
      try {
        uiWorkspace.openSession(sessionId)
        return true
      } catch {
        return false
      }
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(LOCALE_NS, dictionaries), 'writing-workbench: dictionaries')

      const t = typeof ctx.locale.bind === 'function'
        ? ctx.locale.bind(LOCALE_NS)
        : (key) => key

      // 1) 对话里的工具卡片
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
        name: 'tool.call.toolview',
        key: TOOL_NAME,
        locale: LOCALE_NS,
      }, WorkbenchCard))

      // 1b) 会改任务状态的工具：各挂一行「流程」卡片，收到即把步骤条刷新到位。
      //     没有这一步时，模型在起草/审计/导出之间不调工作台，面板就停在旧快照上。
      for (const toolName of FLOW_TOOLS) {
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: toolName,
          locale: LOCALE_NS,
        }, FlowCard))
      }

      // 2) 侧栏图标：id 与 3) 的 main key 必须一致，侧栏才能把按钮指向这个面板。
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        label: () => t('panelLabel'),
      }, PanelIcon))

      // 3) 会话内常驻工作台：贴在输入框上方，只在写作会话里出现。
      //    先注册它，再注册整页工作区——整页那处会声明子 slot，万一宿主版本不认，
      //    也只影响整页，不至于把输入框上方这条工作台一起带走。
      //    onNew / onOpenSession 是「一篇 = 一个会话」的两个动作：
      //    新建另一篇、跳到另一篇所在的会话。
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'writing-workbench-dock',
        order: 15,
        locale: LOCALE_NS,
      }, props => h(WorkbenchDock, {
        ...props,
        onNew: () => startNewArticle(ctx),
        onOpenSession: sessionId => openArticleSession(ctx, sessionId),
      })))

      // 4) 中间栏：整页工作区（左「写作会话」/ 中「原生对话」/ 右「审查」）。
      //    中列挂的是原生 `conversation.content` factory（真对话、真输入框），
      //    所以 main 要声明一个 session 作用域的子 slot，用它拿到 SessionProvider。
      //    这一处用 try/catch 兜住：子 slot 声明在旧宿主上可能不被接受，
      //    兜底再注册一次「不带 children 的 main」，页面照样在，只是中列退回跳转。
      const mainComponent = slotProps => h(WorkspacePage, {
        ...(slotProps || {}),
        ctx,
        t,
        state: slotProps && slotProps.state,
        ready: () => {
          const uiWorkspace = ctx.get ? ctx.get('uiWorkspace') : undefined
          const sessions = ctx.get ? ctx.get('sessions') : undefined
          return Boolean(
            (uiWorkspace && typeof uiWorkspace.startSession === 'function')
            || (sessions && typeof sessions.create === 'function'),
          )
        },
        onNew: () => startNewArticle(ctx),
        onResume: () => openWritingSession(ctx),
        onOpenSession: sessionId => openArticleSession(ctx, sessionId),
      })

      let mainWithConversation = false
      try {
        ctx.slots.inject(CONV_SLOT, () => ctx.slots.register({
          name: CONV_SLOT,
          kind: 'single',
          scope: 'session',
        }, ConversationHost))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          children: { [CONV_SLOT]: { kind: 'single', scope: 'session' } },
        }, mainComponent))
        mainWithConversation = true
      } catch (error) {
        warnOnce('main+conversation slot', error)
      }
      if (!mainWithConversation) {
        try {
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, mainComponent))
        } catch (error) {
          warnOnce('main slot', error)
        }
      }

      // 5) 右侧栏「待核实条目」页签：类型注册在 sidebarRightTabs 上，
      //    body / title 挂在按类型 id 取内容的两个 slot 里。
      //    用 ctx.inject 取服务，右侧栏插件没装时这段整块跳过，卡片与 dock 照常可用。
      runtime.openVerify = (sessionId, claimId) => {
        const sidebar = ctx.get ? ctx.get('sidebarRight') : undefined
        if (!sidebar) return false
        const params = { focus: typeof claimId === 'string' && claimId ? claimId : null }
        // 打开后核对：会话没有挂载侧栏时 openTabIn 只是静默不做事，
        // 这里回读一次 tab 列表，确认真的开了，好让调用方走降级路径。
        const verifyOpened = () => {
          if (typeof sidebar.tabsIn !== 'function') return true
          try {
            return sidebar.tabsIn(sessionId).some(tab => tab && tab.kind === VERIFY_KIND)
          } catch {
            return false
          }
        }
        if (typeof sessionId === 'string' && sessionId && typeof sidebar.openTabIn === 'function') {
          try {
            sidebar.openTabIn(sessionId, VERIFY_KIND, { params })
          } catch {
            return false
          }
          return verifyOpened()
        }
        if (typeof sidebar.openTab === 'function') {
          try {
            sidebar.openTab(VERIFY_KIND, { params })
          } catch {
            return false
          }
          return true
        }
        return false
      }

      if (typeof ctx.inject === 'function') {
        ctx.inject(['sidebarRightTabs'], (scope) => {
          const tabs = scope ? scope.sidebarRightTabs : null
          if (!tabs || typeof tabs.register !== 'function') return
          // 只有右侧栏服务在场时才注册类型与内容：没装右侧栏插件时这两个 slot
          // 没人声明，注册会抛错——那会连带把卡片和工作台一起弄挂。
          try {
            const register = () => tabs.register({
              id: VERIFY_TAB_ID,
              kind: VERIFY_KIND,
              title: () => t('verifyTitle'),
            })
            if (typeof scope.effect === 'function') scope.effect(register, 'writing-workbench: verification tab type')
            else register()

            // 6) 页签内容与标题：key 必须等于页签类型的 id。
            ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: VERIFY_TAB_ID,
              locale: LOCALE_NS,
            }, VerificationPanel))

            ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: VERIFY_TAB_ID,
              locale: LOCALE_NS,
            }, VerificationTitle))
          } catch (error) {
            console.warn('[writing-workbench] 右侧栏面板不可用，已降级为就地展开审稿页', error)
          }
        })
      }
    }

    // 装载器同时看返回值与 exports 对象：两边都写，确保在原生 ESM 与
    // __ModuleLoader__ 包装下都能拿到 apply/inject（便于离线单测）。
    // `__ui` 只暴露几个纯展示组件，给离线预览与单测用（Host 不会调用）。
    const __ui = {
      CiteSheet,
      StepBar,
      HomePanel,
      WorkspacePage,
      SessionsColumn,
      ConversationHost,
      WorkbenchDock,
      FlowCard,
      VerifyItem,
      parseFlow,
      applyFlow,
      REVIEW_LABEL,
      itemsForCite,
      expandRef,
    }
    const api = { apply, inject, __ui }
    if (typeof exports === 'object' && exports !== null) {
      exports.apply = apply
      exports.inject = inject
      exports.__ui = __ui
    }
    return api
  },
})
