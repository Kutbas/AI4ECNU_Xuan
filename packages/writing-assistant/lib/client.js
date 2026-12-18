/**
 * 宣传材料智能写作工作台 · Client 插件
 *
 * 形态与官方客户端产物一致：由 __ModuleLoader__ 装载的模块工厂。
 * 注册五处 UI：
 *   1. `tool.call.toolview`（key `writing_workbench`）——对话内的五页签工作台卡片；
 *   2. `sidebar.panellist`（id `writing-workbench`）——侧栏图标（入口）；
 *   3. `main`（key `writing-workbench`）——整页工作区：左写作会话 / 中可嵌入的原生对话 /
 *      右审查。还没选会话时中列是欢迎页，照原生新会话首屏排（logo + 大字标题 +
 *      副标题 + 轻量两行），不再铺五步卡片；
 *   4. `conversation.input.dock`——会话里常驻的工作台面板（顶部五步进度条），
 *      仅在「宣传写作专家」会话出现；新会话（还没有快照）只留一行说明；
 *   5. `conversation.hero.workspace`（priority -1）——新会话首屏「工作区」标签的菜单。
 *      按钮和菜单都是原生的（原生 workspace.picker factory，含「添加工作区…」→ 系统
 *      目录选择器）；只是写作工作台打开时，选中目录后留在工作台并开一篇带写作 preset
 *      的空白会话，别处仍按原生行为走。
 *
 * 左列照原生侧栏按工作区分组：只列**有写作会话**的工作区（不在那儿写作的目录不展示），
 * 组标题的「＋」就在那个目录开一篇；头部是原生 folder-plus 的「添加工作区…」。
 *
 * 中列不是复制的对话：它把 `conversation.content` factory 转交给原生，空白会话给
 * `phase: 'hero'` + `hero: true`，于是新建出来的那一篇就是原生首屏（logo + 大字标题 +
 * 输入框居中，顶部还有原生工作区标签可选目录）——「欢迎页」由原生画，插件只补一句
 * 副标题式说明。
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
        matStatusUser: '本人提供',
        matStatusExample: '仅作样例',
        matStatusUnknown: '状态待确认',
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
        othersExpandHint: '展开其他在写的文章',
        othersCollapseHint: '收起其他在写的文章',
    adoptHint: '这几篇是 0.4.0 之前建的，还没绑会话：',
    adoptHowTo: '在对话里说「接着写 <任务号>」就能接过来',
        openSessionFailed: '打不开那个会话',
        lastSnapshot: '上次的工作台快照',
        noSnapshot: '还没有快照。在对话里说「打开写作工作台」就会生成。',
        snapshotAt: '记录于',
        // ── 首页（照新首屏：笔标 + 标题 + 副标题 + 只展示的体裁）──
        homeTitle: '今天写什么材料？',
        homeSub: '把素材交给我，先理清事实，再动笔写。',
        /** 首页只展示的四种体裁（不做点击筛选，用 | 分隔）。 */
        homeGenres: '经验总结|工作模式|问题导向|活动纪实',
        // 没有已就绪的工作区时，首页上才出现的兜底按钮。
        homeNew: '新建写作会话',
        homeNewHint: '开一个新会话写另一篇；当前这篇不受影响',
        homeNewFailed: '没建成新会话：界面服务还没就绪，稍等一下再点一次',
        // 新会话（空白）时贴在原生输入框上方的那一行说明。
        heroHint: '素材由你提供 · 提纲经你确认才会起草 · 第 1、3、5 步由人确认',
        // ── 整页工作区（左会话 / 中首页 / 右审查）──
        wsSessions: '写作会话',
        wsSessionsEmpty: '还没有写作会话：点上面的「＋ 新建」开一篇。',
        wsNewShort: '＋ 新建',
        wsAddWorkspace: '添加工作区…',
        wsAddWorkspaceHint: '选择目录：在某个文件夹里新建一篇写作会话，或把新文件夹加为工作区',
        wsChooseWorkspaceFirst: '先选一个目录：写作会话要放在某个文件夹里。',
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
    wsGroupNew: '在这个工作区里新建一篇',
    wsUngrouped: '未分组',
    wsExpandMore: '展开其余 {n} 个会话',
    wsAgoNow: '刚刚',
    wsAgoMinutes: '{n}分钟前',
    wsAgoHours: '{n}小时前',
    wsAgoDays: '{n}天前',
    wsAgoMonths: '{n}个月前',
    wsAgoYears: '{n}年前',
        wsWorkspaceHint: '新开的一篇放在这个目录里。会话本身不能换目录，所以选另一个目录会另开一篇空会话。',
        wsClearBlankHint: '把「空白（还没写）」的会话归档：它们只是开出来还没写过字，系统会话列表的「已归档」里能找回',
        wsArchiveFailed: '归档没成功：这篇可能还在跑，先让它停下来，或到系统会话列表里归档',
        wsArchiveUnavailable: '当前宿主不支持归档（uiWorkspace.archiveSession 不可用）',
        wsPending: '在写',
        wsBlank: '空白（还没写）',
        wsUnbound: '未绑定会话的旧任务',
        wsUnboundHint: '在对话里说「接着写 T…」就能接过来。',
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
        stepGate: '按顺序推进，不能跳步',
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
        panelTools: '写作工具',
        kbTitle: '知识库',
        kbSubLocal: '本地素材',
        kbSharedTitle: '共享知识库',
        kbSharedPending: '待接入',
        kbSharedHint: '接口尚未接入，暂不展示内容；后续由 Agent 在写作时调用检索。',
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
        prefWordTitle: 'Word 导出格式',
        prefWordHint: '导出 Word 时使用的通用排版偏好；保存后供导出模块读取。',
        prefWordFont: '中文字体',
        prefWordSize: '字号',
        prefWordLine: '行距',
        prefWordMargin: '页边距',
        prefWordSave: '保存格式',
        prefWordReset: '恢复默认',
        prefWordSaved: '格式已保存',
        prefWordDirty: '有未保存修改',
        prefStyleTitle: '文风与禁忌',
        prefStyleEmptySummary: '还没填写',
        prefWordImportTitle: '导入文档，自动识别格式',
        prefWordImportHint: '支持 .docx / .doc / .pdf；读取正文与一级、二级标题的字体、字号、行距、页边距',
        prefWordImporting: '正在识别…',
        prefWordImportOk: '已识别并回填格式',
        prefWordImportHeadingMissing: '未发现 {levels} 标题样式，已保留默认值',
        prefWordImportPartial: '已从该文件识别中文字体：{font}；其余格式请在下方手动确认（导入 .docx 可精确识别）',
        prefWordImportNoFont: '未能从该文件自动识别格式，请在下方手动选择（导入 .docx 可精确识别）',
        prefWordImportFailed: '识别失败：请确认是有效的 .docx 文档，或在下方手动选择',
        prefWordImportUnsupported: '仅支持 .docx / .doc / .pdf 文档',
        prefWordManual: '或手动设置',
        prefWordHeadings: '标题格式',
        prefWordH1: '一级标题',
        prefWordH2: '二级标题',
        kbUpload: '上传素材',
        kbImporting: '正在导入…',
        kbUploadHint: '支持 .docx / .md / .txt，单篇不超过 50 MB；导入后素材检索立刻能用。原件只读保存，不会改动你的文件。',
        kbDropTitle: '点击选择文件，或将文件拖到这里上传',
        kbDropSub: '支持 .docx / .md / .txt，单篇不超过 50 MB；原件只读保存',
        kbOpenMaterial: '打开本地素材（新标签查看正文）',
        summaryOpenKb: '素材与知识库',
        summaryOpenAudit: '审查报告',
        summaryOpenDock: '方法与写作产物',
        panelUnavailable: '右侧栏现在打不开：已就地展开。',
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
        verifySupported: '已确证',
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
        verifyProcessed: '已人工处理',
        verifyProcessedHint: '已确证、仍存疑或已忽略的条目收在这里，不再占待处理列表。',
        verifyProcessedEmpty: '还没有人工处理过的条目。',
        verifyPendingNone: '没有待处理的条目。',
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
        matStatusUser: 'Provided by you',
        matStatusExample: 'Example only',
        matStatusUnknown: 'Status unconfirmed',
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
        othersExpandHint: 'Show the other articles in progress',
        othersCollapseHint: 'Hide the other articles in progress',
    adoptHint: 'Created before 0.4.0, not bound to any session yet:',
    adoptHowTo: 'Say in the chat: continue <task id> — that attaches it to this session',
        openSessionFailed: 'Could not open that session',
        lastSnapshot: 'Last workbench snapshot',
        noSnapshot: 'No snapshot yet. Say “open the writing workbench” in the conversation.',
        snapshotAt: 'Recorded',
        // ── Home (mark + headline + subtitle + display-only genres) ──
        homeTitle: 'What are you writing today?',
        homeSub: 'Give me the material; I will sort out the facts before writing.',
        homeGenres: 'Experience summary|Working model|Problem-driven|Event report',
        // Only shown when there is no ready workspace to start in.
        homeNew: 'New writing session',
        homeNewHint: 'Start another article in a new session; this one is untouched',
        homeNewFailed: 'Could not create a session — the UI service is not ready yet; try again in a moment',
        // One line shown above the native composer in a brand-new (blank) session.
        heroHint: 'You supply the material · drafting starts after your outline approval · steps 1, 3 and 5 need a person',
        // ── Full-page workspace (sessions / home / review) ──
        wsSessions: 'Writing sessions',
        wsSessionsEmpty: 'No writing session yet — use “＋ New” above.',
        wsNewShort: '＋ New',
        wsAddWorkspace: 'Add workspace…',
        wsAddWorkspaceHint: 'Choose a folder for a new writing session, or add a new folder as a workspace',
        wsChooseWorkspaceFirst: 'Choose a folder first — a writing session lives in a folder.',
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
    wsGroupNew: 'New session in this workspace',
    wsUngrouped: 'Ungrouped',
    wsExpandMore: 'Show {n} more sessions',
    wsAgoNow: 'just now',
    wsAgoMinutes: '{n} min ago',
    wsAgoHours: '{n} h ago',
    wsAgoDays: '{n} d ago',
    wsAgoMonths: '{n} mo ago',
    wsAgoYears: '{n} y ago',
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
        panelTools: 'Writing tools',
        kbTitle: 'Knowledge base',
        kbSubLocal: 'Local materials',
        kbSharedTitle: 'Shared knowledge base',
        kbSharedPending: 'Awaiting connection',
        kbSharedHint: 'No endpoint yet, so nothing is listed here; later the Agent will query it while writing.',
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
        prefWordTitle: 'Word export format',
        prefWordHint: 'General layout preferences for Word exports; saved for the export module to read.',
        prefWordFont: 'Chinese font',
        prefWordSize: 'Font size',
        prefWordLine: 'Line spacing',
        prefWordMargin: 'Page margins',
        prefWordSave: 'Save format',
        prefWordReset: 'Reset to defaults',
        prefWordSaved: 'Format saved',
        prefWordDirty: 'Unsaved changes',
        prefStyleTitle: 'Voice and no-gos',
        prefStyleEmptySummary: 'Not set yet',
        prefWordImportTitle: 'Import a document to detect the format',
        prefWordImportHint: 'Accepts .docx / .doc / .pdf; reads body and heading 1/2 fonts, sizes, line spacing and page margins',
        prefWordImporting: 'Reading...',
        prefWordImportOk: 'Format detected and filled in',
        prefWordImportHeadingMissing: 'No {levels} style found; defaults kept',
        prefWordImportPartial: 'Detected Chinese font from this file: {font}; confirm the other fields below (import .docx for full detection)',
        prefWordImportNoFont: 'Could not detect the format from this file; pick the fields below (import .docx for full detection)',
        prefWordImportFailed: 'Could not read this file: check that it is a valid .docx, or set the fields below by hand',
        prefWordImportUnsupported: 'Only .docx / .doc / .pdf documents are accepted',
        prefWordManual: 'Or set by hand',
        prefWordHeadings: 'Heading formats',
        prefWordH1: 'Heading 1',
        prefWordH2: 'Heading 2',
        kbUpload: 'Upload',
        kbImporting: 'Importing...',
        kbUploadHint: 'Accepts .docx / .md / .txt, up to 50 MB each. Usable for search right after import. The original is stored read-only; your file is not modified.',
        kbDropTitle: 'Click to choose files, or drop them here',
        kbDropSub: 'Accepts .docx / .md / .txt, up to 50 MB each; originals are stored read-only',
        kbOpenMaterial: 'Open the local material (body text in a new tab)',
        summaryOpenKb: 'Materials & library',
        summaryOpenAudit: 'Review report',
        summaryOpenDock: 'Method & draft',
        panelUnavailable: 'The side panel could not open; expanded here instead.',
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
        verifySupported: 'Confirmed',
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
        verifyProcessed: 'Handled by a person',
        verifyProcessedHint: 'Items marked confirmed, still doubtful or ignored are kept here, not in the open list.',
        verifyProcessedEmpty: 'No items have been handled by a person yet.',
        verifyPendingNone: 'No open items to verify.',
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
    const RIGHT_WIDTH = { min: 240, max: 560, def: 372 }
    const SNAPSHOT_EVENT = 'ecnu-writing-workbench:snapshot'
    /** 对话里的摘要卡/步骤条 → 输入框上方 dock：展开并切到指定页签（提纲/草稿/降级页）。 */
    const DOCK_FOCUS_EVENT = 'ecnu-writing-workbench:focus-dock'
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
/* 写作工作台的首屏由插件画标题/体裁（HomeHero），宿主那套 logo + 大字标题在嵌进
   工作台时藏掉；输入框、工作区标签、dock 都还是原生的。只在工作台里生效，别的
   会话照旧用宿主的首屏。 */
[data-writing-workspace] [data-ws-conv] [class*="_headline"] { display: none !important; }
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
/* 首屏那行里的「工作区」选择器（原生按钮）保持显示——这就是原生新会话选目录的入口。
   它的菜单我们用更高的优先级挂在同一个 slot 上（见 HeroWorkspacePicker），点击不会走
   原生 openWorkspace 把人切出写作工作台，而是留在工作台里选目录 / 开新会话。 */
/* 左列照 DSH 原生会话行来做（规格取自 dsh-client-ui-workspace 的 Rows.module.css）：
   一行 44px、圆角 --dsw-radius-md、hover 与选中同用 --dsw-alias-interactive-bg-hover，
   行内操作平时不占地方、hover 或键盘聚焦时才露出来。这里只写原生没有的那几条状态规则，
   配色一律走 token，不另造颜色。 */
[data-ws-column="sessions"] {
  background: var(--dsw-specific-sidebar-fill, transparent);
}
[data-ws-column="sessions"] [data-ws-row] {
  position: relative;
}
[data-ws-column="sessions"] [data-ws-session]:hover,
[data-ws-column="sessions"] [data-ws-session][data-active="true"] {
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12)) !important;
}
/* 标题在 hover 时才让出归档按钮的位置：平时整行都是标题，长标题能多读几个字。 */
[data-ws-column="sessions"] [data-ws-row]:hover [data-ws-rowtitle],
[data-ws-column="sessions"] [data-ws-row]:focus-within [data-ws-rowtitle] {
  padding-right: 30px;
}
[data-ws-column="sessions"] [data-ws-archive] {
  opacity: 0;
  pointer-events: none;
}
[data-ws-column="sessions"] [data-ws-row]:hover [data-ws-archive],
[data-ws-column="sessions"] [data-ws-row]:focus-within [data-ws-archive] {
  opacity: 1;
  pointer-events: auto;
}
/* 归档按钮出现时让出位置：原生 rowResting（时间那一截）在 hover 时整块收起来，
   动作条占它的位置——不能像之前那样绝对定位直接压在时间上。 */
