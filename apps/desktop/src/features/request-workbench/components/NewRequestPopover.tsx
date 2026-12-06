import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../../../shared/i18n/use-language'
import { SearchIcon, Spinner } from '../../../shared/ui/icons'
import type { RequestContent, RequestProtocol } from '../collection-tree'
import { isShellCommand, readShellRequest } from '../shell-paste-import'
import '../../../shared/ui/menu.css'
import './new-request-popover.css'

const POPOVER_WIDTH_PX = 260
const POPOVER_MAX_HEIGHT_PX = 320
const VIEWPORT_MARGIN_PX = 8
const GAP_PX = 6
const CLOSE_FALLBACK_MS = 220

const REQUEST_TYPES: Array<{
  protocol: RequestProtocol
  label: string
  badge: string
  hintKey:
    | 'collections.protocolGraphqlHint'
    | 'collections.protocolRestHint'
    | 'collections.protocolGrpcHint'
    | 'collections.protocolWebSocketHint'
}> = [
  { protocol: 'rest', label: 'HTTP', badge: 'HTTP', hintKey: 'collections.protocolRestHint' },
  { protocol: 'graphql', label: 'GraphQL', badge: 'GQL', hintKey: 'collections.protocolGraphqlHint' },
  { protocol: 'grpc', label: 'gRPC', badge: 'gRPC', hintKey: 'collections.protocolGrpcHint' },
  { protocol: 'websocket', label: 'WebSocket', badge: 'WS', hintKey: 'collections.protocolWebSocketHint' },
]

interface NewRequestPopoverProps {
  /** Bounds of the control that opened the popover. */
  anchor: DOMRect
  onSelect: (protocol: RequestProtocol) => void
  /** Adds a collection action after the protocol choices in the sidebar plus menu. */
  onCreateCollection?: () => void
  draftImport?: {
    rootPath: string
    onOpen: (name: string, content: RequestContent) => void
  }
  onClose: () => void
}

