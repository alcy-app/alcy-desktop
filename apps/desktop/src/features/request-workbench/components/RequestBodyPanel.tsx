import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Compartment } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, toggleBlockComment, toggleComment } from '@codemirror/commands'
import { foldGutter, foldKeymap, syntaxHighlighting } from '@codemirror/language'
import type { EnvironmentVariableDto } from '../../../bindings/list-environments'
import type { LanguageContextValue } from '../../../shared/i18n/language-context'
import { useLanguage } from '../../../shared/i18n/use-language'
import { useShortcuts } from '../../../shared/shortcuts/use-shortcuts'
import { IconButton } from '../../../shared/ui/IconButton'
import { Tooltip } from '../../../shared/ui/Tooltip'
import { FormatIcon } from '../../../shared/ui/icons'
import { commentShortcutExtension } from '../comment-toggle'
import { completionShortcutsExtension } from '../completion-shortcuts'
import { jsoncLanguageSupport } from '../jsonc-language'
import type { CodeLanguage } from '../codemirror-shared'
import { editorContextMenuExtension } from '../editor-context-menu'
import type { EditorMenuState } from '../editor-context-menu'
import { editorSearchHighlightExtension } from '../editor-search'
import { restoreEditorState, saveEditorState } from '../editor-state-cache'
import { bodySchemaExtension, setBodySchema } from '../schema-completions'
import type { BodySchema } from '../schema-completions'
import { environmentVariablesExtension, setEnvironmentVariables } from '../template-variables-codemirror'
import { useVariableEditing } from '../variable-editing-context'
import {
  autoCloseBracketsExtension,
  codeEditorTheme,
  codeHighlightStyle,
  editableCodeEditorTheme,
  interactiveCodeEditorTheme,
  languageExtensionFor,
  selectableLineNumbers,
  tabIndentKeymap,
  twoDigitLineNumbersTheme,
} from '../codemirror-shared'
import { EditorContextMenu } from './EditorContextMenu'
import { EditorSearch } from './EditorSearch'
import { useEditorSearch } from './use-editor-search'
import { editorSelectionExtension, useEditorAgentBridge } from './use-editor-agent-bridge'
import type { EditorSlot } from '../editor-bridge'
import { LineCount } from './LineCount'
import './template-highlight.css'

/** The editor language plus auto-closing pairs, which only apply to JSON
 * (body) and JavaScript (scripts); XML and HTML close tags through their own
 * language package. With `jsonComments`, JSON accepts comments (spec 0146). */
function editingLanguageExtension(language: CodeLanguage, jsonComments: boolean): Extension {
  const autoClose = language === 'json' || language === 'javascript'
  const languageExtension = language === 'json' && jsonComments ? jsoncLanguageSupport() : languageExtensionFor(language)
  return [languageExtension, autoClose ? autoCloseBracketsExtension() : []]
}

/** CodeMirror's comment keys give way to the configurable `toggleComment` shortcut. */
const keymapWithoutCommentKeys = defaultKeymap.filter(
  (binding) => binding.run !== toggleComment && binding.run !== toggleBlockComment,
)

interface RequestBodyPanelProps {
  value: string
  onChange: (value: string) => void
  /** Editor language; JSON by default (request body). */
  language?: CodeLanguage
  /** Accessible label for the editor; defaults to the request body label. */
  label?: string
  /** Builds extra extensions at mount. The translator getter follows language changes. */
  extraExtensions?: (getTranslate: () => LanguageContextValue['t']) => Extension
  /** Active environment variables: when provided, the editor highlights
   * `{{variable}}`, shows its value on hover and suggests names when typing
   * `{{`. Without them (e.g., scripts, which are not interpolated), none of
   * this is mounted. Decided at mount. */
  environmentVariables?: EnvironmentVariableDto[]
  /** JSON body schema for suggesting keys and values (ADR 0035). Whether the
   * editor has this capability is decided at mount (`undefined` = never);
   * afterwards, `null` only turns it off. */
  bodySchema?: BodySchema | null
  /** Editor the agent can point at and read the selection from (ADR 0064); read only at mount. */
  agentSlot?: EditorSlot
  /** REST request body: JSON accepts `//` and `/* *\/` comments, removed
   * before sending, and the configurable comment shortcut picks a line or a
   * block comment by the selection (spec 0146). Read only at mount. */
  jsonComments?: boolean
  /** Keeps the undo history across remounts (switching sections or tabs)
   * under this key, while the text is unchanged. Read only at mount. */
  historyKey?: string
  /** Shows a "Format" button that reindents the text with it; when it returns
   * `null` (invalid syntax) the button does nothing. */
  formatter?: (text: string) => string | null
}

/**
 * Request body editor built on CodeMirror 6 — shares the same base as the
 * response viewer (`ResponseCodeView`), here editable: line number gutter,
 * line wrapping and JSON syntax highlighting stay aligned even on long lines,
 * which a plain `<textarea>` cannot achieve without disabling word wrap.
 */