[data-ws-column="sessions"] [data-ws-row]:hover [data-ws-rowwhen],
[data-ws-column="sessions"] [data-ws-row]:focus-within [data-ws-rowwhen] {
  display: none;
}
[data-ws-column="sessions"] [data-ws-new]:hover,
[data-ws-column="sessions"] [data-ws-add-workspace]:hover,
[data-ws-column="sessions"] [data-ws-fold]:hover {
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
[data-ws-column="sessions"] [data-ws-clear-blank]:hover {
  color: var(--dsw-alias-label-primary, inherit);
}
/* 工作区标题行：悬停铺底；「＋」平时不占地方，悬停或键盘聚焦才露出来（原生 .rowActions 的做法）。 */
[data-ws-column="sessions"] [data-ws-group-head]:hover {
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
}
[data-ws-column="sessions"] [data-ws-group-new] {
  opacity: 0;
  pointer-events: none;
}
[data-ws-column="sessions"] [data-ws-group-head]:hover [data-ws-group-new],
[data-ws-column="sessions"] [data-ws-group-head]:focus-within [data-ws-group-new] {
  opacity: 1;
  pointer-events: auto;
}
[data-ws-column="sessions"] [data-ws-group-more]:hover {
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
[data-ws-column="sessions"] [data-ws-session]:focus-visible,
[data-ws-column="sessions"] [data-ws-archive]:focus-visible,
[data-ws-column="sessions"] [data-ws-new]:focus-visible,
[data-ws-column="sessions"] [data-ws-add-workspace]:focus-visible,
[data-ws-column="sessions"] [data-ws-fold]:focus-visible,
[data-ws-column="sessions"] [data-ws-group-toggle]:focus-visible,
[data-ws-column="sessions"] [data-ws-group-new]:focus-visible,
[data-ws-column="sessions"] [data-ws-group-more]:focus-visible,
[data-ws-column="sessions"] [data-ws-clear-blank]:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2f6feb);
  outline-offset: 1px;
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
    /**
     * 整页工作区顶部的安全区。
     *
     * macOS 的标题栏浮在页面上，main 里的内容得自己避开它；Windows 的
     * AppFrame 已经用 padding-top 让开了标题栏（`--dsh-frame-top-clearance`
     * 在 Windows 上也有值，但它只给浮层用），插件再垫一次就会在顶部多出
     * 一条空白带。原生入口页（插件管理、定时任务）同样只在 darwin 加这段。
     */
    function workspaceTopPadding() {
      try {
        const root = window.document.documentElement
        return root && root.dataset && root.dataset.platform === 'darwin'
          ? 'var(--dsh-frame-top-clearance, 0px)'
          : 0
      } catch {
        return 0
      }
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
    const runtime = { openVerify: null, chooseWorkspace: null }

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
    function openVerifyFor(sessionId, claimId, entry) {
      const opener = runtime.openVerify
      if (typeof opener !== 'function') return false
      try {
        return opener(sessionId, claimId, entry) === true
      } catch {
        return false
      }
    }

    /** 通过窗口事件让当前会话的 dock 展开并切到指定页签（卡片弱化为摘要卡后由它直达写作产物）。 */
    function focusDock(sessionId, tab, notice) {
      try {
        if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return false
        const detail = { sessionId: sessionId || '', tab: tab || '', notice: notice || '' }
        const event = typeof window.CustomEvent === 'function'
          ? new window.CustomEvent(DOCK_FOCUS_EVENT, { detail })
          : { type: DOCK_FOCUS_EVENT, detail }
        window.dispatchEvent(event)
        return true
      } catch {
        return false
      }
    }

    /** 右栏知识库素材条目的本地正文链接（Host 路由，只读）。 */
    function materialDocumentUrl(sourceId) {
      return API_PREFIX + '/materials/document?source_id=' + encodeURIComponent(String(sourceId || ''))
    }

    /**
     * 原生侧栏「工作区」行用的两个图标，路径原样搬自
     * `@deepseek-ai/dsh-client-ui-primitives` 的 artwork（folder-close / triangle-right-fill）。
     * 插件不 require 宿主包，所以自己内联同样的几何，看起来才和原生一个样。
     */
    const ICON_FOLDER_CLOSE = '<path d="M1.50439 3.11059C1.50439 2.55831 1.95211 2.1106 2.50439 2.1106H5.43389C5.67773 2.1106 5.91318 2.19969 6.09593 2.36113L7.71649 3.79265C7.89924 3.95409 8.1347 4.04319 8.3785 4.04319H13.4958C14.0481 4.04319 14.4958 4.4909 14.4958 5.04319V12.8894C14.4958 13.4417 14.0481 13.8894 13.4958 13.8894H2.50439C1.95211 13.8894 1.50439 13.4417 1.50439 12.8894V4.04319V3.11059Z" stroke="currentColor"></path><path d="M3.63501 7.66614H12.3647" stroke="currentColor"></path>'

    /** 原生侧栏「添加工作区」的 folder-plus 图标，路径同样搬自 primitives 的 project-add-outline。 */
    const ICON_WORKSPACE_ADD = '<path d="M5.54492 2.06738C5.91034 2.06754 6.26318 2.20149 6.53711 2.44336L7.94043 3.68164V4.7998C7.71462 4.74105 7.50367 4.63139 7.32617 4.47461L5.87598 3.19238C5.78477 3.11185 5.66658 3.06754 5.54492 3.06738H2.94922C2.67322 3.06738 2.44946 3.29145 2.44922 3.56738V12.4326C2.44927 12.7087 2.67311 12.9326 2.94922 12.9326H12.9326C13.2086 12.9325 13.4326 12.7086 13.4326 12.4326V8.53613H14.4326V12.4326C14.4326 13.2609 13.7609 13.9325 12.9326 13.9326H2.94922C2.12083 13.9326 1.44927 13.261 1.44922 12.4326V3.56738C1.44946 2.73916 2.12094 2.06738 2.94922 2.06738H5.54492Z" fill="currentColor"></path><path d="M9.75977 4.50208H14.5509" stroke="currentColor"></path><path d="M12.1492 6.89758L12.1492 2.10642" stroke="currentColor"></path>'

    /** 把上面的几何包成 16×16 的 svg（原生图标默认 16，三角是 14）。 */
    /**
     * 相对时间：照原生侧栏（`{n}分钟前` / `{n}天前` / `{n}个月前`）。
     * 一小时以内给「刚刚」——原生也是这么写的。
     */
    function timeAgoOf(at, now, t) {
      const ms = Number(now) - Number(at)
      if (!Number.isFinite(ms) || ms < 60000) return t('wsAgoNow')
      const minutes = Math.floor(ms / 60000)
      if (minutes < 60) return t('wsAgoMinutes').replace('{n}', String(minutes))
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('wsAgoHours').replace('{n}', String(hours))
      const days = Math.floor(hours / 24)
      if (days < 30) return t('wsAgoDays').replace('{n}', String(days))
      const months = Math.floor(days / 30)
      if (months < 12) return t('wsAgoMonths').replace('{n}', String(months))
      return t('wsAgoYears').replace('{n}', String(Math.floor(months / 12)))
    }

    function iconSvg(inner, size) {
      const px = size || 16
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${px}" height="${px}" fill="none" stroke-width="1" aria-hidden="true">${inner}</svg>`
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

    /** 人工结论：已确证 / 仍存疑 / 已忽略 都算「已人工处理」；待处理与无记录不算。 */
    function reviewStatusOf(item) {
      const status = item && item.review && typeof item.review === 'object' ? item.review.status : ''
      return status === 'confirmed' || status === 'flagged' || status === 'ignored' ? status : ''
    }

    function isReviewedItem(item) {
      return reviewStatusOf(item) !== ''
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

    /** 徽标数字：还没人工处理的条数（已确证 / 仍存疑 / 已忽略都不再算待处理）。 */
    function verifyTotal(state) {
      const ver = verificationOf(state)
      if (!ver) return 0
      const items = Array.isArray(ver.items) ? ver.items : []
      if (!ver.truncated && items.length > 0) return items.filter(item => !isReviewedItem(item)).length
      if (ver.truncated) {
        // Host 的 total = 未处理 + 仍存疑；截断时按 counts.flagged 扣掉仍存疑。
        const flagged = ver.counts && typeof ver.counts.flagged === 'number' ? ver.counts.flagged : 0
        return Math.max(0, (typeof ver.total === 'number' ? ver.total : items.length) - flagged)
      }
      return typeof ver.total === 'number' ? ver.total : 0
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
        borderWidth: 1,
        borderStyle: 'solid',
        borderColor: 'rgba(128,128,128,0.35)',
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
      /** 知识库里的素材条目：整行是链接，点开在新标签查看本地正文。 */
      materialLink: {
        display: 'flex',
        gap: 8,
        alignItems: 'baseline',
        padding: '4px 0',
        borderBottom: '1px dashed rgba(128,128,128,0.18)',
        color: 'inherit',
        textDecoration: 'none',
        cursor: 'pointer',
      },
      materialOpen: {
        flexShrink: 0,
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      /** 对话内摘要卡：五步条 + 入口按钮 + 一行下一步。 */
      summaryBody: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 },
      summaryActions: { display: 'flex', gap: 6, flexWrap: 'wrap' },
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
      /** 工作台第二行的「在写的文章 N」折叠开关。 */
      othersToggle: {
        cursor: 'pointer',
        border: 'none',
        background: 'rgba(128,128,128,0.14)',
        color: 'inherit',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 11,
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
      dockBar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
      /** 工作台第二行：素材统计、待补来源、「还有几篇在写」——只读信息，压低存在感。 */
      dockMeta: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0, marginTop: -2 },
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
      /** 「在写的文章」行首的状态：一个点 + 中文名，窄列里也不再撑出卡片。 */
      othersStatus: {
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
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
      verifyProcessedSection: {
        marginTop: 4,
        paddingTop: 6,
        borderTop: '1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      },
      verifyProcessedToggle: {
        cursor: 'pointer',
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        padding: 0,
        font: 'inherit',
        fontSize: 11.5,
        fontWeight: 600,
        textAlign: 'left',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
      },
      verifyProcessedHint: {
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      verifyProcessedList: { display: 'flex', flexDirection: 'column', gap: 6 },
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
      // 「待核实 3」是小节标题，不是告警：用正文字色，别整行飘红。
      auditHead: {
        fontSize: 13,
        lineHeight: '20px',
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      auditHeadClean: {
        fontSize: 12,
        lineHeight: '20px',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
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
      kbShared: {
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: '7px 9px',
        marginBottom: 10,
        borderRadius: 8,
        border: '1px dashed var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.04))',
      },
      kbSharedHead: { display: 'flex', alignItems: 'center', gap: 6 },
      kbSharedTitle: { fontSize: 12, fontWeight: 600 },
      kbDrop: (active) => ({
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
        padding: '11px 10px',
        borderRadius: 8,
        border: '1px dashed ' + (active ? 'var(--dsw-alias-brand-primary, #2f6feb)' : 'var(--dsw-alias-border-l3, rgba(128,128,128,0.4))'),
        background: active
          ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12))'
          : 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.05))',
        textAlign: 'center',
      }),
      kbDropIcon: { fontSize: 15, lineHeight: 1.2, color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))' },
      kbDropTitle: { fontSize: 12, fontWeight: 500 },
      kbDropSub: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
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
      prefStack: { display: 'flex', flexDirection: 'column', gap: 10 },
      prefCard: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.24))',
        borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        overflow: 'hidden',
      },
      prefCardHead: {
        width: '100%',
        boxSizing: 'border-box',
        cursor: 'pointer',
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 10px',
        textAlign: 'left',
        font: 'inherit',
      },
      prefCardTitle: { flex: '0 0 auto', fontSize: 12.5, fontWeight: 600 },
      prefCardSummary: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 11,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      prefCardArrow: { flex: '0 0 auto', fontSize: 11, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
      prefCardBody: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '8px 10px 10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
      },
      prefCardPad: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px',
      },
      prefWord: { display: 'flex', flexDirection: 'column', gap: 7 },
      prefWordRow: { display: 'flex', alignItems: 'center', gap: 8 },
      prefWordLabel: {
        flex: '0 0 62px',
        fontSize: 11.5,
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
      prefWordPair: { flex: '1 1 auto', minWidth: 0, display: 'flex', gap: 6 },
      prefWordSelect: {
        flex: '1 1 auto',
        minWidth: 0,
        width: '100%',
        boxSizing: 'border-box',
        font: 'inherit',
        fontSize: 12,
        padding: '4px 6px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,0.35))',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'inherit',
      },
      prefWordImport: (active) => ({
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '8px 10px',
        borderRadius: 8,
        border: '1px dashed ' + (active ? 'var(--dsw-alias-brand-primary, #2f6feb)' : 'var(--dsw-alias-border-l3, rgba(128,128,128,0.35))'),
        background: active
          ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12))'
          : 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.05))',
      }),
      prefWordImportTitle: { fontSize: 12, fontWeight: 500 },
      prefWordImportHint: { fontSize: 11, lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))' },
      prefWordImportNote: (tone) => ({
        fontSize: 11,
        lineHeight: 1.5,
        color: tone === 'err'
          ? 'var(--dsw-alias-label-danger, #c0392b)'
          : tone === 'warn'
            ? 'var(--dsw-alias-state-warn-primary, #b07a1e)'
            : 'var(--dsw-alias-state-success-primary, #2f8f5b)',
      }),
      prefWordSubTitle: { fontSize: 11.5, fontWeight: 600, marginTop: 2 },
      prefTextarea: {
        width: '100%',
        boxSizing: 'border-box',
        minHeight: 160,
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
        gap: 6,
        minWidth: 0,
        padding: '10px 10px 4px 12px',
      },
      // 窄到 176px 时「写作会话」曾整块折成两行：标题可收缩 + 单行省略，
      // 计数与「＋ 新建」不让位，字号取 13.5/20（原生节标题 14，这里让出 1px 给窄轨）。
      wsLeftTitle: {
        flex: '0 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 13.5,
        lineHeight: '20px',
        fontWeight: 500,
      },
      wsLeftCount: {
        flexShrink: 0,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
      wsLeftNew: {
        flexShrink: 0,
        marginLeft: 'auto',
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        padding: '1px 6px',
        fontSize: 11.5,
        lineHeight: '20px',
        whiteSpace: 'nowrap',
      },
      // 左列头部的「添加工作区…」图标按钮：照原生侧栏的 folder-plus 按钮，hover 才铺底。
      wsLeftAdd: {
        flexShrink: 0,
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        padding: '1px 4px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        lineHeight: '20px',
      },
      wsLeftAddIcon: {
        display: 'inline-flex',
        width: 16,
        height: 16,
        alignItems: 'center',
        justifyContent: 'center',
      },
      wsLeftList: {
        flex: '1 1 auto',
        minHeight: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '0 8px 10px',
      },
      /**
       * 工作区标题行：照原生 `.projectRow`——32 高、圆角 md、`padding: 0 8px`、
       * 悬停铺 `--dsw-alias-interactive-bg-hover`，左边 16×20 文件夹图标位，悬停才出「＋」。
       */
      wsGroup: {
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
      },
      wsGroupHead: {
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        minWidth: 0,
        borderRadius: 'var(--dsw-radius-md, 8px)',
      },
      wsGroupToggle: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        flex: '1 1 auto',
        minWidth: 0,
        height: 32,
        padding: '0 8px',
        border: 0,
        background: 'transparent',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
      wsGroupSlot: {
        flex: 'none',
        width: 16,
        height: 20,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsGroupTitle: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 14,
        lineHeight: '20px',
      },
      wsGroupAction: {
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        marginRight: 4,
        padding: 0,
        border: 0,
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        cursor: 'pointer',
        fontSize: 13,
        lineHeight: 1,
      },
      /** 「展开其余 N 个会话」：原生就是一条 12–13px 的三级色行。 */
      wsGroupMore: {
        display: 'flex',
        alignItems: 'center',
        width: '100%',
        height: 30,
        padding: '0 8px 0 24px',
        border: 0,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '18px',
        textAlign: 'left',
        cursor: 'pointer',
      },      /** 收起后的一条窄轨：一个展开按钮 + 竖排标题 + 篇数。 */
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
      // 收起/新建都是原生那种「无边框图标按钮」：平时只有字形，hover 才给一层 fill。
      wsFoldBtn: {
        flexShrink: 0,
        alignSelf: 'center',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
        padding: 0,
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        fontSize: 12,
        lineHeight: 1,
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
      // 归档平时不占地方（原生行内操作就是 hover 才出现），hover 或键盘聚焦时由
      // CONV_STYLES 里那条规则露出来；这里只给位置与尺寸。
      wsRowArchive: {
        position: 'absolute',
        right: 4,
        top: '50%',
        transform: 'translateY(-50%)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        padding: 0,
        border: 0,
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12))',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        cursor: 'pointer',
        fontSize: 12,
        lineHeight: 1,
      },
      wsLeftUndo: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
      },
      wsLeftUndoBtn: {
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        padding: '1px 4px',
        font: 'inherit',
        color: 'var(--dsw-alias-brand-primary, #2f6feb)',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
      },
      wsLeftArchived: {
        marginTop: 2,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      /** 左列底部：把还没写过字的空会话收起来（归档，可找回）。 */
      wsLeftClear: {
        marginTop: 2,
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        padding: 0,
        textAlign: 'left',
        font: 'inherit',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      // 会话行照原生 `.sessionRow`：32 高、单行、14/20 标题 + 右侧 10/16 时间；
      // 缩进在它所属的工作区标题下面（原生 --dsh-workspace-indent 的 16px）。
      wsRow: {
        position: 'relative',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        width: '100%',
        minHeight: 32,
        boxSizing: 'border-box',
        padding: '0 8px 0 24px',
        border: 0,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, inherit)',
        textAlign: 'left',
        cursor: 'pointer',
        font: 'inherit',
        minWidth: 0,
      },
      wsRowTitle: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 14,
        lineHeight: '20px',
        transition: 'padding-right 120ms ease',
      },
      /** 状态只剩一个六像素的点（悬停看完整中文名），像原生行里的状态位一样安静。 */
      wsStatusDot: (status) => ({
        flexShrink: 0,
        width: 6,
        height: 6,
        borderRadius: 999,
        background: STATUS_TONE[status] ?? TONE.muted,
      }),

      wsRowWhen: {
        flexShrink: 0,
        fontSize: 10,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsLeftEmpty: {
        padding: '10px 8px',
        fontSize: 11.5,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsLeftFoot: {
        borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18))',
        padding: '8px 14px 10px',
        fontSize: 11.5,
        lineHeight: '17px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsUnbound: {
        marginTop: 6,
        padding: '8px 14px 4px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18))',
      },
      wsUnboundHead: {
        marginBottom: 2,
        fontSize: 12,
        lineHeight: '18px',
        fontWeight: 500,
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
      wsUnboundRow: {
        display: 'flex',
        flexDirection: 'column',
        gap: 0,
        minWidth: 0,
        padding: '3px 0',
      },
      // 任务号是给嘴巴念的（「接着写 T2026…」），用等宽小字，不占视觉重量。
      wsUnboundId: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontFamily: 'var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        fontSize: 11,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsUnboundTitle: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 12,
        lineHeight: '17px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsUnboundHint: {
        marginTop: 4,
        fontSize: 11.5,
        lineHeight: '17px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      },
      wsCenter: { position: 'relative', flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' },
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
       * 首页兜底（当前环境没法内嵌原生对话时）：照新稿居中排标题、副标题、体裁标签，
       * 下面只留一个新建入口。不做卡片列表。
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
      /** 首页内容（笔标 + 标题 + 副标题 + 体裁）。原生首屏与预览都复用这一组。 */
      homeStack: {
        width: '100%',
        maxWidth: 560,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        textAlign: 'center',
      },
      homeMark: {
        width: 40,
        height: 40,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        background: 'var(--dsw-alias-state-business-tertiary, rgba(47,111,235,0.1))',
        color: 'var(--dsw-alias-state-business-primary, #2f6feb)',
      },
      homeTitle: {
        margin: '4px 0 0',
        fontSize: 24,
        fontWeight: 600,
        lineHeight: '34px',
        letterSpacing: '0.01em',
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      homeSub: {
        margin: 0,
        fontSize: 13,
        lineHeight: 1.7,
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
      },
      homeTags: {
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 6,
        marginTop: 6,
      },
      /** 只展示的体裁标签：不做按钮、不加 hover。 */
      homeTag: {
        display: 'inline-flex',
        alignItems: 'center',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        padding: '2px 10px',
        fontSize: 11,
        lineHeight: '18px',
        whiteSpace: 'nowrap',
      },
      /** 空白会话里首页标题/体裁块：参与正常流、摆在原生首屏（工作区行+输入框）上方，
       *  不再绝对定位盖在整块区域上——那样会和居中的原生 composer 重叠。 */
      homeOverlay: {
        flex: '0 0 auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '28px 24px 10px',
        boxSizing: 'border-box',
        pointerEvents: 'none',
        textAlign: 'center',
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
        border: '1px solid var(--dsw-alias-state-business-primary, #2f6feb)',
        background: 'var(--dsw-alias-state-business-primary, #2f6feb)',
        color: '#fff',
        borderRadius: 10,
        padding: '8px 18px',
        fontSize: 13,
        fontWeight: 600,
        whiteSpace: 'nowrap',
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
      // 「不能跳步」是规则，不是错误：用安静的三级文字，别做成红色告警药丸。
      stepGate: {
        marginLeft: 'auto',
        flexShrink: 0,
        fontSize: 11.5,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
        whiteSpace: 'nowrap',
      },

      // ── 右栏：侧边工具轨 + 二级分段菜单 ──────────────────
      // 像浏览器右侧栏：工具收进左侧一条窄竖轨，右边只展开当前工具的内容；
      // 每个工具内部再用二级分段菜单一次只显示一个子视图，避免纵向堆得太长。
      sideShell: {
        height: '100%',
        minHeight: 0,
        display: 'flex',
        alignItems: 'stretch',
        fontSize: 12,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      // 纯图标窄轨（浏览器侧栏风格）：只放图标，名称放 title / aria-label；
      // 文字只作屏幕阅读器可见（sr-only），不再占用窄轨宽度。
      sideRail: {
        flex: '0 0 44px',
        width: 44,
        boxSizing: 'border-box',
        padding: '8px 4px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        borderRight: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
        background: 'transparent',
      },
      sideRailBtn: (active) => ({
        position: 'relative',
        cursor: 'pointer',
        border: 0,
        borderRadius: 8,
        width: 34,
        height: 34,
        padding: 0,
        background: active ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14))' : 'transparent',
        color: active
          ? 'var(--dsw-alias-label-primary, inherit)'
          : 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        font: 'inherit',
        flexShrink: 0,
      }),
      sideRailIcon: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
      },
      sideRailLabel: {
        position: 'absolute',
        width: 1,
        height: 1,
        padding: 0,
        margin: -1,
        overflow: 'hidden',
        clip: 'rect(0, 0, 0, 0)',
        whiteSpace: 'nowrap',
        border: 0,
      },
      sideRailBadge: {
        position: 'absolute',
        top: -4,
        right: -5,
        minWidth: 13,
        height: 13,
        padding: '0 2px',
        boxSizing: 'border-box',
        borderRadius: 999,
        background: 'var(--dsw-alias-state-warn-primary, #b07a1e)',
        color: '#fff',
        fontSize: 9,
        lineHeight: '13px',
        fontWeight: 600,
        textAlign: 'center',
      },
      sideMain: {
        flex: '1 1 auto',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px 0',
        boxSizing: 'border-box',
      },
      subTabs: {
        display: 'flex',
        gap: 2,
        padding: 3,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        background: 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.08))',
      },
      subTab: (active) => ({
        flex: '1 1 0',
        minWidth: 0,
        cursor: 'pointer',
        border: 0,
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        padding: '3px 6px',
        font: 'inherit',
        fontSize: 11.5,
        lineHeight: '18px',
        fontWeight: active ? 600 : 400,
        background: active ? 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.9))' : 'transparent',
        color: active
          ? 'var(--dsw-alias-label-primary, inherit)'
          : 'var(--dsw-alias-label-secondary, rgba(128,128,128,1))',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }),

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

    /**
     * 状态色一律走主题令牌（深色模式自动跟随）。
     * 「走到哪一步」用 business 蓝，「要人动手」用 warn 黄，「完成」用 success 绿。
     */
    const TONE = {
      muted: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,1))',
      progress: 'var(--dsw-alias-state-business-primary, #2f6feb)',
      wait: 'var(--dsw-alias-state-warn-primary, #b07a1e)',
      done: 'var(--dsw-alias-state-success-primary, #2f8f5b)',
    }

    const STATUS_TONE = {
      CREATED: TONE.muted,
      SOURCES_SELECTED: TONE.progress,
      METHOD_SELECTED: TONE.progress,
      OUTLINE_PENDING: TONE.wait,
      OUTLINE_APPROVED: TONE.done,
      DRAFT_PENDING: TONE.progress,
      REVIEW_REQUIRED: TONE.wait,
      APPROVED: TONE.done,
      EXPORTED: TONE.done,
      CANCELLED: TONE.muted,
    }

    function pillTone(status, style) {
      const tone = STATUS_TONE[status] ?? TONE.muted
      return { ...style, color: tone, borderColor: tone }
    }

    /**
     * 状态的中文名。
     * 新快照一律用 Host 下发的 `status_label`（唯一口径在 core/workbench.js）；
     * 下面这张表只在读升级前缓存在 localStorage 里的旧快照时兜底，不要在这里扩写新状态。
     */
    const STATUS_TEXT_FALLBACK = {
      CREATED: '明确任务',
      SOURCES_SELECTED: '收集素材',
      METHOD_SELECTED: '选定写法',
      OUTLINE_PENDING: '提纲待确认',
      OUTLINE_APPROVED: '提纲已确认',
      DRAFT_PENDING: '撰写初稿',
      REVIEW_REQUIRED: '征求意见',
      APPROVED: '已批准',
      EXPORTED: '已导出',
      CANCELLED: '已取消',
    }

    /** 任务状态给人看的名字；没有任务时返回 null。 */
    function statusTextOf(task) {
      if (!task) return null
      if (typeof task.status_label === 'string' && task.status_label) return task.status_label
      return STATUS_TEXT_FALLBACK[task.status] ?? task.status ?? null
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
      // 每条素材都是一个链接：点开在浏览器新标签查看本地素材正文（Host 的 /materials/document 路由）。
      const materials = Array.isArray(state.materials) ? state.materials : []
      const onboard = state.onboarding && state.onboarding.isEmpty ? state.onboarding : null
      // 素材行的两个枚举（approval_status / method id）不上屏：状态翻成中文，
      // 写法名去 methods 表里找现成的名字，找不到就不显示，宁缺不露内部代号。
      const statusText = (status) => {
        if (status === 'user_provided') return t('matStatusUser')
        if (status === 'example_only') return t('matStatusExample')
        return status ? t('matStatusUnknown') : ''
      }
      const methodText = (id) => {
        if (!id) return ''
        const hit = Array.isArray(state.methods) ? state.methods.find(entry => entry && entry.id === id) : null
        return hit && hit.name ? hit.name : ''
      }
      if (materials.length === 0) {
        return onboard
          ? h(OnboardingBlock, { onboard, t })
          : h('div', { style: S.muted }, t('emptyMaterials'))
      }
      return h('div', { style: S.pane }, [
        onboard ? h(OnboardingBlock, { key: 'onboard', onboard, t }) : null,
        ...materials.map(material => h('a', {
          key: material.id,
          href: materialDocumentUrl(material.id),
          target: '_blank',
          rel: 'noopener noreferrer',
          title: t('kbOpenMaterial'),
          style: S.materialLink,
          'data-material-link': material.id,
        }, [
          h('span', { key: 'id', style: S.badge }, material.id),
          h('div', { key: 'body', style: S.grow }, [
            h('div', { key: 't', style: { fontWeight: 500 } }, material.title),
            h('div', { key: 'm', style: S.muted }, [
              material.category || '—',
              ` · ${material.paragraphs} ${t('paragraphs')}${material.images ? ` · ${material.images} ${t('images')}` : ''}`,
              methodText(material.method) ? ` · ${methodText(material.method)}` : '',
            ].join('')),
          ]),
          statusText(material.status)
            ? h('span', { key: 's', style: S.chip }, statusText(material.status))
            : null,
          h('span', { key: 'open', style: S.materialOpen, 'aria-hidden': 'true' }, '↗'),
        ])),
      ])
    }

    /** 共享知识库：接口未接入前只占位，不伪造内容；后续由 Agent 在写作时调用检索。 */
    function SharedKbPlaceholder({ t }) {
      return h('div', { style: S.kbShared, 'data-kb-shared': '' }, [
        h('div', { key: 'head', style: S.kbSharedHead }, [
          h('span', { key: 't', style: S.kbSharedTitle }, t('kbSharedTitle')),
          h('span', { key: 's', style: S.chip }, t('kbSharedPending')),
        ]),
        h('div', { key: 'hint', style: S.verifyLabel }, t('kbSharedHint')),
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
      const [dragActive, setDragActive] = useState(false)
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
        h('div', {
          key: 'drop',
          role: 'button',
          tabIndex: 0,
          style: S.kbDrop(dragActive),
          'data-kb-dropzone': '',
          'data-kb-pick': '',
          'aria-disabled': busy,
          onClick: pick,
          onKeyDown: (event) => {
            if (event && (event.key === 'Enter' || event.key === ' ')) {
              if (event.preventDefault) event.preventDefault()
              pick()
            }
          },
          onDragOver: (event) => {
            if (event && event.preventDefault) event.preventDefault()
            if (!dragActive) setDragActive(true)
          },
          onDragLeave: (event) => {
            if (event && event.preventDefault) event.preventDefault()
            setDragActive(false)
          },
          onDrop: (event) => {
            if (event && event.preventDefault) event.preventDefault()
            setDragActive(false)
            const files = event && event.dataTransfer ? event.dataTransfer.files : null
            if (files && files.length > 0) uploadFiles(files)
          },
        }, [
          h('span', { key: 'icon', style: S.kbDropIcon }, '＋'),
          h('span', { key: 'title', style: S.kbDropTitle }, busy ? t('kbImporting') : t('kbDropTitle')),
          h('span', { key: 'sub', style: S.kbDropSub }, t('kbDropSub')),
        ]),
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
        h('div', { key: 'bar', style: S.kbUploadBar }, [
          h('button', {
            key: 'paste',
            type: 'button',
            style: S.dockToggle,
            'data-kb-paste': '',
            onClick: () => setPasteOpen(open => !open),
          }, pasteOpen ? t('kbPasteClose') : t('kbPaste')),
          h('span', { key: 'hint', style: S.verifyLabel }, t('kbUploadHint')),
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
        lines.length > 0
          ? h('div', { key: 'lines', style: S.kbLines }, lines.map((line, index) => h('div', {
            key: `${index}-${line.tone}`,
            style: S.kbLine(line.tone),
            'data-kb-line': line.tone,
          }, line.text)))
          : null,
      ])
    }

    const WORD_FORMAT_KEY = 'ecnu-writing-workbench:word-format'
    const WORD_FONT_OPTIONS = [
      { value: '宋体', label: '宋体' },
      { value: '仿宋', label: '仿宋' },
      { value: '黑体', label: '黑体' },
      { value: '楷体', label: '楷体' },
      { value: '微软雅黑', label: '微软雅黑' },
    ]
    const WORD_SIZE_OPTIONS = [
      { value: '10.5', label: '五号（10.5 磅）' },
      { value: '12', label: '小四（12 磅）' },
      { value: '14', label: '四号（14 磅）' },
      { value: '15', label: '小三（15 磅）' },
      { value: '16', label: '三号（16 磅）' },
      { value: '22', label: '二号（22 磅）' },
    ]
    const WORD_LINE_OPTIONS = [
      { value: '1', label: '单倍' },
      { value: '1.15', label: '1.15 倍' },
      { value: '1.5', label: '1.5 倍' },
      { value: '2', label: '2 倍' },
      { value: '22pt', label: '固定值 22 磅' },
    ]
    const WORD_MARGIN_OPTIONS = [
      { value: 'normal', label: '普通' },
      { value: 'narrow', label: '窄' },
      { value: 'moderate', label: '适中' },
      { value: 'wide', label: '宽' },
    ]
    const WORD_FORMAT_DEFAULT = {
      font: '宋体',
      size: '12',
      lineHeight: '1.5',
      margin: 'normal',
      h1: { font: '黑体', size: '16' },
      h2: { font: '黑体', size: '14' },
    }

    function defaultWordFormat() {
      return {
        font: WORD_FORMAT_DEFAULT.font,
        size: WORD_FORMAT_DEFAULT.size,
        lineHeight: WORD_FORMAT_DEFAULT.lineHeight,
        margin: WORD_FORMAT_DEFAULT.margin,
        h1: { ...WORD_FORMAT_DEFAULT.h1 },
        h2: { ...WORD_FORMAT_DEFAULT.h2 },
      }
    }

    function normalizeWordFont(raw) {
      const s = String(raw || '').toLowerCase()
      if (s === '') return ''
      if (s.indexOf('微软雅黑') >= 0 || s.indexOf('yahei') >= 0) return '微软雅黑'
      if (s.indexOf('仿宋') >= 0 || s.indexOf('fangsong') >= 0) return '仿宋'
      if (s.indexOf('黑体') >= 0 || s.indexOf('simhei') >= 0) return '黑体'
      if (s.indexOf('楷体') >= 0 || s.indexOf('kaiti') >= 0) return '楷体'
      if (s.indexOf('宋体') >= 0 || s.indexOf('simsun') >= 0 || s.indexOf('song') >= 0) return '宋体'
      return ''
    }

    function nearestWordOption(options, number, fallback) {
      if (!Number.isFinite(number)) return fallback
      let best = fallback
      let bestDiff = Infinity
      for (const option of options) {
        const value = Number(option.value)
        if (!Number.isFinite(value)) continue
        const diff = Math.abs(value - number)
        if (diff < bestDiff) {
          bestDiff = diff
          best = option.value
        }
      }
      return best
    }

    function validWordFormat(parsed) {
      const base = defaultWordFormat()
      if (!parsed || typeof parsed !== 'object') return base
      const pick = (options, value, fallback) => (options.some(option => option.value === value) ? value : fallback)
      const heading = (raw, fallback) => ({
        font: pick(WORD_FONT_OPTIONS, raw && raw.font, fallback.font),
        size: pick(WORD_SIZE_OPTIONS, raw && raw.size, fallback.size),
      })
      return {
        font: pick(WORD_FONT_OPTIONS, parsed.font, base.font),
        size: pick(WORD_SIZE_OPTIONS, parsed.size, base.size),
        lineHeight: pick(WORD_LINE_OPTIONS, parsed.lineHeight, base.lineHeight),
        margin: pick(WORD_MARGIN_OPTIONS, parsed.margin, base.margin),
        h1: heading(parsed.h1, base.h1),
        h2: heading(parsed.h2, base.h2),
      }
    }

    function loadWordFormat() {
      try {
        const raw = window.localStorage.getItem(WORD_FORMAT_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        return validWordFormat(parsed)
      } catch {
        return defaultWordFormat()
      }
    }

    // ── 文档格式识别（Word 导出格式卡片用）──────────────────────────
    // .docx 在浏览器本地纯 JS 解析（ZIP + OOXML，无依赖）；.doc / .pdf 只做字体名嗅探，
    // 其余字段明确提示人工确认，不假装能精确识别。

    const WORD_FONT_PROBES = [
      '微软雅黑', 'Microsoft YaHei', 'MicrosoftYaHei', '仿宋_GB2312', '仿宋', 'FangSong_GB2312', 'FangSong', 'FZFS',
      '黑体', 'SimHei', '楷体_GB2312', '楷体', 'KaiTi_GB2312', 'KaiTi', '宋体', 'SimSun', 'NSimSun', 'FZShuSong',
    ]

    function docxLocal(el, name) {
      if (!el) return null
      const list = el.children || []
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].localName === name) return list[i]
      }
      return null
    }

    function docxLocals(el, name) {
      const out = []
      const list = el ? (el.children || []) : []
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].localName === name) out.push(list[i])
      }
      return out
    }

    function docxAttr(el, name) {
      if (!el) return null
      const direct = el.getAttribute(name)
      if (direct !== null && direct !== undefined) return direct
      const local = name.indexOf(':') >= 0 ? name.slice(name.indexOf(':') + 1) : name
      const ns = el.getAttributeNS ? el.getAttributeNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', local) : null
      if (ns !== null && ns !== undefined) return ns
      return el.getAttribute(local)
    }

    function docxRPrFont(rPr) {
      const fonts = rPr ? docxLocal(rPr, 'rFonts') : null
      if (!fonts) return ''
      return normalizeWordFont(docxAttr(fonts, 'w:eastAsia') || docxAttr(fonts, 'w:ascii') || docxAttr(fonts, 'w:hAnsi') || '')
    }

    function docxRPrSize(rPr) {
      const sz = rPr ? docxLocal(rPr, 'sz') : null
      const val = sz ? Number(docxAttr(sz, 'w:val')) : NaN
      return Number.isFinite(val) && val > 0 ? val / 2 : null
    }

    function parseDocxStyles(xml) {
      const map = new Map()
      if (!xml) return map
      let doc
      try {
        doc = new DOMParser().parseFromString(xml, 'application/xml')
      } catch {
        return map
      }
      const styles = doc.getElementsByTagNameNS('*', 'style')
      for (let i = 0; i < styles.length; i += 1) {
        const el = styles[i]
        const id = docxAttr(el, 'w:styleId')
        if (!id) continue
        const nameEl = docxLocal(el, 'name')
        const basedEl = docxLocal(el, 'basedOn')
        const pPr = docxLocal(el, 'pPr')
        const rPr = docxLocal(el, 'rPr')
        const outlineEl = pPr ? docxLocal(pPr, 'outlineLvl') : null
        const outlineVal = outlineEl ? Number(docxAttr(outlineEl, 'w:val')) : NaN
        map.set(id, {
          name: nameEl ? String(docxAttr(nameEl, 'w:val') || '') : '',
          basedOn: basedEl ? String(docxAttr(basedEl, 'w:val') || '') : '',
          font: docxRPrFont(rPr),
          size: docxRPrSize(rPr),
          outline: Number.isFinite(outlineVal) ? outlineVal : null,
        })
      }
      return map
    }

    function resolveDocxStyle(styles, id) {
      let font = ''
      let size = null
      let outline = null
      let name = ''
      let current = id
      let guard = 0
      while (current && styles.has(current) && guard < 8) {
        const style = styles.get(current)
        if (guard === 0) name = style.name
        if (!font && style.font) font = style.font
        if (size === null && style.size !== null) size = style.size
        if (outline === null && style.outline !== null) outline = style.outline
        current = style.basedOn
        guard += 1
      }
      return { font, size, outline, name }
    }

    function parseDocxFormat(documentXml, stylesXml) {
      const styles = parseDocxStyles(stylesXml)
      const doc = new DOMParser().parseFromString(documentXml, 'application/xml')
      const body = doc.getElementsByTagNameNS('*', 'body')[0]
      if (!body) throw new Error('docx-no-body')
      const defaultsEl = doc.getElementsByTagNameNS('*', 'rPrDefault')[0]
      const defaultsRPr = defaultsEl ? docxLocal(defaultsEl, 'rPr') : null
      const defaults = { font: docxRPrFont(defaultsRPr) || '宋体', size: docxRPrSize(defaultsRPr) || 12 }
      const paras = docxLocals(body, 'p')
      const bodyWeights = new Map()
      const headingSeen = { 1: null, 2: null }
      let bodySpacing = null

      for (const p of paras) {
        const runs = docxLocals(p, 'r')
        let text = ''
        let runFont = ''
        let runSize = null
        for (const run of runs) {
          const texts = docxLocals(run, 't')
          let joined = ''
          for (const tNode of texts) joined += (tNode.textContent || '')
          if (joined.trim() === '') continue
          text += joined
          if (!runFont) runFont = docxRPrFont(docxLocal(run, 'rPr'))
          if (runSize === null) runSize = docxRPrSize(docxLocal(run, 'rPr'))
        }
        if (text.trim() === '') continue
        const pPr = docxLocal(p, 'pPr')
        const pRPr = docxLocal(p, 'rPr')
        const pStyleEl = pPr ? docxLocal(pPr, 'pStyle') : null
        const styleId = pStyleEl ? String(docxAttr(pStyleEl, 'w:val') || '') : ''
        const resolved = resolveDocxStyle(styles, styleId)
        const paraFont = runFont || docxRPrFont(pRPr) || resolved.font || defaults.font
        const paraSize = runSize !== null ? runSize : (docxRPrSize(pRPr) || resolved.size || defaults.size)
        const outlineEl = pPr ? docxLocal(pPr, 'outlineLvl') : null
        const outlineVal = outlineEl ? Number(docxAttr(outlineEl, 'w:val')) : NaN
        const styleName = resolved.name || ''
        let level = 0
        if (/heading\s*1\b|标题\s*1\b/i.test(styleName) || styleId.toLowerCase() === 'heading1') level = 1
        else if (/heading\s*2\b|标题\s*2\b/i.test(styleName) || styleId.toLowerCase() === 'heading2') level = 2
        else if (Number.isFinite(outlineVal) && outlineVal === 0) level = 1
        else if (Number.isFinite(outlineVal) && outlineVal === 1) level = 2
        else if (resolved.outline === 0) level = 1
        else if (resolved.outline === 1) level = 2
        if (level === 1 || level === 2) {
          if (!headingSeen[level]) headingSeen[level] = { font: paraFont, size: paraSize }
          continue
        }
        const key = paraFont + '|' + paraSize
        const prev = bodyWeights.get(key)
        bodyWeights.set(key, { weight: (prev ? prev.weight : 0) + text.length, font: paraFont, size: paraSize })
        if (!bodySpacing && pPr) {
          const spacing = docxLocal(pPr, 'spacing')
          if (spacing) {
            const line = Number(docxAttr(spacing, 'w:line'))
            if (Number.isFinite(line) && line > 0) bodySpacing = { line, rule: String(docxAttr(spacing, 'w:lineRule') || 'auto') }
          }
        }
      }

      let dominant = { font: defaults.font, size: defaults.size }
      let maxWeight = 0
      bodyWeights.forEach((entry) => {
        if (entry.weight > maxWeight) {
          maxWeight = entry.weight
          dominant = { font: entry.font, size: entry.size }
        }
      })

      let lineHeight = '1.5'
      if (bodySpacing) {
        if (bodySpacing.rule === 'auto') lineHeight = nearestWordOption(WORD_LINE_OPTIONS.slice(0, 4), bodySpacing.line / 240, '1.5')
        else lineHeight = '22pt'
      }

      let margin = 'normal'
      const sectPr = docxLocals(body, 'sectPr').slice(-1)[0] || null
      const pgMar = sectPr ? docxLocal(sectPr, 'pgMar') : null
      if (pgMar) {
        const twips = ['w:top', 'w:bottom', 'w:left', 'w:right'].map(name => Number(docxAttr(pgMar, name)))
        if (twips.every(value => Number.isFinite(value) && value > 0)) {
          const vertical = ((twips[0] + twips[1]) / 2) * 2.54 / 1440
          const horizontal = ((twips[2] + twips[3]) / 2) * 2.54 / 1440
          const presets = [
            { id: 'normal', v: 2.54, h: 2.54 },
            { id: 'narrow', v: 1.27, h: 1.27 },
            { id: 'moderate', v: 2.54, h: 1.91 },
            { id: 'wide', v: 2.54, h: 5.08 },
          ]
          let best = 'normal'
          let bestDiff = Infinity
          for (const preset of presets) {
            const diff = Math.abs(vertical - preset.v) + Math.abs(horizontal - preset.h)
            if (diff < bestDiff) {
              bestDiff = diff
              best = preset.id
            }
          }
          margin = best
        }
      }

      const h1 = headingSeen[1]
        ? { font: headingSeen[1].font || dominant.font, size: nearestWordOption(WORD_SIZE_OPTIONS, headingSeen[1].size, '16') }
        : null
      const h2 = headingSeen[2]
        ? { font: headingSeen[2].font || dominant.font, size: nearestWordOption(WORD_SIZE_OPTIONS, headingSeen[2].size, '14') }
        : null
      const fields = {
        font: dominant.font,
        size: nearestWordOption(WORD_SIZE_OPTIONS, dominant.size, '12'),
        lineHeight,
        margin,
      }
      if (h1) fields.h1 = h1
      if (h2) fields.h2 = h2
      return { fields, foundHeadings: { h1: Boolean(h1), h2: Boolean(h2) } }
    }

    async function readDocxXml(file) {
      const buffer = await file.arrayBuffer()
      const bytes = new Uint8Array(buffer)
      const view = new DataView(buffer)
      let eocd = -1
      const lowest = Math.max(0, bytes.length - 66000)
      for (let i = bytes.length - 22; i >= lowest; i -= 1) {
        if (view.getUint32(i, true) === 0x06054b50) {
          eocd = i
          break
        }
      }
      if (eocd < 0) throw new Error('not-docx')
      const count = view.getUint16(eocd + 10, true)
      const centralOffset = view.getUint32(eocd + 16, true)
      const decoder = new TextDecoder('utf-8')
      const wanted = {}
      let cursor = centralOffset
      for (let i = 0; i < count; i += 1) {
        if (view.getUint32(cursor, true) !== 0x02014b50) break
        const method = view.getUint16(cursor + 10, true)
        const compressedSize = view.getUint32(cursor + 20, true)
        const nameLen = view.getUint16(cursor + 28, true)
        const extraLen = view.getUint16(cursor + 30, true)
        const commentLen = view.getUint16(cursor + 32, true)
        const localOffset = view.getUint32(cursor + 42, true)
        const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
        if (name === 'word/document.xml' || name === 'word/styles.xml') {
          const lNameLen = view.getUint16(localOffset + 26, true)
          const lExtraLen = view.getUint16(localOffset + 28, true)
          const start = localOffset + 30 + lNameLen + lExtraLen
          const data = bytes.subarray(start, start + compressedSize)
          let raw
          if (method === 0) raw = data
          else if (method === 8) {
            if (typeof DecompressionStream !== 'function') throw new Error('no-inflate')
            const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
            raw = new Uint8Array(await new Response(stream).arrayBuffer())
          } else throw new Error('zip-method')
          wanted[name] = decoder.decode(raw)
        }
        cursor += 46 + nameLen + extraLen + commentLen
      }
      if (!wanted['word/document.xml']) throw new Error('docx-no-document')
      return wanted
    }

    function sniffWordFont(bytes) {
      const utf16 = new TextDecoder('utf-16le', { fatal: false }).decode(bytes)
      const latin = new TextDecoder('windows-1252', { fatal: false }).decode(bytes)
      for (const probe of WORD_FONT_PROBES) {
        if (utf16.indexOf(probe) >= 0 || latin.indexOf(probe) >= 0) {
          const font = normalizeWordFont(probe)
          if (font) return font
        }
      }
      return ''
    }

    async function recognizeWordDocument(file) {
      const name = String(file && file.name ? file.name : '')
      const match = /\.([a-z0-9]+)$/i.exec(name)
      const ext = match ? match[1].toLowerCase() : ''
      if (ext === 'docx') {
        const parts = await readDocxXml(file)
        const parsed = parseDocxFormat(parts['word/document.xml'], parts['word/styles.xml'] || '')
        return { kind: 'docx', fields: parsed.fields, foundHeadings: parsed.foundHeadings }
      }
      if (ext === 'doc' || ext === 'pdf') {
        const bytes = new Uint8Array(await file.arrayBuffer())
        return { kind: ext, font: sniffWordFont(bytes) }
      }
      throw new Error('unsupported-type')
    }

    /**
     * 个性化页里的「Word 导出格式」卡片：导入 .docx（或 .doc / .pdf）自动识别格式，
     * 也可手动设置正文字体 / 字号 / 行距 / 页边距与一级、二级标题格式。
     * 先存本机设置，导出模块接入后按这份格式排版；不预设任何公文规范。
     */
    function WordFormatCard({ t }) {
      const [format, setFormat] = useState(() => loadWordFormat())
      const [dirty, setDirty] = useState(false)
      const [saved, setSaved] = useState(false)
      const [importing, setImporting] = useState(false)
      const [importDrag, setImportDrag] = useState(false)
      const [importNote, setImportNote] = useState(null)
      const importInput = useRef(null)

      const update = (field, value) => {
        setFormat((prev) => {
          if (field === 'h1.font' || field === 'h1.size') return { ...prev, h1: { ...prev.h1, [field.slice(3)]: value } }
          if (field === 'h2.font' || field === 'h2.size') return { ...prev, h2: { ...prev.h2, [field.slice(3)]: value } }
          return { ...prev, [field]: value }
        })
        setDirty(true)
        setSaved(false)
      }
      const saveFormat = () => {
        try {
          window.localStorage.setItem(WORD_FORMAT_KEY, JSON.stringify(format))
        } catch {
          /* 无存储权限时只影响下次打开是否记得这份格式。 */
        }
        setDirty(false)
        setSaved(true)
      }
      const resetFormat = () => {
        setFormat(defaultWordFormat())
        setDirty(true)
        setSaved(false)
        setImportNote(null)
      }
      const applyRecognized = (fields) => {
        if (!fields) return
        setFormat((prev) => ({
          ...prev,
          ...(fields.font ? { font: fields.font } : {}),
          ...(fields.size ? { size: fields.size } : {}),
          ...(fields.lineHeight ? { lineHeight: fields.lineHeight } : {}),
          ...(fields.margin ? { margin: fields.margin } : {}),
          ...(fields.h1 ? { h1: { ...prev.h1, ...fields.h1 } } : {}),
          ...(fields.h2 ? { h2: { ...prev.h2, ...fields.h2 } } : {}),
        }))
        if (fields.font || fields.size || fields.lineHeight || fields.margin || fields.h1 || fields.h2) {
          setDirty(true)
          setSaved(false)
        }
      }
      const importFiles = async (fileList) => {
        const file = Array.from(fileList || [])[0]
        if (!file || importing) return
        setImporting(true)
        setImportNote(null)
        try {
          const result = await recognizeWordDocument(file)
          if (result.kind === 'docx') {
            applyRecognized(result.fields)
            const missing = []
            if (!result.foundHeadings.h1) missing.push(t('prefWordH1'))
            if (!result.foundHeadings.h2) missing.push(t('prefWordH2'))
            const suffix = missing.length > 0
              ? '（' + t('prefWordImportHeadingMissing').replace('{levels}', missing.join('、')) + '）'
              : ''
            setImportNote({ tone: missing.length > 0 ? 'warn' : 'ok', text: t('prefWordImportOk') + suffix })
          } else if (result.font) {
            applyRecognized({ font: result.font })
            setImportNote({ tone: 'warn', text: t('prefWordImportPartial').replace('{font}', result.font) })
          } else {
            setImportNote({ tone: 'warn', text: t('prefWordImportNoFont') })
          }
        } catch (error) {
          const code = error && error.message ? error.message : ''
          const text = code === 'unsupported-type' ? t('prefWordImportUnsupported') : t('prefWordImportFailed')
          setImportNote({ tone: 'err', text })
        } finally {
          setImporting(false)
        }
      }
      const pickImport = () => {
        if (importing) return
        const input = importInput.current
        if (!input || typeof input.click !== 'function') return
        try {
          input.click()
        } catch {
          setImportNote({ tone: 'err', text: t('prefWordImportFailed') })
        }
      }
      const fieldValue = (field) => {
        if (field === 'h1.font' || field === 'h1.size') return format.h1[field.slice(3)]
        if (field === 'h2.font' || field === 'h2.size') return format.h2[field.slice(3)]
        return format[field]
      }
      const selectEl = (key, field, options, label) => h('select', {
        key,
        style: S.prefWordSelect,
        value: fieldValue(field),
        'data-word-field': field,
        'aria-label': label,
        onChange: event => update(field, event && event.target ? event.target.value : fieldValue(field)),
      }, options.map(option => h('option', { key: option.value, value: option.value }, option.label)))
      const selectRow = (key, labelKey, field, options) => h('label', { key, style: S.prefWordRow }, [
        h('span', { key: 'l', style: S.prefWordLabel }, t(labelKey)),
        selectEl('s', field, options, t(labelKey)),
      ])
      const headingRow = (key, labelKey, prefix) => h('div', { key, style: S.prefWordRow }, [
        h('span', { key: 'l', style: S.prefWordLabel }, t(labelKey)),
        h('div', { key: 'pair', style: S.prefWordPair }, [
          selectEl('font', prefix + '.font', WORD_FONT_OPTIONS, t(labelKey) + ' ' + t('prefWordFont')),
          selectEl('size', prefix + '.size', WORD_SIZE_OPTIONS, t(labelKey) + ' ' + t('prefWordSize')),
        ]),
      ])
      const state = saved ? 'saved' : dirty ? 'dirty' : 'idle'

      return h('section', { style: S.prefCard, 'data-word-format': '' }, [
        h('div', { key: 'body', style: S.prefCardPad }, [
          h('div', { key: 'hint', style: S.verifyLabel }, t('prefWordHint')),
            h('div', {
              key: 'import',
              role: 'button',
              tabIndex: 0,
              style: S.prefWordImport(importDrag),
              'data-word-import': '',
              onClick: pickImport,
              onKeyDown: (event) => {
                if (event && (event.key === 'Enter' || event.key === ' ')) {
                  if (event.preventDefault) event.preventDefault()
                  pickImport()
                }
              },
              onDragOver: (event) => {
                if (event && event.preventDefault) event.preventDefault()
                if (!importDrag) setImportDrag(true)
              },
              onDragLeave: (event) => {
                if (event && event.preventDefault) event.preventDefault()
                setImportDrag(false)
              },
              onDrop: (event) => {
                if (event && event.preventDefault) event.preventDefault()
                setImportDrag(false)
                const files = event && event.dataTransfer ? event.dataTransfer.files : null
                if (files && files.length > 0) importFiles(files)
              },
            }, [
              h('span', { key: 't', style: S.prefWordImportTitle }, importing ? t('prefWordImporting') : t('prefWordImportTitle')),
              h('span', { key: 'h', style: S.prefWordImportHint }, t('prefWordImportHint')),
            ]),
            h('input', {
              key: 'file',
              type: 'file',
              accept: '.docx,.doc,.pdf',
              ref: importInput,
              style: { display: 'none' },
              'data-word-import-file': '',
              onChange: (event) => {
                const files = event && event.target ? event.target.files : null
                if (files) importFiles(files)
              },
            }),
            importNote
              ? h('div', {
                key: 'note',
                style: S.prefWordImportNote(importNote.tone),
                'data-word-import-note': importNote.tone,
              }, importNote.text)
              : null,
            h('div', { key: 'manual', style: S.verifyLabel }, t('prefWordManual')),
            selectRow('font', 'prefWordFont', 'font', WORD_FONT_OPTIONS),
            selectRow('size', 'prefWordSize', 'size', WORD_SIZE_OPTIONS),
            selectRow('line', 'prefWordLine', 'lineHeight', WORD_LINE_OPTIONS),
            selectRow('margin', 'prefWordMargin', 'margin', WORD_MARGIN_OPTIONS),
            h('div', { key: 'headingsTitle', style: S.prefWordSubTitle }, t('prefWordHeadings')),
            headingRow('h1', 'prefWordH1', 'h1'),
            headingRow('h2', 'prefWordH2', 'h2'),
            h('div', { key: 'actions', style: S.kbUploadBar }, [
              h('button', {
                key: 'save',
                type: 'button',
                style: S.dockToggle,
                'data-word-save': '',
                onClick: saveFormat,
              }, t('prefWordSave')),
              h('button', {
                key: 'reset',
                type: 'button',
                style: S.dockToggle,
                'data-word-reset': '',
                onClick: resetFormat,
              }, t('prefWordReset')),
              h('span', { key: 'g', style: S.grow }),
              h('span', { key: 'st', style: S.verifyLabel, 'data-word-state': state },
                saved ? t('prefWordSaved') : dirty ? t('prefWordDirty') : ''),
            ]),
        ]),
      ])
    }

    /**
     * 素材库里的文件在不同用户机器上的绝对路径各不相同（Windows / macOS / 文档目录重定向），
     * 界面只展示库内相对位置（如 runtime/preferences.md），完整路径放进 title。
     */
    function relativeLibraryPath(fullPath) {
      const parts = String(fullPath || '').split(/[\\/]+/).filter(Boolean)
      return parts.slice(-2).join('/')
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

      const relativeWhere = relativeLibraryPath(where)
      return h('section', { style: S.prefCard, 'data-pref-card': 'style' }, [
        h('div', { key: 'body', style: S.prefCardPad, 'data-pref-body': '' }, [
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
              }, error || saved || (loaded ? text.length + ' ' + t('prefChars') : t('prefLoading'))),
            ]),
            where !== ''
              ? h('div', { key: 'where', style: S.verifyLabel, title: where, 'data-pref-where': '' }, t('prefWhere') + ' ' + relativeWhere)
              : null,
            updatedAt !== null
              ? h('div', { key: 'when', style: S.verifyLabel }, t('prefUpdatedAt') + ' ' + new Date(updatedAt).toLocaleString())
              : null,
        ]),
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
      // 已人工处理的条目不再铺在审稿页的待处理列表里（右栏有单独的折叠区可查）。
      const pendingItems = ver.items.filter(item => !isReviewedItem(item))
      const pendingCount = pendingItems.length
      const summary = ver.summary ?? {}
      // 统计口径用上面那张标签表，别把 supported / unsupported 这些内部代号打给人看。
      const counters = [
        [t('verifySupported'), summary.supported],
        [t(VERIFY_LABEL.partial), summary.partial],
        [t(VERIFY_LABEL.unsupported), summary.unsupported],
        [t(VERIFY_LABEL.conflict), summary.conflict],
        [t(VERIFY_LABEL.needs_external_verification), summary.needs_external_verification],
      ].filter(([, value]) => typeof value === 'number')
      const blocking = typeof ver.counts.blocking_issues === 'number' ? ver.counts.blocking_issues : 0
      return h('div', { style: S.pane }, [
        h('div', { key: 'c', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          counters.map(([label, value]) => h('span', { key: label, style: S.chip }, `${label} ${value}`))),
        h('div', { key: 'row', style: S.headerRow }, [
          h('span', { key: 'n', style: pendingCount > 0 ? S.auditHead : S.auditHeadClean },
            pendingCount > 0 ? `${t('verifyCount')} ${pendingCount}` : t('verifyEmptyClean')),
          h('span', { key: 'g', style: S.grow }),
          typeof onOpenVerify === 'function'
            ? h('button', {
              key: 'open',
              type: 'button',
              style: S.dockToggle,
              onClick: () => onOpenVerify(null),
            }, `${t('verifyOpen')}${pendingCount > 0 ? `（${pendingCount}）` : ''}`)
            : null,
        ]),
        h(VerifyList, { key: 'list', items: pendingItems, t, compact: true, limit: 5 }),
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
        if (!task) return compact ? 'methods' : 'materials'
        // dock（compact）不再重复右侧栏的素材与审稿，默认落到草稿/提纲/方法。
        if (!compact && pending > 0) return 'audit'
        if (task.draft) return 'draft'
        if (task.outline && task.outline.preview) return 'outline'
        return compact ? 'methods' : 'materials'
      }, [state, compact])
      const [ownTab, setOwnTab] = useState(initialTab)
      const tab = typeof props.tab === 'string' ? props.tab : ownTab
      const setTab = typeof props.setTab === 'function' ? props.setTab : ownTab

      const tabs = [
        // dock 里不再重复「素材」页签：素材列表与上传统一在右侧栏「知识库」。
        ...(compact ? [] : [{ id: 'materials', label: `${t('materials')} ${state.materials ? state.materials.length : 0}` }]),
        { id: 'methods', label: `${t('methods')} ${state.methods ? state.methods.length : 0}` },
        { id: 'outline', label: t('outline') },
        { id: 'draft', label: t('draft') },
        // dock 里不再重复「审稿」页签：待核实条目统一在右侧栏「审查报告」看；
        // 仅当右侧栏打不开、被迫降级时，外层才会把 tab 设为 audit / materials 就地展示。
        ...(compact ? [] : [{ id: 'audit', label: pending > 0 ? `${t('audit')} ${pending}` : t('audit') }]),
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
          'data-tab': item.id,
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
      const [notice, setNotice] = useState('')

      if (phase === 'preparing') return h(StatusCard, { t, message: t('loading'), raw: '' })
      if (!state) return h(StatusCard, { t, message: '', raw: blockText(block) })

      const task = state.task
      const pending = task ? verifyTotal(state) : 0
      const step = task && Number.isInteger(task.step) ? task.step : stepIndexOf(task ? task.status : undefined)
      const guidance = Array.isArray(state.guidance) ? state.guidance : []
      const warnings = state.corpus && Array.isArray(state.corpus.warnings) ? state.corpus.warnings : []

      // 摘要卡只做导航：知识库 / 审查报告归右侧栏，方法与写作产物归输入框上方 dock。
      const openKb = () => {
        if (openVerifyFor(props.sessionId, null, 'kb')) {
          setNotice('')
          return
        }
        setNotice(t('panelUnavailable'))
        focusDock(props.sessionId, 'materials', t('panelUnavailable'))
      }
      const openAudit = () => {
        if (openVerifyFor(props.sessionId, null, 'audit')) {
          setNotice('')
          return
        }
        setNotice(t('verifyUnavailable'))
        focusDock(props.sessionId, 'audit', t('verifyUnavailable'))
      }
      const openArtifacts = () => {
        const target = task && task.draft ? 'draft' : (task && task.outline && task.outline.preview ? 'outline' : 'methods')
        focusDock(props.sessionId, target, '')
      }
      const openStep = (pane) => {
        if (!pane) return
        if (pane === 'materials') {
          openKb()
          return
        }
        if (pane === 'audit') {
          openAudit()
          return
        }
        focusDock(props.sessionId, pane, '')
      }

      const header = h('div', { key: 'head', style: S.headerRow }, [
        h('span', {
          key: 'title',
          style: S.title,
          title: task ? t('title') + ' · ' + task.id : t('title'),
        }, t('title')),
        task
          ? h('span', { key: 'status', style: pillTone(task.status, S.pill) }, statusTextOf(task))
          : h('span', { key: 'status', style: S.pill }, t('noTask')),
        pending > 0
          ? h('button', {
            key: 'verify',
            type: 'button',
            style: S.verifyChip('var(--dsw-alias-state-warn-primary, #b07a1e)'),
            title: t('verifyOpen'),
            onClick: openAudit,
          }, t('verifyCount') + ' ' + pending)
          : null,
        h('span', { key: 'stats', style: S.muted },
          state.corpus.materials + ' ' + t('materials') + ' · ' + state.corpus.paragraphs + ' ' + t('paragraphs') + ' · ' + state.corpus.images + ' ' + t('images')),
        // 摘要卡保留任务号，方便在对话里口头引用。
        task ? h('span', { key: 'id', style: S.badge }, task.id) : null,
      ])

      return h('div', { style: S.card, 'data-tool': TOOL_NAME, 'data-workbench-summary': '' }, [
        header,
        h('div', { key: 'summary', style: S.summaryBody }, [
          h(StepBar, { key: 'steps', step, t, onPick: openStep }),
          h('div', { key: 'actions', style: S.summaryActions, 'data-summary-actions': '' }, [
            h('button', {
              key: 'kb',
              type: 'button',
              style: S.dockToggle,
              'data-card-action': 'kb',
              onClick: openKb,
            }, t('summaryOpenKb')),
            h('button', {
              key: 'audit',
              type: 'button',
              style: S.dockToggle,
              'data-card-action': 'audit',
              onClick: openAudit,
            }, t('summaryOpenAudit')),
            h('button', {
              key: 'dock',
              type: 'button',
              style: S.dockToggle,
              'data-card-action': 'dock',
              onClick: openArtifacts,
            }, t('summaryOpenDock')),
          ]),
          guidance.length > 0
            ? h('div', { key: 'next', style: S.muted, 'data-card-guidance': '' }, t('next') + ' ' + guidance[0])
            : null,
          warnings.length > 0
            ? h('div', { key: 'warn', style: S.muted }, t('warnings') + ' ' + warnings.join('；'))
            : null,
          notice ? h('div', { key: 'notice', style: S.muted, 'data-card-notice': '' }, notice) : null,
        ]),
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

    /** 五步进度条：已完成打勾、当前步高亮、未到的置灰；右端一行小字说明不能跳步。 */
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

    /**
     * 首页中间那一组：笔标 + 标题 + 副标题 + 四枚只展示的体裁标签。
     *
     * 这里只画内容，不画输入框：空白会话的真实输入框由宿主原生 composer 提供，
     * 首页把它盖在原生对话的首屏上（见 WorkspaceView）。
     */
    function HomeHero(props) {
      const t = (key) => {
        const value = translateOf(props)(key)
        return typeof value === 'string' ? value : key
      }
      const genres = String(t('homeGenres'))
        .split('|')
        .map(text => text.trim())
        .filter(Boolean)
      return h('div', { style: S.homeStack, 'data-writing-home-hero': '' }, [
        h('span', {
          key: 'mark',
          style: S.homeMark,
          'aria-hidden': 'true',
        }, h(PanelIcon, { size: 22, active: true })),
        h('h1', { key: 'title', style: S.homeTitle }, t('homeTitle')),
        h('p', { key: 'sub', style: S.homeSub }, t('homeSub')),
        h('div', { key: 'tags', style: S.homeTags, 'data-writing-home-tags': '' },
          genres.map((genre, index) => h('span', {
            key: 'tag-' + index,
            style: S.homeTag,
            'data-writing-home-tag': '',
          }, genre))),
      ])
    }

    /** 右侧栏工具轨图标：知识库（书）/ 审查报告（盾牌对勾）/ 个性化指令（滑杆）。 */
    function PaneIcon({ name, size }) {
      const s = typeof size === 'number' && size > 0 ? size : 17
      const paths = {
        kb: [
          'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z',
          'M4 18.5A2.5 2.5 0 0 1 6.5 16H20',
        ],
        audit: [
          'M12 3l7 3v5.5c0 4.2-2.8 7.6-7 9.5-4.2-1.9-7-5.3-7-9.5V6z',
          'M9 12l2.2 2.2L15.2 10',
        ],
        pref: [
          'M4 7h8', 'M16 7h4',
          'M4 12h4', 'M12 12h8',
          'M4 17h8', 'M16 17h4',
          'M14 5v4', 'M10 10v4', 'M14 15v4',
        ],
      }[name] || []
      return h('svg', {
        width: s,
        height: s,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { display: 'block' },
        'aria-hidden': 'true',
      }, paths.map((d, index) => h('path', { key: String(index), d })))
    }

    /** 从 slot props 里取本地化函数：既支持 t 函数，也支持 { t } 形态。 */
    function translateOf(props) {
      const tr = props ? props.t : undefined
      if (typeof tr === 'function') return tr
      if (tr && typeof tr === 'object' && typeof tr.t === 'function') return tr.t
      return (key) => key
    }

    /** 一组最多先摆几条，其余折成「展开其余 N 个会话」（原生就是这么折的）。 */
    const GROUP_PREVIEW = 5

    /**
     * 把会话按工作区分组——原生侧栏的「按工作区」分组方式。
     * 工作区认两个线索：它自己的 `sessionIds`（权威），或会话的 `cwd` 与它 `path` 同一条。
     * 没挂到任何一个工作区的会话落到「未分组」。
     *
     * **只列有写作会话的工作区**：写作会话本来就不在的目录（比如只在原生对话里用过的
     * 工作区）不在这里展示——左列是「我的写作在哪儿」，不是 DSH 的全部工作区清单。
     * 要换目录写新篇，走新会话首屏工作区标签 / 头部「添加工作区…」的原生目录菜单。
     */
    function buildGroups(rows, workspaces, currentWorkspaceId, t) {
      const list = Array.isArray(workspaces) ? workspaces : []
      const groups = []
      const used = new Set()
      list.forEach((workspace) => {
        if (!workspace || !workspace.id) return
        const ids = new Set(Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [])
        const path = typeof workspace.path === 'string' ? workspace.path.toLowerCase() : ''
        const members = rows.filter(row => !used.has(row.id) && (
          ids.has(row.id)
          || (path !== '' && typeof row.cwd === 'string' && row.cwd.toLowerCase() === path)
        ))
        // 这个目录里没有写作会话：不展示（不是「所有工作区」的列表）。
        if (members.length === 0) return
        const isCurrent = workspace.id === currentWorkspaceId
        members.forEach(member => used.add(member.id))
        groups.push({
          id: workspace.id,
          title: workspace.title || workspace.path || workspace.id,
          members: members,
          current: isCurrent,
        })
      })
      const loose = rows.filter(row => !used.has(row.id))
      if (loose.length > 0) {
        groups.push({ id: '', title: t('wsUngrouped'), members: loose, current: false })
      }
      return groups
    }

    /**
     * 左列一组：工作区标题一行（文件夹 + 名字，悬停铺底、悬停出「＋」），
     * 它下面的会话缩进 16px，单行 32；超过 5 条折出一行「展开其余 N 个会话」。
     */
    function SessionsGroup({ group, selectedId, hasArchive, t, onOpen, onArchive, onNewHere }) {
      const [open, setOpen] = useState(true)
      const [expanded, setExpanded] = useState(false)
      const total = group.members.length
      const visible = open ? (expanded ? group.members : group.members.slice(0, GROUP_PREVIEW)) : []
      const rest = open ? total - visible.length : 0

      const rowOf = (row) => h('div', {
        key: row.id,
        style: S.wsRowWrap,
        'data-ws-row': row.id,
      }, [
        h('button', {
          key: 'row',
          type: 'button',
          style: S.wsRow,
          'data-ws-session': row.id,
          'data-active': selectedId === row.id ? 'true' : 'false',
          title: row.displayTitle || row.id,
          onClick: () => {
            if (typeof onOpen === 'function') onOpen(row.id)
          },
        }, [
          row.statusLabel
            ? h('span', {
              key: 'd',
              style: S.wsStatusDot(row.status),
              title: row.statusLabel,
              'data-ws-status': row.status || '',
            })
            : null,
          h('span', {
            key: 't',
            style: S.wsRowTitle,
            'data-ws-rowtitle': '',
          }, row.displayTitle || row.id),
          row.blank
            ? h('span', { key: 'm', style: S.wsRowWhen, 'data-ws-rowwhen': '' }, t('wsBlank'))
            : (row.when
              ? h('span', { key: 'w', style: S.wsRowWhen, 'data-ws-rowwhen': '' }, row.when)
              : null),
        ]),
        hasArchive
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
      ])

      return h('div', { style: S.wsGroup, 'data-ws-group': group.id || '' }, [
        h('div', {
          key: 'head',
          style: S.wsGroupHead,
          'data-ws-group-head': group.id || '',
        }, [
          h('button', {
            key: 'toggle',
            type: 'button',
            style: S.wsGroupToggle,
            title: group.title,
            'data-ws-group-toggle': group.id || '',
            'aria-expanded': open ? 'true' : 'false',
            onClick: () => setOpen(!open),
          }, [
            h('span', {
              key: 'f',
              style: S.wsGroupSlot,
              'aria-hidden': 'true',
              dangerouslySetInnerHTML: { __html: iconSvg(ICON_FOLDER_CLOSE) },
            }),
            h('span', { key: 't', style: S.wsGroupTitle }, group.title),
          ]),
          group.id !== '' && typeof onNewHere === 'function'
            ? h('button', {
              key: 'new',
              type: 'button',
              style: S.wsGroupAction,
              title: t('wsGroupNew'),
              'data-ws-group-new': group.id,
              onClick: () => onNewHere(group.id),
            }, '＋')
            : null,
        ]),
        ...visible.map(rowOf),
        rest > 0
          ? h('button', {
            key: 'more',
            type: 'button',
            style: S.wsGroupMore,
            'data-ws-group-more': group.id || '',
            onClick: () => setExpanded(true),
          }, t('wsExpandMore').replace('{n}', String(rest)))
          : null,
      ])
    }
    /**
     * 左列头部的「添加工作区…」按钮：用原生 `workspace.picker` factory 弹菜单
     * （已有工作区列表 + 添加工作区… → 系统目录选择器）。选中的目录走 onPickWorkspace，
     * 跟组标题上的「＋」、首屏的工作区标签走同一条「在那个目录里开一篇」的路。
     * 老宿主没有这个 factory（没有 renderFactorySlot）时不摆一个点了没反应的按钮。
     */
    function WorkspaceAddButton({ t, renderFactorySlot, selectedId, onPick }) {
      const [open, setOpen] = useState(false)
      const anchorRef = useRef(null)
      if (typeof renderFactorySlot !== 'function') return null
      return h('span', { style: { display: 'contents' } }, [
        h('button', {
          key: 'btn',
          type: 'button',
          ref: anchorRef,
          style: S.wsLeftAdd,
          title: t('wsAddWorkspaceHint'),
          'aria-label': t('wsAddWorkspace'),
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          'data-ws-add-workspace': '',
          onClick: () => setOpen(!open),
        }, h('span', {
          key: 'i',
          style: S.wsLeftAddIcon,
          'aria-hidden': 'true',
          dangerouslySetInnerHTML: { __html: iconSvg(ICON_WORKSPACE_ADD, 16) },
        })),
        // 菜单必须**一直挂着**（open 只传开关）：点「添加工作区…」时原生菜单会先
        // onClose 再打开目录选择流程，若这时把 factory 卸掉，目录选择器的回调也会被
        // 一起卸掉——用户选了文件夹却什么都不发生。
        renderFactorySlot('workspace.picker', {
          open: open === true,
          anchorRef: anchorRef,
          selectedId: selectedId || undefined,
          onPick: (workspaceId) => {
            setOpen(false)
            if (typeof onPick === 'function') onPick(workspaceId)
          },
          onClose: () => setOpen(false),
        }),
      ])
    }

    /**
     * 左列：写作会话。
     * 只列 `agentPreset === 'ecnu-writing'` 的会话（普通聊天不混进来），点一行进那一篇。
     * 这是 2026-11-27 会议「左侧栏」的落地：篇目按会话排，一篇 = 一个会话。
     */
    function SessionsColumn({ rows, unbound, t, onNew, onOpen, selectedId, width, onArchive, undo, onUndo, archivedCount, blankCount, onClearBlank, workspaces, currentWorkspaceId, onPickWorkspace, renderFactorySlot, collapsed, onToggle }) {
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
      // 归档按钮绝对定位在行右上角：标题右侧要让出位置，否则长标题会钻到按钮底下。
      const hasArchive = typeof onArchive === 'function'
      const groups = buildGroups(rows, workspaces, currentWorkspaceId, t)
      const items = groups.length > 0
        ? groups.map(group => h(SessionsGroup, {
          key: group.id || '__loose',
          group: group,
          selectedId: selectedId,
          hasArchive: hasArchive,
          t: t,
          onOpen: onOpen,
          onArchive: onArchive,
          onNewHere: typeof onPickWorkspace === 'function' ? onPickWorkspace : null,
        }))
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
            'data-ws-new': '',
            onClick: (event) => {
              if (typeof onNew === 'function') onNew(event && event.currentTarget)
            },
          }, t('wsNewShort')),
          h(WorkspaceAddButton, {
            key: 'add-workspace',
            t,
            renderFactorySlot,
            selectedId: currentWorkspaceId,
            onPick: onPickWorkspace,
          }),
        ]),
        h('div', { key: 'list', style: S.wsLeftList }, items),
        unbound.length > 0
          ? h('div', { key: 'unbound', style: S.wsUnbound }, [
            h('div', { key: 'h', style: S.wsUnboundHead }, `${t('wsUnbound')} ${unbound.length}`),
            ...unbound.slice(0, 3).map(task => h('div', { key: task.id, style: S.wsUnboundRow }, [
              h('span', { key: 'i', style: S.wsUnboundId }, task.id),
              h('span', {
                key: 't',
                style: S.wsUnboundTitle,
                title: task.title || '',
              }, task.title || '—'),
            ])),
            h('div', { key: 'hint', style: S.wsUnboundHint }, t('wsUnboundHint')),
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
     * 新会话首屏「工作区」标签的菜单。
     *
     * 原生 ConversationContent 自己画了 [📁 工作区 ▾] 这个按钮，按钮点开后渲染的是 slot
     * `conversation.hero.workspace`；原生占位者（priority 0）选中目录后会走
     * `uiWorkspace.openWorkspace`——新建一个不带写作 preset 的空白会话、并把主视图切回
     * 原生会话页，人就从写作工作台里被踢出去了。所以这里挂一个更高优先级的占位者
     * （priority -1，数值小的先渲染）：
     *   - 写作工作台打开时：菜单 / 「添加工作区…」/系统目录选择器都仍是原生
     *     `workspace.picker` factory，选中后交给插件自己的 `runtime.chooseWorkspace`
     *     （在选的目录里开一篇带写作 preset 的空白会话），留在工作台里；
     *   - 别处（普通会话首屏）：原样调用 slot 给的 onPick，行为与没装本插件时一致。
     * 这就是原生新会话的「选目录」入口：一眼能看到当前目录，点开能换目录或添加工作区。
     */
    function HeroWorkspacePicker(props) {
      // 标准 hook 只有宿主才给；离线单测/预览没有时按「不在写作面板里」处理。
      if (typeof props.usePanelInfo === 'function') return h(HeroWorkspacePickerLive, props)
      return h(HeroWorkspacePickerMenu, { ...props, inPanel: false })
    }

    function HeroWorkspacePickerLive(props) {
      const inPanel = props.usePanelInfo(info => Boolean(info && info.activePanelId === PANEL_ID))
      return h(HeroWorkspacePickerMenu, { ...props, inPanel })
    }

    function HeroWorkspacePickerMenu(props) {
      const renderFactorySlot = props && props.renderFactorySlot
      const pickFromSlot = props && props.onPick
      const close = props && props.onClose
      const pick = (workspaceId) => {
        if (props.inPanel === true && typeof runtime.chooseWorkspace === 'function') {
          if (typeof close === 'function') close()
          runtime.chooseWorkspace(workspaceId)
          return
        }
        if (typeof pickFromSlot === 'function') pickFromSlot(workspaceId)
      }
      if (typeof renderFactorySlot !== 'function') return null
      return renderFactorySlot('workspace.picker', {
        open: props.open === true,
        anchorRef: props.anchorRef,
        selectedId: props.selectedId,
        onPick: pick,
        onClose: close,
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
      const [error, setError] = useState('')
      const [attempt, setAttempt] = useState(0)
      // 左列/欢迎页弹「选择目录」菜单时的状态：菜单本体是原生 workspace.picker factory
      // （已有工作区 + 添加工作区… → 系统目录选择器），锚点就是被点的那颗按钮。
      const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false)
      const workspacePickerAnchor = useRef(null)
      // 自动开篇只做一次，避免列表还没刷新时反复 create。
      const autoStartedRef = useRef(false)
      const openWorkspacePicker = (anchor) => {
        if (anchor) workspacePickerAnchor.current = anchor
        setWorkspacePickerOpen(true)
      }
      const closeWorkspacePicker = () => setWorkspacePickerOpen(false)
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

      // 一篇的「状态」三件套：枚举（配色用）、人话（显示用）、第几步（左列进度用）。
      const statusFieldsOf = (task) => ({
        status: task ? task.status : null,
        statusLabel: statusTextOf(task),
        step: task && Number.isInteger(task.step) ? task.step : null,
      })
      const taskOf = (sessionId) => tasks.find(task => task && task.session_id === sessionId) || null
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
            ...statusFieldsOf(taskOf(row.id)),
            when: row.updatedAt ? timeAgoOf(row.updatedAt, Date.now(), t) : '',
          }))
      } else {
        // 没有会话钩子时（离线预览/单测）退回任务表：任务里挂着会话 id 的照样能点开。
        rows = tasks
          .filter(task => task && task.session_id)
          .map(task => ({
            id: task.session_id,
            displayTitle: task.title || task.id,
            blank: false,
            ...statusFieldsOf(task),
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
       * 左列每组的「＋」、左列头部的「添加工作区…」、首屏的工作区标签共用这一条路：
       * 都是「在某个目录里要一篇能写字的空会话」，区别只是目录从哪来。宿主一 create
       * 就把会话落盘，所以能复用就复用；只认同一个目录里的那一篇——别的目录里遗留的
       * 空会话不去碰，免得新文章又落到那个目录。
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
        const items = props.workspaceSnapshot && Array.isArray(props.workspaceSnapshot.items)
          ? props.workspaceSnapshot.items
          : []
        const targetItem = target ? items.find(item => item && item.workspaceId === target) : null
        const targetPath = targetItem && typeof targetItem.path === 'string' ? targetItem.path : ''
        const blankRow = target
          ? blanks.find(row => workspaceOwnerOf(props.workspaceSnapshot, row.id) === target
            || (targetPath !== '' && normalizePath(row.cwd) === normalizePath(targetPath)))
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
      // 首屏的工作区菜单（HeroWorkspacePicker）走这里：把「在选的目录里开一篇」接回本组件。
      runtime.chooseWorkspace = openBlankIn

      const createSession = (anchor) => {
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
        const snapshot = props.workspaceSnapshot
        const target = targetWorkspaceId(snapshot, rows, selectedId)
        // 一个工作区都认不出（比如刚装好还没加过目录）：原生首屏也起不来，这时先弹原生的
        // 目录选择菜单（已有工作区 + 添加工作区…），选好目录再开篇，别落到 profile 目录里。
        if (!target && snapshot && snapshot.phase === 'ready' && typeof props.renderFactorySlot === 'function') {
          openWorkspacePicker(anchor)
          return
        }
        openBlankIn(target)
      }

      // 左列按工作区分组（原生侧栏的「按工作区」）：会话挂在各自工作区下面，
      // 组标题上的「＋」就在那个目录里开一篇。原生首屏那个「工作区」标签走
      // `openWorkspace`（会新建会话并把主视图切走），所以那个藏掉。
      const workspaceOptions = (props.workspaceSnapshot && Array.isArray(props.workspaceSnapshot.items)
        ? props.workspaceSnapshot.items
        : [])
        .filter(item => item && typeof item.workspaceId === 'string')
        .map(item => ({
          id: item.workspaceId,
          title: typeof item.title === 'string' ? item.title : '',
          path: typeof item.path === 'string' ? item.path : '',
          sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds : [],
        }))
      const currentWorkspaceId = targetWorkspaceId(props.workspaceSnapshot, rows, selectedId)
      // 一个写作会话都还没有时 targetWorkspaceId 拿不到参照会话。优先照宿主自己的兜底：
      // 选「最近有会话」的工作区（不只看写作会话），再退到列表里第一个，不先弹目录选择。
      const allSessions = sessionsOf()
      const allSessionList = allSessions && allSessions.list && typeof allSessions.list.getSnapshot === 'function'
        ? allSessions.list.getSnapshot()
        : null
      const recentHostWorkspaceId = (() => {
        const items = props.workspaceSnapshot && Array.isArray(props.workspaceSnapshot.items)
          ? props.workspaceSnapshot.items
          : []
        const byId = allSessionList && allSessionList.byId ? allSessionList.byId : null
        if (!byId || items.length === 0) return ''
        let selected = ''
        let selectedTime = Number.NEGATIVE_INFINITY
        for (const item of items) {
          if (!item || typeof item.workspaceId !== 'string' || item.workspaceId === '') continue
          let latest = Number.NEGATIVE_INFINITY
          const ids = Array.isArray(item.sessionIds) ? item.sessionIds : []
          for (const id of ids) {
            const session = byId[id]
            if (session) latest = Math.max(latest, Number(session.updatedAt) || 0)
          }
          if (latest === Number.NEGATIVE_INFINITY) {
            const created = Date.parse(item.createdAt || '')
            latest = Number.isFinite(created) ? created : Number.NEGATIVE_INFINITY
          }
          if (selected === '' || latest > selectedTime) {
            selected = item.workspaceId
            selectedTime = latest
          }
        }
        return selected
      })()
      const firstWorkspaceId = (props.workspaceSnapshot && Array.isArray(props.workspaceSnapshot.items)
        ? props.workspaceSnapshot.items.find(item =>
          item && typeof item.workspaceId === 'string' && item.workspaceId !== '')
        : null)
      const autoWorkspaceId = currentWorkspaceId
        || recentHostWorkspaceId
        || (firstWorkspaceId ? firstWorkspaceId.workspaceId : '')

      // 一进来就该看到能直接打字的原生输入框：
      //   1. 有空白写作会话 → 先用它（不重复造空会话）；
      //   2. 没有空白但有写过的 → 回到最近一篇；
      //   3. 一个写作会话都没有、但已有工作区 → 自动开一篇空白。
      // 没工作区时不自动开（宿主会落到 profile 目录），留首页按钮先选目录。
      useEffect(() => {
        if (selectedId || !canEmbed) return
        if (!Array.isArray(rows)) return
        if (rows.length === 0) {
          if (!autoWorkspaceId || autoStartedRef.current) return
          autoStartedRef.current = true
          openBlankIn(autoWorkspaceId)
          return
        }
        const blank = rows.find(row => row && row.blank === true)
        const recent = rows.find(row => row && row.blank !== true) || rows[0]
        const next = blank || recent
        if (!next) return
        setSelectedId(next.id)
        rememberSelected(next.id)
        rememberWritingSession(next.id)
      }, [selectedId, canEmbed, rows.length, autoWorkspaceId])

      // 没有选中会话时（第一次进来 / 工作区还没就绪）：展示同一组首页标题与体裁。
      // 有工作区时上面的 effect 会自动开篇，空白会话的首屏会把这一组盖在原生 composer 上；
      // 这里只在还没有可自动开篇的环境（老宿主、没工作区）里兜底。
      const welcomeCenter = h('div', { key: 'center', style: S.wsCenter }, [
        h('div', { key: 'welcome', style: S.welcome, 'data-writing-home': '', 'data-writing-welcome': '' }, [
          h(HomeHero, { key: 'hero', t }),
          h('div', { key: 'actions', style: S.welcomeActions }, [
            h('button', {
              key: 'new',
              type: 'button',
              style: S.welcomeCta,
              title: t('homeNewHint'),
              onClick: (event) => createSession(event && event.currentTarget),
            }, t('homeNew')),
          ]),
          error ? h('div', { key: 'error', style: S.homeError }, error) : null,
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
      ])

      // 空白会话 = 刚「＋ 新建」出来的那一篇：中列照原生首屏相位（输入框居中），标题/体裁
      // 由插件盖在上面，而不是一条什么都没有的对话。工作区没挂上时原生会禁用输入框，
      // 这种情况下留在 active（输入框贴底但能直接打字），不摆一个不能输入的框上来。
      const selectedRow = selectedId ? (rows.find(row => row && row.id === selectedId) || null) : null
      const welcomeMode = Boolean(selectedRow && selectedRow.blank === true)
        && heroComposerReady(selectedRow, props.workspaceSnapshot)
      // 首屏的标题与体裁由插件画，输入框/工作区标签/dock 还是原生的：这块只做视觉覆盖，
      // 不拦指针，用户照样能点进下面的原生 composer。
      const homeOverlay = welcomeMode
        ? h('div', {
          key: 'home',
          style: S.homeOverlay,
          'data-writing-home': '',
          'data-writing-home-overlay': '',
        }, h(HomeHero, { key: 'hero', t }))
        : null

      // 中列：选中了会话就是原生对话（空白会话走首屏），否则是欢迎页。
      let center = welcomeCenter
      if (canEmbed && reference) {
        // 首页标题/体裁块放在原生首屏上方、参与正常流；空白会话才出现。
        const centerChildren = welcomeMode ? [homeOverlay] : []
        // 把「现在嵌的是哪一篇」传下去：输入框上方那条工作台靠它认会话。
        centerChildren.push(
          h(EMBED_SESSION_CONTEXT.Provider, { key: 'session', value: selectedId },
            h(props.SessionProvider, { key: selectedId, session: reference },
              h('div', {
                key: 'native',
                className: nativeRootClass(),
                'data-ws-conv-root': '',
                'data-phase': welcomeMode ? 'hero' : 'active',
              }, props.renderSlot(CONV_SLOT, welcomeMode ? { welcome: true } : {})))),
        )
        center = h('div', { key: 'conv', style: S.wsCenter, 'data-ws-conv': '' }, centerChildren)
      }

      const right = h('div', { key: 'right', style: { ...S.wsRight, width: rightWidth }, 'data-ws-column': 'review' }, [
        h(VerificationPanel, { key: 'pane', sessionId: selectedId || props.paneSessionId, t }),
      ])

      return h('div', {
        style: { ...S.workspace, paddingTop: workspaceTopPadding() },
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
          renderFactorySlot: props.renderFactorySlot,
          onPickWorkspace: (workspaceId) => {
            if (typeof workspaceId === 'string' && workspaceId !== '') openBlankIn(workspaceId)
          },
        }),
        // 收起时不需要拖拽把手：那 6px 宽度留给对话区，展开按钮就在窄轨顶部。
        leftCollapsed ? null : divider('left'),
        center,
        divider('right'),
        right,
        // 左列 / 欢迎页的「选择目录」菜单：原生 workspace.picker factory（已有工作区 +
        // 添加工作区… → 系统目录选择器），选哪个目录就在那儿开/复用一篇空白写作会话。
        typeof props.renderFactorySlot === 'function'
          ? props.renderFactorySlot('workspace.picker', {
            open: workspacePickerOpen,
            anchorRef: workspacePickerAnchor,
            selectedId: currentWorkspaceId || undefined,
            onPick: (workspaceId) => {
              setWorkspacePickerOpen(false)
              if (typeof workspaceId === 'string' && workspaceId !== '') openBlankIn(workspaceId)
            },
            onClose: closeWorkspacePicker,
          })
          : null,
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
     * 只在「宣传写作专家」会话出现，默认收起；展开后可看方法/提纲/草稿，素材与审稿在整页工作台右列。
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

      // 对话内摘要卡 / 步骤条发来的聚焦请求：展开 dock 并切到指定页签（或降级页）。
      useEffect(() => {
        const onFocus = (event) => {
          const detail = event && event.detail ? event.detail : null
          if (!detail) return
          if (detail.sessionId && detail.sessionId !== sessionId) return
          setOpen(true)
          if (typeof detail.tab === 'string' && detail.tab) setTab(detail.tab)
          setNotice(typeof detail.notice === 'string' ? detail.notice : '')
        }
        try {
          window.addEventListener(DOCK_FOCUS_EVENT, onFocus)
        } catch {
          /* 无事件环境时不影响 dock 其它交互。 */
        }
        return () => {
          try {
            window.removeEventListener(DOCK_FOCUS_EVENT, onFocus)
          } catch {
            /* 同上。 */
          }
        }
      }, [sessionId])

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
      // 其他在写的文章统一由左侧「写作会话」栏承担：dock 不再重复列新建入口与篇目列表。

      // 点「待核实 N」：优先开右侧栏；打不开就地展开审稿页，并说明原因。
      const showVerification = (claimId) => {
        if (openVerifyFor(sessionId, claimId, 'audit')) {
          setNotice('')
          return
        }
        setOpen(true)
        setTab('audit')
        setNotice(t('verifyUnavailable'))
      }

      // 点步骤条上的一步：去它唯一的归属面板。
      // 第 1/2 步（明确任务/收集素材）→ 右侧栏「知识库」；第 3/4 步 → dock 的提纲/草稿；
      // 第 5 步（征求意见）→ 右侧栏「审查报告」。右侧栏打不开时才就地展开降级页。
      const openStep = (pane) => {
        if (!pane) return
        if (pane === 'materials') {
          if (openVerifyFor(sessionId, null, 'kb')) {
            setNotice('')
            return
          }
          setOpen(true)
          setTab('materials')
          setNotice(t('panelUnavailable'))
          return
        }
        if (pane === 'audit') {
          showVerification(null)
          return
        }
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
        // 主行只留「写到哪、要不要人动手、去哪儿操作」；素材统计与篇目数折到第二行，
        // 免得在窄的对话列里挤成三行。任务号不再上屏，挂到标题的 tooltip 上。
        h('div', { key: 'bar', style: S.dockBar }, [
          h('span', {
            key: 'title',
            style: S.title,
            title: task ? `${t('dockTitle')} · ${task.id}` : t('dockTitle'),
          }, t('dockTitle')),
          task
            ? h('span', { key: 'status', style: pillTone(task.status, S.pill) }, statusTextOf(task))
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
          h('span', { key: 'grow', style: S.grow }),
          h('button', {
            key: 'toggle',
            type: 'button',
            style: S.dockToggle,
            onClick: () => setOpen(value => !value),
          }, open ? t('dockCollapse') : t('dockExpand')),
        ]),
        h('div', { key: 'meta', style: S.dockMeta }, [
          corpus && corpus.materials === 0
            ? h('span', { key: 'stats', style: S.muted }, t('emptyDockHint'))
            : (corpus
              ? h('span', { key: 'stats', style: S.muted },
                `${corpus.materials} ${t('materials')} · ${corpus.paragraphs} ${t('paragraphs')} · ${corpus.images} ${t('images')}`)
              : null),
          task && task.no_sources
            ? h('span', { key: 'nosrc', style: S.chip }, t('noSourcesTask'))
            : null,
        ]),
        notice ? h('div', { key: 'notice', style: S.muted }, notice) : null,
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
      let tabParams = null
      if (typeof props.useTabInfo === 'function') {
        try {
          const info = props.useTabInfo()
          tabParams = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null
        } catch {
          tabParams = null
        }
      }
      const requestedPane = tabParams && (tabParams.entry === 'kb' || tabParams.entry === 'audit' || tabParams.entry === 'pref')
        ? tabParams.entry
        : null
      const [cached, setCached] = useState(() => loadSnapshot(sessionId))
      const [filter, setFilter] = useState('all')
      // 右侧栏工具：默认停在「审查报告」，和会前行为一致；可被外部指定（离线预览/深链接/卡片入口）。
      const [pane, setPane] = useState(() => (typeof props.initialPane === 'string' ? props.initialPane : (requestedPane || 'audit')))
      // 三个工具各自的二级菜单：一次只显示一个子视图，避免右栏纵向堆太长。
      const initialSub = typeof props.initialSubTab === 'string' ? props.initialSubTab : ''
      const [kbTab, setKbTab] = useState(() => (initialSub === 'shared' ? 'shared' : 'materials'))
      const [auditTab, setAuditTab] = useState(() => (initialSub === 'processed' ? 'processed' : 'pending'))
      const [prefTab, setPrefTab] = useState(() => (initialSub === 'word' ? 'word' : 'style'))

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

      // 打开页签时带的 params.focus：点某一条进来就高亮那一条；params.entry 指定先看哪一格。
      const focusId = tabParams && typeof tabParams.focus === 'string' ? tabParams.focus : null
      useEffect(() => {
        if (requestedPane) setPane(requestedPane)
      }, [requestedPane, sessionId])

      const state = cached ? cached.state : null
      const task = state ? state.task : null
      const ver = task ? verificationOf(state) : null
      const items = ver ? ver.items : []
      // 已人工处理（已确证 / 仍存疑 / 已忽略）的条目收进「已人工处理」折叠区，不占待处理列表与筛选计数。
      const pendingItems = items.filter(item => !isReviewedItem(item))
      const processedItems = items.filter(item => isReviewedItem(item))
      // 筛选计数按**实际列出的条目**统计：Host 的 counts 是审计口径（分母是全部主张），
      // 与这里能展开的条目不是一回事，混用会出现「chip 显示 0 条、下面却列着 3 条」。
      const valueOf = (kind) => pendingItems.filter(item => kindOf(item) === kind).length

      const filters = [
        // 「全部」是本版审计列出的总条数；右边那个红色数字才是「还没处理完的」。
        { id: 'all', label: t('verifyFilterAll'), count: pendingItems.length },
        ...VERIFY_KINDS.map(kind => ({
          id: kind,
          label: t(VERIFY_LABEL[kind]),
          count: valueOf(kind),
        })),
      ]

      const head = h('div', { key: 'head', style: S.verifyHead }, [
        h('span', { key: 'title', style: S.verifyTitleText },
          pane === 'kb' ? t('kbTitle') : pane === 'pref' ? t('prefTitle') : t('verifyTitle')),
        pane === 'audit' && ver && pendingItems.length > 0
          ? h('span', { key: 'n', style: S.verifyChip(verifyTone(valueOf('conflict') > 0 ? 'conflict' : 'partial')) }, String(pendingItems.length))
          : null,
        pane === 'kb' && state && Array.isArray(state.materials)
          ? h('span', { key: 'm', style: S.verifyChip(verifyTone('issue')) }, String(state.materials.length))
          : null,
        task ? h('span', { key: 'task', style: S.badge }, task.id) : null,
        task ? h('span', { key: 'st', style: pillTone(task.status, S.pill) }, statusTextOf(task)) : null,
        h('span', { key: 'grow', style: S.grow }),
      ])

      const meta = [
        ver && ver.audited_at ? `${t('verifyAuditedAt')} ${new Date(ver.audited_at).toLocaleString()}` : null,
        cached ? `${t('snapshotAt')} ${new Date(cached.at).toLocaleString()}` : null,
      ].filter(Boolean)

      // 右栏工具轨（像浏览器右侧栏）：知识库 / 审查报告 / 个性化指令竖排在左侧窄轨，
      // 右边只展开当前工具；每个工具内部再用二级分段菜单一次只显示一个子视图。
      const railBadge = {
        kb: state && Array.isArray(state.materials) ? state.materials.length : 0,
        audit: pendingItems.length,
        pref: 0,
      }
      const railItems = [
        { id: 'kb', label: t('entryKb'), hint: t('entryKbSub'), icon: 'kb' },
        { id: 'audit', label: t('entryAudit'), hint: t('entryAuditSub'), icon: 'audit' },
        { id: 'pref', label: t('entryPref'), hint: t('entryPrefSub'), icon: 'pref' },
      ]
      const rail = h('nav', {
        key: 'rail',
        style: S.sideRail,
        'data-panel-rail': '',
        'aria-label': t('panelTools'),
      }, railItems.map(item => h('button', {
        key: item.id,
        type: 'button',
        style: S.sideRailBtn(pane === item.id),
        'data-entry': item.id,
        'data-rail-entry': item.id,
        'aria-pressed': pane === item.id,
        'aria-label': `${item.label} · ${item.hint}`,
        title: `${item.label} · ${item.hint}`,
        onClick: () => setPane(item.id),
      }, [
        h('span', { key: 'i', style: S.sideRailIcon }, [
          h(PaneIcon, { key: 'ic', name: item.icon }),
          railBadge[item.id] > 0
            ? h('span', { key: 'b', style: S.sideRailBadge }, String(railBadge[item.id]))
            : null,
        ]),
        h('span', { key: 'l', style: S.sideRailLabel }, item.label),
      ])))

      const subTabs = (group, items, current, onPick) => h('div', {
        key: 'subtabs',
        style: S.subTabs,
        role: 'tablist',
        'data-subtabs': group,
      }, items.map(item => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        style: S.subTab(current === item.id),
        'data-subtab': item.id,
        'aria-selected': current === item.id,
        onClick: () => onPick(item.id),
      }, item.label)))

      const frame = children => h('div', { style: S.sideShell, 'data-verify-panel': '' }, [
        rail,
        h('div', { key: 'main', style: S.sideMain }, children),
      ])

      if (pane === 'kb') {
        const materialCount = state && Array.isArray(state.materials) ? state.materials.length : 0
        return frame([
          head,
          subTabs('kb', [
            { id: 'materials', label: `${t('kbSubLocal')} ${materialCount}` },
            { id: 'shared', label: t('kbSharedTitle') },
          ], kbTab, setKbTab),
          h('div', { key: 'body', style: S.verifyScroll }, kbTab === 'shared'
            // 共享知识库先占位等接口，单独一屏；本地素材与上传放在另一屏。
            ? [h(SharedKbPlaceholder, { key: 'shared', t })]
            : [
              // 加素材放在列表上面：本地素材这一屏的第一件事是「怎么把材料放进来」。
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
        ])
      }

      if (pane === 'pref') {
        return frame([
          head,
          subTabs('pref', [
            { id: 'style', label: t('prefStyleTitle') },
            { id: 'word', label: t('prefWordTitle') },
          ], prefTab, setPrefTab),
          h('div', { key: 'body', style: S.verifyScroll, 'data-pref-stack': '' },
            prefTab === 'word'
              ? h(WordFormatCard, { key: 'word', t })
              : h(PreferencesEditor, { key: 'pref', t })),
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

      const visible = filter === 'all' ? pendingItems : pendingItems.filter(item => kindOf(item) === filter)

      return frame([
        head,
        subTabs('audit', [
          { id: 'pending', label: `${t('verifyCount')} ${pendingItems.length}` },
          { id: 'processed', label: `${t('verifyProcessed')} ${processedItems.length}` },
        ], auditTab, setAuditTab),
        auditTab === 'processed'
          ? null
          : h('div', { key: 'filters', style: S.verifyFilters }, filters
            .filter(item => item.id === 'all' || item.count > 0)
            .map(item => h('button', {
              key: item.id,
              type: 'button',
              style: S.verifyFilter(filter === item.id),
              onClick: () => setFilter(item.id),
            }, `${item.label} ${item.count}`))),
        h('div', { key: 'list', style: S.verifyScroll }, auditTab === 'processed'
          ? [
            h('div', { key: 'hint', style: S.verifyProcessedHint }, t('verifyProcessedHint')),
            processedItems.length > 0
              ? h('div', { key: 'items', style: S.verifyProcessedList, 'data-processed-list': '' },
                processedItems.map((item, index) => h(VerifyItem, {
                  key: `processed-${item.id || 'x'}-${index}`,
                  item,
                  t,
                  compact: false,
                })))
              : h('div', { key: 'e', style: S.verifyEmpty }, t('verifyProcessedEmpty')),
          ]
          : [
            meta.length > 0 ? h('div', { key: 'meta', style: S.verifyLabel }, meta.join(' · ')) : null,
            visible.length > 0
              ? h(VerifyList, { key: 'l', items: visible, t, focusId })
              : h('div', { key: 'e', style: S.verifyEmpty },
                pendingItems.length === 0 && processedItems.length > 0
                  ? t('verifyPendingNone')
                  : (ver.total === 0 ? t('verifyEmptyClean') : t('verifyOpenHint'))),
            ver.truncated ? h('div', { key: 'tr', style: S.verifyLabel }, t('verifyTruncated')) : null,
            ver.legacy ? h('div', { key: 'lg', style: S.verifyLabel }, t('verifyEmptyNoAudit')) : null,
          ]),
        auditTab === 'pending'
          ? h('div', { key: 'how', style: S.verifyLabel }, t('verifyHowToUpdate'))
          : null,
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
      // 没存过就是「用默认宽度」——Number(null) 是 0，别让它被夹成最小宽度 176。
      if (value === null || value === undefined || value === '') return range.def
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
      }, WorkbenchDock))

      // 3b) 新会话首屏的「工作区」选择菜单（原生 [📁 工作区 ▾] 按钮点开的那一层）。
      //     优先级 -1 高于自带的 0：写作工作台里选中目录后留在工作台开篇；别处仍按原生走。
      //     用 ctx.slots.inject 等 slot 声明，宿主没有这一层时整块跳过，不影响其它 UI。
      try {
        ctx.slots.inject('conversation.hero.workspace', () => ctx.slots.register({
          name: 'conversation.hero.workspace',
          priority: -1,
          locale: LOCALE_NS,
        }, HeroWorkspacePicker))
      } catch (error) {
        warnOnce('hero workspace picker', error)
      }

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
      runtime.openVerify = (sessionId, claimId, entry) => {
        const sidebar = ctx.get ? ctx.get('sidebarRight') : undefined
        if (!sidebar) return false
        const params = { focus: typeof claimId === 'string' && claimId ? claimId : null }
        if (entry === 'kb' || entry === 'audit' || entry === 'pref') params.entry = entry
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
      HomeHero,
      HomePanel,
      WorkspacePage,
      SessionsColumn,
      WorkspaceAddButton,
      HeroWorkspacePicker,
      ConversationHost,
      WorkbenchDock,
      FlowCard,
      VerifyItem,
      parseFlow,
      applyFlow,
      REVIEW_LABEL,
      itemsForCite,
      expandRef,
      SessionsGroup: SessionsGroup,
      buildGroups: buildGroups,
      timeAgoOf: timeAgoOf,
      // 预览与测试要按真实样式渲染（hover 才出现的行内按钮只有靠这张表才看得见）。
      __styles: CONV_STYLES,
      // 文档格式识别入口：预览/测试可直接验证 .docx 解析结果（Host 不会调用）。
      recognizeWordDocument,
      relativeLibraryPath,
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