/** Searchable protocol picker for new requests. */
export function NewRequestPopover({ anchor, onSelect, onCreateCollection, draftImport, onClose }: NewRequestPopoverProps) {
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [importingCommand, setImportingCommand] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)
  const phaseRef = useRef<'open' | 'closing' | 'closed'>('open')
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const finishClose = useCallback(() => {
    if (phaseRef.current !== 'closing' || !containerRef.current) return
    phaseRef.current = 'closed'
    onClose()
  }, [onClose])

  const requestClose = useCallback(() => {
    if (phaseRef.current !== 'open') return false
    phaseRef.current = 'closing'
    const focused = document.activeElement
    if (focused instanceof HTMLElement && containerRef.current?.contains(focused)) focused.blur()
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) finishClose()
    else setClosing(true)
    return true
  }, [finishClose])

  useEffect(() => {
    if (!closing) return
    const container = containerRef.current
    const handleAnimationEnd = (event: AnimationEvent) => {
      if (event.target === container) finishClose()
    }
    container?.addEventListener('animationend', handleAnimationEnd)
    // Finalize even if the animation is interrupted or unavailable.
    const timer = window.setTimeout(finishClose, CLOSE_FALLBACK_MS)
    return () => {
      container?.removeEventListener('animationend', handleAnimationEnd)
      window.clearTimeout(timer)
    }
  }, [closing, finishClose])

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        requestClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [requestClose])

  const needle = query.trim().toLowerCase()
  const options = useMemo(
    () => REQUEST_TYPES.filter((option) => !needle || option.label.toLowerCase().includes(needle)),
    [needle],
  )
  const createCollectionLabel = t('collections.createCollectionMenuItem')
  const showCreateCollection =
    onCreateCollection !== undefined && (!needle || createCollectionLabel.toLowerCase().includes(needle))
  const itemCount = options.length + (showCreateCollection ? 1 : 0)

  const handlePaste = async (event: ClipboardEvent<HTMLInputElement>) => {
    if (!draftImport || importingCommand || phaseRef.current !== 'open') return
    const command = event.clipboardData.getData('text/plain')
    if (!isShellCommand(command)) return

    event.preventDefault()
    const input = event.currentTarget
    setImportError(null)
    setImportingCommand(true)
    const result = await readShellRequest(command, draftImport.rootPath)
    if (inputRef.current !== input || phaseRef.current !== 'open') return

    if (!result.ok) {
      setImportingCommand(false)
      setImportError(result.message ?? t('endpointBar.commandNoRequest'))
      return
    }
    if (requestClose()) draftImport.onOpen(result.name, result.content)
  }

  const selectProtocol = (protocol: RequestProtocol) => {
    if (requestClose()) onSelect(protocol)
  }

  const createCollection = () => {
    if (requestClose()) onCreateCollection?.()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (phaseRef.current !== 'open') return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      requestClose()
    } else if (importingCommand) {
      return
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlightedIndex((current) => Math.min(current + 1, itemCount - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightedIndex((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const option = options[highlightedIndex]
      if (option) selectProtocol(option.protocol)
      else if (showCreateCollection && highlightedIndex === options.length) createCollection()
    }
  }

  const left = Math.min(anchor.left, window.innerWidth - POPOVER_WIDTH_PX - VIEWPORT_MARGIN_PX)
  const top = Math.min(anchor.bottom + GAP_PX, window.innerHeight - POPOVER_MAX_HEIGHT_PX - VIEWPORT_MARGIN_PX)

  return createPortal(
    <div
      ref={containerRef}
      className="new-request-popover"
      data-closing={closing || undefined}
      inert={closing}
      aria-hidden={closing || undefined}
      style={{ left: Math.max(left, VIEWPORT_MARGIN_PX), top: Math.max(top, VIEWPORT_MARGIN_PX) }}
      onKeyDown={handleKeyDown}
    >
      <div className="new-request-popover-search">
        <SearchIcon size={12} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          readOnly={importingCommand}
          onPaste={draftImport ? handlePaste : undefined}
          onChange={(event) => {
            setQuery(event.target.value)
            setHighlightedIndex(0)
            setImportError(null)
          }}
          placeholder={t(draftImport ? 'collections.newRequestSearchOrPastePlaceholder' : 'collections.newRequestSearchPlaceholder')}
          aria-label={t('collections.newRequestSearchAria')}
        />
      </div>

      <div className="new-request-popover-options" aria-hidden={importingCommand || undefined} inert={importingCommand}>
        <div className="new-request-popover-list" role="listbox" aria-label={t('collections.newRequestTypesAria')}>
          {options.map((option, index) => (
            <button
              key={option.protocol}
              type="button"
              role="option"
              aria-selected={index === highlightedIndex}
              className={
                index === highlightedIndex
                  ? 'new-request-popover-item new-request-popover-item--active'
                  : 'new-request-popover-item'
              }
              title={t(option.hintKey)}
              onMouseEnter={() => setHighlightedIndex(index)}
              onClick={() => selectProtocol(option.protocol)}
            >
              <span className={`new-request-popover-badge new-request-popover-badge--${option.protocol}`} aria-hidden="true">
                {option.badge}
              </span>
              <span className="new-request-popover-name">{option.label}</span>
            </button>
          ))}

          {showCreateCollection && (
            <>
              {options.length > 0 && <div className="new-request-popover-divider" role="separator" />}
              <button
                type="button"
                role="option"
                aria-selected={highlightedIndex === options.length}
                className={
                  highlightedIndex === options.length
                    ? 'new-request-popover-item new-request-popover-item--active'
                    : 'new-request-popover-item'
                }
                onMouseEnter={() => setHighlightedIndex(options.length)}
                onClick={createCollection}
              >
                <span className="new-request-popover-name">{createCollectionLabel}</span>
              </button>
            </>
          )}

          {itemCount === 0 && <p className="new-request-popover-empty">{t('collections.newRequestSearchEmpty')}</p>}
        </div>
      </div>
      {importingCommand && (
        <div className="new-request-popover-loading">
          <p className="new-request-popover-empty new-request-popover-importing" role="status">
            <Spinner size={13} />
            {t('endpointBar.importingCommand')}
          </p>
        </div>
      )}
      {importError !== null && (
        <p className="new-request-popover-empty" role="alert">{t('endpointBar.commandImportError', { message: importError })}</p>
      )}
    </div>,
    document.body,
  )
}