export function RequestBodyPanel({
  value,
  onChange,
  language = 'json',
  label,
  extraExtensions,
  environmentVariables,
  bodySchema,
  agentSlot,
  jsonComments = false,
  historyKey,
  formatter,
}: RequestBodyPanelProps) {
  const { t } = useLanguage()
  const editorLabel = label ?? t('requestBody.editorLabel')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const ariaLabelCompartmentRef = useRef<Compartment | null>(null)
  const languageCompartmentRef = useRef<Compartment | null>(null)
  const onChangeRef = useRef(onChange)
  const translateRef = useRef(t)
  const setVariable = useVariableEditing()
  const setVariableRef = useRef(setVariable)
  const { bindings: shortcutBindings } = useShortcuts()
  const shortcutBindingsRef = useRef(shortcutBindings)
  const { isOpen: isSearchOpen, openSearch, closeSearch } = useEditorSearch()
  const requestedSearch = useEditorAgentBridge(agentSlot, viewRef, openSearch)
  const [contextMenu, setContextMenu] = useState<EditorMenuState | null>(null)
  const closeContextMenu = useCallback(() => setContextMenu(null), [])
  const formatBody = () => {
    const view = viewRef.current
    if (!view || !formatter) return
    const current = view.state.doc.toString()
    const formatted = formatter(current)
    // Text that cannot be formatted stays as it is. Through the editor, so a
    // single undo brings the previous text back.
    if (formatted !== null && formatted !== current) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: formatted } })
  }

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    translateRef.current = t
  }, [t])

  useEffect(() => {
    setVariableRef.current = setVariable
  }, [setVariable])

  useEffect(() => {
    shortcutBindingsRef.current = shortcutBindings
  }, [shortcutBindings])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const ariaLabelCompartment = new Compartment()
    ariaLabelCompartmentRef.current = ariaLabelCompartment
    const languageCompartment = new Compartment()
    languageCompartmentRef.current = languageCompartment

    const view = new EditorView({
      state: restoreEditorState(historyKey, value, [
        history(),
        completionShortcutsExtension(() => shortcutBindingsRef.current),
        tabIndentKeymap,
        jsonComments ? commentShortcutExtension(() => shortcutBindingsRef.current) : [],
        keymap.of([
          { key: 'Mod-f', run: openSearch },
          ...foldKeymap,
          ...(jsonComments ? keymapWithoutCommentKeys : defaultKeymap),
          ...historyKeymap,
        ]),
        EditorView.lineWrapping,
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        selectableLineNumbers(),
        foldGutter(),
        languageCompartment.of(editingLanguageExtension(language, jsonComments)),
        syntaxHighlighting(codeHighlightStyle),
        extraExtensions?.(() => translateRef.current) ?? [],
        environmentVariables ? environmentVariablesExtension(() => translateRef.current, () => setVariableRef.current) : [],
        bodySchema !== undefined ? bodySchemaExtension() : [],
        codeEditorTheme,
        interactiveCodeEditorTheme,
        editableCodeEditorTheme,
        twoDigitLineNumbersTheme,
        editorSearchHighlightExtension,
        editorSelectionExtension(agentSlot),
        editorContextMenuExtension(setContextMenu, jsonComments),
        ariaLabelCompartment.of(EditorView.contentAttributes.of({ 'aria-label': editorLabel })),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString())
        }),
      ]),
      parent: container,
    })
    viewRef.current = view
    if (environmentVariables) view.dispatch({ effects: setEnvironmentVariables.of(environmentVariables) })
    if (bodySchema) view.dispatch({ effects: setBodySchema.of(bodySchema) })

    return () => {
      saveEditorState(historyKey, view.state)
      view.destroy()
      viewRef.current = null
      ariaLabelCompartmentRef.current = null
      languageCompartmentRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mounts once; value, language and variables are synced via dispatch below, not remounting.
  }, [])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (view.state.doc.toString() === value) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !environmentVariables) return
    view.dispatch({ effects: setEnvironmentVariables.of(environmentVariables) })
  }, [environmentVariables])

  useEffect(() => {
    const view = viewRef.current
    if (!view || bodySchema === undefined) return
    view.dispatch({ effects: setBodySchema.of(bodySchema) })
  }, [bodySchema])

  useEffect(() => {
    const view = viewRef.current
    const languageCompartment = languageCompartmentRef.current
    if (!view || !languageCompartment) return
    view.dispatch({ effects: languageCompartment.reconfigure(editingLanguageExtension(language, jsonComments)) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jsonComments is read only at mount.
  }, [language])

  useEffect(() => {
    const view = viewRef.current
    const ariaLabelCompartment = ariaLabelCompartmentRef.current
    if (!view || !ariaLabelCompartment) return
    view.dispatch({
      effects: ariaLabelCompartment.reconfigure(EditorView.contentAttributes.of({ 'aria-label': editorLabel })),
    })
  }, [editorLabel])

  return (
    <div className="rw-panel rw-request-body-panel">
      <div className="rw-editor-toolbar">
        <LineCount text={value} />
        {formatter && (
          <Tooltip label={t('requestBody.formatButton')} side="bottom">
            <IconButton
              className="rw-query-format-button"
              icon={<FormatIcon size={16} />}
              label={t('requestBody.formatButton')}
              tooltip={false}
              onClick={formatBody}
            />
          </Tooltip>
        )}
      </div>
      <div className="rw-request-body-editor" ref={containerRef} />
      <EditorSearch
        requestedSearch={requestedSearch}
        text={value}
        viewRef={viewRef}
        isOpen={isSearchOpen}
        onOpen={openSearch}
        onClose={closeSearch}
      />
      {contextMenu && <EditorContextMenu viewRef={viewRef} menu={contextMenu} onClose={closeContextMenu} />}
    </div>
  )
}
