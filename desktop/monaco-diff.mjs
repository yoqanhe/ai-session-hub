import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/basic-languages/monaco.contribution.js'
import { computeLineChanges } from './line-diff.mjs'

// No usable web workers under file:// in WKWebView: Monaco's own diff
// computation (worker based) never resolves there. Syntax highlighting
// (Monarch) still runs on the main thread, and change ranges are computed
// in-process by line-diff.mjs and painted as decorations instead.
if (!globalThis.MonacoEnvironment) {
  globalThis.MonacoEnvironment = {
    getWorker() {
      return {
        postMessage() {},
        terminate() {},
        addEventListener() {},
        removeEventListener() {},
      }
    },
  }
}

const extMap = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json',
  css: 'css', scss: 'scss', less: 'less',
  html: 'html', htm: 'html', xml: 'xml', svg: 'xml',
  md: 'markdown', markdown: 'markdown',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
  swift: 'swift', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp',
  sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell', bat: 'bat',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', sql: 'sql', php: 'php',
  dockerfile: 'dockerfile', graphql: 'graphql',
}

function detectLanguage(file = '') {
  const base = String(file).split(/[\\/]/).pop()?.toLowerCase() || ''
  if (base === 'dockerfile') return 'dockerfile'
  const dot = base.lastIndexOf('.')
  if (dot < 0) return 'plaintext'
  return extMap[base.slice(dot + 1)] || 'plaintext'
}

export function mount(container, { original = '', modified = '', file = '', dark = false, sideBySide = true, onChangesChange } = {}) {
  const lang = detectLanguage(file)
  monaco.editor.setTheme(dark ? 'vs-dark' : 'vs')
  const editor = monaco.editor.createDiffEditor(container, {
    readOnly: true,
    originalEditable: false,
    automaticLayout: true,
    renderSideBySide: sideBySide,
    useInlineViewWhenSpaceIsLimited: false,
    scrollBeyondLastLine: false,
    minimap: { enabled: false },
    fontSize: 12,
    lineHeight: 19,
    renderOverviewRuler: true,
    ignoreTrimWhitespace: false,
  })
  let origModel = monaco.editor.createModel(original, lang)
  let modModel = monaco.editor.createModel(modified, lang)
  editor.setModel({ original: origModel, modified: modModel })

  let changes = []
  let currentIndex = -1
  const origDecorations = editor.getOriginalEditor().createDecorationsCollection()
  const modDecorations = editor.getModifiedEditor().createDecorationsCollection()

  const getInfo = () => ({ index: currentIndex, total: changes.length })
  const notify = () => { try { onChangesChange?.(getInfo()) } catch {} }

  function applyDecorations() {
    const origDecs = []
    const modDecs = []
    for (const ch of changes) {
      if (ch.modEnd > ch.modStart) {
        modDecs.push({
          range: new monaco.Range(ch.modStart + 1, 1, ch.modEnd, modModel.getLineMaxColumn(ch.modEnd)),
          options: { className: 'hubDiffAddedLine', isWholeLine: true },
        })
      }
      if (ch.origEnd > ch.origStart) {
        origDecs.push({
          range: new monaco.Range(ch.origStart + 1, 1, ch.origEnd, origModel.getLineMaxColumn(ch.origEnd)),
          options: { className: 'hubDiffRemovedLine', isWholeLine: true },
        })
      }
    }
    origDecorations.set(origDecs)
    modDecorations.set(modDecs)
  }

  function setChanges(origText, modText) {
    changes = computeLineChanges(origText, modText)
    currentIndex = -1
    applyDecorations()
    notify()
  }

  function revealChange(index, { focus = false } = {}) {
    if (!changes.length) return getInfo()
    const total = changes.length
    currentIndex = ((index % total) + total) % total
    const ch = changes[currentIndex]
    const modLine = Math.min(ch.modStart + 1, modModel.getLineCount())
    const origLine = Math.min(ch.origStart + 1, origModel.getLineCount())
    const modEditor = editor.getModifiedEditor()
    const origEditor = editor.getOriginalEditor()
    requestAnimationFrame(() => {
      try {
        modEditor.revealLineInCenter(modLine, monaco.editor.ScrollType.Smooth)
        if (ch.origEnd > ch.origStart) origEditor.revealLineInCenter(origLine, monaco.editor.ScrollType.Smooth)
        modEditor.setPosition({ lineNumber: modLine, column: 1 })
        if (focus) modEditor.focus()
        editor.layout()
      } catch {}
    })
    notify()
    return getInfo()
  }

  setChanges(original, modified)

  return {
    update({ original: o = '', modified: m = '', file: f = '' } = {}) {
      const nextLang = detectLanguage(f)
      const nextOrig = monaco.editor.createModel(o, nextLang)
      const nextMod = monaco.editor.createModel(m, nextLang)
      editor.setModel({ original: nextOrig, modified: nextMod })
      origModel.dispose()
      modModel.dispose()
      origModel = nextOrig
      modModel = nextMod
      setChanges(o, m)
    },
    setTheme(isDark) {
      monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs')
    },
    setSideBySide(flag) {
      editor.updateOptions({ renderSideBySide: !!flag })
    },
    layout() {
      editor.layout()
    },
    getLineChanges() {
      return changes.map(ch => ({
        originalStartLineNumber: ch.origStart + 1,
        originalEndLineNumber: Math.max(ch.origStart + 1, ch.origEnd),
        modifiedStartLineNumber: ch.modStart + 1,
        modifiedEndLineNumber: Math.max(ch.modStart + 1, ch.modEnd),
      }))
    },
    getChangeInfo: getInfo,
    revealChange,
    nextChange: () => revealChange(currentIndex + 1, { focus: true }),
    previousChange: () => revealChange(currentIndex - 1, { focus: true }),
    dispose() {
      try { origDecorations.clear(); modDecorations.clear() } catch {}
      editor.dispose()
      origModel.dispose()
      modModel.dispose()
    },
  }
}
